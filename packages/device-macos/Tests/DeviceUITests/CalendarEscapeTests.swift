import AppKit
import SwiftUI
import Testing

@testable import DeviceKit
@testable import DeviceUI

/// Escape over the Repeats menu closes the menu, and never the event being written under it.
@MainActor
@Suite("Escape in the calendar")
struct CalendarEscapeTests {
  @Test func escapeClosesTheMenuBeforeTheEvent() async throws {
    let drawn = Drawn(CalendarView(model: await CalendarRenderTests.calendar(.week)), size: CalendarView.size)
    let host = try #require(drawn.window.contentView)
    func settle() {
      for _ in 0..<10 {
        RunLoop.main.run(until: Date().addingTimeInterval(0.05))
        host.layoutSubtreeIfNeeded()
      }
    }
    // As the key comes with nothing holding the keyboard: every button that claims it is asked, the first wins.
    func escape() throws {
      let key = try #require(NSEvent.keyEvent(
        with: .keyDown, location: .zero, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: drawn.window.windowNumber,
        context: nil, characters: "\u{1b}", charactersIgnoringModifiers: "\u{1b}", isARepeat: false, keyCode: 53))
      _ = drawn.window.performKeyEquivalent(with: key)
      settle()
    }
    settle()
    try #require(drawn.element("New")).press()
    settle()
    // The field's own button, not the words over it.
    for element in drawn.elements where element.words == "Repeats" { element.press() }
    settle()
    #expect(drawn.element("Custom…") != nil, "the menu is not open, of \(drawn.frames.keys.sorted())")
    try escape()
    #expect(drawn.element("Custom…") == nil && drawn.element("Close the event") != nil)
    try escape()
    #expect(drawn.element("Close the event") == nil)
  }
}
