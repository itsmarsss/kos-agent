import Foundation

/// The version of standing grants this app keeps, said in its hello.
public enum GrantVersion {
  public static let current = 1
}

/// What a standing grant is for: the whole screen, or one app. An app is its bundle id together with the team that
/// signed it, where it is signed: a different app that takes the same name, or the same bundle id from another
/// signer, is not the app the owner allowed.
public enum GrantTarget: Hashable, Codable, Sendable {
  case screen
  case app(bundle: String, team: String?)

  /// The bundle id, for an app's.
  public var bundle: String? {
    if case .app(let bundle, _) = self { return bundle }
    return nil
  }
}

/// One thing the owner said KOS may always use on this Mac, and when they said it.
public struct StandingGrant: Codable, Equatable, Sendable {
  public let target: GrantTarget
  /// The app's name as the Mac showed it when it was allowed, for the list in Settings: never what is matched.
  public let name: String
  public let since: Date

  public init(target: GrantTarget, name: String, since: Date) {
    self.target = target
    self.name = name
    self.since = since
  }
}

/// The owner's standing grants on this Mac: one table, keyed by target.
///
/// Consent lives on the device. A grant is made only by the owner's own answer to the device's ask (`allow`), and
/// nothing KOS sends reaches this table: no call adds to it, widens it or names what it holds. With one in place a
/// session on that target starts without the ask and its ordinary steps are not asked one by one; what is held by
/// what it acts on, the password fields, the hidden list, the border, the time limit and the audit are as ever.
public struct GrantTable: Codable, Equatable, Sendable {
  public private(set) var grants: [StandingGrant] = []

  public init() {}

  /// Whether a session on `target` may start unasked. Never for an app on the hidden list, whatever is stored: a
  /// grant made before the app was hidden is dead while it is.
  public func covers(_ target: GrantTarget, hidden: (String) -> Bool) -> Bool {
    if let bundle = target.bundle, hidden(bundle) { return false }
    return grants.contains { $0.target == target }
  }

  /// The owner chose Always for `target`. False, and nothing kept, for an app on the hidden list.
  @discardableResult
  public mutating func allow(_ target: GrantTarget, name: String, now: Date, hidden: (String) -> Bool) -> Bool {
    if let bundle = target.bundle, hidden(bundle) || bundle.isEmpty { return false }
    grants.removeAll { $0.target == target }
    grants.append(StandingGrant(target: target, name: name, since: now))
    return true
  }

  /// True when there was one to remove.
  @discardableResult
  public mutating func remove(_ target: GrantTarget) -> Bool {
    let before = grants.count
    grants.removeAll { $0.target == target }
    return grants.count != before
  }

  public mutating func removeAll() {
    grants = []
  }
}

/// How a session that is asked for begins, decided in one place.
public enum SessionGate {
  public enum Decision: Equatable, Sendable {
    /// The owner paused KOS on this Mac: nothing starts until they turn it back on.
    case refused
    /// The owner left starts to this KOS's own approvals: it starts, and its steps follow the chat as they did.
    case byKOS
    /// A standing grant covers the target: it starts unasked, its ordinary steps unasked too. `by` is the grant
    /// it starts on: the target's own, or the whole screen's, which an app's window is part of.
    case granted(by: GrantTarget)
    /// The owner is asked: Always allow, This time, or No.
    case ask
  }

  public static func decide(paused: Bool, askFirst: Bool, target: GrantTarget, grants: GrantTable, hidden: (String) -> Bool) -> Decision {
    if paused { return .refused }
    if !askFirst { return .byKOS }
    if grants.covers(target, hidden: hidden) { return .granted(by: target) }
    // An app on the hidden list is no part of the screen KOS was given: the screen's grant never starts a session on it.
    if let bundle = target.bundle, !hidden(bundle), grants.covers(.screen, hidden: hidden) { return .granted(by: .screen) }
    return .ask
  }
}

/// What ends a live session at once, from the owner's shut-offs on this Mac.
public enum ShutOff {
  /// A standing grant removed (`removed`), or all of them (nil): the session ends when it started on one that is gone.
  /// One the owner allowed this time, or that started on another grant, goes on.
  public static func ends(sessionOn inUse: GrantTarget?, removed: GrantTarget?) -> Bool {
    guard let inUse else { return false }
    return removed == nil || removed == inUse
  }

  /// "Pause KOS on this Mac" turned on ends whatever is live or being asked; turned off it ends nothing.
  public static func ends(pausing on: Bool) -> Bool { on }
}

/// What the owner let a session do without asking each step, said to KOS with the session: the target they allowed
/// on this Mac, for this time or always. KOS's own holds (what a step acts on) are not this device's to lift.
public struct SessionAuto: Encodable, Equatable, Sendable {
  public let screen: Bool?
  /// The app's bundle id.
  public let app: String?

  public init(_ target: GrantTarget) {
    switch target {
    case .screen:
      screen = true
      app = nil
    case .app(let bundle, _):
      screen = nil
      app = bundle
    }
  }
}
