using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;

namespace AltAir.MarketApi;

public sealed record AdminEvent(string Id, string OperationId, DateTimeOffset At,
    string Actor, string Role, string Action, string Outcome, string? BackupId);
public sealed record AdminEventFile([property: JsonRequired] int Version,
    [property: JsonRequired] AdminEvent[] Events);

public sealed class AdminHistory(string path, TimeProvider clock)
{
    private readonly SemaphoreSlim gate = new(1, 1);
    public static bool Valid(AdminEvent entry) => entry is not null &&
        Guid.TryParseExact(entry.Id, "N", out _) && Guid.TryParseExact(entry.OperationId, "N", out _) &&
        (AdminAccounts.ValidUsername(entry.Actor) || entry.Actor == "local-cli") &&
        (AdminAccounts.ValidRole(entry.Role) || entry.Role == "system") &&
        Regex.IsMatch(entry.Action ?? "", "^[a-z.-]{3,60}$") &&
        entry.Outcome is "started" or "succeeded" or "rejected" or "failed" &&
        (entry.BackupId is null || Guid.TryParseExact(entry.BackupId, "N", out _));
    private async Task<AdminEvent[]> ReadCore(CancellationToken token)
    {
        string json;
        try { json = await File.ReadAllTextAsync(path, token); }
        catch (FileNotFoundException) { return []; }
        catch (DirectoryNotFoundException) { return []; }
        var file = JsonSerializer.Deserialize<AdminEventFile>(json);
        if (file is null || file.Version != 1 || file.Events is not { Length: <= 2000 } ||
            file.Events.Any(e => !Valid(e))) throw new InvalidDataException("Invalid admin history");
        return file.Events;
    }
    public async Task<AdminEvent[]> ReadAsync(CancellationToken token = default)
    {
        await gate.WaitAsync(token);
        try { return await ReadCore(token); }
        finally { gate.Release(); }
    }
    public async Task AppendAsync(string operation, string actor, string role, string action, string outcome, string? backupId = null)
    {
        var entry = new AdminEvent(Guid.NewGuid().ToString("N"), operation, clock.GetUtcNow(), actor, role, action, outcome, backupId);
        if (!Valid(entry)) throw new ArgumentException("Invalid audit event");
        await gate.WaitAsync();
        try
        {
            var previous = await ReadCore(CancellationToken.None);
            var events = previous.Append(entry).TakeLast(2000).ToArray();
            Directory.CreateDirectory(Path.GetDirectoryName(path)!);
            await File.WriteAllTextAsync(path + ".tmp", JsonSerializer.Serialize(new AdminEventFile(1, events)));
            File.Move(path + ".tmp", path, true);
        }
        finally { gate.Release(); }
    }
}

public sealed class AdminMaintenance(string directory, TimeProvider clock)
{
    private readonly SemaphoreSlim gate = new(1, 1);
    public AdminHistory History { get; } = new(Path.Combine(directory, "admin-history.json"), clock);
    public AdminBackups Backups { get; } = new(directory, clock);

    public async Task<T> RunAsync<T>(string actor, string role, string action, bool backup,
        Func<Task<T>> change, Func<T, bool>? succeeded = null, CancellationToken token = default)
    {
        await gate.WaitAsync(token);
        try
        {
            Directory.CreateDirectory(directory);
            using var lease = new FileStream(Path.Combine(directory, "admin-operation.lock"), FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.None);
            var operation = Guid.NewGuid().ToString("N");
            await History.AppendAsync(operation, actor, role, action, "started");
            string? backupId = null;
            try
            {
                if (backup) backupId = (await Backups.CreateAsync("before-change", token)).Id;
                var result = await change();
                await History.AppendAsync(operation, actor, role, action,
                    succeeded?.Invoke(result) == false ? "rejected" : "succeeded", backupId);
                return result;
            }
            catch
            {
                // If the process dies or this write fails, the durable started event remains unresolved.
                await History.AppendAsync(operation, actor, role, action, "failed", backupId);
                throw;
            }
        }
        finally { gate.Release(); }
    }
}
