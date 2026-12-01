using AltAir.MarketApi;
using Microsoft.Extensions.Options;
using System.Net;
using System.Text;
using System.Text.Json;

public class TelegramDailyPublisherTests
{
    private sealed class Clock : TimeProvider
    {
        public DateTimeOffset Now = DateTimeOffset.Parse("2026-11-30T20:29:00Z");
        public override DateTimeOffset GetUtcNow() => Now;
    }
    private sealed class Handler : HttpMessageHandler, IHttpClientFactory
    {
        public List<(string Method, int? MessageId)> Requests = [];
        public bool RejectEdit;
        public bool Unchanged;
        private int id = 100;
        public HttpClient CreateClient(string name) => new(this, disposeHandler: false);
        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken token)
        {
            using var body = JsonDocument.Parse(await request.Content!.ReadAsStringAsync(token));
            int? messageId = body.RootElement.TryGetProperty("message_id", out var value) ? value.GetInt32() : null;
            var method = request.RequestUri!.Segments[^1];
            Requests.Add((method, messageId));
            if (method == "editMessageText" && (RejectEdit || Unchanged))
                return new(HttpStatusCode.BadRequest) { Content = new StringContent(JsonSerializer.Serialize(new { ok = false, description = Unchanged ? "Bad Request: message is not modified" : "Bad Request: message to edit not found" })) };
            return new(HttpStatusCode.OK) { Content = new StringContent(JsonSerializer.Serialize(new { ok = true, result = new { message_id = messageId ?? ++id } }), Encoding.UTF8, "application/json") };
        }
    }

    [Fact]
    public async Task EditsSameMessageAcrossRestartAndCreatesNewMessageAfterTehranMidnight()
    {
        var directory = Path.Combine(Path.GetTempPath(), "altair-daily-" + Guid.NewGuid());
        try
        {
            var store = new TelegramDailyMessageStore(Path.Combine(directory, "state.json"));
            using var handler = new Handler();
            var clock = new Clock();
            var options = Options.Create(new TelegramOptions { ChannelId = "@AltAir360", BotToken = "test" });
            using (var first = new TelegramDailyPublisher(handler, options, store, clock))
                Assert.True(await first.PublishAsync("first", default));
            using var restarted = new TelegramDailyPublisher(handler, options, store, clock);
            Assert.False(await restarted.PublishAsync("updated", default));
            Assert.Equal(("editMessageText", (int?)101), handler.Requests[1]);
            clock.Now = clock.Now.AddMinutes(2); // Crosses midnight in Tehran, still the same UTC date.
            Assert.True(await restarted.PublishAsync("next day", default));
            Assert.Equal(new[] { "sendMessage", "editMessageText", "sendMessage" }, handler.Requests.Select(item => item.Method));
            Assert.Equal(102, (await store.ReadAsync(default))!.MessageId);
        }
        finally { if (Directory.Exists(directory)) Directory.Delete(directory, true); }
    }

    [Fact]
    public async Task FailedOrUnchangedEditDoesNotCreateAnotherMessage()
    {
        var directory = Path.Combine(Path.GetTempPath(), "altair-daily-" + Guid.NewGuid());
        try
        {
            var store = new TelegramDailyMessageStore(Path.Combine(directory, "state.json"));
            using var handler = new Handler();
            using var publisher = new TelegramDailyPublisher(handler, Options.Create(new TelegramOptions { ChannelId = "@AltAir360", BotToken = "test" }), store, new Clock());
            await publisher.PublishAsync("first", default);
            handler.RejectEdit = true;
            await Assert.ThrowsAsync<HttpRequestException>(() => publisher.PublishAsync("updated", default));
            handler.RejectEdit = false;
            handler.Unchanged = true;
            Assert.False(await publisher.PublishAsync("same", default));
            Assert.Single(handler.Requests, item => item.Method == "sendMessage");
        }
        finally { if (Directory.Exists(directory)) Directory.Delete(directory, true); }
    }
}
