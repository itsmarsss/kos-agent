import AppKit
import DeviceCore
@testable import DeviceKit
import SwiftUI
import Testing

@testable import DeviceUI

/// Every window state lays out at a sane size, drawn offscreen as the app would.
///
/// Each is drawn in both themes. With KOS_SNAPSHOT_DIR set, each is also
/// written there as a PNG, `name-dark.png` and `name-light.png`, so a change
/// to the look can be seen without pairing a Mac or asking for a session.
@MainActor
@Suite("Windows render")
struct RenderTests {
  /// `height`: drawn in a window that tall, as the home window is drawn at its one height. `stays`: open for the 0.4 s
  /// of its passes, so what it does late is run here too.
  @discardableResult
  func render<V: View>(_ name: String, _ view: V, height: CGFloat? = nil, width: CGFloat = 460, settle: Bool = false, stays: Bool = false) throws -> CGSize {
    var sizes: [CGSize] = []
    for (theme, appearance) in [("dark", NSAppearance.Name.darkAqua), ("light", .aqua)] {
      let host = NSHostingView(rootView: view)
      let size = height.map { CGSize(width: width, height: $0) } ?? host.fittingSize
      host.frame = CGRect(origin: .zero, size: size)
      let window = NSWindow(contentRect: host.frame, styleMask: .borderless, backing: .buffered, defer: false)
      window.appearance = NSAppearance(named: appearance)
      window.contentView = host
      host.layoutSubtreeIfNeeded()
      let pictures = ProcessInfo.processInfo.environment["KOS_SNAPSHOT_DIR"]
      // A menu goes to its choice, and says where the rest is, a pass or two after it opens; the keys come to the box
      // no sooner. A picture waits between the passes too, for what fades in: the size is measured already.
      let pause = stays || pictures != nil ? 0.05 : 0
      if settle {
        for _ in 0..<8 {
          RunLoop.main.run(until: Date().addingTimeInterval(pause))
          host.layoutSubtreeIfNeeded()
        }
      }
      if let dir = pictures {
        let rep = try #require(host.bitmapImageRepForCachingDisplay(in: host.bounds))
        host.cacheDisplay(in: host.bounds, to: rep)
        let png = try #require(rep.representation(using: .png, properties: [:]))
        try png.write(to: URL(fileURLWithPath: dir).appendingPathComponent("\(name)-\(theme).png"))
      }
      sizes.append(size)
    }
    // A theme is colours only: the same window, the same size.
    #expect(sizes.first == sizes.last, "\(name) changed size with the theme")
    return sizes[0]
  }

  /// Every change at once: a picture of the box is not of the way there.
  private func still<V: View>(_ view: V) -> some View { view.transaction { $0.disablesAnimations = true } }

  private func kos(
    _ id: String = "d1", host: String = "127.0.0.1:4417", link: LinkState = .connected, askFirst: Bool = true
  ) -> KOSEntry {
    KOSEntry(id: id, host: host, dashboard: URL(string: "http://\(host)"), deviceName: "Studio MacBook", link: link, askFirst: askFirst)
  }

  private func home(_ configure: (HomeModel) -> Void) -> HomeModel {
    let model = HomeModel()
    model.hidden = [
      AppEntry(id: "com.1password.1password", name: "1Password", icon: nil),
      AppEntry(id: "com.bitwarden.desktop", name: "Bitwarden", icon: nil, installed: false),
      AppEntry(id: "com.dashlane.Dashlane", name: "Dashlane", icon: nil, installed: false),
      AppEntry(id: "com.apple.keychainaccess", name: "Keychain Access", icon: nil),
    ]
    configure(model)
    return model
  }

  @Test func homeWhenNotPaired() throws {
    let model = home {
      $0.address = "http://127.0.0.1:4417"
      $0.code = "RFMA-DGDT"
      $0.name = "Studio MacBook"
      $0.note = "Check this is your KOS, then press Pair."
      $0.devicesPage = URL(string: "http://127.0.0.1:4417/#/settings/devices")
    }
    let size = try render("home-unpaired", HomeView(model: model), height: HomeView.height)
    #expect(size == CGSize(width: 460, height: HomeView.height))
  }

  /// KOS as the owner set it there (shape "mochi", a violet, eyes with a glint), drawn as it sent it.
  @Test func homeInTheFaceItsKOSSent() throws {
    let model = home {
      $0.kos = [kos()]
      $0.screenGranted = true
      $0.inputGranted = true
      $0.face = FaceLook(
        fill: 0x8B5CF6, ink: 0x1A1429, eyes: .sparkle, gait: 1,
        shape: FaceLook.Shape(aspect: 1.0360, squat: 0.1200, spread: 0.9768, lobes: [FaceLook.Lobe(k: 2, amp: 0.0206, phase: 1.4140), FaceLook.Lobe(k: 3, amp: 0.0180, phase: 1.8343), FaceLook.Lobe(k: 4, amp: 0.0084, phase: 0.9776)]))
    }
    let size = try render("home-faced", HomeView(model: model), height: HomeView.height)
    #expect(size == CGSize(width: 460, height: HomeView.height))
  }

  /// KOS's word that an update waits on the owner's signing key, the command to set it up, and one under way.
  @Test func homeWithAnUpdateNotice() throws {
    let build = Build(id: "0123456789ab", commit: String(repeating: "b", count: 40))
    let signing = home {
      $0.kos = [kos()]
      $0.screenGranted = true
      $0.inputGranted = true
      $0.update = UpdateNotice(state: .behind, build: build, reason: .signing, command: "cd ~/Documents/kos-agent/packages/device-macos && scripts/signing.sh setup")
    }
    #expect(try render("home-update-signing", HomeView(model: signing), height: HomeView.height) == CGSize(width: 460, height: HomeView.height))
    let failed = home {
      $0.kos = [kos()]
      $0.screenGranted = true
      $0.inputGranted = true
      $0.update = UpdateNotice(state: .behind, build: build, reason: .failed, detail: "the signing key is locked, and macOS asks for its PIN only in your own Terminal", command: "cd ~/Documents/kos-agent/packages/device-macos && scripts/bundle.sh --install")
      $0.commandCopied = true
    }
    #expect(try render("home-update-failed", HomeView(model: failed), height: HomeView.height) == CGSize(width: 460, height: HomeView.height))
    let updating = home {
      $0.kos = [kos()]
      $0.screenGranted = true
      $0.inputGranted = true
      $0.update = UpdateNotice(state: .updating, build: build)
    }
    #expect(try render("home-update-updating", HomeView(model: updating), height: HomeView.height) == CGSize(width: 460, height: HomeView.height))
  }

  /// The chat window, mid-conversation: the owner's words, KOS's markdown, a turn's steps folded, and an approval waiting.
  @Test func chatWindow() throws {
    let model = ChatModel()
    model.paired = true
    model.link = .connected
    model.beside = "Keynote"
    model.besideTitle = "Q3 review.key"
    model.models(.init(current: "gpt-5.5", choices: ["gpt-5.5", "gpt-5.4-mini"]))
    model.show(
      conversation: "mac:owner", title: "Q3 deck review",
      lines: [
        .you("What slides in this deck still need numbers?", files: []),
        .steps([.init(summary: "Use Studio MacBook: Keynote"), .init(summary: "Look at the screen")]),
        .kos("Three slides are missing figures:\n\n1. **Revenue** (slide 4): the Q3 total\n2. **Churn** (slide 7)\n   - monthly, not quarterly\n3. **Hiring** (slide 9)\n\n| Slide | Missing |\n| --- | --- |\n| 4 | Q3 revenue |\n| 7 | Churn rate |\n\nWant me to fill them from `finance.xlsx`?"),
        .you("Yes, use the September sheet", files: []),
      ])
    model.ask(.init(id: "7", tool: "computer.act", args: "{\"actions\":[{\"type\":\"click\",\"x\":412,\"y\":220}]}", why: "Type the Q3 revenue into slide 4.", always: "Always in Keynote"))
    let size = try render("chat-window", ChatView(model: model), height: ChatView.size.height, width: ChatView.size.width)
    #expect(size.height == ChatView.size.height)
  }

  @Test func theAskCards() throws {
    for (name, ask) in AskCases.all {
      let card = AskCard(ask: ask) { _, _, _, _, _ in }.padding(12).frame(width: ChatView.size.width).background(Theme.bg)
      let size = try render("ask-\(name)", card, width: ChatView.size.width)
      #expect(size.width <= ChatView.size.width + 0.5)
    }
    // A card wider than the window's: the remembered yes, Deny and Approve on one row, Approve rightmost.
    for (name, ask) in AskCases.all where name == "browser" || name == "owner" {
      let card = AskCard(ask: ask) { _, _, _, _, _ in }.padding(12).frame(width: 640).background(Theme.bg)
      _ = try render("ask-\(name)-wide", card, width: 640)
    }
    // Details unfolded: why it asks, fields by name, a list numbered, a long string cut, in a box that scrolls.
    for (name, ask) in AskCases.all where name == "browser" || name == "email" || name == "owner" {
      // At a set height: its scroll's height comes a pass after the first, too late for a fitted size.
      let details = AskDetails(tool: ask.tool, args: ask.args, detail: ask.detail, open: true).padding(12)
        .frame(width: ChatView.size.width, height: 400, alignment: .top).background(Theme.panel)
      _ = try render("ask-\(name)-details", details, height: 400, width: ChatView.size.width)
    }
  }

  /// The chat with when each line was said: an old line with none, the day over yesterday's and today's, the time after a
  /// pause; then every line's own time shown, as hovering one shows it.
  @Test func chatWindowWithTimes() throws {
    let model = ChatModel()
    model.paired = true
    model.link = .connected
    model.models(.init(current: "gpt-5.5", choices: ["gpt-5.5"]))
    let calendar = Calendar.autoupdatingCurrent
    let today = calendar.startOfDay(for: Date())
    let at = { (days: Int, hour: Int, minute: Int) in calendar.date(byAdding: DateComponents(day: days, hour: hour, minute: minute), to: today) }
    model.show(
      conversation: "mac:owner", title: "Backups",
      lines: [
        .you("Where did the old backups go?", files: []),
        .kos("Into the Archive folder."),
        .you("Is tonight's backup done?", files: []),
        .kos("Not yet, it is at 80%."),
        .you("Tell me when it finishes", files: []),
        .steps([.init(summary: "Check the backup")]),
        .kos("It finished at 00:03. Everything is in the Backups folder."),
        .note("Approved #7 · files.move ran"),
        .you("Thanks, move last week's into Archive too", files: []),
        .kos("Moved."),
      ],
      times: [nil, nil, at(-1, 23, 50), at(-1, 23, 52), at(0, 0, 4), nil, at(0, 0, 5), at(0, 0, 6), at(0, 9, 40), at(0, 9, 41)])
    try render("chat-window-times", ChatView(model: model), height: ChatView.size.height, width: ChatView.size.width)
    try render("chat-window-times-shown", ChatView(model: model).environment(\.chatTimesShown, true), height: ChatView.size.height, width: ChatView.size.width)
  }

  /// A picture of a screen, as a step would have taken: a window over a desktop, in one colour each.
  private func screenshot(_ hue: CGFloat) throws -> String {
    let w = 1232, h = 800
    let context = try #require(CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue))
    context.setFillColor(NSColor(hue: hue, saturation: 0.35, brightness: 0.55, alpha: 1).cgColor)
    context.fill(CGRect(x: 0, y: 0, width: w, height: h))
    context.setFillColor(NSColor(white: 0.96, alpha: 1).cgColor)
    context.fill(CGRect(x: 160, y: 120, width: 900, height: 560))
    context.setFillColor(NSColor(hue: hue, saturation: 0.7, brightness: 0.8, alpha: 1).cgColor)
    context.fill(CGRect(x: 200, y: 560, width: 360, height: 60))
    let rep = NSBitmapImageRep(cgImage: try #require(context.makeImage()))
    return try #require(rep.representation(using: .jpeg, properties: [.compressionFactor: 0.8])).base64EncodedString()
  }

  /// A turn on the go in the chat: an earlier turn's steps with what they saw, then this one's steps live, its
  /// pictures under them, and the foot thinking after a finished step.
  @Test func chatWindowMidTurnWithPictures() async throws {
    let model = ChatModel()
    model.paired = true
    model.link = .connected
    model.beside = "Safari"
    model.besideTitle = "Quizzes · Course"
    model.models(.init(current: "", choices: ["", "large", "small"], labels: ["": "Default: Large model", "large": "Large", "small": "Small"]))
    let shots = [1: try screenshot(0.6), 2: try screenshot(0.08), 3: try screenshot(0.33), 4: try screenshot(0.75)]
    model.show(
      conversation: "mac:owner", title: "Quiz form",
      lines: [
        .you("Open the quizzes page", files: []),
        .steps([.init(summary: "Open Safari", frame: 1)]),
        .kos("It is open on the Quizzes tab."),
        .you("Now fill in the engagement form", files: []),
      ],
      pictures: [1: shots[1]!])
    model.status(taken: true, story: nil, error: nil, said: "Now fill in the engagement form", conversation: "mac:owner")
    model.session = .working
    model.status(taken: false, story: .some("› Open the engagement form (done)\n› Type the student number (done)"), error: nil, said: "Now fill in the engagement form", conversation: "mac:owner")
    for id in [2, 3, 4] { model.frame(id, image: shots[id]!, said: "Now fill in the engagement form", conversation: "mac:owner") }
    // Decoded before the picture is drawn, as the window would have them by the time they show.
    for (id, data) in model.pictures { _ = await Thumbnails.shared.image(.init(id: id), from: data) }
    #expect(model.foot == "Thinking")
    let size = try render("chat-window-mid-turn", ChatView(model: model), height: ChatView.size.height, width: ChatView.size.width)
    #expect(size.height == ChatView.size.height)
  }

  /// A time KOS wrote, as its words on the dashboard's grey chip.
  @Test func chatMarkdownWithATime() throws {
    let due = Int(Date().timeIntervalSince1970) + 13 * 86_400
    let view = ChatMarkdown("The deadline is <t:\(due):R>, so there is still time.").foregroundStyle(Theme.text).padding(16).background(Theme.bg)
    let size = try render("chat-time", view.frame(width: 420))
    #expect(size.height > 0)
  }

  /// Before a word: what to ask, under the app card; and a turn that has taken no step yet, then one at a step, while a session runs.
  @Test func chatWindowEmptyThinkingAndAtAStep() throws {
    let model = ChatModel()
    model.paired = true
    model.link = .connected
    model.beside = "Keynote"
    model.besideTitle = "Q3 review.key"
    model.models(.init(current: "", choices: ["", "large", "small"], labels: ["": "Default: Large model", "large": "Large", "small": "Small"]))
    model.show(conversation: nil, title: "Mac", lines: [])
    _ = try render("chat-window-empty", ChatView(model: model), height: ChatView.size.height, width: ChatView.size.width)
    model.link = .offline("KOS is not answering.")
    _ = try render("chat-window-empty-away", ChatView(model: model), height: ChatView.size.height, width: ChatView.size.width)
    model.link = .connected
    _ = try render("chat-window-empty-wide", ChatView(model: model), height: 480, width: 720)
    model.say("Tidy the title slide")
    _ = try render("chat-window-thinking", ChatView(model: model), height: ChatView.size.height, width: ChatView.size.width)
    model.session = .working
    model.status(taken: false, story: .some("› Use Studio MacBook: Keynote\n› Look at the screen\nThe title runs over two lines."), error: nil)
    _ = try render("chat-window-step", ChatView(model: model), height: ChatView.size.height, width: ChatView.size.width)
    // Words after the steps, the turn still going: the foot under them still says it works.
    #expect(model.foot == "Working")
    let size = try render("chat-window-words-then-working", ChatView(model: model), height: ChatView.size.height, width: ChatView.size.width)
    #expect(size.height == ChatView.size.height)
  }

  /// The empty chat: a press of a thing to ask sends it and the chat is no longer empty; out of KOS's reach, nothing to
  /// ask, and why is said once, in the header.
  @Test func theEmptyChatAsks() async throws {
    let model = ChatModel()
    var sent: [String] = []
    var quoted = false
    model.send = { text, quote, _, _ in
      sent.append(text)
      quoted = quote != nil
    }
    model.selected(.init(text: "Q3 revenue", from: "Keynote"))
    model.paired = true
    model.link = .connected
    let drawn = Drawn(ChatView(model: model), size: ChatView.size)
    let first = ChatEmpty.Asks.mac[0]
    // Not known to be empty before KOS has shown it.
    #expect(drawn.element(first) == nil)
    model.show(conversation: nil, title: "Mac", lines: [])
    try await Task.sleep(for: .milliseconds(500))
    let frames = ChatEmpty.Asks.mac.compactMap { drawn.element($0)?.frame }
    #expect(frames.count == ChatEmpty.Asks.mac.count)
    // A thumb's press each, none over another, in the middle of the window.
    #expect(frames.allSatisfy { $0.height >= ChatEmpty.Look.Ask.tap - 0.5 && abs($0.midX - ChatView.size.width / 2) < 1 })
    #expect(zip(frames, frames.dropFirst()).allSatisfy { $0.maxY <= $1.minY + 0.5 })
    let content = try #require(drawn.window.contentView)
    let scroll = try #require(OverlayScrollTests.scrollView(in: content))
    let page = try #require(scroll.documentView)
    #expect(page.frame.height <= scroll.contentView.bounds.height + 0.5)
    model.link = .offline("KOS is not answering.")
    try await Task.sleep(for: .milliseconds(500))
    #expect(drawn.element(first) == nil && drawn.element("Not connected") == nil)
    #expect(Set(drawn.elements.filter { $0.words.contains(ChatHead.Words.away) }.map { "\($0.frame)" }).count == 1)
    model.link = .connected
    model.pausedHere = true
    try await Task.sleep(for: .milliseconds(500))
    #expect(drawn.element(first) == nil)
    model.pausedHere = false
    try await Task.sleep(for: .milliseconds(500))
    let ask = try #require(drawn.element(first))
    #expect(ask.press())
    // Alone: the selection waits for the owner's own words.
    #expect(sent == [first] && !quoted && model.quote != nil && !model.blank)
    try await Task.sleep(for: .milliseconds(500))
    #expect(drawn.element(ChatEmpty.Asks.mac[1]) == nil)
  }

  /// Not paired, the one thing to do is there, and gone once it is done.
  @Test func anUnpairedChatOffersToPair() async throws {
    let model = ChatModel()
    var pressed = 0
    model.pair = { pressed += 1 }
    let drawn = Drawn(ChatView(model: model), size: ChatView.size)
    let pair = try #require(drawn.element("Pair"))
    #expect(pair.press() && pressed == 1)
    model.paired = true
    model.link = .offline("KOS is not answering.")
    try await Task.sleep(for: .milliseconds(500))
    #expect(drawn.element("Pair") == nil)
  }

  /// A turn going: Stop in the box; asking on the screen; the owner holding the Mac; then a selection on its way, with a menu open.
  @Test func chatWindowStopAskPausedAndSelection() throws {
    let model = ChatModel()
    model.paired = true
    model.link = .connected
    model.beside = "Notes"
    model.besideTitle = "Draft"
    model.show(conversation: "mac:owner", title: "Tidy notes", lines: [.you("Fix the typos in this note", files: [])])
    model.status(taken: false, story: .some("› Use Studio MacBook: Notes"), error: nil, said: "Fix the typos in this note", conversation: "mac:owner")
    _ = try render("chat-composer-stop", ChatView(model: model), height: ChatView.size.height, width: ChatView.size.width)
    model.consent = .init(task: "Fix the typos in the Draft note", until: Date().addingTimeInterval(52))
    _ = try render("chat-consent", ChatView(model: model), height: ChatView.size.height, width: ChatView.size.width)
    model.consent = nil
    model.session = .paused
    _ = try render("chat-paused", ChatView(model: model), height: ChatView.size.height, width: ChatView.size.width)
    model.session = nil
    model.status(taken: false, story: .some(nil), error: nil, said: "Fix the typos in this note", conversation: "mac:owner")
    model.ask(.init(id: "3", tool: "computer.act", mechanics: "Type “the cat”", expires: Date().addingTimeInterval(95)))
    model.selected(.init(text: "teh cat sat on teh mat", from: "Notes: Draft"))
    model.draft = "/s"
    _ = try render("chat-selection", ChatView(model: model), height: ChatView.size.height, width: ChatView.size.width)
    // A long selection, cut to two lines; and one sent, above the owner's words.
    model.draft = ""
    model.settled("3")
    let long = "Workers may see and work. Each runs in its own container with the tools its tier allows, and the owner approves anything that reaches outside it, from a purchase to a message sent in their name."
    model.selected(.init(text: long, from: "Safari: KOS design notes"))
    model.show(conversation: "mac:owner", title: "Tidy notes", lines: [.you("What does this mean for the jail?", files: [], quote: .init(text: long, from: "Safari: KOS design notes")), .kos("Each worker is boxed in by its tier.")])
    let size = try render("chat-selection-long", ChatView(model: model), height: ChatView.size.height, width: ChatView.size.width)
    #expect(size.height == ChatView.size.height)
  }

  /// The chat's mode under the box: Ask, Auto, Auto counting down while a turn runs, and its menu open in each mode.
  @Test func chatWindowModes() throws {
    let model = ChatModel()
    model.paired = true
    model.link = .connected
    model.beside = "Safari"
    model.models(.init(current: "gpt-5.5", choices: ["gpt-5.5", "gpt-5.4-mini"]))
    let lines: [ChatModel.Line] = [.you("Book the cheapest flight to Lisbon on Friday", files: []), .kos("On it. I'll compare the three airlines and hold the cheapest seat.")]
    model.show(conversation: "mac:owner", title: "Lisbon trip", lines: lines)
    _ = try render("mac-ask", ChatView(model: model), height: ChatView.size.height, width: ChatView.size.width)
    model.show(conversation: "mac:owner", title: "Lisbon trip", lines: lines, mode: ChatMode(.auto))
    _ = try render("mac-auto", ChatView(model: model), height: ChatView.size.height, width: ChatView.size.width)
    model.show(conversation: "mac:owner", title: "Lisbon trip", lines: lines, mode: ChatMode(.auto, until: .at(Date().addingTimeInterval(7 * 3600 + 40 * 60))))
    model.status(taken: false, story: .some("› Open the airline's page"), error: nil, said: "Book the cheapest flight to Lisbon on Friday", conversation: "mac:owner")
    _ = try render("mac-auto-timed-working", ChatView(model: model), height: ChatView.size.height, width: ChatView.size.width)
    model.show(conversation: "mac:owner", title: "Lisbon trip", lines: lines)
    _ = try render("mac-menu-ask", ChatView(model: model, opened: .menu), height: ChatView.size.height, width: ChatView.size.width)
    model.show(conversation: "mac:owner", title: "Lisbon trip", lines: lines, mode: ChatMode(.auto, until: .task, sessions: true))
    let size = try render("mac-menu-auto", ChatView(model: model, opened: .menu), height: ChatView.size.height, width: ChatView.size.width)
    #expect(size.height == ChatView.size.height)
  }

  /// Paired with nothing, and paired with a KOS that never answers this window.
  @Test func chatWindowUnpairedAndSilent() throws {
    let model = ChatModel()
    model.beside = "Keynote"
    model.pair = {}
    _ = try render("chat-window-unpaired", ChatView(model: model), height: ChatView.size.height, width: ChatView.size.width)
    model.paired = true
    model.link = .connected
    model.silent = true
    let size = try render("chat-window-silent", ChatView(model: model), height: ChatView.size.height, width: ChatView.size.width)
    #expect(size.height == ChatView.size.height)
  }

  /// Without Accessibility, the line over the box that says why nothing selected comes in; gone with the next words.
  @Test func chatWindowWithTheAccessibilityHint() throws {
    let model = ChatModel()
    model.paired = true
    model.link = .connected
    model.beside = "Safari"
    model.show(conversation: nil, title: "Mac", lines: [])
    model.hint = "Allow Accessibility for KOS for Mac, in System Settings, Privacy & Security, to bring in what you select."
    let size = try render("chat-access-hint", ChatView(model: model), height: ChatView.size.height, width: ChatView.size.width)
    #expect(size.height == ChatView.size.height)
    model.say("hello")
    #expect(model.hint == nil)
  }

  /// Heard words back in the box: the wave at the end of their first line says so.
  @Test func chatWindowWithHeardWords() throws {
    let model = ChatModel()
    model.paired = true
    model.link = .connected
    model.models(.init(current: "gpt-5.5", choices: ["gpt-5.5", "gpt-5.4-mini"]))
    model.show(conversation: "mac:owner", title: "Q3 review", lines: [.you("Tidy the title slide", files: []), .kos("Done: the title is centred.")])
    let words = "Make the chart on slide three a bar chart, then match its colours to the title slide's"
    model.sayHeard(words)
    model.giveBack()
    #expect(model.draftHeard)
    let voice = VoiceModel(recognizer: RenderSpeech())
    _ = try render("chat-voice-heard", ChatView(model: model, voice: voice), height: ChatView.size.height, width: ChatView.size.width)
  }

  /// The models to pick from: few, and more than the window has room for at the top, in the middle and at the end.
  @Test func modelMenu() throws {
    let few = ["Opus 5.5", "Opus 5", "Sonnet 5", "Haiku 5"]
    let many = few + (1...20).map { "provider/some-model-\($0)-with-a-long-name" }
    for (name, choices, down) in [("short", few, 0), ("long-top", many, 0), ("long-middle", many, 0.5), ("long-end", many, 1)] as [(String, [String], CGFloat)] {
      for (theme, appearance) in [("dark", NSAppearance.Name.darkAqua), ("light", .aqua)] {
        let model = ChatModel()
        model.paired = true
        model.link = .connected
        model.models(.init(current: choices[1], choices: choices))
        model.show(conversation: "mac:owner", title: "Q3 review", lines: [.you("Tidy the title slide", files: []), .kos("Done: the title is centred.")])
        let drawn = Drawn(ChatView(model: model, voice: VoiceModel(recognizer: RenderSpeech()), opened: .menu), size: ChatView.size)
        drawn.window.appearance = NSAppearance(named: appearance)
        func settle() {
          for _ in 0..<8 {
            RunLoop.main.run(until: Date().addingTimeInterval(0.05))
            drawn.window.contentView?.layoutSubtreeIfNeeded()
          }
        }
        settle()
        let scrolls = drawn.views(NSScrollView.self).filter { ($0.documentView?.frame.height ?? 0) > ChatView.size.height }
        #expect(scrolls.isEmpty == (name == "short"))
        if down > 0, let scroll = scrolls.first, let page = scroll.documentView {
          scroll.contentView.scroll(to: CGPoint(x: 0, y: (down * (page.frame.height - scroll.contentView.bounds.height)).rounded()))
          scroll.reflectScrolledClipView(scroll.contentView)
          settle()
        }
        try drawn.save("model-menu-\(name)-\(theme)")
      }
    }
  }

  /// The box as it is worked: idle, a turn going with nothing to send and with words, words heard, muted, and its menus
  /// open, at the window's own size, its narrowest and its shortest.
  @Test func chatWindowComposer() async throws {
    let labels = ["": "Default: Opus 5.5 with 1M context", "opus": "Opus 5.5 with 1M context", "sonnet": "Sonnet 5", "haiku": "Haiku 5", "opus-plan": "Opus 5.5, planning"]
    let long = (1...24).map { "provider-model-\($0)" }
    func chat(_ mode: ChatMode = .ask) -> ChatModel {
      let model = ChatModel()
      model.paired = true
      model.link = .connected
      model.kosChoices = [.init(id: "a", name: "Home"), .init(id: "b", name: "Studio")]
      model.kosName = "Home"
      model.models(.init(current: "", choices: ["", "opus", "sonnet", "haiku", "opus-plan"], labels: labels))
      model.show(conversation: "mac:owner", title: "Q3 review", lines: [.you("Tidy the title slide", files: []), .kos("Done: the title is centred.")], mode: mode)
      return model
    }
    func work(_ model: ChatModel) {
      model.say("Restyle the chart")
      model.status(taken: false, story: .some("› Use Studio MacBook: Keynote"), error: nil, said: "Restyle the chart", conversation: "mac:owner")
    }
    let timed = ChatMode(.auto, until: .at(Date().addingTimeInterval(7 * 3600 + 40 * 60)))
    for (at, size) in [("", ChatView.size), ("-narrow", ChatView.smallest)] {
      for (name, mode) in [("ask", ChatMode.ask), ("auto", timed)] {
        func draw(_ state: String, _ model: ChatModel, _ voice: VoiceModel? = nil, opened: ChatView.Opened? = nil) throws {
          // Every state in Ask at the window's own size and in Auto at its narrowest; else the row at its fullest.
          guard (name == "ask") == at.isEmpty || ["idle", "working-words", "everything"].contains(state) else { return }
          let voice = voice ?? VoiceModel(recognizer: RenderSpeech())
          #expect(try render("box-\(state)-\(name)\(at)", ChatView(model: model, voice: voice, opened: opened), height: size.height, width: size.width, settle: opened != nil) == size)
        }
        let model = chat(mode)
        try draw("idle", model)
        try draw("menu", model, opened: .menu)
        try draw("plus-menu", model, opened: .plus)
        try draw("kos-menu", model, opened: .kos)
        model.models(.init(current: long[20], choices: long))
        try draw("menu-long", model, opened: .menu)
        // A draft that fills the box, with Auto starting sessions too: what the menus must show goes over it.
        let full = chat(mode.mode == .auto ? mode.starting(sessions: true) : mode)
        full.models(.init(current: long[20], choices: long))
        full.draft = (1...14).map { "Line \($0) of what to do" }.joined(separator: "\n")
        try draw("full-menu", full, opened: .menu)
        let working = chat(mode)
        work(working)
        try draw("working", working)
        working.draft = "And match the legend"
        try draw("working-words", working)
        let heard = chat(mode)
        heard.sayHeard("Make the chart on slide three a bar chart")
        heard.giveBack()
        try draw("heard", heard)
        work(heard)
        let voice = VoiceModel(recognizer: RenderSpeech(), sleep: { _ in try? await Task.sleep(nanoseconds: 3_600_000_000_000) })
        voice.startHandsFree()
        try await until { voice.waitingOpen && voice.listening }
        try draw("everything", heard, voice)
        voice.mute()
        try draw("muted", heard, voice)
      }
    }
  }

  /// The box is as tall as the web's, and has its ring with the keys (packages/shared/fixtures/composer.json, look).
  @Test func theBoxIsDrawnToTheSharedSizes() async throws {
    struct Shared: Decodable {
      struct Look: Decodable {
        struct Desk: Decodable { let height: CGFloat }
        struct Focus: Decodable { let ring: CGFloat, share: Double }
        let desk: Desk, focus: Focus
      }
      let look: Look
    }
    let table = URL(fileURLWithPath: #filePath).deletingLastPathComponent().appendingPathComponent("../../../shared/fixtures/composer.json").standardized
    let look = try JSONDecoder().decode(Shared.self, from: Data(contentsOf: table)).look
    #expect(ChatView.glow == look.focus.ring && ChatView.glowShare == look.focus.share)

    let chat = ChatModel()
    chat.paired = true
    chat.link = .connected
    chat.show(conversation: "mac:owner", title: "Tidy", lines: [.kos("Done.")])
    let host = NSHostingView(rootView: still(ChatView(model: chat, voice: VoiceModel(recognizer: RenderSpeech()))))
    host.frame = CGRect(origin: .zero, size: ChatView.size)
    let window = NSWindow(contentRect: host.frame, styleMask: .borderless, backing: .buffered, defer: false)
    window.appearance = NSAppearance(named: .darkAqua)
    window.contentView = host
    let rep = try #require(host.bitmapImageRepForCachingDisplay(in: host.bounds))
    // Down the middle, clear of the row's controls: the border is the only accent there, once the box has the keys.
    // By turns, as every other test's window is at the same main actor, and one of them can take the keys: they are
    // put in the field again on each try.
    var edges: [Int] = []
    for turn in 0..<100 where edges.isEmpty {
      if turn > 0 {
        window.makeFirstResponder(nil)
        window.makeFirstResponder(Drawn(window).fields.first { $0.isEditable })
        try await Task.sleep(for: .milliseconds(20))
      }
      RunLoop.main.run(until: Date().addingTimeInterval(0.4))
      host.layoutSubtreeIfNeeded()
      host.cacheDisplay(in: host.bounds, to: rep)
      edges = (0..<rep.pixelsHigh).filter { y in
        guard let at = rep.colorAt(x: rep.pixelsWide / 2, y: y)?.usingColorSpace(.sRGB) else { return false }
        return at.blueComponent > 0.8 && at.redComponent < 0.7
      }
    }
    try #require(!edges.isEmpty, "no ring: the keys are with \(Drawn(window).keysWith)")
    let first = try #require(edges.first), last = try #require(edges.last)
    #expect(CGFloat(last - first + 1) * host.bounds.height / CGFloat(rep.pixelsHigh) == look.desk.height)
  }

  /// The box in every state of the shared table's that a chat can be in, by the approved picture's rows, at the
  /// narrowest, the default and a wide window.
  @Test func theBoxInEveryState() async throws {
    for (at, size) in [("320", ChatView.smallest), ("380", CGSize(width: 380, height: 380)), ("wide", CGSize(width: 640, height: 380))] {
      for (name, set, opened) in BoxCases.all {
        // Each from now: one time on every picture, however long the others took.
        let (chat, voice) = try await BoxCases.chat(set, auto: ChatMode(.auto, until: .at(Date().addingTimeInterval(7 * 3600 + 40 * 60))))
        let view = still(ChatView(model: chat, voice: voice, opened: opened))
        #expect(try render("one-\(name)-\(at)", view, height: size.height, width: size.width, settle: true, stays: name == "09-menu" && at == "380") == size)
      }
    }
  }

  /// The microphone in the box: idle; listening, what is heard where what is typed stands; hands-free on while KOS
  /// works; and refused, with the way to allow it.
  @Test func chatWindowVoice() async throws {
    let model = ChatModel()
    model.paired = true
    model.link = .connected
    model.beside = "Keynote"
    model.besideTitle = "Q3 review.key"
    model.models(.init(current: "gpt-5.5", choices: ["gpt-5.5", "gpt-5.4-mini"]))
    model.show(conversation: "mac:owner", title: "Q3 review", lines: [.you("Tidy the title slide", files: []), .kos("Done: the title is centred.")])
    let speech = RenderSpeech()
    // No pause ever runs out here: a render takes as long as it takes, and nothing is sent or given up meanwhile.
    let voice = VoiceModel(recognizer: speech, sleep: { _ in try? await Task.sleep(nanoseconds: 3_600_000_000_000) })
    func draw(_ name: String) throws -> CGSize {
      try render(name, ChatView(model: model, voice: voice), height: ChatView.size.height, width: ChatView.size.width)
    }
    _ = try draw("chat-voice-idle")
    voice.press()
    try await until { voice.state == .listening }
    _ = try draw("chat-voice-listening-empty")
    for (name, loud) in [("soft", 0.015), ("normal", 0.05), ("loud", 0.2)] {
      speech.speak(loud, to: voice)
      // The Mac it is drawn on may have Reduce Motion on, as GitHub's do.
      let view = ChatView(model: model, voice: voice).environment(\._accessibilityReduceMotion, false)
      _ = try render("chat-voice-\(name)", view, height: ChatView.size.height, width: ChatView.size.width)
    }
    speech.heard?("Now make the chart on slide three", false)
    _ = try draw("chat-voice-listening")
    // Hands-free, mid-turn: Stop stays where it is, and what is heard will steer the turn.
    voice.startHandsFree()
    let lines: [ChatModel.Line] = [.you("Tidy the title slide", files: []), .kos("Done: the title is centred."), .you("Restyle the chart", files: [])]
    model.show(conversation: "mac:owner", title: "Q3 review", lines: lines)
    model.status(taken: false, story: .some("› Use Studio MacBook: Keynote"), error: nil, said: "Restyle the chart", conversation: "mac:owner")
    #expect(model.busy)
    _ = try draw("chat-voice-hands-free-working")
    // KOS working this Mac for the chat: what is heard steers it, shown as it is heard like any words.
    var sent: [Bool] = []
    voice.send = { _, duringSession, _ in sent.append(duringSession) }
    model.session = .working
    voice.setSession(true)
    #expect(!voice.stopOnly)
    _ = try draw("chat-voice-session-steering")
    voice.finish()
    speech.heard?("Now make the chart on slide three", true)
    #expect(sent == [true])
    try await until { voice.state == .listening }
    // Where the owner chose Stop alone, the box says so; anything else heard is not sent, and the chat says why
    // with the words in the box, as KOS for Mac keeps them.
    voice.onlyStopInSession = true
    #expect(voice.stopOnly)
    _ = try draw("chat-voice-stop-only")
    voice.dropped = { unsent in
      model.keep(unsent.words, duringSession: unsent.duringSession, box: unsent.box, why: VoiceWords.desk.reason(unsent.why))
      voice.note = nil
    }
    voice.finish()
    speech.heard?("Forward the invoices to everyone", true)
    try await until { voice.state == .listening }
    #expect(sent == [true] && model.draft == "Forward the invoices to everyone")
    #expect(model.draftHeard)
    _ = try draw("chat-voice-not-sent")
    model.draft = ""
    model.error = nil
    model.session = nil
    // The session over, hands-free is on still, the box the owner's to type in while it waits for a word.
    voice.setSession(false)
    voice.onlyStopInSession = false
    try await until { voice.handsFree && voice.waitingOpen }
    _ = try draw("chat-voice-hands-free-waiting")
    // Muted, the box says so and is still the owner's to type in; the microphone is struck through.
    voice.mute()
    _ = try draw("chat-voice-muted")
    voice.cancel()
    model.show(conversation: "mac:owner", title: "Q3 review", lines: lines + [.kos("The chart matches the deck now.")])
    #expect(!model.busy)
    speech.access = .denied
    voice.press()
    try await until { voice.denied }
    _ = try draw("chat-voice-denied")
  }

  /// Paired, connected and granted, nothing open: the state the Chrome popup is compared with.
  @Test func homeWhenConnected() throws {
    let model = home {
      $0.kos = [kos(host: "127.0.0.1:4317")]
      $0.screenGranted = true
      $0.inputGranted = true
    }
    _ = try render("home-connected", HomeView(model: model), height: HomeView.height)
    #expect(model.headKOS?.host == "127.0.0.1:4317")
  }

  /// The head's pill and host are one KOS's: the connected one, though another is listed first.
  @Test func headSpeaksOfOneKOS() throws {
    let model = home {
      $0.kos = [kos(host: "kos.work.ts.net", link: .offline("KOS is not answering.")), kos("d2", host: "127.0.0.1:4317")]
      $0.screenGranted = true
      $0.inputGranted = true
    }
    #expect(model.headKOS?.id == "d2")
    #expect(model.headKOS?.link == .connected)
    model.kos = [kos(host: "kos.work.ts.net", link: .offline("KOS is not answering.")), kos("d2", host: "127.0.0.1:4317", link: .disconnected)]
    #expect(model.headKOS?.id == "d1")
    _ = try render("home-head-first", HomeView(model: model), height: HomeView.height)
  }

  @Test func homeWhenConnectedAndInUse() throws {
    let model = home {
      $0.kos = [kos()]
      $0.screenGranted = true
      $0.inputGranted = true
      $0.session = SessionSummary(
        task: "Export the deck from Keynote as a PDF", requester: "Design", chat: URL(string: "http://127.0.0.1:4417/#/chats/c1"),
        until: Date().addingTimeInterval(900), paused: false)
    }
    _ = try render("home-in-use", HomeView(model: model), height: HomeView.height)
  }

  @Test func homeWhenOfflineAndMissingAGrant() throws {
    let model = home {
      $0.kos = [kos(host: "kos.example.ts.net", link: .offline("KOS is not answering."), askFirst: false)]
      $0.inputGranted = true
      $0.asked = [.screen]
    }
    _ = try render("home-offline", HomeView(model: model), height: HomeView.height)
  }

  /// KOS is served elsewhere now: the address is named, with the one thing that mends it, and the form that opens.
  @Test func homeWhenKOSIsNotThere() throws {
    let model = home {
      $0.kos = [kos(host: "kos.example.ts.net", link: .notThere)]
      $0.screenGranted = true
      $0.inputGranted = true
    }
    _ = try render("home-not-there", HomeView(model: model), height: HomeView.height)
    _ = try render("home-not-there-moving", HomeView(model: model, open: ["d1": .address]), height: HomeView.height)
    _ = try render(
      "change-address-refused",
      ChangeAddress("https://kos.example.ts.net:4317", refused: "kos.example.ts.net:4317 is not the KOS you paired with.", cancel: {}) { _ in nil }.padding(16).background(Theme.panel), width: 392)
  }

  /// The card's menu, its two questions and the form that pairs it again.
  @Test func theCardsMenuAndQuestions() throws {
    let model = home {
      $0.kos = [kos(host: "kos.example.ts.net"), kos("d2", host: "kos-work.example.ts.net", askFirst: false)]
      $0.screenGranted = true
      $0.inputGranted = true
    }
    _ = try render("card-menu", HomeView(model: model, menu: "d1"), height: HomeView.height, settle: true)
    _ = try render("card-stop-asking", HomeView(model: model, open: ["d1": .stopAsking]), height: HomeView.height)
    _ = try render("card-unpair", HomeView(model: model, open: ["d1": .unpair]), height: HomeView.height)
    _ = try render("card-unpair-moving", HomeView(model: model, open: ["d1": CardOpen(form: .address, question: .unpair)]), height: HomeView.height)
    model.kos = [kos(host: "kos.example.ts.net", link: .removed)]
    model.pairAgain(model.kos[0])
    _ = try render("card-pair-again", HomeView(model: model), height: HomeView.height)
  }

  /// Every line that is down, one under another.
  @Test func everyReason() throws {
    let links: [LinkState] = [.connecting, .offline("Down."), .notThere, .untrusted, .addressRefused, .removed, .replaced, .outdated, .disconnected]
    let model = home {
      $0.kos = links.enumerated().map { kos("d\($0)", host: "kos.example.ts.net", link: $1) }
      $0.screenGranted = true
      $0.inputGranted = true
    }
    _ = try render("card-reasons", HomeView(model: model), height: 1560)
  }

  @Test func pausedOnThisMac() throws {
    let model = home {
      $0.kos = [kos(host: "kos.example.ts.net")]
      $0.screenGranted = true
      $0.inputGranted = true
      $0.pausedHere = true
    }
    _ = try render("home-paused-here", HomeView(model: model), height: HomeView.height)
  }

  /// KOS says it has no such Mac: the card stays, with Pair again.
  @Test func homeWhenKOSRemovedThisMac() throws {
    let model = home {
      $0.kos = [kos(host: "kos.example.ts.net", link: .removed)]
      $0.screenGranted = true
      $0.inputGranted = true
    }
    _ = try render("home-removed", HomeView(model: model), height: HomeView.height)
  }

  @Test func homeWithThePermissionsDrawerOpen() throws {
    let model = home {
      $0.kos = [kos(host: "127.0.0.1:4317")]
      $0.screenGranted = true
      $0.inputGranted = true
    }
    _ = try render("home-drawer", HomeView(model: model, permissionsOpen: true), height: HomeView.height)
  }

  @Test func settingsPage() throws {
    let model = home {
      $0.kos = [kos()]
      $0.page = .settings
      $0.longestMinutes = 120
      $0.openAtLogin = .needsApproval
      $0.theme = .light
      $0.talkKey = .init(combo: TalkKey.standard, held: true)
      $0.chatKey = .init(combo: OwnKeys.chat, held: true)
      $0.grants = ["Numbers", "Preview"].map { GrantEntry(kos: "d1", kosName: nil, target: .app(bundle: $0, team: nil), name: $0, icon: nil) }
    }
    _ = try render("settings", HomeView(model: model), height: HomeView.height)
    _ = try render("settings-full", HomeView(model: model), height: 1560)
    model.openAtLogin = .on
    model.talkKey = .init(combo: TalkKey.standard, held: false)
    _ = try render("settings-stop-key", HomeView(model: model, stopKeys: true), height: 1560, settle: true)
  }

  @Test func consentWithALengthOfTheOwnersOwn() throws {
    let model = ConsentModel(task: "Tidy the desktop into folders", requester: "Home", offered: [5, 15, 30, 60, 120], longest: 240, timeout: 60)
    model.custom = true
    model.minutes = 45
    _ = try render("consent-custom", ConsentView(model: model))
  }

  @Test func consentNamesTheKOSWhenThereAreSeveral() throws {
    let model = ConsentModel(task: "File the receipts from Downloads", requester: "Expenses", kos: "kos.work.ts.net", offered: [5, 15], timeout: 60)
    _ = try render("consent-kos", ConsentView(model: model))
    #expect(model.kos == "kos.work.ts.net")
  }

  @Test func consentWithAWindowPicker() throws {
    let model = ConsentModel(task: "Export the cover frame", requester: "Design", offered: [5, 15], longest: 60, timeout: 60)
    model.targets = [
      TargetChoice(id: TargetChoice.screen, title: "Entire screen", app: nil, icon: nil),
      TargetChoice(id: "11", title: "Cover", app: "Figma", icon: nil),
      TargetChoice(id: "12", title: "Inbox", app: "Mail", icon: nil),
    ]
    model.target = "11"
    model.suggested = "Figma"
    let size = try render("consent-picker", ConsentView(model: model))
    #expect(size.width == 420)
  }

  @Test func disconnectedByTheOwner() throws {
    let model = home {
      $0.kos = [kos(host: "127.0.0.1:4317", link: .disconnected)]
      $0.screenGranted = true
      $0.inputGranted = true
    }
    _ = try render("home-disconnected", HomeView(model: model), height: HomeView.height)
  }

  @Test func pairedWithTwoKOSOneInASession() throws {
    let model = home {
      $0.kos = [kos(host: "127.0.0.1:4317"), kos("d2", host: "kos.work.ts.net", askFirst: false)]
      $0.screenGranted = true
      $0.inputGranted = true
      $0.session = SessionSummary(
        task: "File the receipts from Downloads", requester: "Expenses", kos: "kos.work.ts.net", until: Date().addingTimeInterval(1200),
        paused: false)
    }
    _ = try render("home-two-kos", HomeView(model: model), height: HomeView.height)
    // One open, the other a line, and the hidden apps open: all of it, as it scrolls.
    _ = try render("home-two-kos-open", HomeView(model: model, open: ["d2": .unpair], hiddenOpen: true), height: 1100)
  }

  @Test func addingAnotherKOS() throws {
    let model = home {
      $0.kos = [kos(host: "127.0.0.1:4317")]
      $0.addKOS()
      $0.address = "https://kos.work.ts.net"
      $0.screenGranted = true
      $0.inputGranted = true
    }
    _ = try render("home-adding", HomeView(model: model), height: HomeView.height)
  }

  @Test func theKeychainRefusedThePairings() throws {
    let model = home {
      $0.keychainProblem = "The Keychain would not give KOS for Mac its pairings (User interaction is not allowed.)."
      $0.screenGranted = true
      $0.inputGranted = true
    }
    _ = try render("home-keychain", HomeView(model: model), height: HomeView.height)
  }

  @Test func appPicker() throws {
    let apps = [
      AppEntry(id: "com.apple.Safari", name: "Safari", icon: nil, running: true),
      AppEntry(id: "com.apple.mail", name: "Mail", icon: nil, running: true),
      AppEntry(id: "com.apple.Notes", name: "Notes", icon: nil),
      AppEntry(id: "com.figma.Desktop", name: "Figma", icon: nil),
    ]
    let size = try render("picker", AppPicker(apps: apps) { _ in })
    #expect(size.width == 290)
  }

  /// Where the bar's window goes: as wide as it wants, never wider than the screen's free part, centred in it.
  @Test func theBarFitsWhatItSaysWithinTheScreen() {
    // A notched MacBook: the free part starts under the menu bar, and the Dock is at the left.
    let visible = CGRect(x: 80, y: 0, width: 1432, height: 944)
    let top = SessionBar.frame(ideal: CGSize(width: 700.4, height: 76), visible: visible, bottom: false)
    #expect(top == CGRect(x: 446, y: 868, width: 701, height: 76))
    #expect(SessionBar.frame(ideal: CGSize(width: 701, height: 76), visible: visible, bottom: true).minY == 0)
    // Wanting more than there is, it takes all there is and no more: the words give way inside it.
    let tight = SessionBar.frame(ideal: CGSize(width: 2000, height: 76), visible: visible, bottom: false)
    #expect(tight.minX == visible.minX && tight.width == visible.width)
  }

  /// Stop is the button a hand goes to in a hurry: whatever the bar comes to say, it is where it was. The bar is
  /// centred as it appears and fitted at its leading end from then on, so its trailing edge, and Stop in it, stay.
  @Test func stopStaysWhereItIsAsWhatTheBarSaysChanges() throws {
    let visible = CGRect(x: 0, y: 0, width: 1000, height: 600)
    let model = SessionBarModel(task: "Look", until: Date().addingTimeInterval(12 * 60))
    let says: [(SessionBarModel) -> Void] = [
      { _ in },
      { $0.step = "Open Chrome (open Google Chrome)" },
      { $0.step = "Click" },
      { $0.step = "Find the quarterly report in the shared drive and export every page"; $0.mic = .live },
      { $0.paused = true },
    ]
    var frames: [CGRect] = []
    var trailing: CGFloat?
    for (index, say) in says.enumerated() {
      say(model)
      let ideal = NSHostingView(rootView: SessionBar(model: model)).fittingSize
      let frame = SessionBar.frame(ideal: ideal, visible: visible, bottom: false, trailing: trailing)
      trailing = trailing ?? frame.maxX
      frames.append(frame)
      // Each as it sits on a screen this wide, for the eye: Stop in one column down the page.
      let strip = SessionBar(model: model).frame(width: frame.width).padding(.leading, frame.minX).frame(width: visible.width, alignment: .leading)
      _ = try render("bar-steady-\(index)", strip, height: ideal.height, width: visible.width)
    }
    #expect(frames[0].midX == visible.midX)
    #expect(Set(frames.map(\.maxX)).count == 1)
    #expect(Set(frames.map(\.width)).count >= 4)
    // A screen with no room on that side: the bar stays whole on it, and only then does its end move.
    let narrow = SessionBar.frame(ideal: CGSize(width: 640, height: 76), visible: CGRect(x: 0, y: 0, width: 700, height: 600), bottom: false, trailing: 500)
    #expect(narrow.minX == 0 && narrow.width == 640)
    let past = SessionBar.frame(ideal: CGSize(width: 300, height: 76), visible: CGRect(x: 0, y: 0, width: 700, height: 600), bottom: true, trailing: 900)
    #expect(past.maxX == 700)
  }

  /// Every state at a narrow width, a middling one and its own: one line high, and no wider than it was given, so
  /// nothing of it (the face at one end, Stop at the other) is ever cut off. The words give way; the buttons never.
  @Test func theBarNeverClips() throws {
    let long = "Open Chrome (open Google Chrome), then find the quarterly report in the shared drive and export every page of it"
    let states: [(String, (SessionBarModel) -> Void)] = [
      ("working", { _ in }),
      ("paused", { $0.paused = true }),
      ("waiting", { $0.waiting = true }),
      ("listening", { $0.mic = .live }),
      ("reconnecting", { $0.mic = .reconnecting }),
      ("muted", { $0.mic = .muted }),
      ("paused-listening", { $0.paused = true; $0.mic = .live; $0.step = "Open Chrome (open Google Chrome)" }),
      ("long", { $0.task = long; $0.paused = true; $0.mic = .muted }),
    ]
    let height = SessionBar.height + 28
    var widths: [CGFloat] = []
    for (name, set) in states {
      let model = SessionBarModel(task: "Export the deck from Keynote as a PDF", until: Date().addingTimeInterval(12 * 60))
      set(model)
      let bar = NSHostingController(rootView: SessionBar(model: model))
      let own = try render("bar-\(name)", SessionBar(model: model))
      #expect(own.height == height, "\(name) wraps at its own width")
      widths.append(own.width)
      for width in [CGFloat(440), 560] {
        let fitted = bar.sizeThatFits(in: CGSize(width: width, height: 400))
        #expect(fitted.width <= width, "\(name) wants \(fitted.width) of \(width)")
        #expect(fitted.height == height, "\(name) wraps at \(width)")
        _ = try render("bar-\(name)-\(Int(width))", SessionBar(model: model), height: height, width: min(width, own.width))
      }
    }
    // The microphone has its place whether it is open or not, and the middle button is as wide either way: the bar
    // is one width working, listening, reconnecting and muted, and no state's words push it past what a small screen has.
    #expect(widths[0] == widths[3] && widths[3] == widths[4] && widths[4] == widths[5])
    #expect(widths.allSatisfy { $0 <= 760 })
  }

  /// The bar's window is fitted again whenever what the bar says changes (HUDPanel): a bar already on screen says
  /// how wide it now wants to be once the change has been taken in, the same as one drawn afresh in that state.
  @Test func aBarOnScreenSaysItsNewWidthWhenWhatItSaysChanges() async throws {
    let model = SessionBarModel(task: "Look", until: Date().addingTimeInterval(12 * 60))
    let host = NSHostingView(rootView: SessionBar(model: model))
    let began = host.fittingSize
    host.frame = CGRect(origin: .zero, size: began)
    let window = NSWindow(contentRect: host.frame, styleMask: .borderless, backing: .buffered, defer: false)
    window.contentView = host
    host.layoutSubtreeIfNeeded()
    var fitted: [CGSize] = []
    let watch = model.objectWillChange.receive(on: DispatchQueue.main).sink { fitted.append(host.fittingSize) }
    defer { watch.cancel() }
    model.paused = true
    model.step = "Open Chrome (open Google Chrome)"
    try await until { fitted.count == 2 }
    let afresh = NSHostingView(rootView: SessionBar(model: model)).fittingSize
    // To the point: the window is a whole number of them wide (SessionBar.frame).
    #expect(fitted.last.map { $0.width.rounded(.up) } == afresh.width.rounded(.up))
    #expect(afresh.width > began.width + 100)
  }

  /// The mute button by itself, each state it is drawn in, at one size.
  @Test func micButton() throws {
    let states: [MicState] = [.live, .reconnecting, .muted]
    #expect(Set(states.map(\.symbol)).count == states.count)
    for state in states { #expect(NSImage(systemSymbolName: state.symbol, accessibilityDescription: nil) != nil, "\(state)") }
    #expect(MicButton(mic: .live, key: "⌃⌥⌘M") {}.help == "Mute ⌃⌥⌘M" && MicButton(mic: .muted) {}.help == "Unmute")
    let row = HStack(spacing: 12) { ForEach(states, id: \.self) { MicButton(mic: $0) {} } }.padding(12).background(Theme.panel)
    #expect(try render("mic-button", row) == CGSize(width: 126, height: 50))
  }

  /// The menu bar's panel with the microphone on and muted.
  @Test func statusPanelMicrophone() throws {
    for (name, mic) in [("live", MicState.live), ("muted", .muted)] {
      var state = StatusPanelState()
      state.kos = [StatusLine(id: "1", host: "home.local", words: "Connected as Studio MacBook", tone: .ok)]
      state.sessionLive = true
      state.mic = mic
      state.muteKey = "⌃⌥⌘M"
      _ = try render("panel-mic-\(name)", StatusPanel(state: state, rows: StatusRow.rows(for: state), ask: nil, actions: StatusPanelActions(), placed: [:]))
    }
  }

  @Test func sessionBar() throws {
    let model = SessionBarModel(task: "Export the deck from Keynote as a PDF", until: Date().addingTimeInterval(12 * 60))
    let size = try render("bar", SessionBar(model: model))
    #expect(size.height == SessionBar.height + 28)
  }

  @Test func sessionBarAtAStepAndWaiting() throws {
    let model = SessionBarModel(task: "Export the deck from Keynote as a PDF", until: Date().addingTimeInterval(12 * 60))
    model.step = "Open the File menu (click)"
    let size = try render("bar-step", SessionBar(model: model))
    model.waiting = true
    #expect(try render("bar-step-waiting", SessionBar(model: model)) == size)
  }

  /// The menu bar item's panel in each state: every row one height, Stop first whenever KOS has the Mac.
  @Test func statusPanel() throws {
    let connected = StatusLine(id: "1", host: "home.local:4417", words: "Connected as Studio MacBook", tone: .ok)
    let ask = ChatModel.Ask(id: "a1", tool: "computer.act", summary: "Click Submit on the engagement form", chat: "mac:owner")
    func state(_ edit: (inout StatusPanelState) -> Void) -> StatusPanelState {
      var state = StatusPanelState()
      state.kos = [connected]
      state.canDisconnect = true
      edit(&state)
      return state
    }
    let samples = try RowAsk.samples()
    func waiting(on row: RowAsk) -> StatusPanelState {
      state {
        $0.turn = MenuTurn(state: .waiting, ask: .init(id: "a2", tool: row.tool, summary: row.summary, whole: row.whole), session: true)
        $0.sessionLive = true
      }
    }
    let states: [(String, StatusPanelState, Int?)] = [
      ("idle", state { _ in }, nil),
      ("session", state {
        $0.turn = MenuTurn(state: .working, step: "Open the Quizzes tab (click)", task: "Fill in the form", session: true)
        $0.sessionLive = true
      }, nil),
      ("waiting", state {
        $0.turn = MenuTurn(state: .waiting, step: "Click Submit (click)", task: "Fill in the form", ask: ask, session: true)
        $0.sessionLive = true
      }, 1),
      ("waiting-whole", waiting(on: samples.status), nil),
      ("waiting-force-push", waiting(on: samples.forcePush), nil),
      ("paused", state { $0.pausedHere = true }, nil),
      ("pause-refused", state {
        $0.pausedHere = true
        $0.pauseProblem = "The Keychain would not keep this. Allow KOS for Mac its Keychain item, then try again."
      }, nil),
      ("disconnected", state {
        $0.kos = [StatusLine(id: "1", host: "home.local:4417", words: "Disconnected", tone: .off)]
        $0.canDisconnect = false
        $0.canConnect = true
      }, nil),
      ("two-kos", state {
        $0.kos = [connected, StatusLine(id: "2", host: "a-rather-long-host-name.tailnet.example:4417", words: "Offline: the line dropped", tone: .warn)]
        $0.canRetry = true
      }, 3),
      ("unpaired", StatusPanelState(), nil),
    ]
    var heights: [String: CGFloat] = [:]
    for (name, state, picked) in states {
      let size = try render("status-\(name)", StatusPanel(state: state, actions: StatusPanelActions(), picked: picked))
      #expect(size.width == StatusPanel.width)
      heights[name] = size.height
    }
    // The pause switch changes no height; Stop and what the turn offers add rows.
    #expect(heights["idle"] == heights["paused"])
    #expect((heights["session"] ?? 0) > (heights["idle"] ?? 0))
  }

  /// The mode's menu by itself, in Ask and in Auto: labels and controls, short enough to need no scroll.
  @Test func modeMenu() throws {
    let ask = try render("mode-menu-ask", ModeMenu(mode: .ask) { _ in }.padding(14).frame(width: ComposerMenu.width).background(Theme.panel))
    let auto = try render("mode-menu-auto", ModeMenu(mode: ChatMode(.auto, until: .task, sessions: true)) { _ in }.padding(14).frame(width: ComposerMenu.width).background(Theme.panel))
    #expect(ask.height < 110)
    #expect(auto.height < 200)
    #expect(ask.width == ComposerMenu.width)
  }

  @Test func consent() throws {
    let model = ConsentModel(
      task: "Open the Figma file from yesterday and export the cover frame", requester: "Design",
      chat: URL(string: "http://127.0.0.1:4417/#/chats/c1"), offered: [5, 15], timeout: 60)
    model.remaining = 44
    let size = try render("consent", ConsentView(model: model))
    #expect(size.width == 420)
    // The last seconds: the bar and the words in warn, the sheet the same size.
    model.remaining = 8
    #expect(try render("consent-soon", ConsentView(model: model)) == size)
  }

  /// Every toast variant as the web kit draws it: the accent only at the edge and the mark, one height for one line.
  @Test func toasts() throws {
    let gallery = VStack(alignment: .trailing, spacing: 8) {
      ToastCard("Added “Dentist”", variant: .success) {}
      ToastCard("Could not reach the calendar", variant: .error, description: "KOS did not answer in time", action: ("Retry", {})) {}
      ToastCard("Removed Work", variant: .warning, description: "Microsoft keeps KOS's access until you take it away") {}
      ToastCard("Halted", variant: .info) {}
      ToastCard("Copied the workspace path", variant: .neutral) {}
      ToastCard("Exporting “Q4 brief” as PDF", variant: .progress)
    }
    .frame(width: 360)
    .padding(24)
    .background(Theme.bg)
    _ = try render("toasts", gallery)
  }
}

/// Waits for what a task the test started will do, by turns, however busy the machine is.
@MainActor
private func until(_ done: () -> Bool) async throws {
  for _ in 0..<4000 {
    if done() { return }
    try await Task.sleep(for: .milliseconds(5))
  }
  try #require(done(), "it never came")
}

/// A microphone a render speaks into.
@MainActor
final class RenderSpeech: SpeechRecognizer {
  var access: SpeechAccess = .allowed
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
  func requestAccess() async -> SpeechAccess { access }
  func start(heard: @escaping (String, Bool) -> Void, failed: @escaping (String) -> Void) throws { self.heard = heard }
  func finish() {}
  func cancel() {}
}

extension ChatView {
  /// The chat as most renders draw it: with a microphone nobody presses.
  @MainActor
  init(model: ChatModel, opened: Opened? = nil) {
    self.init(model: model, voice: VoiceModel(recognizer: NoSpeech("No microphone in a render")), opened: opened)
  }
}

/// The states of the box, by the approved picture's rows, and what sets each.
@MainActor
enum BoxCases {
  struct Set: OptionSet {
    let rawValue: Int
    static let typed = Set(rawValue: 1), working = Set(rawValue: 2), auto = Set(rawValue: 4), dictating = Set(rawValue: 8)
    static let handsFree = Set(rawValue: 16), heard = Set(rawValue: 32), muted = Set(rawValue: 64), hearing = Set(rawValue: 128), adding = Set(rawValue: 256)
    static let offline = Set(rawValue: 512)
  }

  static let all: [(String, Set, ChatView.Opened?)] = [
    ("01-empty", [], nil), ("02-typed", .typed, nil), ("03-working", .working, nil), ("04-working-typed", [.working, .typed], nil), ("05-auto", .auto, nil),
    ("06-dictating", [.dictating, .hearing], nil), ("07-hands-free", [.handsFree, .hearing], nil), ("08-heard", .heard, nil), ("09-menu", .auto, .menu),
    ("10-auto-typed-working", [.auto, .typed, .working], nil), ("11-dictating-working-auto", [.auto, .dictating, .hearing, .working], nil),
    ("12-hands-free-waiting", .handsFree, nil), ("13-hands-free-typed", [.handsFree, .typed, .working], nil), ("14-muted", [.handsFree, .muted, .auto], nil),
    ("15-adding", [.heard, .adding, .hearing], nil), ("16-heard-auto-working", [.heard, .auto, .working], nil), ("17-menu-ask", [], .menu), ("18-plus", [], .plus),
    ("20-offline", .offline, nil), ("21-offline-typed", [.offline, .typed, .auto], nil), ("23-heard-muted", [.heard, .handsFree, .muted, .auto, .working], nil),
    ("24-carried", [.heard, .handsFree, .hearing], nil),
  ]

  static func chat(_ set: Set, auto: ChatMode) async throws -> (ChatModel, VoiceModel) {
    let chat = ChatModel(), speech = RenderSpeech()
    chat.paired = true
    chat.link = .connected
    chat.models(.init(current: "", choices: ["", "sonnet", "haiku"], labels: ["": "Default: Opus 5.5", "sonnet": "Sonnet 5.5", "haiku": "Haiku 5.5"]))
    chat.show(conversation: "mac:owner", title: "Q3 review", lines: [.you("Tidy the title slide", files: []), .kos("Done: the title is centred.")], mode: set.contains(.auto) ? auto : .ask)
    if set.contains(.working) {
      chat.say("Restyle the chart")
      chat.status(taken: false, story: .some("› Use Studio MacBook: Keynote"), error: nil, said: "Restyle the chart", conversation: "mac:owner")
    }
    if set.contains(.typed) { chat.draft = "And match the legend" }
    if set.contains(.heard) {
      // Cut off by a mute, as hands-free goes on from.
      chat.keep("Make the chart on slide three", duringSession: false, box: .append, why: "", byMute: true)
      chat.error = nil
    }
    // No pause ever runs out here: a render takes as long as it takes.
    let voice = VoiceModel(recognizer: speech, sleep: { _ in try? await Task.sleep(nanoseconds: 3_600_000_000_000) })
    chat.hears(by: voice)
    if set.contains(.handsFree) { voice.startHandsFree() } else if set.contains(.adding) { voice.add() } else if set.contains(.dictating) { voice.press() }
    if voice.active { try await until { voice.state == .listening } }
    if set.contains(.hearing) { speech.heard?(set.contains(.heard) ? "a bar chart" : "Make the chart on slide three", false) }
    if set.contains(.muted) { voice.mute() }
    if set.contains(.offline) { chat.link = .offline("KOS is not answering.") }
    return (chat, voice)
  }
}
