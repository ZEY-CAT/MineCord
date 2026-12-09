import Flutter
import UIKit
import UserNotifications

@main
@objc class AppDelegate: FlutterAppDelegate, FlutterImplicitEngineDelegate {
  override func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?
  ) -> Bool {
    return super.application(application, didFinishLaunchingWithOptions: launchOptions)
  }

  func didInitializeImplicitFlutterEngine(_ engineBridge: FlutterImplicitEngineBridge) {
    GeneratedPluginRegistrant.register(with: engineBridge.pluginRegistry)
    if let registrar = engineBridge.pluginRegistry.registrar(forPlugin: "MineCordBrowserAuthBridge") {
      MineCordBrowserAuthBridge.register(with: registrar)
    }
    if let registrar = engineBridge.pluginRegistry.registrar(forPlugin: "MineCordIosTestUpdateBridge") {
      MineCordIosTestUpdateBridge.register(with: registrar)
    }
    if let registrar = engineBridge.pluginRegistry.registrar(forPlugin: "MineCordLocalAlertBridge") {
      MineCordLocalAlertBridge.register(with: registrar)
    }
  }
}

// Uses the scene lifecycle of the existing Flutter engine on iPhone and iPad.
final class MineCordBrowserAuthBridge: NSObject, FlutterPlugin, FlutterSceneLifeCycleDelegate {
  private let channel: FlutterMethodChannel

  private init(channel: FlutterMethodChannel) {
    self.channel = channel
    super.init()
  }

  static func register(with registrar: FlutterPluginRegistrar) {
    let channel = FlutterMethodChannel(name: "net.minecord/browser-auth", binaryMessenger: registrar.messenger())
    let bridge = MineCordBrowserAuthBridge(channel: channel)
    registrar.addMethodCallDelegate(bridge, channel: channel)
    registrar.addSceneDelegate(bridge)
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
      UIApplication.shared.open(url, options: [:]) { opened in result(opened) }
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
    UIApplication.shared.open(url, options: [:]) { opened in result(opened) }
  }

  func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) -> Bool {
    var handled = false
    for context in URLContexts {
      if forwardReturn(context.url) { handled = true }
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

// The App Store is not used by the free tester build. This only displays a
// public GitHub page; it never downloads, signs or installs an IPA.
final class MineCordIosTestUpdateBridge: NSObject, FlutterPlugin {
  private static let lastCheckKey = "MineCordPersonalTestUpdateCheck"
  private static let oneDay: TimeInterval = 24 * 60 * 60

  static func register(with registrar: FlutterPluginRegistrar) {
    let bridge = MineCordIosTestUpdateBridge()
    let channel = FlutterMethodChannel(name: "net.minecord/ios-test-updates", binaryMessenger: registrar.messenger())
    registrar.addMethodCallDelegate(bridge, channel: channel)
  }

  func handle(_ call: FlutterMethodCall, result: @escaping FlutterResult) {
    switch call.method {
    case "claimCheck":
      guard let version = Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String,
            let build = Int(version), build > 0 else { result(nil); return }
      let now = Date().timeIntervalSince1970
      let elapsed = now - UserDefaults.standard.double(forKey: Self.lastCheckKey)
      if (call.arguments as? Bool) != true && elapsed >= 0 && elapsed < Self.oneDay {
        result(nil)
        return
      }
      UserDefaults.standard.set(now, forKey: Self.lastCheckKey)
      result(build)
    case "openRelease":
      guard let build = call.arguments as? Int, (1...999_999_999).contains(build),
            let url = URL(string: "https://github.com/ZEY-CAT/MineCord/releases/tag/ios-test-\(build)") else {
        result(nil)
        return
      }
      UIApplication.shared.open(url, options: [:]) { _ in result(nil) }
    default:
      result(FlutterMethodNotImplemented)
    }
  }
}

// This is a generic local notification. It cannot receive DMs or keep the app
// alive, and it does not use a push registration, device token or profile data.
final class MineCordLocalAlertBridge: NSObject, FlutterPlugin {
  private static let requestPrefix = "net.minecord.alert."
  private let center = UNUserNotificationCenter.current()
  private var userEnabled = false
  private var generation = 0
  private var currentID: String?

  static func register(with registrar: FlutterPluginRegistrar) {
    let channel = FlutterMethodChannel(
      name: "net.minecord/alerts", binaryMessenger: registrar.messenger()
    )
    let bridge = MineCordLocalAlertBridge()
    registrar.addMethodCallDelegate(bridge, channel: channel)
    NotificationCenter.default.addObserver(
      bridge, selector: #selector(clearOnActivation(_:)), name: UIApplication.didBecomeActiveNotification, object: nil
    )
    bridge.clearOrphans()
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
    UIApplication.shared.applicationState == .background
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
