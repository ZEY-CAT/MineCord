import Cocoa
import FlutterMacOS
#if canImport(Sparkle)
import Sparkle
#endif

@main
class AppDelegate: FlutterAppDelegate {
  #if canImport(Sparkle)
  private var signedUpdater: SPUStandardUpdaterController?

  func installSignedUpdater() {
    // Only the explicitly prepared direct-distribution archive can start this
    // updater. Never use an environment variable, account setting, or URL
    // supplied by Flutter for the appcast or trust key.
    let info = Bundle.main.infoDictionary ?? [:]
    guard signedUpdater == nil, info["MineCordSignedUpdatesEnabled"] as? Bool == true,
          info["SURequireSignedFeed"] as? Bool == true,
          info["SUVerifyUpdateBeforeExtraction"] as? Bool == true,
          (info["SUSignedFeedFailureExpirationInterval"] as? Int) == 0,
          info["SUEnableInstallerLauncherService"] as? Bool == true,
          let rawKey = info["SUPublicEDKey"] as? String,
          let key = Data(base64Encoded: rawKey), key.count == 32,
          key.base64EncodedString() == rawKey, key.contains(where: { $0 != 0 }),
          let rawFeed = info["SUFeedURL"] as? String,
          let feed = URLComponents(string: rawFeed), feed.scheme == "https",
          let host = feed.host, !host.isEmpty, feed.user == nil, feed.password == nil,
          feed.port == nil, feed.query == nil, feed.fragment == nil,
          feed.path.hasSuffix(".xml"),
          let appMenu = NSApp.mainMenu?.item(at: 0)?.submenu else {
      return
    }

    let controller = SPUStandardUpdaterController(
      startingUpdater: true, updaterDelegate: nil, userDriverDelegate: nil
    )
    signedUpdater = controller
    let check = NSMenuItem(
      title: "Check for Updates…",
      action: #selector(SPUStandardUpdaterController.checkForUpdates(_:)), keyEquivalent: ""
    )
    check.target = controller
    appMenu.insertItem(check, at: min(1, appMenu.items.count))
    let automatic = NSMenuItem(
      title: "Automatically Install Updates",
      action: #selector(toggleAutomaticUpdates(_:)), keyEquivalent: ""
    )
    automatic.target = self
    automatic.state = controller.updater.automaticallyDownloadsUpdates ? .on : .off
    appMenu.insertItem(automatic, at: min(2, appMenu.items.count))
  }

  @objc private func toggleAutomaticUpdates(_ sender: NSMenuItem) {
    guard let updater = signedUpdater?.updater else { return }
    let enabled = !updater.automaticallyDownloadsUpdates
    if enabled { updater.automaticallyChecksForUpdates = true }
    updater.automaticallyDownloadsUpdates = enabled
    sender.state = updater.automaticallyDownloadsUpdates ? .on : .off
  }
  #endif

  override func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
    return true
  }

  override func applicationSupportsSecureRestorableState(_ app: NSApplication) -> Bool {
    return true
  }
}

// Registered on the existing window engine and called by FlutterAppDelegate.
final class MineCordBrowserAuthBridge: NSObject, FlutterPlugin {
  private let channel: FlutterMethodChannel

  private init(channel: FlutterMethodChannel) {
    self.channel = channel
    super.init()
  }

  static func register(with registrar: FlutterPluginRegistrar) {
    let channel = FlutterMethodChannel(name: "net.minecord/browser-auth", binaryMessenger: registrar.messenger)
    let bridge = MineCordBrowserAuthBridge(channel: channel)
    registrar.addMethodCallDelegate(bridge, channel: channel)
    registrar.addApplicationDelegate(bridge)
  }

  func handle(_ call: FlutterMethodCall, result: @escaping FlutterResult) {
    if call.method == "openWebApp" {
      result(NSWorkspace.shared.open(URL(string: "https://minecord-8vg2.onrender.com/app")!))
      return
    }
    guard call.method == "open" else {
      result(FlutterMethodNotImplemented)
      return
    }
    guard let raw = call.arguments as? String, let url = Self.browserStart(raw) else {
      result(false)
      return
    }
    result(NSWorkspace.shared.open(url))
  }

  func handleOpen(_ urls: [URL]) -> Bool {
    var handled = false
    for url in urls {
      if forwardReturn(url) { handled = true }
    }
    return handled
  }

  private static let returnScheme = "com.onrender.minecord-8vg2"
  private static let startPaths: Set<String> = ["/auth/google", "/auth/microsoft", "/auth/github"]

  private static func browserStart(_ raw: String) -> URL? {
    guard raw.utf8.count <= 2048,
          raw.hasPrefix("https://minecord-8vg2.onrender.com/"),
          let parts = URLComponents(string: raw),
          parts.scheme == "https", parts.host == "minecord-8vg2.onrender.com",
          parts.user == nil, parts.password == nil, parts.port == nil,
          parts.fragment == nil, startPaths.contains(parts.percentEncodedPath) else {
      return nil
    }
    let items = parts.queryItems ?? []
    guard items.filter({ $0.name == "native" }).map({ $0.value }) == ["1"],
          items.filter({ $0.name == "native_client" }).map({ $0.value }) == ["standalone"] else {
      return nil
    }
    return parts.url
  }

  private func forwardReturn(_ url: URL) -> Bool {
    let raw = url.absoluteString
    guard raw.utf8.count <= 2048, raw.hasPrefix(Self.returnScheme + "://oauth/"),
          let parts = URLComponents(url: url, resolvingAgainstBaseURL: false),
          parts.scheme == Self.returnScheme, parts.host == "oauth",
          parts.user == nil, parts.password == nil, parts.port == nil,
          parts.fragment == nil,
          ["/complete", "/error"].contains(parts.percentEncodedPath) else {
      return false
    }
    // The existing Dart engine only accepts a currently pending, in-memory
    // attempt and performs PKCE. Never save the URL or log its query.
    channel.invokeMethod("return", arguments: raw)
    return true
  }
}
