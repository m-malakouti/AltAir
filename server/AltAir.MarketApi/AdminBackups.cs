using System.IO.Compression;
using System.Security.Cryptography;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;

namespace AltAir.MarketApi;

public sealed record BackupItem(string Path, long Length, string Sha256);
public sealed record BackupManifest([property: JsonRequired] int Version,
    [property: JsonRequired] string Id, [property: JsonRequired] DateTimeOffset CreatedAt,
    [property: JsonRequired] string Reason, [property: JsonRequired] BackupItem[] Files);
public sealed record BackupInfo(string Id, DateTimeOffset CreatedAt, string Reason, int FileCount, long Bytes);

public sealed class AdminBackups(string directory, TimeProvider clock)
{
    private const long MaxTotal = 512L * 1024 * 1024;
    private const long MaxFile = 16L * 1024 * 1024;
    private const int MaxFiles = 4096;
    private string BackupDirectory => Path.Combine(directory, "backups");
    public static bool AllowedPath(string name) => name is "admin-settings.json" or "companion-settings.json" or
        "market-state.json" or "admin-accounts.json" or "admin-history.json" or "ads/catalog.json" or "auth/profiles.protected" ||
        Regex.IsMatch(name, "^ads/media/[a-fA-F0-9-]{36}$") || Regex.IsMatch(name, "^auth/keys/[a-zA-Z0-9-]{1,100}\\.xml$");

    private static void NoLink(string path)
    {
        if ((File.GetAttributes(path) & FileAttributes.ReparsePoint) != 0)
            throw new InvalidDataException("Linked backup paths are not supported");
    }
    private Dictionary<string, (long Length, DateTime Modified)> Inventory()
    {
        var result = new Dictionary<string, (long, DateTime)>(StringComparer.Ordinal);
        if (!Directory.Exists(directory)) return result;
        void Scan(string parent)
        {
            NoLink(parent);
            foreach (var path in Directory.EnumerateFileSystemEntries(parent))
            {
                var relative = Path.GetRelativePath(directory, path).Replace('\\', '/');
                if (relative == "backups") continue;
                NoLink(path);
                if (Directory.Exists(path)) { Scan(path); continue; }
                if (relative.EndsWith(".tmp", StringComparison.Ordinal) || relative.EndsWith(".lock", StringComparison.Ordinal)) continue;
                if (!AllowedPath(relative)) throw new InvalidDataException("Unknown application data file; backup scope must be updated");
                var file = new FileInfo(path);
                if (file.Length > MaxFile || result.Count >= MaxFiles) throw new InvalidDataException("Backup size limit exceeded");
                result.Add(relative, (file.Length, file.LastWriteTimeUtc));
            }
        }
        Scan(directory);
        if (result.Values.Sum(v => v.Item1) > MaxTotal) throw new InvalidDataException("Backup size limit exceeded");
        return result;
    }

    public async Task<BackupInfo> CreateAsync(string reason, CancellationToken token = default)
    {
        if (reason is not ("manual" or "daily" or "before-change")) throw new ArgumentException("Invalid backup reason");
        if (Directory.Exists(directory)) NoLink(directory);
        Directory.CreateDirectory(BackupDirectory);
        NoLink(BackupDirectory);
        var id = Guid.NewGuid().ToString("N");
        var temporary = Path.Combine(BackupDirectory, id + ".tmp");
        try
        {
            var inventory = Inventory();
            var files = new List<BackupItem>();
            var manifest = new BackupManifest(1, id, clock.GetUtcNow(), reason, []);
            await using (var stream = new FileStream(temporary, FileMode.CreateNew, FileAccess.Write, FileShare.None))
            {
                using var zip = new ZipArchive(stream, ZipArchiveMode.Create, leaveOpen: true);
                foreach (var (name, metadata) in inventory.OrderBy(e => e.Key, StringComparer.Ordinal))
                {
                    token.ThrowIfCancellationRequested();
                    var path = Path.Combine(directory, name.Replace('/', Path.DirectorySeparatorChar));
                    await using var source = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
                    var entry = zip.CreateEntry("data/" + name, CompressionLevel.Fastest);
                    await using var output = entry.Open();
                    using var hash = IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
                    var buffer = new byte[64 * 1024];
                    long length = 0;
                    int read;
                    while ((read = await source.ReadAsync(buffer, token)) > 0)
                    {
                        length += read;
                        if (length > metadata.Length) throw new IOException("Application data changed during backup; retry");
                        hash.AppendData(buffer, 0, read);
                        await output.WriteAsync(buffer.AsMemory(0, read), token);
                    }
                    if (length != metadata.Length) throw new IOException("Application data changed during backup; retry");
                    files.Add(new(name, length, Convert.ToHexString(hash.GetHashAndReset())));
                }
                var after = Inventory();
                if (after.Count != inventory.Count || inventory.Any(e => !after.TryGetValue(e.Key, out var value) || value != e.Value))
                    throw new IOException("Application data changed during backup; retry");
                manifest = manifest with { Files = files.ToArray() };
                await using var manifestStream = zip.CreateEntry("manifest.json").Open();
                await JsonSerializer.SerializeAsync(manifestStream, manifest, cancellationToken: token);
            }
            // Validate every checksum before publishing a recoverable archive.
            var verify = Path.Combine(BackupDirectory, ".verify-" + id + ".tmp");
            Directory.CreateDirectory(verify);
            try
            {
                await ValidateAsync(temporary, verify, token);
                await ValidatePayloadAsync(verify, token);
            }
            finally { Directory.Delete(verify, recursive: true); }
            var destination = Path.Combine(BackupDirectory, id + ".zip");
            File.Move(temporary, destination);
            return new(id, manifest.CreatedAt, reason, files.Count, new FileInfo(destination).Length);
        }
        finally { if (File.Exists(temporary)) File.Delete(temporary); }
    }

    private static async Task<BackupManifest> ValidateAsync(string archive, string? destination, CancellationToken token)
    {
        using var zip = ZipFile.OpenRead(archive);
        if (zip.Entries.Count > MaxFiles + 1 || zip.Entries.Select(e => e.FullName).Distinct(StringComparer.OrdinalIgnoreCase).Count() != zip.Entries.Count)
            throw new InvalidDataException("Invalid backup entries");
        var entry = zip.GetEntry("manifest.json") ?? throw new InvalidDataException("Missing backup manifest");
        if (entry.Length > 1024 * 1024) throw new InvalidDataException("Invalid backup manifest size");
        BackupManifest manifest;
        using (var reader = entry.Open()) manifest = await JsonSerializer.DeserializeAsync<BackupManifest>(reader, cancellationToken: token)
            ?? throw new InvalidDataException("Invalid backup manifest");
        if (manifest.Version != 1 || !Guid.TryParseExact(manifest.Id, "N", out _) || manifest.Reason is not ("manual" or "daily" or "before-change") ||
            manifest.Files is not { Length: <= MaxFiles } || zip.Entries.Count != manifest.Files.Length + 1 ||
            manifest.Files.Any(f => f is null || f.Path is null || !AllowedPath(f.Path) || f.Length is < 0 or > MaxFile ||
                !Regex.IsMatch(f.Sha256 ?? "", "^[A-F0-9]{64}$")) ||
            manifest.Files.Select(f => f.Path).Distinct(StringComparer.OrdinalIgnoreCase).Count() != manifest.Files.Length ||
            manifest.Files.Sum(f => f.Length) > MaxTotal) throw new InvalidDataException("Invalid backup manifest");
        foreach (var file in manifest.Files)
        {
            var data = zip.GetEntry("data/" + file.Path) ?? throw new InvalidDataException("Missing backup file");
            if (data.Length != file.Length) throw new InvalidDataException("Invalid backup file length");
            using var input = data.Open();
            using var hash = IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
            Stream? output = null;
            if (destination is not null)
            {
                var target = Path.GetFullPath(Path.Combine(destination, file.Path.Replace('/', Path.DirectorySeparatorChar)));
                if (!target.StartsWith(Path.GetFullPath(destination) + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase))
                    throw new InvalidDataException("Invalid restore path");
                Directory.CreateDirectory(Path.GetDirectoryName(target)!);
                output = new FileStream(target, FileMode.CreateNew, FileAccess.Write, FileShare.None);
            }
            await using (output)
            {
                var buffer = new byte[64 * 1024];
                long length = 0;
                int read;
                while ((read = await input.ReadAsync(buffer, token)) > 0)
                {
                    length += read;
                    if (length > file.Length) throw new InvalidDataException("Backup expansion limit exceeded");
                    hash.AppendData(buffer, 0, read);
                    if (output is not null) await output.WriteAsync(buffer.AsMemory(0, read), token);
                }
                if (length != file.Length || Convert.ToHexString(hash.GetHashAndReset()) != file.Sha256)
                    throw new InvalidDataException("Backup checksum mismatch");
            }
        }
        return manifest;
    }

    public async Task<BackupInfo[]> ListAsync(CancellationToken token = default)
    {
        if (!Directory.Exists(BackupDirectory)) return [];
        NoLink(BackupDirectory);
        var result = new List<BackupInfo>();
        foreach (var file in Directory.EnumerateFiles(BackupDirectory, "*.zip"))
        {
            if (!Guid.TryParseExact(Path.GetFileNameWithoutExtension(file), "N", out _)) continue;
            NoLink(file);
            try
            {
                using var zip = ZipFile.OpenRead(file);
                var entry = zip.GetEntry("manifest.json");
                if (entry is null || entry.Length > 1024 * 1024) throw new InvalidDataException("Invalid backup manifest");
                using var source = entry.Open();
                var manifest = await JsonSerializer.DeserializeAsync<BackupManifest>(source, cancellationToken: token);
                if (manifest is null || manifest.Version != 1 || manifest.Files is not { Length: <= MaxFiles } ||
                    manifest.Id != Path.GetFileNameWithoutExtension(file)) throw new InvalidDataException("Invalid backup manifest");
                result.Add(new(manifest.Id, manifest.CreatedAt, manifest.Reason, manifest.Files.Length, new FileInfo(file).Length));
            }
            catch (Exception error) when (error is IOException or InvalidDataException or JsonException)
            {
                var info = new FileInfo(file);
                result.Add(new(Path.GetFileNameWithoutExtension(file), info.LastWriteTimeUtc, "unreadable", 0, info.Length));
            }
        }
        return result.OrderByDescending(b => b.CreatedAt).ToArray();
    }

    public static async Task<BackupManifest> RestoreAsync(string archive, string destination, CancellationToken token = default)
    {
        destination = Path.TrimEndingDirectorySeparator(Path.GetFullPath(destination));
        if (Path.Exists(destination)) throw new IOException("Restore destination must not exist");
        var parent = Path.GetDirectoryName(destination) ?? throw new InvalidDataException("Invalid restore directory");
        if (!Directory.Exists(parent)) throw new DirectoryNotFoundException("Restore parent directory must exist");
        for (var ancestor = new DirectoryInfo(parent); ancestor is not null; ancestor = ancestor.Parent) NoLink(ancestor.FullName);
        var stage = Path.Combine(parent, ".altair-restore-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(stage);
        try
        {
            var manifest = await ValidateAsync(archive, stage, token);
            await ValidatePayloadAsync(stage, token);
            await new AdminHistory(Path.Combine(stage, "admin-history.json"), TimeProvider.System)
                .AppendAsync(Guid.NewGuid().ToString("N"), "local-cli", "system", "backup.restore", "succeeded", manifest.Id);
            Directory.Move(stage, destination);
            return manifest;
        }
        finally
        {
            var parentPrefix = Path.GetFullPath(parent);
            if (!Path.EndsInDirectorySeparator(parentPrefix)) parentPrefix += Path.DirectorySeparatorChar;
            if (Directory.Exists(stage) && Path.GetFullPath(stage).StartsWith(parentPrefix, StringComparison.OrdinalIgnoreCase))
                Directory.Delete(stage, recursive: true);
        }
    }

    private static async Task ValidatePayloadAsync(string stage, CancellationToken token)
    {
        await new AdminSettingsStore(Path.Combine(stage, "admin-settings.json")).ReadAsync(token);
        await new CompanionSettingsStore(Path.Combine(stage, "companion-settings.json")).ReadAsync(token);
        await new MarketStateStore(Path.Combine(stage, "market-state.json")).ReadAsync(token);
        await new AdminAccounts(Path.Combine(stage, "admin-accounts.json")).ReadAsync(token);
        await new AdminHistory(Path.Combine(stage, "admin-history.json"), TimeProvider.System).ReadAsync(token);
        var ads = new AdStore(Path.Combine(stage, "ads"));
        var catalog = await ads.ReadAsync(token);
        if (catalog.Campaigns.SelectMany(c => c.Slides).Any(s => !File.Exists(ads.MediaPath(s.MediaId))))
            throw new InvalidDataException("Backup is missing campaign media");
        foreach (var media in Directory.Exists(Path.Combine(stage, "ads", "media"))
            ? Directory.EnumerateFiles(Path.Combine(stage, "ads", "media")) : [])
            if (AdStore.MediaType(await File.ReadAllBytesAsync(media, token)) is null)
                throw new InvalidDataException("Backup contains invalid media");
        if (File.Exists(Path.Combine(stage, "auth", "profiles.protected")))
        {
            var keys = Path.Combine(stage, "auth", "keys");
            if (!Directory.Exists(keys)) throw new InvalidDataException("Backup is missing profile keys");
            var provider = Microsoft.AspNetCore.DataProtection.DataProtectionProvider.Create(new DirectoryInfo(keys),
                builder => Microsoft.AspNetCore.DataProtection.DataProtectionBuilderExtensions.SetApplicationName(builder, "AltAir.LocalAuth"));
            new ProfileStore(provider, Path.Combine(stage, "auth", "profiles.protected")).Read();
        }
    }
}
