import DeviceCore
import DeviceKit
import PhoneCore
import SwiftUI

/// The box: one, the screen's gutters wide, drawn from `ComposerControls` as KOS for Mac's is. With nothing in it, one
/// line: the plus, Auto's time while it is on, the hint, and the microphone, Stop before it while KOS works. With
/// words, or listening, it opens upward: the words at its full width, growing to a limit and then scrolling, over the
/// row of controls. What went wrong stands just over the box, on its words' edge.
struct Composer: View {
  @ObservedObject var chat: ChatModel
  @ObservedObject var voice: VoiceModel
  @ObservedObject var tray: AttachmentTray
  @FocusState private var typing: Bool
  @State private var picking: Picking.Source?
  @State private var menu: Bool
  /// How wide the box is.
  @State private var across: CGFloat = 0
  /// How wide Auto's time is, and the word that KOS is out of reach.
  @State private var timed: CGFloat = 0
  /// Which of the controls came into another's place, and when.
  @State private var came = Newcomers()
  @Environment(\.accessibilityReduceMotion) private var still
  @Environment(\.verticalSizeClass) private var height

  init(chat: ChatModel, voice: VoiceModel, tray: AttachmentTray, menu: Bool = false) {
    self.chat = chat
    self.voice = voice
    self.tray = tray
    _menu = State(initialValue: menu)
  }

  /// The thread's own gutter, so the box ends where the bubbles do.
  static let gutter: CGFloat = 16
  /// From the box's edge to its words, and to the plus's own left edge.
  static let inset: CGFloat = 14
  /// The room over the thread's foot where its lines fade out under the box.
  static let fade: CGFloat = 12
  /// Round ends on one line, and the same corners open. Circular: continuous ones overshoot at half the height.
  static let radius: CGFloat = RoundFace.reach / 2 + 2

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
    .padding(.bottom, TabBar.air)
    .background(Theme.bg)
    .overlay(alignment: .top) {
      LinearGradient(colors: [Theme.bg.opacity(0), Theme.bg], startPoint: .top, endPoint: .bottom)
        .frame(height: Self.fade)
        .offset(y: -Self.fade)
        .allowsHitTesting(false)
    }
    .animation(still ? nil : Theme.spring, value: notice?.words)
    .modifier(Picking(source: $picking, tray: tray))
    .sheet(isPresented: $menu) { MenuSheet(chat: chat) }
  }

  /// What the box has to say for itself: the worst of it alone.
  private var notice: (words: String, tone: Color)? {
    if let error = chat.error { return (error, Theme.muted) }
    if let note = tray.note { return (note, Theme.warn) }
    if let note = voice.note { return (note, Theme.muted) }
    if case .unavailable(let why) = voice.state { return (why, Theme.muted) }
    return nil
  }

  // MARK: The box

  private var box: some View {
    let shape = RoundedRectangle(cornerRadius: Self.radius, style: .circular)
    return VStack(alignment: .leading, spacing: 0) {
      EditingLine(chat: chat, reach: RoundFace.reach)
        // On the words' own edge, 2 in from the field's.
        .padding(.leading, Self.inset + 2)
        .padding(.trailing, Self.inset)
        .padding(.top, 10)
        // The words' own air is over them already.
        .padding(.bottom, chat.editing == nil ? 0 : -6)
      if !tray.files.isEmpty {
        AttachmentStrip(files: tray.files, remove: tray.remove)
          .padding(.horizontal, Self.inset)
          .padding(.top, 4)
          .transition(.opacity)
      }
      ComposerLayout(open: open, inset: Self.inset, line: KOSType.body.scaled) {
        words
        ComposerLead(controls.row, came: came, chat: chat, voice: voice, size: .thumb, open: menu, menu: { menu = true }) { plus }
        ComposerEnd(controls.row, came: came, chat: chat, voice: voice, files: !tray.files.isEmpty, size: .thumb, listen: listen, send: sendDraft)
        if chat.draft.isEmpty, !hearing { hint }
      }
      .padding(2)
    }
    // Shrinking, the box cuts what it no longer holds.
    .clipShape(shape)
    .background {
      // Anywhere in the box that is no control is the field.
      shape.fill(Theme.panel).onTapGesture(perform: type).accessibilityHidden(true)
    }
    .overlay(shape.strokeBorder(typing ? Theme.accent.opacity(0.6) : Theme.line).allowsHitTesting(false))
    .animation(still ? nil : Theme.spring, value: controls.row)
    .onChange(of: controls.row, initial: true) { _, row in came.stand(row) }
    .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { across = $0 }
    .background {
      ComposerChip(model: nil, mode: chat.mode, open: false, brief: true, size: .thumb) {}.fixedSize().onGeometryChange(for: CGFloat.self) { $0.size.width } action: { timed = $0 }
        .hidden()
    }
    .animation(still ? nil : Theme.spring, value: tray.files)
    .animation(still ? nil : Theme.spring, value: chat.editing)
    .onChange(of: chat.toBox, type)
    // It rides the keyboard as one, while what is in it moves on its own spring.
    .geometryGroup()
  }

  private var controls: ComposerControls {
    // A line with no room for Auto's time has its bolt alone. Stop's place is kept while there is none, so the time does
    // not go as a turn begins.
    let ends = chat.usable || chat.stoppable ? 3.0 : 2
    let tight = across > 0 && across < ends * RoundFace.reach + timed + 6
    return ComposerControls(chat: chat, voice: voice, files: !tray.files.isEmpty, width: tight && chat.draft.isEmpty ? .tight : .phone)
  }
  private var hearing: Bool { voice.hearing }
  /// The words have a line of their own.
  private var open: Bool { controls.row.lines == 2 }
  /// What is in the box, with what is being heard after it.
  private var said: String { HeardBox.append.draft(voice.follows ? chat.draft : "", adding: voice.words) }

  /// What is typed, or, listening, what is heard in its place.
  private var words: some View {
    ZStack(alignment: .topLeading) {
      if hearing {
        Text(said.isEmpty ? (voice.state == .asking ? "Asking to listen…" : "Listening…") : said)
          .foregroundStyle(said.isEmpty ? Theme.muted : Theme.text)
          .lineLimit(limit)
          .truncationMode(.head)
          .frame(maxWidth: .infinity, alignment: .leading)
          .accessibilityLabel(voice.words.isEmpty ? "Listening" : "Heard: \(voice.words)")
          .contentShape(Rectangle())
          .onTapGesture(perform: type)
          .transition(Self.swap)
      }
      // Under what is heard it is there still, of no height, and keeps the keyboard: typing brings it back.
      TextField("", text: chat.box(with: voice), axis: .vertical)
        .textFieldStyle(.plain)
        .lineLimit(1...limit)
        .focused($typing)
        .submitLabel(.send)
        .onSubmit(sendDraft)
        .onKeyPress(.escape) {
          chat.endHearing(by: voice) ? .handled : .ignored
        }
        .accessibilityLabel("Message KOS")
        .accessibilityHint(chat.whyOff)
        .frame(height: hearing ? 0 : nil, alignment: .top)
        .opacity(hearing ? 0 : 1)
        .allowsHitTesting(!hearing)
        .accessibilityHidden(hearing)
    }
    .font(.kos(.body))
    .padding(.trailing, controls.row.mark ? HeardMarkButton.width(.thumb) : 0)
    .overlay(alignment: .topTrailing) {
      if controls.row.mark {
        // Centred on the first line and on the main button's middle, past the line's own height and end.
        HeardMarkButton(chat: chat, voice: voice, size: .thumb)
          .frame(height: KOSType.body.scaled * 1.2)
          .offset(x: Self.inset)
          .transition(.opacity)
      }
    }
  }

  /// What the empty box says, where its words begin. Less of the row is left over a turn: a word of it, or none.
  private var hint: some View {
    ViewThatFits(in: .horizontal) {
      Text(waiting ?? "Message KOS")
      if waiting == nil { Text("Message") }
      Color.clear.frame(width: 0, height: 0)
    }
    .font(.kos(.body))
    .foregroundStyle(Theme.faint)
    .lineLimit(1)
    .allowsHitTesting(false)
    .accessibilityHidden(true)
    // Shown where the box comes to rest, not on its way there past the chip.
    .id(open)
    .transition(.asymmetric(insertion: .opacity.animation(.easeOut(duration: 0.14).delay(0.1)), removal: .identity))
  }

  /// What the empty box says in place of its hint while the microphone is open for hands-free.
  private var waiting: String? {
    voice.waitingOpen ? (voice.reconnecting ? "Reconnecting…" : "Listening, or type") : nil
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

  /// What goes with the words; and on one line, whose row has no chip in Ask, the one menu.
  private var plus: some View {
    Menu {
      // A message being edited takes no more files.
      if chat.editing == nil {
        Button { picking = .photos } label: { Label("Photo Library", systemImage: "photo.on.rectangle") }.disabled(tray.full)
        Button { picking = .files } label: { Label("Choose File", systemImage: "folder") }.disabled(tray.full)
        if controls.row.left == [.plus] { Divider() }
      }
      if controls.row.left == [.plus] || chat.editing != nil {
        Button { menu = true } label: { Label("Mode and model", systemImage: "slider.horizontal.3") }.disabled(!chat.usable)
      }
    } label: {
      RoundFace(symbol: "plus", kind: .bare, size: ChipSize.thumb.round)
    }
    .menuStyle(.button)
    .buttonStyle(RoundButton.Pressed())
    .menuIndicator(.hidden)
    .fixedSize()
    .accessibilityLabel("Add")
  }

  /// The box touched, to type in it: what is being heard is taken for it first.
  private func type() {
    if hearing { chat.takeHeard(from: voice) }
    typing = true
  }

  private func listen() {
    typing = false
    voice.press()
  }

  private func sendDraft() {
    if controls.speaks { return voice.press() }
    // What hands-free hears stands over the box's own words: Return sends nothing the owner does not see.
    if !hearing, chat.usable { chat.sendDraft(files: tray.files.map(\.name)) }
  }
}

/// The box's parts, in the order they are read: the words, the controls that lead the row, those that end it, and in
/// an empty box the hint, where the words begin. Open, the words have the box's width over the row. At rest they stand
/// in the row, between the controls: the hint in the room there is, the field, empty then, as wide as it will be open,
/// for it counts its lines by the width it last stood at and would open a line too tall. Nothing
/// but words opens the box: not KOS starting to work, Auto, nor large text, whose hint gives way first.
/// The end has its room first and the lead fits what is left.
struct ComposerLayout: Layout {
  let open: Bool
  let inset: CGFloat
  /// The words' size: the air under the last line goes by it.
  let line: CGFloat

  /// From the lead's last chip to the hint in the row.
  static let gap: CGFloat = 10
  private static let top: CGFloat = 15
  /// Under the row, past its reach.
  private static let foot: CGFloat = 1
  private var between: CGFloat { 8 + line * 0.2 }

  private struct Parts {
    let lead: CGSize
    let end: CGSize
    let words: CGSize
    let hint: ProposedViewSize
    var row: CGFloat { max(lead.height, end.height) }
  }

  private func parts(_ width: CGFloat, _ views: Subviews) -> Parts {
    let end = views[2].sizeThatFits(.unspecified)
    let lead = views[1].sizeThatFits(ProposedViewSize(width: max(0, width - end.width), height: nil))
    let left = max(0, width - lead.width - end.width - Self.gap)
    let across = max(0, width - inset * 2)
    let words = views[0].sizeThatFits(ProposedViewSize(width: across, height: nil))
    return Parts(lead: lead, end: end, words: words, hint: ProposedViewSize(width: open ? across : left, height: nil))
  }

  func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
    let width = proposal.replacingUnspecifiedDimensions(by: CGSize(width: 320, height: 0)).width
    let parts = parts(width, subviews)
    return CGSize(width: width, height: open ? Self.top + parts.words.height + between + parts.row + Self.foot : max(parts.row, parts.words.height))
  }

  func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
    let parts = parts(bounds.width, subviews)
    let middle = open ? bounds.maxY - Self.foot - parts.row / 2 : bounds.midY
    let words = open
      ? CGPoint(x: bounds.minX + inset, y: bounds.minY + Self.top)
      : CGPoint(x: bounds.minX + parts.lead.width + Self.gap, y: middle - parts.words.height / 2)
    subviews[0].place(at: words, proposal: ProposedViewSize(parts.words))
    subviews[1].place(at: CGPoint(x: bounds.minX, y: middle), anchor: .leading, proposal: ProposedViewSize(width: bounds.width - parts.end.width, height: nil))
    subviews[2].place(at: CGPoint(x: bounds.maxX, y: middle), anchor: .trailing, proposal: .unspecified)
    if subviews.count > 3 { subviews[3].place(at: words, proposal: parts.hint) }
  }
}

/// The one chip's sheet: the shared menu under a head, as tall as it needs, as RowSheet stops at its content. Taller
/// than the screen, it scrolls as a menu does.
struct MenuSheet: View {
  @ObservedObject var chat: ChatModel
  @Environment(\.dismiss) private var dismiss
  @State private var fit: CGFloat = 0

  var body: some View {
    MenuScroll(row: RoundFace.reach + 1, edge: 25) {
      VStack(alignment: .leading, spacing: 0) {
        HStack {
          Text("Mode and model").font(.kos(.title, .semibold)).foregroundStyle(Theme.text)
          Spacer()
          Button("Done") { dismiss() }.buttonStyle(.plain).font(.kos(.body, .semibold)).foregroundStyle(Theme.accent)
        }
        .fadesWhole()
        .padding(.top, 20)
        .padding(.bottom, 12)
        // Its lines' own insets stand on the head's edge.
        ComposerMenu(chat: chat, scrolls: false, size: .thumb) { dismiss() }
          .padding(.horizontal, -13)
          .padding(.bottom, 20)
      }
      .padding(.horizontal, Theme.gutter)
      .background(GeometryReader { box in Color.clear.preference(key: FitHeight.self, value: box.size.height) })
    }
    .background(Theme.bg)
    .onPreferenceChange(FitHeight.self) { fit = $0 }
    .presentationDetents(fit > 0 ? [.height(fit), .large] : [.medium, .large])
    .presentationDragIndicator(.visible)
  }
}
