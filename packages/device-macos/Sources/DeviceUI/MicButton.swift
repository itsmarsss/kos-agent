import SwiftUI

/// The microphone's one mute button, in the session's bar and the chat window: the symbol and the colour say where
/// it stands, and a press mutes it or unmutes it.
struct MicButton: View {
  let mic: MicState
  /// The key that does the same, while KOS for Mac holds it.
  var key: String?
  let toggle: () -> Void

  private var tint: Color {
    switch mic {
    case .off, .live: Theme.accent
    case .reconnecting: Theme.warn
    case .muted: Theme.danger
    }
  }

  var label: String { mic == .muted ? "Unmute" : "Mute" }
  var help: String { [label, key].compactMap { $0 }.joined(separator: " ") }

  var body: some View {
    IconButton(symbol: mic.symbol, label: label, help: help, tint: tint, lit: true, action: toggle)
      .accessibilityValue(mic.says)
  }
}
