import DeviceCore
import SwiftUI

/// Whole screen on the home window, as the menu bar's panel has it: its switch, the time it has left, the KOS to pick
/// when several are connected, and Hand back while the owner has the Mac.
struct WholeRow: View {
  let state: WholeState
  let set: (Bool) -> Void
  let choose: (String) -> Void
  let handBack: () -> Void

  private var tone: Color {
    switch state.phase {
    case .off: return Theme.accent
    case .on: return Theme.violet
    case .paused: return Theme.warn
    }
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      HStack(spacing: 12) {
        Tile(WholeState.symbol, tint: tone)
        RowText("Whole screen", state.phase == .paused ? "You have control" : nil)
        Spacer(minLength: 8)
        if let left = state.left {
          Text(left).font(.kos(.small)).monospacedDigit().foregroundStyle(Theme.muted)
        }
        if state.phase == .paused {
          Button("Hand back", action: handBack).buttonStyle(KOSButtonStyle(.secondary, small: true))
        }
        KOSSwitch(isOn: state.phase != .off, tint: Theme.violet, set: set).accessibilityLabel("Whole screen")
      }
      if !state.choices.isEmpty {
        ChipFlow(spacing: 6) {
          ForEach(state.choices) { kos in
            Button("For \(kos.name)") { choose(kos.id) }.buttonStyle(ChipStyle(selected: false))
          }
        }
      }
      if let problem = state.problem {
        Text(problem).font(.kos(.small)).foregroundStyle(Theme.warn).fixedSize(horizontal: false, vertical: true)
      }
    }
  }
}

/// The note that Whole screen ended: what it did, and the log it is written in.
public struct WholeEndedNote: View {
  private let words: String
  private let log: (() -> Void)?
  private let close: () -> Void

  /// `log`: opens it on the dashboard; none when its KOS is gone.
  public init(words: String, log: (() -> Void)?, close: @escaping () -> Void) {
    self.words = words
    self.log = log
    self.close = close
  }

  public var body: some View {
    HStack(spacing: 12) {
      Image(systemName: WholeState.symbol).font(.system(size: 15, weight: .medium)).foregroundStyle(Theme.violet).accessibilityHidden(true)
      VStack(alignment: .leading, spacing: 1) {
        Text("Whole screen ended").font(.kos(.control, .semibold)).foregroundStyle(Theme.text)
        Text(words).font(.kos(.tiny)).monospacedDigit().foregroundStyle(Theme.muted)
      }
      .lineLimit(1)
      Spacer(minLength: 4)
      if let log { Button("Log", action: log).buttonStyle(KOSButtonStyle(.secondary, capsule: true)) }
      IconButton(symbol: "xmark", label: "Close", bare: true, action: close)
    }
    .fixedSize()
    .padding(.leading, 16)
    .padding(.trailing, 10)
    .frame(height: SessionBar.height)
    .floatingBar(Theme.lineStrong, glow: .clear)
  }
}

extension View {
  /// The capsule everything KOS floats over the screen's edge is drawn in: its hairline, its glow, and the clear margin
  /// that holds the glow.
  func floatingBar(_ edge: Color, glow: Color) -> some View {
    background(Theme.panel.opacity(0.96), in: Capsule())
      .overlay(CapsuleEdge().strokeBorder(edge))
      .shadow(color: glow, radius: 12)
      // A dark lift under the glow, so the bar stands off a light page as well as a dark one.
      .shadow(color: .black.opacity(0.18), radius: 4, y: 1)
      .padding(SessionBar.margin)
  }
}
