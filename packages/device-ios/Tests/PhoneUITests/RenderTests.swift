import AppKit
import DeviceCore
import SwiftUI
import Testing
import WebKit

@testable import DeviceKit
@testable import PhoneCore
@testable import PhoneUI

/// Every screen, drawn on a Mac at iPhone sizes (iPhone 15 and 15 Pro Max), in both themes, inside a stand-in
/// of the phone's status bar and home indicator. With KOS_SNAPSHOT_DIR set each is written there as a PNG,
/// `name-390-dark.png` and so on, so the look can be seen without Xcode or a phone.
@MainActor
@Suite("Phone screens render", .serialized)
struct RenderTests {
  static let phones: [(name: String, size: CGSize)] = [("390", CGSize(width: 390, height: 844)), ("430", CGSize(width: 430, height: 932))]

  /// Draws the view in each phone and theme; the sizes it was drawn at.
  @discardableResult
  func render<V: View>(_ name: String, only: [String]? = nil, _ view: @escaping () -> V) throws -> Int {
    var drawn = 0
    for phone in Self.phones where only?.contains(phone.name) ?? true {
      for theme in ["dark", "light"] {
        try draw(name, phone: phone, theme: theme, view)
        drawn += 1
      }
    }
    return drawn
  }

  /// Draws the view once, in one phone and theme.
  func draw<V: View>(_ name: String, phone: (name: String, size: CGSize), theme: String, landscape: Bool = false, homeBar: Bool = true, settles: Bool = false, _ view: @escaping () -> V) throws {
    let host = NSHostingView(rootView: PhoneFrame(size: phone.size, landscape: landscape, homeBar: homeBar) { view() })
    host.frame = CGRect(origin: .zero, size: phone.size)
    let window = NSWindow(contentRect: host.frame, styleMask: .borderless, backing: .buffered, defer: false)
    window.appearance = NSAppearance(named: theme == "dark" ? .darkAqua : .aqua)
    window.contentView = host
    host.layoutSubtreeIfNeeded()
    // What stands by where the page's rows are drawn is placed once they are.
    if settles { RunLoop.main.run(until: Date().addingTimeInterval(0.05)) }
    if let dir = ProcessInfo.processInfo.environment["KOS_SNAPSHOT_DIR"] {
      let rep = try #require(host.bitmapImageRepForCachingDisplay(in: host.bounds))
      host.cacheDisplay(in: host.bounds, to: rep)
      let png = try #require(rep.representation(using: .png, properties: [:]))
      try png.write(to: URL(fileURLWithPath: dir).appendingPathComponent("\(name)-\(phone.name)-\(theme).png"))
    }
    #expect(host.fittingSize.width <= phone.size.width + 0.5, "\(name) is wider than the \(phone.name) phone")
  }

  // MARK: Fixtures

  func online(_ phone: Phone) {
    phone.chat.paired = true
    phone.chat.link = .connected
  }

  func conversation(_ phone: Phone) {
    online(phone)
    phone.chat.show(
      conversation: "phone:owner", title: "Saturday plans",
      lines: [
        .you("What's on this weekend?", files: []),
        .steps([.init(summary: "Read the calendar"), .init(summary: "Check the weather")]),
        .kos("Saturday is clear until **4 pm**, then dinner with Sam at Lucia's.\n\n- Sunny, 21° in the afternoon\n- The bike is booked for a service at 10\n\nWant me to move the service so you can ride?"),
        .you("Yes, push it to Sunday morning", files: []),
        .steps([.init(summary: "Open the bike shop's booking page"), .init(summary: "Choose Sunday 9:00"), .init(summary: "Confirm the booking", end: .failed)]),
        .kos("I couldn't confirm it: the shop's page asks for a card again. I left it at **Sunday 9:00**, ready for you to finish."),
      ])
  }

  private static let ask = AskCases.all[0].ask

  static func glance() -> Glance {
    let now = Date().timeIntervalSince1970 * 1000
    return Glance(
      halted: false, running: [.init(id: "c1", title: "Garden orchestrator"), .init(id: "c2", title: "Fix login")], waiting: 3,
      asks: [
        .init(
          chat: .init(id: "c3", title: "Inbox sweep"),
          approval: ChatApproval(id: "41", tool: "email.send", summary: "Email Sam: Saturday at 4 works", args: #"{"to":"sam@example.com"}"#, why: "Reply to Sam that Saturday at 4 works.", expiresAt: now + 4 * 60_000)),
        .init(
          chat: .init(id: "c1", title: "Garden orchestrator"),
          approval: ChatApproval(id: "42", tool: "shell.run", summary: "Run git push in garden", args: #"{"command":"git push"}"#, why: "Push the garden plan you approved this morning.", expiresAt: now + 22 * 60_000)),
      ],
      failing: [.init(label: "Nightly backup", streak: 3, error: "rsync: write failed: No space left on device", since: now - 2 * 86_400_000)],
      next: [.init(name: "kos.backup", at: now + 3 * 3_600_000), .init(name: "blob.scout", at: now + 26 * 3_600_000)])
  }

  // MARK: Screens

  @Test func pairing() throws {
    try render("pairing") { PairingScreen(flow: PairingFlow(pairer: NetworkPairer()), problem: nil) }
  }

  /// The tabs over a home bar, and on a phone with a home button, at the screen's very end.
  @Test func theTabs() throws {
    let phone = Phone.preview()
    conversation(phone)
    try render("tabs", only: ["390"]) { Tabbed(badges: [.inbox: 2]) { ChatScreen(phone: phone) } }
    for theme in ["dark", "light"] {
      try draw("tabs-home-button", phone: ("375", CGSize(width: 375, height: 667)), theme: theme, homeBar: false) { Tabbed(badges: [.inbox: 2]) { ChatScreen(phone: phone) } }
    }
  }

  @Test func pairingFilledWithAnError() async throws {
    let flow = PairingFlow(pairer: UnreachedPairer())
    flow.address = "192.168.1.20:4319"
    flow.code = "K7QX-M2PA"
    await flow.next()
    try render("pairing-error", only: ["390"]) { PairingScreen(flow: flow, problem: nil) }
  }

  @Test func pairingComparesTheWords() async throws {
    let flow = PairingFlow(pairer: StandInPairer())
    flow.address = "192.168.1.20:4319"
    flow.code = "K7QX-M2PA"
    await flow.next()
    try render("pairing-words") { PairingScreen(flow: flow, problem: nil) }
  }

  @Test func pairingFromALinkComparesTheWordsToo() async throws {
    let flow = PairingFlow(pairer: StandInPairer())
    await flow.open(URL(string: "kos-device://pair?url=https://192.168.1.20:4319&code=K7QX-M2PA&pin=5M0IYxHO9_X0el-UCBYbsqpoA5nBtVocc3d18qMjq2I")!)
    try render("pairing-link", only: ["390"]) { PairingScreen(flow: flow, problem: nil) }
  }

  @Test func aLinkWhilePairedAsksToReplace() async throws {
    let flow = PairingFlow(pairer: StandInPairer())
    flow.current = { "192.168.1.20:4319" }
    await flow.open(URL(string: "kos-device://pair?url=https://192.168.1.31:4319&code=K7QX-M2PA&pin=5M0IYxHO9_X0el-UCBYbsqpoA5nBtVocc3d18qMjq2I")!)
    try render("pairing-replace") { PairingScreen(flow: flow, problem: nil) }
  }

  @Test func emptyChat() throws {
    let phone = Phone.preview()
    online(phone)
    phone.chat.chats([.init(id: "phone:owner", title: "iPhone", updated: Date(), place: .kos)])
    phone.chat.show(conversation: "phone:owner", title: "iPhone", lines: [])
    try render("chat-empty") { Tabbed { ChatScreen(phone: phone) } }
    phone.chat.link = .offline("KOS is not answering.")
    try render("chat-empty-away", only: ["390"]) { Tabbed { ChatScreen(phone: phone) } }
  }

  @Test func aConversation() throws {
    let phone = Phone.preview()
    conversation(phone)
    phone.reader.on = true
    try render("chat") { Tabbed { ChatScreen(phone: phone) } }
  }

  /// The chat's mode over the box: Ask, Auto, Auto counting down while a turn runs, and the mode's sheet in each mode.
  @Test func theChatsMode() throws {
    let phone = Phone.preview()
    conversation(phone)
    let lines = phone.chat.lines
    try render("phone-ask", only: ["390"]) { Tabbed { ChatScreen(phone: phone) } }
    phone.chat.show(conversation: "phone:owner", title: "Saturday plans", lines: lines, mode: ChatMode(.auto))
    try render("phone-auto", only: ["390"]) { Tabbed { ChatScreen(phone: phone) } }
    phone.chat.show(conversation: "phone:owner", title: "Saturday plans", lines: lines, mode: ChatMode(.auto, until: .at(Date().addingTimeInterval(7 * 3600 + 40 * 60))))
    phone.chat.say("Book it for Sunday then")
    try render("phone-auto-timed-working", only: ["390"]) { Tabbed { ChatScreen(phone: phone) } }
    phone.chat.show(conversation: "phone:owner", title: "Saturday plans", lines: lines)
    try render("phone-menu-ask", only: ["390"]) { MenuSheet(chat: phone.chat) }
    phone.chat.show(conversation: "phone:owner", title: "Saturday plans", lines: lines, mode: ChatMode(.auto, until: .task, sessions: true))
    try render("phone-menu-auto", only: ["390"]) { MenuSheet(chat: phone.chat) }
  }

  /// The chat with when each line was said: the day over yesterday's and today's, the time after a pause; then every
  /// line's time, as a swipe to the left shows them.
  @Test func aConversationWithTimes() throws {
    let phone = Phone.preview()
    online(phone)
    let calendar = Calendar.autoupdatingCurrent
    let today = calendar.startOfDay(for: Date())
    let at = { (days: Int, hour: Int, minute: Int) in calendar.date(byAdding: DateComponents(day: days, hour: hour, minute: minute), to: today) }
    phone.chat.show(
      conversation: "phone:owner", title: "Saturday plans",
      lines: [
        .you("What's on this weekend?", files: []),
        .steps([.init(summary: "Read the calendar")]),
        .kos("Saturday is clear until **4 pm**, then dinner with Sam at Lucia's."),
        .you("Push the bike service to Sunday morning", files: []),
        .note("Approved #7 · browser.click ran"),
        .kos("Done: **Sunday 9:00**."),
        .you("Thanks", files: []),
        .kos("Any time."),
      ],
      times: [at(-1, 21, 10), nil, at(-1, 21, 11), at(0, 8, 2), at(0, 8, 3), at(0, 8, 4), at(0, 9, 30), at(0, 9, 30)])
    try render("chat-times") { Tabbed { ChatScreen(phone: phone) } }
    try render("chat-times-shown") { Tabbed { ChatScreen(phone: phone).environment(\.chatTimesShown, true) } }
  }

  @Test func aTurnStreamingWithStop() throws {
    let phone = Phone.preview()
    conversation(phone)
    phone.chat.say("And what about Sunday?")
    phone.chat.status(taken: true, story: nil, error: nil, said: "And what about Sunday?", conversation: "phone:owner")
    phone.chat.status(
      taken: false, story: .some("› Read the calendar\n› Check the weather\nSunday looks quieter: rain until noon, then"), error: nil,
      said: "And what about Sunday?", conversation: "phone:owner")
    try render("chat-working") { Tabbed { ChatScreen(phone: phone) } }
  }

  @Test func listening() async throws {
    let speech = RenderSpeech()
    let phone = Phone.preview(recognizer: speech)
    conversation(phone)
    phone.voice.press()
    for _ in 0..<20 { await Task.yield() }
    speech.heard?("Remind me to call the bike shop at nine", false)
    try render("chat-listening") { Tabbed { ChatScreen(phone: phone) } }
  }

  @Test func heardWordsInTheBox() throws {
    let phone = Phone.preview()
    conversation(phone)
    for (name, words) in [("one", "Forward the invoice"), ("lines", "Remind me to call the bike shop at nine and move the service to Sunday morning")] {
      phone.chat.sayHeard(words)
      phone.chat.giveBack()
      #expect(phone.chat.draftHeard)
      try render("chat-heard-draft-\(name)") { Tabbed { ChatScreen(phone: phone) } }
      phone.chat.draft = ""
    }
  }

  @Test func anAskWaiting() throws {
    let phone = Phone.preview()
    conversation(phone)
    phone.chat.ask(Self.ask)
    try render("chat-ask", only: ["390"]) { Tabbed { ChatScreen(phone: phone) } }
    try render("approval") {
      SheetOver(height: 0.62) { Tabbed { ChatScreen(phone: phone) } } sheet: { ApprovalSheet(chat: phone.chat) {} }
    }
  }

  /// A keyboard on the phone approves nothing by Return or Space on the card: only its button, pressed.
  @Test func aKeyOnTheAskSheetApprovesNothing() throws {
    var answers = 0
    let host = NSHostingView(rootView: AskBody(ask: Self.ask, more: 0) { _, _, _ in answers += 1 }.frame(width: 390, height: 600))
    let window = NSWindow(contentRect: CGRect(x: 0, y: 0, width: 390, height: 600), styleMask: .borderless, backing: .buffered, defer: false)
    window.isReleasedWhenClosed = false
    window.contentView = host
    host.layoutSubtreeIfNeeded()
    for (code, characters) in [(UInt16(36), "\r"), (UInt16(49), " ")] {
      let key = try #require(NSEvent.keyEvent(
        with: .keyDown, location: .zero, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: window.windowNumber, context: nil,
        characters: characters, charactersIgnoringModifiers: characters, isARepeat: false, keyCode: code))
      if !window.performKeyEquivalent(with: key) { window.sendEvent(key) }
      RunLoop.main.run(until: Date().addingTimeInterval(0.05))
    }
    #expect(answers == 0)
  }

  @Test func theAskCases() throws {
    let phone = Phone.preview()
    conversation(phone)
    for (name, ask) in AskCases.all {
      // As AskSheet stands it: what it holds, up to half the screen.
      let tall = NSHostingView(rootView: AskBody(ask: ask, more: 0) { _, _, _ in }.frame(width: 390).fixedSize(horizontal: false, vertical: true)).fittingSize.height
      try render("approval-\(name)", only: ["390"]) {
        SheetOver(height: tall < 422 ? nil : 0.5) { Tabbed { ChatScreen(phone: phone) } } sheet: { AskBody(ask: ask, more: 0) { _, _, _ in } }
      }
    }
    for (name, ask) in AskCases.all where name == "email" || name == "owner" {
      try render("approval-\(name)-details", only: ["390"]) {
        AskDetails(tool: ask.tool, args: ask.args, detail: ask.detail, open: true).padding(20).frame(maxHeight: .infinity, alignment: .top).background(Theme.panel)
      }
    }
  }

  /// The sheet stands as tall as the ask, however tall it is drawn, and at half the screen for a longer one.
  @Test func anAsksSheetFitsWhatItHolds() throws {
    let ask = { (name: String) in AskCases.all.first { $0.name == name }!.ask }
    let fit = { (name: String, height: CGFloat) -> CGFloat in
      var told: CGFloat = 0
      let host = NSHostingView(rootView: AskBody(ask: ask(name), more: 0) { _, _, _ in }.frame(width: 390, height: height).onPreferenceChange(FitHeight.self) { told = $0 })
      host.frame = CGRect(x: 0, y: 0, width: 390, height: height)
      host.layoutSubtreeIfNeeded()
      RunLoop.main.run(until: Date().addingTimeInterval(0.05))
      return told
    }
    let short = fit("weighed", 700)
    #expect(short > 200 && short < 422 && AskSheet.height(short, told: fit("weighed", 340)) == short)
    #expect([387, 386, 387, 400, 399, 0].reduce(into: [CGFloat(386)]) { $0.append(AskSheet.height($0.last!, told: $1)) } == [386, 386, 386, 386, 400, 400, 0])
    #expect(fit("blocks", 422) > 422)
    #expect(AskSheet.detents(fit: short, screen: 844) == [.height(short), .large])
    for fit: CGFloat in [0, 422, 900] { #expect(AskSheet.detents(fit: fit, screen: 844) == [.medium, .large]) }
  }

  /// One KOS sent the head of has no yes here, on its row or its card, whatever else was said of it.
  @Test func anInboxAskCutShortIsTheDashboards() throws {
    let row = #"{"id":32,"tool":"files.write","title":"Write file notes/a.md","requestedAt":1761800000000,"whole":["Write file notes/a.md"],"always":"Always allow","barred":null,"cut":true}"#
    let pending = try JSONDecoder().decode(Routes.Pending.self, from: Data(row.utf8))
    #expect(pending.rowYes().opens && pending.card().tooLong)
    #expect(!Routes.Pending(id: 33, tool: "files.rm", requestedAt: 1).card().tooLong)
  }

  /// An Inbox ask's card leads with what KOS says a yes must weigh, as the chat's does.
  @Test func anInboxAskKeepsItsLines() throws {
    let row = #"{"id":34,"tool":"shell.run","title":"Run: cp x/*.txt sub","requestedAt":1761800000000,"must":[{"id":"bar","role":"weigh","tone":"warn","text":"May write over files in “sub”."}]}"#
    let card = try JSONDecoder().decode(Routes.Pending.self, from: Data(row.utf8)).card()
    #expect(card.lines.map(\.text) == ["May write over files in “sub”."] && card.lines[0].leads)
  }

  /// An Inbox ask as `/api/approvals` sends it keeps the host's warning into the sheet that decides it.
  @Test func anInboxAskKeepsItsDetachedWarning() throws {
    let words = "The chat that asked has stopped; approving runs it now and the result goes to its chat."
    let row = #"{"id":31,"tool":"notify","title":"Message you","requestedAt":1761800000000,"detached":"\#(words)"}"#
    let pending = try JSONDecoder().decode(Routes.Pending.self, from: Data(row.utf8))
    #expect(pending.detached == words && pending.card().detached == words)
    try render("approval-inbox-detached", only: ["390"]) {
      SheetOver(height: 0.6) { Tabbed { ChatScreen(phone: Phone.preview()) } } sheet: {
        AskBody(ask: pending.card(), more: 0) { _, _, _ in }.frame(maxHeight: .infinity, alignment: .top)
      }
    }
  }

  @Test func theChats() throws {
    let phone = Phone.preview()
    conversation(phone)
    let now = Date()
    phone.chat.chats([
      .init(id: "phone:owner", title: "Saturday plans", updated: now.addingTimeInterval(-120), place: .kos),
      .init(id: "c2", title: "Groceries", updated: now.addingTimeInterval(-3 * 3600), place: .kos),
      .init(id: "c3", title: "Bed layout", updated: now.addingTimeInterval(-26 * 3600), place: .project("Garden")),
      .init(id: "c4", title: "Watering schedule", updated: now.addingTimeInterval(-50 * 3600), place: .project("Garden")),
      .init(id: "c5", title: "Scout", updated: now.addingTimeInterval(-4 * 86_400), place: .blob("scout")),
    ])
    try render("chats") {
      SheetOver(height: 0.7) { Tabbed { ChatScreen(phone: phone) } } sheet: { ChatPicker(chat: phone.chat, shelf: phone.artifacts) { _ in } read: { _ in } all: {} }
    }
    let none = Phone.preview()
    conversation(none)
    none.chat.chats([])
    try render("chats-none", only: ["390"]) {
      SheetOver(height: 0.4) { Tabbed { ChatScreen(phone: none) } } sheet: { ChatPicker(chat: none.chat, shelf: none.artifacts) { _ in } read: { _ in } all: {} }
    }
  }

  @Test func offline() throws {
    let phone = Phone.preview()
    conversation(phone)
    phone.chat.link = .offline("KOS is not answering.")
    try render("chat-offline", only: ["390"]) { Tabbed { ChatScreen(phone: phone) } }
  }

  @Test func largeText() throws {
    KOSType.scale = 1.35
    defer { KOSType.scale = nil }
    let phone = Phone.preview()
    conversation(phone)
    try render("chat-large-text", only: ["390"]) { Tabbed { ChatScreen(phone: phone) } }
    try render("approval-large-text", only: ["390"]) {
      SheetOver(height: 0.8) { Tabbed { ChatScreen(phone: phone) } } sheet: {
        ApprovalSheet(chat: {
          let chat = ChatModel()
          chat.ask(Self.ask)
          return chat
        }()) {}
      }
    }
  }
}

/// A microphone a render speaks into.
@MainActor
final class RenderSpeech: SpeechRecognizer {
  var heard: ((String, Bool) -> Void)?
  var level = 0.0
  private var later = 0.0
  /// Steady speech `loud` at its loudest, four and a half syllables a second, heard by the box's bars for as long as they
  /// take to know the speaker; later than any render draws them.
  func speak(_ loud: Double, to voice: VoiceModel) {
    later += 60
    let from = Date().timeIntervalSinceReferenceDate + later
    let sizes = [1, 0.55, 0.8, 0.35, 0.9, 0.6, 1, 0.45, 0.7]
    for i in 0..<80 {
      let at = Double(i) * VoiceBars.step * 4.5
      level = loud * sizes[Int(at) % sizes.count] * pow(sin(.pi * at.truncatingRemainder(dividingBy: 1)), 1.5)
      _ = voice.bars(at: from + Double(i) * VoiceBars.step)
    }
  }
  func requestAccess() async -> SpeechAccess { .allowed }
  func start(heard: @escaping (String, Bool) -> Void, failed: @escaping (String) -> Void) throws { self.heard = heard }
  func finish() {}
  func cancel() {}
}

/// A KOS that does not answer.
struct UnreachedPairer: Pairer {
  func probe(_ address: KOSAddress) async throws -> String { throw DeviceError.badRequest("Could not reach KOS at \(address.display): the request timed out.") }
  func pair(_ link: PairingLink, name: String, pin: String?) async throws -> Pairing { throw DeviceError.badRequest("not in a render") }
}

/// A KOS on the Wi-Fi whose certificate is the test one.
struct StandInPairer: Pairer {
  func probe(_ address: KOSAddress) async throws -> String { "5M0IYxHO9_X0el-UCBYbsqpoA5nBtVocc3d18qMjq2I" }
  func pair(_ link: PairingLink, name: String, pin: String?) async throws -> Pairing { throw DeviceError.badRequest("not in a render") }
}

/// The phone around a screen: the status bar over the top safe area, the home indicator in the bottom one.
struct PhoneFrame<Content: View>: View {
  let size: CGSize
  /// On its side: no status bar, the island's side kept clear, the home indicator lower, and iPhone's compact height.
  var landscape = false
  /// Not on a phone with a home button, which has no island either.
  var homeBar = true
  @ViewBuilder let content: () -> Content

  static var top: CGFloat { 59 }
  static var plainTop: CGFloat { 20 }
  static var bottom: CGFloat { 34 }
  static var side: CGFloat { 59 }
  static var low: CGFloat { 21 }

  var body: some View {
    content()
      .frame(maxWidth: .infinity, maxHeight: .infinity)
      .environment(\.verticalSizeClass, landscape ? .compact : .regular)
      .padding(.top, landscape ? 0 : homeBar ? Self.top : Self.plainTop)
      // The home bar's room as the system keeps it: a page that stands in it does so by the app's own rule.
      .safeAreaInset(edge: .bottom, spacing: 0) { Color.clear.frame(height: !homeBar ? 0 : landscape ? Self.low : Self.bottom) }
      .padding(.horizontal, landscape ? Self.side : 0)
      .overlay(alignment: .top) { if !landscape { StatusBar(island: homeBar).frame(height: homeBar ? Self.top : Self.plainTop) } }
      .overlay(alignment: .bottom) {
        if homeBar { Capsule().fill(Theme.text).frame(width: landscape ? 210 : 134, height: 5).padding(.bottom, 8) }
      }
      .frame(width: size.width, height: size.height)
      .background(Theme.bg)
      .foregroundStyle(Theme.text)
      .tint(Theme.accent)
      // As on the phone itself, though these are drawn on a Mac.
      .environment(\.kosLabelsGiveWay, true)
  }

  private struct StatusBar: View {
    let island: Bool

    var body: some View {
      ZStack {
        if island { Capsule().fill(.black).frame(width: 125, height: 37).offset(y: -1) }
        HStack {
          Text("9:41").font(.system(size: island ? 17 : 12, weight: .semibold)).frame(width: 100)
          Spacer()
          HStack(spacing: 6) {
            Image(systemName: "cellularbars")
            Image(systemName: "wifi")
            Image(systemName: "battery.100")
          }
          .font(.system(size: island ? 15 : 11, weight: .semibold))
          .frame(width: 100)
        }
        .padding(.horizontal, 12)
      }
      .padding(.top, island ? 6 : 0)
      .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
  }
}

/// A tab's page over the tab bar, as the app draws every page.
struct Tabbed<Content: View>: View {
  var tab: PhoneTab = .chat
  var badges: [PhoneTab: Int] = [:]
  @ViewBuilder let content: () -> Content

  var body: some View {
    OverTabs(bar: TabBar(selected: tab, badges: badges) { _ in }) { content() }
  }
}

/// A sheet as iOS presents one, drawn into the picture: the screen under it dimmed, the status bar's ground too,
/// the sheet up from the foot to `height` of the screen (or as tall as it is, with none), its top corners round
/// and its grabber showing.
struct SheetOver<Base: View, Sheet: View>: View {
  var height: CGFloat?
  @ViewBuilder let base: () -> Base
  @ViewBuilder let sheet: () -> Sheet

  var body: some View {
    GeometryReader { box in
      ZStack(alignment: .bottom) {
        base().overlay(Color.black.opacity(0.4).padding(.top, -PhoneFrame<Base>.top))
        // The home indicator is the sheet's safe area, as on a phone: a scroll view scrolled to its end clears it.
        sheet()
          .safeAreaInset(edge: .bottom, spacing: 0) { Color.clear.frame(height: PhoneFrame<Base>.bottom) }
          .frame(maxWidth: .infinity)
          .fixedSize(horizontal: false, vertical: height == nil)
          .frame(height: height.map { box.size.height * $0 + PhoneFrame<Base>.bottom }, alignment: .top)
          .background(Theme.panel)
          .clipShape(UnevenRoundedRectangle(topLeadingRadius: 38, topTrailingRadius: 38, style: .continuous))
          .overlay(alignment: .top) { Capsule().fill(Theme.lineStrong).frame(width: 36, height: 5).padding(.top, 6) }
          .offset(y: PhoneFrame<Base>.bottom)
      }
    }
  }
}
