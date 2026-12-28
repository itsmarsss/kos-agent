import Foundation

/// What the microphone button says when it cannot listen or heard nothing it
/// could send. Each device has its own, since what the owner can do about it
/// differs: a phone points at Settings and the keyboard, a Mac or a browser
/// says it in a few words (`desk`, which the kit's voice.ts repeats).
public struct VoiceWords: Equatable, Sendable {
  /// Heard hands-free while KOS worked the device, and not Stop: not sent, and why.
  public let working: String
  /// Dropped by the owner's Stop.
  public let stopped: String
  /// Dropped by the owner's Mute.
  public let muted: String
  /// Kept, unsent, as the device locked or slept.
  public let away: String
  /// Kept, unsent, as something other than the owner cut the listening off.
  public let interrupted: String
  /// Dropped because the button or the key took the listening over, to hear the owner afresh.
  public let tookOver: String
  /// Heard hands-free and sent, to a session the owner's hand holds: it stays theirs, and this says what ends that.
  public let heardHeld: String
  /// The owner refused the microphone or speech recognition.
  public let denied: String
  /// Listening could not start, and the recognizer did not say why.
  public let noStart: String
  /// Listening ended on a failure; the recognizer's own reason follows it.
  public let missed: String
  /// Listening ended with no words in it.
  public let empty: String
  /// Nobody spoke for as long as the button waits.
  public let silence: String

  public init(
    denied: String, noStart: String, missed: String, empty: String, silence: String,
    working: String = "Not sent: KOS is working. Hold to talk.", stopped: String = "Not sent: stopped.", muted: String = "Not sent: muted.",
    away: String = "Not sent: locked or asleep.", interrupted: String = "Interrupted",
    tookOver: String = "Earlier words dropped.", heardHeld: String = "Heard. Hand back to continue."
  ) {
    self.working = working
    self.stopped = stopped
    self.muted = muted
    self.away = away
    self.interrupted = interrupted
    self.tookOver = tookOver
    self.heardHeld = heardHeld
    self.denied = denied
    self.noStart = noStart
    self.missed = missed
    self.empty = empty
    self.silence = silence
  }

  /// A Mac's and a browser's: a label's worth each.
  public static let desk = VoiceWords(
    denied: "Microphone access is off", noStart: "Could not listen", missed: "Did not catch that.", empty: "Did not catch that", silence: "Heard nothing")
}

/// Why words the owner watched being heard were not sent, when that was on purpose: said where they were shown,
/// never a silent discard.
public enum VoiceDrop: String, Equatable, Sendable {
  /// Hands-free, while KOS worked the device, and it was not Stop.
  case working
  /// The owner's Stop.
  case stopped
  /// The owner's Mute.
  case muted
  /// The device left the owner's eyes: locked, asleep, its screen saver up.
  case away
  /// A call or an alarm took the sound, or the recognizer failed: the owner had not finished.
  case interrupted
  /// The button or the key took the listening over.
  case tookOver
}

/// What becomes of the box when words are kept there, unsent. Whatever the owner has in it is theirs and stays: heard
/// words that do not run on from it stand on a line of their own, ahead of it, as words given back do.
public enum HeardBox: Equatable, Sendable {
  /// Not kept there.
  case leave
  /// Only in an empty box: where hands-free takes only Stop, what else it hears is nobody's to KOS.
  case ifEmpty
  /// After heard words nobody has typed on, else a line of its own.
  case afterHeard
  /// After what a mute held, else a line of its own: what may be the room's runs on from no other words, heard or not.
  case afterMuted
  /// After what is there: one press of theirs.
  case append

  /// Of words that could not go, with nothing the owner did to stop them.
  public static func unsent(duringSession: Bool, byHand: Bool) -> HeardBox { byHand ? .append : duringSession ? .afterMuted : .afterHeard }

  /// The box with the words. `ahead`, the lines of heard words it begins with, which new ones go under.
  public func draft(_ draft: String, adding words: String, under ahead: String = "") -> String {
    if self == .leave { return draft }
    if draft.allSatisfy(\.isWhitespace) { return words }
    if self == .ifEmpty { return draft }
    guard self == .append else {
      if ahead == draft { return "\(draft)\n\(words)" }
      guard !ahead.isEmpty, draft.hasPrefix("\(ahead)\n") else { return "\(words)\n\(draft)" }
      return "\(ahead)\n\(words)\(draft.dropFirst(ahead.count))"
    }
    return draft.last?.isWhitespace == true ? draft + words : "\(draft) \(words)"
  }
}

/// Words heard and not sent on purpose, with what the message they would have been was to say of them.
public struct Unsent: Equatable, Sendable {
  public let words: String
  public let why: VoiceDrop
  /// Any of them heard while KOS worked the device.
  public let duringSession: Bool
  /// The owner's hand was on the button or the key for them.
  public let byHand: Bool
  /// Heard where hands-free takes only Stop.
  public let onlyStop: Bool

  public init(words: String, why: VoiceDrop, duringSession: Bool, byHand: Bool, onlyStop: Bool = false) {
    self.onlyStop = onlyStop
    self.words = words
    self.why = why
    self.duringSession = duringSession
    self.byHand = byHand
  }

  /// Stop, said whole and cut off by an error or an interruption: with something `going` it is obeyed, as stopping is
  /// always safe.
  public func stops(going: Bool) -> Bool { going && (why == .interrupted || why == .working) && VoiceCommand.isStop(words) }

  /// Under their press or their key the owner was speaking on purpose, so what cuts them off leaves the words after
  /// what is in the box. Hands-free, what is heard while KOS works may be the room's or the computer's own sound.
  /// Where it takes only Stop, whatever ended it, nothing else it hears joins the box's words.
  public var box: HeardBox {
    if onlyStop, why != .tookOver { return .ifEmpty }
    switch why {
    case .stopped, .muted, .away: return byHand || !duringSession ? .append : .afterMuted
    // No act of the owner's: what was not asked for never runs on from a draft they typed in.
    case .interrupted: return .unsent(duringSession: duringSession, byHand: byHand)
    case .working: return .ifEmpty
    case .tookOver: return .leave
    }
  }
}

/// What a message sent from the box carries of the heard words that were put there.
public struct HeardMark: Equatable, Codable, Sendable {
  /// Any of them heard while KOS worked the device.
  public var duringSession: Bool
  /// When each thing was heard: KOS judges a session of another device's by it, not by when they are sent.
  public var at: [Date]

  public init(duringSession: Bool, at: [Date] = [Date()]) {
    self.duringSession = duringSession
    self.at = at
  }

  public func joined(_ other: HeardMark?) -> HeardMark {
    guard let other else { return self }
    return HeardMark(duringSession: duringSession || other.duringSession, at: at + other.at.filter { !at.contains($0) })
  }
}

/// Whether the box holds heard words: from the moment they enter it until it is empty, whatever is typed, corrected
/// or taken out meanwhile. The words themselves are read for one thing, an undo or a paste that brings two or more
/// of them back whole after the box was emptied. One word alone is too common to tell from the owner's own.
public struct HeardInBox: Equatable, Sendable {
  private struct Phrase: Equatable {
    let words: String
    let mark: HeardMark
  }

  /// What a message sent from the box now is marked with; nil for the owner's own typing.
  public private(set) var mark: HeardMark?
  private var phrases: [Phrase] = []
  private static let remembered = 20

  public init() {}

  /// Heard words now stand in the box.
  public mutating func add(_ words: String, _ mark: HeardMark) {
    if words.split(whereSeparator: \.isWhitespace).count > 1 { phrases = phrases.suffix(Self.remembered - 1) + [Phrase(words: words, mark: mark)] }
    self.mark = mark.joined(self.mark)
  }

  /// One letter in place of all there was is a message begun anew.
  public static func anew(from old: String, to new: String) -> Bool {
    old.count > 2 && new.trimmingCharacters(in: .whitespacesAndNewlines).count == 1
  }

  /// The box changed, by any hand. Typed a letter at a time the same words are the owner's own.
  public mutating func changed(from old: String, to new: String) {
    if new.allSatisfy(\.isWhitespace) || Self.anew(from: old, to: new) { return mark = nil }
    guard new.count != old.count + 1 else { return }
    for phrase in phrases where new.contains(phrase.words) && !old.contains(phrase.words) { mark = phrase.mark.joined(mark) }
  }
}

extension VoiceWords {
  /// After why words were not sent, where the box had text and did not take them.
  public static let notKept = "Not kept: the box has text."
  /// Words kept in the box of a chat not in sight, by its title, after what KOS says became of them.
  public static func moved(_ title: String?, why: String? = nil) -> String {
    let chat = title.flatMap { $0.isEmpty ? nil : $0 } ?? "its chat"
    return why.map { "\($0)\($0.last.map(".?!".contains) == true ? "" : ".") Kept in \(chat)." } ?? "Not sent: kept in \(chat)."
  }

  public func reason(_ drop: VoiceDrop) -> String {
    switch drop {
    case .working: return working
    case .stopped: return stopped
    case .muted: return muted
    case .away: return away
    case .interrupted: return interrupted
    case .tookOver: return tookOver
    }
  }
}

/// What has been heard of one thing said, as the recognizer's results come. A recognizer revises what it heard, and
/// it also loses it: a last result that is empty, or holds only the tail, or a partial that starts over after a
/// breath because the recognizer began a new segment. One rule: words once heard are never lost to a later result
/// that carries less.
public struct Utterance: Equatable, Sendable {
  /// Segments the recognizer has moved on from, and the one it is on.
  private var done = ""
  private var live = ""
  /// Segments moved on from: by the recognizer starting over, or by its being started again under a held key.
  private var closed = 0

  public init() {}

  /// How many segments the words were joined from: one for a thing said in one go. For the log, which shows how
  /// often the half-length rule below is at work.
  public var segments: Int { closed + (live.isEmpty ? 0 : 1) }

  /// The recognizer ended and another takes its place for the same thing said: what was heard stands, and what the
  /// next one hears follows it.
  public mutating func close() {
    guard !live.isEmpty else { return }
    done = text
    live = ""
    closed += 1
  }

  /// Everything heard so far: what is shown, and what is sent when the utterance ends, by whatever route.
  public var text: String { done.isEmpty ? live : live.isEmpty ? done : "\(done) \(live)" }

  /// A result of the recognizer's. Empty, it changes nothing. One less than half as long as what the segment held is
  /// not a revision: as a partial it is the recognizer starting a new segment, so the old one is kept and this
  /// follows it; as the last result it is a truncation, and what was heard stands.
  public mutating func hear(_ words: String, final: Bool) {
    let heard = words.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !heard.isEmpty else { return }
    if heard.count * 2 < live.count {
      if final { return }
      done = text
      closed += 1
    }
    live = heard
  }
}

/// How the owner's words reached the device: typed, or heard by its microphone. Heard, they are never a command
/// and never lift a Stop; heard while KOS worked the device, KOS takes them as it takes text off the screen, so
/// nothing they lead to rides Auto or a saved yes.
///
/// A device the owner's hand took is handed back by their hand: Hand back, words they typed, or words heard under
/// their press of the microphone button or their held talk key. The voice by itself ends only a pause the voice
/// made (`VoiceHold`). `handsBack` says a heard message is one of those; what hands-free heard over a pause their
/// hand made is not, and hands nothing back.
public enum Said: Equatable, Sendable {
  case typed
  case heard(duringSession: Bool, byHand: Bool, ownPause: Bool = false)
  /// Sent by the owner's hand from a box that heard words were put in: marked as heard words are.
  case kept(HeardMark)
  /// Heard hands-free after words a mute or a Stop had left in the box, and sent with them by no hand.
  case carried(HeardMark, ownPause: Bool)

  public var spoken: Bool { self != .typed }

  /// How long before `now` each thing in a message sent from the box was heard, in milliseconds.
  func heardAgo(_ now: Date) -> [Int]? {
    mark?.at.map { max(0, Int(now.timeIntervalSince($0) * 1000)) }
  }

  /// The box's mark, for words that were in it.
  public var mark: HeardMark? {
    switch self {
    case .kept(let mark), .carried(let mark, _): return mark
    case .typed, .heard: return nil
    }
  }

  public var duringSession: Bool {
    switch self {
    case .typed: return false
    case .heard(let duringSession, _, _): return duringSession
    case .kept(let mark), .carried(let mark, _): return mark.duringSession
    }
  }

  /// Sent by the voice and no key: typed and kept words end with a press of Return of their own.
  public var aloud: Bool {
    switch self {
    case .heard, .carried: return true
    case .typed, .kept: return false
    }
  }

  /// Whether these words may hand back a paused device: typed, sent from the box, heard with the owner's hand on the
  /// button or the key (`byHand`), or heard over a pause that is only the voice's own (`ownPause`).
  public var handsBack: Bool {
    switch self {
    case .heard(_, false, false), .carried(_, false): return false
    default: return true
    }
  }

  /// Whether a hand-back these words make is the voice's alone: no hand was on a button for them, so there is no
  /// pointer leaving one to wait out.
  public var byVoice: Bool {
    switch self {
    case .heard(_, false, _), .carried: return true
    default: return false
    }
  }
}

/// What the owner said, when it is a command of the device's own and not
/// words for KOS: Stop, said whole. "Stop scrolling and open the other one"
/// is steering, and goes to KOS as any words do.
public enum VoiceCommand {
  private static let stops: Set<String> = [
    "stop", "stop it", "stop that", "stop now", "stop working", "cancel", "cancel it", "cancel that", "halt", "abort",
  ]
  /// Words around a command that do not change it.
  private static let fillers: Set<String> = ["kos", "hey", "ok", "okay", "please", "now"]

  /// What was heard, as words for KOS and never a command of the chat's: a transcript that starts with a slash
  /// ("/approve", "/mode auto") loses it. Commands are typed or pressed; a voice in the room cannot give one.
  /// KOS trims the words it is sent before it looks for a command, so everything it trims goes here too: a byte
  /// order mark is not white space to Swift, and is to KOS.
  public static func plain(_ heard: String) -> String {
    let blank: (Character) -> Bool = { $0.isWhitespace || $0 == "\u{FEFF}" }
    let said = heard.drop { $0 == "/" || blank($0) }
    return String(said.dropLast(said.reversed().prefix(while: blank).count))
  }

  /// What becomes of words the microphone heard, once the owner has finished saying them.
  public enum Heard: Equatable, Sendable {
    /// Stop, said whole, with something going: the device's own Stop.
    case stop
    /// Not sent, and why, in words for the chat.
    case refused(String)
    /// The owner's message, marked as heard.
    case send
  }

  public static let pausedWords = "KOS is paused on this Mac, so that was not sent."
  public static let offlineWords = "KOS is not connected, so that was not sent."

  /// Stop first, whatever else holds: it only stops. Then "Pause KOS on this Mac" refuses heard words as it refuses
  /// a session, since a microphone would otherwise be a way round the pause; and a KOS that is not there is sent nothing.
  public static func take(_ words: String, going: Bool, pausedHere: Bool, connected: Bool) -> Heard {
    if going, isStop(words) { return .stop }
    if pausedHere { return .refused(pausedWords) }
    return connected ? .send : .refused(offlineWords)
  }

  /// Whether the owner's words to a KOS lift a Stop they pressed on it: typed ones only. Words a microphone heard
  /// may be the room's, so they never do. Nor does /trust, in any case, as KOS reads it: it loosens one thing, not two.
  public static func liftsStop(spoken: Bool, words: String) -> Bool { !spoken && words.split(whereSeparator: \.isWhitespace).first?.lowercased() != "/trust" }

  /// Whether the whole of what was said is Stop.
  public static func isStop(_ said: String) -> Bool {
    let words = said.lowercased()
      .components(separatedBy: CharacterSet.alphanumerics.inverted)
      .filter { !$0.isEmpty }
    guard !words.isEmpty, words.count <= 6 else { return false }
    if stops.contains(words.joined(separator: " ")) { return true }
    let bare = words.filter { !fillers.contains($0) }
    return stops.contains(bare.joined(separator: " "))
  }
}

/// The owner's voice while KOS works the device: speaking pauses the step in
/// flight as their hand would, and once their words have gone the device is
/// handed back, unless their hand took it meanwhile, which holds it as ever.
public struct VoiceHold: Equatable, Sendable {
  /// Whether the pause now on the session is the voice's own.
  public private(set) var holding = false

  public init() {}

  /// The owner began to speak. True when the session should be paused for it: one is at work, and not held already.
  public mutating func began(working: Bool) -> Bool {
    holding = working
    return working
  }

  /// The owner's hand took the device over: the pause is theirs now, and theirs to hand back.
  public mutating func ownerTookOver() {
    holding = false
  }

  /// Their words went, or were dropped. True when the device should be handed back.
  public mutating func ended() -> Bool {
    defer { holding = false }
    return holding
  }
}

/// Escape pressed twice in a row, quickly: the owner's Stop from the keyboard
/// while KOS has the device. One Escape alone is a key like any other.
public struct DoubleEscape: Equatable, Sendable {
  /// How close together the two presses are.
  public static let within: TimeInterval = 1

  private var last: Date?

  public init() {}

  /// A key went down. True on the second Escape of a pair; any other key between them starts over.
  public mutating func pressed(escape: Bool, at now: Date) -> Bool {
    guard escape else {
      last = nil
      return false
    }
    if let last, now.timeIntervalSince(last) <= Self.within {
      self.last = nil
      return true
    }
    last = now
    return false
  }
}

/// The key held to talk, anywhere on the Mac: the owner's own choice, or
/// ⌃Space while they have made none and nothing else has it.
public enum TalkKey {
  public static let standard = KeyCombo(code: 49, modifiers: .control)

  /// The key from what is kept: none kept is the standard when it is free, an empty one is none (the owner cleared
  /// it), and one that no longer reads, or that every app uses, is none.
  public static func resolve(kept: String?, standardFree: Bool) -> KeyCombo? {
    guard let kept else { return standardFree ? standard : nil }
    guard !kept.isEmpty, let combo = try? KeyCombo.parse(kept), !isCommon(combo) else { return nil }
    return combo
  }

  /// Shortcuts every app and macOS itself use, by the keys' codes: held to talk, one would be taken from all of them.
  private static let common: [Modifiers: Set<UInt16>] = [
    // A S F H Z X C V Q W R T O P N M , Tab Space ` Delete
    .command: [0, 1, 3, 4, 6, 7, 8, 9, 12, 13, 15, 17, 31, 35, 45, 46, 43, 48, 49, 50, 51],
    // Z (redo), 3 4 5 (screenshots), Tab, Q (log out)
    [.command, .shift]: [6, 20, 21, 23, 48, 12],
    // Escape (force quit), Space, D (the Dock)
    [.command, .option]: [53, 49, 2],
    // Q (lock), F (full screen), Space (emoji)
    [.command, .control]: [12, 3, 49],
  ]

  /// Whether a combination is one every app uses (⌘C, ⌘V, ⌘Q, ⌘Tab), KOS for Mac's own ⌥⌘K and ⌃⌥⌘M, or a key the owner
  /// can set to stop KOS, set now or not: never the talk key. A key that stops must not be one that listens.
  public static func isCommon(_ combo: KeyCombo) -> Bool {
    isOthers(combo) || combo.same(as: OwnKeys.chat)
  }

  /// One that is every app's, or KOS for Mac's for something else than talking or its chat window.
  static func isOthers(_ combo: KeyCombo) -> Bool {
    let held = combo.modifiers.intersection([.command, .control, .option, .shift])
    if common[held]?.contains(combo.code) == true || combo.same(as: OwnKeys.mute) { return true }
    return StopKey.allCases.contains { $0.combo.map { $0.code == combo.code && $0.modifiers == held } ?? false }
  }

  /// The talk key as it stands: the combination, and whether KOS for Mac holds it. A key macOS or another app has
  /// is not KOS's, however the owner chose it: pressed, it is their hand like any other key.
  public struct Binding: Equatable, Sendable {
    public let combo: KeyCombo?
    public let held: Bool

    public init(combo: KeyCombo?, held: Bool) {
      self.combo = combo
      self.held = held
    }

    public static let none = Binding(combo: nil, held: false)

    /// The owner chose it and it cannot be had.
    public var taken: Bool { combo != nil && !held }
    /// Why, for Settings.
    public var problem: String? {
      guard taken else { return nil }
      return combo == OwnKeys.mute ? "It mutes the microphone. Pick another." : "macOS or another app has it. Pick another."
    }
    /// The key that is not the owner's hand taking over: the talk key, only while it is KOS's.
    public var exempt: KeyCombo? { held ? combo : nil }
  }

  /// Binds what is kept. `systemHas` says a macOS shortcut holds a combination, which registers and then never
  /// fires; `register` asks macOS for it. The standard is dropped quietly when it cannot be had; a chosen one stays,
  /// as taken, and so does one kept from before it was the mute key.
  public static func bind(kept: String?, systemHas: (KeyCombo) -> Bool, register: (KeyCombo) -> Bool) -> Binding {
    if let kept, (try? KeyCombo.parse(kept)) == OwnKeys.mute { return Binding(combo: OwnKeys.mute, held: false) }
    guard let combo = resolve(kept: kept, standardFree: !systemHas(standard)) else { return .none }
    let held = !systemHas(combo) && register(combo)
    return held || kept != nil ? Binding(combo: combo, held: held) : .none
  }

  /// What a key pressed while the owner records a shortcut does.
  public enum Recorded: Equatable, Sendable {
    /// Escape alone: the shortcut stays as it was.
    case cancel
    case keep(KeyCombo)
    /// Not a shortcut that could work in every app: recording goes on.
    case ignore
  }

  /// `chat`: the chat window's key as the owner chose it, which cannot be this one too.
  public static func recorded(code: UInt16, modifiers: Modifiers, chat: KeyCombo? = nil) -> Recorded {
    recorded(code: code, modifiers: modifiers) { isCommon($0) || chat.map($0.same(as:)) == true }
  }

  static func recorded(code: UInt16, modifiers: Modifiers, never: (KeyCombo) -> Bool) -> Recorded {
    let held = modifiers.intersection([.command, .control, .option, .shift])
    if code == 53, held.isEmpty { return .cancel }
    let combo = KeyCombo(code: code, modifiers: held)
    return combo.worksEverywhere && !never(combo) ? .keep(combo) : .ignore
  }
}

/// The chat window's key, anywhere on the Mac: ⌥⌘K while the owner has made no choice, or theirs.
public enum ChatKey {
  /// Binds what is kept, as TalkKey.bind does: none kept is ⌥⌘K, an empty one is none. One that cannot be had stays, as taken.
  public static func bind(kept: String?, systemHas: (KeyCombo) -> Bool, register: (KeyCombo) -> Bool) -> TalkKey.Binding {
    if kept?.isEmpty == true { return .none }
    let chosen = kept.flatMap { try? KeyCombo.parse($0) }
    guard let combo = kept == nil ? OwnKeys.chat : chosen, !TalkKey.isOthers(combo) else { return .none }
    return TalkKey.Binding(combo: combo, held: !systemHas(combo) && register(combo))
  }

  /// `talk`: the key held to talk, which cannot be this one too.
  public static func recorded(code: UInt16, modifiers: Modifiers, talk: KeyCombo?) -> TalkKey.Recorded {
    TalkKey.recorded(code: code, modifiers: modifiers) { TalkKey.isOthers($0) || talk.map($0.same(as:)) == true }
  }
}
