import Cocoa
import FlutterMacOS

class MainFlutterWindow: NSWindow {
  override func awakeFromNib() {
    let flutterViewController = FlutterViewController()
    let windowFrame = self.frame
    self.contentViewController = flutterViewController
    self.setFrame(windowFrame, display: true)

    RegisterGeneratedPlugins(registry: flutterViewController)
    MineCordBrowserAuthBridge.register(
      with: flutterViewController.registrar(forPlugin: "MineCordBrowserAuthBridge")
    )

    super.awakeFromNib()
    #if canImport(Sparkle)
    // Wait for AppKit to finish connecting the application menu from MainMenu.xib.
    DispatchQueue.main.async {
      (NSApp.delegate as? AppDelegate)?.installSignedUpdater()
    }
    #endif
  }
}
