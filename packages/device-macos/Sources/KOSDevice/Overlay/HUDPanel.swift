import AppKit
import Combine
import DeviceUI
import SwiftUI

/// The bar at the top of the screen: KOS is using this Mac, for what, with Take over and Stop.
///
/// A non-activating panel, so pressing its buttons never takes focus from
/// the app KOS is working in. It keeps out of KOS's way: before KOS points
/// anywhere under it, the bar moves to the other edge of the screen. It is
/// as wide as what the bar says now, never wider than the screen's free part:
/// whenever what it says changes, it is fitted again (`SessionBar.frame`),
/// at its leading end, so Stop stays where it is.
@MainActor
final class HUDPanel: NSPanel {
  private let bar: SessionBarModel
  private let visibleFrame: CGRect
  private let host: NSView
  private var fitting: AnyCancellable?
  /// Where the bar's trailing edge was first put: kept, so Stop stays under the pointer that is going to it.
  private var trailing: CGFloat?
  private(set) var atBottom = false

  init(
    screen: NSScreen, task text: String, until: Date, face: FaceLook,
    pause: @escaping () -> Void, resume: @escaping () -> Void, stop: @escaping () -> Void, extend: @escaping () -> Void,
    toggleMute: @escaping () -> Void
  ) {
    visibleFrame = screen.visibleFrame
    bar = SessionBarModel(task: text, until: until, face: face)
    bar.pause = pause
    bar.resume = resume
    bar.stop = stop
    bar.extend = extend
    bar.toggleMute = toggleMute
    let host = FirstClickHost(rootView: SessionBar(model: bar).kosWindowVisibility())
    self.host = host
    super.init(contentRect: CGRect(origin: .zero, size: host.fittingSize), styleMask: [.nonactivatingPanel, .borderless], backing: .buffered, defer: false)
    isFloatingPanel = true
    becomesKeyOnlyIfNeeded = true
    hidesOnDeactivate = false
    isOpaque = false
    backgroundColor = .clear
    hasShadow = false
    isReleasedWhenClosed = false
    level = NSWindow.Level(rawValue: NSWindow.Level.screenSaver.rawValue + 1)
    collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary, .ignoresCycle]
    contentView = host
    place(bottom: false, animated: false)
    // Paused, waiting, a step named, the microphone: each changes what the bar says, and so how wide it is. Fitted
    // once the change has been drawn.
    fitting = bar.objectWillChange.receive(on: DispatchQueue.main).sink { [weak self] in
      guard let self else { return }
      self.place(bottom: self.atBottom, animated: false)
    }
  }

  override var canBecomeKey: Bool { false }
  override var canBecomeMain: Bool { false }

  func setPaused(_ paused: Bool) {
    bar.paused = paused
  }

  func setMic(_ mic: MicState, muteKey: String?) {
    bar.mic = mic
    bar.muteKey = muteKey
  }

  func setUntil(_ until: Date) {
    bar.until = until
  }

  func setStatus(step: String?, waiting: Bool) {
    bar.step = step
    bar.waiting = waiting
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

/// A hosting view that answers the first click, in a panel that never becomes key.
private final class FirstClickHost<Content: View>: NSHostingView<Content> {
  override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
}
