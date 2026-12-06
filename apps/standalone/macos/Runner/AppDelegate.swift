import Cocoa
import FlutterMacOS

@main
class AppDelegate: FlutterAppDelegate {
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

  func handleOpenURLs(_ urls: [URL]) -> Bool {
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
