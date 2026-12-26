import Foundation

/// The version of standing grants this app keeps, said in its hello.
public enum GrantVersion {
  /// 2: a session may be in Whole screen (`SessionAuto.whole`, `session.whole`).
  public static let current = 2
}

/// What a standing grant is for: any app (the whole screen), or one app. An app is its bundle id together with who signed it:
/// a developer's team, or Apple itself for the apps that come with the Mac (`appleSigner`). A different app that
/// takes the same name, or the same bundle id from another signer, is not the app the owner allowed. An app nobody
/// signed (`team` nil) has only a bundle id anyone can claim: it is a target for this time, never for Always.
public enum GrantTarget: Hashable, Codable, Sendable {
  case screen
  case app(bundle: String, team: String?)

  /// What stands for a team on an app whose signature is anchored at Apple and names none. No team id reads so.
  public static let appleSigner = "anchor apple"

  /// The bundle id, for an app's.
  public var bundle: String? {
    if case .app(let bundle, _) = self { return bundle }
    return nil
  }

  /// Whether the owner may say Always for it: the screen, or an app whose signer is known.
  public var keepable: Bool {
    switch self {
    case .screen: return true
    case .app(let bundle, let team): return !bundle.isEmpty && !(team ?? "").isEmpty
    }
  }
}

/// One thing the owner said one KOS may always use on this Mac, and when they said it.
public struct StandingGrant: Codable, Equatable, Sendable {
  /// The KOS it was given to, by its pairing's device id: no other KOS this Mac is paired with has any part in it.
  public let kos: String
  public let target: GrantTarget
  /// The app's name as the Mac showed it when it was allowed, for the list in Settings: never what is matched.
  public let name: String
  public let since: Date

  public init(kos: String, target: GrantTarget, name: String, since: Date) {
    self.kos = kos
    self.target = target
    self.name = name
    self.since = since
  }
}

/// The owner's standing grants on this Mac: one table, keyed by the KOS and the target.
///
/// Consent lives on the device. A grant is made only by the owner's own answer to the device's ask (`allow`), to
/// the KOS that asked, and nothing KOS sends reaches this table: no call adds to it, widens it or names what it
/// holds. With one in place that KOS's session on that target starts without the ask and its ordinary steps are not
/// asked one by one; what is held by what it acts on, the password fields, the hidden list, the border, the time
/// limit and the audit are as ever.
public struct GrantTable: Codable, Equatable, Sendable {
  public private(set) var grants: [StandingGrant] = []

  public init() {}

  /// Whether `kos`'s session on `target` may start unasked. Never for an app on the hidden list, whatever is
  /// stored: a grant made before the app was hidden is dead while it is.
  public func covers(_ target: GrantTarget, for kos: String, hidden: (String) -> Bool) -> Bool {
    if let bundle = target.bundle, hidden(bundle) { return false }
    return target.keepable && grants.contains { $0.kos == kos && $0.target == target }
  }

  /// The owner chose Always for `target`, asked by `kos`. False, and nothing kept, for an app on the hidden list
  /// or one nobody signed.
  @discardableResult
  public mutating func allow(_ target: GrantTarget, for kos: String, name: String, now: Date, hidden: (String) -> Bool) -> Bool {
    guard !kos.isEmpty, target.keepable else { return false }
    if let bundle = target.bundle, hidden(bundle) { return false }
    grants.removeAll { $0.kos == kos && $0.target == target }
    grants.append(StandingGrant(kos: kos, target: target, name: name, since: now))
    return true
  }

  /// True when there was one to remove.
  @discardableResult
  public mutating func remove(_ target: GrantTarget, for kos: String) -> Bool {
    let before = grants.count
    grants.removeAll { $0.kos == kos && $0.target == target }
    return grants.count != before
  }

  /// A KOS unpaired: what it was given goes with it.
  public mutating func forget(kos: String) {
    grants.removeAll { $0.kos == kos }
  }

  public mutating func removeAll() {
    grants = []
  }
}

/// What a session is asked for. A session asked for an app is that app's, whether or not the app is open when it is
/// asked for, and it never becomes the whole screen for want of a window: the screen is given only when the screen
/// is what was asked for, or what the owner picked on the ask.
public enum AskedScope: Equatable, Sendable {
  /// No app named: the whole screen.
  case screen
  /// The app named has a window open: that window.
  case window(AppCandidate)
  /// The app named is on this Mac with no window open (not running, or running with none): it is brought up, and
  /// the session is its first window.
  case app(AppCandidate)
  /// The name answers to no app here, or to several: nothing is asked of the owner, and nothing shared.
  case refused(DeviceError)

  /// `open`: the name against the apps that have a window open now. `known`: against every app on this Mac,
  /// asked only when no window answers.
  public static func of(asked: String?, open: AppNames.Pick, known: () -> AppNames.Pick) -> AskedScope {
    guard let asked, !asked.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return .screen }
    switch open {
    case .one(let app): return .window(app)
    case .several: return .refused(several)
    case .none:
      switch known() {
      case .one(let app): return .app(app)
      case .several: return .refused(several)
      case .none: return .refused(DeviceError(.badRequest, "No app on this Mac answers to that name. Give its name as the Mac shows it, or its bundle id; or ask for no app, for the whole screen."))
      }
    }
  }

  /// What a session is given, from what was picked: the window picked when it is still there, the screen only when
  /// the screen is what was picked. A picked window that has gone is not the screen.
  public enum Given: Equatable, Sendable {
    case window, screen
    case refused(DeviceError)
  }

  /// `screenChoice`: the ask's id for the whole screen. `windowThere`: the pick is a window that is open now.
  public static func given(picked: String, screenChoice: String, windowThere: Bool) -> Given {
    if windowThere { return .window }
    if picked == screenChoice { return .screen }
    return .refused(DeviceError(.target, "The window chosen for KOS has closed, so no session started. Nothing else was shared."))
  }

  /// The ask's choice for an app with no window open yet.
  public static let appChoice = "app"

  /// What a session asked for an app is told when the app brought up no window: said, never widened.
  public static var noWindow: DeviceError {
    DeviceError(.target, "The app opened no window for KOS to work in, so no session started. Nothing else was shared.")
  }

  private static var several: DeviceError {
    DeviceError(.badRequest, "More than one app on this Mac has that name. Give its bundle id.")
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
    /// The owner turned Whole screen on for this KOS: it starts unasked, whatever it is for, until the mode's own end.
    case whole(until: Date)
    /// Whole screen is on and this start is none of it.
    case notInWhole(DeviceError)
    /// The owner is asked: Always allow, This time, or No.
    case ask
  }

  /// `afterStop`: the owner pressed Stop on this KOS's work and has not typed to it on this Mac since (`Stops`):
  /// the start asks, whatever is granted. Decided again as the session is about to be given, since the owner may
  /// have paused KOS meanwhile: paused always wins.
  /// `startsApp`: the target is an app that is not running, which the session would start: only its own grant
  /// does that unasked, never the screen's (`mayStart`).
  /// `whole`: what Whole screen says of the start; paused still wins over it.
  public static func decide(
    paused: Bool, whole: WholeScreen.Start = .asEver, askFirst: Bool, afterStop: Bool = false, startsApp: Bool = false, target: GrantTarget, kos: String, grants: GrantTable,
    hidden: (String) -> Bool
  ) -> Decision {
    if paused { return .refused }
    switch whole {
    case .asEver: break
    case .allowed(let until): return .whole(until: until)
    case .refused(let error): return .notInWhole(error)
    }
    if !askFirst { return .byKOS }
    if afterStop { return .ask }
    if grants.covers(target, for: kos, hidden: hidden) { return .granted(by: target) }
    // An app on the hidden list is no part of the screen KOS was given: the screen's grant never starts a session on it.
    if !startsApp, let bundle = target.bundle, !hidden(bundle), grants.covers(.screen, for: kos, hidden: hidden) { return .granted(by: .screen) }
    return .ask
  }

  /// Whether an app that is not running may be started for KOS without the owner being asked: only when that app
  /// itself holds this KOS's grant. Bringing a running app forward is not this; starting one is, and the screen's
  /// grant is not the app's. `approved`: KOS says the owner approved this very step.
  public static func mayStart(_ app: GrantTarget, for kos: String, approved: Bool, grants: GrantTable, hidden: (String) -> Bool) -> Bool {
    guard let bundle = app.bundle, !hidden(bundle) else { return false }
    return approved || grants.covers(app, for: kos, hidden: hidden)
  }
}

/// The owner's Stop, remembered: Stop means stop until they say otherwise.
///
/// After a Stop on a KOS's work every start from that KOS asks, grant or not, until the owner allows one or types
/// their own message to that KOS in this Mac's own chat window, which the device knows by itself. Typed, never
/// spoken: a microphone hears the room. A No is not saying otherwise. Pause KOS on this Mac is the stronger switch: it refuses every start until turned off.
public struct Stops: Equatable, Sendable {
  private var at: [String: Date] = [:]

  public init() {}

  public mutating func stopped(_ kos: String, now: Date) {
    at[kos] = now
  }

  /// Whether `kos`'s start asks. Their own words since the Stop end it; nothing else read here does, so a start
  /// that is asked and refused, or left unanswered, leaves the Stop standing and the next one asks again.
  public mutating func asks(_ kos: String, ownMessageAt said: Date?) -> Bool {
    guard let stopped = at[kos] else { return false }
    guard let said, said > stopped else { return true }
    at[kos] = nil
    return false
  }

  /// The owner allowed a start for `kos`: the one answer that ends a Stop.
  public mutating func allowed(_ kos: String) {
    at[kos] = nil
  }

  public mutating func forget(kos: String) {
    at[kos] = nil
  }
}

/// What the owner keeps on this Mac that consent rests on: their grants, the pause, the stop key and the apps hidden
/// from KOS. Kept where only KOS for Mac writes (its Keychain item), since any program running as the owner can write
/// a preference.
public struct OwnerRules: Codable, Equatable, Sendable {
  public var grants = GrantTable()
  public var paused = false
  public var stopKey = StopKey.none
  /// The apps KOS never sees or acts on, by bundle id. None where none were kept: rules from before the list was
  /// kept here, or ones that could not be read (RulesKeeper says what holds then).
  public var hiddenApps: [String]?
  /// How long Whole screen lasts, and the apps the owner added to those it refuses, by bundle id. That it is on is
  /// never kept.
  public var wholeMinutes: Int?
  public var neverTouch: [String]?
  /// In Whole screen a step that pays, by what it acts on, still asks.
  public var paymentsAsk: Bool?

  public init() {}

  /// As kept. Never kept on a Mac that is paired with nothing is the start: no grants, not paused. Kept and
  /// unreadable is not trusted to be the owner's: no grants, and paused until they turn it back on. Missing on a
  /// Mac that is paired is the same: the rules are kept from the first pairing on, so one gone since was taken
  /// away, and taking it away must not lift the pause.
  public static func read(_ kept: Data?, paired: Bool = false) -> OwnerRules {
    guard let kept else {
      var start = OwnerRules()
      start.paused = paired
      return start
    }
    if let rules = decoded(kept) { return rules }
    var locked = OwnerRules()
    locked.paused = true
    return locked
  }

  /// The owner hid an app. Edits, not lists: made to the rules as they are kept, whatever a window last showed.
  public mutating func hide(_ bundle: String) {
    hiddenApps = HiddenApps.once((hiddenApps ?? HiddenApps.standard) + [bundle])
  }

  public mutating func unhide(_ bundle: String) {
    hiddenApps = (hiddenApps ?? HiddenApps.standard).filter { $0.caseInsensitiveCompare(bundle) != .orderedSame }
  }

  /// An app KOS uses nothing of in Whole screen, added by the owner. The built-in ones are not theirs to take off.
  public mutating func refuse(_ bundle: String) {
    neverTouch = HiddenApps.once((neverTouch ?? []) + [bundle])
  }

  public mutating func unrefuse(_ bundle: String) {
    neverTouch = neverTouch?.filter { $0.caseInsensitiveCompare(bundle) != .orderedSame }
  }

  /// The owner chose Always, judged by the hidden list these rules hold (GrantTable.allow).
  public mutating func allow(_ target: GrantTarget, for kos: String, name: String, now: Date) {
    let hidden = hiddenApps ?? HiddenApps.standard
    grants.allow(target, for: kos, name: name, now: now, hidden: { HiddenApps.contains($0, in: hidden) })
  }

  /// Rules that read as KOS for Mac writes them, else none.
  static func decoded(_ kept: Data) -> OwnerRules? {
    try? JSONDecoder().decode(OwnerRules.self, from: kept)
  }

  public func kept() -> Data? {
    try? JSONEncoder().encode(self)
  }
}

/// The owner typing on this Mac, to KOS or to anything: KOS never takes the keyboard from under their hands.
public enum OwnerTyping {
  /// How long after their last key KOS waits before it moves the keyboard or types.
  public static let quiet: TimeInterval = 1
  /// The longest KOS waits for them to stop before it gives the step up.
  public static let patience: TimeInterval = 10

  /// How much longer to wait, 0 when their hands are off the keys.
  public static func wait(lastKey: Date?, now: Date) -> TimeInterval {
    guard let lastKey else { return 0 }
    return max(0, quiet - now.timeIntervalSince(lastKey))
  }
}

/// What ends a live session at once, from the owner's shut-offs on this Mac.
public enum ShutOff {
  /// What Stop from the menu or the stop key does. Whenever a session is live or being asked for it ends here, an
  /// idle one of the window's own chat between turns included; and a turn running in the window's chat is told to
  /// stop too, unless ending its own session already told it. Whole screen ends with it, session or none (`wholeOn`).
  public static func stop(sessionLive: Bool, wholeOn: Bool = false, sessionIsChats: Bool, chatBusy: Bool) -> (endSession: Bool, tellChat: Bool) {
    (sessionLive || wholeOn, chatBusy && !(sessionLive && sessionIsChats))
  }

  /// Whether a Stop KOS tells of is about this Mac, and so remembered: it names a session, or its KOS has Whole screen.
  /// A Stop that names none is told to every Mac, in case the mode is on there.
  public static func remembers(stopOf session: String, wholeOn: Bool) -> Bool {
    !session.isEmpty || wholeOn
  }

  /// A standing grant removed, a KOS's grants dropped (no target), or all of them (neither): the session ends
  /// when it started on one that is gone. One the owner allowed this time, or that started on another grant, goes on.
  public static func ends(sessionOn inUse: GrantTarget?, of kos: String?, removed: GrantTarget?, from removedKOS: String?) -> Bool {
    guard let inUse, let kos else { return false }
    guard let removedKOS else { return true }
    return removedKOS == kos && (removed == nil || removed == inUse)
  }

  /// "Pause KOS on this Mac" turned on ends whatever is live or being asked; turned off it ends nothing.
  public static func ends(pausing on: Bool) -> Bool { on }
}

/// One of the owner's rules that something is set up by (the stop key macOS holds): set up afresh whenever it is
/// another, whether they changed it or the Keychain gave it up only now.
public struct Followed<Rule: Equatable> {
  private var last: Rule?

  public init() {}

  /// Whether `rule` is another than it was set up by; the first always is.
  public mutating func changed(_ rule: Rule) -> Bool {
    defer { last = rule }
    return last != rule
  }
}

/// What the owner let a session do without asking each step, said to KOS with the session: the target they allowed
/// on this Mac, for this time or always. KOS's own holds (what a step acts on) are not this device's to lift.
public struct SessionAuto: Encodable, Equatable, Sendable {
  public let screen: Bool?
  /// The app's bundle id.
  public let app: String?
  /// The session is in Whole screen: no step of it asks. A KOS from before it reads the screen alone, and asks as it did.
  public let whole: Bool?
  /// With `whole`: a step that pays, by what it acts on, still asks.
  public let paymentsAsk: Bool?

  /// What Whole screen gives.
  public static func wholeScreen(paymentsAsk: Bool) -> SessionAuto { SessionAuto(.screen, whole: true, paymentsAsk: paymentsAsk) }

  public init(_ target: GrantTarget) {
    self.init(target, whole: nil, paymentsAsk: nil)
  }

  private init(_ target: GrantTarget, whole: Bool?, paymentsAsk: Bool?) {
    self.whole = whole
    self.paymentsAsk = paymentsAsk
    switch target {
    case .screen:
      screen = true
      app = nil
    case .app(let bundle, _):
      screen = nil
      app = bundle
    }
  }

  /// Nothing said for a target that names no app.
  public static func of(_ target: GrantTarget?) -> SessionAuto? {
    guard let target, target == .screen || !(target.bundle ?? "").isEmpty else { return nil }
    return SessionAuto(target)
  }
}
