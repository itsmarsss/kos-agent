import DeviceCore

/// Where in a step KOS's hands are, as they ask whether to go on.
public enum StepBeat: Equatable, Sendable {
  /// About to post keys: a run of characters, or a combination.
  case keys(KeyCombo?)
  /// The pointer is on its way, or turning a wheel.
  case passing
  /// About to press or let go of a button.
  case pressing
}

/// The Mac as it stands, read for each beat of a step.
@MainActor
public protocol StepEyes: AnyObject {
  func keys() -> KeyScene
  /// `pressing`: about to press there, when more is read than on the way.
  func pointer(at points: [Point], pressing: Bool) -> PointerScene
}

/// One step of KOS's in Whole screen, checked at every beat against what it began on (StepWatch).
@MainActor
public final class StepGuard {
  private let eyes: StepEyes
  private var watch: StepWatch
  private var points: [Point] = []
  /// The keys only move on from a field KOS typed a secret into.
  public var movesOn = false

  public init(_ reach: AppReach, eyes: StepEyes) {
    self.watch = StepWatch(reach)
    self.eyes = eyes
  }

  /// The points a pointer's act presses or lets go at.
  public func aim(_ points: [Point]) {
    self.points = points
    watch.aimed()
  }

  public func hold(_ beat: StepBeat) throws {
    switch beat {
    case .keys(let combo): try watch.keys(eyes.keys(), closes: combo.map(Self.closes) ?? false, secureAllowed: movesOn)
    case .passing: try watch.pointer(eyes.pointer(at: points, pressing: false))
    case .pressing: try watch.pointer(eyes.pointer(at: points, pressing: true))
    }
  }

  /// Escape, on its own.
  private static func closes(_ combo: KeyCombo) -> Bool {
    combo.code == 53 && combo.modifiers.subtracting([.function, .numericPad]).isEmpty
  }
}
