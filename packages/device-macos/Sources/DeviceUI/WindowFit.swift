import AppKit
import SwiftUI

/// A window's place on its screen: never under its smallest, never past the
/// edges of what the screen shows (the menu bar and the Dock left out),
/// whatever was left from another screen.
public enum WindowFit {
  /// `frame` made to fit `visible`: its top edge kept where there is room.
  public static func frame(_ frame: CGRect, smallest: CGSize, in visible: CGRect) -> CGRect {
    let width = min(max(frame.width, smallest.width), visible.width)
    let height = min(max(frame.height, smallest.height), visible.height)
    let x = min(max(frame.minX, visible.minX), visible.maxX - width)
    let y = min(max(frame.maxY - height, visible.minY), visible.maxY - height)
    return CGRect(x: x, y: y, width: width, height: height)
  }
}

extension NSWindow {
  /// Draws `view` at whatever size the owner gives the window, down to `smallest`. The hosting view's own sizing is
  /// off: left on, it sets the window's smallest to the least the view can be squeezed to, over any `minSize`.
  public func hold(_ view: some View, smallest: CGSize) {
    let host = NSHostingView(rootView: view)
    host.sizingOptions = []
    contentView = host
    contentMinSize = smallest
  }

  /// Leaves macOS's lights out: a window here draws its own controls in its head, on the row's middle.
  public func hideLights() {
    for button in [NSWindow.ButtonType.closeButton, .miniaturizeButton, .zoomButton] { standardWindowButton(button)?.isHidden = true }
  }

  /// Fits a window about to open to its screen; one already up is the owner's to place.
  public func fitScreen(smallest: CGSize) {
    guard !isVisible, !isMiniaturized, !styleMask.contains(.fullScreen), let visible = (screen ?? NSScreen.main)?.visibleFrame else { return }
    setFrame(WindowFit.frame(frame, smallest: smallest, in: visible), display: false)
  }
}
