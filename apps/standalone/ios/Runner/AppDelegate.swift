import Flutter
import UIKit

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
