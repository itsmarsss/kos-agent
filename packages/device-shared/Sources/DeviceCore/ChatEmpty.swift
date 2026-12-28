import Foundation

/// A chat with nothing in it, on every surface: `chatEmpty` and `CHAT_ASKS` of `chatpieces.ts`, both held to `empty` in
/// `packages/shared/fixtures/chatpieces.json`. DeviceKit's `EmptyChat` draws it.
public enum ChatEmpty {
  public struct Row: Equatable, Sendable {
    public let face: ChatHead.Face
    /// The things to ask are offered.
    public let asks: Bool
  }

  /// The things to ask, by where the chat is. Each is sent as it reads, at one press: it only asks, so it changes nothing
  /// and names nobody.
  public enum Asks {
    public static let mac = ["What am I looking at?", "Summarize this window", "What can you do here?"]
    public static let iphone = ["What's on today?", "What are you working on?", "Plan my week"]
  }

  /// Points at the standard text size. A thing to ask is a capsule of `height` that a press of `tap` finds, `gap` apart;
  /// what a finger asks is `KOSType.body`, what a pointer asks `.table`.
  public enum Look {
    public static let face = 72.0
    public static let gap = 20.0

    public enum Ask {
      public static let height = 32.0
      public static let pad = 14.0
      public static let gap = 12.0
      public static let tap = 44.0
    }
  }

  /// The face and the things to ask, or the face asleep. Why it sleeps is in the chat's header, which every chat here
  /// has: the table's rows with `said`.
  public static func row(_ link: ChatHead.Link) -> Row {
    Row(face: ChatHead.row(.init(link: link)).face, asks: link == .on)
  }

  /// Whether words are the command that starts a new chat, its short form too and in any case, as KOS reads it. Its answer is that chat, empty: what KOS says beside it is not
  /// drawn there.
  public static func starts(_ words: String) -> Bool {
    ["/new", "/n"].contains(words.split(maxSplits: 1, whereSeparator: \.isWhitespace).first?.lowercased())
  }
}
