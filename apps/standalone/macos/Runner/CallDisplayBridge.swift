import Cocoa
import CoreMedia
import FlutterMacOS
import ScreenCaptureKit
import WebRTC
import flutter_webrtc

@available(macOS 14.0, *)
final class CallDisplayBridge: NSObject {
  private let messenger: FlutterBinaryMessenger
  private var choice: FlutterResult?
  private var owner: String?
  private var observer: CallDisplayPickerObserver?
  private var selection: (String, SCContentFilter)?
  private var starting: FlutterResult?
  private var capture: CallDisplayCapture?
  private var waiters: [FlutterResult] = []

  private init(messenger: FlutterBinaryMessenger) {
    self.messenger = messenger
  }

  static func register(messenger: FlutterBinaryMessenger) {
    let bridge = CallDisplayBridge(messenger: messenger)
    FlutterMethodChannel(name: "net.minecord/call-display", binaryMessenger: messenger)
      .setMethodCallHandler { call, result in bridge.handle(call, result) }
  }

  private func handle(_ call: FlutterMethodCall, _ result: @escaping FlutterResult) {
    switch call.method {
    case "supported":
      result(FlutterWebRTCPlugin.instance(for: messenger)?.peerConnectionFactory != nil)
    case "choose":
      guard let nextOwner = call.arguments as? String,
        choice == nil, starting == nil, capture == nil else {
        return result(FlutterError(code: "busy", message: nil, details: nil))
      }
      selection = nil
      owner = nextOwner
      choice = result
      let observation = CallDisplayPickerObserver()
      observation.completed = { [weak self, weak observation] filter in
        guard let self, let observation, self.observer === observation else { return }
        self.finishChoice(filter)
      }
      observer = observation
      let picker = SCContentSharingPicker.shared
      var configuration = SCContentSharingPickerConfiguration()
      configuration.allowedPickerModes = [.singleDisplay, .singleWindow]
      configuration.allowsChangingSelectedContent = false
      picker.defaultConfiguration = configuration
      picker.maximumStreamCount = 1
      picker.add(observation)
      picker.isActive = true
      picker.present()
    case "start":
      guard let receipt = call.arguments as? String, let selected = selection,
        selected.0 == receipt, starting == nil, capture == nil,
        let plugin = FlutterWebRTCPlugin.instance(for: messenger),
        let factory = plugin.peerConnectionFactory,
        let tracks = plugin.localTracks
      else { return result(FlutterError(code: "selection", message: nil, details: nil)) }
      selection = nil
      starting = result
      let session = CallDisplayCapture(factory: factory)
      capture = session
      do {
        try session.start(filter: selected.1) { [weak self, weak session] (ok: Bool) in
          guard let self, let session, self.capture === session,
            let completion = self.starting else { return }
          self.starting = nil
          if ok {
            tracks.setObject(LocalVideoTrack(track: session.track), forKey: session.id as NSString)
            completion(session.id)
          } else {
            self.stop(session)
            completion(FlutterError(code: "capture", message: nil, details: nil))
          }
        } ended: { [weak self, weak session] in
          guard let self, let session, self.capture === session else { return }
          self.stop(session)
        }
      } catch {
        stop(session)
      }
    case "waitEnded":
      if let id = call.arguments as? String, capture?.id == id {
        waiters.append(result)
      } else {
        result(nil)
      }
    case "stop":
      if let id = call.arguments as? String, let capture, capture.id == id {
        stop(capture)
      }
      result(nil)
    case "cancelPending":
      guard let requestedOwner = call.arguments as? String, owner == requestedOwner else {
        return result(nil)
      }
      selection = nil
      finishChoice(nil)
      if starting != nil, let capture { stop(capture) }
      result(nil)
    default:
      result(FlutterMethodNotImplemented)
    }
  }

  private func stop(_ session: CallDisplayCapture) {
    guard capture === session else { return }
    capture = nil
    session.stop()
    FlutterWebRTCPlugin.instance(for: messenger)?
      .localTracks?.removeObject(forKey: session.id)
    let pending = starting
    starting = nil
    pending?(FlutterError(code: "ended", message: nil, details: nil))
    let listeners = waiters
    waiters.removeAll()
    listeners.forEach { $0(nil) }
  }

  private func finishChoice(_ filter: SCContentFilter?) {
    guard let choice else { return }
    self.choice = nil
    let picker = SCContentSharingPicker.shared
    if let observer { picker.remove(observer) }
    observer = nil
    if let filter {
      let receipt = UUID().uuidString
      selection = (receipt, filter)
      choice(receipt)
    } else {
      picker.isActive = false
      choice(nil)
    }
  }

}

@available(macOS 14.0, *)
private final class CallDisplayPickerObserver: NSObject, SCContentSharingPickerObserver {
  var completed: ((SCContentFilter?) -> Void)?

  func contentSharingPicker(_ picker: SCContentSharingPicker,
    didUpdateWith filter: SCContentFilter, for stream: SCStream?) {
    guard stream == nil else { return }
    DispatchQueue.main.async { self.completed?(filter) }
  }

  func contentSharingPicker(_ picker: SCContentSharingPicker,
    didCancelFor stream: SCStream?) {
    guard stream == nil else { return }
    DispatchQueue.main.async { self.completed?(nil) }
  }

  func contentSharingPickerStartDidFailWithError(_ error: Error) {
    DispatchQueue.main.async { self.completed?(nil) }
  }
}

@available(macOS 14.0, *)
private final class CallDisplayCapture: NSObject, SCStreamOutput, SCStreamDelegate {
  let id: String
  let track: RTCVideoTrack
  private let source: RTCVideoSource
  private let capturer: RTCVideoCapturer
  private let output = DispatchQueue(label: "net.minecord.call-display.frames")
  private var framesAllowed = false  // Accessed only on output.
  private var stream: SCStream?     // Accessed only on main.
  private var ended: (() -> Void)?

  init(factory: RTCPeerConnectionFactory) {
    let id = UUID().uuidString
    self.id = id
    let source = factory.videoSource(forScreenCast: true)
    self.source = source
    track = factory.videoTrack(with: source, trackId: id)
    capturer = RTCVideoCapturer(delegate: source)
    super.init()
  }

  func start(filter: SCContentFilter, ready: @escaping (Bool) -> Void,
    ended: @escaping () -> Void) throws {
    let config = SCStreamConfiguration()
    let bounds = filter.contentRect.size
    let scale = min(1, min(1280 / max(1, bounds.width), 720 / max(1, bounds.height)))
    config.width = max(2, Int(bounds.width * scale) / 2 * 2)
    config.height = max(2, Int(bounds.height * scale) / 2 * 2)
    config.pixelFormat = kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange
    config.minimumFrameInterval = CMTime(value: 1, timescale: 15)
    config.queueDepth = 3
    config.capturesAudio = false
    let stream = SCStream(filter: filter, configuration: config, delegate: self)
    try stream.addStreamOutput(self, type: .screen, sampleHandlerQueue: output)
    self.stream = stream
    self.ended = ended
    stream.startCapture { [weak self, weak stream] error in
      DispatchQueue.main.async {
        guard let self, let stream else { return }
        if self.stream !== stream {
          if error == nil { stream.stopCapture { _ in } }
          return
        }
        self.output.sync { self.framesAllowed = error == nil }
        ready(error == nil)
      }
    }
  }

  func stop() {
    output.sync { framesAllowed = false }
    track.isEnabled = false
    let previous = stream
    stream = nil
    ended = nil
    SCContentSharingPicker.shared.isActive = false
    previous?.stopCapture { _ in }
  }

  func stream(_ stream: SCStream, didStopWithError error: Error) {
    output.async { self.framesAllowed = false }
    DispatchQueue.main.async { [weak self] in
      guard let self, self.stream === stream else { return }
      self.ended?()
    }
  }

  func stream(_ stream: SCStream, didOutputSampleBuffer sample: CMSampleBuffer,
    of type: SCStreamOutputType) {
    guard framesAllowed, type == .screen, sample.isValid,
      let image = sample.imageBuffer,
      let attachments = CMSampleBufferGetSampleAttachmentsArray(sample,
        createIfNecessary: false) as? [[SCStreamFrameInfo: Any]],
      let rawStatus = attachments.first?[SCStreamFrameInfo.status] as? Int,
      SCFrameStatus(rawValue: rawStatus) == .complete
    else { return }
    let seconds = sample.presentationTimeStamp.seconds
    guard seconds.isFinite, seconds >= 0, seconds < Double(Int64.max) / 1_000_000_000 else {
      return
    }
    let frame = RTCVideoFrame(buffer: RTCCVPixelBuffer(pixelBuffer: image),
      rotation: ._0, timeStampNs: Int64(seconds * 1_000_000_000))
    source.capturer(capturer, didCapture: frame)
  }
}
