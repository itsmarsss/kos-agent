import AppKit
import DeviceUI

/// The calendar's window: an ordinary one, resized at will, with the
/// window's controls drawn in the calendar's bar; where it was left and how
/// big is where it opens next, within the screen it is on.
@MainActor
final class CalendarWindow {
  private static let place = "KOSCalendarWindow"
  private let model: CalendarModel
  private lazy var window: NSWindow = makeWindow()

  init(model: CalendarModel) {
    self.model = model
  }

  func show() {
    NSApp.activate(ignoringOtherApps: true)
    window.fitScreen(smallest: CalendarView.smallest)
    window.makeKeyAndOrderFront(nil)
    Task { await model.load() }
  }

  private func makeWindow() -> NSWindow {
    let window = CalendarView.window(model)
    window.setFrameAutosaveName(Self.place)
    if !window.setFrameUsingName(Self.place) { window.center() }
    return window
  }
}
