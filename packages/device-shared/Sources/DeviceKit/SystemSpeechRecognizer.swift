import AVFoundation
import Foundation
import Speech

/// Why the system's recognition cannot listen, in the device's own words.
public struct SpeechWords: Equatable, Sendable {
  public let unavailable: String
  public let restricted: String
  public let busy: String

  public init(unavailable: String, restricted: String, busy: String) {
    self.unavailable = unavailable
    self.restricted = restricted
    self.busy = busy
  }

  /// A Mac's: a label's worth each.
  public static let desk = SpeechWords(unavailable: "Speech recognition unavailable", restricted: "Speech recognition restricted", busy: "Microphone busy")
}

/// Apple's own speech recognition over the microphone, on the device where it
/// can be: the audio goes to the recognizer and no further, and only the words
/// leave, to KOS.
@MainActor
public final class SystemSpeechRecognizer: SpeechRecognizer {
  private let recognizer = SFSpeechRecognizer()
  /// Made at the first listen: nothing of the microphone is touched before the owner asks.
  private lazy var engine = AVAudioEngine()
  private let words: SpeechWords
  private var request: SFSpeechAudioBufferRecognitionRequest?
  private var task: SFSpeechRecognitionTask?
  private var tapped = false

  public init(words: SpeechWords = .desk) {
    self.words = words
  }

  public func requestAccess() async -> SpeechAccess {
    guard let recognizer, recognizer.isAvailable else { return .unavailable(words.unavailable) }
    let speech = await Self.speechAccess()
    guard speech == .authorized else { return speech == .restricted ? .unavailable(words.restricted) : .denied }
    return await AVAudioApplication.requestRecordPermission() ? .allowed : .denied
  }

  public func start(heard: @escaping (String, Bool) -> Void, failed: @escaping (String) -> Void) throws {
    cancel()
    guard let recognizer else { throw SpeechFailure(message: words.unavailable) }
    #if os(iOS)
    let session = AVAudioSession.sharedInstance()
    try session.setCategory(.playAndRecord, mode: .measurement, options: [.duckOthers, .defaultToSpeaker])
    try session.setActive(true, options: .notifyOthersOnDeactivation)
    #endif

    let request = SFSpeechAudioBufferRecognitionRequest()
    request.shouldReportPartialResults = true
    request.addsPunctuation = true
    // Kept on the device where it can be: the owner's words go to KOS, and nowhere else.
    if recognizer.supportsOnDeviceRecognition { request.requiresOnDeviceRecognition = true }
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

    task = Self.recognize(recognizer, request) { [weak self] words, final, failure in
      if let words { heard(words, final || failure != nil) }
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
      let failure = error?.localizedDescription
      Task { @MainActor in told(words, final, failure) }
    }
  }
}
