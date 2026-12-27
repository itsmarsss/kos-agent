import DeviceCore
import SwiftUI
import AppKit

/// KOS for Mac's chat window: the side panel's chat, floating over the
/// owner's apps (docs/design.md, Chat), drawn from the kit (Controls.swift)
/// as the panel is drawn from the extension's. KOS's face and the chat's
/// name lead it, the name opening the window's own chats; the app in front
/// on its card, as the panel's tab; the thread, ending in what waits on the
/// owner; then the box, its words over one row of controls (`ComposerControls`):
/// listening, it shows what is heard in place of what is typed.
public struct ChatView: View {
  @ObservedObject private var model: ChatModel
  @ObservedObject private var voice: VoiceModel
  @State private var switching = false
  /// Which line of the / or @ menu Return takes.
  @State private var picked = 0
  /// How tall the thread shows, so the empty chat can take that height and sit in its middle.
  @State private var threadHeight: CGFloat = 0
  /// Whether the thread follows its end as words arrive.
  @State private var end = ThreadEnd()
  @FocusState private var typing: Bool
  @Environment(\.accessibilityReduceMotion) private var still
  /// Which of the box's controls came into another's place, and when.
  @State private var came = Newcomers()
  /// The menu that is open, one at a time: which KOS, the box's plus, its mode and model.
  @State private var opened: Opened?
  @State private var host = Host()

  public enum Opened: Sendable { case kos, plus, menu }

  public static let size = CGSize(width: 380, height: 560)
  /// The room over the thread's first line, and the gap between its items.
  static let threadTop: CGFloat = 16
  static let threadGap: CGFloat = 10

  private var hasCard: Bool { model.paired && model.beside != nil }
  /// The smallest the window may be: the box and a few lines above it.
  public static let smallest = CGSize(width: 320, height: 380)

  public init(model: ChatModel, voice: VoiceModel, opened: Opened? = nil) {
    self.model = model
    self.voice = voice
    _opened = State(initialValue: opened)
  }

  public var body: some View {
    VStack(spacing: 0) {
      header
      Hairline()
      if model.paired, let app = model.beside {
        AppCard(name: app, title: model.besideTitle, hidden: model.besideHidden, session: model.session)
          .padding(.horizontal, 12)
          .padding(.top, 10)
          // The thread's own gap under it, so a line scrolled up to the card never sits flush against it.
          .padding(.bottom, Self.threadGap)
      }
      thread
      if let error = model.error {
        Text(error).font(.kos(.detail)).foregroundStyle(Theme.danger)
          .frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 16).padding(.bottom, 6)
      }
      if model.paired && !model.silent { composer }
    }
    .frame(minWidth: Self.smallest.width, minHeight: Self.smallest.height)
    .menuCardHost()
    // A menu had the keyboard; the box has it back, unless the window was opened for another to have it.
    .onChange(of: opened) { _, now in if now == nil, model.keys == .box { typing = true } }
    .onChange(of: model.summons) { if model.keys == .box { write() } else { opened = nil } }
    .background(HostReader(host: host))
    // Up to the window's top edge: its title bar is hidden, and the header is where it is dragged from.
    .ignoresSafeArea(.container, edges: .top)
    .background(Theme.bg)
    .foregroundStyle(Theme.text)
    .font(.kos(.body))
  }

  // MARK: Header

  private var mood: BlobMood {
    guard model.online else { return BlobMood(link: model.link) }
    return model.asks.isEmpty ? (model.working ? .working : .idle) : .needsYou
  }

  private var header: some View {
    HStack(spacing: 10) {
      KOSFace(size: 30, mood: mood, look: model.face)
      VStack(alignment: .leading, spacing: 1) {
        if model.kosChoices.count > 1 {
          Button { toggle(.kos) } label: {
            HStack(spacing: 4) {
              Text(model.kosName.map { "KOS · \($0)" } ?? "KOS")
              Image(systemName: "chevron.up.chevron.down").font(.system(size: 8, weight: .bold)).foregroundStyle(Theme.muted)
            }
            .font(.kos(.body, .semibold))
            .foregroundStyle(Theme.text)
          }
          .buttonStyle(.plain)
          .pointingHand()
          .fixedSize()
          .help("Which KOS this window talks to")
          .menu(
            "KOS", isOpen: isOpen(.kos), options: model.kosChoices.map { MenuOption($0.id, $0.name) },
            selected: model.kosChoices.first { $0.name == model.kosName }?.id, choose: model.chooseKOS)
        } else {
          Text("KOS").font(.kos(.body, .semibold))
        }
        if model.usable {
          ChatTitle(text: model.subtitle, open: switching) {
            if !switching { model.list() }
            switching.toggle()
          }
          .popover(isPresented: $switching, arrowEdge: .bottom) {
            Switcher(chats: model.chats, current: model.conversation) { id in
              switching = false
              if let id { model.switchTo(id) } else { model.say("/new") }
            }
            .onExitCommand { switching = false }
          }
        } else {
          Text(model.subtitle).font(.kos(.detail)).foregroundStyle(Theme.muted).lineLimit(1).truncationMode(.tail)
        }
      }
      // The room is the names' first, however narrow the KOS's own is.
      .layoutPriority(1)
      Spacer(minLength: 8)
      if model.usable {
        IconButton(symbol: "square.and.pencil", label: "New chat") { model.say("/new") }
      }
      IconButton(symbol: "xmark", label: "Close", tint: Theme.danger) { model.close() }
    }
    .padding(.horizontal, 14)
    .padding(.vertical, 10)
  }

  // MARK: Thread

  private var thread: some View {
    ScrollViewReader { reader in
      OverlayScroll {
        VStack(alignment: .leading, spacing: Self.threadGap) {
          if model.lines.isEmpty && model.sending.isEmpty && model.notices.isEmpty {
            EmptyChat(paired: model.paired, silent: model.silent, online: model.online, ask: model.say)
              // The side panel's .empty-state sits in the middle of the thread (margin: auto), and the thread does not scroll.
              .frame(minHeight: max(0, threadHeight - EmptyChat.threadChrome + (hasCard ? Self.threadGap : 0)))
          }
          // Each item from its own values: a step told elsewhere in the turn never redraws the rest of the thread.
          ForEach(model.items) { item in
            ItemView(item: item, pictures: model.pictures(for: item)).equatable()
          }
          // At the foot for as long as the turn runs: words after the steps are not the end of the work.
          // The owner holding the Mac, it is theirs to hand back or stop, here as on the bar.
          if let foot = model.foot {
            if model.heldByOwner {
              HeldCard(handBack: { model.handBack(false) }, stop: model.stop)
            } else {
              Working(what: foot, since: model.workingSince ?? Date(), live: model.footLive)
            }
          }
          ForEach(model.asks) { ask in
            AskCard(ask: ask, summons: model.keys == .ask(ask.id) ? model.summons : nil, codeBegun: { model.codeBegun($0, on: ask.id) }, pressed: { model.wentTo(ask.id) }, returns: { model.returnApproves(ask.id) }) { id, approved, remember, code in
              model.answer(id, approved: approved, remember: remember, code: code)
            }
          }
          if let consent = model.consent { ConsentCard(consent: consent) }
          Color.clear.frame(height: 1).id("end")
        }
        .padding(.horizontal, 16)
        // Under the app card the card's gap is the thread's; with none, the thread's own top.
        .padding(.top, hasCard ? Self.threadTop - Self.threadGap : Self.threadTop)
        .padding(.bottom, 8)
        .textSelection(.enabled)
        .tellsPlace(to: end)
      }
      // A line scrolled up under the card fades out rather than ending in a cut; within the thread's top padding,
      // so the first line at rest is never faded.
      .mask {
        VStack(spacing: 0) {
          LinearGradient(colors: [.clear, .black], startPoint: .top, endPoint: .bottom).frame(height: hasCard ? Self.threadTop - Self.threadGap : 0)
          Color.black
        }
      }
      // Measured here, not by containerRelativeFrame, which macOS 15 resolves against the window, not the scroll view.
      .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { threadHeight = $0 }
      .defaultScrollAnchor(.bottom)
      .onChange(of: [AnyHashable(model.conversation), model.consent?.task, model.heldByOwner]) { end.follow() }
      .onChange(of: model.sending.count + model.asks.count) { was, now in if now > was { end.follow() } }
      // Once what came in has settled, not on each piece of it: a turn telling its steps a few at a time scrolls once.
      .task(id: scrollKey) {
        try? await Task.sleep(for: Self.scrollPause)
        guard !Task.isCancelled, end.following else { return }
        reader.scrollTo("end", anchor: .bottom)
      }
    }
  }

  /// How long the thread waits for what came in to settle before it scrolls to the end.
  static let scrollPause: Duration = .milliseconds(80)

  /// What moves the thread's end: the items, the running stories, the asks, a session's ask, and the owner taking over.
  private var scrollKey: [AnyHashable] {
    [model.items.count, model.stories.map(\.text), model.asks.count, model.consent?.task, model.heldByOwner, model.liveFrames]
  }

  // MARK: Composer

  /// How far the ring of the box with the keys goes past it.
  static let glow: CGFloat = 3
  static let glowShare = 0.2

  private var composer: some View {
    VStack(alignment: .leading, spacing: 0) {
      if let menu = commands { CommandMenu(options: menu.options, picked: picked, take: model.take).padding(.top, 4) }
      if let quote = model.quote {
        QuoteCard(text: quote.text, from: quote.from, label: "Selected text", lines: 2, remove: model.putQuoteAside).padding(.leading, -4).padding(.top, 4)
      }
      if let said = voiceNote {
        VoiceNote(text: said, allow: voice.denied ? voice.allow : nil).padding(.top, 6)
      } else if let hint = model.hint, model.quote == nil {
        Text(hint).font(.kos(.tiny)).foregroundStyle(Theme.muted).fixedSize(horizontal: false, vertical: true).padding(.top, 6)
      }
      // Listening, what is heard stands where what is typed does; the draft waits under it, as it was.
      ZStack(alignment: .topLeading) {
        FieldLines {
          TextField("", text: model.box(with: voice), axis: .vertical)
            .textFieldStyle(.plain)
            .lineLimit(1...12)
            .focused($typing)
            // Whenever the box comes in, which may be after the window.
            .onAppear { if opened == nil, model.boxTakesKeys(held: host.held) { typing = true } }
            // Under what is heard it is there still, and has the keys: typing brings it back, with the words in it.
            .accessibilityHidden(voice.hearing)
            .onSubmit(sendDraft)
            .onChange(of: model.menu?.token.raw) { picked = 0 }
            .onChange(of: typing) {
              guard typing else { return }
              model.turnToBox()
              model.readSelection()
            }
            // More dictated on to the box, by the wave or by Send: the keys stay in it.
            .onChange(of: voice.adding) { if voice.adding { write() } }
            .background(CaretAtEnd())
            .onKeyPress(keys: [.upArrow, .downArrow, .tab, .escape, .return]) { press in key(press) }
            // The hint drawn here, not as the field's own: in the faint grey, on one line, cut at its end, as the dashboard's.
            .overlay(alignment: .topLeading) {
              if model.draft.isEmpty && !voice.hearing {
                Text(!model.usable ? "Not connected" : voice.waitingOpen ? openHint : model.quote == nil ? "Message KOS" : "Ask about the selection")
                  .foregroundStyle(Theme.faint)
                  .lineLimit(1)
                  .truncationMode(.tail)
                  .allowsHitTesting(false)
              }
            }
        }
        .opacity(voice.hearing ? 0 : 1)
        if voice.hearing {
          Heard(draft: voice.follows ? model.draft : "", words: voice.words, asking: voice.state == .asking)
        }
      }
      .padding(.trailing, controls.row.mark ? HeardMarkButton.width(.box) : 0)
      .overlay(alignment: .topTrailing) {
        // On the first line, whose height is less than its own.
        if controls.row.mark { HeardMarkButton(chat: model, voice: voice).padding(.vertical, -8).transition(.opacity) }
      }
      // The web box's field: 34 high with one line, and that much air round more.
      .padding(.vertical, 6)
      .frame(minHeight: 34)
      .padding(.bottom, 8)
      HStack(spacing: ChipSize.box.gap) {
        ComposerLead(controls.row, came: came, chat: model, voice: voice, open: opened == .menu, menu: { toggle(.menu) }, crossed: write) {
          RoundButton(symbol: "plus", label: "Add", kind: .bare, size: ChipSize.box.round, reach: ChipSize.box.reach) { toggle(.plus) }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        // Dictating, Return is Send's wherever the keys are. What hands-free hears may be the room's: Return, meant for
        // the box, never sends it.
        ComposerEnd(controls.row, came: came, chat: model, voice: voice, returns: controls.speaks && opened == nil, listen: voice.press) {
          sendDraft()
          write()
        }
      }
      // From the box's words out to the plus's own edge.
      .padding(.leading, -8)
    }
    .padding(EdgeInsets(top: 9, leading: 16, bottom: 9, trailing: 10))
    .background(Theme.panel, in: RoundedRectangle(cornerRadius: Theme.radiusLg, style: .continuous))
    .overlay(RoundedRectangle(cornerRadius: Theme.radiusLg, style: .continuous).strokeBorder(typing ? Theme.accent : Theme.line))
    .background {
      // The web's focus: a soft ring outside the border.
      RoundedRectangle(cornerRadius: Theme.radiusLg + Self.glow, style: .continuous).fill(Theme.accent.opacity(typing ? Self.glowShare : 0)).padding(-Self.glow)
    }
    .animation(Theme.hover, value: typing)
    .animation(still ? nil : Theme.spring, value: controls.row)
    .onChange(of: controls.row, initial: true) { _, row in came.stand(row) }
    // Both menus stand on the box's top edge.
    .menuCard("Mode and model", isOpen: isOpen(.menu), above: true, width: ComposerMenu.width, least: ComposerMenu.least) {
      ComposerMenu(chat: model) { opened = nil }
    }
    .menu("Add", isOpen: isOpen(.plus), above: true, options: additions, selected: nil, choose: add)
    .padding(.horizontal, 12)
    .padding(.bottom, 12)
  }

  private var controls: ComposerControls { ComposerControls(chat: model, voice: voice) }

  private enum Addition { case clipboard, command, mention }

  /// What the plus offers: the clipboard while KOS is there to take it, a command only where one can begin.
  private var additions: [MenuOption<Addition>] {
    (model.usable ? [.init(.clipboard, "Send clipboard")] : []) + (model.draft.isEmpty ? [.init(.command, "Commands", keys: "/")] : []) + [.init(.mention, "Mention", keys: "@")]
  }

  private func add(_ what: Addition) {
    switch what {
    case .clipboard: model.sendClipboard()
    case .command: model.draft = "/"
    case .mention: model.draft += model.draft.isEmpty || model.draft.last?.isWhitespace == true ? "@" : " @"
    }
  }

  /// The / or @ menu, where it shows: not under another menu, nor while the microphone has the box.
  private var commands: (token: ChatMenus.Token, options: [ChatMenus.Option])? { opened == nil && !voice.hearing ? model.menu : nil }

  private func isOpen(_ menu: Opened) -> Binding<Bool> {
    Binding(get: { opened == menu }, set: { opened = $0 ? menu : opened == menu ? nil : opened })
  }

  /// The box has the keys, and no menu does: one that kept them would fight it for them.
  private func write() {
    opened = nil
    typing = true
  }

  private func toggle(_ menu: Opened) {
    model.turnToBox()
    opened = opened == menu ? nil : menu
  }

  /// What the empty box says while hands-free waits for a word.
  private var openHint: String {
    voice.reconnecting ? "Reconnecting…" : voice.stopOnly ? "Say Stop, or hold to talk" : "Listening, or type"
  }

  /// What the microphone has to say for itself: it could not listen, or heard nothing to send.
  private var voiceNote: String? {
    if case .unavailable(let why) = voice.state { return why }
    return voice.note
  }

  /// Command-Return is Stop's alone: with nothing to stop it does nothing, so pressed as a turn ends it never sends.
  /// No key changes the mode, so Shift+Tab moves the focus back as anywhere. With the / or @ menu open, the arrows
  /// move through it, Tab takes the line picked and Escape closes it; with neither, or a card open over it, the keys
  /// are not its, but Escape's while the microphone is on, which closes that.
  private func key(_ press: KeyPress) -> KeyPress.Result {
    if press.key == .return { return press.modifiers.contains(.command) ? .handled : .ignored }
    guard let options = commands?.options else {
      return press.key == .escape && model.endHearing(by: voice) ? .handled : .ignored
    }
    switch press.key {
    case .upArrow: picked = (picked + options.count - 1) % options.count
    case .downArrow: picked = (picked + 1) % options.count
    case .tab: model.take(options[min(picked, options.count - 1)])
    default: model.closeMenu()
    }
    return .handled
  }

  private func sendDraft() {
    // Another menu is open: Return is that one's.
    guard opened == nil else { return }
    if controls.speaks { return voice.press() }
    // What hands-free hears stands over the box's own words: Return sends nothing the owner does not see.
    guard !voice.hearing else { return }
    // Return with the menu showing takes the line picked, as Tab does.
    if let options = commands?.options {
      model.take(options[min(picked, options.count - 1)])
      return
    }
    if controls.sends { model.sendDraft() }
  }
}

/// A field as tall as the lines it draws. AppKit counts them in a little less than the width it draws them in, so words
/// that just fill a line were given a blank one under them: it is asked at the width that makes the two agree.
struct FieldLines: Layout {
  /// What the count leaves out, both sides together.
  static let uncounted: CGFloat = 4

  func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
    guard let field = subviews.first else { return .zero }
    let size = field.sizeThatFits(ProposedViewSize(width: proposal.width.map { $0 + Self.uncounted }, height: proposal.height))
    return CGSize(width: proposal.width ?? size.width, height: size.height)
  }

  func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
    subviews.first?.place(at: bounds.origin, proposal: ProposedViewSize(bounds.size))
  }
}

/// The window the chat is in, for what SwiftUI does not say: whether something in it has the keys already.
@MainActor
private final class Host {
  weak var view: NSView?

  /// Words selected, or being typed, elsewhere than in the box, which is not there.
  var held: Bool { view?.window?.firstResponder is NSText }
}

private struct HostReader: NSViewRepresentable {
  let host: Host

  func makeNSView(context: Context) -> NSView {
    let view = NSView()
    host.view = view
    return view
  }

  func updateNSView(_ view: NSView, context: Context) {}
}

/// Told of a press into the masked field over it, which takes the press itself.
private struct FieldPresses: NSViewRepresentable {
  let pressed: () -> Void

  func makeNSView(context: Context) -> PressWatch { PressWatch() }
  func updateNSView(_ view: PressWatch, context: Context) { view.pressed = pressed }
}

final class PressWatch: NSView {
  var pressed: () -> Void = {}
  private var monitor: Any?

  override func viewDidMoveToWindow() {
    super.viewDidMoveToWindow()
    monitor.map(NSEvent.removeMonitor)
    monitor = window == nil ? nil : NSEvent.addLocalMonitorForEvents(matching: .leftMouseDown) { [weak self] event in
      MainActor.assumeIsolated { self?.see(event) }
      return event
    }
  }

  func see(_ event: NSEvent) {
    guard event.window === window, bounds.contains(convert(event.locationInWindow, from: nil)), let content = window?.contentView else { return }
    let hit = content.hitTest(content.superview?.convert(event.locationInWindow, from: nil) ?? event.locationInWindow)
    if let hit, sequence(first: hit, next: \.superview).contains(where: { $0 is NSSecureTextField }) { pressed() }
  }
}

/// AppKit selects all a field holds as the keys come to it, so the next one would write over it: the caret goes to the
/// end. Part of it selected is the owner's own.
private struct CaretAtEnd: NSViewRepresentable {
  func makeNSView(context: Context) -> NSView { Watch() }
  func updateNSView(_ view: NSView, context: Context) {}

  /// Told of the window's keys going to another view: the field behind it takes them by the owner's click, as a menu
  /// closes and as the window opens alike.
  private final class Watch: NSView {
    private var keys: NSKeyValueObservation?

    override func viewDidMoveToWindow() {
      super.viewDidMoveToWindow()
      keys = window?.observe(\.firstResponder, options: .initial) { [weak self] _, _ in
        // The field selects once it has them.
        RunLoop.main.perform(inModes: [.common]) { MainActor.assumeIsolated { self?.settle() } }
      }
    }

    private func settle() {
      guard let editor = window?.firstResponder as? NSTextView, editor.isFieldEditor, let field = editor.delegate as? NSView,
        convert(bounds, to: nil).intersects(field.convert(field.bounds, to: nil)) else { return }
      let all = (editor.string as NSString).length
      if editor.selectedRange().length == all { editor.setSelectedRange(NSRange(location: all, length: 0)) }
    }
  }
}

/// What is heard, in the box's place as it firms up, after the words it is to join.
private struct Heard: View {
  let draft: String
  let words: String
  let asking: Bool

  var body: some View {
    let said = HeardBox.append.draft(draft, adding: words)
    Text(said.isEmpty ? (asking ? "Asking…" : "Listening…") : said)
      .foregroundStyle(said.isEmpty ? Theme.muted : Theme.text)
      .lineLimit(12)
      .truncationMode(.head)
      .frame(maxWidth: .infinity, alignment: .leading)
      .accessibilityLabel(words.isEmpty ? "Listening" : "Heard: \(words)")
  }
}

/// Why the microphone is not listening, in a few words, with the way to allow it when the owner refused it.
private struct VoiceNote: View {
  let text: String
  let allow: (() -> Void)?

  var body: some View {
    HStack(spacing: 8) {
      Text(text).font(.kos(.tiny)).foregroundStyle(Theme.muted).fixedSize(horizontal: false, vertical: true)
      if let allow { Button("Settings", action: allow).buttonStyle(KOSButtonStyle(.secondary, small: true)) }
    }
  }
}

/// The / or @ menu over the box: what may go in place of what is typed, the line Return takes lit.
private struct CommandMenu: View {
  let options: [ChatMenus.Option]
  let picked: Int
  let take: (ChatMenus.Option) -> Void

  var body: some View {
    VStack(alignment: .leading, spacing: 1) {
      ForEach(Array(options.enumerated()), id: \.offset) { i, option in
        MenuRow(on: i == picked, height: 26, action: { take(option) }) { _ in
          HStack(spacing: 8) {
            Text(option.label).font(.kos(.control)).lineLimit(1).truncationMode(.tail)
            Spacer(minLength: 6)
            if let hint = option.hint {
              Text(hint).font(.kos(.tiny)).foregroundStyle(Theme.faint).lineLimit(1).truncationMode(.tail)
            }
          }
        }
      }
    }
    .padding(.bottom, 4)
  }
}

/// The chat's name under KOS, opening its chats: lighter under the pointer, its chevron turned while they are open, as the panel's is.
private struct ChatTitle: View {
  let text: String
  let open: Bool
  let action: () -> Void
  @State private var hovering = false

  var body: some View {
    Button(action: action) {
      HStack(spacing: 4) {
        Text(text).lineLimit(1).truncationMode(.tail)
        Image(systemName: "chevron.down").font(.system(size: 8, weight: .bold)).rotationEffect(.degrees(open ? 180 : 0))
      }
      .font(.kos(.detail))
      .foregroundStyle(hovering || open ? Theme.text : Theme.muted)
      .padding(.horizontal, 4)
      .padding(.vertical, 1)
      .background(hovering || open ? Theme.panel2 : .clear, in: RoundedRectangle(cornerRadius: Theme.radiusXs, style: .continuous))
      .padding(.horizontal, -4)
    }
    .buttonStyle(.plain)
    .onHover { hovering = $0 }
    .pointingHand()
    .animation(Theme.hover, value: hovering)
    .animation(Theme.spring, value: open)
    .help("Switch chat")
  }
}

/// The app in front, which "this" means: what it is, its window, and what KOS may do in it, as the panel's tab card says of the tab.
private struct AppCard: View {
  let name: String
  let title: String?
  let hidden: Bool
  let session: ChatModel.Session?

  var body: some View {
    let live = session != nil && !hidden
    Card(tone: live ? Theme.accent : nil, padding: EdgeInsets(top: 10, leading: 12, bottom: 10, trailing: 12)) {
      HStack(spacing: 12) {
        Tile(hidden ? "eye.slash" : "macwindow", tint: Theme.accent, small: true)
        // A hidden app's window is named nowhere, here included.
        RowText(name, hidden ? "KOS never sees this app" : title ?? "The app in front", size: .control, titleLines: 1, detailLines: 1)
        Spacer(minLength: 6)
        pill
      }
    }
    .animation(Theme.hover, value: live)
  }

  private var pill: Pill {
    if hidden { return Pill("Hidden from KOS", tone: .muted) }
    switch session {
    case .working: return Pill("KOS is working", tone: .accent)
    case .paused: return Pill("You have it", tone: .warn)
    case nil: return Pill("Asks first", tone: .muted)
    }
  }
}

/// Nothing said yet: what this window is for, and a few things to ask; or why it cannot be talked to.
private struct EmptyChat: View {
  let paired: Bool
  let silent: Bool
  let online: Bool
  let ask: (String) -> Void

  static let suggestions = ["What am I looking at?", "Summarize this window", "What can you do here?"]

  var body: some View {
    VStack(spacing: 10) {
      if !paired {
        KOSFace(size: 64, mood: .asleep)
        Text("Pair this Mac with KOS").font(.kos(.dense, .semibold))
        hint("Open KOS for Mac from the menu bar and paste a pairing link from KOS: Settings, Devices, Add a device.")
      } else if silent {
        KOSFace(size: 56, mood: .error)
        Text("This KOS cannot talk here yet").font(.kos(.dense, .semibold))
        hint("It is connected, but it does not answer this window. Update KOS, restart it, then open this window again. Its other work on this Mac is not affected.")
      } else {
        hint("Ask about the app in front, or have KOS do something in it. It asks before it works here.")
        if online {
          VStack(spacing: 6) {
            ForEach(Self.suggestions, id: \.self) { words in
              Button(words) { ask(words) }.buttonStyle(KOSButtonStyle(.secondary, small: true))
            }
          }
        }
      }
    }
    .frame(maxWidth: 300)
    .padding(24)
    .frame(maxWidth: .infinity)
  }

  /// What the thread holds around the empty state: its padding, 16 above and 8 below, and the end marker with its gap.
  static let threadChrome: CGFloat = 16 + 8 + 1 + 10

  /// The kit's .hint: muted at 13, as the dashboard and the side panel draw theirs.
  private func hint(_ words: String) -> some View {
    Text(words).font(.kos(.dense)).foregroundStyle(Theme.muted).multilineTextAlignment(.center).fixedSize(horizontal: false, vertical: true)
  }
}

/// One thing in the thread, drawn from its own values alone, so it is redrawn only when they change.
private struct ItemView: View, Equatable {
  let item: ChatModel.Item
  let pictures: [ChatModel.Picture]

  var body: some View {
    switch item {
    case .line(_, let line, let time):
      ChatLine(line, time: time, pictures: pictures)
    case .mark(_, let mark):
      TimeMarkLine(mark)
    case .notice(_, let notice):
      VStack(alignment: .leading, spacing: 2) {
        // Who answered, when it was not KOS itself, in the violet a passed-on sender is named in.
        if let from = notice.from { Text(from).font(.kos(.tiny, .semibold)).foregroundStyle(Theme.violet) }
        ChatMarkdown(notice.text)
      }
    case .sending(_, let text):
      Bubble(text: text, files: []).opacity(0.6)
    case .story(_, let story):
      // A turn on the go: its steps so far, live, and what KOS is saying after them.
      let told = ChatModel.read(story.text)
      // Placed as the thread places the lines they become, so nothing moves as the turn ends.
      VStack(alignment: .leading, spacing: ChatView.threadGap) {
        if let from = story.from { Text(from).font(.kos(.tiny, .semibold)).foregroundStyle(Theme.violet) }
        if !told.steps.isEmpty { Steps(steps: told.steps, live: true, pictures: pictures) }
        if !told.words.isEmpty { ChatMarkdown(told.words) }
      }
    }
  }
}

/// The owner took the Mac over from this chat's turn: KOS waits for it back, or for Stop.
private struct HeldCard: View {
  let handBack: () -> Void
  let stop: () -> Void

  var body: some View {
    Card(tone: Theme.warn, padding: EdgeInsets(top: 12, leading: 14, bottom: 12, trailing: 14)) {
      RowText("Paused, you have control", "KOS waits until you hand it back.", size: .control)
      HStack(spacing: 6) {
        Button("Hand back", action: handBack).buttonStyle(KOSButtonStyle(.primary))
        Button("Stop", action: stop).buttonStyle(KOSButtonStyle(.danger))
      }
    }
  }
}

/// A session this chat asked for, asked on the owner's screen: answered there, and said here so the chat does not look stuck.
private struct ConsentCard: View {
  let consent: ChatModel.Consent

  var body: some View {
    Card(tone: Theme.warn, padding: EdgeInsets(top: 12, leading: 14, bottom: 12, trailing: 14)) {
      SectionLabel("KOS asks to use this Mac")
      Text(consent.task).font(.kos(.dense)).fixedSize(horizontal: false, vertical: true)
      LiveTimeline(.periodic(from: .now, by: 1)) { now in
        Text("Asking on your screen… Allow there · \(secondsLeft(until: consent.until, now: now))")
          .font(.kos(.detail).monospacedDigit())
          .foregroundStyle(Theme.muted)
      }
    }
  }
}

/// An approval to decide in the thread, as the dashboard's card asks it (`AskSummary`): who asks and how long it
/// has on one quiet line, what KOS wants to do and where, each step with its keys as keycaps, why in a sentence, the
/// arguments under Details, then the remembered yes as quiet words, Deny and Approve. Focused, Return approves and
/// Escape or ⌘⌫ denies. An ask for a one-time code has its masked box (`AskCodeField`) above the buttons, and Approve
/// only once a code is in it.
struct AskCard: View {
  let ask: ChatModel.Ask
  /// The opening of the window that brought the owner to it: it has the keys then.
  var summons: Int?
  var codeBegun: (Bool) -> Void = { _ in }
  /// The owner pressed into the code's field; and whether Return in it is a yes.
  var pressed: () -> Void = {}
  var returns: () -> Bool = { true }
  let answer: (_ id: String, _ approved: Bool, _ remember: Bool, _ code: String?) -> Void
  /// What is typed in the code's box, for this card alone: sent with the yes, then emptied.
  @State private var code = ""
  @FocusState private var focused: Bool
  /// The focus came by the Tab key, not a click or the window's own first focus: only then does Return approve.
  @State private var byTab = false
  /// A decision has gone: a second press or a held key sends nothing more.
  @State private var decided = false

  var body: some View {
    Card(tone: Theme.warn, padding: EdgeInsets(top: 12, leading: 14, bottom: 12, trailing: 14)) {
      HStack(alignment: .firstTextBaseline) {
        Text(ask.asker.map { "\($0) asks" } ?? "KOS asks").lineLimit(1).truncationMode(.tail)
        Spacer(minLength: 6)
        if let expires = ask.expires {
          LiveTimeline(.periodic(from: .now, by: 1)) { now in
            Text("lapses in \(secondsLeft(until: expires, now: now))")
              .monospacedDigit()
              .foregroundStyle(expires.timeIntervalSince(now) <= 15 ? Theme.warn : Theme.faint)
          }
        }
      }
      .font(.kos(.small))
      .foregroundStyle(Theme.faint)
      AskSummary(ask)
      if let secret = ask.secret, secret.asksCode {
        AskCodeField(secret: secret, code: $code, summons: summons) { if returns() { decide(approved: true, remember: false) } }
          .background(FieldPresses(pressed: pressed))
      }
      if ask.args != nil || ask.detail != nil { AskDetails(tool: ask.tool, args: ask.args, detail: ask.detail) }
      if ask.tooLong {
        Text("Too long to show here in full. Open it in the dashboard's Inbox to approve it.").font(.kos(.detail)).foregroundStyle(Theme.muted)
          .fixedSize(horizontal: false, vertical: true)
      } else if ask.always == nil, let note = ask.alwaysNote {
        Text(note).font(.kos(.detail)).foregroundStyle(Theme.faint)
      }
      // One row at the foot when it fits, Approve rightmost; else the remembered yes on its own line over Deny and
      // Approve at equal widths.
      ViewThatFits(in: .horizontal) {
        HStack(spacing: 6) {
          remembered(oneLine: true)
          Spacer(minLength: 8)
          deny(wide: false)
          approve(wide: false)
        }
        VStack(alignment: .leading, spacing: 4) {
          remembered(oneLine: false)
          HStack(spacing: 6) {
            deny(wide: true)
            approve(wide: true)
          }
        }
      }
      .padding(.top, 2)
    }
    .focusable()
    .focused($focused)
    .focusEffectDisabled()
    .overlay(RoundedRectangle(cornerRadius: Theme.radiusMd + 2, style: .continuous).strokeBorder(Theme.accent, lineWidth: 2).padding(-3).opacity(focused ? 1 : 0))
    .onChange(of: summons, initial: true) { if summons != nil, ask.secret?.asksCode != true { focused = true } }
    .onChange(of: code.isEmpty) { codeBegun(!code.isEmpty) }
    .onDisappear { codeBegun(false) }
    .onChange(of: focused) { _, now in byTab = now && AskKeys.cameByTab(NSApp.currentEvent) }
    // Down only: a held key's repeats are other phases, and are not heard.
    .onKeyPress(keys: [.return, .escape, .delete], phases: .down) { press in
      guard let approved = AskKeys.decision(press.key, command: press.modifiers.contains(.command), focused: focused, byTab: byTab, canApprove: canApprove) else {
        return .ignored
      }
      decide(approved: approved, remember: false)
      return .handled
    }
  }

  /// Whether a yes may go now: not for an ask too long to show, nor for a code's ask before a code is in its box.
  private var canApprove: Bool { !ask.tooLong && (ask.secret?.asksCode != true || OneTimeCode.typed(code) != nil) }

  private func decide(approved: Bool, remember: Bool) {
    guard !decided, !approved || canApprove else { return }
    decided = true
    let typed = approved && ask.secret?.asksCode == true ? OneTimeCode.typed(code) : nil
    code = ""
    answer(ask.id, approved, remember, typed)
  }

  @ViewBuilder private func approve(wide: Bool) -> some View {
    if !ask.tooLong {
      Button { decide(approved: true, remember: false) } label: { Text("Approve").frame(maxWidth: wide ? .infinity : nil) }
        .buttonStyle(KOSButtonStyle(.primary))
        .disabled(!canApprove)
        .help("Approve (Return, once Tab has moved to the card)")
    }
  }

  @ViewBuilder private func remembered(oneLine: Bool) -> some View {
    if let always = ask.always, !ask.tooLong, ask.secret?.asksCode != true {
      AskAlwaysButton(always, oneLine: oneLine) { decide(approved: true, remember: true) }
        .help(ask.alwaysTip ?? "Approves this, and stops asking for the same again. Undo it in Settings, Permissions.")
    }
  }

  private func deny(wide: Bool) -> some View {
    Button { decide(approved: false, remember: false) } label: { Text("Deny").frame(maxWidth: wide ? .infinity : nil) }
      .buttonStyle(KOSButtonStyle(.secondary))
      .help("Deny (Esc)")
  }
}

/// The window's own chats, newest first, with a new one on top; past eight, a field narrows them.
private struct Switcher: View {
  let chats: [ChatModel.Pick]
  let current: String?
  let pick: (String?) -> Void
  @State private var query = ""

  private var shown: [ChatModel.Pick] {
    let q = query.trimmingCharacters(in: .whitespaces).lowercased()
    return q.isEmpty ? chats : chats.filter { $0.title.lowercased().contains(q) }
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 3) {
      MenuRow(action: { pick(nil) }) { _ in
        Label("New chat", systemImage: "square.and.pencil").font(.kos(.control, .semibold)).foregroundStyle(Theme.accent)
      }
      Hairline()
      if chats.count > 8 { KOSField(nil, placeholder: "Find a chat", text: $query) }
      if chats.isEmpty {
        Text("Loading your chats").font(.kos(.detail)).foregroundStyle(Theme.faint).padding(8)
      }
      OverlayScroll {
        VStack(alignment: .leading, spacing: 1) {
          ForEach(shown) { chat in
            MenuRow(on: chat.id == current, action: { pick(chat.id) }) { _ in
              HStack(spacing: 8) {
                Text(chat.title).font(.kos(.control)).lineLimit(1).truncationMode(.tail)
                Spacer(minLength: 6)
                Text(when(chat.updated)).font(.kos(.tiny)).monospacedDigit().foregroundStyle(Theme.faint)
              }
            }
          }
        }
        // Room for the thumb at the right, so a row's right end still takes the press.
        .padding(.trailing, 6)
      }
      .frame(maxHeight: 280)
    }
    .padding(4)
    .frame(width: 260)
    .background(Theme.panel)
  }

  private func when(_ at: Date, now: Date = Date()) -> String {
    let m = Int((now.timeIntervalSince(at) / 60).rounded())
    if m < 1 { return "now" }
    if m < 60 { return "\(m)m" }
    if m < 24 * 60 { return "\(Int((Double(m) / 60).rounded()))h" }
    return "\(Int((Double(m) / (24 * 60)).rounded()))d"
  }
}

/// The approval card's keys, apart from the view so they can be tested: Return approves only with the card
/// focused by Tab (a click or the window's own first focus is no yes), Escape and ⌘⌫ deny with the card focused.
enum AskKeys {
  /// The Tab key's virtual key code.
  static let tab: UInt16 = 48

  /// A focus that came with this event came by the Tab key.
  static func cameByTab(_ event: NSEvent?) -> Bool {
    guard let event, event.type == .keyDown else { return false }
    return event.keyCode == tab
  }

  /// What a key on the card decides: true to approve, false to deny, nil for nothing.
  static func decision(_ key: KeyEquivalent, command: Bool, focused: Bool, byTab: Bool, canApprove: Bool) -> Bool? {
    guard focused else { return nil }
    switch key {
    case .return: return byTab && canApprove ? true : nil
    case .escape: return false
    case .delete: return command ? false : nil
    default: return nil
    }
  }
}
