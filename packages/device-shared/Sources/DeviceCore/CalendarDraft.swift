import Foundation

/// How often an event repeats, as the editor offers it: the four plain rules,
/// or a rule made elsewhere (by KOS, on the dashboard) kept as it is.
public enum CalendarRepeat: Hashable, Sendable {
  case never, daily, weekly, monthly, yearly
  case custom(String)

  public init(rule: String?) {
    switch rule {
    case nil, "": self = .never
    case "FREQ=DAILY": self = .daily
    case "FREQ=WEEKLY": self = .weekly
    case "FREQ=MONTHLY": self = .monthly
    case "FREQ=YEARLY": self = .yearly
    case let rule?: self = .custom(rule)
    }
  }

  /// The rule KOS is sent: each plain one repeats on the start's own weekday, date or day of the year.
  public var rule: String? {
    switch self {
    case .never: nil
    case .daily: "FREQ=DAILY"
    case .weekly: "FREQ=WEEKLY"
    case .monthly: "FREQ=MONTHLY"
    case .yearly: "FREQ=YEARLY"
    case .custom(let rule): rule
    }
  }

  public var words: String {
    switch self {
    case .never: "Does not repeat"
    case .daily: "Every day"
    case .weekly: "Every week"
    case .monthly: "Every month"
    case .yearly: "Every year"
    case .custom: "Repeats on its own rule"
    }
  }

  /// What the editor offers, with a custom rule the event already has kept among them.
  public static func choices(keeping current: CalendarRepeat) -> [CalendarRepeat] {
    let plain: [CalendarRepeat] = [.never, .daily, .weekly, .monthly, .yearly]
    if case .custom = current { return plain + [current] }
    return plain
  }
}

/// A KOS event, deadline or reminder as the editor holds it, and the body
/// each route takes from it (docs/calendar.md, Fields when making or
/// changing one). Times go as UTC instants, which KOS reads on the event's
/// own clock whatever its zone; days as `YYYY-MM-DD` on the owner's.
public struct CalendarDraft: Equatable, Sendable {
  public var title: String
  /// event, deadline or reminder: the kinds KOS keeps.
  public var kind: CalendarKind
  public var allDay: Bool
  public var start: Date
  /// A timed event's end; deadlines and reminders are moments.
  public var end: Date
  /// An all-day event's last day, inclusive as the owner reads it.
  public var lastDay: Date
  public var repeats: CalendarRepeat
  /// Minutes before the start; nil leaves KOS's default for the kind (a new one only).
  public var reminders: [Int]?
  public var location: String
  public var notes: String

  /// The kinds the owner makes.
  public static let kinds: [CalendarKind] = [.event, .deadline, .reminder]
  /// The reminder offsets the editor offers, minutes before the start.
  public static let reminderChoices: [Int] = [0, 5, 10, 30, 60, 1440]
  /// What KOS takes (docs/calendar.md): a title of at most 200 characters, notes 2,000, a place 200, five reminders.
  public static let titleMost = 200
  public static let notesMost = 2000
  public static let locationMost = 200

  /// A new event: the next whole hour on `day`, an hour long, or the day itself when `allDay`.
  public static func new(on day: Date, now: Date = Date(), allDay: Bool = false, clock: CalendarClock) -> CalendarDraft {
    let base = clock.startOfDay(day)
    let hour = clock.sameDay(day, now) ? min(23, Int(clock.minutes(now) / 60) + 1) : 9
    let start = clock.calendar.date(byAdding: .hour, value: hour, to: base) ?? base
    return CalendarDraft(
      title: "", kind: .event, allDay: allDay, start: allDay ? base : start, end: start.addingTimeInterval(3600), lastDay: base,
      repeats: .never, reminders: nil, location: "", notes: "")
  }

  public init(
    title: String, kind: CalendarKind, allDay: Bool, start: Date, end: Date, lastDay: Date, repeats: CalendarRepeat, reminders: [Int]?,
    location: String, notes: String
  ) {
    self.title = title
    self.kind = kind
    self.allDay = allDay
    self.start = start
    self.end = end
    self.lastDay = lastDay
    self.repeats = repeats
    self.reminders = reminders
    self.location = location
    self.notes = notes
  }

  /// A KOS item, to change.
  public init(_ item: CalendarItem, clock: CalendarClock) {
    let start = item.allDay ? (item.date.flatMap(clock.date) ?? clock.startOfDay(item.start)) : item.start
    let after = item.endDate.flatMap(clock.date) ?? clock.day(1, after: start)
    self.init(
      title: item.title, kind: CalendarDraft.kinds.contains(item.kind) ? item.kind : .event, allDay: item.allDay, start: start,
      end: item.isSpan && !item.allDay ? item.end! : start.addingTimeInterval(3600), lastDay: clock.day(-1, after: max(after, clock.day(1, after: start))),
      repeats: CalendarRepeat(rule: item.recurrence), reminders: item.reminders ?? [], location: item.location ?? "", notes: item.notes ?? "")
  }

  /// A timed event's end, moved with its start so the length is kept.
  public mutating func moveStart(to date: Date) {
    let length = end.timeIntervalSince(start)
    start = date
    end = date.addingTimeInterval(max(60, length))
  }

  /// The title as KOS keeps it: one line, trimmed.
  public var cleanTitle: String { CalendarText.line(title).trimmingCharacters(in: .whitespaces) }

  /// Why it cannot be saved yet, in the owner's words; nil when it can.
  public var problem: String? {
    if cleanTitle.isEmpty { return "Give it a title first." }
    if cleanTitle.count > Self.titleMost { return "A title is at most \(Self.titleMost) characters." }
    if notes.count > Self.notesMost { return "Notes are at most \(Self.notesMost) characters." }
    if location.count > Self.locationMost { return "A place is at most \(Self.locationMost) characters." }
    if (reminders?.count ?? 0) > 5 { return "At most five reminders." }
    if kind == .reminder && allDay { return "A reminder is at a time: turn All day off." }
    if kind == .event && !allDay && end <= start { return "It has to end after it starts." }
    if allDay && lastDay < start { return "The last day can't be before the first." }
    return nil
  }

  /// Every field, to make it (`POST /api/calendar/events`).
  public func makeBody(clock: CalendarClock) -> JSONValue {
    var body: [String: JSONValue] = ["title": .string(cleanTitle), "kind": .string(kind.rawValue)]
    body.merge(when(clock: clock)) { _, new in new }
    if let rule = repeats.rule { body["recurrence"] = .string(rule) }
    if let reminders { body["reminders"] = .array(reminders.map { .number(Double($0)) }) }
    if !location.isEmpty { body["location"] = .string(location) }
    if !notes.isEmpty { body["notes"] = .string(notes) }
    return .object(body)
  }

  /// What changed since `before`, to change it (`POST /api/calendar/events/<id>`); nothing when nothing did. Its
  /// times are the occurrence's own: right for a single event and for "this" one, never for a whole series, which
  /// takes `seriesTimes` in their place.
  public func changeBody(from before: CalendarDraft, clock: CalendarClock) -> [String: JSONValue] {
    var body = plainBody(from: before)
    if timesMoved(from: before, clock: clock) { body.merge(timesBody(from: before, clock: clock)) { _, new in new } }
    return body
  }

  /// What changed but when it is.
  public func plainBody(from before: CalendarDraft) -> [String: JSONValue] {
    var body: [String: JSONValue] = [:]
    if cleanTitle != before.cleanTitle { body["title"] = .string(cleanTitle) }
    if kind != before.kind { body["kind"] = .string(kind.rawValue) }
    if repeats != before.repeats { body["recurrence"] = repeats.rule.map(JSONValue.string) ?? .null }
    if let reminders, reminders != before.reminders { body["reminders"] = .array(reminders.map { .number(Double($0)) }) }
    if location != before.location { body["location"] = location.isEmpty ? .null : .string(location) }
    if notes != before.notes { body["notes"] = notes.isEmpty ? .null : .string(notes) }
    return body
  }

  /// Its time, its day or its kind moved.
  public func timesMoved(from before: CalendarDraft, clock: CalendarClock) -> Bool {
    kind != before.kind || when(clock: clock) != before.when(clock: clock)
  }

  /// When it is now, as the occurrence's own times.
  private func timesBody(from before: CalendarDraft, clock: CalendarClock) -> [String: JSONValue] {
    var body = when(clock: clock)
    // A deadline or reminder is a moment: an end an event had goes.
    if !allDay && kind != .event && before.kind == .event && !before.allDay { body["end"] = .null }
    return body
  }

  /// When a whole series is now, moved from `before` (the occurrence opened) as the web's `seriesFields` does: the
  /// series' own first day, read on the owner's clock, shifted by as many days as the occurrence moved, at the time
  /// picked, as wall times on the owner's clock (`zone`, the feed's own name for it), and the event put on the owner's
  /// zone when it was kept on another. The occurrence's own date is never sent, so moving the 7 December one of a
  /// series begun in September keeps September.
  public func seriesTimes(from before: CalendarDraft, event: CalendarEvent, clock: CalendarClock, zone: String) -> [String: JSONValue] {
    let moved = days(from: before.start, to: start, clock: clock)
    let first = CivilDay.add(moved, to: Self.firstDay(of: event, clock: clock))
    if allDay {
      let span = days(from: start, to: max(lastDay, start), clock: clock)
      return ["date": .string(first), "endDate": .string(CivilDay.add(kind == .event ? span + 1 : 1, to: first))]
    }
    let minutes = Int(clock.minutes(start))
    // The length as the clock face reads it, as KOS counts a series' (wallMinutes): 23:00 to 03:00 is four hours
    // whichever night the clocks change.
    let length = days(from: start, to: end, clock: clock) * 1440 + Int(clock.minutes(end)) - minutes
    var body: [String: JSONValue] = [
      "start": .string(CivilDay.wall(first, minutes: minutes)),
      "end": kind == .event ? .string(CivilDay.wall(first, minutes: minutes + length)) : .null,
    ]
    if event.tz != zone { body["tz"] = .string(zone) }
    return body
  }

  /// Whole days between the days two moments fall on, on the clock.
  private func days(from a: Date, to b: Date, clock: CalendarClock) -> Int {
    clock.calendar.dateComponents([.day], from: clock.startOfDay(a), to: clock.startOfDay(b)).day ?? 0
  }

  /// The series' first day on the owner's clock: a timed one kept on another zone is read there first (a Paris 01:00
  /// is the day before in Toronto), an all-day one is its date wherever it is read.
  static func firstDay(of event: CalendarEvent, clock: CalendarClock) -> String {
    let day = String(event.start.prefix(10))
    guard !event.allDay, event.start.count >= 16, let there = TimeZone(identifier: event.tz) else { return day }
    let parts = day.split(separator: "-").compactMap { Int($0) }
    let time = event.start.dropFirst(11).split(separator: ":").compactMap { Int($0) }
    guard parts.count == 3, time.count >= 2 else { return day }
    var calendar = Calendar(identifier: .gregorian)
    calendar.timeZone = there
    guard let instant = calendar.date(from: DateComponents(year: parts[0], month: parts[1], day: parts[2], hour: time[0], minute: time[1])) else { return day }
    return clock.key(instant)
  }

  /// When it is: a day and the day after its last, or a start and (for an event) an end.
  fileprivate func when(clock: CalendarClock) -> [String: JSONValue] {
    if allDay {
      var fields: [String: JSONValue] = ["date": .string(clock.key(start))]
      // A deadline is one day.
      if kind != .deadline { fields["endDate"] = .string(clock.key(clock.day(1, after: max(lastDay, start)))) }
      return fields
    }
    var fields: [String: JSONValue] = ["start": .string(CalendarInstant.string(start))]
    if kind == .event { fields["end"] = .string(CalendarInstant.string(end)) }
    return fields
  }
}

/// Days as written, `YYYY-MM-DD`, counted on no one's clock: a series' first day moved by whole days.
enum CivilDay {
  private static let calendar: Calendar = {
    var calendar = Calendar(identifier: .gregorian)
    calendar.timeZone = TimeZone(identifier: "UTC")!
    return calendar
  }()

  static func add(_ days: Int, to day: String) -> String {
    let parts = day.split(separator: "-").compactMap { Int($0) }
    guard parts.count == 3, let date = calendar.date(from: DateComponents(year: parts[0], month: parts[1], day: parts[2])),
      let moved = calendar.date(byAdding: .day, value: days, to: date)
    else { return day }
    let c = calendar.dateComponents([.year, .month, .day], from: moved)
    return String(format: "%04d-%02d-%02d", c.year ?? 0, c.month ?? 0, c.day ?? 0)
  }

  /// `YYYY-MM-DDTHH:MM`, `minutes` past the day's midnight, on to the next days past 1440.
  static func wall(_ day: String, minutes: Int) -> String {
    let whole = max(0, minutes)
    return add(whole / 1440, to: day) + String(format: "T%02d:%02d", (whole % 1440) / 60, whole % 60)
  }
}

/// Where a change or removal goes: the event's own id in the path (no
/// occurrence date in it to escape), and which occurrences in the body.
public struct CalendarTarget: Equatable, Sendable {
  public let eventId: String
  public let scope: CalendarScope?
  public let occurrence: String?

  /// For a KOS item; none for anything KOS does not keep. A repeating one's `scope` is asked; a single event takes none.
  public init?(_ item: CalendarItem, scope: CalendarScope?) {
    guard item.source == .local, item.editable, let id = item.eventId, Self.isEventId(id) else { return nil }
    eventId = id
    if item.repeats {
      let scope = scope ?? .this
      // One occurrence is named by its day alone, YYYY-MM-DD; anything else is not one KOS would name.
      if scope == .this && !Self.isDay(item.occurrence) { return nil }
      self.scope = scope
      occurrence = scope == .this ? item.occurrence : nil
    } else {
      self.scope = nil
      occurrence = nil
    }
  }

  /// `evt_` and twelve hex digits, as KOS makes them and the line lets through.
  public static func isEventId(_ id: String) -> Bool {
    id.count == 16 && id.hasPrefix("evt_") && id.dropFirst(4).allSatisfy { $0.isHexDigit && ($0.isNumber || $0.isLowercase) }
  }

  /// `YYYY-MM-DD`, digits where they go.
  static func isDay(_ text: String?) -> Bool {
    guard let text, text.count == 10 else { return false }
    return text.enumerated().allSatisfy { i, c in i == 4 || i == 7 ? c == "-" : c.isASCII && c.isNumber }
  }

  public var path: String { "/api/calendar/events/\(eventId)" }
  public var deletePath: String { path + "/delete" }

  /// `scope` and `occurrence`, added to a change's fields or sent alone to remove it.
  public func fields(_ more: [String: JSONValue] = [:]) -> JSONValue {
    var body = more
    if let scope { body["scope"] = .string(scope.rawValue) }
    if let occurrence { body["occurrence"] = .string(occurrence) }
    return .object(body)
  }
}

/// Text from the calendar as the apps draw it. A title is one line: breaks,
/// tabs, controls and the marks that turn text around (bidi overrides,
/// which can make words read as other words) become spaces. Nothing else
/// changes: what looks like markup stays the characters it is, since every
/// view draws it verbatim.
public enum CalendarText {
  public static func line(_ text: String) -> String {
    String(String.UnicodeScalarView(text.unicodeScalars.map { hidden($0) ? " " : $0 }))
  }

  /// Many lines (notes): breaks kept, the rest as `line`.
  public static func lines(_ text: String) -> String {
    String(String.UnicodeScalarView(text.unicodeScalars.map { $0 == "\n" ? $0 : hidden($0) ? " " : $0 }))
  }

  private static func hidden(_ scalar: Unicode.Scalar) -> Bool {
    switch scalar.value {
    case 0x00...0x1F, 0x7F...0x9F: true
    // Line and paragraph separators, the bidi embeddings, overrides and isolates.
    case 0x2028, 0x2029, 0x202A...0x202E, 0x2066...0x2069, 0x200E, 0x200F, 0x061C: true
    default: false
    }
  }
}
