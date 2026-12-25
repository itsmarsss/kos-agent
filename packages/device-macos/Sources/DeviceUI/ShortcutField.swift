import AppKit
import DeviceCore
import SwiftUI

/// A shortcut the owner sets by pressing it: the button says the keys, a press
/// on it listens for the next combination (TalkKey.recorded: Escape leaves it
/// as it was), and the cross clears it.
struct ShortcutField: View {
  let label: String?
  /// The shortcut is set but does nothing, as when another app has it.
  let warn: Bool
  let set: (KeyCombo?) -> Void
  @State private var recording = false
  @State private var monitor: Any?

  var body: some View {
    HStack(spacing: 6) {
      Button(recording ? "Press keys" : label ?? "None") { recording ? stop() : start() }
        .buttonStyle(KOSButtonStyle(recording ? .primary : .secondary))
        .foregroundStyle(warn && !recording ? Theme.warn : Theme.text)
        .accessibilityLabel(recording ? "Press the keys for the shortcut" : "Shortcut: \(label ?? "none")")
      if label != nil, !recording {
        IconButton(symbol: "xmark", label: "Clear the shortcut") { set(nil) }
      }
    }
    .onDisappear(perform: stop)
  }

  private func start() {
    recording = true
    monitor = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { event in
      let held = Modifiers(rawValue: UInt64(event.modifierFlags.intersection([.command, .control, .option, .shift]).rawValue))
      switch TalkKey.recorded(code: event.keyCode, modifiers: held) {
      case .cancel: stop()
      case .keep(let combo):
        stop()
        set(combo)
      case .ignore: break
      }
      // The key is the shortcut's, not the window's.
      return nil
    }
  }

  private func stop() {
    recording = false
    if let monitor { NSEvent.removeMonitor(monitor) }
    monitor = nil
  }
}
