import DeviceCore
import SwiftUI

/// The calendar's look, shared by every view of it: a colour and a mark for
/// each source, from the kit's tokens, so a KOS event, a Google one, a run
/// and a task read the same in the week, the month, the agenda and the strip.

extension CalendarSource {
  /// KOS's own in the accent, Google's in green, schedules' runs in violet as the Runs page draws them, tasks in amber.
  public var tint: Color {
    switch self {
    case .local: Theme.accent
    case .google: Theme.ok
    case .cron: Theme.violet
    case .task: Theme.warn
    }
  }

  public var symbol: String {
    switch self {
    case .local: "calendar"
    case .google: "globe"
    case .cron: "clock.arrow.circlepath"
    case .task: "checklist"
    }
  }

  /// Its name in a key or a filter.
  public var name: String {
    switch self {
    case .local: "KOS"
    case .google: "Google"
    case .cron: "Runs"
    case .task: "Tasks"
    }
  }
}

extension CalendarItem {
  /// Its source's colour; a failed run in the danger's, a done task or a cancelled event greyed.
  public var tint: Color {
    if failed { return Theme.danger }
    if done == true || cancelled { return Theme.muted }
    return source.tint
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
