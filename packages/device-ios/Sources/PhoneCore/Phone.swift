import DeviceCore
import DeviceKit
import DeviceLink
import Foundation

/// KOS for iPhone as one thing: the pairing it keeps, the line to that KOS,
/// and the chat, glance and voice the screens draw.
///
/// It talks to one KOS. Its calls are the chat calls KOS for Mac's window
/// takes, drawn the same way (ChatCalls), the glance, the artifacts and the
/// dashboard's pages (Board); any other call is refused, since a phone has no
/// screen for KOS to see or work.
/// Its words go as the `phone` surface's, beside nothing, with the files
/// picked for them.
@MainActor
public final class Phone: ObservableObject {
  /// What this app is to KOS (docs/computer.md, A phone).
  public static let platform = "ios"

  public let chat = ChatModel()
  public let glance = GlanceModel()
  public let artifacts: ArtifactShelf
  public let tray = AttachmentTray()
  public let board: Board
  public let voice: VoiceModel
  public let reader: ReplyReader
  public let pairing: PairingFlow
  public let push: PushModel

  /// The KOS this phone is paired with, none before it is.
  @Published public private(set) var paired: Pairing?
  /// Apple's servers may turn the owner's voice to words where this iPhone cannot itself: off until they say so.
  @Published public var speechServers = false {
    didSet { preferences.setValue(speechServers, Self.speechServersKey) }
  }
  /// Where that choice is kept, for the recognizer to read.
  public static let speechServersKey = "speechOnAppleServers"
  /// The dashboard's theme as that KOS last sent it, kept from the last launch until it sends again.
  @Published public private(set) var theme: DashboardTheme?
  /// Said over the pairing screen when the saved pairing could not be read or kept.
  @Published public private(set) var problem: String?
  /// KOS's word on this app's build: a newer one is ready when it says this one is behind.
  @Published public internal(set) var update: UpdateNotice?

  /// KOS has a newer build of this app. Native code cannot update itself, so it is the owner's to run from Xcode.
  public var updateReady: Bool { update?.state == .behind }

  /// How long the phone waits on KOS: to say it has the owner's words, and to show the chat once asked. `sleep` is the
  /// clock every wait of the phone's keeps, these and those of its voice, artifacts and pages, so a test drives them all.
  public struct Timing: Sendable {
    public var takeWithin: Duration
    public var showWithin: Duration
    /// Woken by a notification's Approve or Deny: how long the line has to come up, and KOS to settle the ask.
    public var wakeWithin: Duration
    public var settleWithin: Duration
    public var sleep: @Sendable (Duration) async -> Void

    public init(
      takeWithin: Duration, showWithin: Duration, wakeWithin: Duration = .seconds(10), settleWithin: Duration = .seconds(8),
      sleep: @escaping @Sendable (Duration) async -> Void = { try? await Task.sleep(for: $0) }
    ) {
      self.takeWithin = takeWithin
      self.showWithin = showWithin
      self.wakeWithin = wakeWithin
      self.settleWithin = settleWithin
      self.sleep = sleep
    }

    /// The side panel's waits: twelve seconds for the words, six for the chat.
    public static let standard = Timing(takeWithin: .seconds(12), showWithin: .seconds(6))
  }

  private let vault: PairingVault
  private let makeLine: () -> Line
  private let haptics: Haptics
  private let preferences: Preferences
  private let timing: Timing
  private var line: Line?
  /// Addresses being tried now: the line there is stays as it is, as one of the two would put the other out.
  private var trying = 0
  private var wasOnline = false
  private var taking: Task<Void, Never>?
  private var showing: Task<Void, Never>?
  /// Set while KOS is to be asked about what went before the line was back.
  private var asking: Task<Void, Never>?
  /// The press of Stop whose half reply has landed: the replies after it are read aloud, though words still waiting keep the press.
  private var hushed: Date?
  /// The turn that was working, so its end asks for a fresh glance.
  private var wasWorking = false
  private var watch: Task<Void, Never>?
  /// Asked to listen (Ask KOS) before KOS was on the line to hear: it listens once the chat is shown.
  private var listenWhenShown = false
  /// The app is on screen: a line opened to decide from a notification while it is not is closed again after.
  var onScreen = false
  private var loaded = false
  /// Why the saved pairing could not be read, while it could not.
  private var unreadable: String?
  /// Asks KOS said were settled since the line came up, for a decision from a notification to hear its own.
  private var settledByKOS: Set<String> = []
  /// Why KOS did not take a yes given off the card, by its ask.
  private var refusedByKOS: [String: String] = [:]
  private let waits = Waits()

  public init(
    vault: PairingVault, pairer: Pairer, recognizer: SpeechRecognizer, speaker: Speaker, haptics: Haptics, preferences: Preferences, words: WordStore = .memory(),
    line: @escaping () -> Line, notifier: Notifier = NoNotifier(), name: String = "iPhone", timing: Timing = .standard
  ) {
    self.vault = vault
    makeLine = line
    self.haptics = haptics
    self.preferences = preferences
    self.timing = timing
    voice = VoiceModel(recognizer: recognizer, words: .phone, sleep: timing.sleep)
    artifacts = ArtifactShelf(sleep: timing.sleep)
    board = Board(haptics: haptics, sleep: timing.sleep)
    reader = ReplyReader(speaker: speaker, preferences: preferences)
    chat.keepWords(in: words)
    pairing = PairingFlow(pairer: pairer, name: name)
    push = PushModel(notifier: notifier)
    theme = preferences.value(KeptTheme.self, Keys.theme)?.theme
    speechServers = preferences.value(Bool.self, Self.speechServersKey) ?? false
    if let face = preferences.value(FaceDrawing.self, Keys.face) { chat.face = FaceLook(face) }
    wire()
  }

  /// How the app is drawn: as the dashboard looks, the phone's own appearance before KOS has said.
  public var mode: ThemeMode { ThemeChoice.dashboard.mode(sent: theme) }

  // MARK: Life

  /// On screen: the saved pairing, read, and its line dialled; what the owner allows for notifications, read.
  public func start() {
    onScreen = true
    load()
    Task { await push.refresh() }
  }

  /// The saved pairing read and dialled, once it can be: from the screen, or from a notification's action with no screen up.
  private func load() {
    chat.readWords()
    guard !loaded else { return }
    do {
      // Nothing found is read once more, and again when the app is next opened: a locked phone may say so of a pairing
      // that is there. With none at all, words that could be read are nobody's.
      paired = try vault.load().first ?? vault.load().first
      if problem == unreadable { problem = nil }
      loaded = paired != nil
      if !loaded, !chat.unread { chat.forgetBoxes() }
    } catch {
      unreadable = (error as? DeviceError)?.message ?? error.localizedDescription
      problem = unreadable
      return
    }
    chat.paired = paired != nil
    if let paired { dial(paired) }
  }

  /// Back on screen: a line the system let drop is dialled again, and the chat and glance are asked for afresh.
  public func foreground() {
    onScreen = true
    let had = paired != nil
    load()
    guard paired != nil else { return }
    Task { await push.refresh() }
    // Dialled just now.
    guard had else { return }
    if chat.online {
      if listenWhenShown, chat.usable { beginListening() }
      opened()
    } else if trying == 0 {
      line?.redialNow()
    }
  }

  /// Off screen: nothing is read aloud to a phone in a pocket, nothing listens, and what was being heard waits in the
  /// box. The line is left to the system.
  public func background() {
    onScreen = false
    listenWhenShown = false
    reader.stop()
    voice.leave("background")
    chat.saveWords()
  }

  /// Another tab is shown: that is leaving the chat. Listening ends, and what was being heard is its draft; what the
  /// owner had finished saying goes.
  public func leaveChat() {
    listenWhenShown = false
    voice.settleNow()
    _ = chat.endHearing(by: voice)
  }

  /// Ask KOS, from outside the app's screens: listening starts now, or once KOS has shown the chat. Not paired, the
  /// pairing screen is what shows, and nothing listens.
  public func listen() {
    guard paired != nil else { return }
    // Never behind an open artifact: the chat it is said in shows.
    artifacts.close()
    // Asked for on the way to the screen, it waits for it: nothing listens behind another app.
    if chat.usable, onScreen {
      beginListening()
    } else {
      listenWhenShown = true
    }
  }

  private func beginListening() {
    listenWhenShown = false
    guard !voice.listening, voice.state != .asking else { return }
    reader.stop()
    voice.press()
  }

  /// Forgets this KOS here and tells it to forget this phone, then shows the pairing again.
  public func unpair() {
    let keptLine = line
    line = nil
    forget()
    keptLine?.unpair {}
  }

  // MARK: The line

  /// KOS is at another address now, as the owner typed it (AddressMove). Why it was not taken, or nil.
  public func changeAddress(_ text: String) async -> String? {
    guard let old = paired else { return "This iPhone is not paired any more." }
    let trial = newLine()
    trying += 1
    let refused = await AddressMove.refused(old.deviceId, to: text, on: trial, old: { line }, in: { [weak self] in self?.paired.map { [$0] } ?? [] }) { next in
      try vault.save(next)
      paired = next.first
    }
    trying -= 1
    // Held off by a decision from a notification meanwhile, and shown again since.
    defer { if onScreen, line?.status == .disconnected { line?.redialNow() } }
    if let refused { return refused }
    line?.stop()
    line = trial
    trial.adopt()
    status(.connecting)
    status(trial.status)
    return nil
  }

  private func dial(_ pairing: Pairing) {
    line?.stop()
    let line = newLine()
    self.line = line
    chat.link = .connecting
    line.start(pairing)
  }

  private func newLine() -> Line {
    let line = makeLine()
    line.state = { .phone }
    line.onStatus = { [weak self] status in self?.status(status) }
    line.onCall = { [weak self] call in self?.handle(call) }
    line.onFace = { [weak self] face in self?.faced(face) }
    line.onTheme = { [weak self] theme in self?.themed(theme) }
    line.onUpdate = { [weak self] notice in self?.update = notice }
    return line
  }

  private func status(_ status: Connection.Status) {
    chat.link = LinkState(status)
    let online = chat.online
    defer {
      wasOnline = online
      waits.check()
    }
    if !online {
      settledByKOS = []
      refusedByKOS = [:]
      if voice.lostKOS() { chat.error = VoiceCommand.offlineWords }
    }
    if online && !wasOnline { opened() }
    // Words on their way when the line dropped were never taken: they go back to the owner.
    if !online && wasOnline { board.dashboard.reset() }
    if !online && wasOnline && !chat.unsettled.isEmpty { chat.giveBack() }
  }

  /// Shown the chat, the chats and the glance, and told when KOS does not show it.
  private func opened() {
    if let token = push.current { tell(.push(token)) }
    board.inbox.lineUp()
    tell(.open)
    tell(.list)
    glance.ask()
    showing?.cancel()
    let sleep = timing.sleep, within = timing.showWithin
    // What went before the line dropped may still be on its way in there.
    asking?.cancel()
    if !chat.toAsk.isEmpty {
      asking = Task { [weak self] in
        await sleep(ChatModel.askAfter)
        guard !Task.isCancelled, let self else { return }
        ask(chat.toAsk)
      }
    }
    showing = Task { [weak self] in
      await sleep(within)
      guard !Task.isCancelled, let self, self.chat.online else { return }
      // On and silent: a KOS from before phones, that cannot talk here, or one still starting.
      self.chat.notShown(chats: self.line?.chats == true)
    }
  }

  /// A call from KOS: the chat's, drawn; the glance, kept; anything else refused, as a phone has nothing else.
  func handle(_ call: Call) -> Data? {
    do {
      if call.method == Glance.method {
        glance.received(try call.params(Glance.self))
        return try? Outbound.reply(id: call.id, result: EmptyResult())
      }
      if let artifact = try artifactCall(call) { return artifact }
      if call.method == DashboardReply.method {
        board.dashboard.received(try call.params(DashboardReply.self))
        return try? Outbound.reply(id: call.id, result: EmptyResult())
      }
      guard let method = ChatMethod(rawValue: call.method) else {
        return try? Outbound.reply(id: call.id, error: .badRequest("KOS for iPhone only chats: it has no \(call.method)."))
      }
      let asks = chat.asks.count
      // Read before the call is drawn, which ends the turn and the press with it.
      let pressed = chat.stopPressed
      let stopped = pressed != nil && pressed != hushed
      switch try ChatCalls.draw(call, as: method, into: chat) {
      case .shown:
        showing?.cancel()
        showing = nil
        // Words the chat does not have yet are still KOS's to take: the wait on them goes on.
        if chat.unsettled.isEmpty { heardBack() }
        tray.shown(onWay: chat.sentKeys)
        let landed = reader.shown(conversation: chat.conversation, lines: chat.lines, quiet: stopped || voice.active)
        if stopped && landed { hushed = pressed }
        if listenWhenShown && chat.usable { beginListening() }
      case .status:
        if chat.waitOver { heardBack() }
      case .other:
        if chat.asks.count > asks { haptics.attention() }
        // A yes given off the card and not taken: the card says why once it is opened.
        if method == .ask, let asked = try? call.params(ChatAsk.self), let why = asked.approval.refused {
          refusedByKOS[asked.approval.id] = why
          board.inbox.notTaken(asked.approval.id, why)
          glance.ask()
          waits.check()
        }
        // Decided elsewhere: the glance's row and the Inbox's go as the chat's card does.
        if method == .settled, let settled = try? call.params(ChatSettled.self) {
          glance.settled(settled.approval)
          board.inbox.settledElsewhere(settled.approval)
          push.withdraw(ask: settled.approval)
          settledByKOS.insert(settled.approval)
          waits.check()
        }
      }
      return try? Outbound.reply(id: call.id, result: EmptyResult())
    } catch let error as DeviceError {
      return try? Outbound.reply(id: call.id, error: error)
    } catch {
      return try? Outbound.reply(id: call.id, error: DeviceError(.internal, error.localizedDescription))
    }
  }

  /// A call about the owner's artifacts, answered; nil for any other.
  private func artifactCall(_ call: Call) throws -> Data? {
    switch call.method {
    case ArtifactItem.listMethod: artifacts.received(try call.params(ArtifactList.self))
    case ArtifactOpened.method: artifacts.received(try call.params(ArtifactOpened.self))
    case ArtifactReadAnswer.method: artifacts.received(try call.params(ArtifactReadAnswer.self))
    default: return nil
    }
    return try Outbound.reply(id: call.id, result: EmptyResult())
  }

  private func faced(_ face: FaceDrawing) {
    chat.face = FaceLook(face)
    preferences.setValue(face, Keys.face)
  }

  private func themed(_ theme: DashboardTheme) {
    guard theme != self.theme else { return }
    self.theme = theme
    preferences.setValue(KeptTheme(theme), Keys.theme)
  }

  private func forget() {
    line?.stop()
    do {
      try vault.save([])
    } catch {
      problem = (error as? DeviceError)?.message ?? error.localizedDescription
    }
    paired = nil
    chat.paired = false
    push.reset()
    leave()
  }

  /// Nothing of the KOS this phone was with stays: its theme, its face, its chat and its glance.
  private func leave() {
    theme = nil
    update = nil
    preferences.set(nil, forKey: Keys.theme)
    preferences.set(nil, forKey: Keys.face)
    reader.stop()
    voice.cancel()
    chat.reset()
    chat.forgetBoxes()
    chat.link = nil
    chat.face = .kos
    glance.reset()
    artifacts.reset()
    board.reset()
    tray.reset()
    listenWhenShown = false
    wasOnline = false
  }

  // MARK: The owner

  private func wire() {
    pairing.paired = { [weak self] pairing in self?.keep(pairing) }
    pairing.current = { [weak self] in self?.paired?.address }
    // A token APNs gives while KOS is on the line goes at once; one given off it goes when the line comes up.
    push.tell = { [weak self] token in
      guard let self, self.chat.online else { return }
      self.tell(.push(token))
    }
    chat.send = { [weak self] text, _, said, id in self?.say(text, said: said, id: id) }
    chat.rewind = { [weak self] again in self?.tell(.rewind(again, beside: .none)) { [weak self] in self?.waitToBeTaken() } }
    chat.unqueue = { [weak self] chat, id in self?.tell(.unqueue(chat: chat, mid: id)) }
    chat.askStanding = { [weak self] ids in self?.ask(ids) }
    // Decided in the chat, the glance or the Inbox, by its id each way; the others drop it too.
    chat.decide = { [weak self] id, approved, remember, code, keyed, from in
      self?.glance.settled(id)
      self?.board.inbox.settledElsewhere(id)
      self?.decided(.decide(approval: id, approved: approved, remember: remember, code: code, keyed: keyed, from: self?.place(from)), id)
    }
    glance.decide = { [weak self] id, approved, remember, code, from in
      self?.chat.settled(id)
      self?.board.inbox.settledElsewhere(id)
      self?.decided(.decide(approval: id, approved: approved, remember: remember, code: code, from: self?.place(from)), id)
    }
    board.inbox.places = { [weak self] in self?.line?.places == true }
    board.inbox.settled = { [weak self] id in
      self?.chat.settled(id)
      self?.glance.settled(id)
    }
    // Asked only while KOS is on the line: off it, a page says so at once rather than waiting.
    board.dashboard.tell = { [weak self] event in
      guard let self, self.chat.online, let line = self.line, let frame = try? event.frame() else { return false }
      line.send(frame, done: nil)
      return true
    }
    chat.list = { [weak self] in self?.tell(.list) }
    chat.hears(by: voice)
    chat.withFiles = { [weak self] in self?.tray.files.isEmpty == false }
    chat.boxMoved = { [weak self] move in self?.tray.follow(move) }
    tray.added = { [weak self] in self?.chat.letGo() }
    chat.switchTo = { [weak self] id in
      if id != self?.chat.conversation { self?.chat.leaveForAnother() }
      self?.tell(.switchTo(conversation: id))
    }
    chat.askMentions = { [weak self] q in self?.tell(.mentions(q)) }
    chat.setMode = { [weak self] mode in self?.tell(.mode(mode, for: self?.chat.target)) }
    chat.trust = { [weak self] in self?.tell(.trust(self?.chat.target)) }
    chat.chooseModel = { [weak self] choice in self?.tell(.model(choice)) }
    chat.stop = { [weak self] in
      self?.reader.stop()
      // What is being said is not sent after it, to start KOS again.
      self?.voice.drop()
      // Said in the thread's foot now, before KOS answers.
      self?.chat.stopTold()
      self?.tell(.stop(chat: self?.chat.conversation))
    }
    glance.askKOS = { [weak self] in self?.tell(.glance) }
    artifacts.tell = { [weak self] event in self?.tell(event) }
    // Spoken words go alone: a question asked hands-free (Ask KOS) takes no file the owner did not see go with it.
    voice.send = { [weak self] words, duringSession, byHand in
      guard let chat = self?.chat else { return }
      if chat.usable { chat.sayHeard(words) } else { chat.keep(words, duringSession: duringSession, box: .unsent(duringSession: duringSession, byHand: byHand), why: VoiceCommand.offlineWords) }
    }
    // Dictated on to the box: they wait there, or go with it when Send ended them.
    voice.join = { [weak self] words, duringSession, thenSend in
      guard let self else { return }
      self.chat.join(words, duringSession: duringSession)
      if thenSend, self.chat.usable { self.chat.sendDraft(files: self.tray.files.map(\.name)) }
    }
    // Not sent, as by a Stop in the middle of them: they wait in the box, marked, and why is said once, over it.
    voice.dropped = { [weak self] unsent in
      guard let self else { return }
      self.chat.keep(unsent.words, duringSession: unsent.duringSession, box: unsent.box, why: VoiceWords.phone.reason(unsent.why), byMute: unsent.why == .muted && self.voice.mutesToGoOn)
      self.voice.note = nil
    }
    // The owner's voice wins: a reply being read stops for it.
    voice.unseen = { [weak self] in self?.onScreen != true }
    voice.willListen = { [weak self] in self?.reader.stop() }
    // A turn ending changes what is running: the glance is asked again.
    watch = Task { [weak self] in
      guard let chat = self?.chat else { return }
      for await working in chat.$working.values {
        guard let self else { return }
        if self.wasWorking && !working && self.chat.online { self.glance.ask() }
        self.wasWorking = working
      }
    }
  }

  /// A pairing made, kept in place of any other: the KOS it replaces is told to forget this phone, and none
  /// of what it said is heard after.
  private func keep(_ pairing: Pairing) {
    do {
      try vault.save([pairing])
    } catch {
      problem = (error as? DeviceError)?.message ?? error.localizedDescription
      return
    }
    if let replaced = line {
      line = nil
      replaced.onStatus = nil
      replaced.onCall = nil
      replaced.onFace = nil
      replaced.onTheme = nil
      replaced.onUpdate = nil
      replaced.unpair {}
      leave()
    } else {
      // What is kept was for a KOS this phone could not read the pairing of.
      chat.forgetBoxes()
    }
    problem = nil
    paired = pairing
    chat.paired = true
    haptics.done()
    loaded = true
    dial(pairing)
    // Paired is when KOS's asks first matter here: the owner is asked once whether they may come to the lock screen.
    Task { await push.offer() }
  }

  private func decided(_ decision: ChatEvent, _ id: String) {
    haptics.tap()
    push.withdraw(ask: id)
    tell(decision)
  }

  // MARK: Notifications

  private static let notShownWhole = "Not approved yet: the notification may not show all of it."

  /// Where a yes was given, for a KOS that reads it; nothing for one that does not.
  private func place(_ from: DecidedFrom) -> DecidedFrom? { line?.places == true ? from : nil }

  /// Approve or Deny pressed on an ask's notification, the app perhaps not open: the line is dialled if it is
  /// down, the decision goes over it as any of the phone's does, and the line is closed again once KOS has
  /// settled the ask, if the app is still off screen. A yes counts only from a notification that held the whole ask.
  public func decide(fromNotification id: String, category: String, approved: Bool) async -> PushDecision {
    if approved && !PushNote.approves(category) { return .refused(Self.notShownWhole) }
    load()
    guard let paired else { return .unreached }
    defer {
      if !onScreen, self.paired != nil { line?.hold(paired) }
    }
    if !chat.online {
      if line == nil { dial(paired) } else { line?.redialNow() }
    }
    guard await waits.until(within: timing.wakeWithin, sleep: timing.sleep, { [weak self] in self?.chat.online == true }) else { return .unreached }
    if approved, line?.places != true { return .refused(Self.notShownWhole) }
    settledByKOS.remove(id)
    refusedByKOS[id] = nil
    chat.settled(id)
    glance.settled(id)
    board.inbox.settledElsewhere(id)
    push.withdraw(ask: id)
    tell(.decide(approval: id, approved: approved, remember: false, from: .push))
    let answered = await waits.until(within: timing.settleWithin, sleep: timing.sleep, { [weak self] in self?.settledByKOS.contains(id) == true || self?.refusedByKOS[id] != nil })
    if let why = refusedByKOS[id] { return .refused(why) }
    return answered ? .done : .unreached
  }

  /// A decision from a notification that did not go: one that opens the ask, in its place.
  /// `why` when KOS answered and did not take it.
  public func couldNotDecide(_ id: String, why: String? = nil) {
    push.couldNotDecide(ask: id, why: why)
  }

  /// A push KOS sent while the app was not drawing: an ask settled elsewhere comes down everywhere here.
  public func received(_ note: PushNote) {
    switch note {
    case .settled(let id):
      chat.settled(id)
      glance.settled(id)
      board.inbox.settledElsewhere(id)
      push.withdraw(ask: id)
    case .ask:
      if chat.online { glance.ask() }
    }
  }

  /// An ask's notification tapped: the Inbox opens it.
  public func open(ask id: String) {
    board.inbox.reveal(id)
  }

  /// How messages stand is asked, and asked again until KOS says.
  private func ask(_ ids: [String]) {
    guard chat.online, !ids.isEmpty else { return }
    tell(.standing(ids))
    waitToBeTaken()
  }

  /// The owner's words, with the files the box showed going with them sent ahead in parts. Words that named none
  /// (spoken ones, a command) go alone, and the files wait in the box.
  private func say(_ text: String, said: Said, id: String?) {
    let files = chat.files(of: id ?? text).isEmpty ? [] : tray.take(with: id ?? text)
    for file in files {
      for part in AttachmentPart.parts(id: file.id, name: file.name, mediaType: file.mediaType, bytes: file.bytes) { tell(.attach(part)) }
    }
    taking?.cancel()
    // KOS says it has the words at once, once they are all sent: the wait starts when the last of them has gone, so
    // a slow upload is not taken for a KOS that cannot talk here.
    tell(.send(text: text, to: chat.target, beside: .none, files: files.map(\.id), said: said, mid: id)) { [weak self] in self?.waitToBeTaken() }
  }

  private func waitToBeTaken() {
    taking?.cancel()
    let sleep = timing.sleep, within = timing.takeWithin
    taking = Task { [weak self] in
      await sleep(within)
      guard !Task.isCancelled, let self else { return }
      ask(chat.giveBack())
    }
  }

  private func heardBack() {
    taking?.cancel()
    taking = nil
  }

  /// An event to KOS; `done` once it went, or could not.
  private func tell(_ event: ChatEvent, done: (@MainActor () -> Void)? = nil) {
    guard let line, let frame = try? event.frame() else {
      done?()
      return
    }
    line.send(frame, done: done)
  }

  private enum Keys {
    static let theme = "dashboardTheme"
    static let face = "kosFace"
  }
}

/// The dashboard's theme as kept between launches.
private struct KeptTheme: Codable {
  let mode: ThemeMode
  let drawn: DrawnTheme?

  init(_ theme: DashboardTheme) {
    mode = theme.mode
    drawn = theme.drawn
  }

  var theme: DashboardTheme { DashboardTheme(mode: mode, drawn: drawn) }
}

extension LinkState {
  /// Where a line stands, as the screens say it.
  public init(_ status: Connection.Status) {
    switch status {
    case .connecting: self = .connecting
    case .connected: self = .connected
    case .offline(let why): self = .offline(why)
    // Where phones alone are taken is the wrong address for anything else.
    case .notThere, .phonesOnly: self = .notThere
    case .untrusted: self = .untrusted
    case .addressRefused: self = .addressRefused
    case .removed: self = .removed
    case .replaced: self = .replaced
    case .outdated: self = .outdated
    case .disconnected: self = .disconnected
    }
  }
}
