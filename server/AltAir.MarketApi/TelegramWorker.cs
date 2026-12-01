using System.Net.Http.Json;
using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.Extensions.Options;

namespace AltAir.MarketApi;

public sealed class TelegramOptions
{
    public bool Enabled { get; set; }
    public string BotToken { get; set; } = "";
    public string ChannelId { get; set; } = "";
    public int IntervalMinutes { get; set; } = 10;
    public bool IncludeTopCrypto { get; set; }
    public string[] Instruments { get; set; } = [];
}

public sealed class TelegramWorker(
    IHttpClientFactory clients, IOptions<TelegramOptions> configured, NavasanService market, CryptoRankingService rankings,
    ILogger<TelegramWorker> logger, TelegramDailyPublisher publisher) : BackgroundService
{
    private readonly TelegramOptions options = configured.Value;

    public static bool ValidChannelId(string? value) => value is not null &&
        (Regex.IsMatch(value, @"^@[A-Za-z0-9_]{5,32}$") || Regex.IsMatch(value, @"^-100[0-9]{5,17}$"));

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        if (!options.Enabled) return;
        if (string.IsNullOrWhiteSpace(options.BotToken) || options.BotToken.Any(char.IsWhiteSpace) ||
            !ValidChannelId(options.ChannelId) || options.IntervalMinutes is < 1 or > 1440 ||
            options.Instruments is null)
        {
            logger.LogError("Telegram channel configuration is invalid; worker is disabled.");
            return;
        }
        logger.LogInformation("Telegram channel worker started.");
        using var timer = new PeriodicTimer(TimeSpan.FromMinutes(options.IntervalMinutes));
        do
        {
            try
            {
                if (options.Instruments.Length > 0 || options.IncludeTopCrypto)
                    await PublishAsync(stoppingToken);
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested) { break; }
            catch (Exception error) when (error is HttpRequestException or TaskCanceledException or JsonException or
                InvalidOperationException or IOException or UnauthorizedAccessException or InvalidDataException)
            {
                // Tokens occur in request URLs. Never log exception text or request URLs.
                logger.LogWarning("Telegram channel publication failed ({ErrorType}, HTTP {HttpStatus}); retrying at the next interval.",
                    error.GetType().Name, (error as HttpRequestException)?.StatusCode);
            }
        } while (await timer.WaitForNextTickAsync(stoppingToken));
    }

    private async Task PublishAsync(CancellationToken token)
    {
        DollarQuote quote;
        try { quote = await market.GetQuoteAsync(token); }
        catch (MarketUnavailableException) { logger.LogWarning("Market data unavailable; publication skipped."); return; }
        var text = FormatPrices(quote, options.Instruments, DateTimeOffset.UtcNow);
        if (options.IncludeTopCrypto)
        {
            string cryptoText;
            try { cryptoText = FormatRankings(await rankings.GetAsync(token), DateTimeOffset.UtcNow); }
            catch (Exception error) when (error is HttpRequestException or TaskCanceledException or JsonException or InvalidDataException or InvalidOperationException)
            {
                if (token.IsCancellationRequested) throw new OperationCanceledException(token);
                logger.LogWarning("Crypto ranking unavailable.");
                cryptoText = "📊 ۱۰ رمزارز برتر بدون استیبل‌کوین\nدر حال حاضر در دسترس نیست.";
            }
            text = text is null ? cryptoText : text + SectionDivider + cryptoText;
        }
        if (text is null) { logger.LogWarning("No selected prices available; publication skipped."); return; }
        text = FormatHeader(DateTimeOffset.UtcNow) + "\n\n" + text;
        using var chatResponse = await clients.CreateClient("telegram").PostAsJsonAsync(
            $"https://api.telegram.org/bot{options.BotToken}/getChat", new { chat_id = options.ChannelId }, token);
        chatResponse.EnsureSuccessStatusCode();
        using var chatDocument = JsonDocument.Parse(await chatResponse.Content.ReadAsStringAsync(token));
        if (!chatDocument.RootElement.TryGetProperty("ok", out var chatOk) || chatOk.ValueKind != JsonValueKind.True ||
            !chatDocument.RootElement.TryGetProperty("result", out var chat) ||
            !chat.TryGetProperty("type", out var type) || type.GetString() != "channel")
            throw new InvalidDataException("Telegram destination is not a channel.");
        var created = await publisher.PublishAsync(FormatHtml(text), token);
        logger.LogInformation(created ? "Telegram daily message created." : "Telegram daily message updated.");
    }

    public static string FormatRankings(IEnumerable<RankedCrypto> rankings, DateTimeOffset now)
    {
        var coins = rankings.ToArray();
        var lines = coins.Select(item =>
            $"{CryptoEmoji(item.Symbol)} {item.Symbol}  ·  ${item.PriceUsd.ToString(item.PriceUsd >= 1 ? "N2" : "0.####", System.Globalization.CultureInfo.InvariantCulture)}  {FormatChange(item.ChangePercent24h)}".TrimEnd());
        var warning = coins.Any(item => now - item.UpdatedAt > TimeSpan.FromHours(2)) ? "\n⚠️ دادهٔ رمزارزها قدیمی است." : "";
        return "🏆 ۱۰ رمزارز برتر بدون استیبل‌کوین · تغییرات ۲۴ ساعت\n" + string.Join("\n", lines) + warning;
    }

    public static string FormatHeader(DateTimeOffset now)
    {
        var tehran = TimeZoneInfo.ConvertTime(now, TimeZoneInfo.FindSystemTimeZoneById("Asia/Tehran"));
        var calendar = new System.Globalization.PersianCalendar();
        var date = tehran.DateTime;
        var text = FormattableString.Invariant($"📅 {calendar.GetYear(date):0000}/{calendar.GetMonth(date):00}/{calendar.GetDayOfMonth(date):00}  🕒 {tehran:HH:mm}");
        return string.Concat(text.Select(character => character is >= '0' and <= '9' ? (char)('۰' + character - '0') : character));
    }

    private const string SectionDivider = "\n━━━━━━━━━━━━\n";

    public static string FormatHtml(string text) => Regex.Replace(
        text.Replace("&", "&amp;").Replace("<", "&lt;").Replace(">", "&gt;"),
        @"(دلار آمریکا|گرم طلای ۱۸ عیار)(: [0-9,.]+ تومان)?", "<b>$1$2</b>");

    private static string CryptoEmoji(string symbol) => symbol switch
    {
        "BTC" => "₿", "ETH" => "💎", "USDT" or "USDC" => "💵",
        "BNB" => "🔶", "SOL" => "☀️", "XRP" => "✕", "TRX" => "🔺", _ => "🪙"
    };

    public static string FormatChange(decimal? percent)
    {
        if (percent is null) return "—";
        var rounded = decimal.Round(percent.Value, 2, MidpointRounding.AwayFromZero);
        if (rounded == 0) return "";
        // Keep sign, number and percent in one LTR isolate inside the Persian message.
        return $"\u2066{rounded.ToString("+0.00;-0.00;0.00", System.Globalization.CultureInfo.InvariantCulture)}%\u2069";
    }

    public static string? FormatPrices(DollarQuote quote, IEnumerable<string> instruments, DateTimeOffset now)
    {
        var fiat = new List<string>();
        var metals = new List<string>();
        var cryptoLines = new List<string>();
        var hasPrice = false;
        var hasStalePrice = false;
        var names = new Dictionary<string, string>
        {
            ["USD"] = "دلار آمریکا", ["USDT"] = "تتر", ["EUR"] = "یورو", ["CAD"] = "دلار کانادا",
            ["GBP"] = "پوند انگلیس", ["AED"] = "درهم امارات",
            ["GOLD_18"] = "گرم طلای ۱۸ عیار", ["GOLD_MELTED"] = "مثقال طلای آب‌شده",
            ["COIN_IMAMI"] = "سکه امامی", ["COIN_BAHAR"] = "سکه بهار آزادی",
            ["COIN_HALF"] = "نیم‌سکه", ["COIN_QUARTER"] = "ربع‌سکه", ["COIN_GRAM"] = "سکه گرمی"
        };
        var emojis = new Dictionary<string, string>
        {
            ["USD"] = "🇺🇸", ["USDT"] = "💵", ["EUR"] = "🇪🇺", ["CAD"] = "🇨🇦", ["GBP"] = "🇬🇧", ["AED"] = "🇦🇪",
            ["GOLD_18"] = "✨", ["GOLD_MELTED"] = "🏅"
        };
        foreach (var code in instruments.Distinct(StringComparer.OrdinalIgnoreCase))
        {
            var normalized = code.ToUpperInvariant();
            var rate = quote.Rates?.FirstOrDefault(item => item.Code == normalized);
            var crypto = quote.CryptoRates?.FirstOrDefault(item => item.Code == normalized);
            if (!names.ContainsKey(normalized) && crypto is null) continue;
            var isCrypto = !names.ContainsKey(normalized);
            var price = normalized == "USD" ? quote.PriceToman : normalized == "USDT" ? crypto?.PriceToman : isCrypto ? crypto?.PriceUsd : rate?.PriceToman;
            var updated = normalized == "USD" ? quote.UpdatedAt : normalized == "USDT" ? crypto?.TomanUpdatedAt : isCrypto ? crypto?.UpdatedAt : rate?.UpdatedAt;
            var lines = isCrypto ? cryptoLines : normalized.StartsWith("GOLD_") || normalized.StartsWith("COIN_") ? metals : fiat;
            var label = names.GetValueOrDefault(normalized, normalized);
            if (price is null || updated is null) { lines.Add($"{label}: در دسترس نیست"); continue; }
            hasPrice = true;
            var stale = quote.FetchFailed || now - updated.Value > TimeSpan.FromSeconds(quote.StaleAfterSeconds);
            hasStalePrice |= stale;
            var localChange = normalized == "USDT" ? crypto?.ChangeToman : rate?.ChangeToman;
            decimal? percent = isCrypto ? crypto?.Percent : localChange is { } change && price.Value - change > 0
                ? change / (price.Value - change) * 100 : null;
            var digits = isCrypto ? "N2" : "N0";
            var unit = isCrypto ? "دلار" : "تومان";
            var emoji = emojis.GetValueOrDefault(normalized, "🪙");
            lines.Add($"{emoji} {label}: {price.Value.ToString(digits, System.Globalization.CultureInfo.InvariantCulture)} {unit}  {FormatChange(percent)}".TrimEnd());
        }
        if (!hasPrice) return null;
        var sections = new List<string>();
        if (fiat.Count > 0) sections.Add("💱 نرخ ارز\n" + string.Join("\n", fiat));
        if (metals.Count > 0) sections.Add("🪙 طلا و سکه\n" + string.Join("\n", metals));
        if (cryptoLines.Count > 0) sections.Add("📊 رمزارزها\n" + string.Join("\n", cryptoLines));
        return string.Join(SectionDivider, sections) +
            "\nتغییرات نسبت به روز قبل" + (hasStalePrice ? "\n⚠️ برخی نرخ‌ها قدیمی یا تأییدنشده‌اند." : "");
    }
}
