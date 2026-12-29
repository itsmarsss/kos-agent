import AppKit
import Combine
import DeviceKit
import SwiftUI
import Testing

@testable import PhoneCore
@testable import PhoneUI

/// Where a toast stands on a page: 8 under what heads it.
@MainActor
@Suite("A toast's place")
struct ToastLineTests {
  private func row(_ y: CGFloat, _ height: CGFloat) -> CGRect { CGRect(x: 0, y: y, width: 390, height: height) }

  @Test("under the head, and each row that follows it, one after the other")
  func whatHeadsThePage() {
    let head = row(59, 57)
    func height(_ rows: [CGRect]) -> CGFloat { PageTop.measured(head, Dictionary(uniqueKeysWithValues: rows.map { (UUID(), $0) })).height }
    #expect(height([]) == 57)
    // A search and its filters, whichever was measured first.
    #expect(height([row(172, 44), row(128, 40)]) == 157)
    // Further down the page, they head nothing: the Inbox's, over what was decided.
    #expect(height([row(400, 40), row(444, 44)]) == 57)
    // One that draws nothing is none.
    #expect(height([row(126, 0)]) == 57)
    // Scrolled away in part, and whole.
    #expect(height([row(40, 40), row(84, 44)]) == 69)
    #expect(height([row(-100, 40), row(-56, 44)]) == 57)
  }

  /// The turn of the loop on which a page is measured.
  private func turn() { RunLoop.main.run(until: Date().addingTimeInterval(0.02)) }

  @Test("nowhere until the page is drawn, and then at once under all that heads it")
  func aPageJustOpened() {
    let top = PageTop()
    var said: [CGFloat?] = []
    let watch = top.$height.sink { said.append($0) }
    defer { watch.cancel() }
    top.headed(row(0, 57))
    top.row(UUID(), at: row(69, 40))
    #expect(top.height == nil)
    turn()
    #expect(said == [nil, 109])
  }

  @Test("a row no longer drawn heads nothing, and heads the page again as it comes back")
  func aRowThatCameAndWent() {
    let top = PageTop(), id = UUID()
    top.headed(row(0, 57))
    top.row(id, at: row(57, 52))
    turn()
    #expect(top.height == 109)
    top.row(id, drawn: false)
    turn()
    #expect(top.height == 57)
    top.row(id, drawn: true)
    turn()
    #expect(top.height == 109)
  }

  @Test("a pull to refresh takes the toast down with the rows, and no row from further down")
  func aPull() {
    let top = PageTop(), search = UUID(), later = UUID()
    func rows(down: CGFloat) {
      top.row(search, at: row(69 + down, 40))
      top.row(later, at: row(200 + down, 40))
      turn()
    }
    top.headed(row(0, 57))
    rows(down: 0)
    #expect(top.height == 109)
    rows(down: 100)
    #expect(top.height == 209)
    rows(down: 0)
    #expect(top.height == 109)
  }

  @Test("on the calendar: under its bar, and under the line on its accounts while that says anything")
  func theCalendar() async throws {
    let toasts = Toasts(announce: { _ in })
    toasts.say(.init("Restored Garden"))
    func at(_ phone: Phone) throws -> CGFloat {
      try #require(try frames(["Restored Garden"], toasts: toasts, CalendarScreen(calendar: phone.board.calendar, toasts: toasts))["Restored Garden"]).minY
    }
    let silent = Phone.preview(), telling = await RenderTests().calendarPhone(span: .agenda)
    #expect(silent.board.calendar.standing == nil && telling.board.calendar.standing != nil)
    let bar = try at(silent), line = try at(telling)
    // The head and its hairline, the bar, and 8.
    #expect(abs(bar - (57 + 52 + 8)) < 1)
    #expect(line > bar + 10 + 30)
  }

  /// The frames of what a page over the tabs draws, by what a screen reader calls it, from the page's top.
  private func frames<V: View>(_ words: [String], toasts: Toasts, _ page: V) throws -> [String: CGRect] {
    let size = CGSize(width: 390, height: 700)
    NSApplication.shared.accessibilitySetValue(true, forAttribute: NSAccessibility.Attribute(rawValue: "AXEnhancedUserInterface"))
    let host = NSHostingView(rootView: page.environment(\.toasts, toasts).environment(\._accessibilityReduceMotion, true).frame(width: size.width, height: size.height))
    let window = NSWindow(contentRect: CGRect(origin: .zero, size: size), styleMask: .borderless, backing: .buffered, defer: false)
    window.isReleasedWhenClosed = false
    window.contentView = host
    host.layoutSubtreeIfNeeded()
    RunLoop.main.run(until: Date().addingTimeInterval(0.05))
    let all = window.convertToScreen(host.frame)
    var found: [String: CGRect] = [:]
    func read(_ node: NSObject, _ key: String) -> Any? { node.responds(to: Selector((key))) ? node.value(forKey: key) : nil }
    func walk(_ node: Any) {
      guard let node = node as? NSObject else { return }
      if let said = read(node, "accessibilityLabel") as? String, words.contains(said), found[said] == nil, let frame = (read(node, "accessibilityFrame") as? NSValue)?.rectValue {
        found[said] = CGRect(x: frame.minX - all.minX, y: all.maxY - frame.maxY, width: frame.width, height: frame.height)
      }
      (read(node, "accessibilityChildren") as? [Any])?.forEach(walk)
    }
    host.accessibilityChildren()?.forEach(walk)
    return found
  }

  @Test("as drawn, at the standard text and the largest: clear of the head, the search and the filters", arguments: [1.0, 2.0])
  func asDrawn(scale: Double) throws {
    KOSType.scale = scale
    defer { KOSType.scale = nil }
    let toasts = Toasts(announce: { _ in })
    toasts.say(.init("Restored Garden"))
    let head = PageHead(title: "Garden", detail: "4 beds") { HeaderButton(symbol: "plus", label: "New") {} }
    let plain = try frames(["New", "Restored Garden"], toasts: toasts, PageFrame { head } content: { Color.clear })
    let button = try #require(plain["New"]), under = try #require(plain["Restored Garden"])
    let foot = NSHostingView(rootView: head).fittingSize.height + 1
    #expect(under.minY > button.maxY && abs(under.minY - (foot + 8)) < 1)
    let controls = PageFrame { head } content: {
      VStack(spacing: 4) {
        SearchField(prompt: "Search beds", text: .constant(""))
        FilterChips(options: [(nil, "All"), ("a", "Raised")], selected: nil) { _ in }
        Spacer()
      }
      .padding(.top, 12)
    }
    let filtered = try #require(try frames(["Restored Garden"], toasts: toasts, controls)["Restored Garden"])
    #expect(abs(filtered.minY - (foot + 12 + SearchField.height + 4 + 44 + 8)) < 1.5)
  }
}
