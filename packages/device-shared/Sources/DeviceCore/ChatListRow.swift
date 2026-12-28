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

  /// How old a chat is, in whole units gone by: "now", "5m", "3h", "2d", "3w", "1y". No "ago": the room is its name's. A clock ahead of this one says "now".
  public static func age(_ at: Date, now: Date = Date()) -> String {
    let minutes = Int(now.timeIntervalSince(at) / 60), days = minutes / (24 * 60)
    if minutes < 1 { return "now" }
    if minutes < 60 { return "\(minutes)m" }
    if days < 1 { return "\(minutes / 60)h" }
    return days < 7 ? "\(days)d" : days < 365 ? "\(days / 7)w" : "\(days / 365)y"
  }
}
