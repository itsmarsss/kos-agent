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
/// (`cancel`, which the device also calls when KOS is paused on it), the device
/// locks or sleeps (`leave`) or the microphone is refused. Nothing else turns it off.
/// Silence is waited through for as long as it lasts. A recognizer that
/// ends by itself, on silence or its own time limit, is started again
/// quietly. One that fails is tried again, sooner then later (`retries`),
/// and says so meanwhile (`reconnecting`). A Stop drops what was being
/// heard (`drop`) and it listens on.
///
/// Muted (`mute`), nothing is captured: the recognizer and its audio are
/// stopped, not ignored, and nothing is timed, tried again or said to have
/// been missed, for as long as the owner leaves it so. One rule for what was
/// half heard: what had not been sent when they muted is not sent, and is
/// handed to the device to keep (`dropped`). Only `unmute` opens it again, as
/// it was; the button and the key do not. A session ending by itself leaves
/// it muted, hands-free on, and so does a Stop of the owner's: it stops KOS,
/// not hands-free. The microphone never opens by itself.
///
/// Typing always wins: a key while words are heard takes them for the box (`takeWords`). A listening is the chat's it
/// began in, and ends with it (`leaveChat`), hands-free too.
///
/// Words already in the box may be dictated on to (`add`): what is heard then
/// joins them there and waits, on a pause too. Only Send sends them, all
/// together (`join`).
///
/// While KOS works the device, for any chat (`setSession`), what is heard
/// still goes, as the owner steering the work, and says it was heard during
/// a session: KOS takes such words as it takes text off the screen, so
/// nothing they lead to rides Auto or a saved yes. The owner may have
/// hands-free take only Stop meanwhile instead (`onlyStopInSession`): then
/// any other words want the button or the key, what it hears during a
/// session is dropped with the reason shown, never sent once the session is
/// over, and when the session ends it listens afresh, for anything again.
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
  @Published public private(set) var handsFree = false {
    didSet { if !handsFree { letGo() } }
  }
  /// The microphone's level over the last moments, moved on as it is drawn: nothing is told of it, as nothing else hangs on it.
  private var heardBars = VoiceBars()
  /// The owner refused the microphone or speech recognition: theirs to allow, in the system's settings.
  @Published public private(set) var denied = false
  /// KOS is working this device, for whichever chat.
  @Published public private(set) var session = false
  /// The owner's choice (Settings, Voice): while KOS works the device, hands-free takes Stop and nothing else.
  @Published public var onlyStopInSession = false
  /// Hands-free lost the recognizer and is trying it again: said where the listening is shown.
  @Published public private(set) var reconnecting = false
  /// The owner muted it: nothing is captured until they unmute.
  @Published public private(set) var muted = false

  /// Where the words heard go: to KOS, as the owner's, with whether any of them were heard while KOS worked the
  /// device, and whether the owner's hand was on the button or the key for them (hands-free, it was not).
  public var send: (_ words: String, _ duringSession: Bool, _ byHand: Bool) -> Void = { _, _, _ in }
  /// Where words heard for the box go (`add`): after what is in it, and sent with it when Send ended them. There may be
  /// none then.
  public var join: (_ words: String, _ duringSession: Bool, _ thenSend: Bool) -> Void = { _, _, _ in }
  /// Told as listening starts, so a reply being read aloud stops for the owner's voice.
  public var willListen: () -> Void = {}
  /// Opens where the owner allows the microphone, once `denied`: the system's settings, which only the device can open.
  public var allow: () -> Void = {}
  /// Told true once the owner is speaking to KOS (at the press or the key; hands-free, at their first word) and
  /// false once those words have gone or were dropped: a device KOS is working pauses between the two.
  public var speaking: (Bool) -> Void = { _ in }
  /// The key that mutes and unmutes, as a Mac writes it, while the device holds it: none is shown when it does not.
  @Published public var muteKey: String?
  /// Told when words the owner watched being heard were not sent on purpose, with why: the device
  /// keeps them where the owner can send them by hand. The reason is under the button as well (`note`).
  public var dropped: (Unsent) -> Void = { _ in }
  /// Whether the device is out of the owner's eyes now (locked, asleep): asked as the microphone is about to open, by
  /// whatever opens it, so it never does there.
  public var unseen: () -> Bool = { false }
  /// One line at each change of state, for the device's log: what happened and counts, never a word that was heard.
  public var log: (String) -> Void = { _ in }

  /// Whether the box holds what a mute cut off, which what hands-free hears next goes on from.
  public var carries: () -> Bool = { false }
  /// Told as hands-free ends, or a Stop comes: what a mute cut off is not gone on from.
  public var letGo: () -> Void = {}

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
  /// A press's recognizer being started again after it ended by itself unheard (`listenOn`).
  private var reopening: Task<Void, Never>?
  private var way = Way.pressed
  /// What this listening hears is for the box.
  private var adds = false
  /// Pressed over its word that the owner refused it.
  private var again = false
  /// Send ended it: what is in the box goes once the last words are in.
  private var thenSend = false
  /// Muted, how it listens again when unmuted.
  private var resume = Way.open
  /// Whether `speaking` was told true and not yet false.
  private var spoke = false
  /// What has been heard of the thing being said: never less than was heard, whatever the recognizer says last.
  private var utterance = Utterance()
  /// Failures in a row since hands-free last heard anything: how long the next try waits.
  private var failures = 0
  /// Hands-free found the device out of sight as it was to listen: once may be a display switched over.
  private var unseenOnce = false
  /// Whether hands-free has listened since it was turned on: before it has, what stops it starting is said and
  /// ends it, as a press's would; after, it is something to try again.
  private var listened = false
  /// Hands-free is between two listenings, waiting to start the next.
  private var pending = false
  /// Words of this listening were heard while KOS worked the device, the session over since or not: they go marked
  /// so, and hands-free taking only Stop never sends them.
  private var during = false
  /// How long a press waits for a first word before it stops with "Heard nothing": long enough for a recognizer
  /// that is slow to wake, and for the owner to find their words. The only way a press ends by itself unheard.
  public static let firstWord: Duration = .seconds(20)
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
    recognizer.onFree { [weak self] in
      // What had the sound gave it back: hands-free waiting to try again need not.
      guard let self, self.reconnecting, self.pending else { return }
      self.begin(.open, quietly: true)
    }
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
  /// Where the microphone stands, for every place that shows it.
  public var mic: MicState { .of(state: state, handsFree: handsFree, reconnecting: reconnecting, muted: muted) }
  /// Hands-free, with KOS working the device and the owner's choice of Stop alone: the field says so.
  public var stopOnly: Bool { session && handsFree && onlyStopInSession }
  /// Whether the listening now, or the one just ended, was the owner's press or key: hands-free, no hand was on it.
  public var byHand: Bool { way != .open }
  /// Hands-free with nothing heard yet: the field is still the owner's to type in.
  public var waitingOpen: Bool { way == .open && active && words.isEmpty }
  /// What is heard stands in the field's place: any listening but hands-free's before a word.
  public var hearing: Bool { active && !waitingOpen }
  /// What is being heard joins the words in the box.
  public var adding: Bool { adds && active }

  /// What is heard is shown after the box's words, and goes with them: more dictated on to them, or, hands-free, the rest
  /// of what a mute cut off (`carries`).
  public var follows: Bool { adding || (active && way == .open && carries()) }

  /// The listening bars' heights at a time, the newest first.
  func bars(at now: TimeInterval) -> [Double] {
    heardBars.move(to: now, rms: recognizer.level)
    return heardBars.heights
  }

  /// What it had to say for itself, why it could not listen among it, is read: it goes. Whether there was any.
  @discardableResult
  public func dismiss() -> Bool {
    var said = note != nil
    note = nil
    if case .unavailable = state {
      state = .idle
      denied = false
      said = true
    }
    return said
  }

  /// Listens for more to put after what is in the box, as a press does. Not while the microphone is on already.
  public func add() {
    guard mic == .off else { return }
    begin(.pressed)
    adds = true
  }

  /// The button: start listening, or send what was heard.
  public func press() {
    guard !muted else { return }
    switch state {
    case .idle: begin(.pressed)
    case .unavailable:
      let refused = denied
      begin(.pressed)
      again = refused
    case .listening:
      // What hands-free heard while KOS worked is not the owner's to send with a press: the press listens afresh.
      if onlyStop { return takeOver(.pressed, dropping: .tookOver) }
      // Otherwise a press on what hands-free is hearing makes those words the owner's own, as a press from idle would.
      if way == .open {
        way = .pressed
        mark()
      }
      thenSend = adds
      finish()
    // Hands-free between two listenings: the press does not wait for it.
    case .asking: if pending { begin(.pressed) }
    // The last words are on their way already: the box goes with them.
    case .finishing: thenSend = adds
    }
  }

  /// The key went down: listen for as long as it is held. Already listening, the key takes it over.
  public func hold() {
    guard !muted else { return }
    switch state {
    case .idle, .unavailable: begin(.held)
    case .listening:
      // Nor theirs to send with the key: held, it listens afresh.
      if onlyStop { return takeOver(.held, dropping: .tookOver) }
      way = .held
      timer?.cancel()
      mark()
    case .asking: if pending { begin(.held) } else { way = .held }
    case .finishing: break
    }
  }

  /// The key came up: what was heard goes. Let go before listening began, nothing was said.
  public func release() {
    // Muted under a key held for one thing said: let go, there is nothing left to unmute.
    if muted, resume == .held { return cancel("released") }
    guard way == .held else { return }
    switch state {
    case .listening: finish()
    // Let go before listening began: nothing was said. Hands-free on under the key listens on.
    case .asking: if handsFree { takeOver(.open, dropping: .tookOver) } else { cancel("released") }
    default: break
    }
  }

  /// Hands-free on: it listens now and after each thing said, until the cross. What a press has already heard stays the
  /// press's.
  public func startHandsFree() {
    guard !handsFree else { return }
    handsFree = true
    log("handsFree on reason=owner")
    failures = 0
    listened = false
    if muted {
      resume = .open
    } else if !active {
      begin(.open)
    } else if way == .pressed, words.isEmpty, state != .finishing {
      // Turned on under a press before a word: the same listening is hands-free's from here, so the box is the
      // owner's to type in, no first word is waited for, and what the press paused goes on.
      way = .open
      adds = false
      listened = state == .listening
      timer?.cancel()
      rest()
    }
  }

  /// Whether what is cut off now is a mute's to go on from: hands-free's, and not the room's while only Stop is heard.
  public var mutesToGoOn: Bool { muted && handsFree && !stopOnly }

  /// The owner's mute: the microphone closes now, whatever it was in the middle of, and stays closed. What was heard
  /// and not yet sent is not sent.
  public func mute() {
    guard !muted, mic != .off else { return }
    muted = true
    resume = handsFree ? .open : way
    let said = VoiceCommand.plain(words)
    log("muted chars=\(words.count)")
    round += 1
    timer?.cancel()
    recognizer.cancel()
    pending = false
    reconnecting = false
    failures = 0
    words = ""
    state = .idle
    rest()
    if !said.isEmpty { keep(said, .muted) }
  }

  /// It listens again as it did, afresh: a new listening on the microphone as it is now.
  public func unmute() {
    guard muted else { return }
    log("unmuted")
    let adds = adds && resume != .open
    begin(resume)
    self.adds = adds
    muted = false
  }

  public func toggleMute() {
    if muted { unmute() } else { mute() }
  }

  /// KOS began to work this device, or stopped. What is being heard as it does either was heard during a session.
  /// Where hands-free takes only Stop, what it was hearing when the session stops is dropped and it listens afresh,
  /// for anything again: it stays on.
  public func setSession(_ live: Bool) {
    guard live != session else { return }
    let wasOnlyStop = onlyStop
    session = live
    log("session \(live ? "live" : "over")")
    if !words.isEmpty { during = true }
    if !live, wasOnlyStop, active { takeOver(.open, dropping: .working) }
  }

  /// The device left the owner's eyes: listening ends as by their own off, hands-free and a mute with it, and what was
  /// heard and not sent is kept for them. They did not choose to drop it.
  public func leave(_ why: String) {
    end(why, keeping: .away)
  }

  private func end(_ why: String, keeping: VoiceDrop) {
    let said = active ? VoiceCommand.plain(words) : ""
    cancel(why)
    if !said.isEmpty { keep(said, keeping) }
  }

  /// The owner's off: the cross, the hands-free control, and what the device does for them when it is paused, with why
  /// for the log. Listening stops, hands-free too, and what was heard is dropped.
  public func cancel(_ why: String = "owner") {
    if handsFree { log("handsFree off reason=\(why)") }
    handsFree = false
    reconnecting = false
    muted = false
    pending = false
    unseenOnce = false
    guard active else { return }
    log("ended route=cancel reason=\(why) chars=\(words.count)")
    round += 1
    timer?.cancel()
    recognizer.cancel()
    words = ""
    state = .idle
    rest()
  }

  /// The owner typed over what is being heard: it is theirs, for the box, and nothing of it is sent. A press or a key
  /// is over; hands-free listens on, afresh, unless it is `ending`.
  public func takeWords(ending: Bool = false) -> Unsent? {
    guard hearing else { return nil }
    let taken = unsent
    guard handsFree, !ending else {
      cancel("typed")
      return taken
    }
    log("ended route=cancel reason=typed chars=\(words.count)")
    cut()
    begin(.open, quietly: true)
    return taken
  }

  /// Another chat is opened: the listening was the one left's, and ends, hands-free and a mute with it. What was being
  /// heard is that chat's, `title` its name.
  public func leaveChat(_ title: String? = nil) -> Unsent? {
    let left = active ? unsent : nil
    cancel("another chat")
    if left != nil { note = VoiceWords.moved(title) }
    return left
  }

  /// The chat goes out of sight and stays the one shown: what the owner had finished saying, by a press or a pause,
  /// goes now, its last words not waited for.
  public func settleNow() {
    guard state == .finishing else { return }
    recognizer.cancel()
    deliver(route: "left")
  }

  /// The line to KOS is gone: a Send still waiting for the last words is off, and all of it stays in the box. Whether
  /// there was one.
  @discardableResult
  public func lostKOS() -> Bool {
    defer { thenSend = false }
    return thenSend && state == .finishing
  }

  /// What has been heard and has not gone, to keep.
  private var unsent: Unsent? {
    let said = VoiceCommand.plain(words)
    return said.isEmpty ? nil : Unsent(words: said, why: .away, duringSession: during, byHand: byHand)
  }

  /// A Stop: what was being heard is dropped, and nothing more. Hands-free stays as it was, listening afresh, or muted.
  public func drop() {
    letGo()
    if muted {
      // A press or a key that was muted is over.
      if !handsFree { cancel("stop") }
      return
    }
    guard active else { return }
    guard handsFree else { return end("stop", keeping: .stopped) }
    takeOver(.open, dropping: .stopped)
  }

  /// `quietly` is hands-free listening again by itself: the note under the button is the owner's to read, and stays.
  private func begin(_ way: Way, quietly: Bool = false) {
    // Asking from the press itself, not once its task runs: a second press before then starts nothing more.
    if !quietly { note = nil }
    pending = false
    denied = false
    again = false
    state = .asking
    self.way = way
    during = false
    adds = false
    thenSend = false
    utterance = Utterance()
    round += 1
    log("began way=\(way)")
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
      log("ended route=denied\(handsFree ? "; handsFree off reason=denied" : "")")
      handsFree = false
      reconnecting = false
      // Said already, and pressed again: the press puts it away.
      if again { return state = .idle }
      denied = true
      state = .unavailable(wording.denied)
      return
    case .unavailable(let why):
      log("ended route=unavailable")
      if triesAgain { return retry(round: mine) }
      if handsFree { log("handsFree off reason=unavailable") }
      handsFree = false
      state = .unavailable(why)
      return
    }
    if unseen() {
      log("ended route=unseen")
      guard triesAgain, !unseenOnce else { return leave("out of the owner's eyes") }
      unseenOnce = true
      return retry(round: mine)
    }
    unseenOnce = false
    willListen()
    words = ""
    do {
      try open(round: mine)
    } catch {
      log("ended route=noStart")
      if triesAgain { return retry(round: mine) }
      if handsFree { log("handsFree off reason=noStart") }
      handsFree = false
      state = .idle
      note = (error as? SpeechFailure)?.message ?? wording.noStart
      return
    }
    state = .listening
    reconnecting = false
    log("listening")
    if way == .open { listened = true }
    // A press or a key is the owner speaking to KOS already; hands-free, their first word is.
    if way != .open { mark() }
    // A press waits a good while for a first word; hands-free waits for as long as nobody speaks.
    if way == .pressed { wait(Self.firstWord, round: mine) }
  }

  private func open(round mine: Int) throws {
    try recognizer.start(
      heard: { [weak self] words, final in self?.heard(words, final: final, round: mine) },
      failed: { [weak self] why in self?.failed(why, round: mine) })
  }

  /// A recognizer that ended by itself in the middle of a listening (its own wait for speech, a long pause, its time
  /// limit): the owner has not finished, so it is started again in a moment. A press's long wait for a first word runs
  /// on; words are kept, and what is heard next follows them. One that will not start again cuts the listening off.
  private func listenOn(round mine: Int) {
    log("restart afterMs=\(Self.ms(Self.again)) way=\(way)")
    let sleep = self.sleep
    reopening?.cancel()
    reopening = Task { [weak self] in
      await sleep(Self.again)
      guard !Task.isCancelled, let self, mine == self.round, self.state == .listening else { return }
      if self.unseen() { return self.leave("out of the owner's eyes") }
      // A call or an alarm took the sound in that moment: it is not taken back.
      guard self.recognizer.hold == .none else { return self.cutShort(by: "held", self.wording.missed) }
      do {
        try self.open(round: mine)
      } catch {
        self.cutShort(by: "noStart", (error as? SpeechFailure)?.message ?? self.wording.noStart)
      }
    }
  }

  /// Hands-free that has listened before does not end on a recognizer that will not start: it is tried again.
  private var triesAgain: Bool { handsFree && listened }

  /// The recognizer failed under hands-free: said, and tried again after a wait that grows to the last of `retries`,
  /// or, with something else holding the sound, once it is given back, the last of them at most.
  private func retry(round mine: Int) {
    let last = Self.retries.count - 1
    let delay = Self.retries[recognizer.hold == .none ? min(failures, last) : last]
    failures += 1
    reconnecting = true
    words = ""
    state = .asking
    way = .open
    log("restart afterMs=\(Self.ms(delay)) failures=\(failures)")
    listenAgain(after: delay, round: mine)
  }

  /// Listens again, hands-free, once `delay` has passed, unless something else began or ended meanwhile. `atOnce`: the
  /// moment between two recognizers, in which something that took the sound is waited for.
  private func listenAgain(after delay: Duration, round mine: Int, atOnce: Bool = false) {
    timer?.cancel()
    pending = true
    let sleep = self.sleep
    timer = Task { [weak self] in
      await sleep(delay)
      guard !Task.isCancelled, let self, mine == self.round, self.handsFree else { return }
      if atOnce, self.recognizer.hold != .none { return self.retry(round: mine) }
      // Another app still plays over the sound it took: it is not cut off for a listening nobody just asked for.
      if self.recognizer.hold == .playing { return self.listenAgain(after: delay, round: mine) }
      self.begin(.open, quietly: true)
    }
  }

  private func heard(_ heard: String, final: Bool, round mine: Int) {
    guard mine == round, listening else { return }
    // Never less than was heard: an empty result, a last one that holds only the tail, changes nothing (Utterance).
    let before = words, first = before.isEmpty
    utterance.hear(heard, final: final)
    words = utterance.text
    if final || (first && !words.isEmpty) { log("heard chars=\(heard.count) kept=\(words.count) final=\(final)") }
    if !words.isEmpty { failures = 0 }
    // Judged as it is heard, not as it is sent: a session that ends before the pause does not free these words.
    if !words.isEmpty, session { during = true }
    if !words.isEmpty, !onlyStop { mark() }
    // Ended by itself, and not by the owner: they may be in the middle of a sentence, so it listens on. Only their pause
    // or their press sends, and a key still held is them still speaking.
    if final, state == .listening, way != .open || !words.isEmpty {
      utterance.close()
      if way != .held, words != before { wait(pause, round: mine) }
      return listenOn(round: mine)
    }
    if final { return deliver(route: "final") }
    // Words still coming: the pause starts again from now. Before any word, a press keeps its long first wait and
    // hands-free times nothing.
    if state == .listening, way != .held, !words.isEmpty { wait(pause, round: mine) }
  }

  private func failed(_ why: String, round mine: Int) {
    guard mine == round, listening else { return }
    // The owner had finished, by a pause or a press: only the last words are lost, and what was heard goes.
    if state == .finishing, !words.isEmpty || thenSend { return deliver(route: "error") }
    cutShort(by: "error", "\(wording.missed) \(why)")
  }

  /// The listening was cut off, and not by the owner: half a sentence is not sent, by hands-free or a press. It is kept
  /// for them, and with nothing heard a press or a key says `what`. Hands-free is not ended by it, and tries again.
  private func cutShort(by route: String, _ what: String) {
    log("ended route=\(route) chars=\(words.count)")
    round += 1
    timer?.cancel()
    let said = VoiceCommand.plain(words)
    words = ""
    state = .idle
    if !said.isEmpty { keep(said, onlyStop ? .working : .interrupted) } else if way != .open { note = what }
    rest()
    if handsFree { retry(round: round) }
  }

  /// The owner's pause, or their press: the last words are asked for, and whatever has been heard goes once they come,
  /// or once they are late.
  func finish() {
    guard state == .listening else { return }
    state = .finishing
    recognizer.finish()
    wait(settle, round: round)
  }

  /// The thing the owner finished saying is in, by `route`: the recognizer's last result, its error, the wait for a last
  /// result running out. Whatever was heard goes, or is kept with why it did not.
  private func deliver(route: String) {
    log("ended route=\(route) chars=\(words.count) segments=\(utterance.segments)")
    round += 1
    timer?.cancel()
    // Words for KOS, never a slash command: nothing heard can approve, set a mode or halt.
    let said = VoiceCommand.plain(words)
    words = ""
    state = .idle
    let wasOpen = way == .open
    if adds, !said.isEmpty || thenSend {
      log("joined chars=\(said.count) duringSession=\(during) thenSend=\(thenSend)")
      join(said, during, thenSend)
    } else if !said.isEmpty {
      // Where hands-free takes only Stop while KOS works: Stop while it still works, and nothing otherwise.
      if !onlyStop || (session && VoiceCommand.isStop(said)) {
        log("sent chars=\(said.count) duringSession=\(during) byHand=\(!wasOpen)")
        send(said, during, !wasOpen)
      } else {
        keep(said, .working)
      }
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
      log("restart afterMs=\(Self.ms(Self.again))")
      return listenAgain(after: Self.again, round: round, atOnce: true)
    }
    begin(.open, quietly: true)
  }

  /// Words not sent on purpose: said why under the button, and handed to the device to keep for the owner.
  private func keep(_ said: String, _ why: VoiceDrop) {
    // The Stop they said and the one they pressed are one.
    if why == .stopped, VoiceCommand.isStop(said) { return log("dropped reason=stop chars=\(said.count)") }
    log("dropped reason=\(why.rawValue) chars=\(said.count)")
    note = wording.reason(why)
    dropped(Unsent(words: said, why: why, duringSession: during, byHand: byHand, onlyStop: onlyStop))
  }

  private static func ms(_ delay: Duration) -> Int {
    Int(delay.components.seconds) * 1000 + Int(delay.components.attoseconds / 1_000_000_000_000_000)
  }

  /// The owner's choice of Stop alone, and hands-free while KOS works here or with words heard while it did: Stop or
  /// nothing, and it pauses nothing.
  private var onlyStop: Bool { onlyStopInSession && way == .open && (session || during) }

  /// A listening begun afresh in place of the one going: the button or the key on one that takes only Stop, a
  /// session ending, a Stop. What was heard is dropped, and when there was something the owner is told why.
  private func takeOver(_ way: Way, dropping why: VoiceDrop) {
    let said = VoiceCommand.plain(words)
    log("ended route=cancel reason=\(why.rawValue) chars=\(words.count)")
    cut()
    if !said.isEmpty { keep(said, why) }
    begin(way, quietly: !said.isEmpty)
  }

  /// The listening going stops here, its words with it.
  private func cut() {
    round += 1
    timer?.cancel()
    recognizer.cancel()
    words = ""
    rest()
  }

  /// A press nobody spoke into: it stops, and says so. Hands-free on under it listens on.
  private func giveUp() {
    log("ended route=silence chars=0")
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
        // No word in all of a press's first wait: the one way it ends by itself, and it says so.
        if self.words.isEmpty {
          if self.way == .pressed { self.giveUp() }
          return
        }
        self.finish()
      case .finishing:
        // Given up on: nothing of it may go on listening.
        self.recognizer.cancel()
        self.deliver(route: "timeout")
      default: break
      }
    }
  }
}
