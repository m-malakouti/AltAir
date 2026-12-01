using System.Globalization;
using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.Extensions.Options;

namespace AltAir.MarketApi;

public sealed record TelegramDailyMessage(string ChannelId, string Day, int MessageId);

public sealed class TelegramDailyMessageStore(string path)
{
    public async Task<TelegramDailyMessage?> ReadAsync(CancellationToken token)
    {
        string json;
        try { json = await File.ReadAllTextAsync(path, token); }
        catch (FileNotFoundException) { return null; }
        catch (DirectoryNotFoundException) { return null; }
        var state = JsonSerializer.Deserialize<TelegramDailyMessage>(json);
        if (state is null || state.MessageId <= 0 || !TelegramWorker.ValidChannelId(state.ChannelId) ||
            !DateOnly.TryParseExact(state.Day, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out _))
            throw new InvalidDataException("Invalid daily message state.");
        return state;
    }

    public async Task WriteAsync(TelegramDailyMessage state, CancellationToken token)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        var temporary = path + ".tmp";
        await File.WriteAllTextAsync(temporary, JsonSerializer.Serialize(state), token);
        File.Move(temporary, path, true);
    }
}

public sealed class TelegramDailyPublisher(
    IHttpClientFactory clients, IOptions<TelegramOptions> configured,
    TelegramDailyMessageStore store, TimeProvider clock) : IDisposable
{
    private readonly SemaphoreSlim gate = new(1, 1);
    private TelegramDailyMessage? remembered;
    private bool loaded;

    public static string DayFor(DateTimeOffset now) =>
        TimeZoneInfo.ConvertTime(now, TimeZoneInfo.FindSystemTimeZoneById("Asia/Tehran"))
            .ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);

    // A single service instance owns this channel and its daily message state.
    public async Task<bool> PublishAsync(string html, CancellationToken token)
    {
        await gate.WaitAsync(token);
        try
        {
            if (!loaded) { remembered = await store.ReadAsync(token); loaded = true; }
            var options = configured.Value;
            var day = DayFor(clock.GetUtcNow());
            var editing = remembered is not null && remembered.Day == day && remembered.ChannelId == options.ChannelId;
            var method = editing ? "editMessageText" : "sendMessage";
            var body = new Dictionary<string, object> { ["chat_id"] = options.ChannelId, ["text"] = html, ["parse_mode"] = "HTML" };
            if (editing) body["message_id"] = remembered!.MessageId;
            using var response = await clients.CreateClient("telegram").PostAsJsonAsync(
                $"https://api.telegram.org/bot{options.BotToken}/{method}", body, token);
            using var document = JsonDocument.Parse(await response.Content.ReadAsStringAsync(token));
            var root = document.RootElement;
            if (editing && response.StatusCode == HttpStatusCode.BadRequest &&
                root.TryGetProperty("description", out var description) && description.ValueKind == JsonValueKind.String &&
                description.GetString()!.Contains("message is not modified", StringComparison.OrdinalIgnoreCase))
                return false;
            // A failed edit never falls back to a new message in the same day.
            response.EnsureSuccessStatusCode();
            if (!root.TryGetProperty("ok", out var ok) || ok.ValueKind != JsonValueKind.True ||
                !root.TryGetProperty("result", out var result) || !result.TryGetProperty("message_id", out var id) ||
                !id.TryGetInt32(out var messageId) || messageId <= 0 || (editing && messageId != remembered!.MessageId))
                throw new InvalidDataException("Telegram did not confirm the daily message.");
            remembered = new(options.ChannelId, day, messageId);
            // Retain the confirmed ID in memory even if disk persistence fails.
            await store.WriteAsync(remembered, CancellationToken.None);
            return !editing;
        }
        finally { gate.Release(); }
    }

    public void Dispose() => gate.Dispose();
}
