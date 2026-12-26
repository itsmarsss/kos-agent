import Foundation

/// How this Mac makes sure of the owner's hand: Touch ID, or the Mac's password.
@MainActor
public protocol OwnerHandProving {
  /// Asks, and answers whether the owner gave it. `reason` is what the sheet says it is for.
  func prove(_ reason: String) async -> Bool
}

/// One moment, by the clock on the wall and by one nobody can set, which runs on through sleep and never goes back.
public struct Moment: Equatable, Sendable {
  public let date: Date
  public let steady: ContinuousClock.Instant

  public init(date: Date, steady: ContinuousClock.Instant) {
    self.date = date
    self.steady = steady
  }

  public static var now: Moment { Moment(date: Date(), steady: .now) }

  func after(_ seconds: TimeInterval) -> ContinuousClock.Instant { steady.advanced(by: .seconds(seconds)) }
}

/// The owner's hand, proven a moment ago. Only the ask makes one, so nothing KOS sends, no window and no voice can
/// stand in for it.
public struct HandProof: Sendable {
  /// How long a proof is good for: made and used at once, never kept for later.
  static let lifetime: TimeInterval = 5

  let at: Moment

  private init(at: Moment) {
    self.at = at
  }

  @MainActor
  public static func ask(_ hand: OwnerHandProving, reason: String, now: () -> Moment = { .now }) async -> HandProof? {
    await hand.prove(reason) ? HandProof(at: now()) : nil
  }
}

/// Whole screen: the owner's one permission, given beforehand on the Mac, for KOS to use the screen without asking.
///
/// Held in memory alone, by KOS for Mac alone: never written down, so a crash, a restart or a new line finds it off;
/// and turned on by one door, which takes the owner's proven hand. No call of KOS's reaches that door. What KOS says
/// can only turn it off. On is not the same as working: with no turn running it waits, and its time runs, paused or not.
public struct WholeScreen: Equatable, Sendable {
  public static let defaultMinutes = 30

  /// Whether the owner is offered it: not until KOS refuses a yes of its own to what waits on them while it is on
  /// (docs/security.md, Whole screen). Until then no window shows its switch, and the door it opens stays shut.
  public static let offered = false

  public enum Phase: Equatable, Sendable {
    case off, on
    /// The owner has the Mac, until they press Hand back.
    case paused
  }

  /// Why it went off.
  public enum End: String, Sendable {
    /// The owner's Stop, from any surface.
    case owner
    /// Its time ran out.
    case limit
    /// Locked, asleep, the screen saver up, or another user in front.
    case away
    /// Pause KOS on this Mac, or KOS's kill switch.
    case shutOff
    case permission
    /// The line to its KOS dropped, or that KOS was unpaired.
    case line
    case quit

    /// What KOS is told of the session that ends with it.
    public var session: EndReason {
      switch self {
      case .owner, .shutOff: return .owner
      case .limit: return .expired
      case .away: return .away
      case .permission: return .permission
      case .line: return .host
      case .quit: return .quit
      }
    }
  }

  /// What must hold for it to be on, as the Mac stands now.
  public struct Ready: Equatable, Sendable {
    public var unlocked: Bool
    public var permitted: Bool
    /// Pause KOS on this Mac is on.
    public var pausedHere: Bool
    public var lineUp: Bool

    public init(unlocked: Bool, permitted: Bool, pausedHere: Bool, lineUp: Bool) {
      self.unlocked = unlocked
      self.permitted = permitted
      self.pausedHere = pausedHere
      self.lineUp = lineUp
    }

    /// The first thing that does not hold, as what would end it.
    public var lacks: End? {
      if !unlocked { return .away }
      if pausedHere { return .shutOff }
      if !permitted { return .permission }
      return lineUp ? nil : .line
    }
  }

  /// Why it was not turned on.
  public enum Refusal: Error, Equatable, Sendable {
    case notReady(End)
    /// No KOS was chosen for it.
    case noKOS
    /// The proof was given too long ago.
    case oldProof
    /// It is on already, or paused: its time and its KOS are as they are.
    case already
  }

  public private(set) var phase = Phase.off
  /// The one KOS it is for, by its pairing's device id.
  public private(set) var kos: String?
  /// Its end, by the clock nobody can set.
  private var deadline: ContinuousClock.Instant?

  public init() {}

  /// The one way on. `ready` is read again after the proof: the owner may have locked the Mac, or KOS been paused,
  /// while the sheet was up.
  public mutating func turnOn(_ proof: HandProof, for kos: String?, minutes: Int = defaultMinutes, ready: Ready, now: Moment) throws {
    guard phase == .off else { throw Refusal.already }
    guard let kos, !kos.isEmpty else { throw Refusal.noKOS }
    let age = proof.at.steady.duration(to: now.steady)
    guard age >= .zero, age <= .seconds(HandProof.lifetime) else { throw Refusal.oldProof }
    if let lacks = ready.lacks { throw Refusal.notReady(lacks) }
    phase = .on
    self.kos = kos
    deadline = now.after(TimeInterval(max(1, minutes) * 60))
  }

  /// The owner's hand, Take over, or their voice.
  public mutating func pause() {
    if phase == .on { phase = .paused }
  }

  /// Hand back pressed, or their own words typed in this Mac's chat. False when it stays the owner's: words a
  /// microphone heard (`heard`) are never enough, since a room is not the owner's hand.
  @discardableResult
  public mutating func handBack(heard: Bool) -> Bool {
    guard phase == .paused, !heard else { return false }
    phase = .on
    return true
  }

  /// What KOS says of it with `session.end`: the owner's Stop off this Mac, or its kill switch. Its own KOS's word
  /// counts, with a session or none, and all it can do is end it.
  public func ended(by origin: String, stopped: Bool, halted: Bool) -> End? {
    guard phase != .off, kos == origin else { return nil }
    return halted ? .shutOff : stopped ? .owner : nil
  }

  /// Off, whatever it was. True when it was on or paused: what else ends with it is the caller's.
  @discardableResult
  public mutating func end() -> Bool {
    guard phase != .off else { return false }
    self = WholeScreen()
    return true
  }

  /// Why it should end now, if it should: its time is out, or something it needs is gone. Paused does not stop the clock.
  public func over(_ now: Moment, ready: Ready) -> End? {
    guard phase != .off else { return nil }
    return isOut(now) ? .limit : ready.lacks
  }

  /// Whether its time is out: asked at each step, not left to a timer a napping app may hold up.
  public func isOut(_ now: Moment) -> Bool {
    deadline.map { now.steady >= $0 } ?? false
  }

  /// When it ends, on the wall's clock as it stands; none while it is off.
  public func until(_ now: Moment) -> Date? {
    deadline.map { now.date.addingTimeInterval(now.steady.duration(to: $0) / .seconds(1)) }
  }

  /// The owner gave it more time: its new end.
  public mutating func extend(now: Moment) -> Date? {
    guard let deadline, !isOut(now) else { return nil }
    self.deadline = min(deadline.advanced(by: .seconds(Sessions.extension_)), now.after(Sessions.furthest))
    return until(now)
  }

  // MARK: What it does for a session

  /// Whether a session of `kos`'s owner's own turn is in it, paused or not.
  public func covers(_ kos: String?, turn: TurnKind?) -> Bool {
    phase != .off && kos != nil && kos == self.kos && turn == .owner
  }

  /// How a session asked for while it stands begins.
  public enum Start: Equatable, Sendable {
    /// It is off, and has no say.
    case asEver
    case allowed(until: Date)
    case refused(DeviceError)
  }

  /// On, only its own KOS's own chats start: anything else would work on this Mac behind a border that says otherwise.
  /// Paused, nothing starts, whatever it stands on.
  public func start(for kos: String, turn: TurnKind?, now: Moment) -> Start {
    guard phase != .off, let until = until(now) else { return .asEver }
    guard phase == .on else { return .refused(DeviceError(.refused, "The owner has control of this Mac. KOS starts again once they press Hand back there.")) }
    guard !isOut(now) else { return .refused(DeviceError(.refused, "Whole screen's time is up. Ask again.")) }
    guard kos == self.kos, turn == .owner else {
      return .refused(DeviceError(.refused, "Whole screen is on for the owner's own turns with one KOS. Nothing else uses this Mac until it is off."))
    }
    return .allowed(until: until)
  }
}

/// Whose turn a session is asked in, as KOS says it: the owner's own, at the time, or any other (a schedule, a guest,
/// a dispatch, another program's job). A KOS from before Whole screen says neither, which is not the owner's.
public enum TurnKind: String, Decodable, Equatable, Sendable {
  case owner, other

  /// A word this Mac does not know is not the owner's turn.
  public init(from decoder: Decoder) throws {
    self = Self(rawValue: try decoder.singleValueContainer().decode(String.self)) ?? .other
  }
}
