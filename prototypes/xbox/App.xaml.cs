using Windows.ApplicationModel.Activation;
using Windows.UI.Xaml;
using Windows.UI.Xaml.Controls;

namespace MineCord.Xbox
{
    sealed partial class App : Application
    {
        public App()
        {
            InitializeComponent();
            Suspending += (_, __) =>
            {
                if (Window.Current.Content is Frame frame && frame.Content is MainPage page)
                    page.HidePrivateChat();
            };
        }

        protected override void OnLaunched(LaunchActivatedEventArgs args)
        {
            var frame = Window.Current.Content as Frame ?? new Frame();
            Window.Current.Content = frame;
            if (frame.Content == null) frame.Navigate(typeof(MainPage));
            Window.Current.Activate();
        }
    }
}
