import Foundation

/// What the microphone button says when it cannot listen or heard nothing it
/// could send. Each device has its own, since what the owner can do about it
/// differs: a phone points at Settings and the keyboard, a Mac or a browser
/// says it in a few words (`desk`, which KOS for Chrome's voice.ts repeats).
public struct VoiceWords: Equatable, Sendable {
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

  public init(denied: String, noStart: String, missed: String, empty: String, silence: String) {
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
  /// may be the room's, so they never do.
  public static func liftsStop(spoken: Bool) -> Bool { !spoken }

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

  /// Whether a combination is one every app uses (⌘C, ⌘V, ⌘Q, ⌘Tab), KOS for Mac's own ⌥⌘K, or a key the owner
  /// can set to stop KOS, set now or not: never the talk key. A key that stops must not be one that listens.
  public static func isCommon(_ combo: KeyCombo) -> Bool {
    let held = combo.modifiers.intersection([.command, .control, .option, .shift])
    if common[held]?.contains(combo.code) == true { return true }
    if held == OwnKeys.chat.modifiers, combo.code == OwnKeys.chat.code { return true }
    return StopKey.allCases.contains { $0.combo.map { $0.code == combo.code && $0.modifiers == held } ?? false }
  }

  /// The talk key as it stands: the combination, and whether KOS for Mac holds it. A key macOS or another app has
  /// is not KOS's, however the owner chose it: pressed, it is their hand like any other key.
  public struct Binding: Equatable, Sendable {
    public let combo: KeyCombo?
    public let held: Bool

    public static let none = Binding(combo: nil, held: false)

    /// The owner chose it and it cannot be had: said in Settings.
    public var taken: Bool { combo != nil && !held }
    /// The key that is not the owner's hand taking over: the talk key, only while it is KOS's.
    public var exempt: KeyCombo? { held ? combo : nil }
  }

  /// Binds what is kept. `systemHas` says a macOS shortcut holds a combination, which registers and then never
  /// fires; `register` asks macOS for it. The standard is dropped quietly when it cannot be had; a chosen one stays, as taken.
  public static func bind(kept: String?, systemHas: (KeyCombo) -> Bool, register: (KeyCombo) -> Bool) -> Binding {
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

  public static func recorded(code: UInt16, modifiers: Modifiers) -> Recorded {
    let held = modifiers.intersection([.command, .control, .option, .shift])
    if code == 53, held.isEmpty { return .cancel }
    let combo = KeyCombo(code: code, modifiers: held)
    return combo.worksEverywhere && !isCommon(combo) ? .keep(combo) : .ignore
  }
}
