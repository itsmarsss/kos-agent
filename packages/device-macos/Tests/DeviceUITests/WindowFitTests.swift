import AppKit
import DeviceCore
import DeviceKit
import SwiftUI
import Testing

@testable import DeviceUI

/// Where a window opens and how small it goes, and the calendar's bar in other languages' longer words.
@MainActor
@Suite("Windows fit")
struct WindowFitTests {
  private let screen = CGRect(x: 0, y: 60, width: 1440, height: 815)
  private let smallest = CGSize(width: 440, height: 420)

  @Test func aWindowOpensWithinItsScreen() {
    func fit(_ frame: CGRect) -> CGRect { WindowFit.frame(frame, smallest: smallest, in: screen) }
    // One that fits is left where it was.
    let left = CGRect(x: 200, y: 100, width: 1000, height: 700)
    #expect(fit(left) == left)
    // Left on a larger screen, or off this one: brought in, no larger than the screen shows.
    for frame in [CGRect(x: -300, y: -200, width: 490, height: 1200), CGRect(x: 1400, y: 800, width: 2560, height: 1440), CGRect(x: 5000, y: 5000, width: 600, height: 500)] {
      #expect(screen.contains(fit(frame)), "\(fit(frame))")
    }
    // Smaller than it can be read: grown, its top edge kept.
    let grown = fit(CGRect(x: 100, y: 500, width: 200, height: 200))
    #expect(grown.size == smallest && grown.maxY == 700)
  }

  /// The hosting view does not put its own least size over the window's.
  @Test func theWindowKeepsItsSmallest() {
    let window = NSWindow(contentRect: CGRect(x: 0, y: 0, width: 900, height: 700), styleMask: [.titled, .resizable, .fullSizeContentView], backing: .buffered, defer: false)
    window.isReleasedWhenClosed = false
    window.hold(Text("Calendar"), smallest: smallest)
    window.contentView?.layoutSubtreeIfNeeded()
    window.layoutIfNeeded()
    #expect(window.contentMinSize == smallest)
    #expect(window.contentView?.frame.size == CGSize(width: 900, height: 700))
  }

  /// A year's months in languages with longer words: at each width one arrangement, whichever month is shown.
  @Test func theBarInOtherLanguages() throws {
    let zone = try #require(TimeZone(identifier: "UTC"))
    for language in ["en", "de", "fi", "el", "ru", "pt_BR", "ja"] {
      let clock = CalendarClock(zone: zone, locale: Locale(identifier: language))
      for span in [CalendarModel.Span.week, .day] {
        for width in CalendarWidthTests.widths {
          var heights: Set<CGFloat> = []
          for month in 1...12 {
            let day = try #require(clock.date(String(format: "2027-%02d-24", month)))
            let bar = CalendarBar(
              clock: clock, span: span, anchor: day, narrow: width < CalendarView.narrow, loading: true, off: false, controls: WindowControls(), step: { _ in }, today: {}, choose: { _ in }, make: {})
            heights.insert(NSHostingController(rootView: bar).sizeThatFits(in: CGSize(width: width, height: 1000)).height)
            if month == 9, let dir = ProcessInfo.processInfo.environment["KOS_SNAPSHOT_DIR"] {
              let host = NSHostingView(rootView: bar.background(Theme.bg))
              host.frame = CGRect(x: 0, y: 0, width: width, height: heights.max() ?? 52)
              host.appearance = NSAppearance(named: .darkAqua)
              host.layoutSubtreeIfNeeded()
              let rep = try #require(host.bitmapImageRepForCachingDisplay(in: host.bounds))
              host.cacheDisplay(in: host.bounds, to: rep)
              try #require(rep.representation(using: .png, properties: [:])).write(to: URL(fileURLWithPath: dir).appendingPathComponent("bar-\(language)-\(span.rawValue)-\(Int(width)).png"))
            }
          }
          // And drawn: each piece whole and clear of the others, its title not cut.
          let day = try #require(clock.date("2027-09-24"))
          let bar = CalendarBar(
            clock: clock, span: span, anchor: day, narrow: width < CalendarView.narrow, loading: false, off: false, controls: WindowControls(), step: { _ in }, today: {}, choose: { _ in }, make: {})
          let shown = Drawn(bar, size: CGSize(width: width, height: heights.max() ?? 0)).frames
          let titles = [false, true].map { span == .day ? CalendarWords.date(day, clock, weekday: true, short: $0) : CalendarWords.month(day, clock, short: $0) }
          let title = try #require(titles.first { shown[$0] != nil }, "\(language) at \(width): no title, of \(shown.keys.sorted())")
          let room = NSHostingController(rootView: Text(verbatim: title).font(.kos(.title, .semibold))).sizeThatFits(in: CGSize(width: 2000, height: 100)).width
          let pieces = try (["Close", "Minimise", "Full screen", "Before", "Today", "After", "Day", width < CalendarView.narrow ? "3 days" : "Week", "Month", "Agenda", "New"] + [title]).map { ($0, try #require(shown[$0], "\(language) at \(width): no \($0)")) }
          #expect((shown[title]?.width ?? 0) >= room - 1, "\(language) \(span.rawValue) at \(width): \(title) is cut to \(shown[title]?.width ?? 0) of \(room)")
          for (n, (words, frame)) in pieces.enumerated() {
            #expect(frame.minX >= 0 && frame.maxX <= width && frame.minY >= 0 && frame.maxY <= (heights.max() ?? 0), "\(language) at \(width): \(words) runs past the bar")
            for (other, over) in pieces[(n + 1)...] {
              #expect(!frame.insetBy(dx: 0.5, dy: 0.5).intersects(over), "\(language) \(span.rawValue) at \(width): \(words) is over \(other)")
            }
          }
          #expect(heights.count == 1, "\(language) \(span.rawValue) at \(width) goes between \(heights)")
        }
      }
    }
  }

  /// Three days from the one it is on where a week cannot be read, all of them in what was read.
  @Test func aNarrowWeekIsThreeDays() async throws {
    let model = await CalendarRenderTests.calendar(.week)
    let today = model.anchor
    #expect(model.days(narrow: true).map(\.day) == (0..<3).map { model.clock.day($0, after: today) })
    #expect(model.days(narrow: false).count == 7)
    model.step(1, narrow: true)
    #expect(model.anchor == model.clock.day(3, after: today))
    model.step(-1)
    #expect(model.anchor == model.clock.day(-4, after: today))
  }

  @Test func aMonthNamesWhatItsDaysHaveRoomFor() {
    #expect(CalendarMonthGrid.titles(height: 700, most: 3) == 3)
    #expect(CalendarMonthGrid.titles(height: 330, most: 3) == 0)
    #expect((1...2).contains(CalendarMonthGrid.titles(height: 500, most: 3)))
  }
}
