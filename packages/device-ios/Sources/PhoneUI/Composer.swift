import DeviceCore
import DeviceKit
import PhoneCore
import SwiftUI

/// The box: one, the screen's gutters wide, as KOS for Mac's and the dashboard's are. The words at its full width,
/// growing to a limit and then scrolling, over one row of controls: attach, the chat's mode, whether the words were
/// heard, and at the end the microphone and the one thing to do. That is talk while the box is empty, send with
/// something to send, and stop while KOS works.
///
/// At rest it is that row alone, the hint standing in it (`ComposerLayout`): the box opens upward for the words and no
/// control moves. What went wrong stands just over the box, on its words' edge.
struct Composer: View {
  @ObservedObject var chat: ChatModel
  @ObservedObject var voice: VoiceModel
  @ObservedObject var tray: AttachmentTray
  @FocusState private var typing: Bool
  @State private var picking: Picking.Source?
  @State private var modeSheet: Bool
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
          .padding(.top, 4)
          .padding(.horizontal, Self.inset)
          .transition(.opacity)
      }
      ComposerLayout(open: open, inset: Self.inset, line: KOSType.body.scaled) {
        words
        HStack(spacing: 0) {
          attach
          ModeChip(mode: chat.mode, open: modeSheet, size: .thumb, caret: false, cycle: { chat.cycleMode() }, menu: { modeSheet = true })
          // Where the words come from: heard now, or in the box since.
          if hearing {
            ListeningBars(on: voice.state == .listening, compact: true).padding(.leading, 10).transition(.opacity)
          } else if chat.draftHeard {
            HeardChip(size: .thumb).padding(.leading, 8).transition(.opacity)
          }
        }
        HStack(spacing: 0) {
          beside
          main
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
    .animation(still ? nil : Theme.spring, value: voice.state)
    .animation(still ? nil : Theme.spring, value: chat.busy)
    .animation(still ? nil : Theme.spring, value: tray.files)
    // It rides the keyboard as one, while what is in it moves on its own spring.
    .geometryGroup()
  }

  private var hearing: Bool { voice.active }
  private var hasDraft: Bool { !chat.draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || !tray.files.isEmpty }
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
          .submitLabel(.send)
          .onSubmit(sendDraft)
          .overlay(alignment: .leading) {
            if chat.draft.isEmpty {
              Text(voice.muted ? "Muted" : "Message KOS")
                .foregroundStyle(Theme.faint)
                .lineLimit(1)
                .allowsHitTesting(false)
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

  /// Beside the one thing to do: the cross that drops what was heard; Stop, where the end is Send's; the microphone.
  @ViewBuilder
  private var beside: some View {
    if hearing {
      RoundButton(symbol: "xmark", label: "Cancel", kind: .bare, size: Self.drawn) { voice.cancel() }
    }
    if chat.busy && (hearing || hasDraft) {
      stop
    } else if !hearing && (chat.busy || hasDraft) {
      microphone(.bare)
    }
  }

  @ViewBuilder
  private var main: some View {
    if hearing {
      RoundButton(symbol: "arrow.up", label: "Send what I said", kind: .primary, size: Self.drawn) { voice.press() }
        .accessibilityHint("Sends what was heard")
        .disabled(!voice.listening)
    } else if hasDraft {
      RoundButton(symbol: "arrow.up", label: "Send", kind: .primary, size: Self.drawn, action: sendDraft)
    } else if chat.busy {
      stop
    } else {
      microphone(.primary)
    }
  }

  private var stop: some View {
    RoundButton(symbol: "stop.fill", label: chat.stopDown ? "Stopping KOS" : "Stop KOS", kind: .danger, size: Self.drawn, action: chat.stop)
      .accessibilityHint("Ends the turn KOS is running")
      .disabled(chat.stopDown)
  }

  /// Talk, or, muted, open it again.
  private func microphone(_ kind: RoundButton.Kind) -> some View {
    RoundButton(symbol: voice.muted ? voice.mic.symbol : "mic.fill", label: voice.muted ? "Unmute" : "Talk to KOS", kind: voice.muted ? .danger : kind, size: Self.drawn) {
      typing = false
      if voice.muted { voice.unmute() } else { voice.press() }
    }
    .accessibilityHint(voice.muted ? "" : "Listens, and sends when you pause")
  }

  private func sendDraft() {
    if chat.usable { chat.sendDraft(files: tray.files.map(\.name)) }
  }
}

/// The box's three parts, in the order they are read: the words, the controls that lead the row, and those that end
/// it. Open, the words have the box's width over the row. At rest they stand in the row, between the controls, which
/// are in the same place either way; where that leaves no room for the hint, they keep a line of their own.
struct ComposerLayout: Layout {
  let open: Bool
  let inset: CGFloat
  /// The words' size: the room the hint needs, and the air under the last line, go by it.
  let line: CGFloat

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
    let lead = views[1].sizeThatFits(ProposedViewSize(width: max(0, width - end.width), height: nil))
    let left = width - lead.width - end.width - Self.gap
    let inRow = !open && left >= line * 6.5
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
    subviews[1].place(at: CGPoint(x: bounds.minX, y: middle), anchor: .leading, proposal: ProposedViewSize(width: bounds.width - parts.end.width, height: nil))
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
