import Foundation
import Testing

@testable import DeviceCore

/// The calendar's contract (docs/calendar.md) as the apps read it, and the
/// rules they draw and change it by.
@Suite("Calendar")
struct CalendarTests {
  private func at(_ iso: String) -> Date { CalendarInstant.parse(iso)! }
  private let toronto = CalendarClock(zone: TimeZone(identifier: "America/Toronto")!, firstWeekday: 2, locale: Locale(identifier: "en_US"))

  private func decode<Value: Decodable>(_ type: Value.Type, _ json: String) throws -> Value {
    try JSONDecoder().decode(type, from: Data(json.utf8))
  }

  /// The feed's example in docs/calendar.md, as written there.
  static let documented = #"""
    {
      "from": "2026-12-03T05:00:00Z",
      "to": "2026-12-10T05:00:00Z",
      "timezone": "America/Toronto",
      "items": [
        { "id": "local:evt_0123456789ab@2026-12-07", "source": "local", "kind": "event", "title": "Standup",
          "start": "2026-12-07T14:00:00Z", "end": "2026-12-07T14:15:00Z", "allDay": false, "trust": "owner",
          "editable": true, "eventId": "evt_0123456789ab", "occurrence": "2026-12-07", "reminders": [10],
          "recurrence": "FREQ=WEEKLY;BYDAY=MO" },
        { "id": "google:acc_3f9a0c12de/primary/7kq1n0", "source": "google", "kind": "event", "title": "Lunch with Sam",
          "start": "2026-12-08T17:00:00Z", "end": "2026-12-08T18:00:00Z", "allDay": false, "trust": "external",
          "editable": false, "account": "acc_3f9a0c12de", "accountLabel": "Personal", "color": "blue",
          "calendarId": "primary", "link": "https://www.google.com/calendar/event?eid=..." },
        { "id": "microsoft:acc_77b2e04a91/default/AAMkAGI2...=", "source": "microsoft", "kind": "event", "title": "Lecture",
          "start": "2026-12-08T19:00:00Z", "end": "2026-12-08T20:30:00Z", "allDay": false, "trust": "external",
          "editable": false, "account": "acc_77b2e04a91", "accountLabel": "School", "color": "green",
          "calendarId": "default", "meeting": "https://teams.microsoft.com/l/meetup-join/..." },
        { "id": "cron:3@2026-12-09T13:00:00Z", "source": "cron", "kind": "run", "title": "Daily digest",
          "start": "2026-12-09T13:00:00Z", "end": null, "allDay": false, "trust": "owner", "editable": false,
          "jobId": 3, "state": "scheduled" }
      ],
      "sources": {
        "local": { "ok": true },
        "google": { "ok": true, "stale": false, "fetchedAt": "2026-12-03T14:58:12Z" },
        "microsoft": { "ok": true, "stale": true, "fetchedAt": null, "error": "Microsoft \"School\"'s server is not running" },
        "cron": { "ok": true },
        "task": { "ok": true }
      },
      "accounts": {
        "acc_3f9a0c12de": { "ok": true, "stale": false, "fetchedAt": "2026-12-03T14:58:12Z", "provider": "google", "label": "Personal", "color": "blue" },
        "acc_77b2e04a91": { "ok": true, "stale": true, "fetchedAt": null, "error": "Microsoft \"School\"'s server is not running", "provider": "microsoft", "label": "School", "color": "green" }
      }
    }
    """#

  // MARK: Reading the contract

  @Test func readsTheDocumentedFeed() throws {
    let feed = try decode(CalendarFeed.self, Self.documented)
    #expect(feed.zone.identifier == "America/Toronto")
    #expect(feed.from == at("2026-12-03T05:00:00Z"))
    #expect(feed.items.map(\.source) == [.local, .google, .microsoft, .cron])
    let standup = feed.items[0]
    #expect(standup.editable && standup.trust == .owner && standup.repeats)
    #expect(standup.eventId == "evt_0123456789ab" && standup.occurrence == "2026-12-07" && standup.reminders == [10])
    #expect(standup.end == at("2026-12-07T14:15:00Z") && standup.isSpan)
    let lunch = feed.items[1]
    #expect(lunch.trust == .external && !lunch.editable)
    #expect(lunch.account == "acc_3f9a0c12de" && lunch.accountLabel == "Personal" && lunch.color == "blue")
    #expect(lunch.link?.absoluteString == "https://www.google.com/calendar/event?eid=...")
    let lecture = feed.items[2]
    #expect(lecture.source.isAccount && lecture.account == "acc_77b2e04a91" && lecture.accountLabel == "School" && lecture.color == "green")
    #expect(lecture.calendarId == "default" && lecture.link == nil && lecture.meeting?.hasPrefix("https://teams.microsoft.com/") == true)
    let digest = feed.items[3]
    #expect(digest.end == nil && !digest.isSpan && digest.jobId == 3 && digest.state == "scheduled")
    #expect(feed.sources[.google] == CalendarSourceStatus(ok: true, stale: false, fetchedAt: at("2026-12-03T14:58:12Z")))
    #expect(feed.sources[.microsoft]?.stale == true)
    #expect(feed.sources.count == 5)
    #expect(feed.accounts.map(\.id) == ["acc_3f9a0c12de", "acc_77b2e04a91"])
    #expect(feed.accounts.map(\.label) == ["Personal", "School"] && feed.accounts.map(\.source) == [.google, .microsoft])
    #expect(feed.accounts[1].color == "green" && feed.accounts[1].status.stale && feed.accounts[1].status.fetchedAt == nil)
    #expect(feed.accounts[1].status.error == "Microsoft \"School\"'s server is not running")
  }

  @Test func readsAFeedFromBeforeAccounts() throws {
    let feed = try decode(
      CalendarFeed.self,
      #"""
      {"from":"2026-12-03T05:00:00Z","to":"2026-12-04T05:00:00Z","timezone":"America/Toronto",
       "items":[{"id":"google:primary/x","source":"google","kind":"event","title":"Lunch","start":"2026-12-03T17:00:00Z","end":"2026-12-03T18:00:00Z","allDay":false,"trust":"external","editable":false,"calendarId":"primary"}],
       "sources":{"google":{"ok":true,"stale":false,"fetchedAt":"2026-12-03T14:58:12Z"}}}
      """#)
    #expect(feed.accounts.isEmpty && feed.items[0].account == nil && feed.items[0].accountLabel == nil)
    guard case .accounts(let accounts) = CalendarStanding(feed) else {
      Issue.record("a feed from before accounts reads as one Google account")
      return
    }
    #expect(accounts.map(\.label) == ["Google Calendar"])
  }

  @Test func leavesOutAnAccountItCannotRead() throws {
    let feed = try decode(
      CalendarFeed.self,
      #"""
      {"from":"2026-12-03T05:00:00Z","to":"2026-12-04T05:00:00Z","timezone":"America/Toronto","items":[],"sources":{},
       "accounts":{"acc_0000000001":{"ok":true,"provider":"yahoo","label":"Yahoo","color":"red"},
                   "acc_0000000002":{"ok":true,"label":"No provider"},
                   "acc_0000000003":{"ok":false,"error":"why","provider":"microsoft","label":"Work","color":"teal"}}}
      """#)
    #expect(feed.accounts.map(\.id) == ["acc_0000000003"])
  }

  @Test func leavesOutAnItemOrSourceItCannotReadAndKeepsTheRest() throws {
    let feed = try decode(
      CalendarFeed.self,
      #"""
      {"from":"2026-12-03T05:00:00Z","to":"2026-12-04T05:00:00Z","timezone":"America/Toronto",
       "items":[{"id":"x:1","source":"outlook","kind":"event","title":"Unknown source","start":"2026-12-03T14:00:00Z","end":null,"allDay":false,"trust":"owner","editable":false},
                {"id":"task:home/4","source":"task","kind":"task","title":"Pay rent","start":"not a time","end":null,"allDay":false,"trust":"owner","editable":false},
                {"id":"task:home/5","source":"task","kind":"task","title":"Water plants","start":"2026-12-03T22:00:00Z","end":null,"allDay":false,"trust":"owner","editable":false,"list":"home","taskId":5,"done":false}],
       "sources":{"task":{"ok":true},"weather":{"ok":true},"google":{"ok":false,"error":"Google is not connected"}}}
      """#)
    #expect(feed.items.map(\.id) == ["task:home/5"])
    #expect(feed.items[0].list == "home" && feed.items[0].taskId == 5 && feed.items[0].done == false)
    #expect(Set(feed.sources.keys) == [.task, .google])
  }

  @Test func readsAnAllDayItemAndAKOSEventWhole() throws {
    let item = try decode(
      CalendarItem.self,
      #"{"id":"local:evt_00000000000a","source":"local","kind":"deadline","title":"Taxes","start":"2026-12-10T05:00:00Z","end":"2026-12-11T05:00:00Z","allDay":true,"date":"2026-12-10","endDate":"2026-12-11","trust":"owner","editable":true,"eventId":"evt_00000000000a","reminders":[]}"#)
    #expect(item.allDay && item.date == "2026-12-10" && item.endDate == "2026-12-11" && !item.repeats)
    let event = try decode(
      CalendarEvent.self,
      #"""
      {"id":"evt_0123456789ab","kind":"event","title":"Standup","notes":null,"location":"Room 4","allDay":false,
       "start":"2026-12-07T09:00","end":"2026-12-07T09:15","tz":"America/Toronto","recurrence":"FREQ=WEEKLY;BYDAY=MO",
       "exdates":["2026-12-14"],"reminders":[10],"trust":"owner","madeBy":"owner","seriesOf":null,
       "createdAt":"2026-12-01T12:00:00Z","updatedAt":"2026-12-01T12:00:00Z"}
      """#)
    #expect(event.start == "2026-12-07T09:00" && event.tz == "America/Toronto" && event.exdates == ["2026-12-14"])
  }

  @Test func keepsOnlyGooglesOwnAddressForAnEvent() {
    #expect(CalendarItem.validLink("https://www.google.com/calendar/event?eid=abc123") != nil)
    for bad in [
      "http://www.google.com/calendar/event?eid=abc", "https://google.com/calendar/event?eid=abc", "https://www.google.com.evil.example/calendar/event?eid=abc",
      "https://www.google.com/calendar/event", "https://www.google.com/calendar/event?eid=", "https://www.google.com/url?q=https://evil.example",
      "https://user@www.google.com/calendar/event?eid=abc", "https://www.google.com:8443/calendar/event?eid=abc", "javascript:alert(1)",
      "https://www.google.com/calendar/event?eid=abc#x",
    ] {
      #expect(CalendarItem.validLink(bad) == nil, "\(bad)")
    }
  }

  @Test func keepsOnlyOutlooksOwnAddressForAMicrosoftEvent() {
    for ok in ["https://outlook.live.com/calendar/item/AAMk", "https://outlook.office.com/calendar/item/AAMk", "https://outlook.office365.com/owa/?itemid=AAMk"] {
      #expect(CalendarItem.validLink(ok, source: .microsoft)?.absoluteString == ok)
    }
    for bad in [
      "http://outlook.live.com/calendar", "https://outlook.live.com.evil.example/calendar", "https://evil.example/?u=https://outlook.live.com",
      "https://user@outlook.office.com/calendar", "https://outlook.office.com:8443/calendar", "https://teams.microsoft.com/l/meetup-join/x",
      "https://outlook.office.com/calendar#x", "javascript:alert(1)",
    ] {
      #expect(CalendarItem.validLink(bad, source: .microsoft) == nil, "\(bad)")
    }
    // Each provider's own address only: Google's for a Google event, Outlook's for a Microsoft one, none for KOS's.
    #expect(CalendarItem.validLink("https://outlook.live.com/calendar/item/AAMk", source: .google) == nil)
    #expect(CalendarItem.validLink("https://www.google.com/calendar/event?eid=abc", source: .microsoft) == nil)
    #expect(CalendarItem.validLink("https://www.google.com/calendar/event?eid=abc", source: .local) == nil)
  }

  @Test func namesAMicrosoftAccountsEventByItsAccountAndOutlook() throws {
    let item = try decode(
      CalendarItem.self,
      #"{"id":"microsoft:acc_77b2e04a91/default/AAMk","source":"microsoft","kind":"event","title":"Lecture","start":"2026-12-08T19:00:00Z","end":"2026-12-08T20:30:00Z","allDay":false,"trust":"external","editable":false,"account":"acc_77b2e04a91","accountLabel":"School","color":"green","calendarId":"default","link":"https://outlook.office.com/calendar/item/AAMk"}"#)
    #expect(item.link?.absoluteString == "https://outlook.office.com/calendar/item/AAMk")
    #expect(CalendarWords.source(item) == "School, Outlook calendar")
    let card = CalendarWords.card(item, toronto)
    #expect(card.contains("From Outlook calendar, may be someone else's invite."))
    #expect(card.hasSuffix("Read only here: change it in Outlook."))
    // A label is the owner's, but drawn on one line all the same.
    let odd = CalendarItem(id: "microsoft:x", source: .microsoft, kind: .event, title: "T", start: item.start, accountLabel: "School\nWork", link: "https://outlook.live.com.evil.example/x")
    #expect(CalendarWords.source(odd) == "School Work, Outlook calendar" && odd.link == nil)
  }

  @Test func saysWhereEachAccountStands() throws {
    let now = at("2026-12-03T15:00:00Z")
    #expect(CalendarStanding(nil) == nil)
    let documented = try decode(CalendarFeed.self, Self.documented)
    guard case .accounts(let accounts) = CalendarStanding(documented) else {
      Issue.record("the documented feed lists its accounts")
      return
    }
    #expect(accounts.map(\.label) == ["Personal", "School"])
    #expect(accounts[0].words(now: now) == "Personal read 1 min ago" && !accounts[0].warns)
    // The reason KOS gives is said, not only that it is old: a locked vault stops an account's server.
    #expect(accounts[1].words(now: now) == "School may be out of date: Microsoft \"School\"'s server is not running; not all of it has been read yet")
    #expect(accounts[1].warns && accounts[1].color == "green" && accounts[1].source == .microsoft)
    let failed = AccountStanding(CalendarAccountStatus(id: "acc_0000000001", source: .google, label: "Work", color: "teal", status: CalendarSourceStatus(ok: false, error: "Google \"Work\" needs reconnecting")))
    #expect(failed.words(now: now) == "Work couldn't be read: Google \"Work\" needs reconnecting" && failed.warns)
    let none = CalendarFeed(from: now, to: now, timezone: "UTC", items: [], sources: [.google: CalendarSourceStatus(ok: false, error: "Google is not connected"), .microsoft: CalendarSourceStatus(ok: false, error: "Microsoft is not connected")])
    #expect(CalendarStanding(none) == CalendarStanding.none && CalendarStanding.none.refreshable == false)
    let withheld = CalendarFeed(from: now, to: now, timezone: "UTC", items: [], sources: [.google: CalendarSourceStatus(ok: true, withheld: true)])
    #expect(CalendarStanding(withheld) == .withheld && CalendarStanding.withheld.words == "Your accounts' calendars aren't shown here.")
  }
  // MARK: Days on the owner's clock

  @Test func putsEachItemOnTheOwnersDayNotUTCs() {
    let late = CalendarItem(id: "a", source: .local, kind: .reminder, title: "Late", start: at("2026-12-08T04:30:00Z"))
    // 23:30 on the 7th in Toronto, though the 8th in UTC.
    #expect(toronto.key(late.start) == "2026-12-07")
    #expect(toronto.isOn(late, day: at("2026-12-07T12:00:00Z")))
    #expect(!toronto.isOn(late, day: at("2026-12-08T12:00:00Z")))
    let utc = CalendarClock(zone: TimeZone(identifier: "UTC")!)
    #expect(utc.isOn(late, day: at("2026-12-08T12:00:00Z")))
  }

  @Test func readsAllDayItemsByTheirDatesWithTheEndLeftOut() {
    let trip = CalendarItem(
      id: "t", source: .google, kind: .event, title: "Trip", start: at("2026-12-10T05:00:00Z"), end: at("2026-12-13T05:00:00Z"), allDay: true,
      date: "2026-12-10", endDate: "2026-12-13")
    let days = toronto.days([trip], from: toronto.date("2026-12-09")!, count: 5).map { $0.items.count }
    #expect(days == [0, 1, 1, 1, 0])
  }

  @Test func putsASpanOnEveryDayItTouchesButNotTheDayAfterItEndsAtMidnight() {
    let night = CalendarItem(id: "n", source: .local, kind: .event, title: "Night shift", start: at("2026-12-07T03:00:00Z"), end: at("2026-12-07T13:00:00Z"))
    // 22:00 on the 6th to 08:00 on the 7th.
    #expect(toronto.isOn(night, day: toronto.date("2026-12-06")!) && toronto.isOn(night, day: toronto.date("2026-12-07")!))
    let toMidnight = CalendarItem(id: "m", source: .local, kind: .event, title: "Party", start: at("2026-12-07T01:00:00Z"), end: at("2026-12-07T05:00:00Z"))
    #expect(toronto.isOn(toMidnight, day: toronto.date("2026-12-06")!) && !toronto.isOn(toMidnight, day: toronto.date("2026-12-07")!))
    let atMidnight = CalendarItem(id: "d", source: .task, kind: .task, title: "Due", start: at("2026-12-07T05:00:00Z"))
    #expect(!toronto.isOn(atMidnight, day: toronto.date("2026-12-06")!) && toronto.isOn(atMidnight, day: toronto.date("2026-12-07")!))
  }

  @Test func keepsTheClockFaceOnTheDaysTheClocksChange() {
    // Toronto springs forward on 8 March 2026: 9:00 is still 540 minutes in, the day 23 hours long.
    let nine = at("2026-03-08T13:00:00Z")
    #expect(toronto.minutes(nine) == 540)
    #expect(toronto.day(1, after: toronto.date("2026-03-08")!) == toronto.date("2026-03-09"))
    #expect(toronto.wall(nine) == "2026-03-08T09:00")
  }

  @Test func cutsWeeksAndMonthsFromTheWeeksFirstDay() {
    let thursday = toronto.date("2026-12-03")!
    #expect(toronto.key(toronto.startOfWeek(thursday)) == "2026-11-30")
    let sundays = CalendarClock(zone: toronto.zone, firstWeekday: 1)
    #expect(sundays.key(sundays.startOfWeek(thursday)) == "2026-11-29")
    let grid = toronto.monthGrid(thursday)
    #expect(grid.count == 42 && toronto.key(grid[0]) == "2026-11-30" && toronto.key(grid[41]) == "2027-01-10")
    #expect(toronto.date("2026-02-30") == nil && toronto.date("26-1-1") == nil)
  }

  // MARK: Overlaps

  private func span(_ id: String, _ from: String, _ to: String?) -> CalendarItem {
    CalendarItem(id: id, source: .local, kind: to == nil ? .reminder : .event, title: id, start: at(from), end: to.map(at))
  }

  @Test func laysOverlappingItemsSideBySide() {
    let day = toronto.date("2026-12-07")!
    let placed = CalendarLayout.place(
      [span("a", "2026-12-07T14:00:00Z", "2026-12-07T15:00:00Z"), span("b", "2026-12-07T14:30:00Z", "2026-12-07T15:30:00Z"),
       span("c", "2026-12-07T15:00:00Z", "2026-12-07T16:00:00Z"), span("d", "2026-12-07T18:00:00Z", "2026-12-07T19:00:00Z")],
      day: day, clock: toronto)
    let by = Dictionary(uniqueKeysWithValues: placed.map { ($0.id, $0) })
    // a and b overlap, b and c overlap, a ends as c starts: one run of three in two lanes, c back in a's.
    #expect(by["a"]?.column == 0 && by["b"]?.column == 1 && by["c"]?.column == 0)
    #expect(by["a"]?.columns == 2 && by["c"]?.columns == 2)
    #expect(by["d"] == CalendarPlacement(id: "d", from: 780, to: 840, column: 0, columns: 1))
    #expect(by["a"]?.from == 540 && by["a"]?.to == 600)
  }

  @Test func givesAMomentRoomAndClipsSpansToTheDay() {
    let day = toronto.date("2026-12-07")!
    let placed = CalendarLayout.place(
      [span("ping", "2026-12-07T14:00:00Z", nil), span("night", "2026-12-07T03:00:00Z", "2026-12-07T07:00:00Z"),
       span("late", "2026-12-08T03:00:00Z", "2026-12-08T07:00:00Z"),
       CalendarItem(id: "all", source: .local, kind: .event, title: "all", start: day, end: toronto.day(1, after: day), allDay: true, date: "2026-12-07", endDate: "2026-12-08")],
      day: day, clock: toronto)
    let by = Dictionary(uniqueKeysWithValues: placed.map { ($0.id, $0) })
    #expect(by["ping"]?.from == 540 && by["ping"]?.to == 540 + CalendarLayout.shortest)
    #expect(by["night"]?.from == 0 && by["night"]?.to == 120)
    #expect(by["late"]?.from == 1320 && by["late"]?.to == 1440)
    #expect(by["all"] == nil)
  }

  // MARK: Runs

  private func run(_ id: String, job: Int, _ start: String, _ end: String? = nil, state: String, error: String? = nil) -> CalendarItem {
    CalendarItem(id: id, source: .cron, kind: .run, title: "Job \(job)", start: at(start), end: end.map(at), jobId: job, state: state, error: error)
  }

  @Test func readsABusyDayAsCountedAndLeavesQuietRunsOut() throws {
    let feed = try decode(
      CalendarFeed.self,
      #"""
      {"from":"2026-12-03T05:00:00Z","to":"2026-12-04T05:00:00Z","timezone":"America/Toronto","sources":{"cron":{"ok":true,"truncated":[5]}},"items":[
        {"id":"cron:day/5@2026-12-03","source":"cron","kind":"run","title":"Hourly scan","start":"2026-12-03T05:00:00Z","end":"2026-12-04T05:00:00Z","allDay":true,"date":"2026-12-03","endDate":"2026-12-04","trust":"owner","editable":false,"jobId":5,"state":"error","tally":{"total":24,"states":{"ok":9,"error":1,"scheduled":14}},"nextRun":"2026-12-03T15:07:00Z"},
        {"id":"cron:run/104","source":"cron","kind":"run","title":"Hourly scan","start":"2026-12-03T09:07:00Z","end":null,"allDay":false,"trust":"owner","editable":false,"jobId":5,"state":"error","error":"boom"}
      ]}
      """#)
    let busy = feed.items[0]
    #expect(busy.tally == CalendarRunTally(total: 24, states: ["ok": 9, "error": 1, "scheduled": 14]))
    #expect(busy.nextRun == at("2026-12-03T15:07:00Z") && busy.failed)
    #expect(CalendarRuns.words(busy.tally!) == "24 runs: 1 failed, 9 done, 14 to come")
    #expect(CalendarWords.source(busy) == "Schedule, 24 runs: 1 failed, 9 done, 14 to come")
    let cut = CalendarRunTally(total: 520, states: ["scheduled": 520], more: true)
    #expect(CalendarRuns.words(cut) == "520+ runs, all to come" && CalendarRuns.count(cut) == "520+")
    // Runs a check found nothing new for are counted apart from the skipped, and so said on their own.
    let checked = try decode(CalendarRunTally.self, from: #"{"total":24,"states":{"ok":2,"skipped":22},"nothingNew":21}"#)
    #expect(CalendarRuns.words(checked) == "24 runs: 2 done, 21 with nothing new, 1 skipped")
    #expect(CalendarWords.outcome(run("n", job: 2, "2026-12-03T14:00:00Z", state: "skipped", error: "nothing new")) == "Nothing new")
    #expect(CalendarWords.outcome(run("s", job: 2, "2026-12-03T14:00:00Z", state: "skipped")) == "Skipped")
    // A quiet run is left out; a failed one, one to come and a busy day stay.
    let quiet = run("ok", job: 2, "2026-12-03T14:00:00Z", "2026-12-03T14:00:40Z", state: "ok")
    let next = run("next", job: 2, "2026-12-04T14:00:00Z", state: "scheduled")
    #expect(CalendarRuns.shown(feed.items + [quiet, next]).map(\.id) == ["cron:day/5@2026-12-03", "cron:run/104", "next"])
  }

  // MARK: Repeating, as the dashboard reads it

  /// The vectors the dashboard's tests read too (ui/src/calendar/repeat.vectors.json).
  private struct Vectors: Decodable {
    struct Rule: Decodable {
      let rule: String
      let start: String
      let summary: String
      let editor: Editor?
      let opens: String
    }
    struct Move: Decodable { let rule: String; let from: String; let to: String; let rule_after: String }
    struct Shift: Decodable { let rule: String; let days: Int; let after: String? }
    struct Editor: Decodable {
      struct Monthly: Decodable { let by: String; let day: Int?; let nth: Int?; let weekday: String? }
      struct Yearly: Decodable { let month: Int; let day: Int }
      struct Ends: Decodable { let kind: String; let date: String?; let count: Int? }
      let freq: String
      let interval: Int
      let days: [String]
      let monthly: Monthly?
      let yearly: Yearly?
      let ends: Ends

      var rule: CalendarRepeatRule {
        let ends: CalendarRepeatRule.Ends = self.ends.kind == "until" ? .until(self.ends.date!) : self.ends.kind == "count" ? .count(self.ends.count!) : .never
        let monthly: CalendarRepeatRule.Monthly? = monthly.map { $0.by == "day" ? .day($0.day!) : .nth($0.nth!, $0.weekday!) }
        return CalendarRepeatRule(freq: .init(rawValue: freq)!, interval: interval, days: days, monthly: monthly, yearly: yearly.map { ($0.month, $0.day) }, ends: ends)
      }
    }
    struct Presets: Decodable { let start: String; let labels: [String] }
    let rules: [Rule]
    let presets: [Presets]
    let moves: [Move]
    let shifts: [Shift]
  }

  private func vectors() throws -> Vectors {
    let url = URL(fileURLWithPath: #filePath).deletingLastPathComponent().appendingPathComponent("../../../ui/src/calendar/repeat.vectors.json").standardized
    return try JSONDecoder().decode(Vectors.self, from: Data(contentsOf: url))
  }

  @Test func saysReadsAndWritesEveryRuleAsTheDashboardDoes() throws {
    let v = try vectors()
    #expect(v.rules.count >= 15)
    for r in v.rules {
      #expect(CalendarRepeatRule.summary(r.rule, start: r.start) == r.summary, "\(r.rule)")
      #expect(CalendarRepeatRule(rule: r.rule) == r.editor?.rule, "\(r.rule)")
      if let editor = r.editor { #expect(editor.rule.text == r.rule) }
      let draft = CalendarRepeatDraft(rule: r.rule, start: r.start)
      #expect(draft.key == r.opens, "\(r.rule)")
      // Opened and saved untouched, the rule is the same text.
      #expect(draft.rule(start: r.start) == r.rule, "\(r.rule)")
    }
    // Moved to another first day, a chosen rule keeps repeating, on the new day's own terms, and shows a choice offered.
    for m in v.moves {
      let draft = CalendarRepeatDraft(rule: m.rule, start: m.from)
      #expect(draft.rule(start: m.to) == m.rule_after, "\(m.rule) to \(m.to)")
      let shown = CalendarRepeatRule.offeredKey(draft.key, start: m.to)
      #expect(shown == "custom" || CalendarRepeatRule.presets(for: m.to).contains { $0.key == shown })
    }
    for s in v.shifts { #expect(CalendarRepeatRule.shift(s.rule, days: s.days) == s.after, "\(s.rule) by \(s.days)") }
    for p in v.presets {
      #expect(CalendarRepeatRule.presets(for: p.start).map(\.label) == p.labels)
      for preset in CalendarRepeatRule.presets(for: p.start) { if let rule = preset.rule { #expect(CalendarRepeatRule(rule: rule) != nil) } }
    }
    var draft = CalendarRepeatDraft(rule: "FREQ=WEEKLY;BYDAY=MO,WE", start: "2026-12-07")
    draft.ends = .count(5)
    #expect(draft.rule(start: "2026-12-07") == "FREQ=WEEKLY;COUNT=5;BYDAY=MO,WE")
    draft.ends = .count(0)
    #expect(draft.problem(start: "2026-12-07") == "Repeat 1 to 1,000 times.")
    #expect(CalendarRepeatRule.withEnd("FREQ=MONTHLY;BYDAY=2TU,4TU", .count(3)) == "FREQ=MONTHLY;BYDAY=2TU,4TU")
  }

  @Test func sweepsQuarterHoursAndSaysAMoveFromAndTo() {
    #expect(CalendarDrag.sweep(pressed: 607, now: 682) == (600, 675))
    #expect(CalendarDrag.sweep(pressed: 600, now: 540) == (540, 615))
    #expect(CalendarDrag.sweep(pressed: 1430, now: 2000) == (1425, 1440))
    #expect(CalendarDrag.snapped(37) == 30)
    let task = CalendarItem(id: "task:errands/1", source: .task, kind: .task, title: "Stamps", start: at("2026-12-04T05:00:00Z"), end: at("2026-12-05T05:00:00Z"), allDay: true, date: "2026-12-04", endDate: "2026-12-05", list: "errands", taskId: 1, done: false)
    let run = CalendarItem(id: "cron:1@x", source: .cron, kind: .run, title: "Digest", start: at("2026-12-04T14:00:00Z"), state: "scheduled")
    #expect(CalendarDrag.canDrag(task) && !CalendarDrag.canDrag(run))
    let move = CalendarMove(item: task, minutes: 2 * 1440)
    #expect(move.due(clock: toronto) == "2026-12-06")
    #expect(move.moved(clock: toronto).date == "2026-12-06" && move.moved(clock: toronto).endDate == "2026-12-07")
    let words = move.words(clock: toronto)
    #expect(words.from.hasPrefix("Fri, Dec 4") && words.to.hasPrefix("Sun, Dec 6"))
    #expect(CalendarWords.card(run, toronto).hasSuffix("Moves with its schedule."))
  }

  @Test func saysWhoseWorkAnItemIsAndWhyItsWordsAreNotTheOwners() throws {
    let watch = try decode(
      CalendarItem.self,
      #"{"id":"cron:17@x","source":"cron","kind":"run","title":"blob.watch","start":"2026-12-04T14:00:00Z","trust":"owner","jobId":17,"blob":"watch","project":"school"}"#)
    #expect(watch.blob == "watch" && watch.project == "school" && watch.chat == nil)
    #expect(CalendarWords.namesItsBlob(watch) && CalendarWords.title(watch) == "watch's schedule")
    #expect(CalendarWords.work(watch) == ["Blob @watch", "Project school"])
    let card = CalendarWords.card(watch, toronto).split(separator: "\n").map(String.init)
    #expect(card.first == "watch's schedule" && card.contains("Blob @watch"))
    let made = CalendarItem(id: "local:evt_1", source: .local, kind: .event, title: "Dentist", start: at("2026-12-04T14:00:00Z"), trust: .external, chat: "chat_abc")
    #expect(!CalendarWords.namesItsBlob(made) && CalendarWords.title(made) == "Dentist")
    #expect(CalendarWords.work(made) == ["Last changed in a chat"])
    #expect(CalendarWords.trust(made)?.short == "Written after reading outside text")
    #expect(CalendarWords.card(made, toronto).contains("Written after reading outside text"))
    let invite = CalendarItem(id: "google:primary/1", source: .google, kind: .event, title: "Lunch", start: Date(), trust: .external)
    #expect(CalendarWords.trust(invite)?.short == "From Google Calendar, may be someone else's invite")
    let task = CalendarItem(id: "task:errands/1", source: .task, kind: .task, title: "Stamps", start: Date(), trust: .external)
    #expect(CalendarWords.trust(task)?.short == "Written by a guest")
    #expect(CalendarWords.trust(watch) == nil)
  }

  @Test func drawsARunAsAMarkAndSaysAShortSpanAsOneTime() {
    let day = toronto.date("2026-12-03")!
    let long = run("long", job: 2, "2026-12-03T13:00:00Z", "2026-12-03T13:40:00Z", state: "partial")
    #expect(CalendarLayout.place([long], day: day, clock: toronto).first?.to == 480 + CalendarLayout.shortest)
    let blink = run("blink", job: 2, "2026-12-03T05:00:00Z", "2026-12-03T05:00:40Z", state: "error")
    #expect(!CalendarWords.when(blink, toronto).contains(" to "))
    #expect(CalendarWords.when(long, toronto).contains(" to "))
  }

  // MARK: Changing KOS's own

  private func standup() throws -> CalendarItem {
    try decode(CalendarFeed.self, Self.documented).items[0]
  }

  @Test func asksWhichOccurrencesOnlyForARepeatingKOSEvent() throws {
    let item = try standup()
    #expect(item.scopeChoices == [.this, .all])
    let this = try #require(CalendarTarget(item, scope: .this))
    #expect(this.path == "/api/calendar/events/evt_0123456789ab")
    #expect(this.fields() == .object(["scope": .string("this"), "occurrence": .string("2026-12-07")]))
    let all = try #require(CalendarTarget(item, scope: .all))
    #expect(all.deletePath == "/api/calendar/events/evt_0123456789ab/delete")
    #expect(all.fields() == .object(["scope": .string("all")]))
    // Not asked, a repeating one is this occurrence, as KOS reads an occurrence's id.
    #expect(CalendarTarget(item, scope: nil)?.scope == .this)

    let single = CalendarItem(id: "local:evt_00000000000b", source: .local, kind: .event, title: "Once", start: at("2026-12-07T14:00:00Z"), editable: true, eventId: "evt_00000000000b")
    #expect(single.scopeChoices.isEmpty)
    #expect(CalendarTarget(single, scope: .all)?.fields() == .object([:]))
  }

  @Test func namesAnOccurrenceByItsDayAlone() {
    let timed = CalendarItem(
      id: "local:evt_0123456789ab@2026-12-07T09:00", source: .local, kind: .event, title: "x", start: Date(), editable: true,
      recurrence: "FREQ=DAILY", eventId: "evt_0123456789ab", occurrence: "2026-12-07T09:00")
    #expect(CalendarTarget(timed, scope: .this) == nil)
    #expect(CalendarTarget(timed, scope: .all)?.fields() == .object(["scope": .string("all")]))
  }

  @Test func changesNothingItDoesNotKeep() throws {
    let lunch = try decode(CalendarFeed.self, Self.documented).items[1]
    #expect(lunch.scopeChoices.isEmpty && CalendarTarget(lunch, scope: .all) == nil)
    let forged = CalendarItem(id: "local:x", source: .local, kind: .event, title: "x", start: Date(), editable: true, eventId: "evt_../../../x")
    #expect(CalendarTarget(forged, scope: nil) == nil)
  }

  @Test func makesAnEventWithItsTimesAsInstants() {
    let start = at("2026-12-07T14:00:00Z")
    var draft = CalendarDraft.new(on: start, now: at("2026-12-01T12:00:00Z"), clock: toronto)
    draft.title = "  Dentist\n"
    draft.moveStart(to: start)
    draft.reminders = [30]
    draft.rule = "FREQ=MONTHLY"
    #expect(draft.problem == nil)
    #expect(
      draft.makeBody(clock: toronto)
        == .object([
          "title": .string("Dentist"), "kind": .string("event"), "start": .string("2026-12-07T14:00:00Z"), "end": .string("2026-12-07T15:00:00Z"),
          "recurrence": .string("FREQ=MONTHLY"), "reminders": .array([.number(30)]),
        ]))
  }

  @Test func makesAllDayOnesByTheirDaysWithADeadlineOneDayLong() {
    let first = toronto.date("2026-12-10")!
    var trip = CalendarDraft.new(on: first, allDay: true, clock: toronto)
    trip.title = "Trip"
    trip.lastDay = toronto.date("2026-12-12")!
    #expect(trip.makeBody(clock: toronto) == .object(["title": .string("Trip"), "kind": .string("event"), "date": .string("2026-12-10"), "endDate": .string("2026-12-13")]))
    trip.kind = .deadline
    #expect(trip.makeBody(clock: toronto) == .object(["title": .string("Trip"), "kind": .string("deadline"), "date": .string("2026-12-10")]))
    trip.kind = .reminder
    #expect(trip.problem != nil)
  }

  @Test func sendsOnlyWhatChangedAndClearsWithNull() throws {
    let item = try standup()
    let before = CalendarDraft(item, clock: toronto)
    #expect(before.changeBody(from: before, clock: toronto).isEmpty)
    #expect(before.rule == "FREQ=WEEKLY;BYDAY=MO" && before.reminders == [10])

    var after = before
    after.title = "Standup (short)"
    after.location = "Room 2"
    after.rule = nil
    #expect(after.changeBody(from: before, clock: toronto) == ["title": .string("Standup (short)"), "location": .string("Room 2"), "recurrence": .null])

    var later = before
    later.moveStart(to: at("2026-12-07T15:00:00Z"))
    #expect(later.changeBody(from: before, clock: toronto) == ["start": .string("2026-12-07T15:00:00Z"), "end": .string("2026-12-07T15:15:00Z")])

    var moment = before
    moment.kind = .deadline
    #expect(moment.changeBody(from: before, clock: toronto) == ["kind": .string("deadline"), "start": .string("2026-12-07T14:00:00Z"), "end": .null])
  }

  /// The standup began on Monday 7 September; the occurrence opened is 7 December's.
  private func septemberSeries() throws -> CalendarEvent {
    try decode(
      CalendarEvent.self,
      #"{"id":"evt_0123456789ab","kind":"event","title":"Standup","allDay":false,"start":"2026-09-07T09:00","end":"2026-09-07T09:15","tz":"America/Toronto","recurrence":"FREQ=WEEKLY;BYDAY=MO","exdates":[],"reminders":[10],"trust":"owner","madeBy":"owner"}"#)
  }

  @Test func movesAWholeSeriesFromItsOwnFirstDayNotTheOccurrences() throws {
    let before = CalendarDraft(try standup(), clock: toronto)
    let series = try septemberSeries()
    var later = before
    later.moveStart(to: at("2026-12-07T15:00:00Z"))
    #expect(later.seriesTimes(from: before, event: series, clock: toronto, zone: "America/Toronto") == ["start": .string("2026-09-07T10:00"), "end": .string("2026-09-07T10:15")])
    // A day later, as the occurrence moved: the series' first day by as many days.
    var tuesday = before
    tuesday.moveStart(to: at("2026-12-08T14:00:00Z"))
    #expect(tuesday.seriesTimes(from: before, event: series, clock: toronto, zone: "America/Toronto") == ["start": .string("2026-09-08T09:00"), "end": .string("2026-09-08T09:15")])
    // Kept on another zone, it is put on the owner's, where the time was picked.
    let paris = try decode(CalendarEvent.self, #"{"id":"evt_0123456789ab","kind":"event","title":"x","start":"2026-09-07T15:00","tz":"Europe/Paris"}"#)
    #expect(later.seriesTimes(from: before, event: paris, clock: toronto, zone: "America/Toronto")["tz"] == .string("America/Toronto"))
    // All day: the first day moved, the span kept.
    var allDay = before
    allDay.allDay = true
    allDay.start = toronto.date("2026-12-09")!
    allDay.lastDay = toronto.date("2026-12-10")!
    #expect(allDay.seriesTimes(from: before, event: series, clock: toronto, zone: "America/Toronto") == ["date": .string("2026-09-09"), "endDate": .string("2026-09-11")])
    #expect(CivilDay.wall("2026-12-31", minutes: 1500) == "2027-01-01T01:00")
  }

  @Test func keepsASeriesLengthOnTheClockFaceAcrossTheFallBack() throws {
    // 23:00 to 03:00 across the night Toronto falls back (1 November 2026): five hours elapsed, four on the clock.
    let night = CalendarItem(
      id: "local:evt_00000000000a@2026-10-31", source: .local, kind: .event, title: "Night shift", start: at("2026-11-01T03:00:00Z"),
      end: at("2026-11-01T08:00:00Z"), editable: true, recurrence: "FREQ=WEEKLY", eventId: "evt_00000000000a", occurrence: "2026-10-31")
    let draft = CalendarDraft(night, clock: toronto)
    let series = try decode(CalendarEvent.self, #"{"id":"evt_00000000000a","kind":"event","title":"Night shift","start":"2026-10-03T23:00","end":"2026-10-04T03:00","tz":"America/Toronto"}"#)
    #expect(draft.seriesTimes(from: draft, event: series, clock: toronto, zone: "America/Toronto") == ["start": .string("2026-10-03T23:00"), "end": .string("2026-10-04T03:00")])
  }

  @Test func comparesTheZoneAsKOSNamesIt() throws {
    let utc = CalendarClock(zone: TimeZone(identifier: "UTC")!)
    let item = CalendarItem(
      id: "local:evt_00000000000b@2026-12-07", source: .local, kind: .event, title: "x", start: at("2026-12-07T09:00:00Z"), end: at("2026-12-07T10:00:00Z"),
      editable: true, recurrence: "FREQ=DAILY", eventId: "evt_00000000000b", occurrence: "2026-12-07")
    let before = CalendarDraft(item, clock: utc)
    var later = before
    later.moveStart(to: at("2026-12-07T10:00:00Z"))
    let event = try decode(CalendarEvent.self, #"{"id":"evt_00000000000b","kind":"event","title":"x","start":"2026-12-01T09:00","tz":"UTC"}"#)
    #expect(later.seriesTimes(from: before, event: event, clock: utc, zone: "UTC")["tz"] == nil)
  }

  @Test func readsASeriesKeptOnAnotherZoneOnTheOwnersDays() throws {
    // 01:00 in Paris on 8 September is 19:00 on the 7th in Toronto; moved to 20:00, it stays on the 7th (a Monday).
    let occurrence = CalendarItem(
      id: "local:evt_00000000000c@2026-12-07", source: .local, kind: .event, title: "Call", start: at("2026-12-08T00:00:00Z"),
      end: at("2026-12-08T00:30:00Z"), editable: true, recurrence: "FREQ=WEEKLY", eventId: "evt_00000000000c", occurrence: "2026-12-07")
    let before = CalendarDraft(occurrence, clock: toronto)
    var later = before
    later.moveStart(to: at("2026-12-08T01:00:00Z"))
    let paris = try decode(CalendarEvent.self, #"{"id":"evt_00000000000c","kind":"event","title":"Call","start":"2026-09-08T01:00","end":"2026-09-08T01:30","tz":"Europe/Paris"}"#)
    #expect(later.seriesTimes(from: before, event: paris, clock: toronto, zone: "America/Toronto")
      == ["start": .string("2026-09-07T20:00"), "end": .string("2026-09-07T20:30"), "tz": .string("America/Toronto")])
  }

  @Test func readsRunsCutInThePast() throws {
    let status = try decode(CalendarSourceStatus.self, #"{"ok":true,"pastTruncated":true}"#)
    #expect(status.pastTruncated)
    #expect(try decode(CalendarSourceStatus.self, #"{"ok":true}"#).pastTruncated == false)
  }

  @Test func refusesADraftKOSWouldRefuseInTheOwnersWords() {
    var draft = CalendarDraft.new(on: Date(), clock: toronto)
    #expect(draft.problem == "Give it a title first.")
    draft.title = "Call"
    draft.end = draft.start
    #expect(draft.problem == "It has to end after it starts.")
    draft.end = draft.start.addingTimeInterval(60)
    draft.notes = String(repeating: "n", count: 2001)
    #expect(draft.problem != nil)
  }

  // MARK: Outside words

  @Test func putsATitleOnOneLineAndChangesNothingElse() {
    #expect(CalendarText.line("Lunch\nwith\tSam\r") == "Lunch with Sam ")
    // A right-to-left override would draw "exe.txt" as "txt.exe".
    #expect(CalendarText.line("invoice\u{202E}txt.exe") == "invoice txt.exe")
    #expect(CalendarText.line("**Free** [pizza](https://evil.example) <b>now</b>") == "**Free** [pizza](https://evil.example) <b>now</b>")
    #expect(CalendarText.lines("one\ntwo\u{2028}three") == "one\ntwo three")
  }
}
