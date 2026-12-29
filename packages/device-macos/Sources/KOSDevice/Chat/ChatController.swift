import AppKit
import Combine
import DeviceCore
import DeviceUI

/// KOS for Mac's chat window and the KOS it talks to: the chat that KOS's
/// calls show, drawn; the owner's words and decisions, sent on; and the app
/// in front, told with each message as where they spoke.
///
/// The owner's voice goes the same way as their typing (docs/computer.md,
/// Voice): what they said is sent once they have finished, a session of this
/// chat's is paused while they speak and handed back after, and Stop said
/// whole is the Mac's own Stop. Hands-free is the owner's switch and stays on
/// whatever this window does; what says the microphone is open is the menu
/// bar, its panel and the session's bar (`onMic`), and the Mac locking
/// or sleeping ends it (`ListeningGuard`). Hands-free during any session on
/// this Mac takes only Stop.
///
/// It talks to one KOS at a time, the one the window speaks of (the one at
/// work, else the first connected, else the first paired), and a call from
/// any other is answered and left undrawn.
@MainActor
final class ChatController {
  let model = ChatModel()
  /// The microphone button and the key held to talk.
  let voice: VoiceModel
  /// Pauses the session on this Mac, as the owner's hand does.
  var pause: () -> Void = {}
  /// Whether anything is going that Stop, said aloud, would stop; and the Stop itself.
  var going: () -> Bool = { false }
  var stopSaid: () -> Void = {}
  /// "Pause KOS on this Mac" is on: nothing heard is sent.
  var pausedHere: () -> Bool = { false }
  /// Where the microphone stands, and that it changed: the menu bar and the session's bar show it.
  private(set) var mic = MicState.off
  var onMic: ((MicState) -> Void)?
  private var micWatch: AnyCancellable?
  /// Ends listening when the Mac leaves the owner's eyes: the display asleep, the screen locked. Kept for the app's life.
  private let unseen: ListeningGuard
  private var hold = VoiceHold()
  /// A frame to a KOS, by this Mac's device id there.
  var send: ((String, Data) -> Void)?
  /// The KOS the window talks to: its id, what to call it when there are several, and where its line stands.
  var target: () -> (id: String, name: String?, link: LinkState)? = { nil }
  /// Whether the KOS on that line says it shows devices its chats.
  var shows: (_ origin: String) -> Bool = { _ in false }
  /// Whether the KOS on that line says it reads where a yes was given.
  var readsPlaces: (_ origin: String) -> Bool = { _ in false }
  var faceOf: (String) -> FaceLook = { _ in .kos }
  var isHidden: (String?) -> Bool = { _ in false }
  /// The fields KOS typed a secret into this session: the selection is never read from them.
  var typedFields: () -> [AXUIElement] = { [] }
  /// The session on this Mac, and the ask for one, by the KOS and the chat they are for: the window shows its own chat's alone.
  var session: (origin: String, conversation: String?, paused: Bool)? {
    didSet {
      scope()
      // Whichever chat it is for, KOS is working this Mac: what is heard meanwhile says so (VoiceModel).
      voice.setSession(session != nil)
    }
  }
  var asking: (origin: String, conversation: String?, task: String, until: Date)? { didSet { scope() } }
  /// Told after each call from KOS is drawn: the menu bar follows the turn.
  var onDrawn: (() -> Void)?

  private lazy var window: ChatWindow = {
    let window = ChatWindow(model: model, voice: voice)
    window.onKey = { [weak self] in self?.readSelection() }
    // Back from another app, the owner may have selected something else in the same field: read as on opening.
    window.onResign = { [weak self] in self?.openRead = true }
    return window
  }()
  /// Whether the window was ever made: stepping aside does not make one.
  private var made = false
  /// What KOS works in while a session runs, in AppKit's screen points: the window keeps clear of it.
  private var workingIn: CGRect?
  /// The window put away for the session, and where it stood when the session began.
  private var aside = ChatAside()
  private var before: CGRect?
  private var talkingTo: String?
  private var wasOnline = false
  private var taking: Timer?
  /// Set while the window waits for a KOS that is on to show the chat.
  private var showing: Timer?
  /// Set while a KOS is to be asked about what went before its line was back.
  private var askingAfter: Timer?
  /// The app the owner was in, watched from launch so it is known when the window first opens over KOS for Mac's own.
  private var front = FrontTracker<NSRunningApplication> { $0.processIdentifier == ProcessInfo.processInfo.processIdentifier }
  private var frontWatch: NSObjectProtocol?
  private var quitWatch: NSObjectProtocol?
  /// Whether each running app is built on Chromium, looked up in its bundle once rather than on every read.
  private var chromium = PerProcess<Bool>()
  private let selection = SelectionReader(Accessibility())
  /// Where the selection is read, off the main thread: an app slow to answer holds this queue, not the windows.
  private let selectionQueue = DispatchQueue(label: "kos.selection", qos: .userInitiated)
  private var reading = false
  private var readAgain = false
  /// Set as the window opens, or gives the keyboard up: the next read is made whatever the last one found.
  private var openRead = false
  /// The owner was told once that without Accessibility the window cannot bring in what they select.
  private var toldAccess = false
  /// A picture from the clipboard, for the words about to be sent.
  private var clipboardPicture: (id: String, png: Data)?

  /// How long the window waits to hear that KOS has the owner's words before it gives them back.
  private static let takeWithin: TimeInterval = 12
  /// How long a KOS that is on has to show the chat, as the side panel waits, before the window says it cannot talk here.
  private static let showWithin: TimeInterval = 6

  init(recognizer: SpeechRecognizer) {
    voice = VoiceModel(recognizer: recognizer)
    unseen = ListeningGuard(voice: voice)
    voice.send = { [weak self] words, duringSession, byHand in self?.heard(words, duringSession: duringSession, byHand: byHand) }
    voice.join = { [weak self] words, duringSession, thenSend in self?.joined(words, duringSession: duringSession, thenSend: thenSend) }
    voice.speaking = { [weak self] on in self?.speaking(on) }
    voice.dropped = { [weak self] unsent in
      guard let self else { return }
      if unsent.stops(going: self.going()) {
        self.voice.note = nil
        return self.stopSaid()
      }
      self.keep(unsent.words, duringSession: unsent.duringSession, why: VoiceWords.desk.reason(unsent.why), box: unsent.box, byMute: unsent.why == .muted && self.voice.mutesToGoOn)
    }
    // Counts and reasons only: the model never hands a heard word to its log.
    voice.log = { Log.voice.notice("\($0, privacy: .public)") }
    // Kept as it is told: the voice's own is still the old one while a change is being said.
    micWatch = voice.$state.combineLatest(voice.$handsFree, voice.$reconnecting, voice.$muted)
      .map(MicState.of)
      .removeDuplicates()
      .sink { [weak self] now in
        self?.mic = now
        self?.onMic?(now)
      }
    model.send = { [weak self] text, quote, said, id in self?.say(text, quote: quote, said: said, id: id) }
    model.rewind = { [weak self] again in self?.rewind(again) }
    model.unqueue = { [weak self] chat, id in self?.tell(.unqueue(chat: chat, mid: id)) }
    model.askStanding = { [weak self] ids in self?.ask(ids) }
    model.readSelection = { [weak self] in self?.readSelection() }
    model.sendClipboard = { [weak self] in self?.sendClipboard() }
    model.places = { [weak self] in self?.talkingTo.map { self?.readsPlaces($0) == true } ?? false }
    model.decide = { [weak self] id, approved, remember, code, keyed, from in
      self?.tell(.decide(approval: id, approved: approved, remember: remember, code: code, keyed: keyed, from: self?.model.places() == true ? from : nil))
    }
    model.list = { [weak self] in self?.tell(.list) }
    model.keepWords(in: .file())
    model.hears(by: voice)
    model.switchTo = { [weak self] id in
      if id != self?.model.conversation { self?.model.leaveForAnother() }
      self?.tell(.switchTo(conversation: id))
    }
    model.chooseModel = { [weak self] choice in self?.tell(.model(choice)) }
    model.setMode = { [weak self] mode in self?.tell(.mode(mode, for: self?.model.target)) }
    model.trust = { [weak self] in self?.tell(.trust(self?.model.target)) }
    model.askMentions = { [weak self] q in self?.tell(.mentions(q)) }
    model.close = { [weak self] in self?.close() }
    watchFront()
    front.note(NSWorkspace.shared.frontmostApplication)
  }

  var isOpen: Bool { window.isVisible }

  func toggle() {
    if isOpen { close() } else { open() }
  }

  /// The window put away: a session its chat holds goes on, so KOS can work the screen behind it. Hands-free goes
  /// on too: the menu bar says the microphone is open.
  private func close() {
    window.orderOut(nil)
  }

  /// `key` false brings it up without the keyboard: the owner is talking, and the app they are in keeps their keys.
  /// `ask`: the one they open it to answer.
  func open(key: Bool = true, to ask: String? = nil) {
    made = true
    // Opened by the owner while it stood aside, it is theirs again.
    _ = aside.take(.opened)
    noteFront()
    // One read for the opening: becoming key, this, and the box taking focus all ask, and only the first reads.
    openRead = true
    if key {
      window.present()
      model.summon(to: ask)
    } else {
      window.orderFrontRegardless()
    }
    readSelection()
    refresh(asking: true)
  }

  /// The lines or the pairings changed: the window follows the KOS it speaks of, and one that just came on is asked for the chat.
  func refresh(asking: Bool = false) {
    let now = target()
    let other = now?.id != talkingTo
    if other {
      model.reset()
      model.source = now?.id ?? ""
    }
    talkingTo = now?.id
    if other { scope() }
    model.paired = now != nil
    model.kosName = now?.name
    model.link = now?.link
    if let id = now?.id { model.face = faceOf(id) }
    let cameOn = model.online && (!wasOnline || other)
    if !model.online, voice.lostKOS() { model.error = VoiceCommand.offlineWords }
    wasOnline = model.online
    if cameOn, !model.toAsk.isEmpty {
      askingAfter?.invalidate()
      askingAfter = Timer.scheduledTimer(withTimeInterval: ChatModel.askAfter / .seconds(1), repeats: false) { [weak self] _ in
        MainActor.assumeIsolated {
          guard let self else { return }
          self.ask(self.model.toAsk)
        }
      }
    }
    if isOpen, model.online, asking || cameOn {
      tell(.open)
      // Where the chat lives is in the list: the empty chat goes by it.
      tell(.list)
      tell(.models)
      waitForShow()
    }
  }

  /// A KOS that is on and never shows the chat is one from before this window, or one still starting: said, rather than an empty window.
  private func waitForShow() {
    showing?.invalidate()
    showing = Timer.scheduledTimer(withTimeInterval: Self.showWithin, repeats: false) { [weak self] _ in
      MainActor.assumeIsolated {
        guard let self, self.model.online else { return }
        self.model.notShown(chats: self.talkingTo.map(self.shows) ?? false)
      }
    }
  }

  /// A chat call from a KOS. Only the one the window talks to is drawn; every one is answered.
  func handle(_ call: Call, _ method: ChatMethod, from origin: String) -> Data? {
    do {
      guard origin == talkingTo else {
        try ChatCalls.unshown(call, as: method)
        return try? Outbound.reply(id: call.id, result: EmptyResult())
      }
      switch try ChatCalls.draw(call, as: method, into: model) {
      case .shown:
        showing?.invalidate()
        showing = nil
        // Words the chat does not have yet are still KOS's to take: the wait on them goes on.
        if model.unsettled.isEmpty { heardBack() }
        scope()
      case .status:
        if model.waitOver { heardBack() }
      case .other:
        break
      }
      onDrawn?()
      return try? Outbound.reply(id: call.id, result: EmptyResult())
    } catch let error as DeviceError {
      return try? Outbound.reply(id: call.id, error: error)
    } catch {
      return try? Outbound.reply(id: call.id, error: DeviceError(.internal, error.localizedDescription))
    }
  }

  /// The session and the ask, as the window shows them: only when they are this chat's, on the KOS it talks to.
  private func scope() {
    let session = self.session.flatMap { isMine(origin: $0.origin, conversation: $0.conversation) ? $0 : nil }
    let asking = self.asking.flatMap { isMine(origin: $0.origin, conversation: $0.conversation) ? $0 : nil }
    model.session = session.map { $0.paused ? .paused : .working }
    model.consent = asking.map { ChatModel.Consent(task: $0.task, until: $0.until) }
  }

  // MARK: The owner

  /// When the owner last typed their own words to each KOS in this window: what lifts a Stop (DeviceCore, Stops).
  /// Typed only: words a microphone heard may be the room's, so spoken ones never count.
  private(set) var saidAt: [String: Date] = [:]

  /// `said` has no default: whoever sends says which it was, so words a microphone heard are never taken for typed.
  private func say(_ text: String, quote: ChatModel.Quote?, said: Said, id: String?) {
    if VoiceCommand.liftsStop(spoken: said.spoken, words: text), let kos = talkingTo { saidAt[kos] = Date() }
    // A picture from the clipboard goes ahead of the words, in parts, as a phone's files do.
    let files = clipboardPicture.map { [$0] } ?? []
    clipboardPicture = nil
    for file in files {
      for part in AttachmentPart.parts(id: file.id, name: Self.pictureName, mediaType: "image/png", bytes: file.png) { tell(.attach(part)) }
    }
    tell(.send(text: text, to: model.target, beside: beside(), quote: quote.map { Quote(text: $0.text, from: $0.from) }, files: files.map(\.id), said: said, mid: id))
    waitToBeTaken()
  }

  /// One of the owner's messages again: their own press, so it lifts a Stop as words they type do, unless they were heard.
  private func rewind(_ again: ChatRewind) {
    if VoiceCommand.liftsStop(spoken: again.said.spoken, words: again.text ?? ""), let kos = talkingTo { saidAt[kos] = Date() }
    tell(.rewind(again, beside: beside()))
    waitToBeTaken()
  }

  /// How messages stand is asked, and asked again until KOS says.
  private func ask(_ ids: [String]) {
    guard model.online, !ids.isEmpty else { return }
    tell(.standing(ids))
    waitToBeTaken()
  }

  private func waitToBeTaken() {
    // KOS says it has the words at once; nothing back in a while is a KOS that cannot talk here.
    taking?.invalidate()
    taking = Timer.scheduledTimer(withTimeInterval: Self.takeWithin, repeats: false) { [weak self] _ in
      MainActor.assumeIsolated {
        guard let self else { return }
        self.ask(self.model.giveBack())
      }
    }
  }

  // MARK: The owner's voice

  /// The key held to talk went down or came up. The window comes up to show what is heard, without the keyboard.
  func talk(down: Bool) {
    guard down else { return voice.release() }
    if !isOpen { open(key: false) }
    guard model.usable else { return }
    voice.hold()
  }

  /// The owner's own hand took the Mac while they spoke: the pause is theirs to hand back.
  func ownerTookOver() {
    hold.ownerTookOver()
  }

  /// What the owner said, once they finished: Stop, or their words to KOS, which a running turn takes at its next step.
  /// A session the owner's hand holds is handed back only by words their hand was behind (the button, the key),
  /// or when the pause is the voice's own: hands-free words go and are shown, and the session stays theirs.
  private func heard(_ words: String, duringSession: Bool, byHand: Bool) {
    switch VoiceCommand.take(words, going: going(), pausedHere: pausedHere(), connected: model.usable) {
    case .stop: stopSaid()
    case .refused(let why): keep(words, duringSession: duringSession, why: why, box: .unsent(duringSession: duringSession, byHand: byHand))
    case .send: model.sayHeard(words, duringSession: duringSession, byHand: byHand, ownPause: hold.holding)
    }
  }

  /// What the owner dictated on to the box: Stop said whole still stops, and anything else waits after their words, or
  /// goes with them when Send ended it, where words heard may go at all.
  private func joined(_ words: String, duringSession: Bool, thenSend: Bool) {
    switch VoiceCommand.take(words, going: going(), pausedHere: pausedHere() && !words.isEmpty, connected: model.usable) {
    case .stop: stopSaid()
    case .refused(let why):
      if words.isEmpty { model.error = why } else { keep(words, duringSession: duringSession, why: why, box: .append) }
    case .send:
      model.join(words, duringSession: duringSession)
      if thenSend { model.sendDraft() }
    }
  }

  /// Words the owner watched being heard that are not sent: never a silent discard. Why is said in the chat, and
  /// the words wait in the box, unsent, for them to send by hand (HeardBox).
  private func keep(_ words: String, duringSession: Bool, why: String, box: HeardBox, byMute: Bool = false) {
    let before = model.draft
    model.keep(words, duringSession: duringSession, box: box, why: why, byMute: byMute)
    Log.voice.notice("kept chars=\(words.count, privacy: .public) inBox=\(before != self.model.draft, privacy: .public)")
    // Said once, in the chat.
    voice.note = nil
  }

  /// The owner's own off (the panel's Stop listening), or their pause of KOS on this Mac: the microphone closes,
  /// hands-free with it.
  func stopListening(_ why: String) {
    voice.cancel(why)
  }

  /// Speaking pauses this chat's session as the owner's hand would; their words gone, the Mac is handed back.
  private func speaking(_ on: Bool) {
    if on {
      let working = session.map { isMine(origin: $0.origin, conversation: $0.conversation) && !$0.paused } ?? false
      if hold.began(working: working) { pause() }
    } else if hold.ended() {
      // Under the button their pointer is leaving it, as after Hand back; hands-free, no hand was anywhere.
      model.handBack(!voice.byHand)
    }
  }

  // MARK: The clipboard

  /// What the owner copied, read once because they asked, and sent as their message into the chat the window shows,
  /// where KOS scrubs it as any of their words: its text, else a picture. Nothing marked concealed, transient or
  /// auto-generated is read (docs/computer.md, The clipboard).
  func sendClipboard() {
    open()
    guard model.usable else {
      model.error = "KOS is not connected, so your clipboard was not sent."
      return
    }
    switch ClipboardRead.read(from: SystemClipboard(), limit: ClipboardResult.limit, pictures: true) {
    case .marked:
      model.error = "Your clipboard holds something marked private, such as a password manager's copy, so it was not sent."
    case .nothing:
      model.error = "Your clipboard has no text or picture to send."
    case .text(let text, let length):
      model.say(text, files: [], quoting: false)
      if length > text.count { model.hint = "Only the first \(text.count.formatted()) characters of your clipboard went." }
    case .picture(let png):
      clipboardPicture = (UUID().uuidString, png)
      model.say("", files: [Self.pictureName], quoting: false)
    }
  }

  /// The name a picture from the clipboard goes by.
  private static let pictureName = "Clipboard.png"

  // MARK: While KOS works this Mac

  /// A session's target, or none once it ends, and whether its turn needs the owner. Live, the window drops under
  /// what KOS works in and steps aside when it covers it; it comes back, without taking the front, when the owner is
  /// needed (clear of the target) or the session ends (where it stood).
  func keepClear(of target: CGRect?, needsOwner: Bool) {
    let was = workingIn
    workingIn = target
    guard made else { return }
    if let target {
      window.level = .normal
      if was == nil {
        before = window.frame
        // Words being typed in it stay where they are typed: the owner is in the window, not out of KOS's way.
        let typing = window.isKeyWindow && !model.draft.isEmpty
        move(aside.take(.live(open: isOpen, covers: ChatPlacement.covers(window.frame, target: target), typing: typing)))
      }
      if needsOwner { move(aside.take(.needsOwner)) }
    } else if was != nil {
      window.level = .floating
      move(aside.take(.ended))
    }
  }

  private func move(_ move: ChatAside.Move) {
    switch move {
    case .stay:
      return
    case .hide:
      window.orderOut(nil)
    case .show(let clear):
      if clear, let target = workingIn {
        stand(clearOf: target)
      } else if let before {
        window.setFrame(before, display: false)
      }
      // Up, never key: the app KOS works in, or the owner's, keeps the keyboard.
      window.orderFrontRegardless()
    case .restore:
      if let before { window.setFrame(before, display: false) }
    }
  }

  /// Beside what KOS works in on its screen, or on another screen when the whole of that one is shared.
  private func stand(clearOf target: CGRect) {
    let frame = window.frame
    let here = NSScreen.screens.first { $0.frame.intersects(target) } ?? window.screen ?? NSScreen.main
    if let here, let to = ChatPlacement.clear(of: target, window: frame, in: here.visibleFrame) {
      window.setFrameOrigin(to)
    } else if let other = NSScreen.screens.first(where: { !$0.frame.intersects(target) }) {
      window.setFrameOrigin(ChatPlacement.onAnother(other.visibleFrame, window: frame, from: here?.frame ?? target))
    }
  }

  /// While KOS's pointer acts, the window lets it through to the app under it.
  func letThrough(_ on: Bool) {
    guard made else { return }
    window.ignoresMouseEvents = on
  }

  /// Before KOS types, the box gives up the keyboard: the app the owner was in before the chat comes back to the
  /// front, so the keys land there. AppKit gives a window the keyboard only by activating another app, never by
  /// telling the window to resign it. Waits a moment for the switch; the caller still refuses if it did not happen.
  func yieldKeys() async {
    guard made, window.isKeyWindow, let app = front.last, !app.isTerminated else { return }
    NSApp.yieldActivation(to: app)
    app.activate()
    var waited = 0
    while window.isKeyWindow, waited < Self.yieldChecks {
      try? await Task.sleep(nanoseconds: 50_000_000)
      waited += 1
    }
  }

  /// How many times, 50 ms apart, the chat looks for the keyboard to have gone before KOS types.
  private static let yieldChecks = 10

  /// Whether a session or an ask, by the KOS and chat it is for, is this window's chat's.
  func isMine(origin: String, conversation: String?) -> Bool {
    origin == talkingTo && conversation != nil && conversation == model.conversation
  }

  /// KOS stops the chat's turn, ends its sessions here and withdraws any ask for one.
  func tellStop() {
    model.stopTold()
    tell(.stop(chat: model.conversation))
  }

  private func heardBack() {
    taking?.invalidate()
    taking = nil
  }

  private func tell(_ event: ChatEvent) {
    guard let id = talkingTo, let frame = try? event.frame() else { return }
    send?(id, frame)
  }

  // MARK: The app in front

  /// Where the owner was: the app in front of the window, one they hid, or none. KOS for Mac itself is never it.
  private func beside() -> Beside {
    guard let app = frontApp() else { return .none }
    if isHidden(app.bundleIdentifier) { return .hidden }
    return .app(name: app.localizedName ?? app.bundleIdentifier ?? "an app", bundle: app.bundleIdentifier, title: Self.windowTitle(of: app.processIdentifier))
  }

  private func frontApp() -> NSRunningApplication? {
    front.beside(front: NSWorkspace.shared.frontmostApplication)
  }

  /// The window says which app "this" is, and follows the owner as they move between apps.
  private func watchFront() {
    guard frontWatch == nil else { return }
    frontWatch = NSWorkspace.shared.notificationCenter.addObserver(
      forName: NSWorkspace.didActivateApplicationNotification, object: nil, queue: .main
    ) { [weak self] note in
      let app = note.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication
      MainActor.assumeIsolated {
        guard let self else { return }
        self.front.note(app)
        if self.made { self.noteFront() }
      }
    }
    quitWatch = NSWorkspace.shared.notificationCenter.addObserver(
      forName: NSWorkspace.didTerminateApplicationNotification, object: nil, queue: .main
    ) { [weak self] note in
      guard let pid = (note.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication)?.processIdentifier else { return }
      MainActor.assumeIsolated { self?.chromium.forget(pid) }
    }
  }

  private func noteFront() {
    front.note(NSWorkspace.shared.frontmostApplication)
    let app = frontApp()
    model.beside = app?.localizedName
    let hidden = app.map { isHidden($0.bundleIdentifier) } ?? false
    model.besideHidden = hidden
    // A hidden app's window title stays on the Mac and out of the window both.
    model.besideTitle = hidden ? nil : app.flatMap { Self.windowTitle(of: $0.processIdentifier) }
  }

  /// How long an app that was just asked for its Accessibility tree is given to build it.
  private static let treeWait: TimeInterval = 0.2
  private static let accessHint = "Allow Accessibility for KOS for Mac, in System Settings, Privacy & Security, to bring in what you select."

  /// What the owner selected in the app beside the window (SelectionReader), read on its own queue. Never from a
  /// password field or one KOS typed a secret into, nor from an app they hid from KOS. The opening reads; asked again after (the box focused), it
  /// reads only when the app or its focused element changed, and asked while a read is going, once more after it.
  private func readSelection() {
    guard !reading else {
      readAgain = true
      return
    }
    guard let app = frontApp() else { return model.selected(nil) }
    let target = SelectionApp(pid: app.processIdentifier, bundle: app.bundleIdentifier, chromiumBased: chromium.value(for: app.processIdentifier) { Self.chromiumBased(app) })
    let hidden = isHidden(app.bundleIdentifier)
    let onlyIfChanged = !openRead
    openRead = false
    reading = true
    let reader = selection
    let wait = Self.treeWait
    let typed = typedFields()
    selectionQueue.async { [weak self] in
      let read = reader.read(target, hidden: hidden, onlyIfChanged: onlyIfChanged, skipping: { typed.contains($0) }, secureInput: { Targets.passwordFieldHasFocus }) {
        Thread.sleep(forTimeInterval: wait)
      }
      DispatchQueue.main.async {
        MainActor.assumeIsolated { self?.read(read, from: app) }
      }
    }
  }

  /// KOS for Mac is quitting: a flag an app would not take back after a read is put back before it goes, and what is
  /// typed is kept.
  func quitting() {
    model.saveWords()
    let reader = selection
    selectionQueue.sync { reader.restore() }
  }

  /// A read came back: shown unless nothing changed, then made again if it was asked for meanwhile.
  private func read(_ read: SelectionRead?, from app: NSRunningApplication) {
    reading = false
    if let read { show(read, from: app) }
    if readAgain {
      readAgain = false
      readSelection()
    }
  }

  /// The frameworks an app built on Chromium carries: Electron's, or Chromium Embedded's.
  private static let chromiumFrameworks = ["Electron Framework.framework", "Chromium Embedded Framework.framework"]

  /// Whether the app is an Electron or Chromium Embedded one, by the framework in its bundle: two file checks.
  private static func chromiumBased(_ app: NSRunningApplication) -> Bool {
    guard let frameworks = app.bundleURL?.appendingPathComponent("Contents/Frameworks") else { return false }
    return chromiumFrameworks.contains { FileManager.default.fileExists(atPath: frameworks.appendingPathComponent($0).path) }
  }

  private func show(_ read: SelectionRead, from app: NSRunningApplication) {
    if read == .untrusted, !toldAccess {
      toldAccess = true
      model.hint = Self.accessHint
    } else if read != .untrusted {
      model.hint = nil
    }
    guard case .text(let text) = read else { return model.selected(nil) }
    let name = app.localizedName ?? app.bundleIdentifier ?? "an app"
    let from = Self.windowTitle(of: app.processIdentifier).map { "\(name): \($0)" } ?? name
    model.selected(.init(text: text, from: from))
  }

  /// The front window of an app, by its title, when macOS will say it.
  private static func windowTitle(of pid: pid_t) -> String? {
    let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] ?? []
    let front = list.first { ($0[kCGWindowOwnerPID as String] as? pid_t) == pid && ($0[kCGWindowLayer as String] as? Int) == 0 }
    let title = (front?[kCGWindowName as String] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines)
    return title?.isEmpty == false ? title : nil
  }
}
