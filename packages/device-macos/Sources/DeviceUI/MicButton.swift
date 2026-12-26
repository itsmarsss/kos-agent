import SwiftUI

/// The microphone's one mute button, in the session's bar: the symbol and the colour say where
/// it stands, and a press mutes it or unmutes it.
struct MicButton: View {
  let mic: MicState
  /// The key that does the same, while KOS for Mac holds it.
  var key: String?
  let toggle: () -> Void

  var help: String { [mic.press, key].compactMap { $0 }.joined(separator: " ") }

  var body: some View {
    IconButton(symbol: mic.symbol, label: mic.press, help: help, tint: mic.tone, lit: true, action: toggle)
      .accessibilityValue(mic.says)
  }
}
