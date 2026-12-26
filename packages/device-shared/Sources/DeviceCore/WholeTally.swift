/// What KOS did on this Mac while Whole screen was on, counted for the bar's line and the note at its end. In memory
/// alone, as the mode is: what stays is in the log.
public struct WholeTally: Equatable, Sendable {
  public private(set) var steps = 0
  /// Steps KOS says would have asked the owner outside the mode.
  public private(set) var skipped = 0
  public private(set) var refused = 0
  /// What the last step was refused, until a step goes through.
  public private(set) var refusal: String?

  public init() {}

  public mutating func did(_ method: CallMethod) {
    guard method.isStep else { return }
    steps += 1
    refusal = nil
  }

  /// A step that failed, or a start: counted when this Mac refused it, not when it only missed.
  public mutating func failed(_ method: CallMethod, _ error: DeviceError) {
    guard method == .sessionBegin ? error.app != nil : method.isStep && Self.isRefusal(error) else { return }
    refused += 1
    refusal = error.app.map { "Refused: \($0)" } ?? "Refused a step"
  }

  private static func isRefusal(_ error: DeviceError) -> Bool {
    [.refused, .hiddenApp, .secureInput].contains(error.code) || [Landing.ownRefusal, MenuPath.appleMenuRefusal, StepWatch.appleMenuOpen].contains(error)
  }

  /// KOS's own count, so no more than a run of steps holds is taken from one call.
  public mutating func wouldHaveAsked(_ steps: Int) {
    skipped += min(max(0, steps), Self.mostAtOnce)
  }

  private static let mostAtOnce = 100

  /// "41 steps · 6 would have asked · 1 refused": what there was none of is left out, but the steps.
  public var words: String {
    [
      steps == 0 ? "No steps" : steps == 1 ? "1 step" : "\(steps) steps",
      skipped > 0 ? "\(skipped) would have asked" : nil,
      refused > 0 ? "\(refused) refused" : nil,
    ].compactMap { $0 }.joined(separator: " · ")
  }
}

extension CallMethod {
  /// Something done on this Mac, as against looked at, asked or said.
  var isStep: Bool {
    switch self {
    case .elementAct, .appOpen, .pointerMove, .pointerClick, .pointerDrag, .pointerScroll, .keysType, .keysPress, .keysSecret: return true
    default: return false
    }
  }
}
