import DeviceCore
import SwiftUI

extension ChipSize {
  /// How large a box's round controls are drawn.
  public var round: CGFloat { self == .thumb ? height : 32 }
  /// How large they are pressed.
  public var reach: CGFloat { self == .thumb ? RoundFace.reach : round }
  /// Between two of them; a thumb's have it in their reach.
  public var gap: CGFloat { self == .thumb ? 0 : 6 }
  /// From one of them to a sign beside it, as far as the kit's stand apart.
  var beside: CGFloat { self == .thumb ? 3 : 0 }
}

/// The start of a box's row: `plus`, which is the surface's own, and the one chip; or, while the microphone is open, the
/// cross and its sound, with Auto's bolt.
public struct ComposerLead<Plus: View>: View {
  private let row: ComposerBox.Row
  private let came: Newcomers
  @ObservedObject private var chat: ChatModel
  @ObservedObject private var voice: VoiceModel
  private let size: ChipSize
  private let open: Bool
  private let menu: () -> Void
  private let crossed: () -> Void
  private let plus: Plus

  /// `open`: the one menu is up; `menu` is told a press for it, `crossed` one on the cross, once it has closed the
  /// microphone.
  public init(
    _ row: ComposerBox.Row, came: Newcomers, chat: ChatModel, voice: VoiceModel, size: ChipSize = .box, open: Bool, menu: @escaping () -> Void,
    crossed: @escaping () -> Void = {}, @ViewBuilder plus: () -> Plus
  ) {
    self.row = row
    self.came = came
    self.chat = chat
    self.voice = voice
    self.size = size
    self.open = open
    self.menu = menu
    self.crossed = crossed
    self.plus = plus()
  }

  public var body: some View {
    HStack(spacing: size.gap) {
      ForEach(row.left, id: \.self) { control in
        draw(control).disabled(!controls.enabled(control)).settles(since: came.since[control]).transition(ComposerSwap.fade)
      }
    }
  }

  private var controls: ComposerControls { ComposerControls(chat: chat, voice: voice) }

  @ViewBuilder
  private func draw(_ control: ComposerBox.Control) -> some View {
    switch control {
    case .plus: plus
    case .chip, .mode, .time:
      ComposerChip(model: control == .chip ? chat.models.flatMap { $0.offered ? $0.name : nil } : nil, mode: chat.mode, open: open, brief: control == .time, size: size, press: menu)
        .padding(.leading, size == .thumb ? 2 : 0)
    case .cross:
      RoundButton(symbol: "xmark", label: "Stop listening", kind: .bare, size: size.round, reach: size.reach) {
        voice.cancel()
        crossed()
      }
    case .bolt:
      TimelineView(.periodic(from: .now, by: 30)) { context in
        RoundButton(symbol: "bolt.fill", label: "Mode: \(chat.mode.sign(now: context.date))", kind: .lit(Theme.accent), size: size.height, reach: size == .thumb ? size.reach : size.height, action: menu)
          .accessibilityHint(ComposerChip.opens)
      }
    case .bars: ListeningBars(on: voice.state == .listening, heights: voice.bars(at:)).padding(.leading, size.beside)
    case .muted: Text("Muted").font(size.words).foregroundStyle(Theme.muted).lineLimit(1).fixedSize().padding(.leading, size.beside)
    // The end's.
    case .repeat, .stop, .send, .mic, .mute, .unmute: EmptyView()
    }
  }
}

/// The end of a box's row: hands-free while dictating, Stop while there is something to stop, and the main button.
public struct ComposerEnd: View {
  private let row: ComposerBox.Row
  private let came: Newcomers
  @ObservedObject private var chat: ChatModel
  @ObservedObject private var voice: VoiceModel
  private let files: Bool
  private let size: ChipSize
  /// Return is Send's while the field cannot take it.
  private let returns: Bool
  private let listen: () -> Void
  private let send: () -> Void

  /// `listen` is the microphone's press and `send` Send's over what is in the box; what is being heard, Send sends here.
  public init(
    _ row: ComposerBox.Row, came: Newcomers, chat: ChatModel, voice: VoiceModel, files: Bool = false, size: ChipSize = .box, returns: Bool = false,
    listen: @escaping () -> Void, send: @escaping () -> Void
  ) {
    self.row = row
    self.came = came
    self.chat = chat
    self.voice = voice
    self.files = files
    self.size = size
    self.returns = returns
    self.listen = listen
    self.send = send
  }

  public var body: some View {
    HStack(spacing: size.gap) {
      ForEach(row.right, id: \.self) { control in
        draw(control).disabled(!controls.enabled(control)).settles(since: came.since[control]).transition(control == row.right.last ? ComposerSwap.main : ComposerSwap.fade)
      }
    }
    .fixedSize()
  }

  private var controls: ComposerControls { ComposerControls(chat: chat, voice: voice, files: files) }

  private func round(
    _ symbol: String, _ label: String, help: String? = nil, _ kind: RoundButton.Kind, hold: (() -> Void)? = nil, action: @escaping () -> Void
  ) -> RoundButton {
    RoundButton(symbol: symbol, label: label, help: help, kind: kind, size: size.round, reach: size.reach, hold: hold, action: action)
  }

  @ViewBuilder
  private func draw(_ control: ComposerBox.Control) -> some View {
    switch control {
    case .repeat: round("repeat", "Hands-free", .bare) { voice.startHandsFree() }
    case .stop:
      round(RoundFace.stop, chat.stopDown ? "Stopping KOS" : "Stop KOS", help: "Stop KOS (⌘Return)", .danger) {
        // Going, it can still be under the second press of two, with nothing left to stop.
        if chat.stoppable { chat.stop() }
      }
        .keyboardShortcut(.return, modifiers: .command)
    case .mic: round("mic", "Talk to KOS", .bare, action: listen)
    case .mute, .unmute:
      round(voice.mic.symbol, voice.mic.press, help: [voice.mic.press, voice.muteKey].compactMap { $0 }.joined(separator: " "), voice.mic == .muted ? .closed : .lit(voice.mic.tone), action: voice.toggleMute)
        .accessibilityValue(voice.mic.says)
    case .send:
      round("arrow.up", controls.speaks ? "Send what I said" : "Send", help: "Send (Return)", .primary, hold: controls.adds ? { voice.add() } : nil) {
        if controls.speaks { voice.press() } else { send() }
      }
      .keyboardShortcut(returns ? KeyboardShortcut(.return, modifiers: []) : nil)
      .modifier(DictatesMore(on: controls.adds, voice: voice))
    // The start's.
    case .plus, .chip, .mode, .time, .bolt, .cross, .bars, .muted: EmptyView()
    }
  }
}

/// What holding Send does, by its name: for VoiceOver, a pointer's menu, and Command-D.
private struct DictatesMore: ViewModifier {
  let on: Bool
  let voice: VoiceModel
  private static let name = "Dictate more"

  func body(content: Content) -> some View {
    content
      .accessibilityActions { if on { Button(Self.name) { voice.add() } } }
      .background {
        if on { Button(Self.name) { voice.add() }.keyboardShortcut("d", modifiers: .command).opacity(0).allowsHitTesting(false).accessibilityHidden(true).focusable(false) }
      }
      #if os(macOS)
      .contextMenu { if on { Button(Self.name) { voice.add() } } }
      #endif
  }
}

/// At the end of the words' first line: they were heard, not typed, and what is sent with them goes as heard. Pressed,
/// it listens for more of them.
public struct HeardMarkButton: View {
  @ObservedObject private var chat: ChatModel
  @ObservedObject private var voice: VoiceModel
  private let size: ChipSize

  public init(chat: ChatModel, voice: VoiceModel, size: ChipSize = .box) {
    self.chat = chat
    self.voice = voice
    self.size = size
  }

  /// How much of the line it takes.
  public static func width(_ size: ChipSize) -> CGFloat { 32 }

  public var body: some View {
    RoundButton(symbol: "waveform", label: "Heard, not typed", kind: .sign(Theme.accent), size: size.height, reach: size.reach) { voice.add() }
      .disabled(!ComposerControls(chat: chat, voice: voice).adds)
      .accessibilityHint("Dictates more")
  }
}

enum ComposerSwap {
  /// One takes the other's place: what leaves goes at once, never over what comes.
  static let fade = AnyTransition.asymmetric(insertion: .opacity, removal: .identity)
  /// The main button's place is never empty: what comes there grows a little into it, and does not fade in.
  static let main = AnyTransition.asymmetric(insertion: .scale(scale: 0.85), removal: .identity)
}

/// The one chip: the model and the chat's mode, opening the one menu; in Auto lit, with its bolt and how long it has
/// left, first. No name is ever cut: short of room, the model's gives up what it adds, then goes; Auto's sign stays.
/// The words count down each half minute.
public struct ComposerChip: View {
  private let model: String?
  private let mode: ChatMode
  private let open: Bool
  private let brief: Bool
  private let size: ChipSize
  private let press: () -> Void
  @Environment(\.isEnabled) private var enabled

  /// `brief`: Auto's bolt and time alone, for a phone's one line.
  public init(model: String?, mode: ChatMode, open: Bool, brief: Bool = false, size: ChipSize = .box, press: @escaping () -> Void) {
    self.model = model
    self.mode = mode
    self.open = open
    self.brief = brief
    self.size = size
    self.press = press
  }

  static let opens = "Opens the modes and models"

  /// What it may say, the most first: the row takes the first with room.
  static func forms(model: String?, mode: ChatMode, brief: Bool, now: Date) -> [String] {
    let auto = mode.live(now: now).mode == .auto, sign = mode.sign(now: now)
    let named = model.map { [$0, ModelName.brief($0)] } ?? []
    let forms = brief ? [] : named.map { auto ? "\(sign) · \($0)" : "\($0) · \(sign)" } + [sign]
    // Auto's bolt says Auto where its time stands alone, and stands alone last.
    return (forms + (auto ? [mode.brief(now: now), ""] : [])).reduce(into: []) { if !$0.contains($1) { $0.append($1) } }
  }

  /// On a phone's one line the row's own width chose the form (`tight`), so there is one.
  private func shown(now: Date) -> [String] {
    let forms = Self.forms(model: model, mode: mode, brief: brief, now: now)
    return brief ? Array(forms.prefix(1)) : forms
  }

  public var body: some View {
    TimelineView(.periodic(from: .now, by: 30)) { context in
      let now = context.date, auto = mode.live(now: now).mode == .auto
      Button(action: press) {
        ViewThatFits(in: .horizontal) {
          ForEach(shown(now: now), id: \.self) { words in
            WholePoints { Chip(words, symbol: auto ? "bolt.fill" : nil, lit: auto, dim: !enabled, opens: open, size: size).fixedSize() }
          }
        }
        .frame(minWidth: size == .thumb ? RoundFace.reach : nil, minHeight: size == .thumb ? RoundFace.reach : nil)
        .contentShape(Rectangle())
      }
      .buttonStyle(RoundButton.Pressed())
      .accessibilityLabel([model.map { "Model: \($0)" }, "Mode: \(mode.label(now: now))"].compactMap { $0 }.joined(separator: ", "))
      .accessibilityHint(Self.opens)
      #if os(macOS)
      .help([model, mode.tip(now: now)].compactMap { $0 }.joined(separator: "\n"))
      #endif
    }
  }
}

/// Its one view in a box of whole points: a width kept to a third of one comes back a hair short where ViewThatFits is
/// offered it again, which then takes a shorter form in the room of the longer.
private struct WholePoints: Layout {
  func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
    let size = subviews[0].sizeThatFits(proposal)
    return CGSize(width: size.width.rounded(.up), height: size.height)
  }

  func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
    subviews[0].place(at: bounds.origin, proposal: .unspecified)
  }
}
