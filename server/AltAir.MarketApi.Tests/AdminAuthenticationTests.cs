using AltAir.MarketApi;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Hosting.Server;
using Microsoft.AspNetCore.Hosting.Server.Features;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using System.Threading.RateLimiting;

namespace AltAir.MarketApi.Tests;

public sealed class AdminAuthenticationTests
{
    private const string Password = "Temporary-test-passphrase-42";

    [Fact]
    public async Task AnonymousCannotReadPrivateApisAndLocalRestrictionsStillApply()
    {
        await using var host = await Host.Start();
        foreach (var path in new[] { "/admin/api/overview", "/admin/api/users", "/admin/api/ads", "/admin/api/market/status", "/admin/api/companion" })
            Assert.Equal(HttpStatusCode.Unauthorized, (await host.Get(path)).StatusCode);
        var page = await host.Get("/admin");
        Assert.Equal(HttpStatusCode.Found, page.StatusCode);
        Assert.Equal("/admin/login", page.Headers.Location!.OriginalString);
        using var foreignHost = new HttpRequestMessage(HttpMethod.Get, "/admin/api/session");
        foreignHost.Headers.Host = "evil.example";
        Assert.Equal(HttpStatusCode.NotFound, (await host.Client.SendAsync(foreignHost)).StatusCode);
        using var foreignOrigin = new HttpRequestMessage(HttpMethod.Post, "/admin/api/session/login")
            { Content = JsonContent.Create(new { username = "admin", password = Password }) };
        foreignOrigin.Headers.Add("Origin", "https://evil.example");
        foreignOrigin.Headers.Add("X-AltAir-Admin", "1");
        Assert.Equal(HttpStatusCode.NotFound, (await host.Client.SendAsync(foreignOrigin)).StatusCode);
    }

    [Theory]
    [InlineData("owner", true, true, true)]
    [InlineData("ads", true, false, false)]
    [InlineData("support", false, true, false)]
    public async Task RolesAreEnforcedByTheActualHttpEndpoints(string role, bool ads, bool users, bool settings)
    {
        await using var host = await Host.Start(role);
        var cookie = await host.Login();
        Assert.Equal(ads ? HttpStatusCode.OK : HttpStatusCode.Forbidden, (await host.Get("/admin/api/ads", cookie)).StatusCode);
        Assert.Equal(users ? HttpStatusCode.OK : HttpStatusCode.Forbidden, (await host.Get("/admin/api/users", cookie)).StatusCode);
        Assert.Equal(users ? HttpStatusCode.OK : HttpStatusCode.Forbidden, (await host.Get("/admin/api/market/status", cookie)).StatusCode);
        Assert.Equal(users ? HttpStatusCode.OK : HttpStatusCode.Forbidden, (await host.Get("/admin/api/overview", cookie)).StatusCode);
        Assert.Equal(settings ? HttpStatusCode.OK : HttpStatusCode.Forbidden, (await host.Get("/admin/api/history", cookie)).StatusCode);
        Assert.Equal(settings ? HttpStatusCode.OK : HttpStatusCode.Forbidden, (await host.Get("/admin/api/backups", cookie)).StatusCode);
        Assert.Equal(settings ? HttpStatusCode.OK : HttpStatusCode.Forbidden, (await host.Post("/admin/api/backups", new { }, cookie)).StatusCode);
        Assert.Equal(settings ? HttpStatusCode.OK : HttpStatusCode.Forbidden,
            (await host.Post("/admin/api/market/probe", new { }, cookie)).StatusCode);
        Assert.Equal(settings ? HttpStatusCode.OK : HttpStatusCode.Forbidden,
            (await host.Post("/admin/api/settings", new AdminSettings(480, 120, 120), cookie)).StatusCode);
        Assert.Equal(settings ? HttpStatusCode.OK : HttpStatusCode.Forbidden,
            (await host.Post("/admin/api/companion", new CompanionSettings(), cookie)).StatusCode);
        Assert.Equal(ads ? HttpStatusCode.OK : HttpStatusCode.Forbidden,
            (await host.Post("/admin/api/ads", new AdCatalog(0, false, []), cookie)).StatusCode);
        Assert.Equal(ads ? HttpStatusCode.BadRequest : HttpStatusCode.Forbidden,
            (await host.Post("/admin/api/ads/upload", new { base64 = "invalid" }, cookie)).StatusCode);
        var mediaPath = "/admin/api/ads/media/" + Guid.NewGuid();
        Assert.Equal(ads ? HttpStatusCode.NotFound : HttpStatusCode.Forbidden, (await host.Get(mediaPath, cookie)).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden,
            (await host.Post("/admin/api/settings", new AdminSettings(480, 120, 120), cookie, header: false)).StatusCode);
    }

    [Fact]
    public async Task LogoutRevokesEvenAReplayedCookieAndExpiryIsAbsolute()
    {
        await using var host = await Host.Start();
        var cookie = await host.Login();
        Assert.Equal(HttpStatusCode.OK, (await host.Get("/admin/api/users", cookie)).StatusCode);
        var middle = cookie.Length / 2;
        var tampered = cookie[..middle] + (cookie[middle] == 'A' ? 'B' : 'A') + cookie[(middle + 1)..];
        Assert.Equal(HttpStatusCode.Unauthorized, (await host.Get("/admin/api/users", tampered)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await host.Post("/admin/api/session/logout", new { }, cookie)).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await host.Get("/admin/api/users", cookie)).StatusCode);
        cookie = await host.Login();
        host.Clock.Now = host.Clock.Now.AddMinutes(31);
        Assert.Equal(HttpStatusCode.Unauthorized, (await host.Get("/admin/api/users", cookie)).StatusCode);
    }

    [Fact]
    public async Task ChangingPasswordOrRoleInvalidatesExistingSessions()
    {
        await using var host = await Host.Start("ads");
        var cookie = await host.Login();
        await host.Accounts.SaveAsync("operator", "support", "A-new-test-passphrase-43");
        Assert.Equal(HttpStatusCode.Unauthorized, (await host.Get("/admin/api/ads", cookie)).StatusCode);
        Assert.Null(await host.Accounts.VerifyAsync("operator", Password, default));
        Assert.Equal("support", (await host.Accounts.VerifyAsync("operator", "A-new-test-passphrase-43", default))!.Role);
    }

    [Fact]
    public async Task WrongCredentialsAreGenericAndLoginAttemptsAreLimited()
    {
        await using var host = await Host.Start();
        var wrong = await host.Post("/admin/api/session/login", new { username = "admin", password = "wrong" });
        var unknown = await host.Post("/admin/api/session/login", new { username = "missing", password = "wrong" });
        Assert.Equal(HttpStatusCode.Unauthorized, wrong.StatusCode);
        Assert.Equal(await wrong.Content.ReadAsStringAsync(), await unknown.Content.ReadAsStringAsync());
        for (var i = 0; i < 3; i++)
            Assert.Equal(HttpStatusCode.Unauthorized, (await host.Post("/admin/api/session/login", new { username = "missing", password = "wrong" })).StatusCode);
        Assert.Equal(HttpStatusCode.TooManyRequests, (await host.Post("/admin/api/session/login", new { username = "admin", password = Password })).StatusCode);
    }

    [Fact]
    public async Task AccountsPersistWithoutPlaintextAndCorruptionDoesNotReopenAccess()
    {
        await using var host = await Host.Start();
        var cookie = await host.Login();
        var path = Path.Combine(host.DirectoryPath, "admin-accounts.json");
        Assert.DoesNotContain(Password, await File.ReadAllTextAsync(path));
        var fresh = new AdminAccounts(path);
        Assert.Equal("owner", (await fresh.VerifyAsync(" ADMIN ", Password, default))!.Role);
        await Assert.ThrowsAsync<InvalidOperationException>(() => fresh.SaveAsync("admin", "ads", Password));
        await File.WriteAllTextAsync(path, "{broken");
        Assert.Equal(HttpStatusCode.Unauthorized, (await host.Get("/admin/api/users", cookie)).StatusCode);
        Assert.Equal(HttpStatusCode.ServiceUnavailable, (await host.Post("/admin/api/session/login", new { username = "admin", password = Password })).StatusCode);
        Assert.Equal("{broken", await File.ReadAllTextAsync(path));
    }

    [Fact]
    public async Task CookieIsHttpOnlyStrictScopedAndNoBootstrapPasswordIsCreated()
    {
        await using var host = await Host.Start(provision: false);
        var session = JsonDocument.Parse(await (await host.Get("/admin/api/session")).Content.ReadAsStringAsync());
        Assert.False(session.RootElement.GetProperty("configured").GetBoolean());
        Assert.Equal(JsonValueKind.Null, session.RootElement.GetProperty("user").ValueKind);
        await Assert.ThrowsAsync<InvalidOperationException>(() => host.Accounts.SaveAsync("operator", "ads", Password));
        await Assert.ThrowsAsync<ArgumentException>(() => host.Accounts.SaveAsync("admin", "owner", "short"));
        await host.Accounts.SaveAsync("admin", "owner", Password);
        var response = await host.Post("/admin/api/session/login", new { username = "admin", password = Password });
        var cookie = Assert.Single(response.Headers.GetValues("Set-Cookie"));
        Assert.Contains("httponly", cookie, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("samesite=strict", cookie, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("path=/admin", cookie, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain(Password, cookie);
        Assert.DoesNotContain("PasswordHash", await response.Content.ReadAsStringAsync());
    }

    public sealed class Clock : TimeProvider
    {
        public DateTimeOffset Now { get; set; } = DateTimeOffset.UtcNow;
        public override DateTimeOffset GetUtcNow() => Now;
    }

    private sealed class Host : IAsyncDisposable
    {
        public string DirectoryPath { get; } = Path.Combine(Path.GetTempPath(), "altair-admin-" + Guid.NewGuid());
        public Clock Clock { get; } = new();
        public AdminAccounts Accounts { get; private set; } = null!;
        public HttpClient Client { get; private set; } = null!;
        private WebApplication app = null!;
        private string username = "admin";
        public static async Task<Host> Start(string role = "owner", bool provision = true)
        {
            var host = new Host();
            Directory.CreateDirectory(host.DirectoryPath);
            host.Accounts = new(Path.Combine(host.DirectoryPath, "admin-accounts.json"));
            if (provision)
            {
                await host.Accounts.SaveAsync("admin", "owner", Password);
                if (role != "owner") { host.username = "operator"; await host.Accounts.SaveAsync(host.username, role, Password); }
            }
            var builder = WebApplication.CreateBuilder(new WebApplicationOptions { EnvironmentName = "Development", ContentRootPath = host.DirectoryPath });
            builder.Logging.ClearProviders();
            builder.WebHost.UseUrls("http://127.0.0.1:0");
            builder.Services.AddSingleton<TimeProvider>(host.Clock);
            builder.Services.AddSingleton<IDataProtectionProvider>(new EphemeralDataProtectionProvider());
            builder.Services.AddAdminAuthentication(host.Accounts);
            builder.Services.AddSingleton(new AdminMaintenance(host.DirectoryPath, host.Clock));
            builder.Services.AddRateLimiter(options => options.AddFixedWindowLimiter("auth", limiter =>
                { limiter.PermitLimit = 100; limiter.Window = TimeSpan.FromMinutes(1); }));
            builder.Services.Configure<NavasanOptions>(_ => { });
            builder.Services.AddHttpClient();
            builder.Services.AddSingleton<NavasanService>();
            builder.Services.AddSingleton(new AdminSettingsStore(Path.Combine(host.DirectoryPath, "admin-settings.json")));
            builder.Services.AddSingleton(new CompanionSettingsStore(Path.Combine(host.DirectoryPath, "companion-settings.json")));
            builder.Services.AddSingleton(new AdStore(Path.Combine(host.DirectoryPath, "ads")));
            builder.Services.AddSingleton(new ProfileStore(new EphemeralDataProtectionProvider(), Path.Combine(host.DirectoryPath, "profiles")));
            builder.Services.AddSingleton<AuthService>();
            host.app = builder.Build();
            host.app.UseRateLimiter();
            host.app.MapAdmin();
            await host.app.StartAsync();
            var address = host.app.Services.GetRequiredService<IServer>().Features.Get<IServerAddressesFeature>()!.Addresses.Single();
            host.Client = new(new HttpClientHandler { AllowAutoRedirect = false, UseCookies = false }) { BaseAddress = new(address) };
            return host;
        }
        public Task<HttpResponseMessage> Get(string path, string? cookie = null) => Send(HttpMethod.Get, path, null, cookie, false);
        public Task<HttpResponseMessage> Post(string path, object body, string? cookie = null, bool header = true) => Send(HttpMethod.Post, path, body, cookie, header);
        private async Task<HttpResponseMessage> Send(HttpMethod method, string path, object? body, string? cookie, bool header)
        {
            using var request = new HttpRequestMessage(method, path);
            if (body is not null) request.Content = JsonContent.Create(body);
            if (cookie is not null) request.Headers.Add("Cookie", cookie);
            if (header) request.Headers.Add("X-AltAir-Admin", "1");
            return await Client.SendAsync(request);
        }
        public async Task<string> Login()
        {
            var response = await Post("/admin/api/session/login", new { username, password = Password });
            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            return response.Headers.GetValues("Set-Cookie").Last().Split(';')[0];
        }
        public async ValueTask DisposeAsync()
        {
            Client.Dispose();
            await app.DisposeAsync();
            Directory.Delete(DirectoryPath, recursive: true);
        }
    }
}
