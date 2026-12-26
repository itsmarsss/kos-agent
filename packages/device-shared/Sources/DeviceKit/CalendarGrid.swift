import DeviceCore
import SwiftUI

/// A day or a week on the clock: the days' names, a row of what is all day,
/// then the hours with each timed item placed by `CalendarLayout`, side by
/// side where they overlap, and a line at the time it is now on today. The
/// line moves once a minute on the kit's `LiveTimeline`, so it stops while
/// the calendar cannot be seen.
public struct CalendarTimeGrid: View {
  private let days: [CalendarDay]
  private let clock: CalendarClock
  private let now: Date
  private let hour: CGFloat
  private let selected: String?
  private let open: (CalendarItem) -> Void
  private let make: ((Date) -> Void)?
  private let sweep: ((Date, Date) -> Void)?
  private let move: ((CalendarMove) -> Void)?

  /// The hours' labels' width, grown with the text size so "12 PM" is never cut.
  public static var gutter: CGFloat { 52 * KOSType.tiny.scaled / KOSType.tiny.rawValue }
  /// How many all-day items a day shows before saying how many more.
  static let allDayMost = 3

  /// `make` is given the time pressed twice on an empty part of a day, to start a new event there; `sweep` the times
  /// swept down one, in quarter hours; `move` a KOS event or a task dragged, to be confirmed before it is sent.
  public init(
    days: [CalendarDay], clock: CalendarClock, now: Date, hour: CGFloat = 44, selected: String? = nil, open: @escaping (CalendarItem) -> Void,
    make: ((Date) -> Void)? = nil, sweep: ((Date, Date) -> Void)? = nil, move: ((CalendarMove) -> Void)? = nil
  ) {
    self.days = days
    self.clock = clock
    self.now = now
    self.hour = hour
    self.selected = selected
    self.open = open
    self.make = make
    self.sweep = sweep
    self.move = move
  }

  private var allDay: [[CalendarItem]] { days.map { $0.items.filter(\.allDay) } }

  /// Where the hours open: an hour before now on today, else an hour before the first item, else 8:00.
  private var firstHour: Int {
    if days.contains(where: { clock.sameDay($0.day, now) }) { return max(0, Int(clock.minutes(now) / 60) - 1) }
    let first = days.flatMap { day in CalendarLayout.place(day.items, day: day.day, clock: clock).map(\.from) }.min()
    return first.map { max(0, min(Int($0 / 60) - 1, 16)) } ?? 8
  }

  public var body: some View {
    VStack(spacing: 0) {
      // A single day is named by whatever shows it; a week names each of its days.
      if days.count > 1 { heads }
      if allDay.contains(where: { !$0.isEmpty }) { allDayRow }
      Hairline()
      ScrollViewReader { scroller in
        ScrollView(.vertical) {
          HStack(alignment: .top, spacing: 0) {
            hours
            ForEach(Array(days.enumerated()), id: \.element.id) { index, day in
              DayColumn(day: day, index: index, count: days.count, clock: clock, hour: hour, selected: selected, open: open, make: make, sweep: sweep, move: move)
                .frame(maxWidth: .infinity)
                .overlay(alignment: .leading) { Rectangle().fill(Theme.line).frame(width: 1) }
            }
          }
          .frame(height: hour * 24)
          .background(alignment: .top) { HourLines(hour: hour).padding(.leading, Self.gutter) }
          .padding(.vertical, 8)
        }
        .onAppear { scroller.scrollTo("hour-\(firstHour)", anchor: .top) }
      }
    }
  }

  private var heads: some View {
    HStack(spacing: 0) {
      Color.clear.frame(width: Self.gutter, height: 1)
      ForEach(days) { day in
        let today = clock.sameDay(day.day, now)
        let date = clock.calendar.component(.day, from: day.day)
        // The name over the number, so a narrow week reads as a wide one does.
        VStack(spacing: 2) {
          Text(weekday(day.day)).font(.kos(.tiny, .semibold)).foregroundStyle(today ? Theme.accent : Theme.faint).lineLimit(1)
          Text("\(date)").font(.kos(.dense, .semibold).monospacedDigit())
            .foregroundStyle(today ? Theme.onAccent : Theme.text)
            .frame(minWidth: 26, minHeight: 26)
            .background(today ? Theme.accent : .clear, in: Circle())
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, 6)
        .accessibilityElement(children: .combine)
        .accessibilityLabel(CalendarWords.date(day.day, clock, weekday: true))
      }
    }
  }

  private func weekday(_ day: Date) -> String {
    clock.calendar.shortWeekdaySymbols[clock.calendar.component(.weekday, from: day) - 1]
  }

  private var allDayRow: some View {
    HStack(alignment: .top, spacing: 0) {
      Text("All day").font(.kos(.tiny)).foregroundStyle(Theme.faint).lineLimit(1).frame(width: Self.gutter - 8, alignment: .trailing).padding(.trailing, 8).padding(.top, 4)
      ForEach(days) { day in
        let items = day.items.filter(\.allDay)
        VStack(alignment: .leading, spacing: 2) {
          ForEach(items.prefix(Self.allDayMost)) { item in
            Button { open(item) } label: { AllDayChip(item: item, picked: item.id == selected) }
              .buttonStyle(.plain)
              .pointingHand()
          }
          if items.count > Self.allDayMost {
            Text("\(items.count - Self.allDayMost) more").font(.kos(.tiny)).foregroundStyle(Theme.faint).padding(.leading, 4)
          }
        }
        .padding(2)
        .frame(maxWidth: .infinity, alignment: .topLeading)
        .overlay(alignment: .leading) { Rectangle().fill(Theme.line).frame(width: 1) }
      }
    }
    .padding(.vertical, 2)
  }

  /// The hours down the side, each named at its line. The grid scrolls to the foot of the hour before the one it
  /// opens at, so that hour's name is not cut by the edge.
  private var hours: some View {
    VStack(spacing: 0) {
      ForEach(0..<24, id: \.self) { h in
        Text(h == 0 ? "" : label(h))
          .font(.kos(.tiny).monospacedDigit())
          .foregroundStyle(Theme.faint)
          .lineLimit(1)
          .frame(width: Self.gutter - 8, height: hour, alignment: .topTrailing)
          .padding(.trailing, 8)
          .offset(y: -7)
          .overlay(alignment: .bottom) { Color.clear.frame(height: 14).id("hour-\(h + 1)") }
          .overlay(alignment: .top) { if h == 0 { Color.clear.frame(height: 1).id("hour-0") } }
      }
    }
  }

  /// An hour as the locale says it, on a day the clocks keep still.
  private func label(_ h: Int) -> String {
    let plain = clock.calendar.date(from: DateComponents(year: 2001, month: 1, day: 15, hour: h)) ?? now
    return CalendarWords.hour(plain, clock)
  }
}

/// The hour lines behind the columns.
private struct HourLines: View {
  let hour: CGFloat

  var body: some View {
    VStack(spacing: 0) {
      ForEach(0..<24, id: \.self) { h in
        Rectangle().fill(h == 0 ? .clear : Theme.line.opacity(0.7)).frame(height: 1).frame(height: hour, alignment: .top)
      }
    }
  }
}

/// One day's hours: its timed items placed, the now line if it is today, a double press or a sweep to make one,
/// and a KOS event or a task dragged (across days too) to move it, asked first.
private struct DayColumn: View {
  let day: CalendarDay
  let index: Int
  let count: Int
  let clock: CalendarClock
  let hour: CGFloat
  let selected: String?
  let open: (CalendarItem) -> Void
  let make: ((Date) -> Void)?
  let sweep: ((Date, Date) -> Void)?
  let move: ((CalendarMove) -> Void)?
  /// The quarter hours being swept.
  @State private var swept: (from: Int, to: Int)?
  /// The item being dragged, and how far.
  @State private var carried: (id: String, minutes: Int, days: Int)?

  private func at(_ minutes: Int) -> Date { clock.startOfDay(day.day).addingTimeInterval(TimeInterval(minutes * 60)) }

  var body: some View {
    let placed = CalendarLayout.place(day.items, day: day.day, clock: clock)
    let items = Dictionary(day.items.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
    GeometryReader { geo in
      let width = geo.size.width - 4
      ZStack(alignment: .topLeading) {
        Color.clear
          .contentShape(Rectangle())
          .onTapGesture(count: 2) { point in
            guard let make else { return }
            // To the quarter hour pressed.
            let minutes = (Double(point.y / hour) * 60 / 15).rounded(.down) * 15
            make(clock.startOfDay(day.day).addingTimeInterval(minutes * 60))
          }
          .gesture(
            DragGesture(minimumDistance: 4)
              .onChanged { drag in
                guard sweep != nil else { return }
                swept = CalendarDrag.sweep(pressed: Double(drag.startLocation.y / hour) * 60, now: Double(drag.location.y / hour) * 60)
              }
              .onEnded { _ in
                if let range = swept { sweep?(at(range.from), at(range.to)) }
                swept = nil
              })
        if let swept {
          RoundedRectangle(cornerRadius: 5, style: .continuous)
            .fill(Theme.accent.opacity(0.22).blended(over: Theme.panel))
            .overlay(alignment: .topLeading) {
              Text(verbatim: "\(CalendarWords.time(at(swept.from), clock)) to \(CalendarWords.time(at(swept.to), clock))")
                .font(.kos(.tiny, .semibold).monospacedDigit()).foregroundStyle(Theme.text).padding(4)
            }
            .frame(width: max(width - 2, 8), height: CGFloat(swept.to - swept.from) / 60 * hour)
            .offset(x: 2, y: CGFloat(swept.from) / 60 * hour)
            .allowsHitTesting(false)
        }
        ForEach(placed, id: \.id) { place in
          if let item = items[place.id] {
            let lane = width / CGFloat(place.columns)
            let shift = carried?.id == item.id ? carried : nil
            Button { open(item) } label: {
              CalendarBlock(item: item, clock: clock, height: CGFloat(place.to - place.from) / 60 * hour, picked: item.id == selected || shift != nil, bare: lane < CalendarBlock.narrowest)
            }
            .buttonStyle(.plain)
            .pointingHand()
            .frame(width: max(lane - 2, 8), height: max(CGFloat(place.to - place.from) / 60 * hour - 1, 12))
            .offset(
              x: 2 + lane * CGFloat(place.column) + CGFloat(shift?.days ?? 0) * geo.size.width,
              y: CGFloat(Double(place.from) + Double(shift?.minutes ?? 0)) / 60 * hour)
            .zIndex(shift == nil ? 0 : 1)
            .highPriorityGesture(
              DragGesture(minimumDistance: 4)
                .onChanged { drag in
                  guard move != nil, CalendarDrag.canDrag(item) else { return }
                  let days = max(-index, min(count - 1 - index, Int((drag.translation.width / max(geo.size.width, 1)).rounded())))
                  let minutes = max(-Int(place.from), min(1440 - Int(place.to), CalendarDrag.snapped(Double(drag.translation.height / hour) * 60)))
                  carried = (item.id, minutes, days)
                }
                .onEnded { _ in
                  if let c = carried, c.id == item.id, c.days != 0 || c.minutes != 0 { move?(CalendarMove(item: item, minutes: c.days * 1440 + c.minutes)) }
                  carried = nil
                },
              including: CalendarDrag.canDrag(item) && move != nil ? .all : .subviews)
          }
        }
        NowLine(day: day.day, clock: clock, hour: hour)
      }
    }
  }
}

/// The time it is now across today's column, moved each minute while it can be seen.
private struct NowLine: View {
  let day: Date
  let clock: CalendarClock
  let hour: CGFloat

  var body: some View {
    LiveTimeline(.periodic(from: Date(), by: 60)) { now in
      if clock.sameDay(now, day) {
        // On whole points and two of them, as the dashboard's: a line and a half was one faint pixel at some minutes.
        let y = (CGFloat(clock.minutes(now)) / 60 * hour).rounded()
        ZStack(alignment: .leading) {
          Rectangle().fill(Theme.danger).frame(height: 2)
          Circle().fill(Theme.danger).frame(width: 8, height: 8).offset(x: -4)
        }
        .offset(y: y - 4)
        .allowsHitTesting(false)
        .accessibilityHidden(true)
      }
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    .allowsHitTesting(false)
  }
}

/// A timed item in a day's column: its source's wash and bar, the title, and its time when there is room.
struct CalendarBlock: View {
  let item: CalendarItem
  let clock: CalendarClock
  let height: CGFloat
  let picked: Bool
  /// Too narrow for a title cut with an ellipsis: as many of its first letters as fit, else its mark.
  var bare = false

  /// The narrowest lane a title is cut with an ellipsis in; under it, its first letters.
  static let narrowest: CGFloat = 44

  var body: some View {
    let shape = RoundedRectangle(cornerRadius: 5, style: .continuous)
    VStack(alignment: .leading, spacing: 1) {
      if bare { letters } else { words }
    }
    .padding(.leading, 7)
    .padding(.trailing, bare ? 1 : 4)
    .padding(.vertical, 3)
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    .background(item.tint.opacity(picked ? 0.3 : 0.16).blended(over: Theme.panel), in: shape)
    .overlay(alignment: .leading) { SourceBar(tint: item.tint).padding(.vertical, 2).padding(.leading, 2) }
    .overlay(shape.strokeBorder(picked ? item.tint.opacity(Theme.edge) : .clear))
    .clipShape(shape)
    .help(Text(verbatim: CalendarWords.card(item, clock)))
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(Text(verbatim: "\(CalendarWords.title(item)), \(CalendarWords.when(item, clock)), \(CalendarWords.source(item))"))
  }

  private var letters: some View {
    let word = CalendarWords.title(item).prefix { !$0.isWhitespace }
    return ViewThatFits(in: .horizontal) {
      ForEach((min(word.count, 2)...max(word.count, 2)).reversed().filter { 1...12 ~= $0 && $0 <= word.count }, id: \.self) { count in
        Text(verbatim: String(word.prefix(count))).fixedSize()
      }
      Image(systemName: item.symbol).foregroundStyle(item.tint)
    }
    .font(.kos(.tiny, .semibold))
    .foregroundStyle(item.gone ? Theme.muted : Theme.text)
    .strikethrough(item.gone)
    .lineLimit(1)
  }

  @ViewBuilder
  private var words: some View {
    HStack(alignment: .firstTextBaseline, spacing: 3) {
      if !item.drawnAsSpan { Image(systemName: item.symbol).font(.kos(.tiny, .semibold)).foregroundStyle(item.tint) }
      Text.itemTitle(item)
        .font(.kos(.small, .semibold))
        .foregroundStyle(item.gone ? Theme.muted : Theme.text)
        .strikethrough(item.gone)
        .lineLimit(height >= 44 ? 2 : 1)
    }
    if height >= 34 {
      Text(CalendarWords.when(item, clock)).font(.kos(.tiny).monospacedDigit()).foregroundStyle(Theme.muted).lineLimit(1)
    }
  }
}

/// An all-day item in the all-day row or a month's day: its title on its source's wash.
struct AllDayChip: View {
  let item: CalendarItem
  let picked: Bool

  var body: some View {
    let shape = RoundedRectangle(cornerRadius: 4, style: .continuous)
    Text.itemTitle(item)
      .font(.kos(.tiny, .semibold))
      .foregroundStyle(item.gone ? Theme.muted : Theme.text)
      .strikethrough(item.gone)
      .lineLimit(1)
      .padding(.horizontal, 5)
      .padding(.vertical, 2)
      .frame(maxWidth: .infinity, alignment: .leading)
      .background(item.tint.opacity(picked ? 0.3 : 0.18).blended(over: Theme.panel), in: shape)
      .accessibilityLabel(Text(verbatim: "\(CalendarWords.title(item)), all day, \(CalendarWords.source(item))"))
  }
}
