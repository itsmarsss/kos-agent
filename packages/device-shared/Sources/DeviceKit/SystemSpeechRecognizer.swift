import AVFoundation
import Foundation
import Speech

/// Why the system's recognition cannot listen, in the device's own words.
public struct SpeechWords: Equatable, Sendable {
  public let unavailable: String
  public let restricted: String
  public let busy: String
  /// This device cannot recognise speech itself in its language, and the owner has not allowed Apple's servers.
  public let offDevice: String

  public init(unavailable: String, restricted: String, busy: String, offDevice: String) {
    self.unavailable = unavailable
    self.restricted = restricted
    self.busy = busy
    self.offDevice = offDevice
  }

  /// A Mac's: a label's worth each.
  public static let desk = SpeechWords(
    unavailable: "Speech recognition unavailable", restricted: "Speech recognition restricted", busy: "Microphone busy",
    offDevice: "No on-device speech. Allow Apple's servers in Settings.")
}

/// How Apple's recognizer says it ended. With nobody speaking it ends by itself, as an error: "No speech detected"
/// after its own wait, or a retry or a cancel as it winds down. Those are the ordinary end of a quiet listening,
/// which hands-free starts again without a word; anything else is a failure, to try again and say so.
public enum SpeechEnd {
  /// The speech service's own error domain, and its codes for an end that is not a failure: 203 retry, 216 and
  /// 301 cancelled, 1110 no speech detected.
  static let service = "kAFAssistantErrorDomain"
  static let quiet: Set<Int> = [203, 216, 301, 1110]

  public static func isQuiet(domain: String, code: Int) -> Bool {
    domain == service && quiet.contains(code)
  }
}

/// Apple's own speech recognition over the microphone, on the device: the
/// audio goes to the recognizer and no further, and only the words leave, to
/// KOS. Where the device cannot recognise its language itself, Apple's
/// servers would have to, and that is the owner's to allow (`servers`):
/// until they do, it says so and does not listen.
@MainActor
public final class SystemSpeechRecognizer: SpeechRecognizer {
  private let recognizer = SFSpeechRecognizer()
  /// Made at the first listen: nothing of the microphone is touched before the owner asks.
  private lazy var engine = AVAudioEngine()
  private let words: SpeechWords
  /// Whether the owner allowed Apple's servers where the device cannot recognise speech itself.
  private let servers: () -> Bool
  private var request: SFSpeechAudioBufferRecognitionRequest?
  private var task: SFSpeechRecognitionTask?
  private var tapped = false

  public init(words: SpeechWords = .desk, servers: @escaping () -> Bool = { false }) {
    self.words = words
    self.servers = servers
  }

  public func requestAccess() async -> SpeechAccess {
    guard let recognizer, recognizer.isAvailable else { return .unavailable(words.unavailable) }
    // Said before macOS is asked for anything: a device that would send the audio away listens only once allowed to.
    guard recognizer.supportsOnDeviceRecognition || servers() else { return .unavailable(words.offDevice) }
    let speech = await Self.speechAccess()
    guard speech == .authorized else { return speech == .restricted ? .unavailable(words.restricted) : .denied }
    return await AVAudioApplication.requestRecordPermission() ? .allowed : .denied
  }

  public func start(heard: @escaping (String, Bool) -> Void, failed: @escaping (String) -> Void) throws {
    cancel()
    guard let recognizer else { throw SpeechFailure(message: words.unavailable) }
    guard recognizer.supportsOnDeviceRecognition || servers() else { throw SpeechFailure(message: words.offDevice) }
    #if os(iOS)
    let session = AVAudioSession.sharedInstance()
    try session.setCategory(.playAndRecord, mode: .measurement, options: [.duckOthers, .defaultToSpeaker])
    try session.setActive(true, options: .notifyOthersOnDeactivation)
    #endif

    let request = SFSpeechAudioBufferRecognitionRequest()
    request.shouldReportPartialResults = true
    request.addsPunctuation = true
    // Kept on the device wherever it can be; anywhere else only with the owner's leave, checked above.
    request.requiresOnDeviceRecognition = recognizer.supportsOnDeviceRecognition
    self.request = request

    let input = engine.inputNode
    let format = input.outputFormat(forBus: 0)
    // No input to hear (another app holds the microphone, or a call does): a tap on it would trap.
    guard format.sampleRate > 0, format.channelCount > 0 else {
      release()
      throw SpeechFailure(message: words.busy)
    }
    Self.tap(input, format: format, into: request)
    tapped = true
    engine.prepare()
    try engine.start()

    // What was heard last, for an end that brings no words of its own: the recognizer giving up on silence.
    var last = ""
    task = Self.recognize(recognizer, request) { [weak self] words, final, failure in
      if let words {
        last = words
        heard(words, final || failure != nil)
      } else if final, failure == nil {
        heard(last, true)
      }
      if final || failure != nil { self?.release() }
      if words == nil, let failure { failed(failure) }
    }
  }

  public func finish() {
    stopAudio()
    request?.endAudio()
  }

  public func cancel() {
    task?.cancel()
    release()
  }

  private func release() {
    stopAudio()
    request?.endAudio()
    request = nil
    task = nil
    #if os(iOS)
    try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    #endif
  }

  private func stopAudio() {
    if engine.isRunning { engine.stop() }
    if tapped {
      engine.inputNode.removeTap(onBus: 0)
      tapped = false
    }
  }

  // The system calls these back off the main thread, so each is made outside the main actor and hops to it.

  nonisolated private static func speechAccess() async -> SFSpeechRecognizerAuthorizationStatus {
    await withCheckedContinuation { done in
      SFSpeechRecognizer.requestAuthorization { done.resume(returning: $0) }
    }
  }

  nonisolated private static func tap(_ input: AVAudioInputNode, format: AVAudioFormat, into request: SFSpeechAudioBufferRecognitionRequest) {
    input.installTap(onBus: 0, bufferSize: 1024, format: format) { buffer, _ in
      request.append(buffer)
    }
  }

  nonisolated private static func recognize(
    _ recognizer: SFSpeechRecognizer, _ request: SFSpeechAudioBufferRecognitionRequest,
    told: @escaping @MainActor (_ words: String?, _ final: Bool, _ failure: String?) -> Void
  ) -> SFSpeechRecognitionTask {
    recognizer.recognitionTask(with: request) { result, error in
      let words = result?.bestTranscription.formattedString
      let final = result?.isFinal ?? false
      // Ending on silence, or because it was asked to, is how a recognizer ends, not a failure: nothing heard, finally.
      let quiet = result == nil && (error as NSError?).map { SpeechEnd.isQuiet(domain: $0.domain, code: $0.code) } == true
      let failure = quiet ? nil : error?.localizedDescription
      Task { @MainActor in told(words, final || quiet, failure) }
    }
  }
}
