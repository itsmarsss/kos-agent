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
    #expect(model.google == .fresh(at: at("2026-12-03T14:58:12Z")))
  }

  @Test func saysWhyAReadFailedAndKeepsWhatItHad() async {
    var fail = false
    let line = Line { request in
      fail ? DashboardReply(call: request.call, status: 409, body: .object(["error": .string("The calendar is switched off.")])) : DashboardReply(call: request.call, status: 200, body: self.feed())
    }
    let model = CalendarModel(dashboard: dashboard(line), span: .week, now: { self.at("2026-12-03T16:00:00Z") })
    await model.load()
    fail = true
    await model.load()
    #expect(model.feed != nil)
    #expect(model.error == "KOS couldn't do that: The calendar is switched off.")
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
          {"id":"g","source":"google","kind":"event","title":"Gone","start":"2026-12-05T13:00:00Z","end":"2026-12-05T14:00:00Z","allDay":false,"trust":"external","editable":false,"cancelled":true}
        ]}
        """#.utf8))
    let soon = CalendarModel.soon(feed, now: at("2026-12-03T16:00:00Z"))
    #expect(soon.today.map(\.id) == ["c", "d"])
    #expect(soon.next.map(\.id) == ["f"])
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
