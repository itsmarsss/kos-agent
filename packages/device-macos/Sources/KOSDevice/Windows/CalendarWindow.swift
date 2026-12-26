import AppKit
import DeviceUI
import SwiftUI

/// The calendar's window: an ordinary one, resized at will, with the
/// system's lights over the calendar's own bar; where it was left and how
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
    let window = NSWindow(
      contentRect: CGRect(origin: .zero, size: CalendarView.size),
      styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView], backing: .buffered, defer: false)
    window.hold(CalendarView(model: model).kosWindowVisibility(), smallest: CalendarView.smallest)
    window.titlebarAppearsTransparent = true
    window.titleVisibility = .hidden
    window.title = "Calendar"
    window.backgroundColor = NSColor(Theme.bg)
    window.isReleasedWhenClosed = false
    window.setFrameAutosaveName(Self.place)
    if !window.setFrameUsingName(Self.place) { window.center() }
    return window
  }
}
