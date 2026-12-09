using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json;
using System.Threading.Tasks;
using Windows.UI.Xaml;
using Windows.UI.Xaml.Automation.Peers;
using Windows.UI.Xaml.Controls;

namespace MineCord.Xbox
{
    public sealed partial class MainPage : Page
    {
        public sealed class Room
        {
            public string Label { get; set; }
            public string Peer { get; set; }
            public string Server { get; set; }
            public string Channel { get; set; }
        }

        private MineCordConsoleClient api = new MineCordConsoleClient();
        private Room current;
        private bool busy;
        private int generation;

        public MainPage()
        {
            InitializeComponent();
            Loaded += (_, __) => Username.Focus(FocusState.Programmatic);
        }

        private async Task RunAsync(Func<int, Task> action, string failure)
        {
            if (busy) return;
            var run = generation;
            busy = true;
            SignIn.IsEnabled = Reload.IsEnabled = SignOut.IsEnabled = false;
            Send.IsEnabled = Rooms.IsEnabled = false;
            try { await action(run); }
            catch (Exception)
            {
                if (generation == run) Announce(failure);
            }
            finally
            {
                if (generation == run)
                {
                    busy = false;
                    SignIn.IsEnabled = Reload.IsEnabled = SignOut.IsEnabled = Rooms.IsEnabled = true;
                    Send.IsEnabled = current != null;
                    Composer.IsEnabled = current != null;
                }
            }
        }

        private void Announce(string text)
        {
            Status.Text = text;
            var peer = FrameworkElementAutomationPeer.FromElement(Status) ??
                FrameworkElementAutomationPeer.CreatePeerForElement(Status);
            peer?.RaiseAutomationEvent(AutomationEvents.LiveRegionChanged);
        }

        private async void SignInClicked(object sender, RoutedEventArgs args)
        {
            var username = Username.Text;
            var password = Password.Password;
            Password.Password = "";
            await RunAsync(async run =>
            {
                var emailOrName = await api.SignInAsync(username, password);
                if (generation != run) return;
                LoginPanel.Visibility = Visibility.Collapsed;
                ChatPanel.Visibility = Visibility.Visible;
                Reload.IsEnabled = true;
                Reload.Focus(FocusState.Programmatic);
                Announce("Signed in as " + emailOrName + ".");
                await LoadRoomsAsync(run);
            }, "MineCord could not finish the request. Check your sign-in or connection.");
        }

        private async void SignOutClicked(object sender, RoutedEventArgs args)
        {
            await RunAsync(async run =>
            {
                var acknowledged = false;
                try { acknowledged = await api.SignOutAsync(); }
                finally
                {
                    if (generation == run)
                    {
                        HidePrivateChat();
                        Announce(acknowledged ? "Signed out." :
                            "Signed out on this console. MineCord did not confirm session revocation.");
                    }
                }
            }, "Signed out on this console.");
        }

        public void HidePrivateChat()
        {
            generation++;
            api.Dispose();
            api = new MineCordConsoleClient();
            busy = false;
            current = null;
            Rooms.ItemsSource = Messages.ItemsSource = null;
            Composer.Text = Username.Text = Password.Password = "";
            Composer.IsEnabled = Send.IsEnabled = false;
            SignIn.IsEnabled = Reload.IsEnabled = SignOut.IsEnabled = Rooms.IsEnabled = true;
            ChatPanel.Visibility = Visibility.Collapsed;
            LoginPanel.Visibility = Visibility.Visible;
            Announce("Sign in with your MineCord username.");
            Username.Focus(FocusState.Programmatic);
        }

        private async void RefreshClicked(object sender, RoutedEventArgs args)
        {
            await RunAsync(async run =>
            {
                await LoadRoomsAsync(run);
                if (generation == run && current != null) await LoadMessagesAsync(run, current);
            }, "Refresh failed. Check the connection and try again.");
        }

        private async Task LoadRoomsAsync(int run)
        {
            var ready = await api.DirectoryAsync();
            if (generation != run) return;
            var rows = new List<Room>();
            var peers = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            foreach (var user in Items(ready, "friends").Concat(Items(ready, "dmPeers")))
            {
                if (user.ValueKind != JsonValueKind.String) continue;
                var peer = user.GetString();
                if (!string.IsNullOrWhiteSpace(peer) && peers.Add(peer))
                    rows.Add(new Room { Label = "DM: " + peer, Peer = peer });
            }
            foreach (var server in Items(ready, "servers"))
            {
                var id = MineCordConsoleClient.Text(server, "id");
                if (id.Length == 0) continue;
                foreach (var channel in Items(server, "channels"))
                {
                    var channelId = MineCordConsoleClient.Text(channel, "id");
                    if (channelId.Length == 0 || MineCordConsoleClient.Text(channel, "type") != "text") continue;
                    rows.Add(new Room { Server = id, Channel = channelId,
                        Label = MineCordConsoleClient.Text(server, "name") + " / #" +
                                MineCordConsoleClient.Text(channel, "name") });
                }
            }
            if (current != null && !rows.Any(r => r.Peer == current.Peer && r.Server == current.Server && r.Channel == current.Channel))
            {
                current = null;
                Messages.ItemsSource = null;
                Composer.Text = "";
            }
            Rooms.ItemsSource = rows;
        }

        private async void RoomClicked(object sender, ItemClickEventArgs args)
        {
            if (!(args.ClickedItem is Room room)) return;
            await RunAsync(run => LoadMessagesAsync(run, room), "MineCord could not open that conversation.");
        }

        private async Task LoadMessagesAsync(int run, Room room)
        {
            var sameRoom = current != null && current.Peer == room.Peer &&
                current.Server == room.Server && current.Channel == room.Channel;
            if (!sameRoom)
            {
                current = null;
                Messages.ItemsSource = null;
                Composer.Text = "";
                Composer.IsEnabled = false;
            }
            var history = room.Peer != null ? await api.HistoryAsync(room.Peer) :
                await api.ChannelHistoryAsync(room.Server, room.Channel);
            if (generation != run) return;
            var lines = history.EnumerateArray().Select(item => MineCordConsoleClient.Text(item, "from") + ": " +
                MineCordConsoleClient.Text(item, "text")).ToList();
            Messages.ItemsSource = lines;
            if (lines.Count > 0) Messages.ScrollIntoView(lines[lines.Count - 1]);
            current = room;
            Announce(room.Label);
        }

        private async void SendClicked(object sender, RoutedEventArgs args)
        {
            var room = current;
            var body = Composer.Text;
            if (room == null || string.IsNullOrWhiteSpace(body)) return;
            await RunAsync(async run =>
            {
                try
                {
                    if (room.Peer != null) await api.SendAsync(room.Peer, body);
                    else await api.SendChannelAsync(room.Server, room.Channel, body);
                }
                catch (MineCordConsoleClient.SendRejectedException error)
                {
                    if (generation == run) Announce(error.Message);
                    return;
                }
                if (generation != run) return;
                if (Composer.Text == body) Composer.Text = "";
                try { await LoadMessagesAsync(run, room); }
                catch (Exception)
                {
                    if (generation == run) Announce("Message sent. Refresh to update the conversation.");
                    return;
                }
                if (generation == run) Announce("Message sent.");
            }, "Delivery is unconfirmed. Refresh the conversation before retrying.");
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
