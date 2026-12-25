import DeviceCore
import SwiftUI

/// The microphone's one mute button, in the session's bar and the chat window: the symbol and the colour say where
/// it stands, and a press mutes it or unmutes it.
struct MicButton: View {
  let mic: MicState
  let toggle: () -> Void

  private var tint: Color {
    switch mic {
    case .off, .live: Theme.accent
    case .reconnecting: Theme.warn
    case .muted: Theme.danger
    }
  }

  var label: String { mic == .muted ? "Unmute" : "Mute" }
  /// What it does with the key that does the same.
  var help: String { [label, OwnKeys.mute.label].compactMap { $0 }.joined(separator: " ") }

  var body: some View {
    IconButton(symbol: mic.symbol, label: label, help: help, tint: tint, lit: true, action: toggle)
      .accessibilityValue(mic.says)
  }
}
