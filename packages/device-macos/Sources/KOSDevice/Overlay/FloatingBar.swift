import AppKit
import SwiftUI

/// A bar floating over every app and space, at the screen's edge. Non-activating, so pressing its buttons never takes
/// focus from the app in front, and the first press counts.
class FloatingBar: NSPanel {
  let host: NSView

  init(_ content: some View) {
    host = FirstClickHost(rootView: content.kosWindowVisibility())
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
  }

  override var canBecomeKey: Bool { false }
  override var canBecomeMain: Bool { false }

  func appear() {
    alphaValue = 0
    orderFrontRegardless()
    fade(to: 1)
  }

  func leave() {
    fade(to: 0) { [self] in orderOut(nil) }
  }
}

/// A hosting view that answers the first click, in a panel that never becomes key.
private final class FirstClickHost<Content: View>: NSHostingView<Content> {
  override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
}
