import AppKit
import DeviceCore
import SwiftUI
import Testing

@testable import DeviceKit
@testable import DeviceUI

/// The calendar's window as the app makes it, resized and in full screen, never put on screen.
@MainActor
@Suite("Calendar window", .serialized)
struct CalendarWindowTests {
  private func resize(_ window: NSWindow, _ width: CGFloat) {
    window.setContentSize(CGSize(width: width, height: 760))
    window.contentView?.layoutSubtreeIfNeeded()
  }

  /// The editor's first field.
  private func title(_ drawn: Drawn) -> NSTextField? { drawn.fields.first(where: \.isEditable) }

  /// Words typed in a new event are there at every width after: beside the days, over them, filling the window, and
  /// as wide as a full screen.
  @Test func whatIsBeingWrittenOutlivesAResize() async throws {
    let drawn = Drawn(CalendarView.window(await CalendarRenderTests.calendar(.week)))
    resize(drawn.window, 1000)
    try #require(drawn.element("New")).press()
    resize(drawn.window, 1001)
    let field = try #require(title(drawn), "no editor, of \(drawn.frames.keys.sorted())")
    #expect(drawn.window.makeFirstResponder(field))
    try #require(field.currentEditor() as? NSTextView).insertText("Dinner with Ana", replacementRange: NSRange(location: NSNotFound, length: 0))
    for width: CGFloat in [899, 900, 880, 640, 639, 440, 641, 1920, 500, 1000] {
      resize(drawn.window, width)
      #expect(title(drawn)?.stringValue == "Dinner with Ana", "at \(width): \(title(drawn)?.stringValue ?? "no field")")
      #expect(title(drawn) === field, "at \(width) it is another field")
      let cross = try #require(drawn.frames["Close the event"])
      #expect(cross.maxX <= width && cross.minX >= (width < 640 ? 0 : width - CalendarView.panel), "at \(width): \(cross)")
    }
  }

  /// Under 640 an open item covers the days, so a screen reader and the keyboard do not go on into them.
  @Test func whatAnItemCoversIsOutOfReach() async throws {
    let model = await CalendarRenderTests.calendar(.day)
    let drawn = Drawn(CalendarView.window(model))
    let standup = { drawn.elements.contains { $0.words.hasPrefix("Standup, ") } }
    resize(drawn.window, 500)
    #expect(standup())
    model.opened = model.feed?.items.first { $0.title == "Dentist" }
    resize(drawn.window, 501)
    #expect(!standup() && drawn.element("Edit") != nil)
    resize(drawn.window, 700)
    #expect(standup())
    model.opened = nil
    resize(drawn.window, 500)
    #expect(standup())
  }

  /// macOS lets it go full screen, and its own controls say what they do there.
  @Test func fullScreen() async throws {
    let window = CalendarView.window(await CalendarRenderTests.calendar(.week))
    #expect(window.collectionBehavior.contains(.fullScreenPrimary) && !window.collectionBehavior.contains(.fullScreenNone))
    #expect(window.styleMask.isSuperset(of: [.closable, .miniaturizable, .resizable]))
    #expect(window.contentMinSize == CalendarView.smallest)
    let lights = [NSWindow.ButtonType.closeButton, .miniaturizeButton, .zoomButton].compactMap { window.standardWindowButton($0) }
    #expect(lights.map(\.isHidden) == [true, true, true])

    let drawn = Drawn(window)
    #expect(drawn.element("Full screen") != nil && drawn.element("Minimise")?.enabled == true)
    NotificationCenter.default.post(name: NSWindow.didEnterFullScreenNotification, object: window)
    resize(window, 1440)
    #expect(drawn.element("Full screen") == nil && drawn.element("Leave full screen")?.enabled == true)
    #expect(drawn.element("Minimise")?.enabled == false)
    try drawn.save("full-screen")
    // macOS's own shown again on the way out are put away.
    lights.forEach { $0.isHidden = false }
    NotificationCenter.default.post(name: NSWindow.didExitFullScreenNotification, object: window)
    resize(window, 1000)
    #expect(drawn.element("Full screen") != nil && drawn.element("Minimise")?.enabled == true)
    #expect(lights.map(\.isHidden) == [true, true, true])
    // Closed there with nothing said of leaving, then shown again as an ordinary window.
    NotificationCenter.default.post(name: NSWindow.didEnterFullScreenNotification, object: window)
    resize(window, 1440)
    #expect(drawn.element("Minimise")?.enabled == false)
    NotificationCenter.default.post(name: NSWindow.didBecomeKeyNotification, object: window)
    resize(window, 1000)
    #expect(drawn.element("Full screen") != nil && drawn.element("Minimise")?.enabled == true)
  }

  /// Each day's name, its all-day items and its hours share their edges, to the grid's own right one, whichever scroll
  /// bars the Mac shows: read from the middle of the name's words, an all-day item's (2 in from its column) and a timed one's (2 in
  /// at the left, 4 at the right).
  @Test func aDaysThreeRowsShareItsEdges() throws {
    let clock = CalendarClock(zone: try #require(TimeZone(identifier: "UTC"))), first = try #require(clock.date("2026-12-06"))
    for (width, count) in [(440, 1), (440, 3), (640, 7), (1440, 7), (1440, 1)] as [(CGFloat, Int)] {
      let items = (0..<count).flatMap { n in
        let day = clock.day(n, after: first)
        return [
          CalendarItem(id: "all\(n)", source: .local, kind: .event, title: "All \(n)", start: day, end: clock.day(1, after: day), allDay: true, date: clock.key(day), endDate: clock.key(clock.day(1, after: day))),
          CalendarItem(id: "at\(n)", source: .local, kind: .event, title: "At \(n)", start: day.addingTimeInterval(9 * 3600), end: day.addingTimeInterval(10 * 3600)),
        ]
      }
      for style in [NSScroller.Style.overlay, .legacy] {
        let name = "\(count) days at \(width), \(style == .legacy ? "legacy" : "overlay") bars"
        let drawn = Drawn(CalendarTimeGrid(days: clock.days(items, from: first, count: count), clock: clock, now: first.addingTimeInterval(-86_400), open: { _ in }), size: CGSize(width: width, height: 600))
        let scroll = try #require(drawn.window.contentView.flatMap(OverlayScrollTests.scrollView))
        scroll.scrollerStyle = style
        scroll.tile()
        drawn.window.contentView?.layoutSubtreeIfNeeded()
        #expect(scroll.contentView.bounds.width == width, "\(name): the hours have \(scroll.contentView.bounds.width)")
        let shown = drawn.elements
        func frame(_ words: String) throws -> CGRect { try #require(shown.first { $0.words.hasPrefix(words) }, "\(name): no \(words), of \(shown.map(\.words))").frame }
        for n in 0..<count {
          let all = try frame("All \(n), "), timed = try frame("At \(n), ")
          let columns = [(all.minX - 2, all.maxX + 2), (timed.minX - 2, timed.maxX + 4)]
          let own = (width - CalendarTimeGrid.gutter) / CGFloat(count), left = CalendarTimeGrid.gutter + own * CGFloat(n)
          if count > 1 {
            let head = try frame(CalendarWords.date(clock.day(n, after: first), clock, weekday: true))
            #expect(abs(head.midX - left - own / 2) <= 1, "\(name): day \(n)'s name is on \(head.midX), not \(left + own / 2)")
          }
          for (from, to) in columns { #expect(abs(from - left) <= 1 && abs(to - left - own) <= 1, "\(name): day \(n) is \(columns), not \(left) to \(left + own)") }
        }
      }
    }
  }
}
