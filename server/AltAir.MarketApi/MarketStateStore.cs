using System.Text.Json;
using System.Text.Json.Serialization;

namespace AltAir.MarketApi;

public sealed record MarketState(
    [property: JsonRequired] int Version,
    [property: JsonRequired] int Year,
    [property: JsonRequired] int Month,
    [property: JsonRequired] int Calls,
    [property: JsonRequired] DateTimeOffset NextAttemptAt,
    [property: JsonRequired] bool FetchFailed,
    [property: JsonRequired] DollarQuote? Cached,
    [property: JsonRequired] MarketFailure? LastFailure,
    [property: JsonRequired] MarketFetchAttempt[] Attempts);

// One server process owns this file. Shared/multi-instance accounting needs a database.
public sealed class MarketStateStore(string path)
{
    public async Task<MarketState?> ReadAsync(CancellationToken token)
    {
        string json;
        try { json = await File.ReadAllTextAsync(path, token); }
        catch (FileNotFoundException) { return null; }
        catch (DirectoryNotFoundException) { return null; }
        var state = JsonSerializer.Deserialize<MarketState>(json);
        if (state is null || state.Version != 1 || state.Year is < 1 or > 9999 ||
            state.Month is < 1 or > 12 || state.Calls < 0 || state.Attempts is null ||
            state.Attempts.Length > 20 || state.Attempts.Any(a => a is null || a.DurationMs < 0) ||
            (state.Cached is { } quote && (quote.PriceToman <= 0 || quote.StaleAfterSeconds <= 0)))
            throw new InvalidDataException("Invalid market state");
        return state;
    }

    public async Task SaveAsync(MarketState state, CancellationToken token)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        var temporary = path + ".tmp";
        await File.WriteAllTextAsync(temporary, JsonSerializer.Serialize(state), token);
        File.Move(temporary, path, true);
    }
}
