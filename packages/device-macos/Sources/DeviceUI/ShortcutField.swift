import AppKit
import DeviceCore
import SwiftUI

/// The shortcuts the owner sets by pressing them.
enum Shortcut {
  case talk, chat
}

/// A shortcut's button: it says the keys, and a press on it listens for the next combination (TalkKey.recorded:
/// Escape leaves it as it was), with a cross that leaves none. One listens at a time.
struct ShortcutField: View {
  let title: String
  let binding: TalkKey.Binding
  @Binding var recording: Bool
  /// What a key pressed while it listens does.
  let recorded: (UInt16, Modifiers) -> TalkKey.Recorded
  let set: (KeyCombo?) -> Void
  @State private var monitor: Any?

  private var label: String { binding.combo?.label ?? ShortcutButton.none }

  var body: some View {
    HStack(spacing: 6) {
      if recording, binding.combo != nil {
        IconButton(symbol: "xmark", label: "No shortcut") {
          recording = false
          set(nil)
        }
      }
      ShortcutButton(title: title, label: recording ? "Press keys" : label, lit: recording, warn: binding.taken) { recording.toggle() }
    }
    .onChange(of: recording) { listen(recording) }
    .onDisappear {
      listen(false)
      recording = false
    }
  }

  private func listen(_ on: Bool) {
    if let monitor { NSEvent.removeMonitor(monitor) }
    monitor = nil
    guard on else { return }
    monitor = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { event in
      let held = Modifiers(rawValue: UInt64(event.modifierFlags.intersection([.command, .control, .option, .shift]).rawValue))
      switch recorded(event.keyCode, held) {
      case .cancel: recording = false
      case .keep(let combo):
        recording = false
        set(combo)
      case .ignore: break
      }
      // The key is the shortcut's, not the window's.
      return nil
    }
  }
}

/// A shortcut as its button shows it, whatever the press on it opens.
struct ShortcutButton: View {
  static let none = "None"
  let title: String
  let label: String
  var lit = false
  /// It is set and does nothing, as when another app has it.
  var warn = false
  let press: () -> Void

  var body: some View {
    Button(action: press) {
      // KOS for Chrome's .shortcut: every one at least as wide.
      Text(label).foregroundStyle(lit ? Theme.onAccent : warn ? Theme.warn : Theme.text).frame(minWidth: 60)
    }
    .buttonStyle(KOSButtonStyle(lit ? .primary : .secondary))
    .accessibilityLabel(lit ? "Press the keys for \(title)" : "Change \(title)'s shortcut, \(label)")
  }
}
