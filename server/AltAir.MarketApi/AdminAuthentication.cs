using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.Cookies;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Threading.RateLimiting;

namespace AltAir.MarketApi;

public sealed class AdminSessions(TimeProvider clock)
{
    private readonly Dictionary<string, (string Username, DateTimeOffset ExpiresAt)> sessions = [];
    private readonly object gate = new();
    public string Create(string username)
    {
        lock (gate)
        {
            foreach (var expiredId in sessions.Where(s => s.Value.ExpiresAt <= clock.GetUtcNow()).Select(s => s.Key).ToArray()) sessions.Remove(expiredId);
            if (sessions.Count >= 1024) throw new InvalidOperationException("Admin session capacity reached");
            var id = Convert.ToHexString(RandomNumberGenerator.GetBytes(32));
            sessions[id] = (username, clock.GetUtcNow().AddMinutes(30));
            return id;
        }
    }
    public bool Valid(string? id, string? username)
    {
        lock (gate) return id is not null && sessions.TryGetValue(id, out var session) &&
            session.Username == username && session.ExpiresAt > clock.GetUtcNow();
    }
    public void Revoke(string? id) { lock (gate) { if (id is not null) sessions.Remove(id); } }
}

public static class AdminAuthentication
{
    public const string Scheme = "AltAirAdmin";
    public const string SessionClaim = "admin-session";
    public const string StampClaim = "admin-stamp";
    public sealed record LoginInput(string? Username, string? Password);

    public static void AddAdminAuthentication(this IServiceCollection services, AdminAccounts accounts)
    {
        services.AddSingleton(accounts);
        services.AddSingleton<AdminSessions>();
        services.AddRateLimiter(options =>
        {
            options.RejectionStatusCode = StatusCodes.Status429TooManyRequests;
            options.AddPolicy("admin-login", context => RateLimitPartition.GetFixedWindowLimiter(
                context.Connection.RemoteIpAddress?.ToString() ?? "unknown", _ => new FixedWindowRateLimiterOptions
                { PermitLimit = 5, Window = TimeSpan.FromMinutes(1), QueueLimit = 0, AutoReplenishment = true }));
        });
        services.AddAuthentication().AddCookie(Scheme, options =>
        {
            options.Cookie.Name = "AltAir.Admin";
            options.Cookie.Path = "/admin";
            options.Cookie.HttpOnly = true;
            options.Cookie.SameSite = SameSiteMode.Strict;
            options.Cookie.SecurePolicy = CookieSecurePolicy.SameAsRequest;
            options.ExpireTimeSpan = TimeSpan.FromMinutes(30);
            options.SlidingExpiration = false;
            options.Events.OnValidatePrincipal = async context =>
            {
                var principal = context.Principal;
                var username = principal?.Identity?.Name;
                var sessions = context.HttpContext.RequestServices.GetRequiredService<AdminSessions>();
                var valid = sessions.Valid(principal?.FindFirstValue(SessionClaim), username);
                if (valid)
                {
                    try
                    {
                        var account = (await accounts.ReadAsync(context.HttpContext.RequestAborted)).FirstOrDefault(a => a.Username == username);
                        valid = account is not null && account.Stamp == principal?.FindFirstValue(StampClaim) &&
                            account.Role == principal?.FindFirstValue(ClaimTypes.Role);
                    }
                    catch (Exception error) when (error is IOException or InvalidDataException or UnauthorizedAccessException or System.Text.Json.JsonException)
                    { valid = false; }
                }
                if (!valid)
                {
                    sessions.Revoke(principal?.FindFirstValue(SessionClaim));
                    context.RejectPrincipal();
                    await context.HttpContext.SignOutAsync(Scheme);
                }
            };
        });
    }

    public static bool PublicPath(string path) => path is "/admin/login" or "/admin/login.js" or
        "/admin/admin.css" or "/admin/fonts/Vazirmatn-Variable.woff2" or "/admin/api/session" or
        "/admin/api/session/login" or "/admin/api/session/logout";

    public static bool Permitted(string? role, string method, string path)
    {
        if (!AdminAccounts.ValidRole(role)) return false;
        if (path is "/admin" or "/admin/" or "/admin/session.js" or "/admin/admin.js" or "/admin/market.js" or "/admin/ads.js" or "/admin/maintenance.js") return method == "GET";
        if (path is "/admin/api/history" or "/admin/api/backups") return role == "owner" && (method == "GET" || (path == "/admin/api/backups" && method == "POST"));
        if (path == "/admin/api/ads" || path == "/admin/api/ads/upload" || path.StartsWith("/admin/api/ads/media/", StringComparison.Ordinal))
            return role is "owner" or "ads";
        if (method == "GET" && path is "/admin/api/overview" or "/admin/api/users" or "/admin/api/market/status" or "/admin/api/companion")
            return role is "owner" or "support";
        return role == "owner" && method == "POST" && path is "/admin/api/settings" or "/admin/api/market/probe" or "/admin/api/companion";
    }

    public static void MapAdminSessions(this RouteGroupBuilder routes)
    {
        routes.MapGet("/api/session", async (HttpContext http, AdminAccounts accounts) =>
        {
            var result = await http.AuthenticateAsync(Scheme);
            return Results.Ok(new { configured = (await accounts.ReadAsync(http.RequestAborted)).Length > 0,
                user = result.Succeeded ? new { username = result.Principal.Identity!.Name,
                    role = result.Principal.FindFirstValue(ClaimTypes.Role) } : null });
        });
        routes.MapPost("/api/session/login", async (LoginInput input, HttpContext http, AdminAccounts accounts, AdminSessions sessions) =>
        {
            var account = await accounts.VerifyAsync(input.Username, input.Password, http.RequestAborted);
            if (account is null) return Results.Json(new { code = "invalid_credentials" }, statusCode: 401);
            // Re-authentication replaces this browser's previous server-side session.
            var previous = await http.AuthenticateAsync(Scheme);
            sessions.Revoke(previous.Principal?.FindFirstValue(SessionClaim));
            string session;
            try { session = sessions.Create(account.Username); }
            catch (InvalidOperationException) { return Results.Json(new { code = "admin_sessions_unavailable" }, statusCode: 503); }
            var principal = new ClaimsPrincipal(new ClaimsIdentity(new[] {
                new Claim(ClaimTypes.Name, account.Username), new Claim(ClaimTypes.Role, account.Role),
                new Claim(StampClaim, account.Stamp), new Claim(SessionClaim, session)
            }, Scheme));
            await http.SignInAsync(Scheme, principal, new AuthenticationProperties { IsPersistent = false, AllowRefresh = false });
            return Results.Ok(new { username = account.Username, role = account.Role });
        }).RequireRateLimiting("admin-login");
        routes.MapPost("/api/session/logout", async (HttpContext http, AdminSessions sessions) =>
        {
            var result = await http.AuthenticateAsync(Scheme);
            sessions.Revoke(result.Principal?.FindFirstValue(SessionClaim));
            await http.SignOutAsync(Scheme);
            return Results.Ok(new { ok = true });
        });
    }
}
