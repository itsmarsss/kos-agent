import AppKit
import DeviceCore
import Foundation
import SwiftUI
import Testing

@testable import DeviceKit

/// The calendar over the dashboard's routes, as both apps hold it, and its
/// outside words drawn as written.
@MainActor
@Suite("Calendar model")
struct CalendarModelTests {
  private func at(_ iso: String) -> Date { CalendarInstant.parse(iso)! }

  /// A dashboard KOS answers at once, with `answer` for each request; the requests it was asked, in order.
  private final class Line {
    var asked: [DashboardRequest] = []
    var answer: (DashboardRequest) -> DashboardReply

    init(answer: @escaping (DashboardRequest) -> DashboardReply) {
      self.answer = answer
    }
  }

  private func dashboard(_ line: Line) -> Dashboard {
    let dashboard = Dashboard(sleep: { _ in try? await Task.sleep(for: .seconds(60)) })
    dashboard.tell = { [weak dashboard] event in
      guard case .dashboard(let request) = event else { return false }
      line.asked.append(request)
      dashboard?.received(line.answer(request))
      return true
    }
    return dashboard
  }

  private func feed(zone: String = "America/Toronto", items: String = "[]", google: String = #"{"ok":true,"stale":false,"fetchedAt":"2026-12-03T14:58:12Z"}"#) -> JSONValue {
    let json = #"{"from":"2026-12-03T05:00:00Z","to":"2026-12-17T05:00:00Z","timezone":"\#(zone)","items":\#(items),"sources":{"local":{"ok":true},"google":\#(google)}}"#
    return try! JSONDecoder().decode(JSONValue.self, from: Data(json.utf8))
  }

  @Test func readsTheSpanOnTheOwnersDaysAndAsksAgainOnceItKnowsTheirZone() async {
    let line = Line { DashboardReply(call: $0.call, status: 200, body: self.feed(zone: "Asia/Tokyo")) }
    let model = CalendarModel(dashboard: dashboard(line), span: .agenda, zone: TimeZone(identifier: "UTC")!, now: { self.at("2026-12-03T16:00:00Z") })
    await model.load()
    // Asked once on the device's own clock, then again on Tokyo's, where it is already the 4th.
    #expect(line.asked.count == 2)
    let last = line.asked.last!
    #expect(last.method == "GET" && last.path == "/api/calendar")
    #expect(last.query == ["from": "2026-12-04", "to": "2026-12-18"])
    #expect(model.clock.zone.identifier == "Asia/Tokyo")
    #expect(model.feed != nil && model.error == nil)
    // A feed from before accounts: its one Google source reads as one account.
    let google = CalendarAccountStatus(id: "google", source: .google, label: "Google Calendar", color: "", status: CalendarSourceStatus(ok: true, stale: false, fetchedAt: at("2026-12-03T14:58:12Z")))
    #expect(model.standing == .accounts([AccountStanding(google)]))
  }

  /// Nine days for a week, read and read again: the three a narrow window shows from its last day are all there.
  @Test func aWeekReadsWhatItsLastDaysThreeRunOnTo() async throws {
    let line = Line { DashboardReply(call: $0.call, status: 200, body: self.feed()) }
    let model = CalendarModel(dashboard: dashboard(line), span: .week, zone: TimeZone(identifier: "America/Toronto")!, now: { self.at("2026-12-03T16:00:00Z") })
    await model.load()
    let week = model.days.map(\.day), first = try #require(week.first), end = model.clock.key(model.clock.day(9, after: first))
    #expect(week.count == 7)
    #expect(line.asked.last?.query == ["from": model.clock.key(first), "to": end])
    model.pick(try #require(week.last), as: .week)
    #expect(model.clock.key(model.clock.day(1, after: try #require(model.days(narrow: true).last?.day))) == end)
    line.asked = []
    await model.refreshAccounts()
    let refresh = try #require(line.asked.first { $0.path == "/api/calendar/refresh" })
    #expect(refresh.body == .object(["from": .string(model.clock.key(first)), "to": .string(end)]))
  }

  @Test func saysWhyAReadFailedAndKeepsWhatItHad() async {
    var fail = false
    let line = Line { request in
      fail ? DashboardReply(call: request.call, status: 400, body: .object(["error": .string("from must be a date")])) : DashboardReply(call: request.call, status: 200, body: self.feed())
    }
    let model = CalendarModel(dashboard: dashboard(line), span: .week, now: { self.at("2026-12-03T16:00:00Z") })
    await model.load()
    fail = true
    await model.load()
    #expect(model.feed != nil)
    #expect(model.error == "KOS couldn't do that: from must be a date")
  }

  @Test func asksBeforeADragMovesAnythingAndSendsATasksDueThroughItsRoute() async throws {
    let items = #"""
      [{"id":"local:evt_0123456789ab@2026-12-07","source":"local","kind":"event","title":"Standup","start":"2026-12-07T14:00:00Z","end":"2026-12-07T14:15:00Z","allDay":false,"trust":"owner","editable":true,"eventId":"evt_0123456789ab","occurrence":"2026-12-07","reminders":[10],"recurrence":"FREQ=WEEKLY;BYDAY=MO"},
       {"id":"task:errands/1","source":"task","kind":"task","title":"Stamps","start":"2026-12-08T18:00:00Z","end":null,"allDay":false,"trust":"owner","editable":false,"list":"errands","taskId":1,"done":false},
       {"id":"google:primary/g1","source":"google","kind":"event","title":"Lunch","start":"2026-12-08T17:00:00Z","end":"2026-12-08T18:00:00Z","allDay":false,"trust":"external","editable":false}]
      """#
    let line = Line { DashboardReply(call: $0.call, status: 200, body: self.feed(items: items)) }
    let model = CalendarModel(dashboard: dashboard(line), span: .agenda, now: { self.at("2026-12-03T16:00:00Z") })
    await model.load()
    let feed = try #require(model.feed)
    // Google's is not dragged at all.
    model.ask(CalendarMove(item: feed.items[2], minutes: 60))
    #expect(model.pendingMove == nil)
    // Held and drawn where it would go; Cancel puts it back and sends nothing.
    model.ask(CalendarMove(item: feed.items[1], minutes: 1440 + 30))
    #expect(model.days.flatMap(\.items).first { $0.id == "task:errands/1" }?.start == at("2026-12-09T18:30:00Z"))
    model.cancelMove()
    #expect(model.days.flatMap(\.items).first { $0.id == "task:errands/1" }?.start == at("2026-12-08T18:00:00Z"))
    #expect(!line.asked.contains { $0.method == "POST" })
    model.ask(CalendarMove(item: feed.items[1], minutes: 1440 + 30))
    #expect(await model.confirmMove())
    let due = try #require(line.asked.first { $0.method == "POST" })
    #expect(due.path == "/api/calendar/tasks/errands/1/due")
    #expect(due.body == .object(["due": .string("2026-12-09T13:30")]))
    #expect(model.pendingMove == nil)
  }

  @Test func movesTheWeekdayASeriesNamesWithIt() async throws {
    let (model, line, item) = try await standupModel()
    let move = CalendarMove(item: item, minutes: 1440)
    // The standup repeats on Mondays: all of it moved a day on repeats on Tuesdays.
    #expect(move.seriesRule(clock: model.clock) == "FREQ=WEEKLY;BYDAY=TU")
    line.asked = []
    model.ask(move)
    #expect(await model.confirmMove(scope: .all))
    let change = try #require(line.asked.first { $0.method == "POST" })
    guard case .object(let body) = change.body else { Issue.record("no body"); return }
    #expect(body["recurrence"] == .string("FREQ=WEEKLY;BYDAY=TU") && body["scope"] == .string("all"))
  }

  @Test func changesOneOccurrenceByTheEventsIdWithItsScope() async throws {
    let standup = #"[{"id":"local:evt_0123456789ab@2026-12-07","source":"local","kind":"event","title":"Standup","start":"2026-12-07T14:00:00Z","end":"2026-12-07T14:15:00Z","allDay":false,"trust":"owner","editable":true,"eventId":"evt_0123456789ab","occurrence":"2026-12-07","reminders":[10],"recurrence":"FREQ=WEEKLY;BYDAY=MO"}]"#
    let line = Line { DashboardReply(call: $0.call, status: 200, body: self.feed(items: standup)) }
    let model = CalendarModel(dashboard: dashboard(line), span: .week, now: { self.at("2026-12-03T16:00:00Z") })
    await model.load()
    let item = try #require(model.feed?.items.first)
    var draft = CalendarDraft(item, clock: model.clock)
    draft.title = "Standup, short"
    #expect(await model.change(item, to: draft, scope: .this))
    let change = try #require(line.asked.first { $0.method == "POST" })
    #expect(change.path == "/api/calendar/events/evt_0123456789ab")
    #expect(change.body == .object(["title": .string("Standup, short"), "scope": .string("this"), "occurrence": .string("2026-12-07")]))
    #expect(model.said?.words == "Saved Standup, short" && model.said?.failed == false)

    line.asked = []
    #expect(await model.remove(item, scope: .all))
    #expect(line.asked.first?.path == "/api/calendar/events/evt_0123456789ab/delete")
    #expect(line.asked.first?.body == .object(["scope": .string("all")]))
  }

  /// The standup's series, begun in September, as KOS answers a read of it.
  private static let series: JSONValue = try! JSONDecoder().decode(
    JSONValue.self,
    from: Data(#"{"event":{"id":"evt_0123456789ab","kind":"event","title":"Standup","allDay":false,"start":"2026-09-07T09:00","end":"2026-09-07T09:15","tz":"America/Toronto","recurrence":"FREQ=WEEKLY;BYDAY=MO","exdates":[],"reminders":[10],"trust":"owner","madeBy":"owner"}}"#.utf8))

  private func standupModel() async throws -> (CalendarModel, Line, CalendarItem) {
    let standup = #"[{"id":"local:evt_0123456789ab@2026-12-07","source":"local","kind":"event","title":"Standup","start":"2026-12-07T14:00:00Z","end":"2026-12-07T14:15:00Z","allDay":false,"trust":"owner","editable":true,"eventId":"evt_0123456789ab","occurrence":"2026-12-07","reminders":[10],"recurrence":"FREQ=WEEKLY;BYDAY=MO"}]"#
    let line = Line { request in
      request.method == "GET" && request.path.hasPrefix("/api/calendar/events/")
        ? DashboardReply(call: request.call, status: 200, body: Self.series)
        : DashboardReply(call: request.call, status: 200, body: self.feed(items: standup))
    }
    let model = CalendarModel(dashboard: dashboard(line), span: .week, zone: TimeZone(identifier: "America/Toronto")!, now: { self.at("2026-12-03T16:00:00Z") })
    await model.load()
    return (model, line, try #require(model.feed?.items.first))
  }

  @Test func movesEveryOccurrenceFromTheSeriesOwnStart() async throws {
    let (model, line, item) = try await standupModel()
    var draft = CalendarDraft(item, clock: model.clock)
    draft.moveStart(to: at("2026-12-08T15:00:00Z"))
    line.asked = []
    #expect(await model.change(item, to: draft, scope: .all))
    #expect(line.asked.first?.method == "GET" && line.asked.first?.path == "/api/calendar/events/evt_0123456789ab")
    let change = try #require(line.asked.first { $0.method == "POST" })
    // Tuesday the 8th of September at 10:00, never the 8th of December: the series keeps its past.
    #expect(change.body == .object(["start": .string("2026-09-08T10:00"), "end": .string("2026-09-08T10:15"), "scope": .string("all")]))
  }

  @Test func changesTheRuleForEveryOccurrenceWhateverWasAsked() async throws {
    let (model, line, item) = try await standupModel()
    var draft = CalendarDraft(item, clock: model.clock)
    draft.rule = "FREQ=DAILY"
    #expect(CalendarModel.scope(item, draft: draft, before: CalendarDraft(item, clock: model.clock), asked: .this) == .all)
    line.asked = []
    #expect(await model.change(item, to: draft, scope: .this))
    let change = try #require(line.asked.first { $0.method == "POST" })
    #expect(change.body == .object(["recurrence": .string("FREQ=DAILY"), "scope": .string("all")]))
    // Only this one's time, asked as such, keeps the occurrence's own instant.
    var once = CalendarDraft(item, clock: model.clock)
    once.moveStart(to: at("2026-12-07T15:00:00Z"))
    line.asked = []
    #expect(await model.change(item, to: once, scope: .this))
    #expect(!line.asked.contains { $0.method == "GET" && $0.path.hasPrefix("/api/calendar/events/") })
    #expect(line.asked.first { $0.method == "POST" }?.body
      == .object(["start": .string("2026-12-07T15:00:00Z"), "end": .string("2026-12-07T15:15:00Z"), "scope": .string("this"), "occurrence": .string("2026-12-07")]))
  }

  @Test func neverSendsAChangeToSomethingKOSDoesNotKeep() async throws {
    let line = Line { DashboardReply(call: $0.call, status: 200, body: self.feed()) }
    let model = CalendarModel(dashboard: dashboard(line), span: .week)
    let lunch = CalendarItem(id: "google:primary/1", source: .google, kind: .event, title: "Lunch", start: Date(), trust: .external)
    #expect(await model.remove(lunch, scope: nil) == false)
    #expect(line.asked.isEmpty)
    #expect(model.said?.failed == true)
  }

  @Test func showsTodayNotYetOverThenTheNextFew() throws {
    let feed = try JSONDecoder().decode(
      CalendarFeed.self,
      from: Data(
        #"""
        {"from":"2026-12-03T05:00:00Z","to":"2026-12-11T05:00:00Z","timezone":"America/Toronto","sources":{},"items":[
          {"id":"a","source":"local","kind":"event","title":"Over","start":"2026-12-03T14:00:00Z","end":"2026-12-03T15:00:00Z","allDay":false,"trust":"owner","editable":true},
          {"id":"b","source":"cron","kind":"run","title":"Ran","start":"2026-12-03T17:00:00Z","end":null,"allDay":false,"trust":"owner","editable":false,"state":"ok"},
          {"id":"c","source":"local","kind":"event","title":"On now","start":"2026-12-03T15:30:00Z","end":"2026-12-03T17:00:00Z","allDay":false,"trust":"owner","editable":true},
          {"id":"d","source":"google","kind":"event","title":"All day","start":"2026-12-03T05:00:00Z","end":"2026-12-04T05:00:00Z","allDay":true,"date":"2026-12-03","endDate":"2026-12-04","trust":"external","editable":false},
          {"id":"e","source":"task","kind":"task","title":"Done","start":"2026-12-03T22:00:00Z","end":null,"allDay":false,"trust":"owner","editable":false,"done":true},
          {"id":"f","source":"cron","kind":"run","title":"Digest","start":"2026-12-04T13:00:00Z","end":null,"allDay":false,"trust":"owner","editable":false,"state":"scheduled"},
          {"id":"g","source":"google","kind":"event","title":"Gone","start":"2026-12-05T13:00:00Z","end":"2026-12-05T14:00:00Z","allDay":false,"trust":"external","editable":false,"cancelled":true},
          {"id":"h","source":"local","kind":"deadline","title":"Taxes","start":"2026-12-06T17:00:00Z","end":null,"allDay":false,"trust":"owner","editable":true}
        ]}
        """#.utf8))
    let soon = CalendarModel.soon(feed, now: at("2026-12-03T16:00:00Z"))
    #expect(soon.today.map(\.id) == ["c", "d"])
    // Runs, even one still to come, are left out, as on the dashboard's Home: an hourly job would be all of it.
    #expect(soon.next.map(\.id) == ["h"])
  }

  // MARK: KOS for Mac's line

  /// KOS's relay as it answers a Mac (docs/computer.md): the calendar's routes alone, anything else refused in its
  /// own words, which were written for a phone.
  private func macRelay(_ line: Line) -> Dashboard {
    let dashboard = dashboard(line)
    dashboard.asks = CalendarModel.isCalendarPath
    dashboard.relayWords = false
    return dashboard
  }

  @Test func asksKOSForTheCalendarsRoutesAloneFromAMac() async throws {
    let line = Line { request in
      CalendarModel.isCalendarPath(request.path)
        ? DashboardReply(call: request.call, status: 200, body: self.feed())
        : DashboardReply(call: request.call, error: "A phone cannot ask the dashboard for that.")
    }
    let dashboard = macRelay(line)
    let model = CalendarModel(dashboard: dashboard, span: .week)
    await model.load()
    await model.refreshAccounts()
    #expect(line.asked.allSatisfy { CalendarModel.isCalendarPath($0.path) })
    #expect(line.asked.map(\.path).contains("/api/calendar/refresh"))
    // Anything else is refused here, before it goes on the line.
    await #expect(throws: Dashboard.Refusal("This app doesn't ask KOS for that.")) { try await dashboard.post("/api/approve", body: .object(["id": .number(1)])) }
    #expect(!line.asked.contains { $0.path == "/api/approve" })
    #expect(!CalendarModel.isCalendarPath("/api/calendarx") && !CalendarModel.isCalendarPath("/api/inbox"))
  }

  @Test func saysKOSsRefusalInWordsThatFitAMac() async {
    let line = Line { DashboardReply(call: $0.call, error: "The phone is asking for too much at once. Try again in a moment.") }
    let model = CalendarModel(dashboard: macRelay(line), span: .week)
    await model.load()
    #expect(model.error == Dashboard.refused)
    #expect(model.error?.contains("phone") == false)
  }

  @Test func saysTheCalendarIsSwitchedOffAndComesBackWhenItIsOn() async {
    var on = false
    let line = Line { request in
      on ? DashboardReply(call: request.call, status: 200, body: self.feed())
        : DashboardReply(call: request.call, status: 409, body: .object(["error": .string("the calendar is switched off (Settings > Modules)")]))
    }
    let model = CalendarModel(dashboard: macRelay(line), span: .week)
    await model.load()
    await model.loadSoon()
    #expect(model.off && model.feed == nil && model.error == nil && model.soon == nil)
    on = true
    await model.load()
    #expect(!model.off && model.feed != nil)
  }

  // MARK: Outside words, drawn

  /// How wide words are drawn, as a view would lay them out.
  private func width<V: View>(_ view: V) -> CGFloat {
    let host = NSHostingView(rootView: view.fixedSize())
    return host.fittingSize.width
  }

  @Test func drawsOutsideWordsAsWrittenNeverAsMarkdownOrALink() {
    let title = "**Free** [pizza](https://evil.example) _now_"
    let plain = width(Text(verbatim: title))
    #expect(width(Text.outside(title)) == plain)
    // The same words read as markdown lose their marks and draw narrower: what `outside` must never do.
    #expect(width(Text(LocalizedStringKey(title))) < plain)
    #expect(width(Text.outsideLines("a\n**b**")) == width(Text(verbatim: "a\n**b**")))
  }
}
