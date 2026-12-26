import SwiftUI

/// Listening: a row of the accent's bars that rise and fall, still under Reduce Motion or while not `on`; as many of
/// them as there is room for.
public struct ListeningBars: View {
  private let on: Bool
  @Environment(\.accessibilityReduceMotion) private var still

  public init(on: Bool) {
    self.on = on
  }

  /// Each bar at its tallest: a voice's shape, quiet at both ends.
  private static let shape: [CGFloat] = [5, 8, 12, 7, 15, 10, 19, 11, 14, 8, 17, 12, 20, 9, 13, 7, 14, 10, 8, 5]
  static let height: CGFloat = 20

  public var body: some View {
    LiveTimeline(.pulse, paused: still || !on) { date in
      ViewThatFits(in: .horizontal) {
        ForEach([20, 14, 9, 5], id: \.self) { count in
          HStack(spacing: 3) {
            ForEach(0..<count, id: \.self) { i in
              Capsule().fill(Theme.accent).frame(width: 3, height: Self.height(at: date.timeIntervalSinceReferenceDate, bar: i, live: on && !still))
            }
          }
        }
      }
      .frame(height: Self.height)
    }
    .accessibilityHidden(true)
  }

  static func height(at t: Double, bar: Int, live: Bool) -> CGFloat {
    let most = shape[bar % shape.count]
    return live ? max(4, most * (0.35 + 0.65 * abs(sin(t * 5 + Double(bar) * 1.1)))) : most
  }
}
