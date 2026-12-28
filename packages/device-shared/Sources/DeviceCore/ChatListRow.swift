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
    gone(at, now: now).map { "\($0.count)\($0.unit.prefix(1))" } ?? "now"
  }

  /// The same age as VoiceOver says it, in full words: "5 minutes ago".
  public static func spoken(_ at: Date, now: Date = Date()) -> String {
    gone(at, now: now).map { "\($0.count) \($0.unit)\($0.count == 1 ? "" : "s") ago" } ?? "just now"
  }

  private static let units = [("year", 365 * 86_400), ("week", 7 * 86_400), ("day", 86_400), ("hour", 3600), ("minute", 60)]

  private static func gone(_ at: Date, now: Date) -> (count: Int, unit: String)? {
    let seconds = Int(now.timeIntervalSince(at))
    return units.first { seconds >= $0.1 }.map { (seconds / $0.1, $0.0) }
  }
}
