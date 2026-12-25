import SwiftUI

/// Listening: three bars of the accent that rise and fall, still under Reduce Motion or while not `on`.
/// `compact` is the size of a line of a Mac's text; else a phone's 44 point row's.
public struct ListeningBars: View {
  private let on: Bool
  private let compact: Bool
  @Environment(\.accessibilityReduceMotion) private var still

  public init(on: Bool, compact: Bool = false) {
    self.on = on
    self.compact = compact
  }

  public var body: some View {
    LiveTimeline(.pulse, paused: still || !on) { date in
      let t = date.timeIntervalSinceReferenceDate
      let scale: CGFloat = compact ? 0.7 : 1
      HStack(spacing: 3 * scale) {
        ForEach(0..<3, id: \.self) { i in
          Capsule()
            .fill(Theme.accent)
            .frame(width: 4 * scale, height: Self.height(at: t, bar: i, live: on && !still) * scale)
        }
      }
      .frame(width: 20 * scale, height: 22 * scale)
    }
    .accessibilityHidden(true)
  }

  static func height(at t: Double, bar: Int, live: Bool) -> CGFloat {
    guard live else { return [10, 16, 10][bar] }
    return 6 + 14 * abs(sin(t * 5 + Double(bar) * 1.1))
  }
}
