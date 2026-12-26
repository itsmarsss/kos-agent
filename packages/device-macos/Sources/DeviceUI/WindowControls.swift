import AppKit
import DeviceKit
import SwiftUI

/// What a window does when the controls drawn in its head are pressed, and whether it is in full screen, where it is
/// left rather than entered and cannot be minimised. With no window, a drawing's, they do nothing.
@MainActor
public final class WindowControls: NSObject, ObservableObject {
  @Published private(set) var full = false
  private weak var window: NSWindow?

  public init(_ window: NSWindow? = nil) {
    self.window = window
    super.init()
    guard let window else { return }
    let center = NotificationCenter.default
    center.addObserver(self, selector: #selector(entered), name: NSWindow.didEnterFullScreenNotification, object: window)
    center.addObserver(self, selector: #selector(left), name: NSWindow.didExitFullScreenNotification, object: window)
    // Closed while in full screen it may never be told it left: read again whenever it is shown.
    center.addObserver(self, selector: #selector(shown), name: NSWindow.didBecomeKeyNotification, object: window)
  }

  func close() { window?.performClose(nil) }
  func minimise() { window?.miniaturize(nil) }
  func fullScreen() { window?.toggleFullScreen(nil) }

  @objc private func entered() { full = true }

  @objc private func shown() {
    if window?.styleMask.contains(.fullScreen) == true { entered() } else if full { left() }
  }

  @objc private func left() {
    full = false
    // macOS may put its own back with the title bar.
    window?.hideLights()
  }
}

extension CalendarView {
  /// The calendar's window: resized at will down to `smallest`, its controls the bar's own. macOS makes a window full
  /// screen only when it says it may be, and never by itself for an app with no Dock icon.
  public static func window(_ model: CalendarModel) -> NSWindow {
    let window = NSWindow(
      contentRect: CGRect(origin: .zero, size: size),
      styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView], backing: .buffered, defer: false)
    window.hold(CalendarView(model: model, controls: WindowControls(window)).kosWindowVisibility(), smallest: smallest)
    window.collectionBehavior = [.fullScreenPrimary]
    window.titlebarAppearsTransparent = true
    window.titleVisibility = .hidden
    window.title = "Calendar"
    window.backgroundColor = NSColor(Theme.bg)
    window.hideLights()
    window.isReleasedWhenClosed = false
    return window
  }
}
