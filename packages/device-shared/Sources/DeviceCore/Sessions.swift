import Foundation

/// Why a session ended, as KOS is told it.
public enum EndReason: String, Codable, Sendable {
  case owner, expired, idle, quit, host
  /// The window the session worked in closed.
  case window
}

/// What a session works in: a whole display, or one window of one app.
public enum SessionTarget: Equatable, Sendable {
  case screen(display: UInt32)
  case window(id: UInt32, pid: Int32, app: String, title: String)

  public var info: TargetInfo {
    switch self {
    case .screen: return .screen
    case .window(_, _, let app, let title): return .window(app: app, title: title)
    }
  }
}

/// A session the owner allowed.
public struct LiveSession: Equatable, Sendable {
  public let id: String
  public let task: String
  public let requester: String
  /// The chat that asked, by id, when KOS said.
  public let conversation: String?
  public let until: Date
  public let target: SessionTarget
  public fileprivate(set) var space: Space
  public fileprivate(set) var paused = false
  public fileprivate(set) var lastActivity: Date
  /// The owner scrolled since KOS last saw the whole screen, and KOS was told.
  public fileprivate(set) var scrolled = false
  /// The step KOS said is under way, in its words.
  public fileprivate(set) var step: String?
  /// KOS said the session's chat waits on the owner for an approval.
  public fileprivate(set) var waiting = false
  /// The pause began while KOS waited on the owner's answer: their hand was on its way to give it.
  public fileprivate(set) var pausedToAnswer = false
}

/// The one session this device may be in, and every rule about it.
///
/// One at a time, whichever KOS asks: the Mac has one screen and one pointer,
/// so a second KOS paired with it hears it is busy, and only the KOS that
/// asked may act in the session or end it. Nothing acts without one live; the
/// owner pauses it by touching the computer and only the owner resumes it; it
/// ends at its time limit or when idle. The app holds one of these and asks it
/// before every action, so the rules are here and tested, not spread through
/// the windows.
public struct Sessions: Sendable {
  public enum Phase: Equatable, Sendable {
    case idle
    /// KOS asked and the owner has not answered yet.
    case asking(String)
    case live(LiveSession)
  }

  /// How long a live session may sit with no call before it ends: the owner's setting, three minutes unless changed.
  public var idleLimit: TimeInterval = 180

  /// How much one press of +15 gives, and the furthest a session may run from now.
  public static let extension_: TimeInterval = 15 * 60
  public static let furthest: TimeInterval = 8 * 60 * 60

  public private(set) var phase: Phase = .idle
  /// The KOS the session is asked for by or live for, by its pairing's device id.
  public private(set) var origin: String?

  public init() {}

  /// Whether `origin` asked for the session there is, or holds it.
  public func owns(_ origin: String) -> Bool {
    phase != .idle && self.origin == origin
  }

  public var live: LiveSession? {
    if case .live(let session) = phase { return session }
    return nil
  }

  public mutating func ask(_ id: String, from origin: String) throws {
    switch phase {
    case .idle: break
    case .asking:
      throw DeviceError(.busy, self.origin == origin ? "A session is already being asked for on this Mac." : "Another KOS is asking for this Mac right now.")
    case .live:
      throw DeviceError(.busy, self.origin == origin ? "Another session is live on this Mac." : "Another KOS is using this Mac.")
    }
    guard !id.isEmpty else { throw DeviceError.badRequest("The session needs an id.") }
    phase = .asking(id)
    self.origin = origin
  }

  public mutating func grant(
    _ id: String, task: String, requester: String, conversation: String? = nil, minutes: Int,
    target: SessionTarget = .screen(display: 0), space: Space, now: Date
  ) throws -> LiveSession {
    guard phase == .asking(id) else { throw DeviceError(.noSession, "Nothing was asked for under that id.") }
    let session = LiveSession(
      id: id, task: task, requester: requester, conversation: conversation, until: now.addingTimeInterval(TimeInterval(minutes * 60)),
      target: target,
      space: space, lastActivity: now)
    phase = .live(session)
    return session
  }

  public mutating func deny(_ id: String) {
    guard phase == .asking(id) else { return }
    phase = .idle
    origin = nil
  }

  /// A call under `id` from `origin`, checked against the live session and counted as activity.
  public mutating func authorize(_ id: String, from origin: String, now: Date) throws -> LiveSession {
    guard case .live(var session) = phase, session.id == id, self.origin == origin else {
      throw DeviceError(.noSession, "No live session with that id.")
    }
    if due(now) != nil { throw DeviceError(.noSession, "The session is over.") }
    if session.paused { throw DeviceError(.paused, "The owner took over. Wait for them to hand it back on this Mac.") }
    session.lastActivity = now
    phase = .live(session)
    return session
  }

  /// The longest step a status keeps: a line for a bar, not a page.
  public static let stepLimit = 200

  /// What KOS says the live session is at, from the KOS that holds it: true when the step or the wait changed. Not
  /// activity, so it never keeps an idle session alive; a status for another session, or from another KOS, is let be.
  public mutating func status(_ id: String, from origin: String, step: String?, waiting: Bool?) -> Bool {
    guard case .live(var session) = phase, session.id == id, self.origin == origin else { return false }
    let before = (session.step, session.waiting)
    if let step {
      let line = step.split(whereSeparator: \.isNewline).joined(separator: " ").trimmingCharacters(in: .whitespaces)
      session.step = line.isEmpty ? nil : String(line.prefix(Self.stepLimit))
    }
    if let waiting { session.waiting = waiting }
    phase = .live(session)
    return before != (session.step, session.waiting)
  }

  /// The owner took over. The session's id when this paused it, nothing when it was not running.
  public mutating func pause() -> String? {
    guard case .live(var session) = phase, !session.paused else { return nil }
    session.paused = true
    session.pausedToAnswer = session.waiting
    phase = .live(session)
    return session.id
  }

  /// The owner answered what KOS was waiting on. An answer is never a takeover, wherever it was given (this Mac's
  /// card, the dashboard in a browser here): a pause that began during the wait ends with it, and the session's id
  /// is returned. One that began before the wait, or with no wait on, is the owner's to hand back.
  public mutating func answered(now: Date) -> String? {
    guard case .live(var session) = phase, session.paused, session.pausedToAnswer, !session.waiting else { return nil }
    session.paused = false
    session.pausedToAnswer = false
    session.lastActivity = now
    phase = .live(session)
    return session.id
  }

  /// The owner scrolled while KOS works: the session's id the first time since KOS last looked, so KOS is told once
  /// that the picture it has no longer holds. Nothing when there is no running session or KOS was told already.
  public mutating func scroll() -> String? {
    guard case .live(var session) = phase, !session.paused, !session.scrolled else { return nil }
    session.scrolled = true
    phase = .live(session)
    return session.id
  }

  /// KOS saw the whole screen again: a later scroll is news.
  public mutating func looked() {
    guard case .live(var session) = phase, session.scrolled else { return }
    session.scrolled = false
    phase = .live(session)
  }

  /// The owner gave it back. Idle time starts again from now.
  public mutating func resume(now: Date) -> String? {
    guard case .live(var session) = phase, session.paused else { return nil }
    session.paused = false
    session.pausedToAnswer = false
    session.lastActivity = now
    phase = .live(session)
    return session.id
  }

  /// Ends whatever is live or being asked for; the id it ended.
  @discardableResult
  public mutating func end() -> String? {
    defer {
      phase = .idle
      origin = nil
    }
    switch phase {
    case .idle: return nil
    case .asking(let id): return id
    case .live(let session): return session.id
    }
  }

  /// Why the live session should end now, if it should. Paused, it is not idle: KOS waits for the owner to hand it back.
  public func due(_ now: Date) -> EndReason? {
    guard let session = live else { return nil }
    if now >= session.until { return .expired }
    if !session.paused && now.timeIntervalSince(session.lastActivity) >= idleLimit { return .idle }
    return nil
  }

  /// The owner gave the live session more time: its new end, or nothing when none is live.
  public mutating func extend(now: Date) -> Date? {
    guard case .live(let session) = phase else { return nil }
    let until = min(session.until.addingTimeInterval(Self.extension_), now.addingTimeInterval(Self.furthest))
    phase = .live(LiveSession(
      id: session.id, task: session.task, requester: session.requester, conversation: session.conversation,
      until: until, target: session.target, space: session.space, paused: session.paused, lastActivity: now))
    return until
  }

  /// The window the session works in moved or was resized: the same coordinates, over its new frame.
  public mutating func follow(_ frame: Rect) {
    guard case .live(var session) = phase, session.space.display != frame else { return }
    session.space = session.space.moved(to: frame)
    phase = .live(session)
  }
}

/// How long the owner may allow a session for, under the longest they set on this Mac.
public enum Durations {
  public static let choices = [5, 15, 30, 60, 120, 240, 480]
  /// What the owner may set as the longest session.
  public static let longestChoices = [15, 30, 60, 120, 240, 480]
  public static let defaultLongest = 60

  /// The choices up to what KOS asked for, with what it asked for itself as the longest, never past `longest`.
  public static func offered(requested: Double, longest: Int = defaultLongest) -> [Int] {
    let asked = capped(requested, longest: longest)
    return choices.filter { $0 < asked } + [asked]
  }

  /// What a session gets when the owner chose to let KOS's approval queue decide.
  public static func unattended(requested: Double, longest: Int = defaultLongest) -> Int {
    capped(requested, longest: longest)
  }

  public static func validate(_ minutes: Double) throws {
    guard minutes.isFinite, minutes > 0 else { throw DeviceError.badRequest("minutes must be more than zero.") }
  }

  /// Whole minutes, at least one and at most `longest`.
  private static func capped(_ minutes: Double, longest: Int) -> Int {
    guard minutes.isFinite, minutes > 0 else { return 1 }
    return Int(min(Double(max(1, longest)), minutes).rounded(.up))
  }
}
