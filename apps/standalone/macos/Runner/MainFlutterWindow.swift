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
  }
}
