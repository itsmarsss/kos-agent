import DeviceCore
import DeviceKit
import PhoneCore
import SwiftUI

/// The box: one, the screen's gutters wide, as KOS for Mac's and the dashboard's are. The words at its full width,
/// growing to a limit and then scrolling, over one row of controls: attach, the chat's mode, whether the words were
/// heard, and at the end the controls `ComposerControls` gives it: the microphone alone while the box is empty, Send
/// beside it with something to send, and Stop before both, in a place no other control has, while KOS works.
///
/// At rest it is that row alone, the hint standing in it (`ComposerLayout`), and the box opens upward for the words.
/// What went wrong stands just over the box, on its words' edge.
struct Composer: View {
  @ObservedObject var chat: ChatModel
  @ObservedObject var voice: VoiceModel
  @ObservedObject var tray: AttachmentTray
  @FocusState private var typing: Bool
  @State private var picking: Picking.Source?
  @State private var modeSheet: Bool
  /// Counts the times words were put in an empty box, as those given back are. The field counts its lines by the
  /// width it last stood at, which was the row's, and so would keep a line too many: a new one is drawn for them.
  @State private var given = 0
  /// When the cross was last pressed: the microphone takes its place, and the second tap of two is not for it.
  @State private var cancelled = Date.distantPast
  @Environment(\.accessibilityReduceMotion) private var still
  @Environment(\.verticalSizeClass) private var height

  init(chat: ChatModel, voice: VoiceModel, tray: AttachmentTray, modeSheet: Bool = false) {
    self.chat = chat
    self.voice = voice
    self.tray = tray
    _modeSheet = State(initialValue: modeSheet)
  }

  /// The thread's own gutter, so the box ends where the bubbles do.
  static let gutter: CGFloat = 16
  /// From the box's edge to its words, and to the plus's own left edge.
  static let inset: CGFloat = 14
  /// The room over the thread's foot where its lines fade out under the box.
  static let fade: CGFloat = 12
  /// How large a control is drawn, the chips' height; pressed, it is `RoundFace.reach`.
  static var drawn: CGFloat { ChipSize.thumb.height }

  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      if let notice {
        Text(notice.words)
          .font(.kos(.detail))
          .foregroundStyle(notice.tone)
          .fixedSize(horizontal: false, vertical: true)
          .padding(.horizontal, Self.inset)
          .transition(.opacity)
      }
      box
    }
    .padding(.horizontal, Self.gutter)
    .padding(.top, notice == nil ? 0 : 4)
    .padding(.bottom, 8)
    .background(Theme.bg)
    .overlay(alignment: .top) {
      LinearGradient(colors: [Theme.bg.opacity(0), Theme.bg], startPoint: .top, endPoint: .bottom)
        .frame(height: Self.fade)
        .offset(y: -Self.fade)
        .allowsHitTesting(false)
    }
    .animation(still ? nil : Theme.spring, value: notice?.words)
    .modifier(Picking(source: $picking, tray: tray))
    .sheet(isPresented: $modeSheet) { ModeSheet(chat: chat) }
  }

  /// What the box has to say for itself: the worst of it alone.
  private var notice: (words: String, tone: Color)? {
    if let error = chat.error { return (error, Theme.danger) }
    if let note = tray.note { return (note, Theme.warn) }
    if let note = voice.note { return (note, Theme.muted) }
    if case .unavailable(let why) = voice.state { return (why, Theme.muted) }
    return nil
  }

  // MARK: The box

  private var box: some View {
    let shape = RoundedRectangle(cornerRadius: Theme.radiusLg, style: .continuous)
    return VStack(alignment: .leading, spacing: 0) {
      if !tray.files.isEmpty {
        AttachmentStrip(files: tray.files, remove: tray.remove)
          .padding(.horizontal, Self.inset)
          .transition(.opacity)
      }
      ComposerLayout(open: open, inset: Self.inset, line: KOSType.body.scaled, end: RoundFace.reach * CGFloat(controls.thumb.count)) {
        words
        HStack(spacing: 0) {
          attach
          ComposerChips(
            mode: chat.mode, modeOpen: modeSheet, mark: hearing ? .listening(on: voice.state == .listening) : chat.draftHeard ? .heard : .typed,
            size: .thumb, caret: false, cycle: { chat.cycleMode() }, menu: { modeSheet = true })
        }
        HStack(spacing: 0) {
          ForEach(controls.thumb.compactMap { $0 }) { place in
            control(place).disabled(!place.enabled).transition(Self.swap)
          }
        }
      }
      .padding(EdgeInsets(top: 2, leading: 0, bottom: 2, trailing: 2))
    }
    // Shrinking, the box cuts what it no longer holds.
    .clipShape(shape)
    .background {
      // Anywhere in the box that is no control is the field.
      shape.fill(Theme.panel).onTapGesture { typing = true }.accessibilityHidden(true)
    }
    .overlay(shape.strokeBorder(typing ? Theme.accent.opacity(0.6) : Theme.line).allowsHitTesting(false))
    .disabled(!chat.usable)
    .animation(still ? nil : Theme.spring, value: open)
    .onChange(of: open) { _, now in if now, !typing { given += 1 } }
    .animation(still ? nil : Theme.spring, value: voice.state)
    .animation(still ? nil : Theme.spring, value: chat.stoppable)
    .animation(still ? nil : Theme.spring, value: tray.files)
    // It rides the keyboard as one, while what is in it moves on its own spring.
    .geometryGroup()
  }

  private var controls: ComposerControls { ComposerControls(chat: chat, voice: voice, files: !tray.files.isEmpty) }
  private var hearing: Bool { voice.hearing }
  /// The words have a line of their own: while there are any, or the owner is about to type or speak them.
  private var open: Bool { typing || hearing || !chat.draft.isEmpty || !tray.files.isEmpty }

  /// What is typed, or, listening, what is heard in its place.
  private var words: some View {
    ZStack(alignment: .topLeading) {
      if hearing {
        Text(voice.words.isEmpty ? (voice.state == .asking ? "Asking to listen…" : "Listening…") : voice.words)
          .foregroundStyle(voice.words.isEmpty ? Theme.muted : Theme.text)
          .lineLimit(limit)
          .truncationMode(.head)
          .frame(maxWidth: .infinity, alignment: .leading)
          .accessibilityLabel(voice.words.isEmpty ? "Listening" : "Heard: \(voice.words)")
          .transition(Self.swap)
      } else {
        TextField("", text: $chat.draft, axis: .vertical)
          .textFieldStyle(.plain)
          .lineLimit(1...limit)
          .focused($typing)
          .id(given)
          .submitLabel(.send)
          .onSubmit(sendDraft)
          .overlay(alignment: .leading) {
            if chat.draft.isEmpty {
              // At rest over a turn there is less of the row: a word of it, or none.
              ViewThatFits(in: .horizontal) {
                Text("Message KOS")
                Text("Message")
                Color.clear.frame(width: 0, height: 0)
              }
              .foregroundStyle(Theme.faint)
              .lineLimit(1)
              .allowsHitTesting(false)
              .accessibilityHidden(true)
              // Shown where the box comes to rest, not on its way there past the chip.
              .id(open)
              .transition(.asymmetric(insertion: .opacity.animation(.easeOut(duration: 0.14).delay(0.1)), removal: .identity))
            }
          }
          .accessibilityLabel("Message KOS")
          .transition(Self.swap)
      }
    }
    .font(.kos(.body))
  }

  /// One takes the other's place: what leaves goes at once, never over what comes.
  private static let swap = AnyTransition.asymmetric(insertion: .opacity, removal: .identity)

  /// How many lines show before the words scroll: fewer where the screen is short, or the words large, and fewest with
  /// the largest over the keyboard, where more would push the chat's head off the screen.
  private var limit: Int {
    if height == .compact || (typing && KOSType.body.scaled > 30) { return 2 }
    return KOSType.body.scaled > 22 ? 4 : 6
  }

  // MARK: The controls

  private var attach: some View {
    Menu {
      Button { picking = .photos } label: { Label("Photo Library", systemImage: "photo.on.rectangle") }
      Button { picking = .files } label: { Label("Choose File", systemImage: "folder") }
    } label: {
      // A menu's label is not told the menu is off.
      RoundFace(symbol: "plus", kind: .bare, size: Self.drawn).disabled(tray.full || hearing || !chat.usable)
    }
    .menuStyle(.button)
    .buttonStyle(RoundButton.Pressed())
    .menuIndicator(.hidden)
    .fixedSize()
    .disabled(tray.full || hearing)
    .accessibilityLabel("Attach")
    .accessibilityHint("A photo or a file to send with your words")
  }

  @ViewBuilder
  private func control(_ place: ComposerControls.Place) -> some View {
    switch place.control {
    case .cancel:
      RoundButton(symbol: "xmark", label: "Cancel", kind: .bare, size: Self.drawn) {
        voice.cancel()
        cancelled = Date()
      }
    case .stop:
      Button(action: chat.stop) { RoundFace(symbol: "stop.fill", kind: .danger, size: Self.drawn) }
        .buttonStyle(RoundButton.Pressed())
        .accessibilityLabel(chat.stopDown ? "Stopping KOS" : "Stop KOS")
        .accessibilityHint("Ends what KOS is doing for this chat")
    case .send:
      RoundButton(symbol: "arrow.up", label: hearing ? "Send what I said" : "Send", kind: .primary, size: Self.drawn) {
        if hearing { voice.press() } else { sendDraft() }
      }
    // The Mac's alone.
    case .handsFree, .mute: EmptyView()
    case .talk:
      RoundButton(symbol: "mic.fill", label: "Talk to KOS", kind: place.leads ? .primary : .bare, size: Self.drawn) {
        guard Settle.counts(since: cancelled, now: Date()) else { return }
        typing = false
        voice.press()
      }
      .accessibilityHint("Listens, and sends when you pause")
    }
  }

  private func sendDraft() {
    if chat.usable { chat.sendDraft(files: tray.files.map(\.name)) }
  }
}

/// The box's three parts, in the order they are read: the words, the controls that lead the row, and those that end
/// it. Open, the words have the box's width over the row. At rest they stand in the row, between the controls. Where
/// the text is so large that the hint has no room beside the microphone alone, they keep a line of their own; that is
/// settled by the microphone, not by what stands there now, so KOS starting to work never changes the box's height.
/// The end has its room first and the lead fits what is left.
struct ComposerLayout: Layout {
  let open: Bool
  let inset: CGFloat
  /// The words' size: the room the hint needs, and the air under the last line, go by it.
  let line: CGFloat
  /// The width of every place at the end of the row, Stop's too while it is empty: the lead never comes into it.
  let end: CGFloat

  /// From the lead's last chip to the hint in the row.
  private static let gap: CGFloat = 10
  private static let top: CGFloat = 10
  private var between: CGFloat { line * 0.2 }

  private struct Parts {
    let lead: CGSize
    let end: CGSize
    let words: CGSize
    let inRow: Bool
    var row: CGFloat { max(lead.height, end.height) }
  }

  private func parts(_ width: CGFloat, _ views: Subviews) -> Parts {
    let end = views[2].sizeThatFits(.unspecified)
    let lead = views[1].sizeThatFits(ProposedViewSize(width: max(0, width - self.end), height: nil))
    let whole = views[1].sizeThatFits(.unspecified).width
    let inRow = !open && width - whole - RoundFace.reach - Self.gap >= line * 6.5
    let left = max(0, width - lead.width - end.width - Self.gap)
    let words = views[0].sizeThatFits(ProposedViewSize(width: inRow ? left : max(0, width - inset * 2), height: nil))
    return Parts(lead: lead, end: end, words: words, inRow: inRow)
  }

  func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
    let width = proposal.replacingUnspecifiedDimensions(by: CGSize(width: 320, height: 0)).width
    let parts = parts(width, subviews)
    return CGSize(width: width, height: parts.inRow ? max(parts.row, parts.words.height) : Self.top + parts.words.height + between + parts.row)
  }

  func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
    let parts = parts(bounds.width, subviews)
    let middle = bounds.maxY - parts.row / 2
    let words = parts.inRow
      ? CGPoint(x: bounds.minX + parts.lead.width + Self.gap, y: middle - parts.words.height / 2)
      : CGPoint(x: bounds.minX + inset, y: bounds.minY + Self.top)
    subviews[0].place(at: words, proposal: ProposedViewSize(parts.words))
    subviews[1].place(at: CGPoint(x: bounds.minX, y: middle), anchor: .leading, proposal: ProposedViewSize(width: bounds.width - end, height: nil))
    subviews[2].place(at: CGPoint(x: bounds.maxX, y: middle), anchor: .trailing, proposal: .unspecified)
  }
}

/// A round button of one symbol, 44 points to the thumb whatever it is drawn at: the accent's for the one thing to do,
/// a quiet one beside it, bare inside a box of its own, the danger's to stop.
struct RoundButton: View {
  enum Kind { case primary, secondary, bare, danger }

  let symbol: String
  let label: String
  var kind: Kind = .secondary
  var size: CGFloat = RoundFace.reach
  let action: () -> Void

  var body: some View {
    Button(action: action) {
      RoundFace(symbol: symbol, kind: kind, size: size)
    }
    .buttonStyle(Pressed())
    .accessibilityLabel(label)
  }

  /// A touch smaller pressed, as every control is.
  struct Pressed: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
      configuration.label
        .scaleEffect(configuration.isPressed ? 0.94 : 1)
        .animation(Theme.press, value: configuration.isPressed)
    }
  }
}

/// What a round button looks like, for a button and for a menu's label alike, so both share one size and one edge.
struct RoundFace: View {
  let symbol: String
  var kind: RoundButton.Kind = .secondary
  var size: CGFloat = RoundFace.reach
  @Environment(\.isEnabled) private var enabled

  /// The least a thumb presses.
  static let reach: CGFloat = 44

  var body: some View {
    Image(systemName: symbol)
      .font(.system(size: size * (kind == .secondary ? 0.4 : 0.47), weight: .semibold))
      .contentTransition(.symbolEffect(.replace))
      .foregroundStyle(ink)
      .frame(width: size, height: size)
      .background(fill, in: Circle())
      .overlay(Circle().strokeBorder(kind == .secondary ? Theme.line : .clear))
      .opacity(enabled || kind == .primary ? 1 : 0.45)
      .frame(width: max(size, Self.reach), height: max(size, Self.reach))
      .contentShape(Rectangle())
  }

  private var ink: Color {
    switch kind {
    case .primary: enabled ? Theme.onAccent : Theme.faint
    case .secondary, .bare: Theme.muted
    case .danger: Theme.danger
    }
  }

  private var fill: Color {
    switch kind {
    case .primary: enabled ? Theme.accent : Theme.line
    case .secondary: Theme.panel
    case .bare: .clear
    case .danger: Theme.danger.opacity(Theme.tint)
    }
  }
}

/// The mode chip's sheet: the shared menu under a head, as tall as it needs, as RowSheet stops at its content.
struct ModeSheet: View {
  @ObservedObject var chat: ChatModel
  @Environment(\.dismiss) private var dismiss
  @State private var fit: CGFloat = 0

  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 0) {
        HStack {
          Text("This chat's mode").font(.kos(.title, .semibold)).foregroundStyle(Theme.text)
          Spacer()
          Button("Done") { dismiss() }.buttonStyle(.plain).font(.kos(.body, .semibold)).foregroundStyle(Theme.accent)
        }
        .padding(.top, 20)
        .padding(.bottom, 12)
        ModeMenu(mode: chat.mode) { mode in
          // Going into Auto leaves the sheet up, where how long it lasts now shows; Ask, or a span picked, is done with.
          let stays = mode.mode == .auto && mode.until == chat.mode.until
          chat.choose(mode)
          if !stays { dismiss() }
        }
        .padding(.bottom, 20)
      }
      .padding(.horizontal, Theme.gutter)
      .background(GeometryReader { box in Color.clear.preference(key: FitHeight.self, value: box.size.height) })
    }
    .scrollBounceBehavior(.basedOnSize)
    .background(Theme.bg)
    .onPreferenceChange(FitHeight.self) { fit = $0 }
    .presentationDetents(fit > 0 ? [.height(fit), .large] : [.medium, .large])
    .presentationDragIndicator(.visible)
  }
}
