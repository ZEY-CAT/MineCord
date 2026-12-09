import Cocoa
import FlutterMacOS
import UserNotifications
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
    if call.method == "supportsMinecraftLink" {
      result(true)
      return
    }
    if call.method == "openMinecraftLink" {
      guard let raw = call.arguments as? String, let url = Self.minecraftLink(raw) else {
        result(false)
        return
      }
      result(NSWorkspace.shared.open(url))
      return
    }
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

  // Open only server-issued, single-use link tickets on the existing origin.
  // Never log the ticket or use a generic external-URL launcher.
  private static func minecraftLink(_ raw: String) -> URL? {
    let prefix = "https://minecord-8vg2.onrender.com/auth/minecraft/native-link?ticket="
    guard raw.utf8.count == prefix.utf8.count + 43, raw.hasPrefix(prefix),
          raw.utf8.dropFirst(prefix.utf8.count).allSatisfy({
            (65...90).contains($0) || (97...122).contains($0) ||
              (48...57).contains($0) || $0 == 45 || $0 == 95
          }) else { return nil }
    return URL(string: raw)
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

// This is a generic local notification. It cannot receive DMs or keep the app
// alive, and it does not use a push registration, device token or profile data.
final class MineCordLocalAlertBridge: NSObject, FlutterPlugin, UNUserNotificationCenterDelegate {
  private static let requestPrefix = "net.minecord.alert."
  private let center = UNUserNotificationCenter.current()
  private var userEnabled = false
  private var generation = 0
  private var currentID: String?

  static func register(with registrar: FlutterPluginRegistrar) {
    let channel = FlutterMethodChannel(
      name: "net.minecord/alerts", binaryMessenger: registrar.messenger
    )
    let bridge = MineCordLocalAlertBridge()
    registrar.addMethodCallDelegate(bridge, channel: channel)
    NotificationCenter.default.addObserver(
      bridge, selector: #selector(clearOnActivation(_:)), name: NSApplication.didBecomeActiveNotification, object: nil
    )
    // AppKit can still consider the app active while its main window is
    // minimized. Allow our generic alert in that case, not over the open app.
    if bridge.center.delegate == nil { bridge.center.delegate = bridge }
    NotificationCenter.default.addObserver(
      bridge, selector: #selector(clearOnActivation(_:)),
      name: NSWindow.didDeminiaturizeNotification, object: nil
    )
    bridge.clearOrphans()
  }

  func userNotificationCenter(
    _ center: UNUserNotificationCenter, willPresent notification: UNNotification,
    withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void
  ) {
    DispatchQueue.main.async {
      guard notification.request.identifier == self.currentID,
            self.userEnabled, self.mayAlert else {
        completionHandler([])
        return
      }
      if #available(macOS 11.0, *) {
        completionHandler([.banner, .list])
      } else {
        completionHandler([.alert])
      }
    }
  }

  func handle(_ call: FlutterMethodCall, result: @escaping FlutterResult) {
    // Neither a message body nor account identifiers may cross this bridge.
    guard call.arguments == nil else {
      result(false)
      return
    }
    switch call.method {
    case "enable":
      center.requestAuthorization(options: [.alert]) { granted, error in
        DispatchQueue.main.async {
          self.userEnabled = granted && error == nil
          result(self.userEnabled)
        }
      }
    case "show":
      show(result)
    case "clear":
      clear()
      result(true)
    default:
      result(FlutterMethodNotImplemented)
    }
  }

  private var mayAlert: Bool {
    !NSApp.isActive || !NSApp.windows.contains {
      $0 is MainFlutterWindow && $0.isVisible && !$0.isMiniaturized
    }
  }

  private func show(_ result: @escaping FlutterResult) {
    guard userEnabled, mayAlert else { result(false); return }
    generation += 1
    let requestGeneration = generation
    center.getNotificationSettings { settings in
      // Permissions can change in Settings after enabling alerts in MineCord.
      let allowed = settings.authorizationStatus == .authorized ||
        settings.authorizationStatus == .provisional
      DispatchQueue.main.async {
        guard self.generation == requestGeneration, self.userEnabled,
              self.mayAlert, allowed else {
          result(false)
          return
        }
        if let previous = self.currentID { self.remove(previous) }
        let id = Self.requestPrefix + UUID().uuidString
        self.currentID = id

        let content = UNMutableNotificationContent()
        content.title = "MineCord"
        content.body = "You have a new message."
        self.center.add(UNNotificationRequest(identifier: id, content: content, trigger: nil)) { error in
          DispatchQueue.main.async {
            guard self.currentID == id, self.mayAlert, error == nil else {
              self.remove(id)
              if self.currentID == id { self.currentID = nil }
              result(false)
              return
            }
            result(true)
          }
        }
      }
    }
  }

  @objc private func clearOnActivation(_ notification: Notification) {
    clear()
  }

  private func clear() {
    generation += 1
    if let id = currentID { remove(id) }
    currentID = nil
  }

  private func remove(_ id: String) {
    center.removePendingNotificationRequests(withIdentifiers: [id])
    center.removeDeliveredNotifications(withIdentifiers: [id])
  }

  private func clearOrphans() {
    // A prior process may have exited without clearing its generic alert. Do
    // not touch unrelated notifications or this process's current request.
    center.getPendingNotificationRequests { requests in
      self.removeOrphans(requests.map { $0.identifier })
    }
    center.getDeliveredNotifications { notifications in
      self.removeOrphans(notifications.map { $0.request.identifier })
    }
  }

  private func removeOrphans(_ identifiers: [String]) {
    DispatchQueue.main.async {
      for id in identifiers where id.hasPrefix(Self.requestPrefix) && id != self.currentID {
        self.remove(id)
      }
    }
  }
}
