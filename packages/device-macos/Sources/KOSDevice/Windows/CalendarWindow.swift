import AppKit
import DeviceUI
import SwiftUI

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
    let window = NSWindow(
      contentRect: CGRect(origin: .zero, size: CalendarView.size),
      styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView], backing: .buffered, defer: false)
    let controls = WindowControls(
      close: { [weak window] in window?.performClose(nil) }, minimise: { [weak window] in window?.miniaturize(nil) },
      fullScreen: { [weak window] in window?.toggleFullScreen(nil) })
    window.hold(CalendarView(model: model, controls: controls).kosWindowVisibility(), smallest: CalendarView.smallest)
    window.titlebarAppearsTransparent = true
    window.titleVisibility = .hidden
    window.title = "Calendar"
    window.backgroundColor = NSColor(Theme.bg)
    window.hideLights()
    window.isReleasedWhenClosed = false
    window.setFrameAutosaveName(Self.place)
    if !window.setFrameUsingName(Self.place) { window.center() }
    return window
  }
}
