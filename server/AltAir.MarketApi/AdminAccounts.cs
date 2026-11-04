using Microsoft.AspNetCore.Identity;
using Microsoft.Extensions.Options;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;

namespace AltAir.MarketApi;

public sealed record AdminAccount(string Username, string Role, string PasswordHash, string Stamp);
public sealed record AdminAccountFile([property: JsonRequired] int Version,
    [property: JsonRequired] AdminAccount[] Accounts);

public sealed class AdminAccounts(string path, AdminMaintenance? maintenance = null)
{
    private readonly SemaphoreSlim gate = new(1, 1);
    private readonly PasswordHasher<AdminAccount> hasher = new(Options.Create(new PasswordHasherOptions { IterationCount = 600_000 }));
    private static readonly AdminAccount Dummy = new("unknown", "support", "", "");
    private readonly string dummyHash = new PasswordHasher<AdminAccount>(Options.Create(
        new PasswordHasherOptions { IterationCount = 600_000 })).HashPassword(Dummy, Guid.NewGuid().ToString());

    public static bool ValidRole(string? role) => role is "owner" or "ads" or "support";
    public static string Normalize(string username) => username.Trim().ToLowerInvariant();
    public static bool ValidUsername(string? username) => username is not null &&
        Regex.IsMatch(username, "^[a-z0-9._-]{3,64}$", RegexOptions.CultureInvariant);

    private async Task<AdminAccount[]> ReadCore(CancellationToken token)
    {
        string json;
        try { json = await File.ReadAllTextAsync(path, token); }
        catch (FileNotFoundException) { return []; }
        catch (DirectoryNotFoundException) { return []; }
        var file = JsonSerializer.Deserialize<AdminAccountFile>(json);
        if (file is null || file.Version != 1 || file.Accounts is not { Length: > 0 and <= 100 } ||
            !file.Accounts.Any(a => a?.Role == "owner") ||
            file.Accounts.Any(a => a is null || !ValidUsername(a.Username) || !ValidRole(a.Role) ||
                a.PasswordHash is not { Length: >= 80 and <= 512 } || !Guid.TryParseExact(a.Stamp, "N", out _)) ||
            file.Accounts.Select(a => a.Username).Distinct(StringComparer.Ordinal).Count() != file.Accounts.Length)
            throw new InvalidDataException("Invalid admin account store");
        return file.Accounts;
    }

    public async Task<AdminAccount[]> ReadAsync(CancellationToken token = default)
    {
        await gate.WaitAsync(token);
        try { return await ReadCore(token); }
        finally { gate.Release(); }
    }

    public async Task<AdminAccount?> VerifyAsync(string? username, string? password, CancellationToken token)
    {
        if (username is not { Length: <= 64 } || password is not { Length: >= 1 and <= 256 }) return null;
        var normalized = Normalize(username);
        var account = (await ReadAsync(token)).FirstOrDefault(a => a.Username == normalized);
        try
        {
            var verified = hasher.VerifyHashedPassword(account ?? Dummy, account?.PasswordHash ?? dummyHash, password);
            return account is not null && verified != PasswordVerificationResult.Failed ? account : null;
        }
        catch (FormatException) { throw new InvalidDataException("Invalid admin password hash"); }
    }

    // Provisioning is deliberately local CLI-only, never an anonymous web endpoint.
    public async Task SaveAsync(string username, string role, string password, CancellationToken token = default)
    {
        if (maintenance is null) await SaveCoreAsync(username, role, password, token);
        else await maintenance.RunAsync("local-cli", "system", "admin.account.update", true, async () =>
        {
            await SaveCoreAsync(username, role, password, token);
            return true;
        }, token: token);
    }
    private async Task SaveCoreAsync(string username, string role, string password, CancellationToken token)
    {
        username = Normalize(username);
        if (!ValidUsername(username) || !ValidRole(role) || password.Length is < 12 or > 256 || string.IsNullOrWhiteSpace(password))
            throw new ArgumentException("Username, role or password is invalid");
        await gate.WaitAsync(token);
        try
        {
            Directory.CreateDirectory(Path.GetDirectoryName(path)!);
            using var lease = new FileStream(path + ".lock", FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.None);
            var accounts = (await ReadCore(token)).Where(a => a.Username != username).ToList();
            if (accounts.Count >= 100 || (role != "owner" && !accounts.Any(a => a.Role == "owner")))
                throw new InvalidOperationException("At least one owner is required; at most 100 admins are supported");
            var account = new AdminAccount(username, role, "", Guid.NewGuid().ToString("N"));
            accounts.Add(account with { PasswordHash = hasher.HashPassword(account, password) });
            Directory.CreateDirectory(Path.GetDirectoryName(path)!);
            await File.WriteAllTextAsync(path + ".tmp", JsonSerializer.Serialize(new AdminAccountFile(1, accounts.ToArray())), token);
            File.Move(path + ".tmp", path, true);
        }
        finally { gate.Release(); }
    }
}

public static class AdminSetup
{
    public static async Task RunAsync(AdminAccounts accounts, string username, string role)
    {
        if (!AdminAccounts.ValidUsername(AdminAccounts.Normalize(username)) || !AdminAccounts.ValidRole(role))
            throw new ArgumentException("Use a 3-64 character ASCII username and owner, ads or support role");
        if (Console.IsInputRedirected) throw new InvalidOperationException("Run admin setup in an interactive terminal");
        while (true)
        {
            Console.Write("Password (12-256 characters, typing is invisible): ");
            var password = ReadPassword();
            if (password.Length is < 12 or > 256 || string.IsNullOrWhiteSpace(password))
            {
                Console.WriteLine("Use 12-256 characters; a blank password is not allowed. Please try again.");
                continue;
            }
            Console.Write("Confirm password: ");
            if (password != ReadPassword())
            {
                Console.WriteLine("Passwords did not match. Please enter the password again.");
                continue;
            }
            await accounts.SaveAsync(username, role, password);
            Console.WriteLine("Admin account saved. Existing sessions for this account are invalidated.");
            return;
        }
    }

    private static string ReadPassword()
    {
        var value = new System.Text.StringBuilder();
        while (true)
        {
            var key = Console.ReadKey(intercept: true);
            if (key.Key == ConsoleKey.Enter) { Console.WriteLine(); return value.ToString(); }
            if (key.Key == ConsoleKey.Backspace) { if (value.Length > 0) value.Length--; }
            else if (!char.IsControl(key.KeyChar) && value.Length < 257) value.Append(key.KeyChar);
        }
    }
}
