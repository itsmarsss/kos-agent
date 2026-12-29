import DeviceCore
import SwiftUI

/// Listening: the microphone's own level over the last moments (`VoiceBars`), the newest bar at the end; as many of them
/// as there is room for. Flat under Reduce Motion or while not `on`.
struct ListeningBars: View {
  let on: Bool
  /// The bars moved on to a time, the newest first.
  let heights: @MainActor (TimeInterval) -> [Double]
  @Environment(\.accessibilityReduceMotion) private var still

  var body: some View {
    LiveTimeline(.pulse, paused: still || !on) { date in
      let drawn = on && !still ? heights(date.timeIntervalSinceReferenceDate) : Array(repeating: VoiceBars.flat, count: VoiceBars.count)
      ViewThatFits(in: .horizontal) {
        ForEach([VoiceBars.count, 14, 9, 5], id: \.self) { count in
          HStack(spacing: 3) {
            ForEach((0..<count).reversed(), id: \.self) { i in
              Capsule().fill(Theme.accent).frame(width: 3, height: drawn[i])
            }
          }
        }
      }
      .frame(height: VoiceBars.tall)
    }
    .accessibilityHidden(true)
  }
}
