import Foundation

/// Why a session ended, as KOS is told it.
public enum EndReason: String, Codable, Sendable {
  case owner, expired, idle, quit, host
  /// The window the session worked in closed.
  case window
  /// The Mac left the owner's eyes: locked, asleep, its screen saver up, or another user in front.
  case away
  /// A permission was taken from KOS for Mac while Whole screen was on.
  case permission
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
  public fileprivate(set) var until: Date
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
  /// The pause was the owner's hand moving while this Mac showed them an ask of the session's: the ask, and when.
  /// Never set by their own Pause, and gone the moment they press a key.
  public fileprivate(set) var answering: Answering?
  /// The last ask an answer ended a pause for: one ask ends one pause.
  fileprivate var answeredAsk: String?

  public struct Answering: Equatable, Sendable {
    public let ask: String
    public let since: Date
  }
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

  /// The session or the ask the owner's leaving ended last, by its id: what its start is told of.
  private var leftBehind: String?

  public init() {}

  /// The owner left the Mac: what is live or asked for is over. Its id, when there was one.
  public mutating func ownerLeft() -> String? {
    // Locking, the display's sleep and the Mac's each say so: only the one that ended something is remembered.
    guard let id = end() else { return nil }
    leftBehind = id
    return id
  }

  /// Whether the owner's leaving is what ended `id`.
  public func leftBehind(_ id: String) -> Bool { leftBehind == id }

  /// Whether a start under way still stands, asked after each wait in it: why not, as KOS is told, when it does not.
  public func standing(_ id: String) throws {
    switch phase {
    case .asking(id): return
    case .live(let session) where session.id == id: return
    default: break
    }
    if leftBehind == id {
      throw DeviceError(.away, "The Mac was locked, went to sleep, started its screen saver or changed user before the session began. Tell the owner what you needed it for.")
    }
    throw DeviceError(.denied, "It was stopped before the session began.")
  }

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

  /// `until` is the end itself where it is not the owner's minutes from now: Whole screen's own.
  public mutating func grant(
    _ id: String, task: String, requester: String, conversation: String? = nil, minutes: Int, until: Date? = nil,
    target: SessionTarget = .screen(display: 0), space: Space, now: Date
  ) throws -> LiveSession {
    guard phase == .asking(id) else { throw DeviceError(.noSession, "Nothing was asked for under that id.") }
    let session = LiveSession(
      id: id, task: task, requester: requester, conversation: conversation,
      until: until ?? now.addingTimeInterval(TimeInterval(minutes * 60)),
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
    pause(now: .distantPast, showing: nil)
  }

  /// How long after a pause an answer may still end it.
  public static let answerWindow: TimeInterval = 20

  /// The session paused. `showing` is the ask this Mac is showing the owner for the session, when the pause is their
  /// own input and not their Pause: their hand may only be on its way to answer it. An explicit Pause passes none,
  /// and is never anything but a takeover.
  public mutating func pause(now: Date, showing ask: String?) -> String? {
    guard case .live(var session) = phase, !session.paused else { return nil }
    session.paused = true
    session.answering = ask.flatMap { $0 == session.answeredAsk ? nil : LiveSession.Answering(ask: $0, since: now) }
    phase = .live(session)
    return session.id
  }

  /// The owner's hand again while paused: a key is them working, so the pause is theirs to hand back whatever is
  /// answered next. The pointer may still be on its way to the answer.
  public mutating func ownerInput(_ kind: OwnerHand.Kind) {
    guard case .live(var session) = phase, session.paused, session.answering != nil, kind == .key else { return }
    session.answering = nil
    phase = .live(session)
  }

  /// This Mac saw the owner answer `ask`: in its own card or menu, or as KOS said the ask it was showing was
  /// settled. An answer is no takeover, so a pause that was only their hand going to it ends: the same ask it
  /// began under, nothing but the pointer since, within `answerWindow`, and once per ask. Anything else stays
  /// paused until the owner hands back. Nothing KOS sends ends a pause by itself: with no ask shown here when the
  /// pause began, or after a key, there is nothing for it to end.
  public mutating func answered(ask: String, now: Date) -> String? {
    guard case .live(var session) = phase, session.paused, let answering = session.answering, answering.ask == ask,
          now.timeIntervalSince(answering.since) <= Self.answerWindow, now >= answering.since else { return nil }
    session.paused = false
    session.answering = nil
    session.answeredAsk = ask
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
    session.answering = nil
    session.lastActivity = now
    phase = .live(session)
    return session.id
  }

  /// Ends whatever is live or being asked for; the id it ended.
  @discardableResult
  public mutating func end() -> String? {
    if phase != .idle { leftBehind = nil }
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
    guard case .live(var session) = phase else { return nil }
    session.until = min(session.until.addingTimeInterval(Self.extension_), now.addingTimeInterval(Self.furthest))
    session.lastActivity = now
    phase = .live(session)
    return session.until
  }

  /// The live session ends at `until`: Whole screen came on over it, or was given more time.
  mutating func run(until: Date, now: Date) {
    guard case .live(var session) = phase else { return }
    session.until = until
    session.lastActivity = now
    phase = .live(session)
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
  /// What the owner may set as Whole screen's limit.
  public static let wholeChoices = [15, 30, 60, 120]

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
