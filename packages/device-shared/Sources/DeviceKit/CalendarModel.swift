import DeviceCore
import Foundation

/// The calendar as KOS for Mac and KOS for iPhone hold it: the span shown
/// (an agenda, a day, a week or a month) around one day, what KOS last
/// answered for it, and the owner's changes to KOS's own events, all through
/// the dashboard's routes over the line (docs/calendar.md). What was read
/// stays up while it is read again; a read overtaken by a newer one is dropped.
@MainActor
public final class CalendarModel: ObservableObject {
  public enum Span: String, CaseIterable, Identifiable, Sendable {
    case agenda, day, week, month
    public var id: String { rawValue }

    public var title: String {
      switch self {
      case .agenda: "Agenda"
      case .day: "Day"
      case .week: "Week"
      case .month: "Month"
      }
    }
  }

  @Published public var span: Span {
    didSet { if span != oldValue { reload() } }
  }
  /// The day the span is drawn around: shown first in the agenda and the day, inside the week and the month.
  @Published public private(set) var anchor: Date
  @Published public private(set) var feed: CalendarFeed?
  @Published public private(set) var loading = false
  /// Why the last read failed, in the owner's words; nil once one succeeds.
  @Published public private(set) var error: String?
  /// Today and the week after, from KOS's cache, for the home's strip.
  @Published public private(set) var soon: CalendarFeed?
  /// KOS answered that the calendar is switched off (409): the calendar says so, and the home's Today is hidden.
  @Published public private(set) var off = false
  /// The strip's last read failed: it says so rather than waiting on.
  @Published public private(set) var soonFailed = false
  /// A change, a removal or a refresh on its way: their buttons wait.
  @Published public private(set) var busy = false
  /// The item open over the calendar, from the calendar itself or from a home's strip.
  @Published public var opened: CalendarItem?
  /// What just happened or why it did not, said for a moment by the shell.
  @Published public var said: Said?
  /// A drag let go, drawn where it would go until the owner says Move or Cancel.
  @Published public private(set) var pendingMove: CalendarMove?

  /// Each one its own, so the same words said twice are shown twice.
  public struct Said: Equatable, Identifiable, Sendable {
    public let id = UUID()
    public let words: String
    public let failed: Bool
  }

  /// How many days the agenda reads at once.
  public static let agendaDays = 14
  /// How many days a week shows where seven columns cannot be read, as on the dashboard: from the day it is on.
  public static let narrowWeek = 3

  private let dashboard: Dashboard
  public let now: () -> Date
  private var reads = 0
  /// The zone the last read was asked in, until KOS names the owner's.
  private var zone: TimeZone
  private let locale: Locale

  /// `zone` is the clock the first read is cut on, this device's, until KOS names the owner's.
  public init(dashboard: Dashboard, span: Span, zone: TimeZone = .current, locale: Locale = .current, now: @escaping () -> Date = Date.init) {
    self.dashboard = dashboard
    self.now = now
    self.span = span
    self.zone = zone
    self.locale = locale
    anchor = CalendarClock(zone: zone, locale: locale).startOfDay(now())
  }

  /// The owner's zone as KOS names it, compared as written ("UTC" stays "UTC", where a TimeZone would say "GMT").
  private var zoneName: String { feed?.timezone ?? soon?.timezone ?? zone.identifier }

  /// The owner's clock, once KOS has named their zone; this device's until then.
  public var clock: CalendarClock { CalendarClock(zone: zone, locale: locale) }

  /// The days the span covers, from its first.
  public var range: (from: Date, days: Int) {
    let clock = clock
    switch span {
    case .agenda: return (clock.startOfDay(anchor), Self.agendaDays)
    case .day: return (clock.startOfDay(anchor), 1)
    case .week: return (clock.startOfWeek(anchor), 7)
    case .month: return (clock.monthGrid(anchor)[0], 42)
    }
  }

  /// The days read: the span's, and past a week's end what its last day's three run on to, so a window made narrower
  /// or wider has them all without asking again.
  private var reach: (from: Date, days: Int) {
    span == .week ? (range.from, range.days + Self.narrowWeek - 1) : range
  }

  /// The items the feed has, by day, over the span, quiet runs left out (`CalendarRuns`).
  public var days: [CalendarDay] { days(narrow: false) }

  /// The same, a week cut to three days from the one it is on when `narrow`.
  public func days(narrow: Bool) -> [CalendarDay] {
    let range = narrow && span == .week ? (from: anchor, days: Self.narrowWeek) : range
    let clock = clock
    var items = CalendarRuns.shown(feed?.items ?? [])
    if let pendingMove { items = items.map { $0.id == pendingMove.item.id ? pendingMove.moved(clock: clock) : $0 } }
    return clock.days(items, from: range.from, count: range.days)
  }

  /// Where each connected account's calendar stands; none when the feed asked no account.
  public var standing: CalendarStanding? { CalendarStanding(feed) }

  // MARK: Reading

  /// The span read again.
  public func load() async {
    reads += 1
    let read = reads
    loading = true
    defer { if read == reads { loading = false } }
    do {
      let got = try await fetch(from: reach.from, days: reach.days, cached: false)
      guard read == reads else { return }
      if adopt(got.zone) {
        // The days were cut on another clock: asked again on the owner's.
        await load()
        return
      }
      feed = got
      error = nil
      // Switched on again: the home's Today comes back.
      if off {
        off = false
        Task { await loadSoon() }
      }
    } catch {
      guard read == reads else { return }
      if Self.switchedOff(error) {
        off = true
        feed = nil
        self.error = nil
      } else {
        self.error = Self.words(error)
      }
    }
  }

  /// Today and the week after, as KOS has them cached: the home's strip never waits on an account.
  public func loadSoon() async {
    do {
      let got = try await fetch(from: clock.startOfDay(now()), days: 8, cached: true)
      _ = adopt(got.zone)
      soon = got
      soonFailed = false
      off = false
    } catch {
      // The strip says only that it could not: the calendar itself says why.
      if Self.switchedOff(error) {
        off = true
        soon = nil
      }
      soonFailed = true
    }
  }

  /// Read once, when nothing has been yet.
  public func ensure() async {
    if feed == nil && !loading { await load() }
  }

  /// The span before or after: a day, a week (three days when `narrow`), a month, or the agenda's two weeks.
  public func step(_ by: Int, narrow: Bool = false) {
    let clock = clock
    switch span {
    case .agenda: anchor = clock.day(by * Self.agendaDays, after: anchor)
    case .day: anchor = clock.day(by, after: anchor)
    case .week: anchor = clock.day(by * (narrow ? Self.narrowWeek : 7), after: anchor)
    case .month: anchor = clock.startOfMonth(clock.calendar.date(byAdding: .month, value: by, to: clock.startOfMonth(anchor)) ?? anchor)
    }
    reload()
  }

  public func goToday() {
    anchor = clock.startOfDay(now())
    reload()
  }

  /// A day picked in the month or the week: the span moves to it, and is read again when that moves what it covers.
  public func pick(_ day: Date, as next: Span? = nil) {
    let was = range
    anchor = clock.startOfDay(day)
    if let next, next != span {
      span = next
    } else if range != was {
      reload()
    }
  }

  /// Every account read now, over the span, then the span again.
  public func refreshAccounts() async {
    await act {
      let range = reach
      let body: JSONValue = .object(["from": .string(clock.key(range.from)), "to": .string(clock.key(clock.day(range.days, after: range.from)))])
      _ = try await dashboard.post("/api/calendar/refresh", body: body)
      return "Your accounts' calendars read again"
    }
  }

  // MARK: Changing KOS's own

  /// Makes the draft a new KOS event; true once KOS has it.
  @discardableResult
  public func make(_ draft: CalendarDraft) async -> Bool {
    if let problem = draft.problem { return refuse(problem) }
    return await act {
      _ = try await dashboard.post("/api/calendar/events", body: draft.makeBody(clock: clock))
      return "Added \(draft.cleanTitle)"
    }
  }

  /// Changes a KOS item to the draft, for the occurrences `scope` names; true once KOS has it (or nothing changed).
  /// A new rule is the series' whatever `scope` says: there is no "this one" of how it repeats, and KOS clears the
  /// rule of an occurrence moved out. A whole series' times are its own first start moved, read from KOS first.
  @discardableResult
  public func change(_ item: CalendarItem, to draft: CalendarDraft, scope: CalendarScope?) async -> Bool {
    if let problem = draft.problem { return refuse(problem) }
    let before = CalendarDraft(item, clock: clock)
    let scope = Self.scope(item, draft: draft, before: before, asked: scope)
    guard let target = CalendarTarget(item, scope: scope) else { return refuse(Self.notKOS(item)) }
    let clock = clock
    let series = target.scope == .all && draft.timesMoved(from: before, clock: clock)
    if !series && draft.changeBody(from: before, clock: clock).isEmpty { return true }
    return await act {
      var fields = draft.plainBody(from: before)
      if series {
        let event = try await dashboard.get(CalendarEventAnswer.self, target.path).event
        fields.merge(draft.seriesTimes(from: before, event: event, clock: clock, zone: zoneName)) { _, new in new }
      } else {
        fields = draft.changeBody(from: before, clock: clock)
      }
      _ = try await dashboard.post(target.path, body: target.fields(fields))
      return "Saved \(draft.cleanTitle)"
    }
  }

  /// The occurrences a change is for: all of them when the rule changed on one that repeats, else as asked.
  public static func scope(_ item: CalendarItem, draft: CalendarDraft, before: CalendarDraft, asked: CalendarScope?) -> CalendarScope? {
    item.repeats && draft.rule != before.rule ? .all : asked
  }

  // MARK: Dragging

  /// A drag let go: held, drawn where it would go, until `confirmMove` or `cancelMove`. Only what may be dragged.
  public func ask(_ move: CalendarMove) {
    guard CalendarDrag.canDrag(move.item), move.minutes != 0 else { return }
    pendingMove = move
  }

  /// Cancel: the block goes back.
  public func cancelMove() {
    pendingMove = nil
  }

  /// Move: a task's due, or a KOS event for the occurrences `scope` names; true once KOS has it.
  @discardableResult
  public func confirmMove(scope: CalendarScope? = nil) async -> Bool {
    guard let move = pendingMove else { return false }
    defer { pendingMove = nil }
    let item = move.item
    if item.source == .task {
      return await act {
        // The task's id is `task:<list>/<n>`: the route takes the list and the number as its own segments.
        _ = try await dashboard.post("/api/calendar/tasks/\(item.id.dropFirst("task:".count))/due", body: .object(["due": .string(move.due(clock: clock))]))
        return "Moved \(CalendarText.line(item.title))"
      }
    }
    var draft = CalendarDraft(item, clock: clock)
    let days = move.minutes / 1440
    if draft.allDay {
      draft.start = clock.day(days, after: draft.start)
      draft.lastDay = clock.day(days, after: draft.lastDay)
    } else {
      draft.start = draft.start.addingTimeInterval(TimeInterval(move.minutes * 60))
      draft.end = draft.end.addingTimeInterval(TimeInterval(move.minutes * 60))
    }
    // All of a series moved by days: the weekdays, month days and date its rule names move with it, or only this one.
    if scope == .all {
      guard let rule = move.seriesRule(clock: clock) else { return refuse("Its rule can't move by this much: move only this one.") }
      draft.rule = rule
    }
    return await change(item, to: draft, scope: scope)
  }

  /// Removes a KOS item, one occurrence or the series; true once KOS has.
  @discardableResult
  public func remove(_ item: CalendarItem, scope: CalendarScope?) async -> Bool {
    guard let target = CalendarTarget(item, scope: scope) else { return refuse(Self.notKOS(item)) }
    return await act {
      _ = try await dashboard.post(target.deletePath, body: target.fields())
      return target.scope == .all ? "Removed every \(CalendarText.line(item.title))" : "Removed \(CalendarText.line(item.title))"
    }
  }

  /// Another KOS, or none: nothing the last one said stays.
  public func reset() {
    reads += 1
    feed = nil
    soon = nil
    soonFailed = false
    off = false
    error = nil
    loading = false
    busy = false
    said = nil
    opened = nil
    pendingMove = nil
  }

  // MARK: Inside

  private func reload() {
    Task { await load() }
  }

  private func fetch(from: Date, days: Int, cached: Bool) async throws -> CalendarFeed {
    var query = ["from": clock.key(from), "to": clock.key(clock.day(days, after: from))]
    if cached { query["cached"] = "1" }
    return try await dashboard.get(CalendarFeed.self, "/api/calendar", query: query)
  }

  /// Takes the owner's zone from KOS; true when it differs from the one the days were cut on.
  private func adopt(_ owner: TimeZone) -> Bool {
    guard owner.identifier != zone.identifier else { return false }
    let wasToday = CalendarClock(zone: zone).sameDay(anchor, now())
    zone = owner
    anchor = wasToday ? clock.startOfDay(now()) : clock.startOfDay(anchor)
    return true
  }

  @discardableResult
  private func act(_ work: () async throws -> String) async -> Bool {
    guard !busy else { return false }
    busy = true
    defer { busy = false }
    do {
      said = Said(words: try await work(), failed: false)
      await load()
      await loadSoon()
      return true
    } catch {
      said = Said(words: Self.words(error), failed: true)
      return false
    }
  }

  private func refuse(_ words: String) -> Bool {
    said = Said(words: words, failed: true)
    return false
  }

  /// The calendar's routes, the only ones KOS for Mac asks over its line (docs/computer.md).
  public static func isCalendarPath(_ path: String) -> Bool {
    path == "/api/calendar" || path.hasPrefix("/api/calendar/")
  }

  /// What the switched-off calendar says, where it would be drawn.
  public static let offWords = (title: "Calendar is switched off", detail: "Turn it on on the dashboard, in Settings, Modules.")

  private static func switchedOff(_ error: Error) -> Bool {
    (error as? Dashboard.Refusal)?.status == 409
  }

  private static func words(_ error: Error) -> String {
    (error as? Dashboard.Refusal)?.message ?? error.localizedDescription
  }

  /// Why an item cannot be changed here: where it is changed instead.
  static func notKOS(_ item: CalendarItem) -> String {
    switch item.source {
    case .google: "Google's events are changed in Google Calendar."
    case .microsoft: "Outlook's events are changed in Outlook."
    case .cron: "A schedule's runs are changed on its schedule."
    case .task: "A task's due date is changed in its list."
    case .local: "KOS couldn't find that event."
    }
  }
}

extension CalendarModel {
  /// The home's strip: today's items not yet over, then the next few after today. Schedules' runs (a job every few
  /// minutes would be all of it), done tasks and cancelled events are left out, as on the dashboard's Home.
  public static func soon(_ feed: CalendarFeed?, now: Date, today most: Int = 4, next: Int = 3) -> (today: [CalendarItem], next: [CalendarItem]) {
    guard let feed else { return ([], []) }
    let clock = CalendarClock(zone: feed.zone)
    let tomorrow = clock.day(1, after: now)
    let live = feed.items.filter { item in
      if item.cancelled || item.done == true { return false }
      if item.source == .cron { return false }
      if item.allDay { return clock.isOn(item, day: now) || item.start >= tomorrow }
      return (item.end ?? item.start) >= now
    }
    let today = live.filter { $0.start < tomorrow }
    let later = live.filter { $0.start >= tomorrow }
    return (Array(today.prefix(most)), Array(later.prefix(next)))
  }
}
