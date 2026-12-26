import DeviceCore
import DeviceKit
import Foundation

/// Whole screen's switch as this Mac's own windows draw it: where the mode stands, and what a press of it is waiting on.
public struct WholeState: Equatable {
  /// One KOS it can be turned on for.
  public struct Choice: Equatable, Identifiable {
    public let id: String
    public let name: String

    public init(id: String, name: String) {
      self.id = id
      self.name = name
    }
  }

  /// Four corners round the screen.
  public static let symbol = "viewfinder"

  public var phase = WholeScreen.Phase.off
  /// "28 min", while it is on.
  public var left: String?
  /// Several KOS are connected and it is being turned on: which one it is for.
  public var choices: [Choice] = []
  /// Why it did not turn on.
  public var problem: String?

  public init(phase: WholeScreen.Phase = .off, left: String? = nil, choices: [Choice] = [], problem: String? = nil) {
    self.phase = phase
    self.left = left
    self.choices = choices
    self.problem = problem
  }
}

/// What a press of Whole screen's switch does, from the menu bar's panel or the home window: off at once; on for the
/// one KOS connected, or the one picked of several, once the owner has given their hand. What it lacks is said before
/// they are asked for that. The app fills in how each is done.
@MainActor
public final class WholeSwitch {
  /// The KOS whose lines are up.
  public var connected: () -> [WholeState.Choice] = { [] }
  /// The first thing that does not hold for turning it on.
  public var lacks: (_ kos: String) -> WholeScreen.End? = { _ in nil }
  /// The stop key it would have, where another app holds that: the owner would lean on a key that does nothing.
  public var stopKeyTaken: () -> StopKey? = { nil }
  /// Asks for the owner's hand and turns it on (DeviceController.turnOnWhole).
  public var turnOn: (_ kos: String) async throws -> Void = { _ in }
  /// The owner's Stop.
  public var turnOff: () -> Void = {}
  /// Where the mode stands, and its end.
  public var stands: () -> (phase: WholeScreen.Phase, until: Date?) = { (.off, nil) }
  public var changed: () -> Void = {}

  /// The owner is being asked for their hand: one sheet at a time.
  public private(set) var asking = false
  private var choosing = false
  private var problem: String?
  private let offered: Bool

  public init(offered: Bool = WholeScreen.offered) {
    self.offered = offered
  }

  /// None while the mode is not offered: no window then has the switch.
  public func state(now: Date = Date()) -> WholeState? {
    guard offered else { return nil }
    let (phase, until) = stands()
    return WholeState(
      phase: phase, left: until.map { minutesWords(max(1, Int(($0.timeIntervalSince(now) / 60).rounded(.up)))) },
      choices: phase == .off && choosing ? connected() : [], problem: phase == .off ? problem : nil)
  }

  public func press(on: Bool) {
    guard offered, !asking else { return }
    let wasChoosing = choosing
    putAway()
    guard on else { return turnOff() }
    let kos = connected()
    switch kos.count {
    case 0: problem = Self.words(.line)
    case 1: start(kos[0].id)
    // Pressed again, the choice is put away.
    default: choosing = !wasChoosing
    }
    changed()
  }

  public func choose(_ kos: String) {
    guard offered, !asking, connected().contains(where: { $0.id == kos }) else { return }
    putAway()
    start(kos)
    changed()
  }

  /// The window it was pressed in has closed: nothing half done is there when it opens again.
  public func putAway() {
    choosing = false
    problem = nil
  }

  private func start(_ kos: String) {
    if let lacks = lacks(kos) { return problem = Self.words(lacks) }
    if let key = stopKeyTaken() { return problem = "\(key.label) is taken: pick another stop key" }
    asking = true
    Task {
      do {
        try await turnOn(kos)
      } catch let refusal as WholeScreen.Refusal {
        problem = Self.words(refusal)
      } catch {
        problem = error.localizedDescription
      }
      asking = false
      changed()
    }
  }

  private static func words(_ refusal: WholeScreen.Refusal) -> String? {
    switch refusal {
    case .notReady(let lacks): return words(lacks)
    case .noKOS: return words(.line)
    case .oldProof: return "That took too long. Try again."
    case .already: return nil
    }
  }

  private static func words(_ lacks: WholeScreen.End) -> String {
    switch lacks {
    case .line: return "KOS is not connected"
    case .permission: return "Needs Screen Recording and Accessibility"
    case .shutOff: return "KOS is paused on this Mac"
    case .away: return "This Mac was locked or asleep"
    case .owner, .limit, .quit: return "Not turned on"
    }
  }
}
