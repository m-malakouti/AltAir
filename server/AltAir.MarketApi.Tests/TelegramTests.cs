using AltAir.MarketApi;
using System.Text.Json;

public class TelegramTests
{
    [Fact]
    public void AcceptsChannelIdentifiers()
    {
        Assert.True(TelegramWorker.ValidChannelId("@example_channel"));
        Assert.True(TelegramWorker.ValidChannelId("-1001234567890"));
        Assert.False(TelegramWorker.ValidChannelId("1234567890"));
        Assert.False(TelegramWorker.ValidChannelId("https://t.me/example"));
    }

    [Fact]
    public void PricesAreSelectedAndOldValuesAreMarked()
    {
        var now = DateTimeOffset.Parse("2026-11-30T12:00:00Z");
        var quote = new DollarQuote("USD_FREE_SELL", 100, now.AddHours(-3), now, 7200, false, "نوسان", "https://www.navasan.net/",
            [new CurrencyRate("EUR", 200, now, 20)]);
        Assert.Null(TelegramWorker.FormatPrices(quote, [], now));
        var text = TelegramWorker.FormatPrices(quote, ["USD", "EUR", "UNKNOWN"], now)!;
        Assert.Contains("🇺🇸 دلار آمریکا: 100 تومان", text);
        Assert.Contains("قدیمی یا تأییدنشده", text);
        Assert.Contains("🇪🇺 یورو: 200 تومان", text);
        Assert.Contains("+11.11%", text);
        Assert.DoesNotContain("🟢", text);
        Assert.DoesNotContain("UTC", text);
        Assert.DoesNotContain("UNKNOWN", text);
    }

    [Fact]
    public void RankingRequiresTenDistinctRanksAndSortsThem()
    {
        var now = DateTimeOffset.Parse("2026-11-30T12:00:00Z");
        var entries = Enumerable.Range(1, 10).Reverse().Select(rank => new {
            id = $"coin-{rank}", rank, symbol = "BTC", name = "Bitcoin", last_updated = now,
            quotes = new { USD = new { price = 100m, percent_change_24h = -2.34m } }
        }).ToArray();
        using var document = JsonDocument.Parse(JsonSerializer.Serialize(entries));
        var ranking = CryptoRankingService.Parse(document.RootElement, now);
        Assert.Equal(10, ranking.Count);
        Assert.Equal(1, ranking[0].Rank);
        Assert.Contains("-2.34%", TelegramWorker.FormatRankings(ranking, now));
        Assert.DoesNotContain("منبع:", TelegramWorker.FormatRankings(ranking, now));
        using var incomplete = JsonDocument.Parse(JsonSerializer.Serialize(entries.Take(9)));
        Assert.Throws<InvalidDataException>(() => CryptoRankingService.Parse(incomplete.RootElement, now));
    }

    [Theory]
    [InlineData("0", "")]
    [InlineData("0.001", "")]
    [InlineData("-0.001", "")]
    [InlineData("2.5", "\u2066+2.50%\u2069")]
    [InlineData("-3.2", "\u2066-3.20%\u2069")]
    public void ChangesHaveMatchingDirection(string value, string expected) =>
        Assert.Equal(expected, TelegramWorker.FormatChange(decimal.Parse(value, System.Globalization.CultureInfo.InvariantCulture)));

    [Fact]
    public void HeaderUsesPersianCalendarAndTehranDayRollover() =>
        Assert.Equal("📅 ۱۴۰۵/۰۱/۰۱  🕒 ۰۰:۳۰", TelegramWorker.FormatHeader(DateTimeOffset.Parse("2026-03-20T21:00:00Z")));

    [Fact]
    public void HtmlEmphasizesRequestedLabelsAndEscapesOtherMarkup()
    {
        var html = TelegramWorker.FormatHtml("دلار آمریکا و گرم طلای ۱۸ عیار <test> &");
        Assert.Contains("<b>دلار آمریکا</b>", html);
        Assert.Contains("<b>گرم طلای ۱۸ عیار</b>", html);
        Assert.Contains("&lt;test&gt; &amp;", html);
        Assert.Contains("<b>دلار آمریکا: 300,000 تومان</b>", TelegramWorker.FormatHtml("دلار آمریکا: 300,000 تومان  🟢 +1.00%"));
    }

    [Fact]
    public void StablecoinsAreExcludedAndReplacedByNextRankedCoins()
    {
        var now = DateTimeOffset.UtcNow;
        var entries = Enumerable.Range(1, 12).Select(rank => new {
            id = $"coin-{rank}", rank, symbol = $"C{rank}", name = $"Coin {rank}", last_updated = now,
            quotes = new { USD = new { price = 10m } }
        });
        using var document = JsonDocument.Parse(JsonSerializer.Serialize(entries));
        var top = CryptoRankingService.Parse(document.RootElement, now, new HashSet<string> { "coin-3", "coin-5" });
        Assert.Equal(10, top.Count);
        Assert.DoesNotContain(top, coin => coin.Rank is 3 or 5);
        Assert.Equal(12, top[^1].Rank);
    }

    [Fact]
    public void TetherUsesItsOwnLocalPriceAndChangeInCurrencySection()
    {
        var now = DateTimeOffset.UtcNow;
        var quote = new DollarQuote("USD_FREE_SELL", 100, now, now, 7200, false, "نوسان", "https://www.navasan.net/",
            CryptoRates: [new CryptoRate("USDT", 1, now, Percent: -10, PriceToman: 110, TomanUpdatedAt: now, ChangeToman: 10)]);
        var text = TelegramWorker.FormatPrices(quote, ["USD", "USDT"], now)!;
        Assert.Contains("💵 تتر: 110 تومان  \u2066+10.00%\u2069", text);
        Assert.DoesNotContain("📊 رمزارزها", text);
    }

}
