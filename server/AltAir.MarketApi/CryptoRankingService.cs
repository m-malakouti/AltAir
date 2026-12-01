using System.Text.Json;
using System.Text.RegularExpressions;

namespace AltAir.MarketApi;

public sealed record RankedCrypto(int Rank, string Symbol, string Name, decimal PriceUsd, DateTimeOffset UpdatedAt, decimal? ChangePercent24h = null);

public sealed class CryptoRankingService(IHttpClientFactory clients)
{
    public async Task<IReadOnlyList<RankedCrypto>> GetAsync(CancellationToken token)
    {
        using var categoryResponse = await clients.CreateClient("crypto-ranking").GetAsync("https://api.coinpaprika.com/v1/tags/stablecoin?additional_fields=coins", token);
        categoryResponse.EnsureSuccessStatusCode();
        using var category = JsonDocument.Parse(await categoryResponse.Content.ReadAsStringAsync(token));
        if (!category.RootElement.TryGetProperty("coins", out var coins) || coins.ValueKind != JsonValueKind.Array)
            throw new InvalidDataException("Stablecoin classification unavailable.");
        var excluded = coins.EnumerateArray().Select(item => item.GetString() ?? "").ToHashSet(StringComparer.Ordinal);
        if (!excluded.Contains("usdt-tether") || !excluded.Contains("usdc-usdc"))
            throw new InvalidDataException("Incomplete stablecoin classification.");
        using var response = await clients.CreateClient("crypto-ranking").GetAsync("https://api.coinpaprika.com/v1/tickers?quotes=USD", HttpCompletionOption.ResponseHeadersRead, token);
        response.EnsureSuccessStatusCode();
        await using var stream = await response.Content.ReadAsStreamAsync(token);
        using var json = await JsonDocument.ParseAsync(stream, cancellationToken: token);
        return Parse(json.RootElement, DateTimeOffset.UtcNow, excluded);
    }

    public static IReadOnlyList<RankedCrypto> Parse(JsonElement root, DateTimeOffset now, IReadOnlySet<string>? excluded = null)
    {
        if (root.ValueKind != JsonValueKind.Array) throw new InvalidDataException("Invalid crypto rankings.");
        var results = new List<RankedCrypto>();
        foreach (var item in root.EnumerateArray().OrderBy(item =>
            item.TryGetProperty("rank", out var rank) && rank.ValueKind == JsonValueKind.Number && rank.TryGetInt32(out var value) ? value : int.MaxValue))
        {
            if (results.Count == 10) break;
            if (!item.TryGetProperty("rank", out var rankValue) || !rankValue.TryGetInt32(out var rank) || rank is < 1 or > 100) continue;
            if (!item.TryGetProperty("id", out var identity) || identity.ValueKind != JsonValueKind.String)
                throw new InvalidDataException("Missing crypto identity.");
            if (excluded?.Contains(identity.GetString()!) == true) continue;
            if (!item.TryGetProperty("symbol", out var symbolValue) || symbolValue.ValueKind != JsonValueKind.String ||
                !item.TryGetProperty("name", out var nameValue) || nameValue.ValueKind != JsonValueKind.String ||
                !item.TryGetProperty("last_updated", out var timeValue) || timeValue.ValueKind != JsonValueKind.String ||
                !timeValue.TryGetDateTimeOffset(out var updated) || updated > now.AddMinutes(5) || updated < DateTimeOffset.UnixEpoch ||
                !item.TryGetProperty("quotes", out var quotes) || !quotes.TryGetProperty("USD", out var usd) ||
                !usd.TryGetProperty("price", out var value) || !value.TryGetDecimal(out var price) || price <= 0 || price > 1_000_000_000_000m)
                throw new InvalidDataException("Invalid ranked crypto data.");
            var symbol = symbolValue.GetString()!;
            var name = nameValue.GetString()!;
            if (!Regex.IsMatch(symbol, @"^[A-Za-z0-9]{1,15}$") || name.Length is < 1 or > 80 || name.Any(char.IsControl))
                throw new InvalidDataException("Invalid crypto identity.");
            decimal? percent = usd.TryGetProperty("percent_change_24h", out var change) && change.ValueKind == JsonValueKind.Number && change.TryGetDecimal(out var parsed) && parsed >= -100 && parsed <= 1_000_000 ? parsed : null;
            results.Add(new(rank, symbol.ToUpperInvariant(), name, price, updated, percent));
        }
        var top = results.OrderBy(item => item.Rank).Take(10).ToArray();
        if (top.Length != 10 || top.Select(item => item.Rank).Distinct().Count() != 10)
            throw new InvalidDataException("Incomplete crypto rankings.");
        return top;
    }
}
