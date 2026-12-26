import SwiftUI

/// A round button of one symbol: the accent's for the one thing to do, a quiet one beside it, bare inside a box of its
/// own, lit for what is on, the danger's to stop. Drawn at `size` and pressed over `reach`, a thumb's 44 points unless
/// told. `hold` is what a longer press does in place of the short one's.
public struct RoundButton: View {
  public enum Kind: Equatable, Sendable {
    case primary, secondary, bare, danger
    /// On, in this colour's tint.
    case lit(Color)
    /// Shut, on a quiet ground: the muted microphone.
    case closed
    /// Bare in this colour.
    case sign(Color)
  }

  private let symbol: String
  private let label: String
  private let help: String
  private let kind: Kind
  private let size: CGFloat
  private let reach: CGFloat
  private let hold: (() -> Void)?
  private let action: () -> Void
  /// The press now down turned into the longer one: letting go does nothing more.
  @State private var held = false
  @State private var holding: Task<Void, Never>?
  /// Pressed now. What it does may go off under the finger, as Send is while the listening its hold began opens: the
  /// press is one from down to up all the same, and the button stays on for it.
  @State private var pressed = false
  /// A finger is on the glass, slid off the button or not.
  @GestureState private var touching = false
  @State private var touched = false
  /// What this touch has done: pressed the button, and slid off it and back, which presses nothing more.
  @State private var went = false
  @State private var spent = false
  @Environment(\.isEnabled) private var enabled

  /// How long a press is before it is the longer one.
  static let long: Duration = .milliseconds(450)

  public init(
    symbol: String, label: String, help: String? = nil, kind: Kind = .secondary, size: CGFloat = RoundFace.reach, reach: CGFloat = RoundFace.reach,
    hold: (() -> Void)? = nil, action: @escaping () -> Void
  ) {
    self.symbol = symbol
    self.label = label
    self.help = help ?? label
    self.kind = kind
    self.size = size
    self.reach = reach
    self.hold = hold
    self.action = action
  }

  public var body: some View {
    Button {
      if !held, !spent, enabled { action() }
      held = false
    } label: {
      RoundFace(symbol: symbol, kind: kind, size: size, reach: reach)
    }
    .buttonStyle(Pressed(down: down))
    .simultaneousGesture(DragGesture(minimumDistance: 0).updating($touching) { _, on, _ in on = true }, including: hold == nil && !touched ? .subviews : .all)
    .onChange(of: touching) { _, on in
      touched = on
      if !on { up() }
    }
    .environment(\.isEnabled, enabled || pressed || touched)
    .accessibilityLabel(label)
    #if os(macOS)
    .help(help)
    #endif
  }

  private func down(_ on: Bool) {
    holding?.cancel()
    pressed = on
    guard on else {
      if !touched { up() }
      return
    }
    // Slid back on to: the touch went off the button, and that ended its press.
    spent = went
    went = true
    guard let hold, !spent else { return }
    holding = Task {
      try? await Task.sleep(for: Self.long)
      guard !Task.isCancelled else { return }
      held = true
      hold()
    }
  }

  /// Let go, on the button or off it, once its action has seen how: a key or VoiceOver's press next is one of its own.
  private func up() {
    Task { (held, went, spent) = (false, false, false) }
  }

  /// A touch smaller pressed, as every control is.
  public struct Pressed: ButtonStyle {
    private let down: (Bool) -> Void

    public init(down: @escaping (Bool) -> Void = { _ in }) {
      self.down = down
    }

    public func makeBody(configuration: Configuration) -> some View {
      configuration.label
        .scaleEffect(configuration.isPressed ? 0.94 : 1)
        .animation(Theme.press, value: configuration.isPressed)
        .onChange(of: configuration.isPressed) { _, now in down(now) }
    }
  }
}

/// What a round button looks like, for a button and for a menu's label alike, so both share one size and one edge.
public struct RoundFace: View {
  private let symbol: String
  private let kind: RoundButton.Kind
  private let size: CGFloat
  private let reach: CGFloat
  @Environment(\.isEnabled) private var enabled
  @State private var hovering = false

  /// The least a thumb presses.
  public static let reach: CGFloat = 44

  public init(symbol: String, kind: RoundButton.Kind = .secondary, size: CGFloat = RoundFace.reach, reach: CGFloat = RoundFace.reach) {
    self.symbol = symbol
    self.kind = kind
    self.size = size
    self.reach = reach
  }

  public var body: some View {
    mark
      .foregroundStyle(ink)
      .frame(width: size, height: size)
      .background(fill, in: Circle())
      .overlay(Circle().strokeBorder(kind == .secondary ? Theme.line : .clear))
      .opacity(enabled || shows ? 1 : 0.45)
      .frame(width: max(size, reach), height: max(size, reach))
      .contentShape(Rectangle())
      .onHover { hovering = $0 }
      .pointingHand(enabled)
      .animation(Theme.hover, value: lifted)
  }

  /// Stop's square is its own: the system's fills more of the button on one size than on another.
  @ViewBuilder
  private var mark: some View {
    if symbol == Self.stop {
      RoundedRectangle(cornerRadius: size * 0.07, style: .continuous).frame(width: size * Self.square, height: size * Self.square)
    } else {
      Image(systemName: symbol)
        .font(.system(size: size * (kind == .secondary ? 0.4 : 0.47), weight: .semibold))
        .contentTransition(.symbolEffect(.replace))
    }
  }

  static let stop = "stop.fill"
  /// Its side, of the button's.
  static let square: CGFloat = 0.4

  /// Off, it shows no less: the main button greys, and a sign says what it says.
  private var shows: Bool {
    switch kind {
    case .primary, .sign: true
    default: false
    }
  }

  private var lifted: Bool { hovering && enabled }

  private var ink: Color {
    switch kind {
    case .primary: enabled ? Theme.onAccent : Theme.faint
    case .secondary, .bare: lifted ? Theme.text : Theme.muted
    case .danger: Theme.danger
    case .closed: Theme.text
    case .lit(let tone), .sign(let tone): tone
    }
  }

  private var fill: Color {
    switch kind {
    case .primary: enabled ? (lifted ? Theme.accentLit : Theme.accent) : Theme.line
    case .secondary: Theme.panel
    case .bare, .sign: lifted ? Theme.panel2 : .clear
    case .closed: lifted ? Theme.line : Theme.panel2
    case .danger: Theme.danger.opacity(lifted ? Theme.edge : Theme.tint)
    case .lit(let tone): tone.opacity(lifted ? Theme.tint * 1.6 : Theme.tint)
    }
  }
}
