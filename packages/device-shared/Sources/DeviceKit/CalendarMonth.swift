import DeviceCore
import SwiftUI

/// A month as six weeks of days: each day's number (today on the accent, the
/// picked day ringed, the days of the months around it faint) and what is
/// on it, as titles where there is room (KOS for Mac) or as dots of their
/// sources' colours (KOS for iPhone). A press picks the day.
public struct CalendarMonthGrid: View {
  private let month: Date
  private let days: [CalendarDay]
  private let clock: CalendarClock
  private let now: Date
  private let picked: Date?
  private let titles: Int
  private let cell: CGFloat?
  private let pick: (Date) -> Void

  /// `titles`: how many items a day names before counting the rest; 0 draws dots. `cell`: a day's height, or as tall
  /// as the grid is given shared out.
  public init(month: Date, days: [CalendarDay], clock: CalendarClock, now: Date, picked: Date?, titles: Int, cell: CGFloat? = nil, pick: @escaping (Date) -> Void) {
    self.month = month
    self.days = days
    self.clock = clock
    self.now = now
    self.picked = picked
    self.titles = titles
    self.cell = cell
    self.pick = pick
  }

  /// How many items a day can name, up to `most`, in a grid this tall, its count of the rest under them; 0, dots, when not one.
  public static func titles(height: CGFloat, most: Int) -> Int {
    let grown = KOSType.tiny.scaled / KOSType.tiny.rawValue
    // The weekdays' row, then in each of six weeks the day's figure and its padding, and a line an item.
    let day = (height - 27 * grown) / 6 - 32
    return max(0, min(most, Int(day / (17 * grown + 3)) - 1))
  }

  /// The weekdays' short names, from the week's first.
  private var weekdays: [String] {
    let names = titles == 0 ? clock.calendar.veryShortWeekdaySymbols : clock.calendar.shortWeekdaySymbols
    let first = clock.calendar.firstWeekday - 1
    return Array(names[first...] + names[..<first])
  }

  public var body: some View {
    VStack(spacing: 0) {
      HStack(spacing: 0) {
        ForEach(Array(weekdays.enumerated()), id: \.offset) { _, name in
          Text(name).font(.kos(.tiny, .semibold)).foregroundStyle(Theme.faint).lineLimit(1).frame(maxWidth: .infinity).padding(.vertical, 6)
        }
      }
      Hairline()
      VStack(spacing: 0) {
        ForEach(0..<(days.count / 7), id: \.self) { week in
          HStack(spacing: 0) {
            ForEach(days[(week * 7)..<(week * 7 + 7)]) { day in
              MonthDay(day: day, clock: clock, inMonth: clock.sameMonth(day.day, month), today: clock.sameDay(day.day, now),
                picked: picked.map { clock.sameDay($0, day.day) } ?? false, titles: titles, pick: pick)
                .frame(maxWidth: .infinity, maxHeight: cell == nil ? .infinity : nil)
                .frame(height: cell)
                .overlay(alignment: .leading) { if day.day != days[week * 7].day { Rectangle().fill(Theme.line).frame(width: 1) } }
            }
          }
          .overlay(alignment: .bottom) { Rectangle().fill(Theme.line).frame(height: 1) }
        }
      }
    }
  }
}

private struct MonthDay: View {
  let day: CalendarDay
  let clock: CalendarClock
  let inMonth: Bool
  let today: Bool
  let picked: Bool
  let titles: Int
  let pick: (Date) -> Void

  var body: some View {
    Button { pick(day.day) } label: {
      VStack(alignment: titles == 0 ? .center : .leading, spacing: 3) {
        Text("\(clock.calendar.component(.day, from: day.day))")
          .font(.kos(.detail, today || picked ? .semibold : .regular).monospacedDigit())
          .foregroundStyle(today ? Theme.onAccent : inMonth ? Theme.text : Theme.faint)
          .frame(minWidth: 24, minHeight: 24)
          .background(today ? Theme.accent : .clear, in: Circle())
          .overlay(Circle().strokeBorder(picked && !today ? Theme.accent : .clear, lineWidth: 1.5))
        if titles == 0 {
          HStack(spacing: 3) {
            ForEach(Array(sources.prefix(4)), id: \.self) { tint in Dot(tint, size: 5) }
          }
          .frame(height: 5)
        } else {
          ForEach(day.items.prefix(titles)) { item in
            HStack(spacing: 4) {
              if item.allDay {
                AllDayChip(item: item, picked: false)
              } else {
                Dot(item.tint, size: 5)
                Text.itemTitle(item).font(.kos(.tiny)).foregroundStyle(item.gone ? Theme.muted : Theme.text).strikethrough(item.gone).lineLimit(1)
              }
            }
          }
          if day.items.count > titles {
            Text("\(day.items.count - titles) more").font(.kos(.tiny)).foregroundStyle(Theme.faint)
          }
        }
        Spacer(minLength: 0)
      }
      .padding(4)
      .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: titles == 0 ? .top : .topLeading)
      .background(inMonth ? Color.clear : Theme.panel2.opacity(0.35))
      .contentShape(Rectangle())
    }
    .buttonStyle(.plain)
    .pointingHand()
    .accessibilityLabel(Text(verbatim: "\(CalendarWords.date(day.day, clock, weekday: true)), \(day.items.isEmpty ? "nothing on" : "\(day.items.count) on it")"))
    .accessibilityAddTraits(picked ? .isSelected : [])
  }

  /// One dot a colour, in the order they come: a source's, or a failed run's.
  private var sources: [Color] {
    var seen: [Color] = []
    for item in day.items where !seen.contains(item.tint) { seen.append(item.tint) }
    return seen
  }
}
