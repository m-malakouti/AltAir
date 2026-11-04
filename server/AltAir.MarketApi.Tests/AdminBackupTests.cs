using AltAir.MarketApi;
using Microsoft.AspNetCore.DataProtection;
using System.IO.Compression;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

namespace AltAir.MarketApi.Tests;

public sealed class AdminBackupTests : IDisposable
{
    private readonly string root = Path.Combine(Path.GetTempPath(), "altair-recovery-" + Guid.NewGuid().ToString("N"));
    private string Data => Path.Combine(root, "data");
    private string Restored => Path.Combine(root, "restored");
    private readonly TimeProvider clock = TimeProvider.System;
    public AdminBackupTests() { Directory.CreateDirectory(Data); }
    public void Dispose() { Directory.Delete(root, recursive: true); }
    private AdminBackups Backups() => new(Data, clock);
    private string Archive(BackupInfo info) => Path.Combine(Data, "backups", info.Id + ".zip");

    [Fact]
    public async Task DailyBackupDoesNotRepeatUntilTheNextDay()
    {
        var time = new AdminAuthenticationTests.Clock();
        var maintenance = new AdminMaintenance(Data, time);
        var worker = new AdminBackupWorker(maintenance, time, Microsoft.Extensions.Logging.Abstractions.NullLogger<AdminBackupWorker>.Instance);
        Assert.True(await worker.CreateIfDueAsync());
        Assert.False(await worker.CreateIfDueAsync());
        time.Now = time.Now.AddHours(24);
        Assert.True(await worker.CreateIfDueAsync());
        Assert.Equal(2, (await maintenance.Backups.ListAsync()).Length);
    }

    [Fact]
    public async Task FailedCompletionLogKeepsStartedEvidenceAndPreviousStateBackup()
    {
        var maintenance = new AdminMaintenance(Data, clock);
        var settings = new AdminSettingsStore(Path.Combine(Data, "admin-settings.json"));
        await settings.SaveAsync(new(480, 120, 120), default);
        var error = await Record.ExceptionAsync(() => maintenance.RunAsync("admin", "owner", "settings.update", true, async () =>
        {
            await settings.SaveAsync(new(600, 120, 120), default);
            Directory.CreateDirectory(Path.Combine(Data, "admin-history.json.tmp"));
            return true;
        }));
        Assert.True(error is IOException or UnauthorizedAccessException);
        Assert.Equal("started", Assert.Single(await maintenance.History.ReadAsync()).Outcome);
        Assert.Equal(600, (await settings.ReadAsync())!.PollMinutes);
        Assert.Single(await Backups().ListAsync());
    }

    [Fact]
    public async Task BeforeChangeBackupRecoversPreviousSettingsAndRecordsActorWithoutPayloads()
    {
        var store = new AdminSettingsStore(Path.Combine(Data, "admin-settings.json"));
        var original = new AdminSettings(480, 120, 120);
        await store.SaveAsync(original, default);
        var maintenance = new AdminMaintenance(Data, clock);
        await maintenance.RunAsync("operator", "owner", "settings.update", true, async () =>
        { await store.SaveAsync(new(600, 90, 100), default); return true; });
        var history = await maintenance.History.ReadAsync();
        Assert.Equal(new[] { "started", "succeeded" }, history.Select(e => e.Outcome));
        Assert.All(history, e => { Assert.Equal("operator", e.Actor); Assert.Equal("owner", e.Role); });
        Assert.Equal(history[0].OperationId, history[1].OperationId);
        var backup = Assert.Single(await Backups().ListAsync());
        Assert.Equal(backup.Id, history[1].BackupId);
        await AdminBackups.RestoreAsync(Archive(backup), Restored);
        Assert.Equal(original, await new AdminSettingsStore(Path.Combine(Restored, "admin-settings.json")).ReadAsync());
        Assert.Equal(600, (await store.ReadAsync())!.PollMinutes);
        Assert.Equal("backup.restore", (await new AdminHistory(Path.Combine(Restored, "admin-history.json"), clock).ReadAsync())[^1].Action);
    }

    [Fact]
    public async Task ArchiveRestoresMediaAccountsAndProtectedProfilesWithTheirKeys()
    {
        const string password = "Temporary-backup-test-password-42";
        await new AdminAccounts(Path.Combine(Data, "admin-accounts.json")).SaveAsync("admin", "owner", password);
        var media = new AdStore(Path.Combine(Data, "ads"));
        var bytes = Convert.FromBase64String("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7");
        var mediaId = await media.UploadAsync(bytes);
        var campaign = new AdCampaign(Guid.NewGuid().ToString(), "demo", "Demo", "Demo", "https://example.com", "sidebar", "single", [new(mediaId, "Demo")], true, 0, 8, null, null);
        await media.SaveAsync(new(0, true, [campaign]));
        var provider = DataProtectionProvider.Create(new DirectoryInfo(Path.Combine(Data, "auth", "keys")), builder =>
        {
            builder.SetApplicationName("AltAir.LocalAuth");
            if (OperatingSystem.IsWindows()) builder.ProtectKeysWithDpapi();
        });
        var profile = new UserProfile("synthetic-user", "09000000000", "Test", "User", "1990-01-01", "undisclosed");
        new ProfileStore(provider, Path.Combine(Data, "auth", "profiles.protected")).Write(new() { [profile.Phone] = profile });
        var backup = await Backups().CreateAsync("manual");
        await AdminBackups.RestoreAsync(Archive(backup), Restored);
        var restoredAccount = await new AdminAccounts(Path.Combine(Restored, "admin-accounts.json")).VerifyAsync("admin", password, default);
        Assert.Equal("owner", restoredAccount!.Role);
        Assert.Equal(bytes, await File.ReadAllBytesAsync(new AdStore(Path.Combine(Restored, "ads")).MediaPath(mediaId)));
        var restoredProvider = DataProtectionProvider.Create(new DirectoryInfo(Path.Combine(Restored, "auth", "keys")), builder => builder.SetApplicationName("AltAir.LocalAuth"));
        Assert.Equal(profile, new ProfileStore(restoredProvider, Path.Combine(Restored, "auth", "profiles.protected")).Read()[profile.Phone]);
        var audit = await File.ReadAllTextAsync(Path.Combine(Restored, "admin-history.json"));
        Assert.DoesNotContain(password, audit);
        Assert.DoesNotContain(profile.Phone, audit);
    }

    [Fact]
    public async Task BrokenHistoryPreventsMutationAndIsNotReplaced()
    {
        var path = Path.Combine(Data, "admin-history.json");
        await File.WriteAllTextAsync(path, "invalid json");
        var called = false;
        await Assert.ThrowsAsync<JsonException>(() => new AdminMaintenance(Data, clock).RunAsync("admin", "owner", "settings.update", true,
            () => { called = true; return Task.FromResult(true); }));
        Assert.False(called);
        Assert.Equal("invalid json", await File.ReadAllTextAsync(path));
    }

    [Fact]
    public async Task FailedBackupPreventsMutationAndLeavesAnObservableFailedOperation()
    {
        await File.WriteAllTextAsync(Path.Combine(Data, "unknown-private-file.txt"), "not silently excluded");
        var maintenance = new AdminMaintenance(Data, clock);
        var called = false;
        await Assert.ThrowsAsync<InvalidDataException>(() => maintenance.RunAsync("admin", "owner", "settings.update", true,
            () => { called = true; return Task.FromResult(true); }));
        Assert.False(called);
        Assert.Equal("failed", (await maintenance.History.ReadAsync())[^1].Outcome);
        Assert.Empty(await Backups().ListAsync());
    }

    [Fact]
    public async Task CorruptConfigurationIsNotPublishedAsRecoverableBackup()
    {
        await File.WriteAllTextAsync(Path.Combine(Data, "admin-settings.json"), "{}");
        await Assert.ThrowsAsync<InvalidDataException>(() => Backups().CreateAsync("manual"));
        Assert.Empty(Directory.GetFiles(Path.Combine(Data, "backups")));
        Assert.Empty(Directory.GetDirectories(Path.Combine(Data, "backups")));
    }

    [Fact]
    public async Task ChecksumMismatchNeverPublishesRestoreDestination()
    {
        await new CompanionSettingsStore(Path.Combine(Data, "companion-settings.json")).SaveAsync(new(), default);
        var backup = await Backups().CreateAsync("manual");
        using (var zip = ZipFile.Open(Archive(backup), ZipArchiveMode.Update))
        {
            zip.GetEntry("data/companion-settings.json")!.Delete();
            using var writer = new StreamWriter(zip.CreateEntry("data/companion-settings.json").Open());
            writer.Write("tampered");
        }
        await Assert.ThrowsAsync<InvalidDataException>(() => AdminBackups.RestoreAsync(Archive(backup), Restored));
        Assert.False(Directory.Exists(Restored));
        Assert.Empty(Directory.GetDirectories(root, ".altair-restore-*"));
    }

    [Theory]
    [InlineData("../../escape.json")]
    [InlineData("/absolute.json")]
    [InlineData("C:/escape.json")]
    [InlineData("ads/../escape.json")]
    [InlineData("ads\\media\\unsafe")]
    public async Task UntrustedArchivePathsAreRejected(string name)
    {
        var path = Path.Combine(root, "unsafe.zip");
        var content = Encoding.UTF8.GetBytes("{}");
        using (var zip = ZipFile.Open(path, ZipArchiveMode.Create))
        {
            using (var data = zip.CreateEntry("data/" + name).Open()) data.Write(content);
            using var manifest = zip.CreateEntry("manifest.json").Open();
            JsonSerializer.Serialize(manifest, new BackupManifest(1, Guid.NewGuid().ToString("N"), clock.GetUtcNow(), "manual",
                [new(name, content.Length, Convert.ToHexString(SHA256.HashData(content)))]));
        }
        await Assert.ThrowsAsync<InvalidDataException>(() => AdminBackups.RestoreAsync(path, Restored));
        Assert.False(Directory.Exists(Restored));
    }

    [Fact]
    public async Task RestoreRefusesExistingDestinationAndUnreadableArchiveDoesNotHideOtherBackups()
    {
        var backup = await Backups().CreateAsync("manual");
        Directory.CreateDirectory(Restored);
        var sentinel = Path.Combine(Restored, "keep.txt");
        await File.WriteAllTextAsync(sentinel, "keep");
        await Assert.ThrowsAsync<IOException>(() => AdminBackups.RestoreAsync(Archive(backup), Restored));
        Assert.Equal("keep", await File.ReadAllTextAsync(sentinel));
        await File.WriteAllTextAsync(Path.Combine(Data, "backups", Guid.NewGuid().ToString("N") + ".zip"), "broken");
        var list = await Backups().ListAsync();
        Assert.Equal(2, list.Length);
        Assert.Contains(list, b => b.Reason == "unreadable");
        Assert.Contains(list, b => b.Id == backup.Id);
    }

    [Fact]
    public async Task DuplicateOrOversizedArchiveEntriesAreRejectedBeforePublishing()
    {
        var path = Path.Combine(root, "duplicate.zip");
        using (var zip = ZipFile.Open(path, ZipArchiveMode.Create))
        {
            zip.CreateEntry("manifest.json"); zip.CreateEntry("manifest.json");
        }
        await Assert.ThrowsAsync<InvalidDataException>(() => AdminBackups.RestoreAsync(path, Restored));
        Assert.False(Directory.Exists(Restored));
        var large = Path.Combine(root, "large.zip");
        using (var zip = ZipFile.Open(large, ZipArchiveMode.Create))
        {
            zip.CreateEntry("data/admin-settings.json");
            using var manifest = zip.CreateEntry("manifest.json").Open();
            JsonSerializer.Serialize(manifest, new BackupManifest(1, Guid.NewGuid().ToString("N"), clock.GetUtcNow(), "manual",
                [new("admin-settings.json", 17L * 1024 * 1024, new string('A', 64))]));
        }
        await Assert.ThrowsAsync<InvalidDataException>(() => AdminBackups.RestoreAsync(large, Restored));
        Assert.False(Directory.Exists(Restored));
    }

    [Fact]
    public async Task CliAccountChangesAreAuditedAndPreservePreviousAccountsInBackup()
    {
        var maintenance = new AdminMaintenance(Data, clock);
        var accounts = new AdminAccounts(Path.Combine(Data, "admin-accounts.json"), maintenance);
        await accounts.SaveAsync("admin", "owner", "Temporary-test-passphrase-42");
        await accounts.SaveAsync("admin", "owner", "Replacement-test-passphrase-43");
        var history = await maintenance.History.ReadAsync();
        Assert.Equal(4, history.Length);
        Assert.All(history, e => Assert.Equal("admin.account.update", e.Action));
        var backup = (await Backups().ListAsync()).First(b => b.Id == history[^1].BackupId);
        await AdminBackups.RestoreAsync(Archive(backup), Restored);
        Assert.NotNull(await new AdminAccounts(Path.Combine(Restored, "admin-accounts.json")).VerifyAsync("admin", "Temporary-test-passphrase-42", default));
    }
}
