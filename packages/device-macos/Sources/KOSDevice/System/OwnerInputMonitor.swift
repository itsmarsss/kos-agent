import AppKit
import DeviceCore
import DeviceUI

/// Notices the owner's own hand on the mouse or keyboard while KOS has the computer.
///
/// Events KOS posted are recognised by the injector and ignored. A click or
/// a key from anyone else is the owner taking over, at once. The pointer has
/// to travel as far as a deliberate move does first: a nudge, or a hand
/// coming off the trackpad, paused the very first live session a moment
/// after Allow. A scroll is reading along, not taking over, unless the owner
/// chose any move; it still moves what KOS last saw, so it is told
/// (`onOwnerScroll`) and KOS looks again before it acts. For a few seconds after the owner hands control over
/// (Allow, Hand back) the pointer is not watched at all. What takes over is
/// the owner's choice (`Takeover`). Escape twice within a second is their
/// Stop, and the keys they talk and mute with are KOS for Mac's own, not their hand.
@MainActor
final class OwnerInputMonitor {
  private static let travelWindow: TimeInterval = 0.5

  private var takeover = Takeover.standard

  private var monitors: [Any] = []
  private var graceUntil = Date.distantPast
  private var travelled: CGFloat = 0
  private var travelStarted = Date.distantPast
  private var escapes = DoubleEscape()

  /// The owner's own hand, by what it was: a takeover, and while paused what tells an answer from work.
  var onOwnerInput: ((OwnerHand.Kind) -> Void)?
  /// The owner scrolled without taking over.
  var onOwnerScroll: (() -> Void)?
  /// Escape, twice in a row: the owner's Stop.
  var onDoubleEscape: (() -> Void)?
  /// Whether an event is KOS's own, posted by the injector.
  var isFromKOS: (CGEvent) -> Bool = { _ in false }
  /// The key held to talk and the one that mutes, which are for KOS and take nothing over.
  var voiceKeys: () -> [KeyCombo] = { [] }
  /// Whether the pointer is over one of KOS for Mac's own windows that takes it, and whether one has the keyboard:
  /// input there is the owner talking to KOS, never a takeover (`OwnerHand`).
  var overOwnWindow: () -> Bool = { false }
  var ownHasKeyboard: () -> Bool = { false }

  func start(grace: TimeInterval, takeover: Takeover) {
    stop()
    self.takeover = takeover
    ignorePointer(for: grace)
    let mask: NSEvent.EventTypeMask = [
      .mouseMoved, .leftMouseDown, .rightMouseDown, .otherMouseDown,
      .leftMouseDragged, .rightMouseDragged, .scrollWheel, .keyDown,
    ]
    if let monitor = NSEvent.addGlobalMonitorForEvents(matching: mask, handler: { [weak self] event in
      MainActor.assumeIsolated { self?.handle(event) }
    }) {
      monitors.append(monitor)
    }
  }

  func stop() {
    monitors.forEach(NSEvent.removeMonitor)
    monitors.removeAll()
  }

  /// After the owner gives control back, their hand is still leaving the trackpad.
  func ignorePointer(for seconds: TimeInterval) {
    graceUntil = Date().addingTimeInterval(seconds)
    travelled = 0
  }

  private func handle(_ event: NSEvent) {
    if let raw = event.cgEvent, isFromKOS(raw) { return }
    let kind: OwnerHand.Kind
    switch event.type {
    case .scrollWheel: kind = .scroll
    case .mouseMoved, .leftMouseDragged, .rightMouseDragged: kind = .move
    case .keyDown: kind = .key
    default: kind = .click
    }
    guard OwnerHand.takesOver(kind, overOwnWindow: overOwnWindow(), ownHasKeyboard: ownHasKeyboard()) else { return }
    switch event.type {
    case .scrollWheel:
      if takeover.scrollTakesOver { onOwnerInput?(kind) } else { onOwnerScroll?() }
    case .mouseMoved, .leftMouseDragged, .rightMouseDragged:
      guard let travel = takeover.travel else { return }
      let now = Date()
      guard now >= graceUntil else { return }
      if now.timeIntervalSince(travelStarted) > Self.travelWindow {
        travelStarted = now
        travelled = 0
      }
      travelled += hypot(event.deltaX, event.deltaY)
      if travelled >= travel { onOwnerInput?(kind) }
    case .keyDown:
      // The voice's keys are the owner speaking, or muting, not taking over, only while they are KOS's own: one another app has is a key like any other.
      if voiceKeys().contains(where: { event.keyCode == $0.code && Self.held(event) == $0.modifiers }) { return }
      if escapes.pressed(escape: event.keyCode == Self.escape, at: Date()) { onDoubleEscape?() } else { onOwnerInput?(kind) }
    default:
      onOwnerInput?(kind)
    }
  }

  /// A key typed to one of KOS for Mac's own windows, which the watch over other apps never hears: no takeover,
  /// but Escape twice is still the owner's Stop.
  func ownKey(_ event: NSEvent) {
    if escapes.pressed(escape: event.keyCode == Self.escape, at: Date()) { onDoubleEscape?() }
  }

  private static let escape: UInt16 = 53

  /// The modifier keys held with a key, as DeviceCore names them: AppKit's flags are the same bits.
  private static func held(_ event: NSEvent) -> Modifiers {
    Modifiers(rawValue: UInt64(event.modifierFlags.intersection([.command, .control, .option, .shift]).rawValue))
  }
}
