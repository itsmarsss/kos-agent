/// A line that must be on an ask's card before a yes, as KOS words it (Must, packages/shared/src/wire/inbox.ts): the
/// card chooses only how it looks.
public struct AskLine: Codable, Equatable, Sendable {
  public let id: String
  public let role: String
  public let tone: String
  public let text: String

  public init(id: String, role: String, tone: String, text: String) {
    self.id = id
    self.role = role
    self.tone = tone
    self.text = text
  }

  public var warns: Bool { tone == "warn" }
  /// What a yes must weigh (a delete, a send, money), which leads the card.
  public var leads: Bool { id == "bar" && warns }
}

/// Part of what a yes does that the ask's title cannot hold: code, a command, a message, a request, an argument. KOS
/// sends it whole, its line breaks kept, a character that hides or reorders text as its code point.
public struct AskBlock: Codable, Equatable, Sendable {
  public let label: String
  public let text: String
  /// How much there is, said where part of it is out of sight: "12 lines, 340 characters". Absent for one short line.
  public let size: String?
  /// What of it KOS leaves out of the text: "1 value hidden".
  public let hidden: String?
  /// Drawn in the code face.
  public let code: Bool?
  /// A yes waits until all of it has been on screen: opened, where the card draws only its start.
  public let mustRead: Bool?

  public init(label: String, text: String, size: String? = nil, hidden: String? = nil, code: Bool? = nil, mustRead: Bool? = nil) {
    self.label = label
    self.text = text
    self.size = size
    self.hidden = hidden
    self.code = code
    self.mustRead = mustRead
  }

  /// The most a card draws of it before it is opened.
  public static let faceLines = 8
  public static let faceCharacters = 480

  /// Whether a yes waits on its being opened: one drawn whole has been read as it stands.
  public var waits: Bool { mustRead == true && face.left > 0 }

  /// What the card draws of it folded, and how many characters are left, none when that is all of it.
  public var face: (text: String, left: Int) {
    var end = text.startIndex
    var lines = 1, taken = 0
    while end < text.endIndex, taken < Self.faceCharacters {
      if text[end].isNewline {
        lines += 1
        if lines > Self.faceLines { break }
      }
      end = text.index(after: end)
      taken += 1
    }
    return (String(text[..<end]), text.distance(from: end, to: text.endIndex))
  }
}
