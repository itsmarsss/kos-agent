import Foundation

/// A chat in the list of them, on every surface: its name and its age. `CHAT_ROW_LOOK` and `chatAge` of `chatpieces.ts`,
/// both held to `row` in `packages/shared/fixtures/chatpieces.json`. DeviceKit's `ChatRowWords` draws it.
public enum ChatListRow {
  /// Points at the standard text size: a row's height in the list a small window drops from its header, its name
  /// `KOSType.table`; and under a finger, where the rows run edge to edge with a hairline between them, its name
  /// `KOSType.row`. The age is `KOSType.detail`, and `.dense` under a finger.
  public enum Look {
    public static let drop = 36.0
    public static let finger = 52.0
  }

  /// How old a chat is, in whole units gone by: "now", "5m", "3h", "2d", "3w", "1y". No "ago": the room is its name's. A
  /// clock ahead of this one says "now".
  public static func age(_ at: Date, now: Date = Date()) -> String {
    let gone = now.timeIntervalSince(at)
    return units.first { gone >= $0.seconds }.map { "\(Int(gone / $0.seconds))\($0.letter)" } ?? "now"
  }

  private static let units: [(letter: String, seconds: Double)] = [("y", 365 * 86_400), ("w", 7 * 86_400), ("d", 86_400), ("h", 3600), ("m", 60)]

  /// The same age as VoiceOver says it, in words that stand without the row: "5m ago", "just now".
  public static func spoken(_ at: Date, now: Date = Date()) -> String {
    let age = age(at, now: now)
    return age == "now" ? "just now" : "\(age) ago"
  }
}
