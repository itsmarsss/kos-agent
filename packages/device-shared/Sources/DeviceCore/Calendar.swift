import Foundation

/// The calendar as KOS answers it (docs/calendar.md): one feed of everything
/// dated, from KOS's own events, each connected account's calendars (Google
/// and Microsoft, read only), schedules' runs and tasks with a due date. These mirror the contract's JSON field for
/// field, so a server in any language that keeps to it is read the same.

/// Where an item comes from.
public enum CalendarSource: String, Codable, CaseIterable, Sendable {
  case local, google, microsoft, cron, task

  /// A connected account's calendar (docs/connections.md): someone else's invites, read only here.
  public var isAccount: Bool { self == .google || self == .microsoft }
}

/// What an item is.
public enum CalendarKind: String, Codable, CaseIterable, Sendable {
  case event, deadline, reminder, run, task
}

/// Whose words an item's text is: the owner's, or someone else's (an invite's author is anyone).
public enum CalendarTrust: String, Codable, Sendable {
  case owner, external
}

/// Which occurrences of a repeating event a change or a removal touches.
public enum CalendarScope: String, Codable, CaseIterable, Sendable {
  case this, all
}

/// RFC 3339 instants as the feed writes them, `2026-12-03T14:00:00Z`.
public enum CalendarInstant {
  public static func parse(_ text: String) -> Date? {
    if let date = try? Date(text, strategy: .iso8601) { return date }
    return try? Date(text, strategy: Date.ISO8601FormatStyle(includingFractionalSeconds: true))
  }

  /// In UTC, to the second: what KOS reads as an instant whatever the event's zone.
  public static func string(_ date: Date) -> String {
    Date(timeIntervalSince1970: date.timeIntervalSince1970.rounded(.down)).formatted(.iso8601)
  }
}

/// One dated thing in the feed (`CalendarItem`, calendar/types.ts).
public struct CalendarItem: Decodable, Equatable, Identifiable, Sendable {
  public let id: String
  public let source: CalendarSource
  public let kind: CalendarKind
  /// Outside text when `trust` is external: drawn as plain words only.
  public let title: String
  public let start: Date
  /// None for a moment: a deadline, a reminder, a run still to come, a task.
  public let end: Date?
  public let allDay: Bool
  /// All-day only: the first day and the day after the last, `YYYY-MM-DD` in the owner's zone.
  public let date: String?
  public let endDate: String?
  public let trust: CalendarTrust
  public let editable: Bool
  public let location: String?
  public let notes: String?
  public let reminders: [Int]?
  public let recurrence: String?
  public let eventId: String?
  public let occurrence: String?
  /// A connected account's event: the account's id, and the owner's label and colour for it (Settings > Connections).
  public let account: String?
  public let accountLabel: String?
  public let color: String?
  public let calendarId: String?
  /// The event on its provider's own page, only when it is that (`validLink`); anything else is dropped.
  public let link: URL?
  /// A video link the invite carries: the invite author's choice, never opened from here.
  public let meeting: String?
  public let cancelled: Bool
  public let jobId: Int?
  public let runId: Int?
  public let state: String?
  public let error: String?
  public let list: String?
  public let taskId: Int?
  public let done: Bool?
  /// One schedule's busy day as one all-day item: its runs counted by outcome, and the first still to come.
  public let tally: CalendarRunTally?
  public let nextRun: Date?
  /// Whose work it is, by id: a schedule's blob and project, or the blob, project or chat whose thread last wrote a KOS event.
  public let blob: String?
  public let project: String?
  public let chat: String?

  public init(
    id: String, source: CalendarSource, kind: CalendarKind, title: String, start: Date, end: Date? = nil, allDay: Bool = false,
    date: String? = nil, endDate: String? = nil, trust: CalendarTrust = .owner, editable: Bool = false, location: String? = nil,
    notes: String? = nil, reminders: [Int]? = nil, recurrence: String? = nil, eventId: String? = nil, occurrence: String? = nil,
    account: String? = nil, accountLabel: String? = nil, color: String? = nil, calendarId: String? = nil, link: String? = nil, meeting: String? = nil, cancelled: Bool = false, jobId: Int? = nil, runId: Int? = nil,
    state: String? = nil, error: String? = nil, list: String? = nil, taskId: Int? = nil, done: Bool? = nil, tally: CalendarRunTally? = nil,
    nextRun: Date? = nil, blob: String? = nil, project: String? = nil, chat: String? = nil
  ) {
    self.id = id
    self.source = source
    self.kind = kind
    self.title = title
    self.start = start
    self.end = end
    self.allDay = allDay
    self.date = date
    self.endDate = endDate
    self.trust = trust
    self.editable = editable
    self.location = location
    self.notes = notes
    self.reminders = reminders
    self.recurrence = recurrence
    self.eventId = eventId
    self.occurrence = occurrence
    self.account = account
    self.accountLabel = accountLabel
    self.color = color
    self.calendarId = calendarId
    self.link = Self.validLink(link, source: source)
    self.meeting = meeting
    self.cancelled = cancelled
    self.jobId = jobId
    self.runId = runId
    self.state = state
    self.error = error
    self.list = list
    self.taskId = taskId
    self.done = done
    self.tally = tally
    self.nextRun = nextRun
    self.blob = blob
    self.project = project
    self.chat = chat
  }

  private enum Keys: String, CodingKey {
    case id, source, kind, title, start, end, allDay, date, endDate, trust, editable, location, notes, reminders, recurrence, eventId,
      occurrence, account, accountLabel, color, calendarId, link, meeting, cancelled, jobId, runId, state, error, list, taskId, done, tally, nextRun,
      blob, project, chat
  }

  public init(from decoder: Decoder) throws {
    let c = try decoder.container(keyedBy: Keys.self)
    func instant(_ key: Keys) throws -> Date? {
      guard let text = try c.decodeIfPresent(String.self, forKey: key) else { return nil }
      guard let date = CalendarInstant.parse(text) else {
        throw DecodingError.dataCorruptedError(forKey: key, in: c, debugDescription: "not an RFC 3339 instant")
      }
      return date
    }
    guard let start = try instant(.start) else {
      throw DecodingError.keyNotFound(Keys.start, .init(codingPath: c.codingPath, debugDescription: "an item has a start"))
    }
    self.init(
      id: try c.decode(String.self, forKey: .id),
      source: try c.decode(CalendarSource.self, forKey: .source),
      kind: try c.decode(CalendarKind.self, forKey: .kind),
      title: try c.decode(String.self, forKey: .title),
      start: start,
      end: try instant(.end),
      allDay: try c.decodeIfPresent(Bool.self, forKey: .allDay) ?? false,
      date: try c.decodeIfPresent(String.self, forKey: .date),
      endDate: try c.decodeIfPresent(String.self, forKey: .endDate),
      trust: try c.decodeIfPresent(CalendarTrust.self, forKey: .trust) ?? .external,
      editable: try c.decodeIfPresent(Bool.self, forKey: .editable) ?? false,
      location: try c.decodeIfPresent(String.self, forKey: .location),
      notes: try c.decodeIfPresent(String.self, forKey: .notes),
      reminders: try c.decodeIfPresent([Int].self, forKey: .reminders),
      recurrence: try c.decodeIfPresent(String.self, forKey: .recurrence),
      eventId: try c.decodeIfPresent(String.self, forKey: .eventId),
      occurrence: try c.decodeIfPresent(String.self, forKey: .occurrence),
      account: try c.decodeIfPresent(String.self, forKey: .account),
      accountLabel: try c.decodeIfPresent(String.self, forKey: .accountLabel),
      color: try c.decodeIfPresent(String.self, forKey: .color),
      calendarId: try c.decodeIfPresent(String.self, forKey: .calendarId),
      link: try c.decodeIfPresent(String.self, forKey: .link),
      meeting: try c.decodeIfPresent(String.self, forKey: .meeting),
      cancelled: try c.decodeIfPresent(Bool.self, forKey: .cancelled) ?? false,
      jobId: try c.decodeIfPresent(Int.self, forKey: .jobId),
      runId: try c.decodeIfPresent(Int.self, forKey: .runId),
      state: try c.decodeIfPresent(String.self, forKey: .state),
      error: try c.decodeIfPresent(String.self, forKey: .error),
      list: try c.decodeIfPresent(String.self, forKey: .list),
      taskId: try c.decodeIfPresent(Int.self, forKey: .taskId),
      done: try c.decodeIfPresent(Bool.self, forKey: .done),
      tally: try c.decodeIfPresent(CalendarRunTally.self, forKey: .tally),
      nextRun: try instant(.nextRun),
      blob: try c.decodeIfPresent(String.self, forKey: .blob),
      project: try c.decodeIfPresent(String.self, forKey: .project),
      chat: try c.decodeIfPresent(String.self, forKey: .chat))
  }

  /// The provider's own address for an event, and nothing else, no user, password or port: for Google, https on
  /// www.google.com's /calendar/event with an `eid`; for Microsoft, https on Outlook on the web (outlook.live.com,
  /// outlook.office.com, outlook.office365.com). KOS keeps only these; the app checks again, since it is the one
  /// that opens it.
  public static func validLink(_ text: String?, source: CalendarSource = .google) -> URL? {
    guard let text, text.count <= 2048, let parts = URLComponents(string: text) else { return nil }
    guard parts.scheme == "https", parts.user == nil, parts.password == nil, parts.port == nil, parts.fragment == nil else { return nil }
    switch source {
    case .google:
      guard parts.host == "www.google.com", parts.path == "/calendar/event",
        let eid = parts.queryItems?.first(where: { $0.name == "eid" })?.value, !eid.isEmpty
      else { return nil }
    case .microsoft:
      guard let host = parts.host, ["outlook.live.com", "outlook.office.com", "outlook.office365.com"].contains(host) else { return nil }
    default:
      return nil
    }
    return parts.url
  }

  /// A span (it has an end after its start); otherwise a moment, drawn as a mark at its time.
  public var isSpan: Bool { end.map { $0 > start } ?? false }

  /// Drawn on a day's hours as long as it lasts. A run is a mark at the time it ran, whatever it took.
  public var drawnAsSpan: Bool { isSpan && source != .cron }

  /// One occurrence of a repeating KOS event: a change or removal asks which ones it is for.
  public var repeats: Bool { source == .local && recurrence != nil && occurrence != nil }

  /// What a change or removal of it may cover: this occurrence or the whole series, or nothing to ask.
  public var scopeChoices: [CalendarScope] { repeats ? [.this, .all] : [] }

  /// A past run whose check found nothing new.
  public var nothingNew: Bool { source == .cron && state == "skipped" && error == "nothing new" }

  /// A run that failed, said in its tone.
  public var failed: Bool { source == .cron && ["error", "partial", "interrupted"].contains(state ?? "") }
}

/// A schedule's runs on one day, counted by outcome (`tally`); `more` when there were more than KOS counted.
public struct CalendarRunTally: Decodable, Equatable, Sendable {
  public let total: Int
  public let states: [String: Int]
  /// How many of the skipped had nothing new.
  public let nothingNew: Int
  public let more: Bool

  public init(total: Int, states: [String: Int], nothingNew: Int = 0, more: Bool = false) {
    self.total = total
    self.states = states
    self.nothingNew = nothingNew
    self.more = more
  }

  private enum Keys: String, CodingKey { case total, states, nothingNew, more }

  public init(from decoder: Decoder) throws {
    let c = try decoder.container(keyedBy: Keys.self)
    self.init(
      total: try c.decode(Int.self, forKey: .total), states: try c.decodeIfPresent([String: Int].self, forKey: .states) ?? [:],
      nothingNew: try c.decodeIfPresent(Int.self, forKey: .nothingNew) ?? 0, more: try c.decodeIfPresent(Bool.self, forKey: .more) ?? false)
  }
}

/// One connected account's calendar as the feed says it stands (`accounts`), with the owner's label and colour.
public struct CalendarAccountStatus: Equatable, Identifiable, Sendable {
  /// The account's id, `acc_` and ten hex characters.
  public let id: String
  public let source: CalendarSource
  public let label: String
  public let color: String
  public let status: CalendarSourceStatus

  public init(id: String, source: CalendarSource, label: String, color: String, status: CalendarSourceStatus) {
    self.id = id
    self.source = source
    self.label = label
    self.color = color
    self.status = status
  }
}

/// How one source answered.
public struct CalendarSourceStatus: Decodable, Equatable, Sendable {
  public let ok: Bool
  /// Google: the cache, older than it should be or after a refresh that failed.
  public let stale: Bool
  /// Google: when the range was last fetched whole; none when some of it never was.
  public let fetchedAt: Date?
  /// Why it did not answer, in KOS's words.
  public let error: String?
  /// Google left out on purpose.
  public let withheld: Bool
  /// Cron: jobs whose upcoming runs were cut.
  public let truncated: [Int]
  /// Cron: more past runs than KOS sends fell in the range; the newest are shown.
  public let pastTruncated: Bool

  public init(
    ok: Bool, stale: Bool = false, fetchedAt: Date? = nil, error: String? = nil, withheld: Bool = false, truncated: [Int] = [], pastTruncated: Bool = false
  ) {
    self.ok = ok
    self.stale = stale
    self.fetchedAt = fetchedAt
    self.error = error
    self.withheld = withheld
    self.truncated = truncated
    self.pastTruncated = pastTruncated
  }

  private enum Keys: String, CodingKey { case ok, stale, fetchedAt, error, withheld, truncated, pastTruncated }

  public init(from decoder: Decoder) throws {
    let c = try decoder.container(keyedBy: Keys.self)
    self.init(
      ok: try c.decodeIfPresent(Bool.self, forKey: .ok) ?? false,
      stale: try c.decodeIfPresent(Bool.self, forKey: .stale) ?? false,
      fetchedAt: try c.decodeIfPresent(String.self, forKey: .fetchedAt).flatMap(CalendarInstant.parse),
      error: try c.decodeIfPresent(String.self, forKey: .error),
      withheld: try c.decodeIfPresent(Bool.self, forKey: .withheld) ?? false,
      truncated: try c.decodeIfPresent([Int].self, forKey: .truncated) ?? [],
      pastTruncated: try c.decodeIfPresent(Bool.self, forKey: .pastTruncated) ?? false)
  }
}

/// What `GET /api/calendar` answers: the range, the owner's zone, the items in order, and each source's status.
public struct CalendarFeed: Decodable, Equatable, Sendable {
  public let from: Date
  public let to: Date
  /// The owner's zone, an IANA name: all-day dates and days are read in it.
  public let timezone: String
  public let items: [CalendarItem]
  public let sources: [CalendarSource: CalendarSourceStatus]
  /// Each connected account's calendar, by provider then label; none from a KOS before connected accounts.
  public let accounts: [CalendarAccountStatus]

  public init(
    from: Date, to: Date, timezone: String, items: [CalendarItem], sources: [CalendarSource: CalendarSourceStatus] = [:], accounts: [CalendarAccountStatus] = []
  ) {
    self.from = from
    self.to = to
    self.timezone = timezone
    self.items = items
    self.sources = sources
    self.accounts = accounts
  }

  private enum Keys: String, CodingKey { case from, to, timezone, items, sources, accounts }

  /// An account's own fields beside its status.
  private struct AccountFields: Decodable {
    let provider: CalendarSource
    let label: String
    let color: String?
  }

  public init(from decoder: Decoder) throws {
    let c = try decoder.container(keyedBy: Keys.self)
    func instant(_ key: Keys) throws -> Date {
      guard let date = CalendarInstant.parse(try c.decode(String.self, forKey: key)) else {
        throw DecodingError.dataCorruptedError(forKey: key, in: c, debugDescription: "not an RFC 3339 instant")
      }
      return date
    }
    // An item or a status that does not read is left out, so the rest still show.
    let statuses = try c.decodeIfPresent([String: Lenient<CalendarSourceStatus>].self, forKey: .sources) ?? [:]
    let fields = try c.decodeIfPresent([String: Lenient<AccountFields>].self, forKey: .accounts) ?? [:]
    let states = try c.decodeIfPresent([String: Lenient<CalendarSourceStatus>].self, forKey: .accounts) ?? [:]
    let accounts = fields.compactMap { id, each -> CalendarAccountStatus? in
      guard let f = each.value, f.provider.isAccount, let status = states[id]?.value else { return nil }
      return CalendarAccountStatus(id: id, source: f.provider, label: f.label, color: f.color ?? "", status: status)
    }
    self.init(
      from: try instant(.from),
      to: try instant(.to),
      timezone: try c.decode(String.self, forKey: .timezone),
      items: (try c.decodeIfPresent([Lenient<CalendarItem>].self, forKey: .items) ?? []).compactMap(\.value),
      sources: Dictionary(uniqueKeysWithValues: statuses.compactMap { key, status in
        CalendarSource(rawValue: key).flatMap { source in status.value.map { (source, $0) } }
      }),
      accounts: accounts.sorted { ($0.source.rawValue, $0.label, $0.id) < ($1.source.rawValue, $1.label, $1.id) })
  }

  /// The owner's zone; this device's own when KOS named one it does not know.
  public var zone: TimeZone { TimeZone(identifier: timezone) ?? .current }
}

/// What `GET /api/calendar/events/<id>` answers.
public struct CalendarEventAnswer: Decodable, Equatable, Sendable {
  public let event: CalendarEvent
}

/// A KOS event whole (`GET /api/calendar/events/<id>`, `LocalEvent`): read before a change to a whole series, whose
/// first start is the event's own, not the occurrence opened.
public struct CalendarEvent: Decodable, Equatable, Sendable {
  public let id: String
  public let kind: CalendarKind
  public let title: String
  public let notes: String?
  public let location: String?
  public let allDay: Bool
  /// A wall time `YYYY-MM-DDTHH:MM` in `tz`, or the first day.
  public let start: String
  public let end: String?
  public let tz: String
  public let recurrence: String?
  public let exdates: [String]
  public let reminders: [Int]
  public let trust: CalendarTrust
  public let madeBy: String
  public let seriesOf: String?

  private enum Keys: String, CodingKey { case id, kind, title, notes, location, allDay, start, end, tz, recurrence, exdates, reminders, trust, madeBy, seriesOf }

  public init(from decoder: Decoder) throws {
    let c = try decoder.container(keyedBy: Keys.self)
    id = try c.decode(String.self, forKey: .id)
    kind = try c.decode(CalendarKind.self, forKey: .kind)
    title = try c.decode(String.self, forKey: .title)
    notes = try c.decodeIfPresent(String.self, forKey: .notes)
    location = try c.decodeIfPresent(String.self, forKey: .location)
    allDay = try c.decodeIfPresent(Bool.self, forKey: .allDay) ?? false
    start = try c.decode(String.self, forKey: .start)
    end = try c.decodeIfPresent(String.self, forKey: .end)
    tz = try c.decode(String.self, forKey: .tz)
    recurrence = try c.decodeIfPresent(String.self, forKey: .recurrence)
    exdates = try c.decodeIfPresent([String].self, forKey: .exdates) ?? []
    reminders = try c.decodeIfPresent([Int].self, forKey: .reminders) ?? []
    trust = try c.decodeIfPresent(CalendarTrust.self, forKey: .trust) ?? .external
    madeBy = try c.decodeIfPresent(String.self, forKey: .madeBy) ?? ""
    seriesOf = try c.decodeIfPresent(String.self, forKey: .seriesOf)
  }
}
