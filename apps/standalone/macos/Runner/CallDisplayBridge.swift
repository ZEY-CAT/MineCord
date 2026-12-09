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
  private var startTimer: DispatchWorkItem?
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
      let timeout = DispatchWorkItem { [weak self, weak session] in
        guard let self, let session, self.capture === session else { return }
        self.stop(session)
      }
      startTimer = timeout
      DispatchQueue.main.asyncAfter(deadline: .now() + 10, execute: timeout)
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
    case "beginFrames":
      guard let id = call.arguments as? String, let capture,
        capture.id == id, starting == nil, capture.beginFrames()
      else { return result(false) }
      clearStartTimer()
      result(true)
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
      // The OS can acknowledge just before Dart's cancellation is handled.
      // Ownership is still exact, so do not leave that stream running while
      // Dart rejects the late result.
      if let capture {
        stop(capture)
      } else {
        owner = nil
        SCContentSharingPicker.shared.isActive = false
      }
      result(nil)
    default:
      result(FlutterMethodNotImplemented)
    }
  }

  private func clearStartTimer() {
    startTimer?.cancel()
    startTimer = nil
  }

  private func stop(_ session: CallDisplayCapture) {
    guard capture === session else { return }
    capture = nil
    owner = nil
    clearStartTimer()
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
  // Capture state is confined to output. Keep at most one complete
  // frame until the exact call/group audience has attached its senders.
  private var nativeStarted = false
  private var framesAllowed = false
  private var tornDown = false
  private var startupReady: ((Bool) -> Void)?
  private var bufferedFrame: RTCVideoFrame?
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
    guard bounds.width.isFinite, bounds.height.isFinite,
      bounds.width > 0, bounds.height > 0
    else { throw NSError(domain: "MineCordScreenCapture", code: 1, userInfo: nil) }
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
    output.sync { startupReady = ready }
    // Hold the exact OS stream until the start acknowledgement. A stop while
    // startup is pending can race macOS starting afterward, even if the call
    // object has already gone away. Terminate that late stream, never reuse it.
    stream.startCapture { [weak self, stream] error in
      DispatchQueue.main.async {
        guard let self, self.stream === stream else {
          if error == nil { stream.stopCapture { _ in } }
          return
        }
        self.output.async {
          guard !self.tornDown else { return }
          if error == nil {
            self.nativeStarted = true
            self.confirmVideoWhenReady()
          } else {
            let completion = self.startupReady
            self.clearFrameGate()
            DispatchQueue.main.async { completion?(false) }
          }
        }
      }
    }
  }

  // Called on output only. macOS reporting successful startup is not enough;
  // an actual complete frame must exist before Dart can attach the track.
  private func confirmVideoWhenReady() {
    guard nativeStarted, bufferedFrame != nil, let completion = startupReady else { return }
    startupReady = nil
    DispatchQueue.main.async { completion(true) }
  }

  // Called on main, ordering against both complete frames and revocation.
  func beginFrames() -> Bool {
    output.sync {
      guard !tornDown, nativeStarted else { return false }
      if framesAllowed { return true }
      guard let frame = bufferedFrame, startupReady == nil else { return false }
      bufferedFrame = nil
      framesAllowed = true
      source.capturer(capturer, didCapture: frame)
      return true
    }
  }

  private func clearFrameGate() {
    tornDown = true
    framesAllowed = false
    bufferedFrame = nil
    startupReady = nil
  }

  func stop() {
    output.sync { clearFrameGate() }
    track.isEnabled = false
    let previous = stream
    stream = nil
    ended = nil
    SCContentSharingPicker.shared.isActive = false
    try? previous?.removeStreamOutput(self, type: .screen)
    previous?.stopCapture { _ in }
  }

  func stream(_ stream: SCStream, didStopWithError error: Error) {
    output.async { self.clearFrameGate() }
    DispatchQueue.main.async { [weak self] in
      guard let self, self.stream === stream else { return }
      self.ended?()
    }
  }

  func stream(_ stream: SCStream, didOutputSampleBuffer sample: CMSampleBuffer,
    of type: SCStreamOutputType) {
    guard !tornDown, type == .screen, sample.isValid,
      let attachments = CMSampleBufferGetSampleAttachmentsArray(sample,
        createIfNecessary: false) as? [[SCStreamFrameInfo: Any]],
      let rawStatus = attachments.first?[SCStreamFrameInfo.status] as? Int,
      let status = SCFrameStatus(rawValue: rawStatus)
    else { return }
    if status == .stopped {
      clearFrameGate()
      DispatchQueue.main.async { [weak self] in
        guard let self, self.stream === stream else { return }
        self.ended?()
      }
      return
    }
    if status == .blank || status == .suspended {
      // Never publish a buffered image after the selected content blanks.
      bufferedFrame = nil
      return
    }
    guard status == .complete, let image = sample.imageBuffer else { return }
    let seconds = sample.presentationTimeStamp.seconds
    guard seconds.isFinite, seconds >= 0, seconds < Double(Int64.max) / 1_000_000_000 else {
      return
    }
    let frame = RTCVideoFrame(buffer: RTCCVPixelBuffer(pixelBuffer: image),
      rotation: ._0, timeStampNs: Int64(seconds * 1_000_000_000))
    if framesAllowed {
      source.capturer(capturer, didCapture: frame)
    } else {
      bufferedFrame = frame
      confirmVideoWhenReady()
    }
  }
}
