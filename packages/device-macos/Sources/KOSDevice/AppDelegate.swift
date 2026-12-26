import AppKit
import DeviceCore
import DeviceLink
import DeviceUI
import Speech

/// Wires the pieces: the pairings, a line to each KOS, the controller that answers them, and the menu.
///
/// This Mac may be paired with several KOS, each its own pairing, line and
/// rules, named everywhere by the device id that KOS gave this Mac. They
/// share one controller, so one session runs at a time whichever KOS asked.
@MainActor
final class AppDelegate: NSObject, NSApplicationDelegate {
  private let settings = Settings()
  private let overlay = OverlayController()
  private let ownerStop = OwnerStop()
  private lazy var controller = DeviceController(settings: settings, overlay: overlay)
  private lazy var menu = StatusMenu { [unowned self] in snapshot() }
  private lazy var home = HomeWindow(settings: settings)
  /// Set at launch, before any window, so the first one opens in the owner's theme.
  private var appearance: AppearanceModel?
  private lazy var chat = ChatController(
    recognizer: SystemSpeechRecognizer(servers: { [unowned self] in settings.speechServers }, log: { Log.voice.notice("\($0, privacy: .public)") }))
  /// The dashboard's routes, asked of the KOS the chat talks to over its line: the calendar's (docs/calendar.md).
  private lazy var dashboard = Dashboard(subsystem: Log.subsystem)
  private lazy var calendar = CalendarModel(dashboard: dashboard, span: .week)
  private lazy var calendarWindow = CalendarWindow(model: calendar)
  /// The KOS the calendar reads and whether its line was up: another, or the line gone, and nothing asked is waited on.
  private var calendarKOS: (id: String, online: Bool)?
  /// The KOS the chat window talks to: chosen once, and kept while it is paired.
  private var chatKOS: String?
  private var chatKey: HotKey?
  /// Mutes the microphone and unmutes it, from any app: ⌃⌥⌘M, while KOS for Mac holds it.
  private var muteKey: (combo: KeyCombo, key: HotKey)?
  private var muteKeyAsked = false
  /// The key held to talk as it stands, what was kept when it was bound, and the registration while KOS for Mac holds one.
  private var talkKey: (binding: TalkKey.Binding, kept: String?, key: HotKey?) = (.none, nil, nil)
  private var talkBound = false
  /// KOS for Mac came to the front since the talk key was bound: what holds it may have changed.
  private var talkKeyStale = false
  private var stopKey: HotKey?
  private let wholeSwitch = WholeSwitch()
  private var stopKeyArmed = Followed<StopKey>()
  /// The KOS this Mac is paired with, in the order they were paired.
  private var pairings: [Pairing] = []
  /// The line to each, by its device id.
  private var lines: [String: Connection] = [:]
  /// What each KOS was last told about this Mac.
  private var lastState: [String: DeviceState] = [:]
  /// Each KOS's word on this app's build, by its device id.
  private var updates: [String: UpdateNotice] = [:]
  /// This app's build, from the stamp bundle.sh put in it; none from `swift run`.
  private let build = Build.stamped()
  private var stateTimer: Timer?
  /// Held while a session or a turn is live, so App Nap does not slow the timers and the line computer use runs on.
  private var awake: NSObjectProtocol?
  /// Quits as the menu's Quit does when told to stop: bundle.sh swaps a new build in that way, with no Apple Event to ask leave for.
  private var terminator: DispatchSourceSignal?

  func applicationDidFinishLaunching(_ notification: Notification) {
    // No menu shows for a menu bar app, but the standard editing keys are found through this one in every window.
    NSApp.mainMenu = EditMenu.main()

    NSAppleEventManager.shared().setEventHandler(
      self, andSelector: #selector(openURL(_:reply:)),
      forEventClass: AEEventClass(kInternetEventClass), andEventID: AEEventID(kAEGetURL))

    signal(SIGTERM, SIG_IGN)
    terminator = DispatchSource.makeSignalSource(signal: SIGTERM, queue: .main)
    terminator?.setEventHandler { NSApp.terminate(nil) }
    terminator?.resume()

    controller.send = { [unowned self] origin, message in lines[origin]?.send(message) }
    controller.onChange = { [unowned self] in changed() }
    controller.chatLink = { [unowned self] origin, id in try? pairing(origin)?.kosAddress().chat(id) }
    controller.kosName = { [unowned self] origin in pairings.count > 1 ? pairing(origin).map(Self.name) : nil }
    controller.faceOf = { origin in Self.face(of: origin) }
    appearance = AppearanceModel(choice: settings.theme)
    settings.onChange = { [unowned self] in
      appearance?.choice = settings.theme
      bindTalkKey()
      reportStateIfChanged()
      home.refreshSystem()
      changed()
    }
    home.onPaired = { [unowned self] paired in adopt(paired) }
    let model = home.model
    model.actions.unpair = { [unowned self] id in confirmUnpair(id) }
    model.actions.reconnect = { [unowned self] id in lines[id]?.redialNow() }
    model.actions.connect = { [unowned self] id in connect(id) }
    model.actions.disconnect = { [unowned self] id in disconnect(id) }
    model.actions.setAskFirst = { [unowned self] id, on in setAskFirst(on, for: id) }
    model.actions.retryKeychain = { [unowned self] in
      loadPairings()
      changed()
    }
    model.actions.pause = { [unowned self] in controller.pause() }
    model.actions.resume = { [unowned self] in controller.resume() }
    model.actions.stop = { [unowned self] in controller.stop() }
    model.actions.setLongest = { [unowned self] in settings.longestMinutes = $0 }
    model.actions.setPromptWait = { [unowned self] in settings.promptWaitSeconds = $0 }
    model.actions.setIdle = { [unowned self] in settings.idleMinutes = $0 }
    model.actions.setConnectWhenOpened = { [unowned self] in settings.connectWhenOpened = $0 }
    model.actions.setTakeover = { [unowned self] in settings.takeover = $0 }
    model.actions.removeGrant = { [unowned self] target, kos in controller.removeGrant(target, for: kos) }
    model.actions.removeAllGrants = { [unowned self] in controller.removeAllGrants() }
    model.actions.setPausedHere = { [unowned self] on in setPausedHere(on) }
    wireWhole()
    model.actions.setStopKey = { [unowned self] in
      settings.stopKey = $0
      // Asked of macOS again though it is the one kept: another app may have given it up since.
      armStopKey()
    }
    model.actions.setPace = { [unowned self] in settings.pace = $0 }
    model.actions.setSounds = { [unowned self] in settings.sounds = $0 }
    model.actions.setTimeInMenuBar = { [unowned self] in settings.timeInMenuBar = $0 }
    model.actions.setTheme = { [unowned self] in settings.theme = $0 }
    model.actions.setTalkKey = { [unowned self] in settings.talkKey = $0?.text }
    model.actions.setSpeechServers = { [unowned self] in settings.speechServers = $0 }
    model.actions.setOnlyStopInSession = { [unowned self] in
      settings.onlyStopInSession = $0
      chat.voice.onlyStopInSession = $0
    }
    model.actions.setOpenAtLogin = { [unowned self] on in
      if let refused = LaunchAtLogin.set(on) { alert("macOS did not change it.", refused) }
      home.refreshSystem()
    }
    model.actions.openLoginItems = { LaunchAtLogin.openLoginItems() }
    model.actions.dismissUpdate = { [unowned self] in
      settings.dismissedUpdate = home.model.update?.key
      changed()
    }
    model.actions.copyCommand = { [unowned self] command in copy(command) }
    menu.onExtend = { [unowned self] in controller.extend() }
    menu.onConnect = { [unowned self] in
      for id in lines.keys where lines[id]?.status == .disconnected { connect(id) }
    }
    menu.onDisconnect = { [unowned self] in
      for id in lines.keys where lines[id]?.status != .disconnected { disconnect(id) }
    }
    menu.onReconnect = { [unowned self] in
      for line in lines.values where StatusMenu.redialable(line.status) { line.redialNow() }
    }
    menu.onOpen = { [unowned self] in home.show() }
    menu.onChat = { [unowned self] in chat.open() }
    menu.onSendClipboard = { [unowned self] in chat.sendClipboard() }
    model.actions.openChat = { [unowned self] in chat.open() }
    chat.send = { [unowned self] origin, message in lines[origin]?.send(message) }
    chat.target = { [unowned self] in chatTarget() }
    chat.faceOf = { origin in Self.face(of: origin) }
    chat.isHidden = { [unowned self] bundle in settings.isHidden(bundle) }
    chat.typedFields = { [unowned self] in controller.typedFields }
    chat.model.handBack = { [unowned self] byVoice in controller.resume(byVoice: byVoice) }
    chat.handBackWhole = { [unowned self] kos, byVoice in
      if controller.whole.kos == kos, controller.live == nil { controller.resume(byVoice: byVoice) }
    }
    chat.model.ownerBusy = { [unowned self] spoken in controller.ownerBusy(spoken: spoken) }
    chat.model.stop = { [unowned self] in ownerStop.chat() }
    chat.pause = { [unowned self] in controller.pause() }
    chat.going = { [unowned self] in ownerStop.going }
    chat.stopSaid = { [unowned self] in ownerStop.everything() }
    chat.pausedHere = { [unowned self] in settings.pausedHere }
    chat.voice.allow = { Self.openVoiceSettings() }
    chat.voice.onlyStopInSession = settings.onlyStopInSession
    controller.onOwnerHand = { [unowned self] in chat.ownerTookOver() }
    controller.talkKey = { [unowned self] in talkKey.binding }
    controller.muteKey = { [unowned self] in muteKey?.combo }
    chat.onMic = { [unowned self] mic in
      overlay.setMic(mic, muteKey: chat.voice.muteKey)
      menu.refresh()
      if mic == .off, talkKeyStale { rebindTalkKeySoon() }
    }
    overlay.onToggleMute = { [unowned self] in chat.voice.toggleMute() }
    menu.mic = { [unowned self] in chat.mic }
    menu.muteKey = { [unowned self] in chat.voice.muteKey }
    menu.onToggleMute = { [unowned self] in chat.voice.toggleMute() }
    menu.onStopListening = { [unowned self] in chat.stopListening("owner, the menu bar panel") }
    controller.letThrough = { [unowned self] on in chat.letThrough(on) }
    controller.yieldKeys = { [unowned self] in await chat.yieldKeys() }
    controller.ownMenuOpen = { [unowned self] in menu.isOpen }
    controller.dashboards = { [unowned self] in pairings.compactMap { PagePlace.hostEntry(of: $0.kos) } }
    // KOS on this Mac: dialled on loopback, and its welcome proved it holds the secret only this computer's KOS keeps.
    controller.isHere = { [unowned self] origin in (try? pairing(origin)?.kosAddress().isLoopback) == true && lines[origin]?.isHere == true }
    controller.onOwnerStop = { [unowned self] origin, conversation, reason in
      ownerStop.ended(mine: chat.isMine(origin: origin, conversation: conversation), reason)
    }
    ownerStop.session = { [unowned self] in
      (controller.liveOrigin ?? controller.asking?.origin).map {
        chat.isMine(origin: $0, conversation: controller.live?.conversation ?? controller.asking?.conversation)
      }
    }
    ownerStop.wholeOn = { [unowned self] in controller.whole.phase != .off }
    ownerStop.chatBusy = { [unowned self] in chat.model.busy }
    ownerStop.endSession = { [unowned self] in controller.stop() }
    ownerStop.tellChat = { [unowned self] in chat.tellStop() }
    ownerStop.dropHeard = { [unowned self] in chat.voice.drop() }
    chat.model.chooseKOS = { [unowned self] id in
      chatKOS = id
      chat.refresh(asking: true)
      followCalendar()
    }
    // KOS answers a Mac's line for the calendar's routes alone; nothing else is asked, and its refusals are said plainly.
    dashboard.asks = CalendarModel.isCalendarPath
    dashboard.relayWords = false
    dashboard.tell = { [unowned self] event in
      guard let target = chatTarget(), target.link == .connected, let line = lines[target.id], let frame = try? event.frame() else { return false }
      line.send(frame)
      return true
    }
    model.calendar = calendar
    model.actions.openCalendar = { [unowned self] item in openCalendar(item) }
    menu.onCalendar = { [unowned self] in openCalendar(nil) }
    chatKey = HotKey(code: HotKey.chat.code, modifiers: HotKey.chat.modifiers) { [unowned self] in chat.toggle() }
    if chatKey == nil { Log.app.error("⌥⌘K is taken by another app; the chat window opens from the menu") }
    bindMuteKey()
    bindTalkKey()
    menu.onPause = { [unowned self] in controller.pause() }
    menu.onResume = { [unowned self] in controller.resume() }
    menu.onStop = { [unowned self] in ownerStop.everything() }
    controller.ownMessageAt = { [unowned self] kos in chat.saidAt[kos] }
    controller.askShowing = { [unowned self] in
      guard let origin = controller.liveOrigin, chat.isMine(origin: origin, conversation: controller.live?.conversation) else { return nil }
      return chat.model.asks.first?.id
    }
    chat.model.onAnswered = { [unowned self] ask in controller.ownerAnswered(ask) }
    menu.pausedHere = { [unowned self] in settings.pausedHere }
    menu.pauseProblem = { [unowned self] in home.model.pauseProblem }
    menu.onSetPaused = { [unowned self] on in setPausedHere(on) }
    menu.sessionLive = { [unowned self] in controller.live != nil || controller.asking != nil || controller.whole.phase != .off }
    followStopKey()
    // A yes to an ask for a one-time code needs the code, typed on the card: the window opens to it.
    menu.onDecide = { [unowned self] id, approved in
      if approved, chat.model.asks.first(where: { $0.id == id })?.secret?.asksCode == true { chat.open() } else { chat.model.answer(id, approved: approved) }
    }
    // Every status KOS tells the window moves the menu bar, the window and whether the Mac stays awake for it.
    chat.onDrawn = { [unowned self] in turnChanged() }

    // Permissions change in System Settings, displays come and go: each KOS hears of it.
    stateTimer = Timer.scheduledTimer(withTimeInterval: 2, repeats: true) { [weak self] _ in
      MainActor.assumeIsolated {
        self?.reportStateIfChanged()
        // The time left beside the icon counts down.
        if let self, self.controller.live != nil || self.controller.whole.phase != .off {
          self.menu.refresh()
          self.showWhole()
        }
        // A turn that went quiet lets the Mac nap.
        if let self, self.awake != nil { self.stayAwake(self.turn().state == .working) }
      }
    }

    Log.app.notice("launched, version \(AppInfo.mac.version, privacy: .public), build \(self.build?.id ?? "unstamped", privacy: .public)")
    loadPairings()
    changed()
    // Nothing to do until it is paired and granted: say so, once, at launch.
    if pairings.isEmpty || SystemPermissions.missing(SystemPermissions.current()) != nil { home.show() }
  }

  /// A macOS shortcut turned on, or another app's given up, since the talk key was bound shows the next time
  /// KOS for Mac comes to the front: the key is asked for again.
  func applicationDidBecomeActive(_ notification: Notification) {
    bindMuteKey()
    // Not while the microphone is on or muted: the talk key may be down, and bound again its release would be lost.
    talkKeyStale = true
    if chat.mic == .off { rebindTalkKeySoon() }
  }

  /// The talk key asked for again: now, once whatever turned the microphone off is over, which may be that key's own
  /// release; and not if the microphone is on again by then, when its next off does it.
  private func rebindTalkKeySoon() {
    DispatchQueue.main.async { [weak self] in
      MainActor.assumeIsolated {
        guard let self, self.talkKeyStale, self.chat.mic == .off else { return }
        self.talkKeyStale = false
        self.talkBound = false
        self.bindTalkKey()
      }
    }
  }

  /// Opened again while it runs (Finder, Spotlight, `open`): the window, as Open in the menu gives it.
  func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
    home.show()
    return true
  }

  func applicationWillTerminate(_ notification: Notification) {
    Log.app.notice("quitting")
    controller.quitting()
    chat.quitting()
    lines.values.forEach { $0.stop() }
  }

  @objc private func openURL(_ event: NSAppleEventDescriptor, reply: NSAppleEventDescriptor) {
    guard let text = event.paramDescriptor(forKeyword: AEKeyword(keyDirectObject))?.stringValue else { return }
    do {
      if let link = try PairingLink.parse(text) { home.show(prefill: link) }
    } catch let error as DeviceError {
      alert("That link did not open.", error.message)
    } catch {
      alert("That link did not open.", error.localizedDescription)
    }
  }

  // MARK: Pairings

  /// The saved pairings, each dialled at once unless the owner said to wait
  /// for Connect. A Keychain that refused them is said in the window, with Try again.
  private func loadPairings() {
    do {
      home.model.keychainProblem = nil
      let saved = try PairingStore.load()
      Log.app.notice("connect when opened: \(self.settings.connectWhenOpened, privacy: .public)")
      for paired in saved where lines[paired.deviceId] == nil {
        pairings.append(paired)
        let line = line(for: paired)
        if settings.connectWhenOpened { line.start(paired) } else { line.hold(paired) }
      }
    } catch let error as DeviceError {
      home.model.keychainProblem = error.message
    } catch {
      home.model.keychainProblem = error.localizedDescription
    }
  }

  /// A new line to one KOS, answering for that KOS alone.
  private func line(for paired: Pairing) -> Connection {
    let id = paired.deviceId
    let line = Connection(log: Log.line, app: .mac, build: build)
    // On KOS's own computer this proves it, so KOS may rebuild this app there; elsewhere there is no secret to read.
    line.here = { nonce, device in HereProof.sign(hostNonce: nonce, deviceId: device) }
    line.hostHere = { nonce, device, proof in HereProof.verifyHost(proof: proof, deviceNonce: nonce, deviceId: device) }
    line.state = { [unowned self] in currentState(for: id) }
    // The chat's calls carry the chat, not the computer: they go to the window, every other call to the controller.
    line.onCall = { [unowned self] call in
      if let method = ChatMethod(rawValue: call.method) { return chat.handle(call, method, from: id) }
      if call.method == DashboardReply.method {
        // Only the KOS the calendar asked: another's answer is to nothing asked of it.
        if id == calendarKOS?.id, let reply = try? call.params(DashboardReply.self) { dashboard.received(reply) }
        return try? Outbound.reply(id: call.id, result: EmptyResult())
      }
      return await controller.handle(call, from: id)
    }
    line.onDrop = { [unowned self] in controller.lineDropped(from: id) }
    line.onRemoved = { [unowned self] in forget(id, sayRemoved: true) }
    line.onFace = { [unowned self] face in
      if FaceStore.keep(face, for: id) { changed() }
    }
    line.onTheme = { [unowned self] theme in
      if settings.keep(theme: theme, of: id) { changed() }
    }
    line.onUpdate = { [unowned self] notice in
      updates[id] = notice
      changed()
    }
    line.onStatus = { [unowned self] status in
      if case .connected = status { lastState[id] = currentState(for: id) }
      changed()
    }
    lines[id] = line
    return line
  }

  private func pairing(_ id: String) -> Pairing? {
    pairings.first { $0.deviceId == id }
  }

  /// The KOS the chat window talks to: the one chosen while it stays paired, else the first connected, else the first paired.
  private func chatTarget() -> (id: String, name: String?, link: LinkState)? {
    if chatKOS.flatMap(pairing) == nil {
      chatKOS = (pairings.first { lines[$0.deviceId]?.isProven == true } ?? pairings.first)?.deviceId
    }
    guard let id = chatKOS, let paired = pairing(id) else { return nil }
    return (id, pairings.count > 1 ? Self.name(paired) : nil, Self.link(lines[id]?.status ?? .disconnected))
  }

  /// A KOS's face as it last sent it, else KOS's own.
  private static func face(of id: String) -> FaceLook {
    FaceStore.face(for: id).map(FaceLook.init) ?? .kos
  }

  /// A KOS as the owner reads it: its address.
  private static func name(_ paired: Pairing) -> String {
    (try? paired.kosAddress().display) ?? paired.address
  }

  /// Paired with a KOS: another line beside the rest, or in place of the one
  /// to the same KOS, which keeps that KOS's rule about asking first.
  private func adopt(_ paired: Pairing) {
    let replaced = Pairings.replaced(by: paired, in: pairings)
    let next = Pairings.adding(paired, to: pairings)
    do {
      try PairingStore.save(next)
    } catch let error as DeviceError {
      return alert("Paired, but not kept.", error.message)
    } catch {
      return alert("Paired, but not kept.", error.localizedDescription)
    }
    let askFirst = replaced.first.map { settings.askFirst(for: $0.deviceId) } ?? true
    for old in replaced {
      controller.lineDropped(from: old.deviceId)
      // That KOS made a new device for this pairing; the old one goes from its list rather than sitting there offline.
      lines.removeValue(forKey: old.deviceId)?.unpair {}
      lastState[old.deviceId] = nil
      settings.forget(kos: old.deviceId)
      controller.forgot(kos: old.deviceId)
      FaceStore.forget(old.deviceId)
    }
    pairings = next
    settings.keepRules()
    settings.setAskFirst(askFirst, for: paired.deviceId)
    line(for: paired).start(paired)
    Log.app.notice("paired with \(paired.kos, privacy: .public)\(replaced.isEmpty ? "" : ", in place of the old pairing", privacy: .public)")
    changed()
  }

  private func confirmUnpair(_ id: String) {
    guard let paired = pairing(id) else { return }
    let question = NSAlert()
    question.messageText = "Unpair this Mac from \(Self.name(paired))?"
    question.informativeText = "That KOS forgets this Mac too, and cannot reach it again until you pair it anew. If it is offline now, remove this Mac in its Settings, Devices. Any other KOS stays paired."
    question.addButton(withTitle: "Unpair")
    question.addButton(withTitle: "Cancel")
    NSApp.activate(ignoringOtherApps: true)
    if question.runModal() == .alertFirstButtonReturn { forget(id, sayRemoved: false) }
  }

  /// This Mac and that KOS part: the owner unpaired it here, and that KOS is
  /// told so it forgets this Mac too; or that KOS removed it, and is not.
  private func forget(_ id: String, sayRemoved: Bool) {
    let name = pairing(id).map(Self.name) ?? "KOS"
    controller.lineDropped(from: id)
    if let line = lines.removeValue(forKey: id) {
      if sayRemoved { line.stop() } else { line.unpair {} }
    }
    lastState[id] = nil
    updates[id] = nil
    pairings = Pairings.removing(id, from: pairings)
    settings.forget(kos: id)
    controller.forgot(kos: id)
    FaceStore.forget(id)
    do {
      try PairingStore.save(pairings)
    } catch {
      Log.pairing.error("could not keep the pairings after unpairing: \(error.localizedDescription, privacy: .public)")
    }
    Log.app.notice("unpaired from \(name, privacy: .public)\(sayRemoved ? ", which removed this Mac" : "", privacy: .public)")
    changed()
    if sayRemoved { alert("\(name) removed this Mac.", "Pair it again from Settings, Devices in that KOS to use it.") }
  }

  /// That KOS sees this Mac offline until Connect; a session it holds ends with its line.
  private func disconnect(_ id: String) {
    guard let paired = pairing(id) else { return }
    lines[id]?.hold(paired)
    changed()
  }

  private func connect(_ id: String) {
    guard let paired = pairing(id) else { return }
    lines[id]?.start(paired)
    changed()
  }

  // MARK: Settings

  private func setAskFirst(_ on: Bool, for id: String) {
    guard !on else { return settings.setAskFirst(true, for: id) }
    let question = NSAlert()
    let which = pairings.count > 1 ? pairing(id).map { " from \(Self.name($0))" } ?? "" : ""
    question.messageText = "Let KOS start sessions\(which) without asking here?"
    question.informativeText =
      "Sessions will start when you approve them in that KOS's approval queue instead, for when you are away from this Mac. The border, the bar and Stop still show for every session."
    question.addButton(withTitle: "Stop asking here")
    question.addButton(withTitle: "Cancel")
    NSApp.activate(ignoringOtherApps: true)
    if question.runModal() == .alertFirstButtonReturn { settings.setAskFirst(false, for: id) }
  }

  /// The menu's icon and the window follow every line, the session and the pairings.
  private func changed() {
    chat.model.kosChoices = pairings.map { .init(id: $0.deviceId, name: Self.name($0)) }
    chat.refresh()
    followCalendar()
    let model = home.model
    model.kos = pairings.map { paired in
      let status = lines[paired.deviceId]?.status ?? .disconnected
      var deviceName = paired.name
      if case .connected(let name) = status { deviceName = name }
      return KOSEntry(
        id: paired.deviceId, host: Self.name(paired), dashboard: try? paired.kosAddress().base, deviceName: deviceName,
        link: Self.link(status), askFirst: settings.askFirst(for: paired.deviceId))
    }
    // The first KOS's word worth showing that the owner has not put away: only a KOS on this Mac rebuilds it.
    model.update = pairings.lazy.compactMap { [updates] in updates[$0.deviceId] }
      .first { UpdateWords($0) != nil && $0.key != settings.dismissedUpdate }
    let origin = controller.liveOrigin.flatMap(pairing)
    // The KOS at work, else the first that is connected, else the first there is: the one the window speaks of.
    let shown = origin ?? pairings.first { lines[$0.deviceId]?.isProven == true } ?? pairings.first
    model.face = shown.map { Self.face(of: $0.deviceId) } ?? .kos
    // The look follows the same KOS: the dashboard the owner would compare it with.
    appearance?.sent = shown.flatMap { settings.theme(of: $0.deviceId) }
    chat.session = controller.live.map { live in (controller.liveOrigin ?? "", live.conversation, live.paused) }
    chat.asking = controller.asking.map { ($0.origin, $0.conversation, $0.task, $0.until) }
    model.session = controller.live.map { live in
      SessionSummary(
        task: live.task, requester: live.requester, kos: pairings.count > 1 ? origin.map(Self.name) : nil,
        chat: live.conversation.flatMap { id in try? origin?.kosAddress().chat(id) }, until: live.until, paused: live.paused)
    }
    showWhole()
    followStopKey()
    turnChanged()
  }

  /// The home window's switch follows the mode, and its time.
  private func showWhole() {
    let whole = wholeSwitch.state()
    if home.model.whole != whole { home.model.whole = whole }
  }

  /// Whole screen's switch, in the menu bar's panel and the home window: this Mac's own windows, and nothing KOS says.
  private func wireWhole() {
    controller.lineUp = { [unowned self] origin in lines[origin]?.isProven == true }
    controller.logLink = { [unowned self] origin in try? pairing(origin)?.kosAddress().log }
    wholeSwitch.connected = { [unowned self] in
      pairings.filter { lines[$0.deviceId]?.isProven == true }.map { .init(id: $0.deviceId, name: Self.name($0)) }
    }
    wholeSwitch.lacks = { [unowned self] kos in controller.ready(for: kos).lacks }
    wholeSwitch.stopKeyTaken = { [unowned self] in stopKeyTaken() }
    wholeSwitch.turnOn = { [unowned self] kos in try await controller.turnOnWhole(for: kos) }
    wholeSwitch.turnOff = { [unowned self] in ownerStop.everything() }
    wholeSwitch.stands = { [unowned self] in (controller.whole.phase, controller.whole.until(.now)) }
    wholeSwitch.changed = { [unowned self] in changed() }
    menu.whole = wholeSwitch
    home.model.actions.setWhole = { [unowned self] on in wholeSwitch.press(on: on) }
    home.model.actions.chooseWhole = { [unowned self] kos in wholeSwitch.choose(kos) }
    home.model.actions.setWholeMinutes = { [unowned self] in settings.wholeMinutes = $0 }
    home.model.actions.setPaymentsAsk = { [unowned self] in controller.setPaymentsAsk($0) }
  }

  /// The calendar reads the KOS the chat talks to. Another KOS forgets the last one's; a line gone lets go of what
  /// was asked of it; a line come up reads the home's Today again.
  private func followCalendar() {
    let now = chatTarget().map { (id: $0.id, online: $0.link == .connected) }
    if now?.id != calendarKOS?.id {
      dashboard.reset()
      calendar.reset()
    } else if calendarKOS?.online == true && now?.online != true {
      dashboard.reset()
    }
    let cameOn = now?.online == true && calendarKOS?.online != true
    calendarKOS = now
    if cameOn { Task { await calendar.loadSoon() } }
  }

  /// The calendar's window, at an item's day with it open when one is given.
  private func openCalendar(_ item: CalendarItem?) {
    if let item {
      calendar.pick(item.start)
      calendar.opened = item
    }
    calendarWindow.show()
  }

  /// What KOS is at, on this Mac and in the chat window.
  private func turn() -> MenuTurn {
    let kos = pairings.count > 1 ? controller.liveOrigin.flatMap(pairing).map(Self.name) : nil
    return MenuTurn.of(session: controller.live, kos: kos, chat: chat.model, whole: controller.whole.phase)
  }

  /// The turn moved: the menu bar says so, the chat window keeps clear of what KOS works in, and the Mac stays awake
  /// while KOS works at steps: not through a long wait on the owner, nor past a turn that went quiet.
  private func turnChanged() {
    let now = turn()
    menu.refresh()
    chat.keepClear(of: controller.liveTarget, needsOwner: now.state == .waiting || now.state == .paused)
    lastHeard = Date()
    stayAwake(now.state == .working)
  }

  /// When the turn last moved; working, but quiet past `quietLimit`, the turn's end was lost and the Mac may nap.
  private var lastHeard = Date()
  private static let quietLimit: TimeInterval = 10 * 60

  private func stayAwake(_ working: Bool) {
    let on = working && Date().timeIntervalSince(lastHeard) < Self.quietLimit
    if on, awake == nil {
      awake = ProcessInfo.processInfo.beginActivity(options: .userInitiated, reason: "KOS is working on this Mac")
    } else if !on, let held = awake {
      ProcessInfo.processInfo.endActivity(held)
      awake = nil
    }
  }

  /// The key held to talk follows the owner's setting: registered when it changes, given back when they clear it.
  /// One they chose that macOS or another app has is said in Settings, and is not KOS's (TalkKey.bind); the
  /// standard, taken, is quietly none.
  private func bindTalkKey() {
    let kept = settings.talkKey
    guard !talkBound || kept != talkKey.kept else { return }
    talkBound = true
    talkKey.key?.release()
    var key: HotKey?
    let binding = TalkKey.bind(kept: kept, systemHas: HotKey.takenBySystem) { [unowned self] combo in
      key = HotKey(combo, pressed: { [unowned self] in chat.talk(down: true) }, released: { [unowned self] in chat.talk(down: false) })
      return key != nil
    }
    talkKey = (binding, kept, key)
    if let problem = binding.problem { Log.app.error("the key held to talk is not KOS's: \(problem, privacy: .public)") }
    home.model.talkKey = binding.combo?.label
    home.model.talkKeyProblem = binding.problem
  }

  /// The key that mutes: held, it is shown beside the mute and is not the owner's hand taking over (OwnKeys.bindMute).
  private func bindMuteKey() {
    let held = muteKey != nil
    muteKey?.key.release()
    var key: HotKey?
    let combo = OwnKeys.bindMute(systemHas: HotKey.takenBySystem) { [unowned self] combo in
      key = HotKey(combo, pressed: { [unowned self] in chat.voice.toggleMute() }, released: {})
      return key != nil
    }
    muteKey = combo.flatMap { combo in key.map { (combo, $0) } }
    // Said once each time it is lost, not each time KOS for Mac comes to the front.
    if muteKey == nil, held || !muteKeyAsked { Log.app.error("⌃⌥⌘M is taken by macOS or another app; the microphone is muted from the bar, the menu or the chat window") }
    muteKeyAsked = true
    chat.voice.muteKey = combo?.label
    overlay.setMic(chat.mic, muteKey: chat.voice.muteKey)
  }

  /// Where the owner allows the microphone and speech recognition: whichever of the two they refused.
  private static func openVoiceSettings() {
    let pane = SFSpeechRecognizer.authorizationStatus() == .denied ? "Privacy_SpeechRecognition" : "Privacy_Microphone"
    if let url = URL(string: "x-apple.systempreferences:com.apple.preference.security?\(pane)") { NSWorkspace.shared.open(url) }
  }

  /// "Pause KOS on this Mac", from Settings or the menu bar's panel. A Keychain that will not keep the change leaves
  /// the switch where it was: said in Settings, so the owner knows why.
  private func setPausedHere(_ on: Bool) {
    // Paused, nothing listens either: a microphone left open would be a way round the pause.
    if ShutOff.ends(pausing: on) { chat.stopListening("paused on this Mac") }
    home.model.pauseProblem = controller.setPausedHere(on) ? nil : "The Keychain would not keep this. Allow KOS for Mac its Keychain item, then try again."
  }

  /// While Whole screen is on there is a stop key whether or not they set one.
  private var heldStopKey: StopKey { settings.stopKey.held(wholeOn: controller.whole.phase != .off) }

  private func followStopKey() {
    if stopKeyArmed.changed(heldStopKey) { armStopKey() }
  }

  /// The owner's key to stop KOS, taken from macOS afresh whenever they change it. Stops as the menu's Stop does,
  /// mid-step too: the session ends on this Mac at once and KOS is told.
  private func armStopKey() {
    let key = heldStopKey
    stopKey = nil
    stopKey = HotKey.stop(key) { [unowned self] in ownerStop.everything() }
    if stopKey == nil, key != .none { Log.app.error("the stop key is taken by another app; Stop is in the menu and on the bar") }
  }

  /// The stop key Whole screen would have, when another app or a shortcut of the Mac's holds it: asked of macOS, and
  /// given straight back unless it is held here already.
  private func stopKeyTaken() -> StopKey? {
    let key = settings.stopKey.held(wholeOn: true)
    if let combo = key.combo, HotKey.takenBySystem(combo) { return key }
    if stopKey != nil, key == heldStopKey { return nil }
    return HotKey.stop(key, pressed: {}) == nil ? key : nil
  }

  private func snapshot() -> StatusMenu.Snapshot {
    StatusMenu.Snapshot(
      kos: pairings.map { (Self.name($0), lines[$0.deviceId]?.status ?? .disconnected) },
      turn: turn(), timeInMenuBar: settings.timeInMenuBar, until: controller.whole.until(.now) ?? controller.live?.until)
  }

  private static func link(_ status: Connection.Status) -> LinkState {
    switch status {
    case .connecting: return .connecting
    case .connected: return .connected
    case .offline(let why): return .offline(why)
    case .untrusted: return .untrusted
    case .replaced: return .replaced
    case .outdated: return .outdated
    case .disconnected: return .disconnected
    }
  }

  // MARK: State

  private func currentState(for id: String) -> DeviceState {
    DeviceState(consent: settings.consent(for: id), permissions: SystemPermissions.current(), displays: Displays.info(), index: IndexVersion.current, grants: GrantVersion.current)
  }

  private func reportStateIfChanged() {
    for (id, line) in lines where line.isProven {
      let now = currentState(for: id)
      guard now != lastState[id], let message = try? Outbound.state(now) else { continue }
      lastState[id] = now
      line.send(message)
    }
  }

  /// A command from the window onto the clipboard; its button says Copied for a moment.
  private func copy(_ command: String) {
    Clipboard.copy(command)
    home.model.commandCopied = true
    Task { [weak self] in
      try? await Task.sleep(nanoseconds: 2_000_000_000)
      self?.home.model.commandCopied = false
    }
  }

  private func alert(_ title: String, _ detail: String) {
    let alert = NSAlert()
    alert.messageText = title
    alert.informativeText = detail
    NSApp.activate(ignoringOtherApps: true)
    alert.runModal()
  }
}
