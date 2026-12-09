using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json;

namespace MineCord.Xbox
{
    public sealed class ConsoleRoom
    {
        public string Label { get; private set; }
        public string Peer { get; private set; }
        public string Group { get; private set; }
        public string Server { get; private set; }
        public string Channel { get; private set; }

        public bool SameConversation(ConsoleRoom other) =>
            other != null &&
            StringComparer.OrdinalIgnoreCase.Equals(Peer, other.Peer) &&
            Group == other.Group && Server == other.Server && Channel == other.Channel;

        public static IReadOnlyList<ConsoleRoom> FromDirectory(JsonElement ready)
        {
            var result = new List<ConsoleRoom>();
            var peers = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            foreach (var user in Items(ready, "friends").Concat(Items(ready, "dmPeers")))
            {
                if (user.ValueKind != JsonValueKind.String) continue;
                var peer = user.GetString();
                if (!string.IsNullOrWhiteSpace(peer) && peers.Add(peer))
                    result.Add(new ConsoleRoom { Label = "DM: " + peer, Peer = peer });
            }
            var groups = new HashSet<string>(StringComparer.Ordinal);
            foreach (var group in Items(ready, "groupDms"))
            {
                var id = MineCordConsoleClient.Text(group, "id");
                var name = MineCordConsoleClient.Text(group, "name");
                if (id.Length == 0 || !groups.Add(id)) continue;
                result.Add(new ConsoleRoom
                {
                    Group = id,
                    Label = "Group: " + (string.IsNullOrWhiteSpace(name) ? "Group chat" : name)
                });
            }
            foreach (var server in Items(ready, "servers"))
            {
                var id = MineCordConsoleClient.Text(server, "id");
                if (id.Length == 0) continue;
                foreach (var channel in Items(server, "channels"))
                {
                    var channelId = MineCordConsoleClient.Text(channel, "id");
                    if (channelId.Length == 0 || MineCordConsoleClient.Text(channel, "type") != "text") continue;
                    result.Add(new ConsoleRoom
                    {
                        Server = id,
                        Channel = channelId,
                        Label = MineCordConsoleClient.Text(server, "name") + " / #" +
                            MineCordConsoleClient.Text(channel, "name")
                    });
                }
            }
            return result.AsReadOnly();
        }

        private static IEnumerable<JsonElement> Items(JsonElement row, string property)
        {
            if (row.ValueKind != JsonValueKind.Object ||
                !row.TryGetProperty(property, out var value) || value.ValueKind != JsonValueKind.Array)
                yield break;
            foreach (var item in value.EnumerateArray()) yield return item;
        }
    }
}
