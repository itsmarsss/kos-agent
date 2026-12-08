import DeviceCore
import SwiftUI

/// The calendar's look, shared by every view of it: a colour and a mark for
/// each source, from the kit's tokens, and a connected account's own colour,
/// so a KOS event, a school account's, a run and a task read the same in the
/// week, the month, the agenda and the strip.

extension CalendarSource {
  /// KOS's own in the accent, Google's in green, Outlook's in blue (an account's own colour wins), schedules' runs in
  /// violet as the Runs page draws them, tasks in amber.
  public var tint: Color {
    switch self {
    case .local: Theme.accent
    case .google: Theme.ok
    case .microsoft: AccountTint.color("blue") ?? Theme.accent
    case .cron: Theme.violet
    case .task: Theme.warn
    }
  }

  public var symbol: String {
    switch self {
    case .local: "calendar"
    case .google, .microsoft: "globe"
    case .cron: "clock.arrow.circlepath"
    case .task: "checklist"
    }
  }

  /// Its name in a key or a filter.
  public var name: String {
    switch self {
    case .local: "KOS"
    case .google: "Google"
    case .microsoft: "Outlook"
    case .cron: "Runs"
    case .task: "Tasks"
    }
  }
}

extension CalendarItem {
  /// Its account's colour, else its source's; a failed run in the danger's, a done task or a cancelled event greyed.
  public var tint: Color {
    if failed { return Theme.danger }
    if done == true || cancelled { return Theme.muted }
    return AccountTint.color(color) ?? source.tint
  }

  /// A moment's mark: what it is at a glance where there is no length to draw.
  public var symbol: String {
    switch kind {
    case .deadline: "flag"
    case .reminder: "bell"
    case .run: failed ? "exclamationmark.triangle" : "clock.arrow.circlepath"
    case .task: done == true ? "checkmark.circle" : "circle"
    case .event: source.symbol
    }
  }

  /// Drawn struck through: no longer on.
  public var gone: Bool { cancelled || done == true }
}

/// A connected account's colour by the name KOS gives it (docs/connections.md), as the dashboard draws it
/// (`cal-tone--*` in styles.css: a sky blue apart from KOS's accent, the chart's green, orange and yellow, the violet, the danger, a teal, the muted).
public enum AccountTint {
  public static func color(_ name: String?) -> Color? {
    switch name {
    case "blue": Color(dark: Color(hex: 0x2EA6E8), light: Color(hex: 0x0A78C2))
    case "green": Color(dark: Color(hex: 0x199E70), light: Color(hex: 0x1BAF7A))
    case "orange": Color(dark: Color(hex: 0xD95926), light: Color(hex: 0xEB6834))
    case "purple": Theme.violet
    case "red": Theme.danger
    case "teal": Color(dark: Color(hex: 0x1A9BB0), light: Color(hex: 0x0F7F92))
    case "yellow": Color(dark: Color(hex: 0xC98500), light: Color(hex: 0xEDA100))
    case "gray": Theme.muted
    default: nil
    }
  }
}

extension Text {
  /// Words from the calendar exactly as written, on one line: never read as markdown, never a link, whoever wrote
  /// them. Every title, place and note on the calendar is drawn through this or `outsideLines`.
  public static func outside(_ text: String) -> Text {
    Text(verbatim: CalendarText.line(text))
  }

  /// An item's title as the dashboard draws it: its blob's name first, in the amber of a blob's mention, then its
  /// words, unless they only name that blob's schedule ("blob.watch"), which the name says on its own.
  public static func itemTitle(_ item: CalendarItem) -> Text {
    guard let blob = item.blob else { return outside(item.title) }
    let mention = Text(verbatim: "@\(CalendarText.line(blob))").foregroundColor(Theme.warn)
    return CalendarWords.namesItsBlob(item) ? mention : mention + Text(verbatim: " ") + outside(item.title)
  }

  /// The same, keeping its line breaks: an event's notes.
  public static func outsideLines(_ text: String) -> Text {
    Text(verbatim: CalendarText.lines(text))
  }
}

/// A source's bar at a row's edge: the colour of where it is from, three points wide.
struct SourceBar: View {
  let tint: Color

  var body: some View {
    RoundedRectangle(cornerRadius: 1.5, style: .continuous).fill(tint).frame(width: 3)
  }
}
