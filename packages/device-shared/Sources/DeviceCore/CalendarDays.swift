import Foundation

/// Days as the owner lives them: every day, week and month the calendar
/// draws is cut on the owner's clock (the feed's `timezone`), never the
/// device's, so a phone abroad shows the same Tuesday as the dashboard.
public struct CalendarClock: Sendable {
  public let calendar: Calendar

  /// `firstWeekday` as Calendar counts them, Sunday 1; the device's own by default.
  public init(zone: TimeZone, firstWeekday: Int = Calendar.current.firstWeekday, locale: Locale = .current) {
    var calendar = Calendar(identifier: .gregorian)
    calendar.timeZone = zone
    calendar.firstWeekday = firstWeekday
    calendar.locale = locale
    self.calendar = calendar
  }

  public var zone: TimeZone { calendar.timeZone }

  /// Midnight starting the day `date` falls on.
  public func startOfDay(_ date: Date) -> Date { calendar.startOfDay(for: date) }

  /// The day `days` after the one `date` falls on, at its midnight.
  public func day(_ days: Int, after date: Date) -> Date {
    calendar.date(byAdding: .day, value: days, to: startOfDay(date)) ?? startOfDay(date).addingTimeInterval(Double(days) * 86_400)
  }

  public func startOfWeek(_ date: Date) -> Date {
    let day = startOfDay(date)
    let back = (calendar.component(.weekday, from: day) - calendar.firstWeekday + 7) % 7
    return self.day(-back, after: day)
  }

  public func startOfMonth(_ date: Date) -> Date {
    calendar.date(from: calendar.dateComponents([.year, .month], from: date)) ?? startOfDay(date)
  }

  /// The month's grid: whole weeks from the one holding its first day, six of them, so every month is one height.
  public func monthGrid(_ date: Date) -> [Date] {
    let first = startOfWeek(startOfMonth(date))
    return (0..<42).map { day($0, after: first) }
  }

  public func sameDay(_ a: Date, _ b: Date) -> Bool { calendar.isDate(a, inSameDayAs: b) }

  public func sameMonth(_ a: Date, _ b: Date) -> Bool {
    calendar.dateComponents([.year, .month], from: a) == calendar.dateComponents([.year, .month], from: b)
  }

  /// `YYYY-MM-DD`, the day `date` falls on.
  public func key(_ date: Date) -> String {
    let c = calendar.dateComponents([.year, .month, .day], from: date)
    return String(format: "%04d-%02d-%02d", c.year ?? 0, c.month ?? 0, c.day ?? 0)
  }

  /// Midnight starting a `YYYY-MM-DD` day; none for words that are not one.
  public func date(_ key: String) -> Date? {
    let parts = key.split(separator: "-").compactMap { Int($0) }
    guard parts.count == 3, key.count == 10 else { return nil }
    let c = DateComponents(year: parts[0], month: parts[1], day: parts[2])
    guard let date = calendar.date(from: c), self.key(date) == key else { return nil }
    return startOfDay(date)
  }

  /// Minutes past midnight on the clock's face, 0 to 1440: 9:00 is 540 on a day the clocks change as on any other.
  public func minutes(_ date: Date) -> Double {
    let c = calendar.dateComponents([.hour, .minute, .second], from: date)
    return Double((c.hour ?? 0) * 60 + (c.minute ?? 0)) + Double(c.second ?? 0) / 60
  }

  /// Whether an item is on a day: an all-day one by its dates, a span when it overlaps the day at all (one that ends
  /// at midnight is not on the next), a moment when it falls in it.
  public func isOn(_ item: CalendarItem, day: Date) -> Bool {
    let start = startOfDay(day)
    if item.allDay, let first = item.date {
      let key = self.key(start)
      let last = item.endDate ?? self.key(self.day(1, after: date(first) ?? start))
      return first <= key && key < last
    }
    let end = self.day(1, after: start)
    if let finish = item.end, finish > item.start { return item.start < end && finish > start }
    return item.start >= start && item.start < end
  }

  /// The items on each day from `first`, `count` days, in the feed's order.
  public func days(_ items: [CalendarItem], from first: Date, count: Int) -> [CalendarDay] {
    (0..<max(0, count)).map { n in
      let day = self.day(n, after: first)
      return CalendarDay(day: day, items: items.filter { isOn($0, day: day) })
    }
  }

  /// A wall time `YYYY-MM-DDTHH:MM` on this clock.
  public func wall(_ date: Date) -> String {
    let c = calendar.dateComponents([.hour, .minute], from: date)
    return key(date) + String(format: "T%02d:%02d", c.hour ?? 0, c.minute ?? 0)
  }
}

/// One day and the items on it.
public struct CalendarDay: Equatable, Identifiable, Sendable {
  public let day: Date
  public let items: [CalendarItem]
  public var id: Date { day }

  public init(day: Date, items: [CalendarItem]) {
    self.day = day
    self.items = items
  }
}

/// Where a timed item sits in a day's column: its top and foot in minutes past midnight, and its lane among the
/// items it overlaps, as a calendar lays a busy morning side by side.
public struct CalendarPlacement: Equatable, Sendable {
  public let id: String
  public let from: Double
  public let to: Double
  public let column: Int
  public let columns: Int
}

public enum CalendarLayout {
  /// The least a block is drawn, in minutes: a moment or a five-minute call still has room for its words.
  public static let shortest: Double = 24

  /// The day's timed items (all-day ones go in their own row), placed: each run of items that overlap shares the
  /// width, each in the first lane free when it starts. A span that began the day before starts at the top, one that
  /// ends the day after at the foot.
  public static func place(_ items: [CalendarItem], day: Date, clock: CalendarClock) -> [CalendarPlacement] {
    let start = clock.startOfDay(day), next = clock.day(1, after: day)
    let spans: [(id: String, from: Double, to: Double)] = items.filter { !$0.allDay && clock.isOn($0, day: day) }.map { item in
      let from = item.start <= start ? 0 : clock.minutes(item.start)
      let end = item.drawnAsSpan ? item.end! : item.start
      let to = end >= next ? 1440 : clock.minutes(end)
      let top = min(from, 1440 - shortest)
      return (item.id, top, max(to, top + shortest))
    }
    .sorted { a, b in a.from != b.from ? a.from < b.from : a.to != b.to ? a.to > b.to : a.id < b.id }

    var placed: [CalendarPlacement] = []
    var group: [(id: String, from: Double, to: Double, column: Int)] = []
    var lanes: [Double] = []
    var groupEnd = -Double.infinity
    func close() {
      placed += group.map { CalendarPlacement(id: $0.id, from: $0.from, to: $0.to, column: $0.column, columns: lanes.count) }
      group = []
      lanes = []
    }
    for span in spans {
      if span.from >= groupEnd { close() }
      let lane = lanes.firstIndex { $0 <= span.from } ?? lanes.count
      if lane == lanes.count { lanes.append(span.to) } else { lanes[lane] = span.to }
      group.append((span.id, span.from, span.to, lane))
      groupEnd = max(groupEnd, span.to)
    }
    close()
    return placed
  }
}
