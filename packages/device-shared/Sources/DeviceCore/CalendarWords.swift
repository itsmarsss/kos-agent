import Foundation

/// The calendar in words, on the owner's clock: an item's time, a day's
/// name, a reminder's offset, and where each connected account stands.
public enum CalendarWords {
  /// A clock time in the owner's zone, the locale's way: "09:00", "9:00 AM".
  public static func time(_ date: Date, _ clock: CalendarClock) -> String {
    var style = Date.FormatStyle(date: .omitted, time: .shortened, locale: clock.calendar.locale ?? .current, calendar: clock.calendar)
    style.timeZone = clock.zone
    return date.formatted(style)
  }

  /// An hour alone, as a grid's side names it: "9 AM", "09".
  public static func hour(_ date: Date, _ clock: CalendarClock) -> String {
    var style = Date.FormatStyle(locale: clock.calendar.locale ?? .current, calendar: clock.calendar).hour()
    style.timeZone = clock.zone
    return date.formatted(style)
  }

  /// "Today", "Tomorrow", "Yesterday", or the weekday and date: "Wednesday, December 9".
  public static func day(_ day: Date, _ clock: CalendarClock, now: Date) -> String {
    if clock.sameDay(day, now) { return "Today" }
    if clock.sameDay(day, clock.day(1, after: now)) { return "Tomorrow" }
    if clock.sameDay(day, clock.day(-1, after: now)) { return "Yesterday" }
    return date(day, clock, weekday: true)
  }

  /// A date, with its weekday when asked: "Wed, Dec 9" short, "Wednesday, December 9" long.
  public static func date(_ day: Date, _ clock: CalendarClock, weekday: Bool = false, short: Bool = false) -> String {
    var style = Date.FormatStyle(locale: clock.calendar.locale ?? .current, calendar: clock.calendar).month(short ? .abbreviated : .wide).day()
    if weekday { style = style.weekday(short ? .abbreviated : .wide) }
    if clock.calendar.component(.year, from: day) != clock.calendar.component(.year, from: Date()) { style = style.year() }
    style.timeZone = clock.zone
    return day.formatted(style)
  }

  /// A month and its year: "December 2026", "Dec 2026" short.
  public static func month(_ day: Date, _ clock: CalendarClock, short: Bool = false) -> String {
    var style = Date.FormatStyle(locale: clock.calendar.locale ?? .current, calendar: clock.calendar).month(short ? .abbreviated : .wide).year()
    style.timeZone = clock.zone
    return day.formatted(style)
  }

  /// When an item is, on one line: "09:00 to 10:00", "All day", "Due 17:00", "Ran 06:00".
  public static func when(_ item: CalendarItem, _ clock: CalendarClock) -> String {
    if item.allDay {
      guard let first = item.date.flatMap(clock.date), let after = item.endDate.flatMap(clock.date) else { return "All day" }
      let days = clock.calendar.dateComponents([.day], from: first, to: after).day ?? 1
      return days > 1 ? "All day, \(days) days" : "All day"
    }
    let at = time(item.start, clock)
    // A span shorter than the clock reads (a run of 40 seconds) is one time: never "1:07 AM to 1:07 AM".
    if item.isSpan, let end = item.end, !(clock.sameDay(item.start, end) && time(end, clock) == at) {
      let ends = clock.sameDay(item.start, end) || end == clock.day(1, after: item.start)
        ? time(end, clock) : "\(date(end, clock, weekday: true, short: true)) \(time(end, clock))"
      return "\(at) to \(ends)"
    }
    switch item.kind {
    case .deadline, .task: return "Due \(at)"
    case .run: return item.state == "scheduled" || item.state == nil ? "Runs \(at)" : "Ran \(at)"
    default: return at
    }
  }

  /// What an item is and where it is from: "KOS event", "School, Outlook calendar", "Schedule run, failed", "Task, done".
  public static func source(_ item: CalendarItem) -> String {
    switch item.source {
    case .local:
      switch item.kind {
      case .deadline: return "KOS deadline"
      case .reminder: return "KOS reminder"
      default: return "KOS event"
      }
    case .google, .microsoft:
      let from = item.accountLabel.map { "\(CalendarText.line($0)), \(provider(item.source))" } ?? provider(item.source)
      return item.cancelled ? "\(from), cancelled" : from
    case .cron:
      if let tally = item.tally { return "Schedule, \(CalendarRuns.words(tally))" }
      return item.state == nil || item.state == "scheduled" ? "Schedule run" : "Schedule run, \(outcome(item).lowercased())"
    case .task: return item.done == true ? "Task, done" : "Task"
    }
  }

  /// Whether its title only names its blob's own schedule ("blob.watch"), which the blob's name says on its own.
  public static func namesItsBlob(_ item: CalendarItem) -> Bool {
    item.blob.map { item.title == "blob.\($0)" } ?? false
  }

  /// Its title in words, on one line: a blob's own schedule as "watch's schedule".
  public static func title(_ item: CalendarItem) -> String {
    if let blob = item.blob, namesItsBlob(item) { return "\(CalendarText.line(blob))'s schedule" }
    return CalendarText.line(item.title)
  }

  /// Why its words may not be the owner's, short for its card and whole for its sheet: any account's event may be an
  /// invite (the owner's own entries are marked the same), a task's list had a guest write to it, and a KOS event a
  /// turn wrote after reading outside text (a page, a mail) may carry that text's words. Nil for the owner's.
  public static func trust(_ item: CalendarItem) -> (short: String, long: String)? {
    guard item.trust == .external else { return nil }
    switch item.source {
    case .google, .microsoft:
      return ("From \(provider(item.source)), may be someone else's invite",
        "From \(provider(item.source)). Text here may come from whoever sent an invite, so KOS treats it as outside text.")
    case .task: return ("Written by a guest", "A guest wrote to this list, so KOS treats its text as outside text.")
    default: return ("Written after reading outside text", "Written after KOS read something from outside: read it with care.")
    }
  }

  /// Whose work it is, in a line each: its blob, its project, the chat that wrote it.
  public static func work(_ item: CalendarItem) -> [String] {
    var lines: [String] = []
    if let blob = item.blob { lines.append("Blob @\(CalendarText.line(blob))") }
    if let project = item.project { lines.append("Project \(CalendarText.line(project))") }
    if item.chat != nil { lines.append("Last changed in a chat") }
    return lines
  }

  /// An item's card, line by line, as a pointer resting on it shows it (the dashboard's hover card, in words): its title,
  /// when, what it is and where from, its place and repeat, a run's error, and where it is changed when not here.
  public static func card(_ item: CalendarItem, _ clock: CalendarClock) -> String {
    var lines = [title(item), "\(date(item.start, clock, weekday: true, short: true)), \(when(item, clock))", source(item)]
    lines += work(item)
    if let trust = trust(item) { lines.append(trust.short) }
    if let location = item.location, !location.isEmpty { lines.append(CalendarText.line(location)) }
    if let rule = item.recurrence { lines.append(CalendarRepeatRule.summary(rule, start: item.occurrence ?? clock.key(item.start))) }
    if let next = item.nextRun { lines.append("Next at \(time(next, clock))") }
    if let error = item.error, !error.isEmpty, !item.nothingNew { lines.append(CalendarText.line(error)) }
    switch item.source {
    case .cron: lines.append("Moves with its schedule.")
    case .google, .microsoft:
      lines.append("From \(provider(item.source)), may be someone else's invite.")
      lines.append("Read only here: change it in \(item.source == .google ? "Google Calendar" : "Outlook").")
    default: break
    }
    return lines.joined(separator: "\n")
  }

  /// A connected account's calendar by the name the owner knows it by.
  public static func provider(_ source: CalendarSource) -> String {
    source == .microsoft ? "Outlook calendar" : "Google Calendar"
  }

  /// How a run went, or that it is still to come: "Done", "Failed", "To come".
  public static func outcome(_ item: CalendarItem) -> String {
    switch item.state {
    case nil, "scheduled": "To come"
    case "running": "Running"
    case "ok": "Done"
    case "skipped": item.nothingNew ? "Nothing new" : "Skipped"
    case "partial": "Partly done"
    default: "Failed"
    }
  }

  /// A reminder's offset: "At the start", "10 min before", "1 h before", "1 day before".
  public static func reminder(_ minutes: Int) -> String {
    switch minutes {
    case 0: return "At the start"
    case let m where m % 1440 == 0: return m == 1440 ? "1 day before" : "\(m / 1440) days before"
    default: return "\(length(minutes)) before"
    }
  }

  /// "45 min", "2 h", "1 h 30", as the kit's `minutesWords` says a length.
  private static func length(_ minutes: Int) -> String {
    if minutes < 60 { return "\(minutes) min" }
    let hours = minutes / 60, rest = minutes % 60
    return rest == 0 ? "\(hours) h" : "\(hours) h \(rest)"
  }

  /// How long ago, short: "just now", "12 min ago", "3 h ago", "2 days ago".
  public static func ago(_ date: Date, now: Date) -> String {
    let minutes = Int(now.timeIntervalSince(date) / 60)
    if minutes < 1 { return "just now" }
    if minutes < 60 { return "\(minutes) min ago" }
    if minutes < 1440 { return "\(minutes / 60) h ago" }
    let days = minutes / 1440
    return days == 1 ? "a day ago" : "\(days) days ago"
  }
}

/// Where one connected account's calendar stands in a feed, as the calendar
/// says it over its items. KOS's words for why are its own (never a server's).
public struct AccountStanding: Equatable, Identifiable, Sendable {
  public enum State: Equatable, Sendable {
    /// Read and fresh.
    case fresh(at: Date?)
    /// The cache, possibly out of date: since when, if it was ever read whole.
    case stale(since: Date?, why: String?)
    /// It could not be read, KOS says why.
    case failed(String)
  }

  public let id: String
  public let label: String
  public let color: String
  public let source: CalendarSource
  public let state: State

  public init(_ account: CalendarAccountStatus) {
    id = account.id
    label = CalendarText.line(account.label)
    color = account.color
    source = account.source
    let status = account.status
    state = !status.ok ? .failed(status.error ?? "no reason given") : status.stale ? .stale(since: status.fetchedAt, why: status.error) : .fresh(at: status.fetchedAt)
  }

  /// Its line over the calendar: "School read 3 min ago", "School may be out of date: why; last read 2 h ago".
  public func words(now: Date) -> String {
    switch state {
    case .fresh(let at): return at.map { "\(label) read \(CalendarWords.ago($0, now: now))" } ?? "\(label) connected"
    case .stale(let since, let why):
      let read = since.map { "last read \(CalendarWords.ago($0, now: now))" } ?? "not all of it has been read yet"
      return why.map { "\(label) may be out of date: \($0); \(read)" } ?? "\(label) may be out of date: \(read)"
    case .failed(let why): return "\(label) couldn't be read: \(why)"
    }
  }

  /// Worth a mark in the warn's tone.
  public var warns: Bool {
    if case .fresh = state { return false }
    return true
  }
}

/// Where the owner's connected accounts' calendars stand in a feed: each
/// account's own standing, none connected, or left out here on purpose.
public enum CalendarStanding: Equatable, Sendable {
  case accounts([AccountStanding])
  /// No account's calendar is connected.
  case none
  /// Left out here on purpose.
  case withheld

  /// None when the feed did not ask any account. A KOS from before connected accounts names its one Google
  /// account by its source alone: it reads as one account called Google Calendar.
  public init?(_ feed: CalendarFeed?) {
    guard let feed else { return nil }
    let summed = [feed.sources[.google], feed.sources[.microsoft]].compactMap { $0 }
    if summed.isEmpty && feed.accounts.isEmpty { return nil }
    if summed.contains(where: \.withheld) {
      self = .withheld
    } else if !feed.accounts.isEmpty {
      self = .accounts(feed.accounts.map(AccountStanding.init))
    } else if let google = feed.sources[.google], google.ok {
      self = .accounts([AccountStanding(CalendarAccountStatus(id: "google", source: .google, label: "Google Calendar", color: "", status: google))])
    } else if let failed = summed.first(where: { !$0.ok && !($0.error ?? "").hasSuffix("is not connected") }), let why = failed.error {
      self = .accounts([AccountStanding(CalendarAccountStatus(id: "google", source: .google, label: "Google Calendar", color: "", status: CalendarSourceStatus(ok: false, error: why)))])
    } else {
      self = .none
    }
  }

  /// The line said when there is no account to list.
  public var words: String? {
    switch self {
    case .accounts: nil
    case .none: "No account's calendar is connected. Add one on the dashboard, in Settings, Connections."
    case .withheld: "Your accounts' calendars aren't shown here."
    }
  }

  /// A read now may put something right: not when nothing is connected or it is left out.
  public var refreshable: Bool {
    if case .accounts = self { return true }
    return false
  }
}
