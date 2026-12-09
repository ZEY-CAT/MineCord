using System;
using System.IO;
using System.Net;
using System.Net.Http;
using System.Net.WebSockets;
using System.Text;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;

namespace MineCord.Xbox
{
    // Only our MineCord backend; this client does not accept an Xbox password,
    // scrape activity, or reuse a platform's session. Nothing persists locally.
    public sealed class MineCordConsoleClient : IDisposable
    {
        public const string Origin = "https://minecord-8vg2.onrender.com";
        private readonly Uri origin;
        private readonly CookieContainer cookies = new CookieContainer();
        private readonly HttpClient http;
        private readonly SemaphoreSlim serial = new SemaphoreSlim(1, 1);
        private readonly CancellationTokenSource stopped = new CancellationTokenSource();
        private readonly object connectionGate = new object();
        private ClientWebSocket socket;
        private bool signedIn;
        private bool disposed;
        private long nextMessage;
        private static readonly UTF8Encoding Utf8 = new UTF8Encoding(false, true);
        private const int EnvelopeLimit = 512 * 1024;

        public MineCordConsoleClient() : this(new Uri(Origin)) { }

        internal MineCordConsoleClient(Uri endpoint)
        {
            // Only internal loopback fixtures can opt into plaintext.
            if (endpoint.Scheme != "https" && !(endpoint.IsLoopback && endpoint.Scheme == "http"))
                throw new ArgumentException("MineCord requires HTTPS.", nameof(endpoint));
            origin = endpoint;
            http = new HttpClient(new HttpClientHandler
            {
                AllowAutoRedirect = false,
                UseCookies = false
            });
        }

        public Task<string> SignInAsync(string username, string password)
        {
            return Run<string>(async ct =>
            {
                if (signedIn) throw new InvalidOperationException("Sign out before changing accounts.");
                DropConnection();
                try
                {
                    using (var request = Request(HttpMethod.Post, "/api/auth/login", false))
                    {
                        request.Content = new StringContent(
                            Utf8.GetString(Payload(("username", username.Trim()), ("password", password))),
                            Utf8, "application/json");
                        using (var response = await http.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, ct))
                        {
                            if (response.StatusCode != HttpStatusCode.OK)
                                throw new InvalidOperationException("MineCord sign-in failed. Check your credentials and try again.");
                            var user = (await ReadHttpAsync(response, ct)).GetProperty("user");
                            var name = Text(user, "username");
                            if (string.IsNullOrWhiteSpace(name))
                                throw new InvalidDataException("MineCord returned an invalid account.");
                            SetSessionCookie(response);
                            signedIn = true;
                            return name;
                        }
                    }
                }
                catch
                {
                    ClearSession();
                    throw;
                }
            });
        }

        public Task<bool> SignOutAsync()
        {
            return Run<bool>(async ct =>
            {
                try
                {
                    if (!signedIn) return true;
                    using (var request = Request(HttpMethod.Post, "/api/auth/logout", true))
                    using (var response = await http.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, ct))
                        return response.IsSuccessStatusCode;
                }
                finally { ClearSession(); }
            });
        }

        public Task<JsonElement> DirectoryAsync()
        {
            return Run<JsonElement>(ct => ExchangeAsync(Payload(("type", "hello")),
                value => Text(value, "type") == "ready", true, ct));
        }

        public Task<JsonElement> HistoryAsync(string peer)
        {
            return Run<JsonElement>(async ct =>
            {
                var frame = await ExchangeAsync(Payload(("type", "dm_history"), ("username", peer)),
                    value => Text(value, "type") == "dm_history" &&
                        StringComparer.OrdinalIgnoreCase.Equals(Text(value, "username"), peer), true, ct);
                return frame.GetProperty("messages");
            });
        }

        public Task<JsonElement> GroupHistoryAsync(string groupId)
        {
            return Run<JsonElement>(async ct =>
            {
                var frame = await ExchangeAsync(Payload(("type", "group_dm_history"), ("groupId", groupId)),
                    value => Text(value, "type") == "group_dm_history" &&
                        value.TryGetProperty("group", out var group) && Text(group, "id") == groupId, true, ct);
                return frame.GetProperty("messages");
            });
        }

        public Task<JsonElement> ChannelHistoryAsync(string server, string channel)
        {
            var scope = server + ":" + channel;
            return Run<JsonElement>(async ct =>
            {
                var frame = await ExchangeAsync(Payload(("type", "history"), ("scope", scope)),
                    value => Text(value, "type") == "history" && Text(value, "scope") == scope, true, ct);
                return frame.GetProperty("messages");
            });
        }

        public Task<bool> SendAsync(string peer, string message) =>
            SendMessageAsync(message, id => Payload(("type", "dm"), ("to", peer), ("text", message), ("clientMessageId", id)));

        public Task<bool> SendGroupAsync(string groupId, string message) =>
            SendMessageAsync(message, id => Payload(("type", "group_dm_message"), ("groupId", groupId),
                ("text", message), ("clientMessageId", id)));

        public Task<bool> SendChannelAsync(string server, string channel, string message) =>
            SendMessageAsync(message, id => Payload(("type", "message"), ("scope", server + ":" + channel), ("text", message), ("clientMessageId", id)));

        private Task<bool> SendMessageAsync(string message, Func<string, byte[]> frame)
        {
            if (string.IsNullOrWhiteSpace(message) || message.Length > 2000)
                throw new ArgumentException("Enter a message of up to 2,000 characters.", nameof(message));
            return Run<bool>(async ct =>
            {
                var id = (++nextMessage).ToString(System.Globalization.CultureInfo.InvariantCulture);
                var response = await ExchangeAsync(frame(id),
                    value => Text(value, "type") == "message_send_result" && Text(value, "clientMessageId") == id,
                    false, ct);
                if (!response.TryGetProperty("ok", out var ok) || ok.ValueKind != JsonValueKind.True)
                {
                    var reason = Text(response, "error");
                    throw new SendRejectedException(string.IsNullOrEmpty(reason) ? "MineCord could not save the message." : reason);
                }
                return true;
            });
        }

        public sealed class SendRejectedException : InvalidOperationException
        {
            internal SendRejectedException(string message) : base(message) { }
        }

        public static string Text(JsonElement row, string property)
        {
            return row.ValueKind == JsonValueKind.Object && row.TryGetProperty(property, out var item) &&
                item.ValueKind == JsonValueKind.String ? item.GetString() : "";
        }

        private async Task<T> Run<T>(Func<CancellationToken, Task<T>> function)
        {
            CancellationTokenSource linked;
            lock (connectionGate)
            {
                if (disposed) throw new ObjectDisposedException(nameof(MineCordConsoleClient));
                linked = CancellationTokenSource.CreateLinkedTokenSource(stopped.Token);
            }
            using (linked)
            {
                await serial.WaitAsync(linked.Token);
                try
                {
                    linked.CancelAfter(TimeSpan.FromSeconds(15));
                    return await function(linked.Token);
                }
                finally { serial.Release(); }
            }
        }

        private HttpRequestMessage Request(HttpMethod method, string path, bool includeCookie)
        {
            var address = new Uri(origin, path);
            var request = new HttpRequestMessage(method, address);
            request.Headers.Add("Origin", origin.GetLeftPart(UriPartial.Authority));
            request.Headers.Add("Accept", "application/json");
            if (includeCookie)
                request.Headers.TryAddWithoutValidation("Cookie", cookies.GetCookieHeader(address));
            return request;
        }

        private void SetSessionCookie(HttpResponseMessage response)
        {
            if (!response.Headers.TryGetValues("Set-Cookie", out var raw))
                throw new InvalidDataException("MineCord did not start a session.");
            string accepted = null;
            foreach (var header in raw)
            {
                var parts = header.Split(';');
                if (!parts[0].StartsWith("mc_session=", StringComparison.Ordinal)) continue;
                var key = parts[0].Substring("mc_session=".Length);
                if (accepted != null || !System.Text.RegularExpressions.Regex.IsMatch(key, @"\A[A-Za-z0-9_-]{43}\z"))
                    throw new InvalidDataException("MineCord returned an invalid session.");
                bool secure = false, httpOnly = false, root = false;
                for (var i = 1; i < parts.Length; i++)
                {
                    var attr = parts[i].Trim();
                    if (attr.StartsWith("domain=", StringComparison.OrdinalIgnoreCase))
                        throw new InvalidDataException("Unexpected cross-host session scope.");
                    secure |= attr.Equals("secure", StringComparison.OrdinalIgnoreCase);
                    httpOnly |= attr.Equals("httponly", StringComparison.OrdinalIgnoreCase);
                    root |= attr.Equals("path=/", StringComparison.OrdinalIgnoreCase);
                }
                if ((!origin.IsLoopback && !secure) || !httpOnly || !root)
                    throw new InvalidDataException("MineCord returned an unprotected session.");
                accepted = key;
            }
            if (accepted == null) throw new InvalidDataException("MineCord did not start a session.");
            cookies.Add(origin, new Cookie("mc_session", accepted, "/")
            {
                HttpOnly = true,
                Secure = origin.Scheme == "https"
            });
        }

        private async Task<JsonElement> ReadHttpAsync(HttpResponseMessage response, CancellationToken ct)
        {
            using (var stream = await response.Content.ReadAsStreamAsync())
            using (var bytes = new MemoryStream())
            {
                var buffer = new byte[4096];
                for (;;)
                {
                    var count = await stream.ReadAsync(buffer, 0, buffer.Length, ct);
                    if (count == 0) return Parse(bytes);
                    Append(bytes, buffer, count);
                }
            }
        }

        private async Task<JsonElement> ExchangeAsync(byte[] request,
            Func<JsonElement, bool> matches, bool untaggedError, CancellationToken ct)
        {
            if (!signedIn) throw new InvalidOperationException("Sign in first.");
            try
            {
                var client = await ConnectAsync(ct);
                await client.SendAsync(new ArraySegment<byte>(request), WebSocketMessageType.Text, true, ct);
                return await WaitForAsync(client, matches, untaggedError, ct);
            }
            catch
            {
                // After timeout or disconnect don't let an old history response
                // satisfy a future request, and never replay an interrupted send.
                DropConnection();
                throw;
            }
        }

        private async Task<ClientWebSocket> ConnectAsync(CancellationToken ct)
        {
            ClientWebSocket client;
            lock (connectionGate)
            {
                if (disposed) throw new ObjectDisposedException(nameof(MineCordConsoleClient));
                if (socket != null && socket.State == WebSocketState.Open) return socket;
                DropConnection();
                client = socket = new ClientWebSocket();
            }
            client.Options.Cookies = cookies;
            client.Options.SetRequestHeader("Origin", origin.GetLeftPart(UriPartial.Authority));
            var address = new UriBuilder(origin) { Scheme = origin.Scheme == "https" ? "wss" : "ws", Path = "/" };
            await client.ConnectAsync(address.Uri, ct);
            await WaitForAsync(client, row => Text(row, "type") == "ready", false, ct);
            return client;
        }

        private static async Task<JsonElement> WaitForAsync(ClientWebSocket client, Func<JsonElement, bool> matches,
            bool untaggedError, CancellationToken ct)
        {
            var buffer = new byte[8192];
            for (;;)
            {
                using (var bytes = new MemoryStream())
                {
                    WebSocketReceiveResult received;
                    do
                    {
                        received = await client.ReceiveAsync(new ArraySegment<byte>(buffer), ct);
                        if (received.MessageType != WebSocketMessageType.Text)
                            throw new IOException("MineCord connection closed or returned an invalid frame.");
                        Append(bytes, buffer, received.Count);
                    } while (!received.EndOfMessage);
                    var frame = Parse(bytes);
                    if (matches(frame)) return frame;
                    if (untaggedError && Text(frame, "type") == "error" &&
                        !frame.TryGetProperty("code", out _))
                        throw new InvalidOperationException("MineCord rejected the request.");
                }
            }
        }

        private static byte[] Payload(params (string name, string value)[] fields)
        {
            using (var output = new MemoryStream())
            {
                using (var writer = new Utf8JsonWriter(output))
                {
                    writer.WriteStartObject();
                    foreach (var field in fields) writer.WriteString(field.name, field.value);
                    writer.WriteEndObject();
                }
                return output.ToArray();
            }
        }

        private static JsonElement Parse(MemoryStream bytes)
        {
            using (var document = JsonDocument.Parse(bytes.ToArray()))
                return document.RootElement.Clone();
        }

        private static void Append(MemoryStream bytes, byte[] buffer, int count)
        {
            if (bytes.Length + count > EnvelopeLimit)
                throw new InvalidDataException("MineCord response exceeds the console limit.");
            bytes.Write(buffer, 0, count);
        }

        private void DropConnection()
        {
            lock (connectionGate)
            {
                socket?.Dispose();
                socket = null;
            }
        }

        private void ClearSession()
        {
            DropConnection();
            signedIn = false;
            cookies.Add(origin, new Cookie("mc_session", "", "/") { Expired = true });
        }

        public void Dispose()
        {
            lock (connectionGate)
            {
                if (disposed) return;
                disposed = true;
                stopped.Cancel();
                DropConnection();
                http.Dispose();
                stopped.Dispose();
            }
        }
    }
}
