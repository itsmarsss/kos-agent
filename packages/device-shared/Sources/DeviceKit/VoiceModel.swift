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
/// after each thing said. The cross drops what was heard.
///
/// Hands-free is the owner's switch: on, it stays on until they turn it off
/// (`cancel`, which the device also calls when it locks or sleeps, or KOS is
/// paused on it) or the microphone is refused. Nothing else turns it off.
/// Silence is waited through for as long as it lasts. A recognizer that
/// ends by itself, on silence or its own time limit, is started again
/// quietly. One that fails is tried again, sooner then later (`retries`),
/// and says so meanwhile (`reconnecting`). A Stop drops what was being
/// heard (`drop`) and it listens on.
///
/// While KOS works the device, for any chat (`setSession`), hands-free takes
/// only Stop: any other words want the button or the key, so nothing a video
/// or a voice in the room says steers the work. What it hears during a
/// session is dropped, never sent once the session is over; the button or
/// the key, taking such a listening over, starts it afresh; and when the
/// session ends it listens afresh, for anything again.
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
  /// Hands-free lost the recognizer and is trying it again: said where the listening is shown.
  @Published public private(set) var reconnecting = false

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
  /// Pauses gone by with nothing heard yet; past `patience` of them a press gives up. Hands-free never does.
  private var quiet = 0
  /// Failures in a row since hands-free last heard anything: how long the next try waits.
  private var failures = 0
  /// Whether hands-free has listened since it was turned on: before it has, what stops it starting is said and
  /// ends it, as a press's would; after, it is something to try again.
  private var listened = false
  /// Hands-free is between two listenings, waiting to start the next.
  private var pending = false
  /// Hands-free heard words of this listening while KOS worked: they are never sent, the session over or not.
  private var latched = false
  /// How many pauses with nothing heard a press listens through before it stops by itself.
  public static let patience = 5
  /// How long hands-free waits before listening again after the recognizer ended by itself with nothing heard.
  public static let again: Duration = .milliseconds(400)
  /// How long it waits to try a recognizer that failed: the first tries, then the last of them for good.
  public static let retries: [Duration] = [.seconds(1), .seconds(2), .seconds(5), .seconds(10)]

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
  /// Hands-free with nothing heard yet: the field is still the owner's to type in.
  public var waitingOpen: Bool { way == .open && active && words.isEmpty }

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
    // Hands-free between two listenings: the press does not wait for it.
    case .asking: if pending { begin(.pressed) }
    case .finishing: break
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
    case .asking: if pending { begin(.held) } else { way = .held }
    case .finishing: break
    }
  }

  /// The key came up: what was heard goes. Let go before listening began, nothing was said.
  public func release() {
    guard way == .held else { return }
    switch state {
    case .listening: finish()
    // Let go before listening began: nothing was said. Hands-free on under the key listens on.
    case .asking: if handsFree { takeOver(.open) } else { cancel() }
    default: break
    }
  }

  /// Hands-free on: it listens now and after each thing said. Off: it stops once what is being said has gone.
  public func setHandsFree(_ on: Bool) {
    guard on != handsFree else { return }
    handsFree = on
    if on {
      failures = 0
      listened = false
      if !active { begin(.open) }
    } else if way == .open, state == .asking || (state == .listening && words.isEmpty) {
      cancel()
    }
  }

  /// KOS began to work this device, or stopped. While it works, hands-free takes only Stop. Once it has stopped,
  /// what hands-free was hearing is dropped and it listens afresh, for anything again: it stays on.
  public func setSession(_ live: Bool) {
    guard live != session else { return }
    session = live
    if live, way == .open, !words.isEmpty { latched = true }
    if !live, way == .open, active { takeOver(.open) }
  }

  /// The owner's off: the cross, the hands-free control, and what the device does for them when it locks, sleeps or
  /// is paused. Listening stops, hands-free too, and what was heard is dropped.
  public func cancel() {
    handsFree = false
    reconnecting = false
    pending = false
    guard active else { return }
    round += 1
    timer?.cancel()
    recognizer.cancel()
    words = ""
    state = .idle
    rest()
  }

  /// A Stop: what was being heard is dropped, and nothing more. Hands-free stays on and listens afresh.
  public func drop() {
    guard active else { return }
    guard handsFree else { return cancel() }
    takeOver(.open)
  }

  /// `quietly` is hands-free listening again by itself: the note under the button is the owner's to read, and stays.
  private func begin(_ way: Way, quietly: Bool = false) {
    // Asking from the press itself, not once its task runs: a second press before then starts nothing more.
    if !quietly { note = nil }
    pending = false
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
      // The one thing that ends hands-free without the owner: they refused the microphone, or took it back.
      handsFree = false
      reconnecting = false
      denied = true
      state = .unavailable(wording.denied)
      return
    case .unavailable(let why):
      if triesAgain { return retry(round: mine) }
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
      if triesAgain { return retry(round: mine) }
      handsFree = false
      state = .idle
      note = (error as? SpeechFailure)?.message ?? wording.noStart
      return
    }
    state = .listening
    reconnecting = false
    quiet = 0
    if way == .open { listened = true }
    // A press or a key is the owner speaking to KOS already; hands-free, their first word is.
    if way != .open { mark() }
    // A press waits only so long for a first word; hands-free waits for as long as nobody speaks.
    if way == .pressed { wait(pause, round: mine) }
  }

  /// Hands-free that has listened before does not end on a recognizer that will not start: it is tried again.
  private var triesAgain: Bool { handsFree && listened }

  /// The recognizer failed under hands-free: said, and tried again after a wait that grows to the last of `retries`.
  private func retry(round mine: Int) {
    let delay = Self.retries[min(failures, Self.retries.count - 1)]
    failures += 1
    reconnecting = true
    words = ""
    state = .asking
    way = .open
    listenAgain(after: delay, round: mine)
  }

  /// Listens again, hands-free, once `delay` has passed, unless something else began or ended meanwhile.
  private func listenAgain(after delay: Duration, round mine: Int) {
    timer?.cancel()
    pending = true
    let sleep = self.sleep
    timer = Task { [weak self] in
      await sleep(delay)
      guard !Task.isCancelled, let self, mine == self.round, self.handsFree else { return }
      self.begin(.open, quietly: true)
    }
  }

  private func heard(_ heard: String, final: Bool, round mine: Int) {
    guard mine == round, listening else { return }
    words = heard
    if !heard.isEmpty { failures = 0 }
    // Judged as it is heard, not as it is sent: a session that ends before the pause does not free these words.
    if !heard.isEmpty, way == .open, session { latched = true }
    if !heard.isEmpty, !onlyStop { mark() }
    if final { return deliver() }
    // Words still coming: the pause starts again from now. Hands-free with nothing heard times nothing.
    if state == .listening, way != .held, !(way == .open && heard.isEmpty) { wait(pause, round: mine) }
  }

  private func failed(_ why: String, round mine: Int) {
    guard mine == round, listening else { return }
    round += 1
    timer?.cancel()
    words = ""
    rest()
    // Hands-free is not ended by a recognizer that failed: what was being said is lost, and it is tried again.
    if handsFree {
      if way != .open { note = "\(wording.missed) \(why)" }
      return retry(round: round)
    }
    state = .idle
    note = "\(wording.missed) \(why)"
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
    let wasOpen = way == .open
    if !said.isEmpty {
      // Heard hands-free while KOS worked: Stop while it still works, and nothing otherwise.
      if !onlyStop || (session && VoiceCommand.isStop(said)) { send(said) }
    } else if !wasOpen {
      note = wording.empty
    }
    // After the words, so a device paused for them is handed back with them already on their way.
    rest()
    guard handsFree else { return }
    // A recognizer that ended by itself with nothing heard (silence, its own time limit) is the ordinary case of a
    // quiet room: it listens again in a moment, saying nothing and counting nothing.
    if wasOpen, said.isEmpty {
      state = .asking
      way = .open
      return listenAgain(after: Self.again, round: round)
    }
    begin(.open, quietly: true)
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

  /// A press nobody spoke into: it stops, and says so. Hands-free on under it listens on.
  private func giveUp() {
    round += 1
    timer?.cancel()
    recognizer.cancel()
    words = ""
    state = .idle
    rest()
    note = wording.silence
    if handsFree { begin(.open, quietly: true) }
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
        // A pause before any word is heard is not the end of a question: a press listens on, for a while.
        if self.words.isEmpty {
          guard self.way == .pressed else { return }
          self.quiet += 1
          guard self.quiet >= Self.patience else { return self.wait(delay, round: mine) }
          self.giveUp()
          return
        }
        self.finish()
      case .finishing: self.deliver()
      default: break
      }
    }
  }
}
