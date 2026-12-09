using System;
using System.Linq;
using System.Threading.Tasks;
using Windows.UI.Xaml;
using Windows.UI.Xaml.Automation.Peers;
using Windows.UI.Xaml.Controls;

namespace MineCord.Xbox
{
    public sealed partial class MainPage : Page
    {
        private MineCordConsoleClient api = new MineCordConsoleClient();
        private ConsoleRoom current;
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
            var rows = ConsoleRoom.FromDirectory(ready);
            if (current != null)
            {
                var stillAvailable = rows.FirstOrDefault(row => row.SameConversation(current));
                if (stillAvailable == null)
                {
                    Messages.ItemsSource = null;
                    Composer.Text = "";
                }
                current = stillAvailable;
            }
            Rooms.ItemsSource = rows;
        }

        private async void RoomClicked(object sender, ItemClickEventArgs args)
        {
            if (!(args.ClickedItem is ConsoleRoom room)) return;
            await RunAsync(run => LoadMessagesAsync(run, room), "MineCord could not open that conversation.");
        }

        private async Task LoadMessagesAsync(int run, ConsoleRoom room)
        {
            var sameRoom = room.SameConversation(current);
            if (!sameRoom)
            {
                current = null;
                Messages.ItemsSource = null;
                Composer.Text = "";
                Composer.IsEnabled = false;
            }
            var history = room.Group != null ? await api.GroupHistoryAsync(room.Group) :
                room.Peer != null ? await api.HistoryAsync(room.Peer) :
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
                    if (room.Group != null) await api.SendGroupAsync(room.Group, body);
                    else if (room.Peer != null) await api.SendAsync(room.Peer, body);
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
    }
}
