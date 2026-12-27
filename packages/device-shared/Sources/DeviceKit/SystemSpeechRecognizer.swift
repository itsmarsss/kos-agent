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
  /// The microphone changed under the listening: another was plugged in, or took over.
  public let changed: String
  /// A call, Siri or an alarm took the sound from the listening.
  public let interrupted: String

  public init(
    unavailable: String, restricted: String, busy: String, offDevice: String, changed: String = "The microphone changed", interrupted: String = "Interrupted"
  ) {
    self.interrupted = interrupted
    self.changed = changed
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
  /// The speech service's error domain and the on-device recognizer's, with their codes for an end that is not a
  /// failure: 203 retry, 216 and 301 cancelled, 1110 no speech detected.
  static let quiet: [String: Set<Int>] = ["kAFAssistantErrorDomain": [203, 216, 301, 1110], "kLSRErrorDomain": [301]]

  public static func isQuiet(domain: String, code: Int) -> Bool {
    quiet[domain]?.contains(code) == true
  }

  /// Whether a callback is the recognizer's last: its result says so, or it came with a quiet error. A quiet error
  /// beside a result that is not final is still the end of the task: taken otherwise, hands-free sat "on" over a
  /// recognizer that would say nothing more.
  public static func isLast(resultFinal: Bool?, quiet: Bool) -> Bool {
    resultFinal == true || quiet
  }
}

/// Which language the recognizer listens in: the owner's. Apple's default takes the device's region as well as its
/// language (`en_CA`, `en_150`), and where it knows no such pairing there is no recognizer at all. So: the owner's
/// languages in their order, each as written, then by language alone, in a region the recognizer has.
public enum SpeechLocale {
  /// `preferred` and `supported` are locale identifiers, with `-` or `_`. Nothing when no language of the owner's is known.
  public static func pick(preferred: [String], supported: [String]) -> String? {
    let known = supported.map { (id: $0, parts: parts($0)) }
    for wanted in preferred.map(parts) {
      guard let language = wanted.first else { continue }
      if let exact = known.first(where: { $0.parts == wanted }) { return exact.id }
      if let region = wanted.last, wanted.count > 1, let same = known.first(where: { $0.parts.first == language && $0.parts.last == region }) {
        return same.id
      }
      let spoken = known.filter { $0.parts.first == language }
      // The language's own home first where it is one of them (en-US for English), else whichever the recognizer lists first.
      if let home = spoken.first(where: { $0.parts.last == Self.home[language] }) ?? spoken.first { return home.id }
    }
    return nil
  }

  private static let home = ["en": "us", "fr": "fr", "es": "es", "pt": "br", "de": "de", "zh": "cn"]

  private static func parts(_ id: String) -> [String] {
    id.lowercased().split(whereSeparator: { $0 == "-" || $0 == "_" }).map(String.init)
  }
}

/// Apple's own speech recognition over the microphone, on the device: the
/// audio goes to the recognizer and no further, and only the words leave, to
/// KOS. Where the device cannot recognise its language itself, Apple's
/// servers would have to, and that is the owner's to allow (`servers`):
/// until they do, it says so and does not listen.
///
/// Each listening is its own: a new audio engine, so the microphone as it
/// is now is the one tapped (an engine kept from before a headset connected
/// still holds the old input's format, and hears nothing); a new request
/// and task; and a number (`run`), so that a late word from one that was
/// cancelled, which Apple delivers after the next has begun, ends nothing
/// of the new one's. The microphone changing mid-listening, or a call taking
/// the sound, is told as a failure, and what was heard up to then is the
/// model's to keep.
@MainActor
public final class SystemSpeechRecognizer: SpeechRecognizer {
  /// Made at the first listen, in the owner's language.
  private lazy var recognizer: SFSpeechRecognizer? = Self.make(log)
  private var engine: AVAudioEngine?
  private var intake: AudioIntake?
  private let words: SpeechWords
  /// Whether the owner allowed Apple's servers where the device cannot recognise speech itself.
  private let servers: () -> Bool
  /// One line for the device's log at each thing worth knowing: counts and codes, never a word heard.
  private let log: (String) -> Void
  private var request: SFSpeechAudioBufferRecognitionRequest?
  private var task: SFSpeechRecognitionTask?
  /// This listening's number: what a callback must still hold to be heard.
  private var run = 0
  private var watches: [NSObjectProtocol] = []
  /// Ends this listening as something takes it from under it: the way for the log, and why.
  private var lose: ((_ route: String, _ why: String) -> Void)?
  /// An interruption began, and its end has not come.
  private var interrupted = false
  private var freed: () -> Void = {}

  public init(words: SpeechWords = .desk, servers: @escaping () -> Bool = { false }, log: @escaping (String) -> Void = { _ in }) {
    self.words = words
    self.servers = servers
    self.log = log
    #if os(iOS)
    // iOS stops the engine for a call, Siri or an alarm and tells nobody else: unsaid, the box would show a microphone
    // that hears nothing. Watched for as long as the app runs: the end comes after the listening is over.
    NotificationCenter.default.addObserver(forName: AVAudioSession.interruptionNotification, object: AVAudioSession.sharedInstance(), queue: .main) { [weak self] note in
      guard let type = (note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt).flatMap(AVAudioSession.InterruptionType.init) else { return }
      MainActor.assumeIsolated { self?.interruption(type) }
    }
    #endif
  }

  #if os(iOS)
  private func interruption(_ type: AVAudioSession.InterruptionType) {
    log("interruption \(type == .began ? "began" : "ended")")
    interrupted = type == .began
    if interrupted { lose?("interrupted", words.interrupted) } else { freed() }
  }
  #endif

  public var level: Double { intake?.level() ?? 0 }

  public var hold: SoundHold {
    #if os(iOS)
    if interrupted { return AVAudioSession.sharedInstance().isOtherAudioPlaying ? .playing : .taken }
    #endif
    return .none
  }

  public func onFree(_ free: @escaping () -> Void) { freed = free }

  private static func make(_ log: (String) -> Void) -> SFSpeechRecognizer? {
    let supported = SFSpeechRecognizer.supportedLocales().map(\.identifier)
    let picked = SpeechLocale.pick(preferred: Locale.preferredLanguages + [Locale.current.identifier], supported: supported)
    let made = picked.flatMap { SFSpeechRecognizer(locale: Locale(identifier: $0)) } ?? SFSpeechRecognizer()
    log("recognizer locale=\(made?.locale.identifier ?? "none") onDevice=\(made?.supportsOnDeviceRecognition ?? false) available=\(made?.isAvailable ?? false)")
    return made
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

    let engine = AVAudioEngine()
    self.engine = engine
    let input = engine.inputNode
    let format = input.outputFormat(forBus: 0)
    log("audio rate=\(Int(format.sampleRate)) channels=\(format.channelCount) onDevice=\(request.requiresOnDeviceRecognition)")
    // No input to hear (another app holds the microphone, or a call does): a tap on it would trap.
    guard format.sampleRate > 0, format.channelCount > 0 else {
      release()
      throw SpeechFailure(message: words.busy)
    }
    let intake = AudioIntake { request.append($0) }
    self.intake = intake
    Self.tap(input, format: format, into: intake)
    engine.prepare()
    do {
      try engine.start()
    } catch {
      release()
      throw error
    }

    run += 1
    let mine = run
    // Another microphone plugged in, or the input taken over: the engine has stopped, and this listening with it.
    let lost = { [weak self] (route: String, why: String) -> Void in
      guard let self, self.run == mine else { return }
      self.log("recognizer ended route=\(route)")
      self.task?.cancel()
      self.release()
      failed(why)
    }
    lose = lost
    interrupted = false
    let changed = words.changed
    watches.append(
      NotificationCenter.default.addObserver(forName: .AVAudioEngineConfigurationChange, object: engine, queue: .main) { _ in
        MainActor.assumeIsolated { lost("microphoneChanged", changed) }
      })
    task = Self.recognize(recognizer, request) { [weak self] result in
      // One that was cancelled says so after the next has begun: nothing of this one is its to end.
      guard let self, self.run == mine else { return }
      if let code = result.code { self.log("recognizer error \(code) quiet=\(result.quiet) hadResult=\(result.words != nil)") }
      let ended = result.final || result.failure != nil
      // A last result is told as it is, empty or not: what was heard before it is the model's to keep.
      if let words = result.words { heard(words, ended) } else if result.final, result.failure == nil { heard("", true) }
      if ended { self.release() }
      if result.words == nil, let failure = result.failure { failed(failure) }
    }
  }

  public func finish() {
    // The engine first: what it hands over as it stops is the end of what was being said.
    stopEngine()
    closeIntake()
    request?.endAudio()
  }

  public func cancel() {
    task?.cancel()
    release()
  }

  /// This listening is over: its audio stopped, and its number spent, so nothing still to come from it is heard.
  private func release() {
    run += 1
    // The intake first: from here on nothing the audio thread still holds is taken.
    closeIntake()
    stopEngine()
    request?.endAudio()
    request = nil
    task = nil
    engine = nil
    lose = nil
    #if os(iOS)
    // Interrupted, the session is down already, and one put down by hand may not be told of the end.
    if !interrupted { try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation) }
    #endif
  }

  private func closeIntake() {
    intake?.close()
    intake = nil
  }

  private func stopEngine() {
    watches.forEach(NotificationCenter.default.removeObserver)
    watches = []
    guard let engine else { return }
    if engine.isRunning { engine.stop() }
    engine.inputNode.removeTap(onBus: 0)
  }

  /// One callback of the recognizer's, as the main actor is told it.
  private struct Told: Sendable {
    let words: String?
    let final: Bool
    let failure: String?
    /// The error's domain and code, for the log.
    let code: String?
    let quiet: Bool
  }

  // The system calls these back off the main thread, so each is made outside the main actor and hops to it.

  nonisolated private static func speechAccess() async -> SFSpeechRecognizerAuthorizationStatus {
    await withCheckedContinuation { done in
      SFSpeechRecognizer.requestAuthorization { done.resume(returning: $0) }
    }
  }

  nonisolated private static func tap(_ input: AVAudioInputNode, format: AVAudioFormat, into intake: AudioIntake) {
    input.installTap(onBus: 0, bufferSize: 1024, format: format) { buffer, _ in
      intake.take(buffer)
    }
  }

  nonisolated private static func recognize(
    _ recognizer: SFSpeechRecognizer, _ request: SFSpeechAudioBufferRecognitionRequest, told: @escaping @MainActor (Told) -> Void
  ) -> SFSpeechRecognitionTask {
    recognizer.recognitionTask(with: request) { result, error in
      let problem = error as NSError?
      // Ending on silence, or because it was asked to, is how a recognizer ends, not a failure.
      let quiet = problem.map { SpeechEnd.isQuiet(domain: $0.domain, code: $0.code) } == true
      let heard = Told(
        words: result?.bestTranscription.formattedString, final: SpeechEnd.isLast(resultFinal: result?.isFinal, quiet: quiet),
        failure: quiet ? nil : problem?.localizedDescription, code: problem.map { "domain=\($0.domain) code=\($0.code)" }, quiet: quiet)
      // In the order they came: the main queue keeps it, where a task for each would not have to.
      DispatchQueue.main.async { MainActor.assumeIsolated { told(heard) } }
    }
  }
}
