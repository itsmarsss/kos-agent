import DeviceCore
import Foundation

/// The microphone button, as a small machine: idle, asking leave to listen,
/// listening with the words so far, finishing while the last words firm up,
/// or unavailable, with why. What it hears goes to KOS as the owner's words,
/// whole and once they have finished: nothing is sent, or acted on, mid-sentence.
///
/// Three ways in, one machine. A press starts it and a press sends, and a
/// pause in speaking sends by itself, so a question can be asked without
/// touching the device again. A key held listens for as long as it is held
/// and sends on release, whatever the pauses. Hands-free, it listens again
/// after each thing said, until it is turned off or nobody has spoken for
/// about a minute. The cross drops what was heard.
///
/// While KOS works the device, for any chat (`setSession`), hands-free takes
/// only Stop: any other words want the button or the key, so nothing a video
/// or a voice in the room says steers the work. What it hears during a
/// session is dropped, never sent once the session is over; the button or
/// the key, taking such a listening over, starts it afresh; and when the
/// session ends hands-free is off, for the owner to turn on again.
@MainActor
public final class VoiceModel: ObservableObject {
  public enum State: Equatable, Sendable {
    case idle
    case asking
    case listening
    case finishing
    /// It cannot listen: the words say why, and the keyboard is the way in.
    case unavailable(String)
  }

  /// How a listening began, which is how it ends.
  private enum Way {
    /// Pressed: a pause sends, or a second press.
    case pressed
    /// A key held: only letting go sends.
    case held
    /// Hands-free: a pause sends, and silence is waited through.
    case open
  }

  @Published public private(set) var state: State = .idle
  /// What has been heard so far, while listening.
  @Published public private(set) var words = ""
  /// Said once under the button: nothing was heard, or listening failed.
  @Published public var note: String?
  /// Listening again after each thing said, until turned off.
  @Published public private(set) var handsFree = false
  /// The owner refused the microphone or speech recognition: theirs to allow, in the system's settings.
  @Published public private(set) var denied = false
  /// KOS is working this device, for whichever chat.
  @Published public private(set) var session = false

  /// Where the words heard go: to KOS, as the owner's.
  public var send: (String) -> Void = { _ in }
  /// Told as listening starts, so a reply being read aloud stops for the owner's voice.
  public var willListen: () -> Void = {}
  /// Opens where the owner allows the microphone, once `denied`: the system's settings, which only the device can open.
  public var allow: () -> Void = {}
  /// Told true once the owner is speaking to KOS (at the press or the key; hands-free, at their first word) and
  /// false once those words have gone or were dropped: a device KOS is working pauses between the two.
  public var speaking: (Bool) -> Void = { _ in }

  private let recognizer: SpeechRecognizer
  private let wording: VoiceWords
  /// How long a pause in speaking sends what was heard.
  private let pause: Duration
  /// How long finishing waits for the last words before it sends what it has.
  private let settle: Duration
  private let sleep: @Sendable (Duration) async -> Void
  /// Bumped at every start and stop, so a late word from a listening that ended is not taken.
  private var round = 0
  private var timer: Task<Void, Never>?
  private var way = Way.pressed
  /// Whether `speaking` was told true and not yet false.
  private var spoke = false
  /// Pauses gone by with nothing heard yet; past `patience` of them the button gives up.
  private var quiet = 0
  /// Hands-free listenings in a row that ended with nothing in them.
  private var empties = 0
  /// Hands-free heard words of this listening while KOS worked: they are never sent, the session over or not.
  private var latched = false
  /// How many pauses with nothing heard it listens through before it stops by itself.
  public static let patience = 5
  /// The same, hands-free: about a minute of nobody speaking, and it is off.
  public static let openPatience = 40

  public init(
    recognizer: SpeechRecognizer, words: VoiceWords = .desk, pause: Duration = .seconds(1.6), settle: Duration = .seconds(1.5),
    sleep: @escaping @Sendable (Duration) async -> Void = VoiceModel.clock
  ) {
    self.recognizer = recognizer
    wording = words
    self.pause = pause
    self.settle = settle
    self.sleep = sleep
  }

  /// The real wait. By nanoseconds: a pause is cancelled at every word, and a cancelled `Task.sleep(for:)` has
  /// brought the process down under test ("freed pointer was not the last allocation").
  nonisolated public static let clock: @Sendable (Duration) async -> Void = { delay in
    let parts = delay.components
    try? await Task.sleep(nanoseconds: UInt64(max(0, parts.seconds)) * 1_000_000_000 + UInt64(max(0, parts.attoseconds) / 1_000_000_000))
  }

  public var listening: Bool { state == .listening || state == .finishing }
  /// Listening, or about to: the button and the field show it.
  public var active: Bool { listening || state == .asking }
  /// Hands-free, with KOS working the device: it takes only Stop, and the field says so.
  public var stopOnly: Bool { session && handsFree }

  /// The button: start listening, or send what was heard.
  public func press() {
    switch state {
    case .idle, .unavailable: begin(.pressed)
    case .listening:
      // What hands-free heard while KOS worked is not the owner's to send with a press: the press listens afresh.
      if onlyStop { return takeOver(.pressed) }
      // Otherwise a press on what hands-free is hearing makes those words the owner's own, as a press from idle would.
      if way == .open {
        way = .pressed
        mark()
      }
      finish()
    case .asking, .finishing: break
    }
  }

  /// The key went down: listen for as long as it is held. Already listening, the key takes it over.
  public func hold() {
    switch state {
    case .idle, .unavailable: begin(.held)
    case .listening:
      // Nor theirs to send with the key: held, it listens afresh.
      if onlyStop { return takeOver(.held) }
      way = .held
      timer?.cancel()
      mark()
    case .asking: way = .held
    case .finishing: break
    }
  }

  /// The key came up: what was heard goes. Let go before listening began, nothing was said.
  public func release() {
    guard way == .held else { return }
    switch state {
    case .listening: finish()
    case .asking: cancel()
    default: break
    }
  }

  /// Hands-free on: it listens now and after each thing said. Off: it stops once what is being said has gone.
  public func setHandsFree(_ on: Bool) {
    guard on != handsFree else { return }
    handsFree = on
    if on {
      empties = 0
      if !active { begin(.open) }
    } else if way == .open, state == .asking || (state == .listening && words.isEmpty) {
      cancel()
    }
  }

  /// KOS began to work this device, or stopped. While it works, hands-free takes only Stop. Once it has stopped,
  /// hands-free is off and what it was hearing is dropped: the owner turns it on again.
  public func setSession(_ live: Bool) {
    guard live != session else { return }
    session = live
    if live, way == .open, !words.isEmpty { latched = true }
    guard !live, handsFree else { return }
    if way == .open, active { return cancel() }
    handsFree = false
  }

  /// The cross: stop listening, hands-free too, and drop what was heard.
  public func cancel() {
    handsFree = false
    guard active else { return }
    round += 1
    timer?.cancel()
    recognizer.cancel()
    words = ""
    state = .idle
    rest()
  }

  private func begin(_ way: Way) {
    // Asking from the press itself, not once its task runs: a second press before then starts nothing more.
    note = nil
    denied = false
    state = .asking
    self.way = way
    latched = false
    round += 1
    let mine = round
    Task { await listen(round: mine) }
  }

  private func listen(round mine: Int) async {
    let access = await recognizer.requestAccess()
    guard mine == round, state == .asking else { return }
    switch access {
    case .allowed: break
    case .denied:
      handsFree = false
      denied = true
      state = .unavailable(wording.denied)
      return
    case .unavailable(let why):
      handsFree = false
      state = .unavailable(why)
      return
    }
    willListen()
    words = ""
    do {
      try recognizer.start(
        heard: { [weak self] words, final in self?.heard(words, final: final, round: mine) },
        failed: { [weak self] why in self?.failed(why, round: mine) })
    } catch {
      handsFree = false
      state = .idle
      note = (error as? SpeechFailure)?.message ?? wording.noStart
      return
    }
    state = .listening
    quiet = 0
    // A press or a key is the owner speaking to KOS already; hands-free, their first word is.
    if way != .open { mark() }
    if way != .held { wait(pause, round: mine) }
  }

  private func heard(_ heard: String, final: Bool, round mine: Int) {
    guard mine == round, listening else { return }
    words = heard
    // Judged as it is heard, not as it is sent: a session that ends before the pause does not free these words.
    if !heard.isEmpty, way == .open, session { latched = true }
    if !heard.isEmpty, !onlyStop { mark() }
    if final { return deliver() }
    // Words still coming: the pause starts again from now.
    if state == .listening, way != .held { wait(pause, round: mine) }
  }

  private func failed(_ why: String, round mine: Int) {
    guard mine == round, listening else { return }
    round += 1
    timer?.cancel()
    handsFree = false
    words = ""
    state = .idle
    note = "\(wording.missed) \(why)"
    rest()
  }

  /// The last words are asked for; whatever has been heard goes once they come, or once they are late.
  private func finish() {
    guard state == .listening else { return }
    state = .finishing
    recognizer.finish()
    wait(settle, round: round)
  }

  private func deliver() {
    round += 1
    timer?.cancel()
    // Words for KOS, never a slash command: nothing heard can approve, set a mode or halt.
    let said = VoiceCommand.plain(words)
    words = ""
    state = .idle
    if !said.isEmpty {
      empties = 0
      // Heard hands-free while KOS worked: Stop while it still works, and nothing otherwise.
      if !onlyStop || (session && VoiceCommand.isStop(said)) { send(said) }
    } else if way != .open {
      note = wording.empty
    } else {
      // A recognizer that keeps ending on nothing is not one to listen with all day.
      empties += 1
      if empties >= Self.patience {
        handsFree = false
        note = wording.silence
      }
    }
    // After the words, so a device paused for them is handed back with them already on their way.
    rest()
    if handsFree { begin(.open) }
  }

  /// Hands-free while KOS works here, or with words heard while it did: Stop or nothing, and pauses nothing.
  private var onlyStop: Bool { way == .open && (session || latched) }

  /// The button or the key on a listening that takes only Stop: what was heard is dropped, and it listens afresh, theirs.
  private func takeOver(_ way: Way) {
    round += 1
    timer?.cancel()
    recognizer.cancel()
    words = ""
    begin(way)
  }

  private func mark() {
    guard !spoke else { return }
    spoke = true
    speaking(true)
  }

  private func rest() {
    guard spoke else { return }
    spoke = false
    speaking(false)
  }

  /// After `delay` in this round: listening, a pause sends; finishing, the late last words are not waited for.
  private func wait(_ delay: Duration, round mine: Int) {
    timer?.cancel()
    let sleep = self.sleep
    timer = Task { [weak self] in
      await sleep(delay)
      guard !Task.isCancelled, let self, mine == self.round else { return }
      switch self.state {
      case .listening:
        // A pause before any word is heard is not the end of a question: it listens on, for a while.
        if self.words.isEmpty {
          self.quiet += 1
          guard self.quiet >= (self.way == .open ? Self.openPatience : Self.patience) else { return self.wait(delay, round: mine) }
          self.cancel()
          self.note = self.wording.silence
          return
        }
        self.finish()
      case .finishing: self.deliver()
      default: break
      }
    }
  }
}
