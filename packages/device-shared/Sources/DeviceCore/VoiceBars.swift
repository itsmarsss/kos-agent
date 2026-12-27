import Foundation

/// The listening bars, as the web's `voicebars.ts` has them: the microphone's own level as it was over the last moments,
/// a bar for each step, the newest first, each as high as its moment lies between the room and the top of the voice in
/// it. Both are held to `packages/shared/fixtures/composer.json`, `bars`, which says what each number means.
public struct VoiceBars: Sendable {
  public static let count = 20
  public static let step: TimeInterval = 0.05
  public static let flat = 3.0
  public static let tall = 20.0
  static let up = 0.8
  static let down = 0.6
  static let floorDb = -54.0
  static let roomDb = -46.0
  static let roomUp = 0.01
  static let roomDown = 0.3
  static let gateDb = 5.0
  static let nearDb = 10.0
  static let rangeDb = 24.0
  static let headDb = 2.0
  static let voiceUp = 0.5
  static let voiceDown = 0.02

  private var levels = Array(repeating: 0.0, count: count)
  private var at: TimeInterval?
  /// How loud the room is with nobody speaking, in dB.
  private var room = roomDb
  /// Where a bar is full, in dB: just over the loudest of the voice.
  private var top = roomDb + gateDb + nearDb

  public init() {}

  /// Moves the levels on to `now`, `rms` being the level then: up at once with the voice, down nearly as fast after it.
  public mutating func move(to now: TimeInterval, rms: Double) {
    // A clock set back: from there on.
    let from = min(at ?? now - Self.step, now)
    // A hair more, so a step told by a clock's rounding is one.
    var steps = Int(((now - from) / Self.step + 0.001).rounded(.down))
    at = from + Double(steps) * Self.step
    // Longer than all of them unseen: nothing is known of what was missed.
    if steps > Self.count {
      levels = Array(repeating: 0, count: Self.count)
      steps = 1
    }
    for _ in 0..<steps {
      let level = share(rms)
      let last = levels[0]
      levels.removeLast()
      levels.insert(last + (level - last) * (level > last ? Self.up : Self.down), at: 0)
    }
  }

  /// The bars' heights, the newest first.
  public var heights: [Double] { levels.map { Self.flat + (Self.tall - Self.flat) * $0 } }

  /// How loud a step was, 0 to 1, from the root mean square of its samples; the room and the voice's top follow it.
  private mutating func share(_ rms: Double) -> Double {
    let db = rms > 0 ? max(Self.floorDb, 20 * log10(rms)) : Self.floorDb
    room += (db - room) * (db < room ? Self.roomDown : Self.roomUp)
    let gate = room + Self.gateDb
    let full = db + Self.headDb
    if db > gate { top += (full - top) * (full > top ? Self.voiceUp : Self.voiceDown) }
    top = max(top, gate + Self.nearDb)
    let low = max(gate, top - Self.rangeDb)
    return min(1, max(0, (db - low) / (top - low)))
  }
}
