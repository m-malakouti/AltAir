namespace AltAir.MarketApi;

public sealed class AdminBackupWorker(AdminMaintenance maintenance, TimeProvider clock, ILogger<AdminBackupWorker> logger) : BackgroundService
{
    public async Task<bool> CreateIfDueAsync(CancellationToken token = default)
    {
        var latest = (await maintenance.Backups.ListAsync(token)).FirstOrDefault(b => b.Reason == "daily");
        if (latest is not null && clock.GetUtcNow() - latest.CreatedAt < TimeSpan.FromDays(1)) return false;
        await maintenance.RunAsync("local-cli", "system", "backup.daily", false,
            () => maintenance.Backups.CreateAsync("daily", token), token: token);
        return true;
    }
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        while (!stoppingToken.IsCancellationRequested)
        {
            try
            {
                await CreateIfDueAsync(stoppingToken);
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested) { break; }
            catch (Exception error) when (error is IOException or InvalidDataException or UnauthorizedAccessException or System.Text.Json.JsonException or System.Security.Cryptography.CryptographicException)
            { logger.LogWarning("Daily local backup was not created. Check backup storage in the admin panel."); }
            try { await Task.Delay(TimeSpan.FromHours(1), clock, stoppingToken); }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested) { break; }
        }
    }
}
