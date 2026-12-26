import Foundation

/// The session there is on this Mac and Whole screen over it, with the rules that join them: what may start, what a
/// step may do, what the owner's hand reaches and what the border says are each read off both, in one place.
///
/// While the mode is on only its own KOS's own chats start; while the owner has the Mac nothing does, and nothing
/// that is live acts.
public struct ScreenUse: Sendable {
  /// The session alone. Asking for one, granting it, pausing it, handing it back and giving it time go through here.
  public var sessions = Sessions()
  public private(set) var whole = WholeScreen()
  /// Whose turn the session there is was asked in, as its KOS said.
  private var turn: TurnKind?

  public init() {}

  /// Whether the session there is, live or being asked for, is in Whole screen: read at each step, whatever KOS believes.
  public var inWhole: Bool { whole.covers(sessions.origin, turn: turn) }

  /// What the borders and the bar are of.
  public enum Shown: Equatable, Sendable {
    case nothing, session, whole
  }

  /// Whatever is live is what the border says: a session that was live as the mode came on, and is none of it, keeps
  /// its own border and bar until it ends.
  public var shown: Shown {
    if sessions.live != nil, !inWhole { return .session }
    return whole.phase == .off ? .nothing : .whole
  }

  // MARK: A start

  public mutating func ask(_ id: String, from origin: String, turn: TurnKind?) throws {
    try sessions.ask(id, from: origin)
    self.turn = turn
  }

  /// What Whole screen says of the start there is.
  public func start(now: Moment) -> WholeScreen.Start {
    sessions.origin.map { whole.start(for: $0, turn: turn, now: now) } ?? .asEver
  }

  /// Whether a start under way still stands, asked after each wait in it: the owner may have taken the Mac meanwhile,
  /// or turned the mode on for another KOS. Live, it began, and a pause since is one of the session's.
  public func standing(_ id: String, now: Moment) throws {
    try sessions.standing(id)
    if sessions.live == nil, case .refused(let error) = start(now: now) { throw error }
  }

  /// The session given, as the mode stands at that moment: in it, it ends when the mode does; refused by it, there is
  /// none, and the ask is over.
  public mutating func grant(
    _ id: String, task: String, requester: String, conversation: String? = nil, minutes: Int, target: SessionTarget = .screen(display: 0), space: Space, now: Moment
  ) throws -> LiveSession {
    do {
      try standing(id, now: now)
    } catch {
      sessions.deny(id)
      throw error
    }
    var until: Date?
    if case .allowed(let end) = start(now: now) { until = end }
    return try sessions.grant(id, task: task, requester: requester, conversation: conversation, minutes: minutes, until: until, target: target, space: space, now: now.date)
  }

  // MARK: A step

  /// A call under `id` from `origin`, counted as activity.
  public mutating func authorize(_ id: String, from origin: String, now: Moment) throws -> LiveSession {
    let session = try sessions.authorize(id, from: origin, now: now.date)
    if let refusal = refusal(of: id, now: now) { throw refusal }
    return session
  }

  /// Why a step under way may not go on, asked at every beat of it.
  public func refusal(of id: String, now: Moment) -> DeviceError? {
    guard let session = sessions.live, session.id == id else { return DeviceError(.noSession, "The session ended.") }
    if inWhole, whole.isOut(now) { return DeviceError(.noSession, "Whole screen's time is up.") }
    if session.paused || whole.phase == .paused { return DeviceError(.paused, "The owner took over. Wait for them to hand it back on this Mac.") }
    return nil
  }

  // MARK: The owner

  /// The owner has the Mac: the session, and the mode with it whoever's session it is. The session's id when this
  /// paused it. `showing`: the ask their hand may only be on its way to answer (`Sessions.pause`); while the mode is
  /// on a hand on the Mac is always a takeover.
  public mutating func pause(now: Date, showing ask: String?) -> String? {
    let ask = whole.phase == .off ? ask : nil
    whole.pause()
    return sessions.pause(now: now, showing: ask)
  }

  /// This Mac saw the owner answer `ask`. Where the mode is paused, only Hand back ends it.
  public mutating func answered(ask: String, now: Date) -> String? {
    whole.phase == .paused ? nil : sessions.answered(ask: ask, now: now)
  }

  /// Handed back; `heard`, by words a microphone heard, which are never enough for the mode. The session's id when it
  /// goes on.
  public mutating func handBack(heard: Bool, now: Date) -> String? {
    if whole.phase == .paused, !whole.handBack(heard: heard) { return nil }
    return sessions.resume(now: now)
  }

  /// More time for what the bar shows: the mode, and the session in it with it, or the session alone. Its new end.
  public mutating func extend(now: Moment) -> Date? {
    guard shown == .whole else { return sessions.extend(now: now.date) }
    guard let until = whole.extend(now: now) else { return nil }
    sessions.run(until: until, now: now.date)
    return until
  }

  // MARK: The mode

  /// Turned on (`WholeScreen.turnOn`). A session of its KOS's owner's turn is in it from its next step and ends when it
  /// does: its id, when there is one. Where the owner has the Mac already, they have it still.
  public mutating func turnOn(_ proof: HandProof, for kos: String?, minutes: Int, ready: WholeScreen.Ready, now: Moment) throws -> String? {
    try whole.turnOn(proof, for: kos, minutes: minutes, ready: ready, now: now)
    guard let session = sessions.live else { return nil }
    if session.paused { whole.pause() }
    guard inWhole, let until = whole.until(now) else { return nil }
    sessions.run(until: until, now: now.date)
    return session.id
  }

  /// Off. True when it was on or paused; the session in it is the caller's to end.
  @discardableResult
  public mutating func endWhole() -> Bool { whole.end() }
}
