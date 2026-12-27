import Foundation

/// The listening bars, as the web's `voicebars.ts` has them: the microphone's own level as it was over the last moments,
/// a bar for each step, the newest first. Both are held to `packages/shared/fixtures/composer.json`, `bars`.
public struct VoiceBars: Sendable {
  public static let count = 20
  public static let step: TimeInterval = 0.06
  public static let flat = 3.0
  public static let tall = 20.0
  static let quietDb = -52.0
  static let loudDb = -18.0
  static let up = 0.7
  static let down = 0.25

  private var levels = Array(repeating: 0.0, count: count)
  private var at: TimeInterval?

  public init() {}

  /// How loud a moment was, 0 to 1, from the root mean square of its samples.
  public static func level(rms: Double) -> Double {
    guard rms > 0 else { return 0 }
    return min(1, max(0, (20 * log10(rms) - quietDb) / (loudDb - quietDb)))
  }

  /// Moves the levels on to `now`, `rms` being the level then: up at once with the voice, down more slowly after it.
  public mutating func move(to now: TimeInterval, rms: Double) {
    let from = at ?? now - Self.step
    // A hair more, so a step told by a clock's rounding is one.
    var steps = Int(((now - from) / Self.step + 0.001).rounded(.down))
    guard steps > 0 else { return at = from }
    at = from + Double(steps) * Self.step
    let level = Self.level(rms: rms)
    // Longer than all of them unseen: nothing is known of what was missed.
    if steps > Self.count {
      levels = Array(repeating: 0, count: Self.count)
      steps = 1
    }
    for _ in 0..<steps {
      let last = levels[0]
      levels.removeLast()
      levels.insert(last + (level - last) * (level > last ? Self.up : Self.down), at: 0)
    }
  }

  /// The bars' heights, the newest first.
  public var heights: [Double] { levels.map { Self.flat + (Self.tall - Self.flat) * $0 } }
}
