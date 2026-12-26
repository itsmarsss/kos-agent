import AppKit
import Combine
import DeviceUI
import SwiftUI

/// The bar at the top of the screen: KOS is using this Mac, for what, with Take over and Stop.
///
/// It keeps out of KOS's way: before KOS points
/// anywhere under it, the bar moves to the other edge of the screen. It is
/// as wide as what the bar says now, never wider than the screen's free part:
/// whenever what it says changes, it is fitted again (`SessionBar.frame`),
/// at its leading end, so Stop stays where it is.
@MainActor
final class HUDPanel: FloatingBar {
  let bar: SessionBarModel
  let display: CGDirectDisplayID
  private let visibleFrame: CGRect
  private var fitting: AnyCancellable?
  /// Where the bar's trailing edge was first put: kept, so Stop stays under the pointer that is going to it.
  private var trailing: CGFloat?
  private(set) var atBottom = false

  init(screen: NSScreen, bar: SessionBarModel) {
    self.bar = bar
    display = screen.displayID
    visibleFrame = screen.visibleFrame
    super.init(SessionBar(model: bar))
    place(bottom: false, animated: false)
    // Paused, waiting, a step named, the microphone: each changes what the bar says, and so how wide it is. Fitted
    // once the change has been drawn.
    fitting = bar.objectWillChange.receive(on: DispatchQueue.main).sink { [weak self] in
      guard let self else { return }
      self.place(bottom: self.atBottom, animated: false)
    }
  }

  /// Moves to the other edge when `global` (top-left origin) falls under the bar or near it.
  /// True when it moved, so the caller can let the move land before pointing there.
  func dodge(_ global: CGPoint) -> Bool {
    let mine = Displays.cocoa(frame).insetBy(dx: -12, dy: -12)
    guard mine.contains(global) else { return false }
    place(bottom: !atBottom, animated: true)
    return true
  }

  private func place(bottom: Bool, animated: Bool) {
    atBottom = bottom
    // The bar's own padding keeps it, and its glow, off the screen's edge.
    let frame = SessionBar.frame(ideal: host.fittingSize, visible: visibleFrame, bottom: bottom, trailing: trailing)
    trailing = trailing ?? frame.maxX
    setFrame(frame, display: true, animate: animated)
  }
}
