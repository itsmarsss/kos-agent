import AppKit
import DeviceCore
import DeviceUI

/// What a call from KOS does on this Mac, and the session around it.
///
/// Calls come from any KOS this Mac is paired with, each named by its
/// pairing's device id. There is one session at a time whichever asked, its
/// events go back only to the KOS that owns it, and only that KOS's line
/// dropping ends it. Every call is checked against the session first (`Sessions` holds the
/// rules), then against the Mac: permissions, a password field with focus,
/// an app on the hidden list. Actions run one at a time in the order they
/// came; asking the owner and ending a session do not wait behind them.
/// A look may come with the screen in words, and an action may name what it
/// acts on by a ref from that look (docs/computer.md, The element index).
@MainActor
final class DeviceController {
  /// An event for the KOS named first.
  var send: ((String, Data) -> Void)?
  /// The session started, paused, resumed or ended: the menu redraws.
  var onChange: (() -> Void)?
  /// A chat on a KOS's dashboard, by the KOS and the chat's id.
  var chatLink: (String, String) -> URL? = { _, _ in nil }
  /// What to call a KOS when the owner is asked, or nothing when it is the only one.
  var kosName: (String) -> String? = { _ in nil }
  /// A KOS's face, as it last sent it.
  var faceOf: (String) -> FaceLook = { _ in .kos }
  /// The owner stopped the session or the ask, by the KOS and the chat it was for: that chat's turn stops too.
  var onOwnerStop: ((String, String?, OwnerStop.Reason) -> Void)?
  /// The owner's own hand took the Mac, or pressed the bar's Pause.
  var onOwnerHand: (() -> Void)?
  /// The key the owner holds to talk, and whether KOS for Mac holds it: held, it is theirs to KOS and never their
  /// hand taking over; held or not, KOS never presses it.
  var talkKey: () -> TalkKey.Binding = { .none }
  /// The key that mutes the microphone, while KOS for Mac holds it: theirs to KOS as the talk key is.
  var muteKey: () -> KeyCombo? = { nil }
  /// KOS for Mac's own windows beyond the overlay (the chat), stepping aside for KOS's pointer: true while it acts.
  var letThrough: ((Bool) -> Void)?
  /// KOS for Mac's own windows give up the keyboard, so what KOS types lands in the app it works in.
  var yieldKeys: (() async -> Void)?
  /// Whether KOS for Mac's menu in the menu bar is open: keys then go to it, so none is sent.
  var ownMenuOpen: () -> Bool = { false }
  /// The KOS this Mac is paired with, each as `host:port`: KOS never acts on their dashboards, where approvals are decided.
  var dashboards: () -> [String] = { [] }
  /// Whether a KOS runs on this Mac itself: only it is answered about the owner's vault.
  var isHere: (String) -> Bool = { _ in false }
  /// KOS's own addresses as the live session's KOS named them (session.begin `kosHosts`).
  private var kosHosts: [String] = []
  /// Every address of a KOS's dashboard known here.
  private var ownHosts: [String] { dashboards() + kosHosts }

  /// The session there is, and Whole screen over it while the owner has that on: in memory alone, turned on by
  /// `turnOnWhole` and nothing else.
  private var use = ScreenUse() { didSet { displayAwake.follow(use.sessions.live) } }
  private let displayAwake = DisplayAwake()
  private var sessions: Sessions { use.sessions }
  var whole: WholeScreen { use.whole }
  /// Counts its time and watches what it needs, with a session or none.
  private var wholeTicker: Timer?
  private let hand: OwnerHandProving = TouchID()
  /// What was done in it since it came on.
  private var done = WholeTally()
  /// Whether the line to a KOS is up and proven.
  var lineUp: (String) -> Bool = { _ in false }
  /// A KOS's log, on its dashboard.
  var logLink: (String) -> URL? = { _ in nil }
  private var display: CGDirectDisplayID?
  private var maxEdge = Limits.defaultMaxEdge
  private let settings: Settings
  private let overlay: OverlayController
  private let injector = InputInjector()
  private let capturer = ScreenCapturer()
  private let owner = OwnerInputMonitor()
  private let consent = ConsentPrompt()
  private let fields = FocusedFields()
  /// The secrets typed this session (keys.secret): the fields they went into, blacked out and guarded.
  private lazy var secrets = SecretDesk(fields)
  /// The window in front as Accessibility describes it, and the refs the last look gave its controls.
  private let tree = ScreenTree()
  private lazy var eyes = SystemEyes(tree)
  /// Holds the step under way to what it began on, in Whole screen.
  private var stepGuard: StepGuard?
  private lazy var indexer = ScreenIndexer(tree)
  private var queue: Task<Void, Never>?
  private var ticker: Timer?
  private var awayLooks = AwayLooks()
  /// While KOS works in one window: keeps the session's coordinates and the border on it.
  private var follower: Timer?

  /// The app in front most recently that was not KOS for Mac itself.
  private var lastOther: NSRunningApplication? = NSWorkspace.shared.frontmostApplication.flatMap { $0.processIdentifier == getpid() ? nil : $0 }
  private var activations: NSObjectProtocol?

  /// The standing grant the live session started on, when it did, and the KOS it is: removing it ends the session.
  private var grantInUse: GrantTarget?
  private var grantKOS: String?
  /// The owner's Stops, remembered per KOS until its next start.
  private var stops = Stops()
  /// When the owner last typed a message to a KOS in this Mac's own chat window.
  var ownMessageAt: (String) -> Date? = { _ in nil }
  /// When the owner last pressed a key on this Mac, in any app or to KOS.
  private var lastOwnerKey: Date?
  private var ownKeys: Any?

  /// How long after the owner hands control over that the pointer is not watched.
  private static let handOverGrace: TimeInterval = 3
  /// The longest one pointer call may take; a drag, the slowest, takes about a second at the shown pace.
  private static let pointerLimit: TimeInterval = 10
  /// Pointer calls passing through KOS for Mac's own windows now.
  private var passingThrough = 0

  init(settings: Settings, overlay: OverlayController) {
    self.settings = settings
    self.overlay = overlay
    injector.onPointer = { [weak overlay] point in overlay?.pointer(at: point) }
    injector.onKeys = { [weak overlay] in overlay?.typing() }
    injector.quick = { [weak settings] in settings?.pace == .quick }
    owner.onOwnerInput = { [weak self] kind in
      self?.onOwnerHand?()
      self?.ownerInput(kind)
    }
    owner.onDoubleEscape = { [weak self] in self?.stop() }
    owner.voiceKeys = { [weak self] in [self?.talkKey().exempt, self?.muteKey()].compactMap { $0 } }
    owner.onOwnerScroll = { [weak self] in self?.scrolled() }
    owner.isFromKOS = { [weak injector] event in injector?.posted(event) ?? false }
    // Keys typed to KOS's own windows are no takeover, and are still the owner typing: KOS waits for them (OwnerTyping).
    ownKeys = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { [weak self] event in
      self?.lastOwnerKey = Date()
      self?.owner.ownKey(event)
      return event
    }
    owner.overOwnWindow = {
      let at = NSEvent.mouseLocation
      return NSApp.windows.contains { $0.isVisible && !$0.ignoresMouseEvents && $0.frame.contains(at) }
    }
    owner.ownHasKeyboard = { NSApp.keyWindow != nil }
    // The app the owner was last in that is not KOS for Mac: what a whole-screen session's keys go to.
    activations = NSWorkspace.shared.notificationCenter.addObserver(forName: NSWorkspace.didActivateApplicationNotification, object: nil, queue: .main) { [weak self] note in
      let app = note.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication
      MainActor.assumeIsolated { if let app, app.processIdentifier != getpid() { self?.lastOther = app } }
    }
    overlay.onPause = { [weak self] in self?.ownerPaused() }
    overlay.onResume = { [weak self] in self?.resume() }
    overlay.onStop = { [weak self] in self?.stop() }
    overlay.onExtend = { [weak self] in self?.extend() }
    OwnerAway.system.whenAway { [weak self] _ in self?.ownerLeft() }
  }

  /// A session asked for on the owner's screen: by which KOS, for which chat, what for, and when it says no by itself.
  struct Asking {
    let origin: String
    let conversation: String?
    let task: String
    let until: Date
  }

  /// The ask up on the owner's screen now.
  private(set) var asking: Asking?

  var live: LiveSession? { sessions.live }
  /// The fields KOS typed a secret into this session, which the chat's selection reader never reads.
  var typedFields: [AXUIElement] { secrets.typedFields }
  /// What the live session works in, in AppKit's screen points: its window, or its whole display.
  var liveTarget: CGRect? { sessions.live.map { Displays.cocoa($0.space.display.cg) } }
  /// The KOS the live session is for.
  var liveOrigin: String? { sessions.live == nil ? nil : sessions.origin }

  // MARK: Calls

  func handle(_ call: Call, from origin: String) async -> Data? {
    guard let method = CallMethod(rawValue: call.method) else {
      return try? Outbound.reply(id: call.id, error: .badRequest("\(call.method) is not a method this device knows."))
    }
    switch method {
    case .sessionBegin:
      return await answer(call) { try await self.countedStart(from: origin, call.params(SessionBeginParams.self)) }
    case .sessionEnd:
      return await answer(call) { try self.endForKOS(call.params(SessionRef.self), from: origin) }
    case .sessionStatus:
      // Said, not done: never behind an action in flight.
      return await answer(call) { try self.status(call.params(SessionStatusParams.self), from: origin) }
    case .clipboardRead:
      // No session: KOS asks the owner for each read on its own card, and never in a turn they are not at.
      return await answer(call) {
        try self.refuseWhilePaused()
        return try ClipboardResult.answer(call.params(ClipboardReadParams.self), from: SystemClipboard())
      }
    case .vaultKey:
      // No session either: the vault opens at login, with no one at the screen. Only the KOS on this Mac asks.
      return await answer(call) {
        try self.refuseWhilePaused()
        try self.hereOnly(origin)
        return VaultKeyResult(try VaultKeyStore.key())
      }
    case .vaultUnwrap:
      return await answer(call) {
        try self.refuseWhilePaused()
        try self.hereOnly(origin)
        let answered = try VaultUnwrap.answer(call.params(VaultUnwrapParams.self), key: VaultKeyStore.key())
        Log.app.notice("opened a vault slot for the KOS on this Mac")
        return answered
      }
    default:
      return await inTurn { await self.answer(call) { try await self.counted(method) { try await self.act(method, call, from: origin) } } }
    }
  }

  /// "Pause KOS on this Mac" refuses everything KOS asks of this Mac, in a session or out of one.
  private func refuseWhilePaused() throws {
    if settings.pausedHere { throw DeviceError(.denied, "KOS is paused on this Mac. The owner turns it back on in KOS for Mac.") }
  }

  /// The lock ended what was live (`ownerLeft`); a standing grant does not start it again behind the lock.
  private func refuseWhileAway() throws {
    if OwnerAway.system.isAwayNow { throw DeviceError(.away, "This Mac is locked, its display is off or its screen saver is up, or another user is in front, so no session started. Tell the owner what you needed it for.") }
  }

  /// Refused unless `origin` is the KOS running on this Mac.
  private func hereOnly(_ origin: String) throws {
    guard isHere(origin) else {
      throw DeviceError(.notHere, "Only the KOS on this Mac opens its vault with this Mac's key.")
    }
  }

  private func answer(_ call: Call, _ work: () async throws -> any Encodable) async -> Data? {
    do {
      return try Outbound.reply(id: call.id, result: try await work())
    } catch let error as DeviceError {
      return try? Outbound.reply(id: call.id, error: error)
    } catch {
      return try? Outbound.reply(id: call.id, error: DeviceError(.internal, error.localizedDescription))
    }
  }

  /// Runs `work` after every action before it has finished.
  private func inTurn<T>(_ work: @escaping () async -> T) async -> T {
    let before = queue
    let mine = Task { @MainActor in
      await before?.value
      return await work()
    }
    queue = Task { _ = await mine.value }
    return await mine.value
  }

  // MARK: Session

  private func begin(_ params: SessionBeginParams, from origin: String) async throws -> any Encodable {
    try Durations.validate(params.minutes)
    let edge = params.maxEdge ?? Limits.defaultMaxEdge
    guard Limits.maxEdgeRange.contains(edge) else {
      throw DeviceError.badRequest("maxEdge must be between \(Int(Limits.maxEdgeRange.lowerBound)) and \(Int(Limits.maxEdgeRange.upperBound)).")
    }
    let task = params.task.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !task.isEmpty else { throw DeviceError.badRequest("Say what the session is for in task.") }
    Log.session.notice("asked by \(params.requester, privacy: .public) for \(params.minutes, privacy: .public) min: \(task, privacy: .private)")
    // Paused on this Mac by the owner: nothing starts, whoever asks and whatever was allowed before.
    try refuseWhilePaused()
    try refuseWhileAway()
    try use.ask(params.session, from: origin, turn: params.turn)
    if let missing = SystemPermissions.missing(SystemPermissions.current()) {
      use.sessions.deny(params.session)
      throw DeviceError(.permission, missing)
    }

    let minutes: Int
    var picked: String
    let longest = settings.longestMinutes
    // What KOS may work in: the screen, or one of the windows open now. KOS's suggestion, if it made one, comes first.
    var windows = await WindowCatalog.windows(hiding: settings)
    let hidden: (String) -> Bool = { [settings] in settings.isHidden($0) }
    let reach = reach
    // What is asked for (AskedScope): the app KOS named, exactly (its name as the Mac shows it, or its bundle id),
    // whether or not it is open; the whole screen only when no app is named. Never the screen for want of a window.
    let askedApp = params.target?.app
    let scope = AskedScope.of(
      asked: askedApp, open: AppNames.pick(askedApp ?? "", from: windows.map { AppCandidate(name: $0.app, bundle: $0.bundle) }),
      known: { Apps.find(askedApp ?? "") })
    var suggested: WindowCatalog.Entry?
    // An app named with no window open: brought up once the owner, a grant or KOS's own approvals allow the session.
    var unopened: AppCandidate?
    var wanted = GrantTarget.screen
    switch scope {
    case .screen: break
    case .window(let app):
      if let refusal = reach.refusal(Reached.app(app)) {
        use.sessions.deny(params.session)
        throw refusal
      }
      suggested = windows.first { $0.bundle == app.bundle }
      wanted = suggested.flatMap { Apps.grantTarget(pid: $0.pid) } ?? .screen
    case .app(let app):
      do {
        if app.bundle == Bundle.main.bundleIdentifier { throw DeviceError(.target, "KOS works in nothing of KOS for Mac itself.") }
        if let refusal = reach.refusal(Reached.app(app)) { throw refusal }
      } catch {
        use.sessions.deny(params.session)
        throw error
      }
      unopened = app
      if let running = Apps.running(app) {
        wanted = Apps.grantTarget(pid: running.processIdentifier) ?? .app(bundle: app.bundle, team: nil)
      } else if let url = Apps.location(of: app, asked: askedApp ?? "") {
        wanted = await Task.detached(priority: .userInitiated) { Apps.grantTarget(bundle: app.bundle, at: url) }.value
      } else {
        wanted = .app(bundle: app.bundle, team: nil)
      }
    case .refused(let error):
      use.sessions.deny(params.session)
      throw error
    }
    let startsApp = unopened.map { Apps.running($0) == nil } ?? false
    // After the owner's Stop this KOS's next start asks once, unless they have typed to it in this Mac's chat since.
    let afterStop = stops.asks(origin, ownMessageAt: ownMessageAt(origin))
    let gate = SessionGate.decide(
      paused: settings.pausedHere, whole: use.start(now: .now), askFirst: settings.askFirst(for: origin), afterStop: afterStop, startsApp: startsApp, target: wanted, kos: origin,
      grants: settings.grants, hidden: hidden)
    // What the session starts on when nobody picks: the named app's window, the named app itself, else the screen.
    let preset = suggested.map { String($0.id) } ?? (unopened == nil ? TargetChoice.screen : AskedScope.appChoice)
    if gate == .refused {
      use.sessions.deny(params.session)
      try refuseWhilePaused()
    }
    if case .notInWhole(let error) = gate {
      use.sessions.deny(params.session)
      throw error
    }
    var allowed: GrantTarget?
    var standing = false
    if case .whole = gate {
      // The owner's one yes was turning the mode on: no ask, until its own end.
      minutes = longest
      picked = preset
      Log.session.notice("starts in Whole screen")
      if settings.sounds { NSSound(named: "Tink")?.play() }
    } else if case .granted(let by) = gate {
      // The owner said Always for this on this Mac: no ask, a sound and the border as the signs, their longest session at most.
      minutes = Durations.unattended(requested: params.minutes, longest: longest)
      picked = preset
      allowed = by
      standing = true
      Log.session.notice("starts on a standing grant")
      if settings.sounds { NSSound(named: "Tink")?.play() }
    } else if gate == .ask {
      // What each choice is as a grant: an app nobody signed can be allowed this time, never always.
      let targets = Dictionary(uniqueKeysWithValues: windows.map { (String($0.id), Apps.grantTarget(pid: $0.pid)) })
      // The named app with no window open is a choice of its own, named as what it is: the ask says exactly what is given.
      let unopenedChoice = unopened.map { app in
        TargetChoice(id: AskedScope.appChoice, title: "No window open yet", app: app.name, icon: Apps.running(app)?.icon, keepable: wanted.keepable)
      }
      let choices = [TargetChoice(id: TargetChoice.screen, title: TargetChoice.anyApp, app: nil, icon: nil)]
        + (unopenedChoice.map { [$0] } ?? [])
        + windows.map {
          TargetChoice(
            id: String($0.id), title: $0.title, app: $0.app, icon: NSRunningApplication(processIdentifier: $0.pid)?.icon,
            keepable: (targets[String($0.id)] ?? nil)?.keepable ?? false)
        }
      let request = ConsentPrompt.Request(
        task: task, requester: params.requester, kos: kosName(origin), face: faceOf(origin),
        chat: params.conversation.flatMap { chatLink(origin, $0) },
        offered: Durations.offered(requested: params.minutes, longest: longest), longest: longest, wait: settings.promptWaitSeconds,
        targets: choices, target: preset, suggested: suggested?.app ?? unopened?.name,
        chime: settings.sounds,
        showsWeb: { [tree] id in
          guard let pid = windows.first(where: { String($0.id) == id })?.pid else { return false }
          return await Task.detached(priority: .utility) { WebContent.shows(under: tree.application(pid), tree) }.value
        })
      asking = Asking(origin: origin, conversation: params.conversation, task: task, until: Date().addingTimeInterval(TimeInterval(request.wait)))
      onChange?()
      let answer = await consent.ask(request)
      asking = nil
      onChange?()
      switch answer {
      case .allowed(let chosen, let target, let always):
        // Allowed: the one answer, beside their own words in the chat, that ends a Stop. A no or a lapse left it standing.
        stops.allowed(origin)
        minutes = chosen
        picked = target
        // What they allowed is what they picked, not what KOS suggested.
        let target = windows.first { String($0.id) == picked }.flatMap { Apps.grantTarget(pid: $0.pid) }
          ?? (picked == TargetChoice.screen ? GrantTarget.screen : picked == AskedScope.appChoice ? wanted : nil)
        allowed = target
        if always, let target {
          let name = windows.first { String($0.id) == picked }?.app ?? (picked == AskedScope.appChoice ? unopened?.name : nil) ?? ""
          if settings.allow(target, for: origin, name: name) {
            standing = true
            Log.session.notice("the owner made a standing grant")
          }
        }
      case .denied:
        Log.session.notice("declined by the owner")
        use.sessions.deny(params.session)
        throw DeviceError(.denied, "The owner declined on this Mac.")
      case .unanswered:
        Log.session.notice("nobody answered")
        use.sessions.deny(params.session)
        return SessionNotGrantedResult(reason: .unanswered)
      case .withdrawn:
        Log.session.notice("withdrawn before an answer")
        // Taken down by the lock, not by KOS: said as that.
        if sessions.leftBehind(params.session) { try sessions.standing(params.session) }
        use.sessions.deny(params.session)
        return SessionNotGrantedResult(reason: .withdrawn)
      }
    } else {
      // The owner chose, on this Mac, to let KOS's approval queue decide: the window KOS named, if open, else the screen.
      minutes = Durations.unattended(requested: params.minutes, longest: longest)
      picked = preset
      // Nothing asked, so a sound is the owner's first sign KOS has the Mac, beside the border.
      if settings.sounds { NSSound(named: "Tink")?.play() }
    }

    // The named app with no window: brought up now that the session is allowed, and the session is its first window.
    // One that opens none is said so; the session never becomes the screen in its place.
    if picked == AskedScope.appChoice, let app = unopened {
      // Still a start being asked for while the app comes up: the menu's Stop KOS and the stop key end it, as they
      // end an ask, and a Stop meanwhile leaves nothing to give when the window arrives.
      asking = Asking(origin: origin, conversation: params.conversation, task: task, until: Date().addingTimeInterval(TimeInterval(Self.windowChecks) / 4))
      onChange?()
      defer {
        asking = nil
        onChange?()
      }
      do {
        _ = try await Apps.open(app, asked: askedApp ?? "")
        var found: WindowCatalog.Entry?
        for _ in 0..<Self.windowChecks where found == nil {
          try await Task.sleep(nanoseconds: 250_000_000)
          // A Stop, a lock or the owner taking the Mac meanwhile: nothing comes of the start.
          try use.standing(params.session, now: .now)
          windows = await WindowCatalog.windows(hiding: settings)
          found = windows.first { $0.bundle == app.bundle }
        }
        try use.standing(params.session, now: .now)
        guard let found else { throw AskedScope.noWindow }
        picked = String(found.id)
        suggested = found
      } catch {
        use.sessions.deny(params.session)
        throw error
      }
    }
    let target: SessionTarget
    let frame: CGRect
    let id: CGDirectDisplayID
    let window = windows.first { String($0.id) == picked }
    // The screen is given only when the screen is what was picked: a picked window that has gone is refused, not widened.
    if case .refused(let error) = AskedScope.given(picked: picked, screenChoice: TargetChoice.screen, windowThere: window != nil) {
      use.sessions.deny(params.session)
      throw error
    }
    if let window {
      frame = WindowCatalog.frame(of: window.id) ?? window.frame
      target = .window(id: window.id, pid: window.pid, app: window.app, title: window.title)
      id = Self.display(at: CGPoint(x: frame.midX, y: frame.midY))
    } else {
      id = Displays.underCursor()
      frame = CGDisplayBounds(id)
      target = .screen(display: id)
    }
    // The owner may have paused KOS while the windows were read or the ask was up: decided again, and paused wins.
    if settings.pausedHere {
      use.sessions.deny(params.session)
      try refuseWhilePaused()
    }
    let space = Space(display: Rect(frame), maxEdge: edge)
    use.sessions.idleLimit = TimeInterval(settings.idleMinutes * 60)
    kosHosts = params.kosHosts ?? []
    let session = try use.grant(
      params.session, task: task, requester: params.requester, conversation: params.conversation, minutes: minutes, target: target, space: space, now: .now)
    display = id
    maxEdge = edge
    // In Whole screen it stands on the mode, whatever it was asked on.
    let onGrant = standing && !use.inWhole
    grantInUse = onGrant ? allowed : nil
    grantKOS = onGrant ? origin : nil
    // Said before the overlay is up, so the bar comes up as Whole screen's when the session is in it.
    drawWhole()
    Log.session.notice("live for \(minutes, privacy: .public) min in \(picked == TargetChoice.screen ? "the screen" : "one window", privacy: .public)")
    if case .window = target {
      overlay.show(display: id, task: task, until: session.until, face: faceOf(origin), window: frame)
      // Up front, as a shared window is, so KOS's first look is at it.
      if let window = windows.first(where: { String($0.id) == picked }) { await WindowCatalog.raise(window) }
    } else {
      overlay.show(display: id, task: task, until: session.until, face: faceOf(origin))
      // The app KOS said it would work in, up front once, so its first look is at it; the screen is still all shared.
      // One with no window open is started, as `app.open` would: a name nothing answers to changes nothing.
      if let suggested { await WindowCatalog.raise(suggested) }
    }
    // The owner allowed it in KOS for Mac's own prompt or asked in its chat: the keyboard goes to what the session
    // works in, once their hands are off the keys; if they keep typing it stays theirs, and the first key step asks again.
    if ownKeyboard.held, !ownKeyboard.alert, (try? await waitForOwnerTyping()) != nil, use.refusal(of: session.id, now: .now) == nil { await handKeys(to: session) }
    // Raising the window and the owner's typing take a while: a lock or a Stop meanwhile ended it, and it does not begin.
    try sessions.standing(params.session)
    owner.start(grace: Self.handOverGrace, takeover: settings.takeover)
    awayLooks = AwayLooks()
    ticker = Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { [weak self] _ in
      MainActor.assumeIsolated { self?.tick() }
    }
    if case .window = target {
      follower = Timer.scheduledTimer(withTimeInterval: 0.2, repeats: true) { [weak self] _ in
        MainActor.assumeIsolated { self?.followWindow() }
      }
    }
    onChange?()
    return SessionBeginResult(until: Int64(session.until.timeIntervalSince1970 * 1000), space: space.size, target: target.info,
      // Turned on while the ask was up, too: the session is in it from its first step.
      auto: use.inWhole ? .wholeScreen(paymentsAsk: settings.paymentsAsk) : SessionAuto.of(allowed))
  }

  private static func display(at point: CGPoint) -> CGDirectDisplayID {
    var id = CGMainDisplayID()
    var count: UInt32 = 0
    _ = CGGetDisplaysWithPoint(point, 1, &id, &count)
    return count > 0 ? id : CGMainDisplayID()
  }

  /// The window KOS works in moved, was resized, went to another display, or closed: the session follows, or ends.
  private func followWindow() {
    guard let session = sessions.live, case .window(let id, _, _, _) = session.target else { return }
    guard let frame = WindowCatalog.frame(of: id) else { return end(.window) }
    use.sessions.follow(Rect(frame))
    if !overlay.follow(window: frame) {
      let next = Self.display(at: CGPoint(x: frame.midX, y: frame.midY))
      display = next
      overlay.show(display: next, task: session.task, until: session.until, face: sessions.origin.map(faceOf) ?? .kos, window: frame)
      overlay.setPaused(session.paused)
    }
  }

  /// Before KOS acts in its window: the window as it is now, in front, or the session is over.
  private func bringForward(_ session: LiveSession) async throws -> LiveSession {
    guard case .window(let id, let pid, let app, let title) = session.target else { return session }
    guard let frame = WindowCatalog.frame(of: id) else {
      end(.window)
      throw DeviceError(.noSession, "The window KOS was given has closed.")
    }
    use.sessions.follow(Rect(frame))
    if !WindowCatalog.isFront(id) || NSWorkspace.shared.frontmostApplication?.processIdentifier != pid {
      await WindowCatalog.raise(WindowCatalog.Entry(id: id, pid: pid, app: app, bundle: "", title: title, frame: frame))
    }
    return sessions.live ?? session
  }

  /// An app brought to the front by its name or bundle id, started if it is not running: how a session that has the
  /// whole screen gets to an app. A session given one window opens nothing but that window's own app. Never an app
  /// on the hidden list, never KOS for Mac itself. The answer says whether the app is in front now.
  private func open(_ asked: String, start approved: Bool, for kos: String, in session: LiveSession) async throws -> AppOpenResult {
    let found: AppCandidate
    switch Apps.find(asked) {
    case .one(let app): found = app
    case .none: throw DeviceError.badRequest("No app on this Mac answers to that name. Give its name as the Mac shows it, or its bundle id.")
    case .several: throw DeviceError.badRequest("More than one app on this Mac has that name. Give its bundle id.")
    }
    if found.bundle == Bundle.main.bundleIdentifier { throw DeviceError(.target, "KOS opens nothing of KOS for Mac itself.") }
    if let refusal = reach.refusal(Reached.app(found)) { throw refusal }
    if case .window(_, let pid, _, _) = session.target {
      guard NSRunningApplication(processIdentifier: pid)?.bundleIdentifier == found.bundle else {
        throw DeviceError(.target, "This session was given one window; it opens no other app.")
      }
      _ = try await bringForward(session)
      return AppOpenResult(app: found.name, launched: false, front: Targets.frontmost()?.processIdentifier == pid)
    }
    // Bringing a running app forward is one thing; starting one is another. An app that is not running is started
    // unasked only on its own grant, never the screen's: otherwise it is said not to be running, and KOS asks the owner.
    if Apps.running(found) == nil {
      // Reading a signature hashes the app's files, which for a large one takes seconds: off the main thread, and
      // the session checked again after, as every slow question is.
      let target: GrantTarget
      if let url = Apps.location(of: found, asked: asked) {
        target = await Task.detached(priority: .userInitiated) { Apps.grantTarget(bundle: found.bundle, at: url) }.value
      } else {
        target = .app(bundle: found.bundle, team: nil)
      }
      if let stopped = interruption(for: session.id) { throw stopped }
      guard use.inWhole || SessionGate.mayStart(target, for: kos, approved: approved, grants: settings.grants, hidden: { [settings] in settings.isHidden($0) }) else {
        return AppOpenResult(app: found.name, launched: false, front: false, running: false)
      }
    }
    let (app, launched) = try await Apps.open(found, asked: asked)
    // A moment for it to come to the front; whether it did is said, not assumed.
    for _ in 0..<Self.frontChecks where Targets.frontmost()?.processIdentifier != app.processIdentifier {
      try await Task.sleep(nanoseconds: 100_000_000)
    }
    if let stopped = interruption(for: session.id) { throw stopped }
    Log.session.notice("opened \(found.bundle, privacy: .public)\(launched ? ", started" : "", privacy: .public)")
    return AppOpenResult(app: found.name, launched: launched, front: Targets.frontmost()?.processIdentifier == app.processIdentifier)
  }

  /// How many times, a quarter of a second apart, a named app's first window is looked for after it is brought up.
  private static let windowChecks = 40

  /// How many times, a tenth of a second apart, an app is looked for in front after it is asked there.
  private static let frontChecks = 30

  /// What KOS says the session is at: the bar and the menu bar say it. A status for a session this KOS does not hold is let be.
  private func status(_ params: SessionStatusParams, from origin: String) throws -> EmptyResult {
    if let skipped = params.skipped, use.inWhole, sessions.owns(origin), sessions.live?.id == params.session { done.wouldHaveAsked(skipped) }
    guard use.sessions.status(params.session, from: origin, step: params.step, waiting: params.waiting), let session = sessions.live else { return EmptyResult() }
    overlay.setStatus(step: session.step, waiting: session.waiting)
    onChange?()
    return EmptyResult()
  }

  /// KOS ended it. Already over is fine: an end crossing an expiry is not an error. Another KOS's session is not this one's to end.
  private func endForKOS(_ ref: SessionRef, from origin: String) throws -> EmptyResult {
    // The owner's Stop on the chat, pressed off this Mac: remembered for that KOS as one pressed here is. Said by the
    // KOS itself, it can only make its own next start ask.
    if ref.stopped == true, ShutOff.remembers(stopOf: ref.session, wholeOn: whole.kos == origin) { stops.stopped(origin, now: Date()) }
    // Whole screen can be turned off from there, with a session or none, and never on.
    if let why = whole.ended(by: origin, stopped: ref.stopped == true, halted: ref.halted == true) { endWhole(why) }
    guard sessions.owns(origin) else { return EmptyResult() }
    switch sessions.phase {
    case .asking(let id) where id == ref.session:
      // Withdrawn as the owner pressed Allow: the yes on its way grants nothing.
      consent.cancel()
      use.sessions.deny(id)
    case .live(let session) where session.id == ref.session:
      end(nil)
    default:
      break
    }
    return EmptyResult()
  }

  /// Ends the session; tells KOS why unless KOS is who ended it or the line is gone.
  private func end(_ reason: EndReason?) {
    let origin = sessions.origin
    let ended = reason == .away ? use.sessions.ownerLeft() : use.sessions.end()
    consent.cancel()
    guard let id = ended else { return }
    injector.letGo()
    Log.session.notice("ended: \(reason?.rawValue ?? "by KOS or the line", privacy: .public)")
    if settings.sounds, reason != .quit { NSSound(named: "Pop")?.play() }
    owner.stop()
    ticker?.invalidate()
    ticker = nil
    follower?.invalidate()
    follower = nil
    display = nil
    grantInUse = nil
    grantKOS = nil
    secrets.end()
    indexer.forget()
    kosHosts = []
    overlay.hide()
    drawWhole()
    if let reason, let origin { emit(.sessionEnded, SessionEndedEvent(session: id, reason: reason), to: origin) }
    onChange?()
  }

  private func tick() {
    // A notice missed ends it, and the listening with it, two seconds late rather than never.
    if awayLooks.saw(away: OwnerAway.system.isAwayNow) { return OwnerAway.system.leftUnsaid() }
    if let reason = sessions.due(Date()) { end(reason) }
  }

  // MARK: The owner

  /// The owner's own hand, or the bar's Pause: said even of a session paused already, since a pause their voice
  /// made (the chat's) is theirs to hand back from now on.
  private func ownerPaused() {
    onOwnerHand?()
    pause()
  }

  /// The ask this Mac is showing the owner for the live session, by id, when there is one.
  var askShowing: () -> String? = { nil }

  /// The owner's own hand on the Mac: a takeover. While an ask of the session's is showing here it may only be on
  /// its way to answer, which `ownerAnswered` then decides; once paused, a key says it was not.
  private func ownerInput(_ kind: OwnerHand.Kind) {
    if kind == .key { lastOwnerKey = Date() }
    if sessions.live?.paused == true { return use.sessions.ownerInput(kind) }
    pause(showing: kind == .key ? nil : askShowing())
  }

  /// This Mac saw the owner answer an ask it was showing: a pause that was only their hand going to it ends, and KOS
  /// is told it was an answer and not a takeover. Any other pause is theirs to hand back (Sessions.answered).
  func ownerAnswered(_ ask: String) {
    guard let id = use.answered(ask: ask, now: Date()) else { return }
    Log.session.notice("resumed: the pause was the owner answering")
    overlay.setPaused(false)
    owner.ignorePointer(for: Self.handOverGrace)
    emit(.sessionResumed, SessionResumedEvent(session: id, answered: true), to: sessions.origin)
    onChange?()
  }

  /// The owner's Pause, on the bar, in the menu or the window: a takeover, and nothing but Hand back ends it.
  func pause() { pause(showing: nil) }

  private func pause(showing ask: String?) {
    let id = redrawing { $0.pause(now: Date(), showing: ask) }
    guard let id else { return }
    Log.session.notice("paused: the owner took over")
    overlay.setPaused(true)
    emit(.sessionPaused, SessionPausedEvent(session: id), to: sessions.origin)
    onChange?()
  }

  /// The owner scrolled and kept KOS working: KOS hears it, and looks again before its next action.
  func scrolled() {
    guard let id = use.sessions.scroll() else { return }
    emit(.sessionScrolled, SessionScrolledEvent(session: id), to: sessions.origin)
  }

  /// The owner's hands are on the Mac this moment: a button of the pointer is down, or, asked of words they spoke
  /// (typed ones end with their own Return), a key of theirs fell within the typing wait.
  func ownerBusy(spoken: Bool) -> Bool {
    NSEvent.pressedMouseButtons != 0 || (spoken && OwnerTyping.wait(lastKey: lastOwnerKey, now: Date()) > 0)
  }

  /// Hand back. A press of Hand back leaves the pointer moving off the button, which is not a takeover, so the
  /// pointer is not watched for a moment, and the same after a press of the microphone. Handed back by what
  /// hands-free heard there was no press: the pointer takes over at once.
  func resume(byVoice: Bool = false) {
    guard let id = redrawing({ $0.handBack(heard: byVoice, now: Date()) }) else { return }
    Log.session.notice("resumed byVoice=\(byVoice, privacy: .public)")
    overlay.setPaused(false)
    if !byVoice { owner.ignorePointer(for: Self.handOverGrace) }
    emit(.sessionResumed, SessionResumedEvent(session: id), to: sessions.origin)
    onChange?()
  }

  /// The owner's Stop, from the bar, the menu or the chat: the session or the ask ends here at once.
  func stop(_ reason: OwnerStop.Reason = .pressed) {
    // Remembered for the KOS that was at work or asking: its next start asks, grant or not (Stops).
    // A grant removed is no Stop of Whole screen's: a session on a grant is not in it (turnOnWhole).
    let ofWhole = reason == .pressed ? whole.kos : nil
    for origin in Set([sessions.origin, ofWhole].compactMap { $0 }) { stops.stopped(origin, now: Date()) }
    if let origin = sessions.origin {
      let conversation = sessions.live?.conversation ?? asking?.conversation
      onOwnerStop?(origin, conversation, reason)
    }
    if ofWhole != nil { endWhole(.owner) }
    end(.owner)
  }

  // MARK: Whole screen

  /// Turned on by the owner's own switch on this Mac, for one KOS: their hand proven, and everything it needs read
  /// again after. A session of that KOS's owner's turn already live is in it from its next step; one waiting on its
  /// ask still asks.
  func turnOnWhole(for kos: String) async throws {
    guard WholeScreen.offered, let proof = await HandProof.ask(hand, reason: "turn on Whole screen. KOS will not ask before it acts") else { return }
    let minutes = settings.wholeMinutes
    let session = try use.turnOn(proof, for: kos, minutes: minutes, ready: ready(for: kos), now: .now)
    stops.allowed(kos)
    done = WholeTally()
    Log.session.notice("Whole screen on for \(minutes, privacy: .public) min")
    var looks = AwayLooks()
    let ticker = Timer(timeInterval: 1, repeats: true) { [weak self] _ in
      MainActor.assumeIsolated {
        let away = looks.saw(away: OwnerAway.system.isAwayNow)
        if let self, let why = self.whole.over(.now, ready: self.ready(for: kos, unlocked: !away)) { self.endWhole(why) }
      }
    }
    // Counted while a menu is open too: its time runs out whatever the owner is looking at.
    RunLoop.main.add(ticker, forMode: .common)
    wholeTicker = ticker
    if session != nil {
      // It stands on the mode now and ends with it, whatever becomes of the grant it began on.
      grantInUse = nil
      grantKOS = nil
      tellWhole()
    }
    drawWhole()
    onChange?()
  }

  /// What it needs to be on for `kos`, as the Mac stands now.
  func ready(for kos: String, unlocked: Bool? = nil) -> WholeScreen.Ready {
    WholeScreen.Ready(
      unlocked: unlocked ?? !OwnerAway.system.isAwayNow, permitted: SystemPermissions.missing(SystemPermissions.current()) == nil, pausedHere: settings.pausedHere, lineUp: lineUp(kos))
  }

  /// Its session's KOS is told that it is in the mode, and how that stands.
  private func tellWhole() {
    guard use.inWhole, let session = sessions.live else { return }
    emit(.sessionWhole, SessionWholeEvent(session: session.id, on: true, until: session.until, paymentsAsk: settings.paymentsAsk), to: sessions.origin)
  }

  /// The owner's choice, in Settings: from the next step of a session in the mode too.
  func setPaymentsAsk(_ on: Bool) {
    settings.paymentsAsk = on
    tellWhole()
  }

  /// The borders and the bar say where it stands, unless what is live is none of it (`ScreenUse.shown`).
  private func drawWhole() {
    let until = use.shown == .whole ? whole.until(.now) : nil
    overlay.setWhole(until.map { .init(until: $0, paused: whole.phase == .paused, face: whole.kos.map(faceOf) ?? .kos) })
  }

  /// Something the owner did to the session and the mode, drawn where the mode stands otherwise after it.
  private func redrawing(_ change: (inout ScreenUse) -> String?) -> String? {
    let before = whole.phase
    let id = change(&use)
    if whole.phase != before {
      drawWhole()
      onChange?()
    }
    return id
  }

  /// Which apps the session may reach.
  private var reach: AppReach { AppReach(hidden: settings.hiddenApps, whole: use.inWhole, never: settings.neverTouch) }

  /// Off, and the session in it ends with it. Only the owner's switch turns it on again.
  private func endWhole(_ why: WholeScreen.End) {
    let ends = use.inWhole
    let log = whole.kos.flatMap(logLink)
    guard use.endWhole() else { return }
    wholeTicker?.invalidate()
    wholeTicker = nil
    Log.session.notice("Whole screen off: \(why.rawValue, privacy: .public)")
    if ends { end(why.session) }
    drawWhole()
    if why != .quit { overlay.noteEnd(done.words, log: log.map { url in { NSWorkspace.shared.open(url) } }) }
    onChange?()
  }

  // MARK: The owner's grants and their pause

  /// A standing grant removed in Settings: gone at once, and a live session started on it ends with it.
  func removeGrant(_ target: GrantTarget, for kos: String) {
    settings.editGrants { $0.remove(target, for: kos) }
    if ShutOff.ends(sessionOn: grantInUse, of: grantKOS, removed: target, from: kos) { stop(.grantRemoved) }
  }

  func removeAllGrants() {
    settings.editGrants { $0.removeAll() }
    if ShutOff.ends(sessionOn: grantInUse, of: grantKOS, removed: nil, from: nil) { stop(.grantRemoved) }
  }

  /// A KOS unpaired: its grants are gone with it (Settings.forget), and a session of its that started on one ends.
  func forgot(kos: String) {
    stops.forget(kos: kos)
    if whole.kos == kos { endWhole(.line) }
    if ShutOff.ends(sessionOn: grantInUse, of: grantKOS, removed: nil, from: kos) { stop(.grantRemoved) }
  }

  /// "Pause KOS on this Mac": on, whatever is live or being asked ends now, and nothing starts until it is off.
  /// False when the change could not be kept (the Keychain refused it): the switch stays as it was.
  @discardableResult
  func setPausedHere(_ on: Bool) -> Bool {
    settings.pausedHere = on
    if ShutOff.ends(pausing: on) { stop() }
    return settings.pausedHere == on
  }

  /// The owner gave KOS fifteen more minutes; KOS hears the new end.
  func extend() {
    guard let until = use.extend(now: .now) else { return }
    drawWhole()
    overlay.setUntil(until)
    if let id = sessions.live?.id { emit(.sessionExtended, SessionExtendedEvent(session: id, until: until), to: sessions.origin) }
    onChange?()
  }

  /// The line to a KOS dropped: its session does not outlive it. Another KOS's goes on.
  func lineDropped(from origin: String) {
    if whole.kos == origin { endWhole(.line) }
    guard sessions.owns(origin) else { return }
    end(nil)
  }

  /// The Mac locked, slept, showed its screen saver or changed user: what is live or being asked for ends, and only a
  /// new start begins another. Not a Stop: the owner's standing grants and their next start are as they were.
  private func ownerLeft() {
    endWhole(.away)
    end(.away)
  }

  func quitting() {
    endWhole(.quit)
    end(.quit)
  }

  private func emit<D: Encodable>(_ name: EventName, _ data: D, to origin: String?) {
    guard let origin, let message = try? Outbound.event(name, data: data) else { return }
    send?(origin, message)
  }

  // MARK: Actions

  /// A step done in Whole screen, or refused there, as the bar and the note at its end say it.
  private func counted(_ method: CallMethod, _ act: () async throws -> any Encodable) async throws -> any Encodable {
    // Before it: a step the mode's end cuts short was one of its steps.
    let counts = use.inWhole
    do {
      let answer = try await act()
      if counts {
        done.did(method)
        overlay.setRefused(done.refusal)
      }
      return answer
    } catch let error as DeviceError {
      if counts {
        done.failed(method, error)
        overlay.setRefused(done.refusal)
      }
      throw error
    }
  }

  /// A start its own chats asked for and this Mac refused, in an app the mode refuses, is one of its refusals too.
  private func countedStart(from origin: String, _ params: SessionBeginParams) async throws -> any Encodable {
    do {
      return try await begin(params, from: origin)
    } catch let error as DeviceError {
      if whole.covers(origin, turn: params.turn) {
        done.failed(.sessionBegin, error)
        overlay.setRefused(done.refusal)
      }
      throw error
    }
  }

  private func act(_ method: CallMethod, _ call: Call, from origin: String) async throws -> any Encodable {
    switch method {
    case .screenCapture:
      let p = try call.params(CaptureParams.self)
      let session = try authorize(p.session, from: origin, needs: .screen)
      let picture = try await look(session, p)
      // A look KOS made only to judge a step (no picture, nothing shown to the model) is not the look after the owner scrolled.
      if p.region == nil, p.picture != .never { use.sessions.looked() }
      return picture

    case .elementAct:
      let p = try call.params(ElementActParams.self)
      let session = try await bringForward(try authorize(p.session, from: origin, needs: .input))
      let acted = try await elementAct(p, in: session)
      return ElementActResult(cursor: cursor(in: session).cursor, unconfirmed: !acted.confirmed, by: acted.by, effect: acted.effect, holds: acted.holds, around: acted.around)

    case .appOpen:
      let p = try call.params(AppOpenParams.self)
      return try await open(p.app, start: p.start == true, for: origin, in: try authorize(p.session, from: origin, needs: .input))

    case .elementAt:
      let p = try call.params(ElementAtParams.self)
      let session = try await bringForward(try authorize(p.session, from: origin, needs: .input))
      return try await elementAt(p, in: session)

    case .pointerMove:
      let p = try call.params(MoveParams.self)
      let session = try await bringForward(try authorize(p.session, from: origin, needs: .input))
      let target = try globalPoint(p.x, p.y, in: session)
      await overlay.clear([target])
      try await throughOwnWindows(at: [target]) { [injector] in try await injector.move(to: target) }
      return cursor(in: session)

    case .pointerClick:
      let p = try call.params(ClickParams.self)
      let session = try await bringForward(try authorize(p.session, from: origin, needs: .input))
      let count = p.count ?? 1
      guard (1...3).contains(count) else { throw DeviceError.badRequest("count must be 1, 2 or 3.") }
      let modifiers = try KeyCombo.modifiers(named: p.modifiers ?? [])
      let (target, verify) = try await place(p.x, p.y, ref: p.ref, expect: p.expect, in: session)
      let button = p.button ?? .left
      // While a field KOS typed a secret into has focus: one plain click in it, and no menu item off the short list.
      try secrets.refuseClick(at: Point(target), button: button, count: count, modifiers: modifiers, pid: Targets.frontmost()?.processIdentifier)
      await overlay.clear([target])
      try await throughOwnWindows(at: [target], verify: verify) { [injector] in try await injector.click(at: target, button: button, count: count, modifiers: modifiers) }
      overlay.ripple(at: target)
      return cursor(in: session)

    case .pointerDrag:
      let p = try call.params(DragParams.self)
      let session = try await bringForward(try authorize(p.session, from: origin, needs: .input))
      let from = try globalPoint(p.from.x, p.from.y, in: session)
      let to = try globalPoint(p.to.x, p.to.y, in: session)
      try secrets.refuseDrag(from: Point(from), pid: Targets.frontmost()?.processIdentifier)
      await overlay.clear([from, to])
      try await throughOwnWindows(at: [from, to], verify: try ends(p.expect, from: from, to: to, in: session)) { [injector] in try await injector.drag(from: from, to: to) }
      return cursor(in: session)

    case .pointerScroll:
      let p = try call.params(ScrollParams.self)
      let session = try await bringForward(try authorize(p.session, from: origin, needs: .input))
      guard p.dx.isFinite, p.dy.isFinite, abs(p.dx) <= Limits.scrollLines, abs(p.dy) <= Limits.scrollLines else {
        throw DeviceError.badRequest("dx and dy are lines, at most \(Int(Limits.scrollLines)) either way.")
      }
      let (target, verify) = try await place(p.x, p.y, ref: p.ref, expect: p.expect, in: session)
      await overlay.clear([target])
      try await throughOwnWindows(at: [target], verify: verify) { [injector] in try await injector.scroll(at: target, dx: Int(p.dx.rounded()), dy: Int(p.dy.rounded())) }
      return cursor(in: session)

    case .keysType:
      let p = try call.params(TypeParams.self)
      let session = try await bringForward(try authorize(p.session, from: origin, needs: .input))
      guard p.text.count <= Limits.typedCharacters else {
        throw DeviceError.badRequest("text is at most \(Limits.typedCharacters) characters; send it in parts.")
      }
      try await refuseKeys(in: session)
      try secrets.refuseTyping(pid: Targets.frontmost()?.processIdentifier)
      try await checkKeys(p.expect, in: session)
      try await injector.type(Typing.steps(for: p.text))
      return cursor(in: session)

    case .keysPress:
      let p = try call.params(PressParams.self)
      let session = try await bringForward(try authorize(p.session, from: origin, needs: .input))
      let combo = try KeyCombo.parse(p.keys)
      let times = p.repeat ?? 1
      guard (1...Limits.pressRepeats).contains(times) else {
        throw DeviceError.badRequest("repeat must be from 1 to \(Limits.pressRepeats).")
      }
      if let refusal = OwnKeys.refusal(combo, talk: talkKey().combo) ?? (use.inWhole ? RefusedApps.refusal(combo) : nil) { throw refusal }
      await yieldKeys?()
      // In a field KOS typed a secret into, only moving on from it goes through, a password field or not.
      let movesOn = try secrets.allowsPress(combo, pid: Targets.frontmost()?.processIdentifier)
      stepGuard?.movesOn = movesOn
      try await refuseKeys(in: session, secureAllowed: movesOn)
      try await checkKeys(p.expect, in: session)
      try await injector.press(combo, times: times)
      return cursor(in: session)

    case .keysFocus:
      let p = try call.params(SessionRef.self)
      let session = try await bringForward(try authorize(p.session, from: origin, needs: .input))
      await yieldKeys?()
      try await waitForOwnerTyping()
      if ownKeyboard.held, !ownKeyboard.alert { await handKeys(to: session) }
      let scene = secretScene(in: session)
      if scene.own { throw DeviceError(.target, "KOS for Mac itself is in front; a secret is never typed into its windows or its menu.") }
      if let refusal = reach.refusal(Reached.app(Targets.frontmost())) { throw refusal }
      stepGuard?.movesOn = true
      try stepGuard?.hold(.keys(nil))
      try secrets.refuseOwnPage(focusedIn: scene.pid, hosts: ownHosts, browser: Browsers.contains(scene.front?.bundle))
      return FocusResult(app: scene.front, field: scene.pid.flatMap { secrets.describe(pid: $0, bundle: scene.front?.bundle) })

    case .keysSecret:
      // The value is read into a buffer typed from and zeroed after; nothing here logs, shows or answers it.
      let p = try call.params(SecretTypeParams.self)
      let session = try await bringForward(try authorize(p.session, from: origin, needs: .input))
      await yieldKeys?()
      try await waitForOwnerTyping()
      if ownKeyboard.held, !ownKeyboard.alert { await handKeys(to: session) }
      do {
        let front = Targets.frontmost()
        try secrets.refuseOwnPage(focusedIn: front?.processIdentifier, hosts: ownHosts, browser: Browsers.contains(front?.bundleIdentifier))
        let typed = try await secrets.type(
          p, buffer: SecretBuffer(p.text), live: session.id, scene: { [unowned self] in secretScene(in: session) }, keys: injector)
        Log.session.notice("a secret was typed")
        return typed
      } catch let error as DeviceError {
        Log.session.notice("a secret was refused: \(error.code.rawValue, privacy: .public)")
        throw error
      }

    case .sessionBegin, .sessionEnd, .sessionStatus, .clipboardRead, .vaultKey, .vaultUnwrap:
      throw DeviceError(.internal, "\(method.rawValue) is not an action.")
    }
  }

  /// Longest wait a caller may ask for, for the screen to settle before a picture.
  private static let settleLimit = 1_000

  private func capture(_ authorized: LiveSession, region: Rect?, settle: Int? = nil) async throws -> CaptureResult {
    guard let display else { throw DeviceError(.noSession, "The session has no display.") }
    // A window is pictured where it is now, whatever covers it; it need not be in front to be seen.
    var session = authorized
    if case .window(let id, _, _, _) = session.target {
      guard let frame = WindowCatalog.frame(of: id) else {
        end(.window)
        throw DeviceError(.noSession, "The window KOS was given has closed.")
      }
      use.sessions.follow(Rect(frame))
      session = sessions.live ?? session
    }
    var source: CGRect?
    var pixels = session.space.size
    if let region {
      let part = try session.space.regionToGlobal(region)
      source = part.cg
      let scale = Displays.screen(for: display)?.backingScaleFactor ?? 2
      pixels = Space.captureSize(of: part, backingScale: scale, maxEdge: maxEdge)
    }
    // Every field KOS typed a secret into, and a password field in focus, blacked out, read afresh for each shot just
    // before and after it; none is pictured while one in focus cannot be found.
    let pageMasked = Flag()
    let masks: () throws -> [CGRect] = { [secrets] in
      let found = try secrets.masks(pid: Targets.frontmost()?.processIdentifier)
      if found.pageMasked { pageMasked.on = true }
      return found.rects.map(\.cg)
    }
    let take: () async throws -> ScreenCapturer.Shot
    if case .window(let id, _, _, _) = session.target {
      let frame = session.space.display.cg
      take = { [capturer] in try await capturer.capture(window: id, frame: frame, region: source, pixels: pixels, masks: masks) }
    } else {
      let reach = reach
      take = { [capturer] in try await capturer.capture(display: display, region: source, pixels: pixels, hiding: reach.unseen, masks: masks) }
    }
    // Asked after an action: the picture once two looks a beat apart agree, up to the limit asked.
    let wait = min(max(settle ?? 0, 0), Self.settleLimit)
    let shot = wait > 0
      ? try await Settle.picture(limit: .milliseconds(wait), take: take, same: { $0.jpeg == $1.jpeg })
      : try await take()
    let front = Targets.frontmost()
    // A hidden app is not named either: KOS learns nothing of it.
    let app = reach.unseen(front?.bundleIdentifier) ? nil : Targets.describe(front)
    return CaptureResult(
      image: shot.jpeg.base64EncodedString(), mediaType: "image/jpeg", width: shot.width, height: shot.height,
      cursor: session.space.fromGlobal(Point(Displays.cursor())), app: app, settled: wait > 0 ? true : nil,
      pageMasked: pageMasked.on ? true : nil)
  }

  // MARK: The screen in words

  /// A look: the picture, and for a KOS that reads the element index, the window in front in words with it. The
  /// picture is taken first, so the words are of the screen once it settled; with `never` none is taken at all.
  private func look(_ session: LiveSession, _ p: CaptureParams) async throws -> CaptureResult {
    // The index is answered in the version asked for; one this app does not know gets the picture alone.
    guard let version = p.index, (1...IndexVersion.current).contains(version), p.region == nil else {
      return try await capture(session, region: p.region, settle: p.settle)
    }
    let wish = p.picture ?? .always
    let shot: CaptureResult
    if wish == .never {
      let front = Targets.frontmost()
      shot = CaptureResult(
        image: nil, mediaType: "image/jpeg", width: Int(session.space.size.width), height: Int(session.space.size.height),
        cursor: session.space.fromGlobal(Point(Displays.cursor())), app: reach.unseen(front?.bundleIdentifier) ? nil : Targets.describe(front))
    } else {
      shot = try await capture(session, region: nil, settle: p.settle)
    }
    let index: ScreenIndex
    switch try front(of: sessions.live.flatMap { $0.id == session.id ? $0 : nil } ?? session) {
    case .own: index = .nothing
    case .hidden: index = .hiddenApp
    case .app(let scene):
      // Away from the main thread: an app slow to answer does not hold this Mac's windows, nor the owner's Stop.
      let indexer = indexer
      index = await Task.detached(priority: .userInitiated) { indexer.look(scene) }.value
      // The session ended while the window was read: its refs go with it, and nothing of the screen is answered.
      guard sessions.live?.id == session.id else {
        indexer.forget()
        throw DeviceError(.noSession, "The session ended.")
      }
    }
    return shot.indexed(index, picture: wish)
  }

  /// What is in front for the index and for an act by ref.
  private enum Front {
    /// KOS for Mac itself, or nothing: not indexed, never acted on.
    case own
    /// An app on the hidden list, by name: blanked from the index as from the picture.
    case hidden(String)
    case app(IndexScene<AXUIElement>)
  }

  /// The app whose window is read: the session's own window's for a session given one, else the app in front. What a
  /// picture blacks out is left out of the words by the same rects, and is refused the same when it cannot be found.
  /// KOS for Mac's chat having the keyboard does not make it the app in front: the app beneath it is still read.
  private func front(of session: LiveSession) throws -> Front {
    let front = Targets.frontmost()
    var pid = front?.processIdentifier
    var window: Rect?
    if case .window(_, let owner, _, _) = session.target {
      pid = owner
      window = session.space.display
    }
    guard let pid, pid != getpid() else { return .own }
    let app = NSRunningApplication(processIdentifier: pid)
    if reach.unseen(app?.bundleIdentifier) { return .hidden(app?.localizedName ?? "The app in front") }
    let masks = try secrets.masks(pid: front?.processIdentifier).rects
    return .app(IndexScene(pid: pid, window: window, space: session.space, masks: masks, withheld: secrets.typedFields))
  }

  /// The same, for an action: refused where there is nothing KOS may act on.
  private func actScene(_ session: LiveSession) throws -> IndexScene<AXUIElement> {
    switch try front(of: session) {
    case .own: throw DeviceError(.target, "KOS for Mac itself is in front; KOS acts on nothing of its own.")
    case .hidden(let name): throw DeviceError(.hiddenApp, "\(name) is hidden from KOS on this Mac.")
    case .app(let scene):
      let app = NSRunningApplication(processIdentifier: scene.pid)
      if let refusal = reach.refusal(Reached.app(app)) { throw refusal }
      return scene
    }
  }

  /// The element a ref names, as it is now, in the app checked just now, and still what KOS judged it to be; never
  /// one on KOS's own dashboard or a browser extension's page.
  private func element(_ ref: String, expect: ExpectedElement?, in session: LiveSession) async throws -> (target: IndexTarget<AXUIElement>, scene: IndexScene<AXUIElement>) {
    let scene = try actScene(session)
    let target = try await offMain(session) { [indexer] in try indexer.target(ref, expect: expect, in: scene) }
    let browser = Browsers.contains(NSRunningApplication(processIdentifier: scene.pid)?.bundleIdentifier)
    try secrets.refuseOwnPage(of: target.element, hosts: ownHosts, browser: browser)
    return (target, scene)
  }

  /// A pointer action's place and what must still be true there once KOS for Mac's own windows let the pointer
  /// through: for a ref, the element's middle, uncovered; for a point KOS judged, what it judged to be there.
  private func place(_ x: Double?, _ y: Double?, ref: String?, expect: ExpectedElement?, in session: LiveSession) async throws -> (point: CGPoint, verify: @Sendable () throws -> Void) {
    if let ref {
      let target = try await element(ref, expect: expect, in: session).target
      return (try centre(of: target), { [indexer] in try Self.requireUncovered(target, indexer) })
    }
    guard let x, let y else { throw DeviceError.badRequest("Give x and y, or a ref from your last look.") }
    let point = try globalPoint(x, y, in: session)
    guard let expect else { return (point, {}) }
    // With KOS for Mac itself or a hidden app in front nothing is listed anywhere: only "nothing" can be what was judged.
    guard case .app(let scene) = try front(of: session) else {
      guard expect == .nothingListed else { throw DeviceError(.stale, "What is at that point is not what it was when you looked.") }
      return (point, {})
    }
    return (point, { [indexer] in try indexer.check(point: Point(point), expect: expect, in: scene) })
  }

  /// What must still be at each end of a drag KOS judged, as a click at a point is held to it.
  private func ends(_ expect: DragParams.Ends?, from: CGPoint, to: CGPoint, in session: LiveSession) throws -> @Sendable () throws -> Void {
    guard let expect, expect.from != nil || expect.to != nil else { return {} }
    guard case .app(let scene) = try front(of: session) else {
      guard (expect.from ?? .nothingListed) == .nothingListed, (expect.to ?? .nothingListed) == .nothingListed else {
        throw DeviceError(.stale, "What is at that point is not what it was when you looked.")
      }
      return {}
    }
    return { [indexer] in
      try indexer.check(point: Point(from), expect: expect.from, in: scene)
      try indexer.check(point: Point(to), expect: expect.to, in: scene)
    }
  }

  private func centre(of target: IndexTarget<AXUIElement>) throws -> CGPoint {
    guard let centre = target.centre else {
      throw DeviceError(.stale, "\(target.said) is off the screen now. Scroll to it and look again.")
    }
    return centre.cg
  }

  private nonisolated static func requireUncovered(_ target: IndexTarget<AXUIElement>, _ indexer: ScreenIndexer<ScreenTree>) throws {
    guard indexer.uncovered(target) else {
      throw DeviceError(.stale, "\(target.said) is under something else now, or has moved. Look again.")
    }
  }

  /// A key KOS judged by what had the keyboard and what Return would press: pressed only while both still hold.
  private func checkKeys(_ expect: ExpectedKeys?, in session: LiveSession) async throws {
    guard let expect, case .app(let scene) = try front(of: session) else { return }
    try await offMain(session) { [indexer] in try indexer.check(keys: expect, in: scene) }
  }

  /// What the index would list at a point, for KOS to judge a click there by before it sends it. Asked as the click
  /// will be: past KOS for Mac's own windows.
  private func elementAt(_ p: ElementAtParams, in session: LiveSession) async throws -> ElementAtResult {
    let point = try globalPoint(p.x, p.y, in: session)
    guard case .app(let scene) = try front(of: session) else { return ElementAtResult(element: nil) }
    return try await passingOwnWindows {
      ElementAtResult(element: try await self.offMain(session) { [indexer = self.indexer] in indexer.at(Point(point), in: scene) })
    }
  }

  /// What an act on an element came to: whether the app answered, the means used, and what the element read as after.
  private struct Acted {
    var confirmed = true
    var by: ActMeans?
    var effect: ActEffect?
    var holds: Bool?
    /// What changed around the element: a sheet or window that came or went, the keyboard moved.
    var around: [SceneChange] = []
  }

  /// Something done to the element a ref names, and what came of it, said the same way for every act: the means
  /// (Accessibility's own action, or the pointer at its middle where the element has none), whether the app
  /// answered, and what the element read as afterwards. Nothing is done a second way unasked: a value the app does
  /// not take is said so, never typed instead. Every act is held to every rule a click and the keys are. A password
  /// field, and a field KOS typed a secret into, is pressed and focused but never set or typed into.
  private func elementAct(_ p: ElementActParams, in session: LiveSession) async throws -> Acted {
    if let stopped = interruption(for: session.id) { throw stopped }
    guard let ref = p.ref else {
      guard p.do == .pick else { throw DeviceError.badRequest("\(p.do.rawValue) needs a ref from your last look.") }
      return Acted(confirmed: try await pickFromMenuBar(p.item, in: session))
    }
    let (target, scene) = try await element(ref, expect: p.expect, in: session)
    guard target.enabled else { throw DeviceError.badRequest("\(target.said) is disabled.") }
    let hands = ElementHands(tree)
    let read: @Sendable () -> ElementReading? = { [indexer] in indexer.reading(of: target, in: scene) }
    let before = try await offMain(session, read)
    let look: @Sendable () -> SceneReading<AXUIElement> = { [indexer] in indexer.surroundings(in: scene) }
    let stood = try await offMain(session, look)
    var acted = Acted()
    switch p.do {
    case .press:
      (acted.confirmed, acted.by) = try await press(target, in: session)
    case .focus:
      acted.by = try await focus(target, pid: scene.pid, in: session)
    case .show:
      switch try await offMain(session, { hands.show(target) }) {
      case .done: acted.by = .accessibility
      case .unconfirmed: (acted.confirmed, acted.by) = (false, .accessibility)
      case .byHand: throw DeviceError.badRequest("\(target.said) cannot be scrolled to by its ref here.")
      }
    case .set:
      let text = try target.taking(p.text)
      guard try await offMain(session, { hands.set(text, in: target) }) else {
        throw DeviceError.badRequest("\(target.said) takes no value set from outside. Nothing was typed.")
      }
      acted.by = .accessibility
    case .type:
      let text = try target.taking(p.text)
      acted.by = try await typing(into: target, pid: scene.pid, in: session)
      try await injector.type(Typing.steps(for: text))
    case .pick:
      (acted.confirmed, acted.by) = try await pick(p.item, from: target, pid: scene.pid, in: session)
    }
    // An app that had not answered is not asked again what its element reads: it is busy with the act.
    guard acted.confirmed else { return acted }
    acted.effect = try await offMain(session) { hands.effect(since: before, read) }
    acted.around = try await offMain(session) { hands.changes(since: stood, look) }
    if p.do == .set, let text = p.text { acted.holds = try await offMain(session) { read()?.holds(text) } }
    return acted
  }

  /// A press by the element's own action; by the pointer where it has none or the app refuses it, and while a field
  /// KOS typed a secret into has focus, when a click is held to what may be clicked meanwhile.
  private func press(_ target: IndexTarget<AXUIElement>, in session: LiveSession) async throws -> (confirmed: Bool, by: ActMeans) {
    if use.inWhole, target.role == .menuitem { try await refuseMenus(at: [target.centre?.cg].compactMap { $0 }, item: true) }
    if !secrets.typedHasFocus(pid: Targets.frontmost()?.processIdentifier) {
      if let centre = target.centre?.cg { overlay.pointer(at: centre) }
      switch try await offMain(session, { [tree] in ElementHands(tree).press(target) }) {
      case .done:
        if let centre = target.centre?.cg { overlay.ripple(at: centre) }
        return (true, .accessibility)
      case .unconfirmed:
        return (false, .accessibility)
      case .byHand:
        break
      }
    }
    try await click(target)
    return (true, .pointer)
  }

  /// The keyboard put in the element by Accessibility; by a click at its middle where the app does not move it, and
  /// only into a field, where a click puts the caret. Any other control a click would press: it is not clicked for
  /// the keyboard's sake, and the focus is said not to have taken.
  private func focus(_ target: IndexTarget<AXUIElement>, pid: Int32, in session: LiveSession) async throws -> ActMeans {
    if try await offMain(session, { [tree] in ElementHands(tree).focus(target, pid: pid) }) { return .accessibility }
    guard ElementHands<ScreenTree>.clicksForFocus(target.role) else {
      throw DeviceError(.badRequest, "\(target.said) did not take the keyboard, and KOS does not click a \(target.role.rawValue) to give it: nothing was pressed.")
    }
    try await click(target)
    return .pointer
  }

  /// The keyboard put in a field and confirmed there, with every rule the keys are held to, before anything is typed:
  /// an app may say yes to a focus it did not move, and what is typed would then land in whatever has it.
  private func typing(into target: IndexTarget<AXUIElement>, pid: Int32, in session: LiveSession) async throws -> ActMeans {
    let by = try await focus(target, pid: pid, in: session)
    try await refuseKeys(in: session)
    try secrets.refuseTyping(pid: Targets.frontmost()?.processIdentifier)
    try await offMain(session) { [tree] in try ElementHands(tree).requireFocus(target, pid: pid) }
    return by
  }

  /// One plain click at the element's middle, as pointer.click makes it, once it is seen to be what is there.
  private func click(_ target: IndexTarget<AXUIElement>) async throws {
    let centre = try centre(of: target)
    try secrets.refuseClick(at: Point(centre), button: .left, count: 1, modifiers: [], pid: Targets.frontmost()?.processIdentifier)
    await overlay.clear([centre])
    try await throughOwnWindows(at: [centre], verify: { [indexer] in try Self.requireUncovered(target, indexer) }) { [injector] in
      try await injector.click(at: centre, button: .left, count: 1, modifiers: [])
    }
    overlay.ripple(at: centre)
  }

  /// How long a menu is given to open after the press that opens it, looked for a beat at a time.
  private static let menuWait = 6

  /// An item of the menu an element opens (a pop-up, a menu button): pressed open, then the item picked by name.
  private func pick(_ item: String?, from target: IndexTarget<AXUIElement>, pid: Int32, in session: LiveSession) async throws -> (confirmed: Bool, by: ActMeans) {
    if let refusal = reach.menuRefusal(secure: Targets.passwordFieldHasFocus) { throw refusal }
    let names = MenuPath.names(item ?? "")
    guard !names.isEmpty else { throw DeviceError.badRequest("Name the item to pick, as it reads in the menu.") }
    // Only a control that shows a menu or a list is pressed open. A pick aimed at any other (a button that sends, a
    // link) presses nothing: the press would be that control's own, done under a pick's name.
    guard target.opensMenu else { throw MenuPath.notAMenu(target.said, role: target.role) }
    // The press that opens a menu is often not answered until the menu closes: the menu is looked for either way.
    let by = try await press(target, in: session).by
    for _ in 0..<Self.menuWait {
      try await Task.sleep(for: Settle.beat * 3)
      let found = try await offMain(session) { [tree] in
        ([target.element] + MenuPath.menus(under: tree.application(pid), tree)).lazy.compactMap { MenuPath.find(names, under: $0, tree) }.first
      }
      guard let found else { continue }
      guard found.facts.enabled else { throw DeviceError.badRequest("That item of \(target.said) is disabled.") }
      return (try await offMain(session) { [tree] in try ElementHands(tree).pick(found.element) } == .done, by)
    }
    throw DeviceError(.stale, "\(target.said) shows no such item. Its menu may be open: look again.")
  }

  /// An item of the app's menu bar by its path, "File > Save As…". Never in a session given one window, which the
  /// menu bar is outside of; never from the Apple menu, which is the Mac's own; never while a field KOS typed a
  /// secret into has focus, when a menu could carry its text away.
  private func pickFromMenuBar(_ item: String?, in session: LiveSession) async throws -> Bool {
    if let refusal = reach.menuRefusal(secure: Targets.passwordFieldHasFocus) { throw refusal }
    let names = MenuPath.names(item ?? "")
    guard !names.isEmpty else { throw DeviceError.badRequest("Name the menu item by its path, as in File > Save.") }
    if case .window = session.target {
      throw DeviceError(.target, "This session was given one window, and the menu bar is outside it. Use the window's own controls.")
    }
    if MenuPath.isSystem(names) { throw MenuPath.appleMenuRefusal }
    let scene = try actScene(session)
    if secrets.typedHasFocus(pid: Targets.frontmost()?.processIdentifier) {
      throw DeviceError(.secretField, "KOS typed a secret into the field with focus; it picks no menu item meanwhile.")
    }
    let found = try await offMain(session) { [tree] in
      tree.element(kAXMenuBarAttribute, of: tree.application(scene.pid)).flatMap { MenuPath.find(names, under: $0, tree) }
    }
    guard let found else { throw DeviceError.badRequest("There is no such menu item in the app in front.") }
    guard found.facts.enabled else { throw DeviceError.badRequest("That menu item is disabled.") }
    return try await offMain(session) { [tree] in try ElementHands(tree).pick(found.element) } == .done
  }

  /// Accessibility asked away from the main thread, so an app slow to answer holds neither this Mac's windows nor the
  /// owner's Stop; and the session checked again after, since either may have come meanwhile.
  private func offMain<T>(_ session: LiveSession, _ work: @escaping @Sendable () throws -> T) async throws -> T {
    let result = await Task.detached(priority: .userInitiated) { Result { try work() } }.value
    if let stopped = interruption(for: session.id) { throw stopped }
    return try result.get()
  }

  /// A yes or no set from inside a closure, read after it.
  private final class Flag {
    var on = false
  }

  // MARK: Checks

  /// The live session for this call from `origin`, counted as activity, with what the action needs granted.
  private func authorize(_ id: String, from origin: String, needs permission: SystemPermissions.Kind) throws -> LiveSession {
    if let reason = sessions.due(Date()) {
      end(reason)
      throw DeviceError(.noSession, "The session is over.")
    }
    if use.inWhole, whole.isOut(.now) {
      endWhole(.limit)
      throw DeviceError(.noSession, "The session is over.")
    }
    let session = try use.authorize(id, from: origin, now: .now)
    if let away = OwnerAway.system.stepRefusal { throw away }
    guard SystemPermissions.isGranted(permission) else {
      throw DeviceError(.permission, "\(permission.title) is not granted on this Mac.")
    }
    // Checked again before every step, so the owner's hand or Stop halts an action half way.
    injector.interruption = { [weak self] in self?.interruption(for: id) }
    // With nothing asked and no hold, a step is also held to what it began on, at every beat of it.
    stepGuard = use.inWhole ? StepGuard(reach, eyes: eyes) : nil
    injector.hold = { [weak self] beat in try self?.stepGuard?.hold(beat) }
    return session
  }

  private func interruption(for id: String) -> DeviceError? {
    use.refusal(of: id, now: .now) ?? OwnerAway.system.stepRefusal
  }

  private func globalPoint(_ x: Double, _ y: Double, in session: LiveSession) throws -> CGPoint {
    session.space.toGlobal(try session.space.validate(Point(x: x, y: y))).cg
  }

  private func cursor(in session: LiveSession) -> CursorResult {
    CursorResult(cursor: session.space.fromGlobal(Point(Displays.cursor())))
  }

  /// Where a pointer action at `point` lands, with KOS for Mac's own windows that let it through passed over: never on
  /// another of its windows (its menu bar item, its menu, Home, a panel or an alert), never on a hidden app, never
  /// on a page of KOS's own dashboard or a browser extension's. Asked while those windows let the pointer through.
  private func refuseLanding(at point: CGPoint) throws {
    var browser = false
    switch Targets.landing(at: point) {
    case .own:
      throw Landing.ownRefusal
    case .app(let pid):
      let app = Reached.app(pid)
      if let refusal = reach.refusal(app) { throw refusal }
      browser = Browsers.contains(app.bundle)
    case .nothing:
      break
    }
    try secrets.refuseOwnPage(at: Point(point), hosts: ownHosts, browser: browser)
  }

  /// With nothing asked, the Apple menu is refused to the pointer as it is to a pick: Restart, Log Out and Recent
  /// Items are all one click under it. And no menu at all while a password field has focus, where Paste would type.
  /// Asked of the app in front, away from the main thread. `item`: what is pressed there is known to be a menu's.
  private func refuseMenus(at points: [CGPoint], item: Bool = false) async throws {
    let menus = reach.menuRefusal(secure: Targets.passwordFieldHasFocus)
    if item, let menus { throw menus }
    guard let front = Targets.frontmost()?.processIdentifier else { return }
    try await Task.detached(priority: .userInitiated) { [tree] in
      for point in points { if let refusal = MenuPath.refusal(at: Point(point), in: tree.application(front), menus: menus, tree) { throw refusal } }
    }.value
  }

  /// KOS's pointer goes through KOS for Mac's own windows, the bar and the chat, to what the session sees under them:
  /// a picture leaves them out, so a click there is meant for the app beneath. Between actions the owner reaches Stop.
  /// Counted, so one call ending never lets the windows back while another is still passing through; and limited in
  /// time, so a call that hangs never leaves the chat window letting clicks through. Each point the action presses
  /// at is checked once they let it through, so only what is under them counts.
  /// `verify`: what must still be true of what is under the point (what KOS judged to be there), asked once the
  /// windows let the pointer through, away from the main thread.
  private func throughOwnWindows(at points: [CGPoint], verify: @escaping @Sendable () throws -> Void = {}, _ act: @escaping @Sendable () async throws -> Void) async throws {
    try await passingOwnWindows {
      let look: @MainActor () async throws -> Void = {
        for point in points { try self.refuseLanding(at: point) }
        if self.use.inWhole { try await self.refuseMenus(at: points) }
        try await Task.detached(priority: .userInitiated, operation: verify).value
      }
      try await look()
      // In Whole screen asked again once the pointer is there: what was judged may have moved during the glide.
      self.injector.arrived = self.stepGuard == nil ? {} : look
      defer { self.injector.arrived = {} }
      self.stepGuard?.aim(points.map { Point($0) })
      try await Deadline.run(seconds: Self.pointerLimit, timedOut: { DeviceError(.internal, "The pointer did not finish in time.") }, act)
    }
  }

  /// Runs `work` while KOS for Mac's own windows let the pointer through, and what is asked about a point sees past them.
  private func passingOwnWindows<T>(_ work: () async throws -> T) async throws -> T {
    passingThrough += 1
    if passingThrough == 1 {
      overlay.letThrough(true)
      letThrough?(true)
    }
    defer {
      passingThrough -= 1
      if passingThrough == 0 {
        overlay.letThrough(false)
        letThrough?(false)
      }
    }
    return try await work()
  }

  /// Whether KOS for Mac itself has the keyboard or the screen's attention: one of its windows is key or modal, it is
  /// the app in front, or its menu is open (by a click or the keyboard).
  private var ownInFront: Bool {
    NSApp.keyWindow != nil || NSApp.modalWindow != nil || Targets.frontmost()?.processIdentifier == getpid() || ownMenuOpen()
  }

  /// What is in front for a secret's typing, read afresh before each character: KOS for Mac itself counts as in front
  /// while it has the keyboard or its menu is open, and a one-window session's window is where it is now.
  private func secretScene(in session: LiveSession) -> SecretScene {
    let front = Targets.frontmost()
    var window: Rect?
    if case .window(let id, _, _, _) = session.target { window = WindowCatalog.frame(of: id).map { Rect($0) } ?? session.space.display }
    return SecretScene(
      front: Targets.describe(front), pid: front?.processIdentifier, own: ownInFront, hidden: reach.refusal(Reached.app(front)) != nil || !keyboardAllowed(),
      window: window)
  }

  /// In Whole screen, whether what has the keyboard may be typed in: a panel over the app in front may have it. Outside
  /// the mode a secret is held to the app in front alone, as the ask named it.
  private func keyboardAllowed() -> Bool {
    guard use.inWhole else { return true }
    var watch = StepWatch(reach)
    return (try? watch.keys(eyes.keys(), secureAllowed: true)) != nil
  }

  /// Where the keyboard is as far as KOS for Mac's own windows go.
  private var ownKeyboard: OwnKeyboard {
    OwnKeyboard(
      alert: NSApp.modalWindow != nil || ownMenuOpen(),
      held: NSApp.keyWindow != nil || Targets.frontmost()?.processIdentifier == getpid())
  }

  /// The app a session's keys go to: its window's, or for the whole screen the app the owner was last in.
  private func app(of session: LiveSession) -> NSRunningApplication? {
    if case .window(_, let pid, _, _) = session.target { return NSRunningApplication(processIdentifier: pid) }
    return lastOther.flatMap { $0.isTerminated ? nil : $0 }
  }

  /// How many times, a twentieth of a second apart, the keyboard is looked for to have left KOS for Mac.
  private static let handOverChecks = 20

  /// The keyboard is never taken from under the owner's hands: while they typed within the last second, to KOS or
  /// to anything, KOS's keys and the hand-over before them wait; past its patience the step is given up, untyped.
  private func waitForOwnerTyping() async throws {
    let began = Date()
    while true {
      let wait = OwnerTyping.wait(lastKey: lastOwnerKey, now: Date())
      if wait <= 0 { return }
      if Date().timeIntervalSince(began) >= OwnerTyping.patience {
        throw DeviceError(.target, "The owner is typing on this Mac, so KOS did not take the keyboard. Nothing was typed.")
      }
      try await Task.sleep(nanoseconds: UInt64(wait * 1_000_000_000))
    }
  }

  /// The session's app brought to the front, so the keyboard leaves KOS for Mac's own windows: asked the way AppKit
  /// gives it up, and once more by standing down, with a moment after each. Whether it went is the caller's to read.
  private func handKeys(to session: LiveSession) async {
    // Never an app on the hidden list: a whole-screen session's last app may be one, and it is not raised for KOS.
    guard let app = app(of: session), reach.refusal(Reached.app(app)) == nil else { return }
    for attempt in 0..<2 where ownKeyboard.held {
      if attempt > 0 { NSApp.deactivate() }
      NSApp.yieldActivation(to: app)
      app.activate()
      var waited = 0
      while ownKeyboard.held, waited < Self.handOverChecks {
        try? await Task.sleep(nanoseconds: 50_000_000)
        waited += 1
      }
    }
  }

  /// Before KOS types: the keyboard goes to what the session works in. Never into KOS for Mac itself, the chat's
  /// box above all: its windows give the keyboard back first, and only an alert or menu of its own, or a keyboard
  /// that would not go, refuses the keys. Never into KOS's own dashboard or a browser
  /// extension's page either. `secureAllowed`: a key that moves on from a field KOS typed a secret into goes through
  /// though a password field has focus.
  private func refuseKeys(in session: LiveSession, secureAllowed: Bool = false) async throws {
    try await waitForOwnerTyping()
    await yieldKeys?()
    switch KeyboardHandOver.before(ownKeyboard) {
    case .type: break
    case .refuse(let error): throw error
    case .handOver:
      await handKeys(to: session)
      if let error = KeyboardHandOver.after(ownKeyboard) { throw error }
    }
    if !secureAllowed, Targets.passwordFieldHasFocus {
      throw DeviceError(.secureInput, "A password field has focus. KOS does not type there.")
    }
    let front = Targets.frontmost()
    if let refusal = reach.refusal(Reached.app(front)) { throw refusal }
    try secrets.refuseOwnPage(focusedIn: front?.processIdentifier, hosts: ownHosts, browser: Browsers.contains(front?.bundleIdentifier))
  }
}
