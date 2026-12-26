import AppKit

/// Whole screen's border on one display: there for as long as the mode is on, a session or none.
@MainActor
final class WholeBorder {
  private let window: OverlayWindow
  private let border: GlowBorder

  init(screen: NSScreen) {
    window = OverlayWindow(frame: screen.frame)
    let view = NSView(frame: CGRect(origin: .zero, size: screen.frame.size))
    view.wantsLayer = true
    window.contentView = view
    border = GlowBorder(topCornerRadius: ScreenOverlay.cornerRadius(of: screen.displayID), look: .whole)
    border.frame = view.bounds
    border.layoutIfNeeded()
    view.layer?.addSublayer(border)
    window.alphaValue = 0
    window.orderFrontRegardless()
    window.fade(to: 1)
  }

  func setPaused(_ paused: Bool) {
    border.setPaused(paused)
  }

  func leave() {
    window.fade(to: 0) { [window] in window.orderOut(nil) }
  }
}
