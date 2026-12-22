import AppKit
import DeviceUI
import SwiftUI

/// The chat window: floating over the owner's apps, dragged anywhere by its
/// background, and never taking the front from the app the owner is in, so
/// "this" stays that app. A panel that can be typed in without activating
/// KOS for Mac; where it was left is where it opens next.
@MainActor
final class ChatWindow: NSPanel {
  private static let place = "KOSChatWindow"
  /// The window took the keyboard: what the owner selected is read again.
  var onKey: (() -> Void)?
  /// The window gave the keyboard up, to another app the owner may select in.
  var onResign: (() -> Void)?
  /// The window left the screen, however it did: nothing listens behind a window that is not there.
  var onHide: (() -> Void)?

  init(model: ChatModel, voice: VoiceModel) {
    super.init(
      contentRect: NSRect(origin: .zero, size: ChatView.size),
      styleMask: [.nonactivatingPanel, .titled, .closable, .resizable, .fullSizeContentView],
      backing: .buffered, defer: false)
    titleVisibility = .hidden
    titlebarAppearsTransparent = true
    for button in [NSWindow.ButtonType.closeButton, .miniaturizeButton, .zoomButton] { standardWindowButton(button)?.isHidden = true }
    isMovableByWindowBackground = true
    isFloatingPanel = true
    level = .floating
    collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
    hidesOnDeactivate = false
    becomesKeyOnlyIfNeeded = false
    isReleasedWhenClosed = false
    backgroundColor = NSColor(Theme.bg)
    contentView = NSHostingView(rootView: ChatView(model: model, voice: voice).kosWindowVisibility())
    minSize = ChatView.smallest
    setFrameAutosaveName(Self.place)
    if !setFrameUsingName(Self.place), let screen = NSScreen.main {
      // The first time: the top right of the screen, out of the way of what the owner is doing.
      let area = screen.visibleFrame
      setFrameOrigin(NSPoint(x: area.maxX - frame.width - 24, y: area.maxY - frame.height - 24))
    }
  }

  override var canBecomeKey: Bool { true }

  override func becomeKey() {
    super.becomeKey()
    onKey?()
  }

  override func resignKey() {
    super.resignKey()
    onResign?()
  }

  override func orderOut(_ sender: Any?) {
    super.orderOut(sender)
    onHide?()
  }

  override func close() {
    super.close()
    onHide?()
  }

  override func miniaturize(_ sender: Any?) {
    super.miniaturize(sender)
    onHide?()
  }

  func present() {
    orderFrontRegardless()
    makeKey()
  }
}
