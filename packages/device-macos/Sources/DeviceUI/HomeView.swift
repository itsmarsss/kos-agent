import AppKit
import DeviceCore
import SwiftUI

/// KOS for Mac's one window: where it stands with KOS, what macOS lets it do,
/// and the owner's own rules for this Mac.
///
/// Three windows (pairing, permissions, hidden apps) became one, so the
/// owner sees the whole state in a glance. What changes, changes in place:
/// cards cross-fade, the permissions fold away once granted, and the window
/// follows the content's height rather than jumping to it.
public struct HomeView: View {
  @ObservedObject private var model: HomeModel
  /// The permissions drawer, opened by hand once both are granted.
  @State private var permissionsOpen = false
  /// What each KOS's card has open, by its id.
  @State private var open: [String: CardOpen]
  /// The KOS whose menu is open, by its id.
  @State private var menu: String?
  @State private var hiddenOpen = false
  private let stopKeys: Bool

  /// What starts open, as a window opened to manage one of them would have it.
  init(model: HomeModel, permissionsOpen: Bool = false, open: [String: CardOpen] = [:], menu: String? = nil, hiddenOpen: Bool = false, stopKeys: Bool = false) {
    self.model = model
    self.stopKeys = stopKeys
    _permissionsOpen = State(initialValue: permissionsOpen)
    _open = State(initialValue: open)
    _menu = State(initialValue: menu)
    _hiddenOpen = State(initialValue: hiddenOpen)
  }

  public init(model: HomeModel) {
    self.init(model: model, open: [:])
  }

  /// What changes the layout, so one animation carries every change, wherever it came from.
  private struct Layout: Equatable {
    let page: HomePage
    let pairing: Bool
    let again: String?
    let session: SessionSummary?
    let paused: Bool
    let pauseProblem: String?
    let grants: [GrantEntry]
    let allGranted: Bool
    let permissionsOpen: Bool
    let needsRestart: Bool
    let kos: [KOSEntry]
    let keychainProblem: Bool
    let update: String?
    let open: [String: CardOpen]
    let hiddenOpen: Bool
  }

  private var layout: Layout {
    Layout(
      page: model.page, pairing: model.pairing, again: model.again?.id, session: model.session, paused: model.pausedHere,
      pauseProblem: model.pauseProblem, grants: model.grants, allGranted: model.allGranted,
      permissionsOpen: permissionsOpen, needsRestart: model.needsRestart, kos: model.kos,
      keychainProblem: model.keychainProblem != nil, update: model.update?.key, open: open, hiddenOpen: hiddenOpen)
  }

  static let motion = Theme.spring
  private static let top = "top"
  static let pairingForm = "pairing"

  /// The window's one height, whichever page and however many KOS: what one
  /// KOS and nothing else needs. Grown to fit each page, two KOS or the
  /// settings made it taller than a laptop's screen; past this, the page scrolls.
  public static let height: CGFloat = 680
  /// The window's one width.
  public static let width: CGFloat = 460

  /// The page's own height, and the height there is to show it in.
  @State private var pageHeight: CGFloat = 0
  @State private var viewHeight: CGFloat = 0

  public var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      // Stays put while the page under it scrolls.
      controls
        .padding(.horizontal, Theme.gutter)
        .padding(.top, 14)
      ScrollViewReader { scroller in
        OverlayScroll {
          page
            .padding(.horizontal, Theme.gutter)
            .padding(.top, 14)
            .padding(.bottom, Theme.gutter)
            .frame(width: Self.width)
            .fixedSize(horizontal: false, vertical: true)
            .background(GeometryReader { geo in Color.clear.preference(key: PageHeight.self, value: geo.size.height) })
            .id(Self.top)
        }
        .scrollBounceBehavior(.basedOnSize)
        .background(GeometryReader { geo in Color.clear.preference(key: ViewHeight.self, value: geo.size.height) })
        // Settings opens at its top, not wherever the home page was scrolled to.
        .onChange(of: model.page) { scroller.scrollTo(Self.top, anchor: .top) }
        // Add a KOS, or a pairing link opened: the form, wherever it falls on the page.
        .onChange(of: model.showPairing) { if model.showPairing { showForm(scroller) } }
        .onChange(of: model.linksOpened) { showForm(scroller) }
        // Pair again: the form is in its card, and only what of it is off the page comes on.
        .onChange(of: model.again?.id) { if model.again != nil { showForm(scroller, at: nil) } }
      }
      .overlay(alignment: .bottom) {
        // More below: the page fades out at the foot rather than stopping at an edge.
        // No taller than the page's own margin, so at the very end it covers nothing.
        LinearGradient(colors: [Theme.bg.opacity(0), Theme.bg], startPoint: .top, endPoint: .bottom)
          .frame(height: Theme.gutter)
          .opacity(pageHeight > viewHeight + 1 ? 1 : 0)
          .allowsHitTesting(false)
      }
    }
    .frame(width: Self.width)
    .onPreferenceChange(PageHeight.self) { height in MainActor.assumeIsolated { pageHeight = height } }
    .onPreferenceChange(ViewHeight.self) { height in MainActor.assumeIsolated { viewHeight = height } }
    .animation(Self.motion, value: layout)
    .frame(maxHeight: .infinity, alignment: .top)
    .menuCardHost()
    .background(Theme.bg)
    .ignoresSafeArea()
  }

  /// The window's own close and minimise, which the Chrome popup leaves to
  /// Chrome: in the gear's style, not the system's lights or copies of them,
  /// round and quiet until the pointer is over them.
  private var controls: some View {
    HStack(spacing: 4) {
      IconButton(symbol: "xmark", label: "Close", tint: Theme.danger, action: model.actions.close)
        .keyboardShortcut("w", modifiers: .command)
      IconButton(symbol: "minus", label: "Minimise", action: model.actions.minimize)
        .keyboardShortcut("m", modifiers: .command)
      Spacer()
    }
    .frame(height: 28)
  }

  private var page: some View {
    ZStack(alignment: .top) {
      if model.page == .home {
        home.transition(.asymmetric(insertion: .move(edge: .leading), removal: .move(edge: .leading)).combined(with: .opacity))
      } else {
        SettingsPage(model: model, stopKeys: stopKeys).transition(.asymmetric(insertion: .move(edge: .trailing), removal: .move(edge: .trailing)).combined(with: .opacity))
      }
    }
  }

  private var home: some View {
    VStack(alignment: .leading, spacing: 14) {
      // The Chrome popup's head, and its 16 under it.
      header.padding(.bottom, 2)
      if let session = model.session {
        sessionCard(session).transition(.opacity.combined(with: .move(edge: .top)))
      }
      if let update = model.update, let words = UpdateWords(update) {
        updateCard(update, words).transition(.opacity.combined(with: .move(edge: .top)))
      }
      if let calendar = model.calendar, !model.kos.isEmpty {
        CalendarToday(model: calendar) {
          KOSSection("Today") {
            Card { CalendarStrip(model: calendar, open: { model.actions.openCalendar(nil) }, openItem: model.actions.openCalendar) }
          }
        }
      }
      kosSection
      KOSSection("Permissions") { permissionsCard }
      KOSSection("On this Mac") { macCard }
    }
  }

  // MARK: Header

  /// The Chrome popup's head: KOS's face, the name over where it stands (the
  /// pill, then how many KOS there are), and chat and the gear at the right.
  private var header: some View {
    HStack(alignment: .center, spacing: 12) {
      KOSFace(size: 40, mood: faceMood, look: model.face)
      VStack(alignment: .leading, spacing: 4) {
        Text("KOS for Mac").font(.kos(.body, .semibold)).foregroundStyle(Theme.text).lineLimit(1)
        HStack(spacing: 8) {
          headPill
          if model.pausedHere {
            Button("End pause") { model.actions.setPausedHere(false) }.buttonStyle(KOSButtonStyle(.secondary, small: true)).transition(.opacity)
          } else if model.kos.count > 1 {
            Text("\(model.kos.count) KOS").font(.system(size: KOSType.small.rawValue, design: .monospaced)).foregroundStyle(Theme.muted)
              .transition(.opacity)
          }
        }
        .frame(minHeight: 22)
      }
      Spacer(minLength: 8)
      if model.page == .home {
        HStack(spacing: 2) {
          // Chat only once there is a KOS to talk to.
          if !model.kos.isEmpty {
            IconButton(symbol: "calendar", label: "Calendar") { model.actions.openCalendar(nil) }
              .transition(.opacity)
            IconButton(symbol: "bubble.left", label: "Chat with KOS", action: model.actions.openChat)
              .transition(.opacity)
          }
          IconButton(symbol: "gearshape", label: "Settings") { model.page = .settings }
            .transition(.opacity)
        }
        .padding(.trailing, -4)
      }
    }
  }

  /// How KOS looks in the header: at work in a session, asleep while the owner has it paused here, sagging when it cannot be reached.
  private var faceMood: BlobMood {
    if model.pausedHere { return .asleep }
    if let session = model.session { return session.paused ? .idle : .working }
    return BlobMood(link: model.overall)
  }

  /// The head says what the card of the KOS it shows says, or that a session has this Mac: the Chrome popup's words.
  private var headPill: some View {
    let (word, tone): (String, Pill.Tone) =
      if model.pausedHere || model.session?.paused == true { ("Paused", .warn) }
      else if model.session != nil { ("Working", .accent) }
      else if let best = model.headKOS.map({ LinkWords($0.link, host: $0.host) }) { (best.word, best.tone) }
      else { ("Not paired", .muted) }
    return Pill(word, tone: tone, dot: true).id(word).transition(.opacity)
  }

  // MARK: Session

  private func sessionCard(_ session: SessionSummary) -> some View {
    Card {
      HStack(spacing: 10) {
        Dot(session.paused ? Theme.warn : Theme.accent, size: 8)
        Text(session.paused ? "Paused, you have control" : "KOS is using this Mac")
          .font(.kos(.dense, .semibold)).foregroundStyle(Theme.text)
        Spacer()
        TimelineView(.periodic(from: .now, by: 15)) { context in
          Text(minutesLeft(until: session.until, now: context.date)).font(.kos(.small)).foregroundStyle(Theme.muted).monospacedDigit()
        }
      }
      Text("“\(session.task)”").font(.kos(.control)).foregroundStyle(Theme.text).lineLimit(2)
      HStack(spacing: 4) {
        Text("Asked from").font(.kos(.detail)).foregroundStyle(Theme.muted)
        if let chat = session.chat {
          KOSLink(session.requester, to: chat)
        } else {
          Text(session.requester).font(.kos(.detail, .medium)).foregroundStyle(Theme.text)
        }
        if let kos = session.kos {
          Text("on \(kos)").font(.kos(.detail)).foregroundStyle(Theme.muted).lineLimit(1).truncationMode(.middle)
        }
      }
      HStack {
        Spacer()
        if session.paused {
          Button("Hand back", action: model.actions.resume).buttonStyle(KOSButtonStyle(.secondary))
        } else {
          Button("Take over", action: model.actions.pause).buttonStyle(KOSButtonStyle(.secondary))
        }
        Button("Stop", action: model.actions.stop).buttonStyle(KOSButtonStyle(.danger))
      }
    }
  }

  // MARK: Update

  /// KOS's word on this app's build, as the keychain's card says a problem: what it is, a cross to put it away, and the command when there is one.
  private func updateCard(_ notice: UpdateNotice, _ words: UpdateWords) -> some View {
    Card {
      HStack(alignment: .top, spacing: 12) {
        Tile(words.symbol, tint: words.working ? Theme.accent : Theme.warn)
        RowText(words.title, words.detail)
        if !words.working {
          IconButton(symbol: "xmark", label: "Dismiss", action: model.actions.dismissUpdate)
        }
      }
      if let command = notice.command {
        CommandBox(command, copied: model.commandCopied) { model.actions.copyCommand(command) }
      }
    }
  }

  /// A turn later: the form is put on the page in this one, and has nowhere to scroll to yet.
  private func showForm(_ scroller: ScrollViewProxy, at anchor: UnitPoint? = .top) {
    DispatchQueue.main.async { withAnimation(Self.motion) { scroller.scrollTo(Self.pairingForm, anchor: anchor) } }
  }

  // MARK: KOS

  /// Every KOS this Mac is paired with, a card each, and the way to add one.
  ///
  /// Each is its own line, keys and trust: one at home can start sessions
  /// through its approvals while one at work asks here every time. The Mac
  /// has one screen, so while one KOS has a session the others hear it is busy.
  private var kosSection: some View {
    KOSSection(model.kos.count > 1 ? "KOS · \(model.kos.count)" : "KOS") {
      if !model.pairing && model.keychainProblem == nil {
        Button {
          model.addKOS()
        } label: {
          // The Chrome popup's: the kit's plus, then the words.
          HStack(spacing: 5) {
            Image(systemName: "plus").font(.system(size: 9.5, weight: .bold)).accessibilityHidden(true)
            Text("Add a KOS")
          }
        }
        .buttonStyle(KOSButtonStyle(.ghost, small: true))
        .disabled(model.busy)
        .transition(.opacity)
      }
    } content: {
      if let problem = model.keychainProblem {
        keychainCard(problem).transition(.opacity)
      } else {
        ForEach(model.kos) { entry in
          KOSCard(model: model, entry: entry, open: opened(entry), menu: Binding(get: { menu == entry.id }, set: { menu = $0 ? entry.id : nil }))
            .transition(.opacity.combined(with: .scale(scale: 0.98, anchor: .top)))
        }
        if model.pairing {
          Card { PairForm(model: model) }.id(Self.pairingForm).transition(.opacity.combined(with: .scale(scale: 0.98, anchor: .top)))
        }
      }
    }
  }

  /// What a KOS's card has open: the pairing form is the model's, one for all of them.
  private func opened(_ entry: KOSEntry) -> Binding<CardOpen> {
    Binding {
      var shown = open[entry.id] ?? CardOpen()
      if model.again?.id == entry.id { shown.form = .pair }
      return shown
    } set: { next in
      let again = model.again?.id == entry.id
      if next.form == .pair, !again { model.pairAgain(entry) } else if next.form != .pair, again { model.endPairing() }
      open[entry.id] = CardOpen(form: next.form == .pair ? nil : next.form, question: next.question)
    }
  }

  /// The pairing is there but the Keychain would not hand it over: a rebuilt app asks again.
  private func keychainCard(_ problem: String) -> some View {
    Card {
      HStack(alignment: .top, spacing: 12) {
        Tile("key.slash", tint: Theme.warn)
        RowText("Can't read the pairings", "\(problem) If macOS asks whether KOS for Mac may use its Keychain item, choose Always Allow. The pairings are still there.")
      }
      HStack {
        Spacer()
        Button("Try again", action: model.actions.retryKeychain).buttonStyle(KOSButtonStyle(.primary))
      }
    }
  }

  // MARK: Permissions

  /// Asked for until both are granted; then one line, opening into a drawer to manage them.
  ///
  /// What opens fades in where it will sit, and what closes fades where it
  /// was, inside its card: slid, it passed over the rows around it on its
  /// way, and the card's own height is the motion anyway.
  private var permissionsCard: some View {
    Card {
      if model.allGranted {
        DrawerRow(
          icon: "lock", tint: Theme.ok, title: "macOS permissions", detail: "All allowed", open: permissionsOpen, toggle: { permissionsOpen.toggle() })
      }
      if !model.allGranted || permissionsOpen {
        VStack(alignment: .leading, spacing: 10) {
          if model.allGranted { Hairline() }
          grantRow(.screen)
          Hairline()
          grantRow(.input)
          if model.needsRestart {
            restartNotice.transition(Self.inPlace)
          }
        }
        .transition(Self.inPlace)
      }
    }
    .clipped()
  }

  /// Appearing after the card has made room, leaving before it closes, never sliding.
  static let inPlace = AnyTransition.asymmetric(
    insertion: .opacity.animation(.easeOut(duration: 0.2).delay(0.1)),
    removal: .opacity.animation(.easeIn(duration: 0.1)))

  private var restartNotice: some View {
    Card(tone: Theme.warn, wash: true, padding: EdgeInsets(top: 10, leading: 10, bottom: 10, trailing: 10)) {
      HStack(spacing: 10) {
        Image(systemName: "arrow.clockwise").font(.kos(.detail, .semibold)).foregroundStyle(Theme.warn)
        Text("Switched Screen Recording on? macOS applies it when KOS for Mac starts again.")
          .font(.kos(.small)).foregroundStyle(Theme.muted).fixedSize(horizontal: false, vertical: true)
        Spacer(minLength: 8)
        Button("Restart", action: model.actions.restart).buttonStyle(KOSButtonStyle(.secondary))
      }
    }
  }

  private func grantRow(_ grant: Grant) -> some View {
    let granted = model.granted(grant)
    return HStack(spacing: 12) {
      Tile(grant.icon, tint: granted ? Theme.ok : Theme.accent)
      RowText(grant.title, grant.detail)
      Spacer(minLength: 8)
      if granted {
        // Turning one off is as easy as turning it on: its switch, one click away.
        VStack(alignment: .trailing, spacing: 4) {
          Pill("On", tone: .ok)
          KOSLink("System Settings", to: grant.settings, size: KOSType.tiny.rawValue)
        }
      } else {
        Button(model.asked.contains(grant) ? "Open Settings" : "Grant") { model.actions.grant(grant) }
          .buttonStyle(KOSButtonStyle(.primary))
      }
    }
  }

  // MARK: On this Mac

  /// The hidden apps in a line: the first few by name, then how many more.
  private var hiddenSummary: String {
    let names = (model.hidden.filter(\.installed) + model.hidden.filter { !$0.installed }).map(\.name)
    switch names.count {
    case 0: return "None yet"
    case 1: return names[0]
    case 2: return "\(names[0]) and \(names[1])"
    default: return "\(names[0]), \(names[1]) and \(names.count - 2) more"
    }
  }

  private var macCard: some View {
    Card {
      SwitchRow(
        "Pause KOS on this Mac", model.pausedHere ? "Nothing starts here. Chat still works." : nil, isOn: model.pausedHere, set: model.actions.setPausedHere)
      if let problem = model.pauseProblem {
        Text(problem).font(.kos(.small)).foregroundStyle(Theme.warn).fixedSize(horizontal: false, vertical: true)
      }
      Hairline()
      DrawerRow(
        icon: "eye.slash", tint: Theme.accent, title: "Hidden from KOS", detail: hiddenSummary, open: hiddenOpen, toggle: { hiddenOpen.toggle() })
      if let problem = model.rulesProblem {
        Text(problem).font(.kos(.small)).foregroundStyle(Theme.warn).fixedSize(horizontal: false, vertical: true)
      }
      if hiddenOpen {
        VStack(alignment: .leading, spacing: 8) {
          FlowRow(spacing: 6) {
            ForEach(model.hidden.filter(\.installed)) { app in
              AppChip(app: app) { model.actions.unhide(app.id) }
            }
          }
          let absent = model.hidden.filter { !$0.installed }.map(\.name)
          if !absent.isEmpty {
            Text("Also hidden if installed: \(absent.joined(separator: ", ")).")
              .font(.kos(.tiny)).foregroundStyle(Theme.muted).fixedSize(horizontal: false, vertical: true)
          }
          HStack {
            Spacer()
            AddAppButton(apps: model.pickable) { model.actions.hide($0) }
          }
        }
        .transition(Self.inPlace)
      }
      Hairline()
      HStack(spacing: 8) {
        Image(systemName: "hand.raised").font(.kos(.detail)).foregroundStyle(Theme.faint).accessibilityHidden(true)
        KOSLink("How this keeps your Mac safe", to: HomeModel.safety, size: KOSType.small.rawValue)
      }
    }
  }
}

private struct PageHeight: PreferenceKey {
  static let defaultValue: CGFloat = 0
  static func reduce(value: inout CGFloat, nextValue: () -> CGFloat) {
    value = max(value, nextValue())
  }
}

private struct ViewHeight: PreferenceKey {
  static let defaultValue: CGFloat = 0
  static func reduce(value: inout CGFloat, nextValue: () -> CGFloat) {
    value = max(value, nextValue())
  }
}
