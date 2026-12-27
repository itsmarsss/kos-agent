import Foundation

/// What a chat's header says and shows, on every surface: one function here and one in TypeScript (`chatpieces.ts`),
/// both held to `packages/shared/fixtures/chatpieces.json`, which is the contract. `ChatHeadBar` draws it.
public enum ChatHead {
  /// Where the line to KOS stands. `off`: the owner disconnected it. `refused`: something answers that cannot be
  /// talked to. `silent`: a KOS that never answers a chat here.
  public enum Link: String, CaseIterable, Codable, Sendable { case on, connecting, away, elsewhere, off, refused, unpaired, silent }
  public enum Tone: String, Codable, Sendable { case text, warn, muted }
  public enum Face: String, Codable, Sendable {
    case idle, working
    case needsYou = "needs-you"
    case asleep
  }

  public struct State: Hashable, Sendable {
    public var link: Link
    /// A turn runs in this chat.
    public var working: Bool
    /// How many asks wait on the owner in this chat.
    public var waiting: Int
    /// The owner has the session KOS works in.
    public var held: Bool
    /// The chat read text the owner did not write.
    public var outside: Bool
    /// "Pause KOS on this Mac" is on. KOS for Mac's alone, so the table shared with the web has no row for it.
    public var pausedHere: Bool

    public init(link: Link = .on, working: Bool = false, waiting: Int = 0, held: Bool = false, outside: Bool = false, pausedHere: Bool = false) {
      self.link = link
      self.working = working
      self.waiting = waiting
      self.held = held
      self.outside = outside
      self.pausedHere = pausedHere
    }
  }

  public struct Row: Equatable, Sendable {
    /// Line one: who is on the other end, or why they are not.
    public let line: String
    public let tone: Tone
    public let face: Face
    /// The count beside the amber hand; 0 draws none.
    public let hand: Int
    /// The amber globe.
    public let globe: Bool
    /// Line two where there is no chat to name; nil is the chat's name.
    public let under: String?
  }

  public enum Words {
    public static let kos = "KOS"
    public static let paused = "Paused on this Mac"
    public static let away = "Can't reach KOS"
    public static let connecting = "Connecting"
    public static let off = "Disconnected"
    public static let refused = "Not connected"
    public static let elsewhere = "Wrong address"
    public static let unpaired = "Not paired yet"
    public static let silent = "Cannot talk here yet"
    public static let newChat = "New chat"
    public static let outside = "Read outside text"
    public static let waiting = "waiting on you"
    public static let trust = "Trust this chat again"
    public static let noChats = "None yet"
    public static let loadingChats = "Loading your chats"
  }

  /// Points at the standard text size; the two lines are `KOSType.body` and `.dense`, the count `.dense`.
  public enum Look {
    public static let height = 56.0
    public static let face = 32.0
    public static let gap = 10.0
    public static let mark = 14.0
    public static let chevron = 13.0
    public static let tap = 44.0

    /// The marks' menu: its words `KOSType.dense`; a row under a pointer, `tap` on a phone; the air round the rows, in a
    /// row and over the heading; its corner.
    public enum Menu {
      public static let row = 30.0
      public static let pad = 3.0
      public static let inset = 9.0
      public static let head = 6.0
      public static let corner = 10.0
    }
  }

  /// Out of KOS's reach it says that alone: what waited or was read may not be so any more.
  public static func row(_ state: State) -> Row {
    let on = state.link == .on
    let said = on && state.pausedHere ? (line: Words.paused, tone: .warn, under: nil) : line(state.link)
    return Row(
      line: said.line, tone: said.tone, face: !on ? .asleep : state.waiting > 0 || state.held ? .needsYou : state.working ? .working : .idle,
      hand: on ? state.waiting : 0, globe: on && state.outside, under: said.under)
  }

  private static func line(_ link: Link) -> (line: String, tone: Tone, under: String?) {
    switch link {
    case .on: (Words.kos, .text, nil)
    case .connecting: (Words.connecting, .muted, nil)
    case .away: (Words.away, .warn, nil)
    case .elsewhere: (Words.elsewhere, .warn, nil)
    case .off: (Words.off, .muted, nil)
    case .refused: (Words.refused, .warn, nil)
    case .unpaired: (Words.kos, .text, Words.unpaired)
    case .silent: (Words.kos, .text, Words.silent)
    }
  }
}
