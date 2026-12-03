import DeviceCore
import SwiftUI

/// One item as a row: its time at the left, its source's bar, the title over
/// what it is and where. The agenda, a picked day and the home's strip all
/// draw their items with it.
public struct CalendarRow: View {
  private let item: CalendarItem
  private let clock: CalendarClock
  private let compact: Bool

  /// `compact` for the strip: one line, the time and the title.
  public init(_ item: CalendarItem, clock: CalendarClock, compact: Bool = false) {
    self.item = item
    self.clock = clock
    self.compact = compact
  }

  /// The time column's width, grown with the text size so "12:00 PM" is never cut; one width, so the bars line up.
  static func timeWidth(compact: Bool) -> CGFloat {
    (compact ? 58 : 64) * KOSType.detail.scaled / KOSType.detail.rawValue
  }

  private var detail: String {
    var parts = [CalendarWords.source(item)]
    if let location = item.location, !location.isEmpty { parts.append(CalendarText.line(location)) }
    if item.recurrence != nil { parts.append("repeats") }
    return parts.joined(separator: " · ")
  }

  /// The time column: the start, or All day, or what a moment is.
  private var times: (String, String?) {
    if item.allDay { return ("All day", nil) }
    let start = CalendarWords.time(item.start, clock)
    guard item.isSpan, let end = item.end, !(clock.sameDay(item.start, end) && CalendarWords.time(end, clock) == start) else { return (start, nil) }
    return (start, clock.sameDay(item.start, end) || end == clock.day(1, after: item.start) ? CalendarWords.time(end, clock) : nil)
  }

  public var body: some View {
    HStack(alignment: .top, spacing: 10) {
      VStack(alignment: .trailing, spacing: 1) {
        Text(times.0).font(.kos(compact ? .small : .detail, .medium).monospacedDigit()).foregroundStyle(Theme.text)
        if !compact, let end = times.1 {
          Text(end).font(.kos(.small).monospacedDigit()).foregroundStyle(Theme.faint)
        }
      }
      .lineLimit(1)
      .frame(width: Self.timeWidth(compact: compact), alignment: .trailing)
      SourceBar(tint: item.tint)
      VStack(alignment: .leading, spacing: 2) {
        HStack(spacing: 5) {
          if !item.isSpan && !item.allDay {
            Image(systemName: item.symbol).font(.kos(.tiny, .semibold)).foregroundStyle(item.tint)
          }
          Text.outside(item.title)
            .font(.kos(compact ? .small : .dense, .medium))
            .foregroundStyle(item.gone ? Theme.muted : Theme.text)
            .strikethrough(item.gone)
            .lineLimit(compact ? 1 : 2)
        }
        if !compact {
          Text(verbatim: detail).font(.kos(.small)).foregroundStyle(Theme.muted).lineLimit(1)
        }
      }
      .frame(maxWidth: .infinity, alignment: .leading)
    }
    .fixedSize(horizontal: false, vertical: true)
    .padding(.vertical, compact ? 3 : 7)
    .contentShape(Rectangle())
    .accessibilityElement(children: .combine)
  }
}

/// The days ahead as a list: each day with anything on it under its name,
/// today always, so it says when today is clear. A press on an item opens it.
public struct CalendarAgenda: View {
  private let days: [CalendarDay]
  private let clock: CalendarClock
  private let now: Date
  private let open: (CalendarItem) -> Void
  /// Said when every day is clear.
  private let empty: String

  public init(days: [CalendarDay], clock: CalendarClock, now: Date, empty: String = "Nothing on these days.", open: @escaping (CalendarItem) -> Void) {
    self.days = days
    self.clock = clock
    self.now = now
    self.empty = empty
    self.open = open
  }

  private var shown: [CalendarDay] {
    days.filter { !$0.items.isEmpty || clock.sameDay($0.day, now) }
  }

  public var body: some View {
    LazyVStack(alignment: .leading, spacing: 0) {
      if days.allSatisfy({ $0.items.isEmpty }) {
        Text(empty).font(.kos(.dense)).foregroundStyle(Theme.muted).padding(.vertical, 18)
      } else {
        ForEach(shown) { day in
          CalendarDayHead(day: day.day, clock: clock, now: now)
          if day.items.isEmpty {
            Text("Nothing else today.").font(.kos(.dense)).foregroundStyle(Theme.muted).padding(.leading, CalendarRow.timeWidth(compact: false) + 23).padding(.vertical, 6)
          }
          ForEach(day.items) { item in
            Button { open(item) } label: { CalendarRow(item, clock: clock) }
              .buttonStyle(.plain)
              .pointingHand()
          }
        }
      }
    }
  }
}

/// A day's name over its items: Today in the accent, any other day in the label's grey.
public struct CalendarDayHead: View {
  let day: Date
  let clock: CalendarClock
  let now: Date

  public init(day: Date, clock: CalendarClock, now: Date) {
    self.day = day
    self.clock = clock
    self.now = now
  }

  public var body: some View {
    let today = clock.sameDay(day, now)
    let words = CalendarWords.day(day, clock, now: now)
    HStack(spacing: 6) {
      Text(words.uppercased()).font(.kos(.tiny, .semibold)).tracking(0.88).foregroundStyle(today ? Theme.accent : Theme.faint)
      if words == "Today" || words == "Tomorrow" {
        Text(CalendarWords.date(day, clock, short: true)).font(.kos(.tiny)).foregroundStyle(Theme.faint)
      }
      Spacer(minLength: 0)
    }
    .padding(.top, 16)
    .padding(.bottom, 4)
    .accessibilityAddTraits(.isHeader)
  }
}

/// A home's Today, head and all, read when it is first shown, and gone while the calendar is switched off.
public struct CalendarToday<Content: View>: View {
  @ObservedObject private var model: CalendarModel
  private let content: () -> Content

  public init(model: CalendarModel, @ViewBuilder content: @escaping () -> Content) {
    self.model = model
    self.content = content
  }

  public var body: some View {
    if !model.off {
      content().task { await model.loadSoon() }
    }
  }
}

/// Today and what is next, small, for a home: today's items not yet over,
/// then the next few after today, and a way into the calendar.
public struct CalendarStrip: View {
  @ObservedObject private var model: CalendarModel
  private let open: () -> Void
  private let openItem: (CalendarItem) -> Void

  public init(model: CalendarModel, open: @escaping () -> Void, openItem: @escaping (CalendarItem) -> Void) {
    self.model = model
    self.open = open
    self.openItem = openItem
  }

  public var body: some View {
    let now = model.now()
    let clock = CalendarClock(zone: model.soon?.zone ?? model.clock.zone)
    let soon = CalendarModel.soon(model.soon, now: now)
    VStack(alignment: .leading, spacing: 2) {
      if soon.today.isEmpty {
        Text(model.soon != nil ? "Nothing else today." : model.soonFailed ? "Couldn't read the calendar." : "Reading the calendar…").font(.kos(.dense)).foregroundStyle(Theme.muted).padding(.vertical, 3)
      }
      ForEach(soon.today) { item in row(item, clock) }
      if !soon.next.isEmpty {
        Text("NEXT").font(.kos(.tiny, .semibold)).tracking(0.88).foregroundStyle(Theme.faint).padding(.top, 8).padding(.bottom, 2)
        ForEach(Array(soon.next.enumerated()), id: \.element.id) { n, item in
          VStack(alignment: .leading, spacing: 0) {
            // The day once, over its first item.
            if n == 0 || !clock.sameDay(soon.next[n - 1].start, item.start) {
              Text(CalendarWords.day(item.start, clock, now: now)).font(.kos(.tiny)).foregroundStyle(Theme.faint).padding(.leading, CalendarRow.timeWidth(compact: true) + 23)
            }
            row(item, clock)
          }
        }
      }
      Button("Open calendar", action: open)
        .buttonStyle(KOSButtonStyle(.ghost, small: true))
        .padding(.top, 6)
        .padding(.leading, -8)
    }
  }

  private func row(_ item: CalendarItem, _ clock: CalendarClock) -> some View {
    Button { openItem(item) } label: { CalendarRow(item, clock: clock, compact: true) }
      .buttonStyle(.plain)
      .pointingHand()
  }
}
