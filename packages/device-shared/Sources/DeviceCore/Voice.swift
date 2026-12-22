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
  public static func plain(_ heard: String) -> String {
    String(heard.drop { $0 == "/" || $0.isWhitespace }).trimmingCharacters(in: .whitespacesAndNewlines)
  }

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
  /// it), and one that no longer reads is none.
  public static func resolve(kept: String?, standardFree: Bool) -> KeyCombo? {
    guard let kept else { return standardFree ? standard : nil }
    return kept.isEmpty ? nil : try? KeyCombo.parse(kept)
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
    return combo.worksEverywhere ? .keep(combo) : .ignore
  }
}
