import AppKit
import DeviceCore
import SwiftUI
import Testing

@testable import DeviceUI

/// The calendar's window and the home's Today, drawn offscreen in both themes from a KOS that answers the calendar's
/// routes as docs/calendar.md says. With KOS_SNAPSHOT_DIR set each is written there as a PNG.
@MainActor
@Suite("Calendar renders", .serialized)
struct CalendarRenderTests {
  private func render<V: View>(_ name: String, _ view: V, size: CGSize) throws {
    for (theme, appearance) in [("dark", NSAppearance.Name.darkAqua), ("light", .aqua)] {
      let host = NSHostingView(rootView: view)
      host.frame = CGRect(origin: .zero, size: size)
      let window = NSWindow(contentRect: host.frame, styleMask: .borderless, backing: .buffered, defer: false)
      window.appearance = NSAppearance(named: appearance)
      window.contentView = host
      host.layoutSubtreeIfNeeded()
      if let dir = ProcessInfo.processInfo.environment["KOS_SNAPSHOT_DIR"] {
        let rep = try #require(host.bitmapImageRepForCachingDisplay(in: host.bounds))
        host.cacheDisplay(in: host.bounds, to: rep)
        let png = try #require(rep.representation(using: .png, properties: [:]))
        try png.write(to: URL(fileURLWithPath: dir).appendingPathComponent("\(name)-\(theme).png"))
      }
      #expect(host.fittingSize.width <= size.width + 0.5, "\(name) is wider than its window")
    }
  }

  /// A feed around today on this Mac's clock: KOS's own, Google's (one written to look like a link), runs and tasks,
  /// three that overlap, all-day ones, and Google read a while ago.
  /// `connected`: false for one no account is connected to.
  static func feed(now: Date = Date(), connected: Bool = true) -> JSONValue {
    let clock = CalendarClock(zone: .current)
    let today = clock.startOfDay(now)
    func at(_ days: Int, _ hour: Double) -> String { CalendarInstant.string(clock.day(days, after: today).addingTimeInterval(hour * 3600)) }
    func day(_ days: Int) -> String { clock.key(clock.day(days, after: today)) }
    let week = clock.startOfWeek(now)
    func inWeek(_ n: Int, _ hour: Double) -> String { CalendarInstant.string(clock.day(n, after: week).addingTimeInterval(hour * 3600)) }
    let items = [
      #"{"id":"google:primary/b1","source":"google","kind":"event","title":"Sam's birthday","start":"\#(at(0, 0))","end":"\#(at(1, 0))","allDay":true,"date":"\#(day(0))","endDate":"\#(day(1))","trust":"external","editable":false}"#,
      #"{"id":"google:primary/t1","source":"google","kind":"event","title":"Conference","start":"\#(inWeek(1, 0))","end":"\#(inWeek(4, 0))","allDay":true,"date":"\#(clock.key(clock.day(1, after: week)))","endDate":"\#(clock.key(clock.day(4, after: week)))","trust":"external","editable":false}"#,
      #"{"id":"cron:run/88","source":"cron","kind":"run","title":"Nightly backup","start":"\#(inWeek(0, 3))","end":null,"allDay":false,"trust":"owner","editable":false,"jobId":3,"runId":88,"state":"error","error":"rsync: write failed: No space left on device"}"#,
      #"{"id":"local:evt_0123456789ab@\#(day(0))","source":"local","kind":"event","title":"Standup","start":"\#(at(0, 9.5))","end":"\#(at(0, 9.75))","allDay":false,"trust":"owner","editable":true,"eventId":"evt_0123456789ab","occurrence":"\#(day(0))","reminders":[10],"recurrence":"FREQ=WEEKLY"}"#,
      #"{"id":"local:evt_00000000000c","source":"local","kind":"event","title":"Design review","start":"\#(at(0, 12))","end":"\#(at(0, 13))","allDay":false,"trust":"owner","editable":true,"eventId":"evt_00000000000c","reminders":[]}"#,
      #"{"id":"google:primary/l1","source":"google","kind":"event","title":"Lunch with Sam","start":"\#(at(0, 12.5))","end":"\#(at(0, 13.5))","allDay":false,"trust":"external","editable":false,"account":"acc_3f9a0c12de","accountLabel":"Personal","color":"blue","location":"Lucia's, 41 King St","link":"https://www.google.com/calendar/event?eid=bDE"}"#,
      #"{"id":"task:home/4","source":"task","kind":"task","title":"Send the deck","start":"\#(at(0, 12.75))","end":null,"allDay":false,"trust":"owner","editable":false,"list":"work","taskId":4,"done":false}"#,
      #"{"id":"microsoft:acc_77b2e04a91/default/AAMk1","source":"microsoft","kind":"event","title":"Lecture","start":"\#(at(0, 14))","end":"\#(at(0, 15.5))","allDay":false,"trust":"external","editable":false,"account":"acc_77b2e04a91","accountLabel":"School","color":"green","calendarId":"default","link":"https://outlook.office.com/calendar/item/AAMk1"}"#,
      #"{"id":"local:evt_00000000000d","source":"local","kind":"event","title":"Dentist","start":"\#(at(0, 15))","end":"\#(at(0, 16))","allDay":false,"trust":"owner","editable":true,"eventId":"evt_00000000000d","reminders":[30],"location":"Dr. Okafor, 2nd floor","notes":"Bring the insurance card.\nAsk about the night guard."}"#,
      #"{"id":"cron:3@\#(at(0, 18))","source":"cron","kind":"run","title":"Daily digest","start":"\#(at(0, 18))","end":null,"allDay":false,"trust":"owner","editable":false,"jobId":3,"state":"scheduled"}"#,
      #"{"id":"google:primary/x1","source":"google","kind":"event","title":"**Free** [pizza](https://evil.example) <b>now</b>","start":"\#(at(1, 10))","end":"\#(at(1, 11))","allDay":false,"trust":"external","editable":false}"#,
      #"{"id":"google:primary/o1","source":"google","kind":"event","title":"Weekly 1:1","start":"\#(inWeek(2, 14))","end":"\#(inWeek(2, 14.5))","allDay":false,"trust":"external","editable":false}"#,
      #"{"id":"task:home/5","source":"task","kind":"task","title":"Pay rent","start":"\#(at(1, 17))","end":null,"allDay":false,"trust":"owner","editable":false,"list":"home","taskId":5,"done":false}"#,
      #"{"id":"google:primary/c1","source":"google","kind":"event","title":"Book club","start":"\#(at(2, 19))","end":"\#(at(2, 21))","allDay":false,"trust":"external","editable":false,"cancelled":true}"#,
      #"{"id":"local:evt_00000000000e","source":"local","kind":"deadline","title":"Taxes","start":"\#(at(3, 0))","end":"\#(at(4, 0))","allDay":true,"date":"\#(day(3))","endDate":"\#(day(4))","trust":"owner","editable":true,"eventId":"evt_00000000000e","reminders":[]}"#,
      #"{"id":"google:primary/f1","source":"google","kind":"event","title":"Flight to Berlin","start":"\#(at(5, 8))","end":"\#(at(5, 16))","allDay":false,"trust":"external","editable":false}"#,
      #"{"id":"local:evt_00000000000f","source":"local","kind":"reminder","title":"Call Mum","start":"\#(at(9, 19))","end":null,"allDay":false,"trust":"owner","editable":true,"eventId":"evt_00000000000f","reminders":[0]}"#,
    ]
    let json = #"""
      {"from":"\#(at(-7, 0))","to":"\#(at(42, 0))","timezone":"\#(TimeZone.current.identifier)","items":[\#(items.joined(separator: ","))],
       "sources":{"local":{"ok":true},"google":{"ok":true,"stale":true,"fetchedAt":"\#(CalendarInstant.string(now.addingTimeInterval(-2 * 3600)))"},"microsoft":{"ok":true},"cron":{"ok":true},"task":{"ok":true}},
       "accounts":{"acc_3f9a0c12de":{"ok":true,"stale":true,"fetchedAt":"\#(CalendarInstant.string(now.addingTimeInterval(-2 * 3600)))","error":"Google \"Personal\"'s server is not running","provider":"google","label":"Personal","color":"blue"},"acc_77b2e04a91":{"ok":true,"stale":false,"fetchedAt":"\#(CalendarInstant.string(now.addingTimeInterval(-2 * 3600)))","provider":"microsoft","label":"School","color":"green"}}}
      """#
    guard connected else {
      let alone = items.filter { !$0.contains(#""source":"google""#) && !$0.contains(#""source":"microsoft""#) }
      let none = #"{"from":"\#(at(-7, 0))","to":"\#(at(42, 0))","timezone":"\#(TimeZone.current.identifier)","items":[\#(alone.joined(separator: ","))],"sources":{"local":{"ok":true},"google":{"ok":false,"error":"Google Calendar is not connected"},"cron":{"ok":true},"task":{"ok":true}}}"#
      return try! JSONDecoder().decode(JSONValue.self, from: Data(none.utf8))
    }
    return try! JSONDecoder().decode(JSONValue.self, from: Data(json.utf8))
  }

  /// A calendar whose KOS answers with `feed` (or, switched off, 409), read, over the Mac's line as the app sets it.
  static func calendar(_ span: CalendarModel.Span, off: Bool = false, connected: Bool = true) async -> CalendarModel {
    let dashboard = Dashboard(sleep: { _ in try? await Task.sleep(for: .seconds(60)) })
    dashboard.asks = CalendarModel.isCalendarPath
    dashboard.relayWords = false
    dashboard.tell = { [weak dashboard] event in
      guard case .dashboard(let request) = event else { return false }
      dashboard?.received(
        off
          ? DashboardReply(call: request.call, status: 409, body: .object(["error": .string("the calendar is switched off (Settings > Modules)")]))
          : DashboardReply(call: request.call, status: 200, body: Self.feed(connected: connected)))
      return true
    }
    let model = CalendarModel(dashboard: dashboard, span: span)
    await model.load()
    await model.loadSoon()
    return model
  }

  @Test func theCalendarWindow() async throws {
    for span in CalendarModel.Span.allCases {
      let model = await Self.calendar(span)
      try render("calendar-\(span.rawValue)", CalendarView(model: model), size: CalendarView.size)
    }
    let model = await Self.calendar(.week)
    model.opened = model.feed?.items.first { $0.title == "Dentist" }
    try render("calendar-item", CalendarView(model: model), size: CalendarView.size)
    model.opened = model.feed?.items.first { $0.title.hasPrefix("**Free**") }
    try render("calendar-item-google", CalendarView(model: model), size: CalendarView.size)
    model.opened = model.feed?.items.first { $0.title == "Lecture" }
    try render("calendar-item-outlook", CalendarView(model: model), size: CalendarView.size)
    try render("calendar-smallest", CalendarView(model: model), size: CalendarView.smallest)
    // A drag's confirmation, for a single event and for one that repeats (its scope asked in it).
    let dentist = try #require(model.feed?.items.first { $0.title == "Dentist" })
    let standupItem = try #require(model.feed?.items.first { $0.title == "Standup" })
    for (name, item) in [("single", dentist), ("repeating", standupItem)] {
      try render("calendar-move-\(name)", CalendarMoveSheet(model: model, move: CalendarMove(item: item, minutes: 1440 + 30)), size: CGSize(width: 380, height: 260))
    }
    // The editor as the panel holds it, for a new one and for one that repeats.
    let standup = try #require(model.feed?.items.first { $0.title == "Standup" })
    let custom = CalendarItem(
      id: standup.id, source: .local, kind: .event, title: "Standup", start: standup.start, end: standup.end, trust: .owner, editable: true, reminders: [10],
      recurrence: "FREQ=WEEKLY;INTERVAL=2;UNTIL=20270301;BYDAY=MO,WE", eventId: standup.eventId, occurrence: standup.occurrence)
    let kept = CalendarItem(
      id: standup.id, source: .local, kind: .event, title: "Standup", start: standup.start, end: standup.end, trust: .owner, editable: true, reminders: [10],
      recurrence: "FREQ=MONTHLY;BYDAY=2TU,4TU", eventId: standup.eventId, occurrence: standup.occurrence)
    for (name, editor) in [
      ("new", CalendarEditor(model: model, day: Date()) {}), ("repeating", CalendarEditor(model: model, item: standup) {}),
      ("custom", CalendarEditor(model: model, item: custom) {}), ("kept", CalendarEditor(model: model, item: kept) {}),
    ] {
      try render("calendar-editor-\(name)", editor.padding(18).frame(width: CalendarView.panel, height: 860, alignment: .top).background(Theme.panel), size: CGSize(width: CalendarView.panel, height: 860))
    }
  }

  @Test func theCalendarSwitchedOff() async throws {
    let model = await Self.calendar(.week, off: true)
    #expect(model.off)
    try render("calendar-off", CalendarView(model: model), size: CalendarView.size)
    let home = HomeModel()
    home.kos = [KOSEntry(id: "d1", host: "127.0.0.1:4417", dashboard: URL(string: "http://127.0.0.1:4417"), deviceName: "Studio MacBook", link: .connected, askFirst: true)]
    home.screenGranted = true
    home.inputGranted = true
    home.calendar = model
    try render("home-calendar-off", HomeView(model: home), size: CGSize(width: HomeView.width, height: HomeView.height))
  }

  @Test func theHomesToday() async throws {
    let model = HomeModel()
    model.kos = [KOSEntry(id: "d1", host: "127.0.0.1:4417", dashboard: URL(string: "http://127.0.0.1:4417"), deviceName: "Studio MacBook", link: .connected, askFirst: true)]
    model.screenGranted = true
    model.inputGranted = true
    model.calendar = await Self.calendar(.week)
    try render("home-calendar", HomeView(model: model), size: CGSize(width: HomeView.width, height: HomeView.height))
  }
}
