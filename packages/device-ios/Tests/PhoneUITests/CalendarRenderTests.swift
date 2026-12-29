import AppKit
import DeviceCore
import DeviceKit
import Foundation
import SwiftUI
import Testing

@testable import PhoneCore
@testable import PhoneUI

/// The calendar on the phone, read from a KOS that answers its routes as
/// docs/calendar.md says: the agenda, the month, an item, the editor, and
/// the overview's strip, at both sizes in both themes.
extension RenderTests {
  /// A feed around today on this Mac's clock: KOS's own, Google's (one of them written to look like a link), runs and
  /// tasks, two that overlap, an all-day one, and Google read a while ago.
  static func calendarFeed(now: Date = Date()) -> JSONValue {
    let clock = CalendarClock(zone: .current)
    let today = clock.startOfDay(now)
    func at(_ days: Int, _ hour: Double) -> String { CalendarInstant.string(clock.day(days, after: today).addingTimeInterval(hour * 3600)) }
    func day(_ days: Int) -> String { clock.key(clock.day(days, after: today)) }
    let zone = TimeZone.current.identifier
    let items = [
      #"{"id":"google:primary/b1","source":"google","kind":"event","title":"Sam's birthday","start":"\#(at(0, 0))","end":"\#(at(1, 0))","allDay":true,"date":"\#(day(0))","endDate":"\#(day(1))","trust":"external","editable":false,"calendarId":"primary"}"#,
      #"{"id":"cron:run/88","source":"cron","kind":"run","title":"Nightly backup","start":"\#(at(-1, 6))","end":null,"allDay":false,"trust":"owner","editable":false,"jobId":3,"runId":88,"state":"error","error":"rsync: write failed: No space left on device"}"#,
      #"{"id":"local:evt_0123456789ab@\#(day(0))","source":"local","kind":"event","title":"Standup","start":"\#(at(0, 9.5))","end":"\#(at(0, 9.75))","allDay":false,"trust":"owner","editable":true,"eventId":"evt_0123456789ab","occurrence":"\#(day(0))","reminders":[10],"recurrence":"FREQ=WEEKLY"}"#,
      #"{"id":"local:evt_00000000000c","source":"local","kind":"event","title":"Design review","start":"\#(at(0, 12))","end":"\#(at(0, 13))","allDay":false,"trust":"owner","editable":true,"eventId":"evt_00000000000c","reminders":[]}"#,
      #"{"id":"google:primary/l1","source":"google","kind":"event","title":"Lunch with Sam","start":"\#(at(0, 12.5))","end":"\#(at(0, 13.5))","allDay":false,"trust":"external","editable":false,"account":"acc_3f9a0c12de","accountLabel":"Personal","color":"blue","calendarId":"primary","location":"Lucia's, 41 King St","link":"https://www.google.com/calendar/event?eid=bDE"}"#,
      #"{"id":"microsoft:acc_77b2e04a91/default/AAMk1","source":"microsoft","kind":"event","title":"Lecture","start":"\#(at(0, 14))","end":"\#(at(0, 15.5))","allDay":false,"trust":"external","editable":false,"account":"acc_77b2e04a91","accountLabel":"School","color":"green","calendarId":"default","link":"https://outlook.office.com/calendar/item/AAMk1"}"#,
      #"{"id":"local:evt_00000000000d","source":"local","kind":"event","title":"Dentist","start":"\#(at(0, 15))","end":"\#(at(0, 16))","allDay":false,"trust":"owner","editable":true,"eventId":"evt_00000000000d","reminders":[30],"location":"Dr. Okafor, 2nd floor","notes":"Bring the insurance card.\nAsk about the night guard."}"#,
      #"{"id":"cron:3@\#(at(0, 18))","source":"cron","kind":"run","title":"Daily digest","start":"\#(at(0, 18))","end":null,"allDay":false,"trust":"owner","editable":false,"jobId":3,"state":"scheduled"}"#,
      #"{"id":"google:primary/x1","source":"google","kind":"event","title":"**Free** [pizza](https://evil.example) <b>now</b>","start":"\#(at(1, 10))","end":"\#(at(1, 11))","allDay":false,"trust":"external","editable":false,"calendarId":"primary"}"#,
      #"{"id":"task:home/5","source":"task","kind":"task","title":"Pay rent","start":"\#(at(1, 17))","end":null,"allDay":false,"trust":"owner","editable":false,"list":"home","taskId":5,"done":false}"#,
      #"{"id":"google:primary/c1","source":"google","kind":"event","title":"Book club","start":"\#(at(2, 19))","end":"\#(at(2, 21))","allDay":false,"trust":"external","editable":false,"calendarId":"primary","cancelled":true}"#,
      #"{"id":"local:evt_00000000000e","source":"local","kind":"deadline","title":"Taxes","start":"\#(at(3, 0))","end":"\#(at(4, 0))","allDay":true,"date":"\#(day(3))","endDate":"\#(day(4))","trust":"owner","editable":true,"eventId":"evt_00000000000e","reminders":[]}"#,
      #"{"id":"google:primary/f1","source":"google","kind":"event","title":"Flight to Berlin","start":"\#(at(5, 8))","end":"\#(at(5, 16))","allDay":false,"trust":"external","editable":false,"calendarId":"primary"}"#,
    ]
    let fetched = CalendarInstant.string(now.addingTimeInterval(-2 * 3600))
    let json = #"""
      {"from":"\#(at(-7, 0))","to":"\#(at(42, 0))","timezone":"\#(zone)","items":[\#(items.joined(separator: ","))],
       "sources":{"local":{"ok":true},"google":{"ok":true,"stale":true,"fetchedAt":"\#(fetched)"},"microsoft":{"ok":true},"cron":{"ok":true},"task":{"ok":true}},
       "accounts":{"acc_3f9a0c12de":{"ok":true,"stale":true,"fetchedAt":"\#(fetched)","error":"Google \"Personal\"'s server is not running","provider":"google","label":"Personal","color":"blue"},"acc_77b2e04a91":{"ok":true,"stale":false,"fetchedAt":"\#(fetched)","provider":"microsoft","label":"School","color":"green"}}}
      """#
    return try! JSONDecoder().decode(JSONValue.self, from: Data(json.utf8))
  }

  /// A phone whose KOS answers the calendar's routes with `calendarFeed`, read.
  func calendarPhone(span: CalendarModel.Span, off: Bool = false) async -> Phone {
    let phone = Phone.preview()
    online(phone)
    let dashboard = phone.board.dashboard
    dashboard.tell = { [weak dashboard] event in
      guard case .dashboard(let request) = event else { return false }
      dashboard?.received(
        off
          ? DashboardReply(call: request.call, status: 409, body: .object(["error": .string("the calendar is switched off (Settings > Modules)")]))
          : DashboardReply(call: request.call, status: 200, body: Self.calendarFeed()))
      return true
    }
    phone.board.calendar.span = span
    await phone.board.calendar.load()
    await phone.board.calendar.loadSoon()
    return phone
  }

  @Test func theCalendar() async throws {
    let phone = await calendarPhone(span: .agenda)
    let calendar = phone.board.calendar
    try renderPage("calendar-agenda") { Tabbed(tab: .more) { CalendarScreen(calendar: calendar, toasts: phone.board.toasts) } }
    calendar.span = .month
    await calendar.load()
    try renderPage("calendar-month") { Tabbed(tab: .more) { CalendarScreen(calendar: calendar, toasts: phone.board.toasts) } }

    let items = try #require(calendar.feed?.items)
    let dentist = try #require(items.first { $0.title == "Dentist" })
    let lunch = try #require(items.first { $0.title == "Lunch with Sam" })
    let standup = try #require(items.first { $0.title == "Standup" })
    for (name, item) in [("dentist", dentist), ("google", lunch)] {
      try render("calendar-item-\(name)", only: ["390"]) {
        SheetOver(height: 0.55) { Tabbed(tab: .more) { CalendarScreen(calendar: calendar, toasts: phone.board.toasts) } } sheet: {
          CalendarSheet { CalendarItemCard(model: calendar, item: item, large: true, edit: {}, close: {}) }
        }
      }
    }
    try render("calendar-edit", only: ["390"]) {
      SheetOver(height: 0.92) { Tabbed(tab: .more) { CalendarScreen(calendar: calendar, toasts: phone.board.toasts) } } sheet: {
        CalendarSheet { CalendarEditor(model: calendar, item: standup, large: true) {} }
      }
    }
  }

  /// At an accessibility text size: the calendar's bar and what to ask first, whole on the screen.
  @Test func atAnAccessibilityTextSize() async throws {
    let phone = await calendarPhone(span: .agenda), empty = Phone.preview()
    online(empty)
    empty.chat.show(conversation: nil, title: "iPhone", lines: [])
    // Nothing waits between here and the end, so no other suite is drawn in it.
    KOSType.scale = 2
    defer { KOSType.scale = nil }
    try render("calendar-accessibility-text", only: ["390"]) { Tabbed(tab: .more) { CalendarScreen(calendar: phone.board.calendar, toasts: phone.board.toasts) } }
    try render("chat-empty-accessibility-text", only: ["390"]) { Tabbed { ChatScreen(phone: empty) } }
  }

  @Test func theCalendarSwitchedOff() async throws {
    let phone = await calendarPhone(span: .agenda, off: true)
    #expect(phone.board.calendar.off)
    try render("calendar-off", only: ["390"]) { Tabbed(tab: .more) { CalendarScreen(calendar: phone.board.calendar, toasts: phone.board.toasts) } }
    phone.glance.received(Self.glance())
    phone.board.overview.home.value = try Self.read(
      Routes.Home.self,
      #"{"approvals":[],"runs":[],"health":{"ok":true,"failing":[],"recent":{"total":0,"errors":0,"rate":0}},"projects":[],"chats":[],"upcoming":[],"memory":{"claims":0,"unread":0,"extraction":true,"decisions":0,"jobs":[]}}"#)
    try render("overview-calendar-off", only: ["390"]) {
      Tabbed(tab: .more) { OverviewScreen(overview: phone.board.overview, glance: phone.glance, calendar: phone.board.calendar) }
    }
  }

  @Test func theOverviewsCalendarStrip() async throws {
    let phone = await calendarPhone(span: .agenda)
    phone.glance.received(Self.glance())
    phone.board.overview.home.value = try Self.read(
      Routes.Home.self,
      #"{"approvals":[],"runs":[],"health":{"ok":true,"failing":[],"recent":{"total":0,"errors":0,"rate":0}},"projects":[],"chats":[],"upcoming":[],"memory":{"claims":0,"unread":0,"extraction":true,"decisions":0,"jobs":[]}}"#)
    try render("overview-calendar") {
      Tabbed(tab: .more) { OverviewScreen(overview: phone.board.overview, glance: phone.glance, calendar: phone.board.calendar) }
    }
  }
}
