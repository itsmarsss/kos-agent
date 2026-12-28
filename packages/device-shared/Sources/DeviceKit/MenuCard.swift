import DeviceCore
import SwiftUI

#if os(macOS)
import AppKit
#endif

/// The menus these apps draw themselves: a card over the window, against what opened it. A window that has any wears
/// `menuCardHost()` once, at its root, and each menu is said where it is opened (`menuCard`, or `menu` for a list to
/// choose from). The host stands the card on the side with room, inside the window and no taller than it, over what opened it
/// where there is no room beside it; a press
/// anywhere else, or a window giving up the keyboard, closes it.
struct MenuCard: Identifiable {
  let id: String
  let anchor: Anchor<CGRect>
  let above: Bool
  let width: CGFloat?
  let snug: Bool
  /// Its trailing edge on the opener's, not its leading one.
  let trailing: Bool
  let close: () -> Void
  let content: AnyView
}

private struct MenuCards: PreferenceKey {
  static var defaultValue: [MenuCard] { [] }
  static func reduce(value: inout [MenuCard], nextValue: () -> [MenuCard]) { value += nextValue() }
}

extension View {
  /// A menu opened from this view, `above` it where there is room or else under it; as wide as what it holds unless
  /// told. It shows whole where the window has the height, over this view if it must; past that it is to scroll.
  /// `snug` is a few verbs on one line each, drawn as the dashboard's menus are: as wide as its words, however narrow.
  /// `trailing` lines it up with this view's trailing edge, for one at the end of a row.
  /// `label` is what VoiceOver calls it.
  public func menuCard<Content: View>(
    _ label: String, isOpen: Binding<Bool>, above: Bool = false, width: CGFloat? = nil, snug: Bool = false, trailing: Bool = false,
    @ViewBuilder content: () -> Content
  ) -> some View {
    let content = AnyView(content())
    return transformAnchorPreference(key: MenuCards.self, value: .bounds) { cards, anchor in
      if isOpen.wrappedValue {
        cards.append(MenuCard(id: label, anchor: anchor, above: above, width: width, snug: snug, trailing: trailing, close: { isOpen.wrappedValue = false }, content: content))
      }
    }
  }

  /// One of a list to choose, the chosen one checked, in place of the system's pull-down.
  public func menu<Value: Hashable>(
    _ label: String, isOpen: Binding<Bool>, above: Bool = false, trailing: Bool = false, options: [MenuOption<Value>], selected: Value?,
    choose: @escaping (Value) -> Void
  ) -> some View {
    menuCard(label, isOpen: isOpen, above: above, trailing: trailing) {
      MenuList(options: options, selected: selected) { value in
        isOpen.wrappedValue = false
        if let value { choose(value) }
      }
    }
  }

  /// What may be done with something, from the button at the end of its row, as the web kit's Menu: whose it is over the
  /// lines, and a check before each that is on.
  public func actions<Value: Hashable>(
    _ label: String, isOpen: Binding<Bool>, head: String, options: [MenuOption<Value>], on: Value?, choose: @escaping (Value) -> Void
  ) -> some View {
    menuCard(label, isOpen: isOpen, snug: true, trailing: true) {
      MenuList(options: options, selected: on, does: true) { value in
        isOpen.wrappedValue = false
        if let value { choose(value) }
      } head: {
        MenuHead(head)
      }
      .frame(maxWidth: 320)
    }
  }

  /// Where the menus opened in this view are drawn: over all of it.
  public func menuCardHost() -> some View { modifier(MenuCardHost()) }

  /// Escape presses this button, unless a menu is open in its window: that is the menu's to close, wherever the
  /// keyboard is.
  public func pressedByEscape() -> some View { modifier(PressedByEscape()) }
}

private struct MenuCardUp: EnvironmentKey { static let defaultValue = false }

extension EnvironmentValues {
  fileprivate var menuCardUp: Bool {
    get { self[MenuCardUp.self] }
    set { self[MenuCardUp.self] = newValue }
  }
}

private struct PressedByEscape: ViewModifier {
  @Environment(\.menuCardUp) private var menuUp

  func body(content: Content) -> some View { content.keyboardShortcut(menuUp ? nil : .cancelAction) }
}

private struct MenuCardHost: ViewModifier {
  @State private var up = false

  func body(content: Content) -> some View {
    content.environment(\.menuCardUp, up).overlayPreferenceValue(MenuCards.self) { cards in
      GeometryReader { box in
        ZStack(alignment: .topLeading) {
          if !cards.isEmpty {
            Button { cards.forEach { $0.close() } } label: { Color.clear.contentShape(Rectangle()) }
              .buttonStyle(.plain)
              // Wherever the keyboard is, in a field that is off or nowhere.
              .keyboardShortcut(.cancelAction)
              .focusable(false)
              .accessibilityHidden(true)
              .transition(.identity)
          }
          ForEach(cards) { card in
            MenuCardPlace(anchor: box[card.anchor], above: card.above, width: card.width, trailing: card.trailing, narrowest: card.snug ? 0 : MenuCardPlace.narrowest) {
              Self.chrome(card).modifier(OverOpener(opener: box[card.anchor], in: Self.space))
            }
              // Gone at once: still on its way out, it would be the one a quick press brings back, without the keyboard.
              .transition(.asymmetric(insertion: .opacity, removal: .identity))
          }
        }
      }
      .coordinateSpace(.named(Self.space))
      .animation(Theme.hover, value: cards.map(\.id))
      .onChange(of: cards.isEmpty) { _, none in up = !none }
      #if os(macOS)
        .onReceive(NotificationCenter.default.publisher(for: NSWindow.didResignKeyNotification)) { _ in cards.forEach { $0.close() } }
      #endif
    }
  }

  private static let space = "menuCardHost"

  private static func chrome(_ card: MenuCard) -> some View {
    let shape = RoundedRectangle(cornerRadius: card.snug ? ChatHead.Look.Menu.corner : Theme.radiusLg, style: .continuous)
    return card.content
      .background(Theme.panel, in: shape)
      .clipShape(shape)
      .overlay(shape.strokeBorder(card.snug ? Theme.lineStrong : Theme.line).allowsHitTesting(false))
      .shadow(color: .black.opacity(0.22), radius: 14, y: 4)
      .accessibilityElement(children: .contain)
      .accessibilityLabel(card.id)
      .accessibilityAddTraits(.isModal)
      .accessibilityAction(.escape, card.close)
  }
}

/// A card over what opened it takes the second press of two on that for none of its own (`settles`).
private struct OverOpener: ViewModifier {
  let opener: CGRect
  let space: String
  @State private var came: Date?

  init(opener: CGRect, in space: String) {
    self.opener = opener
    self.space = space
  }

  func body(content: Content) -> some View {
    content.settles(since: came)
      .onGeometryChange(for: Bool.self) { $0.frame(in: .named(space)).intersects(opener) } action: { if $0, came == nil { came = Date() } }
  }
}

/// Stands one card against `anchor`, on the side asked for unless only the other has the room, and over the anchor
/// where neither has: as tall as it would be, up to the window's own height.
struct MenuCardPlace: Layout {
  let anchor: CGRect
  let above: Bool
  let width: CGFloat?
  var trailing = false
  var narrowest = Self.narrowest

  /// Between the card and what opened it, and between it and the window's edges.
  static let gap: CGFloat = 6
  static let margin: CGFloat = 12
  /// The narrowest a card is under something wide; under something narrower it is as wide as that.
  static let narrowest: CGFloat = 200

  /// The card's frame in a window of `size`, for content that would like to be `wanted`.
  static func frame(_ wanted: CGSize, against anchor: CGRect, above: Bool, trailing: Bool = false, in size: CGSize) -> CGRect {
    let over = anchor.minY - gap - margin
    let under = size.height - anchor.maxY - gap - margin
    let first = above ? over : under
    let up = wanted.height <= first || first >= (above ? under : over) ? above : !above
    let height = max(0, min(wanted.height, size.height - margin * 2))
    let width = min(wanted.width, size.width - margin * 2)
    let x = max(margin, min(trailing ? anchor.maxX - width : anchor.minX, size.width - margin - width))
    let y = up ? max(margin, anchor.minY - gap - height) : min(anchor.maxY + gap, size.height - margin - height)
    return CGRect(x: x, y: y, width: width, height: height)
  }

  func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
    proposal.replacingUnspecifiedDimensions()
  }

  func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
    guard let card = subviews.first else { return }
    let wide = min(width ?? max(min(anchor.width, narrowest), card.sizeThatFits(.unspecified).width), bounds.width - Self.margin * 2)
    let wanted = CGSize(width: wide, height: card.sizeThatFits(ProposedViewSize(width: wide, height: nil)).height)
    let frame = Self.frame(wanted, against: anchor, above: above, trailing: trailing, in: bounds.size)
    card.place(at: CGPoint(x: bounds.minX + frame.minX, y: bounds.minY + frame.minY), proposal: ProposedViewSize(frame.size))
  }
}

/// A line of a menu to choose from.
public struct MenuOption<Value: Hashable>: Equatable {
  public let value: Value
  public let label: String
  /// Beside the label, quieter.
  public let note: String?
  /// What types it, at the line's end.
  public let keys: String?
  /// It takes something away.
  public let danger: Bool
  /// A line over it: where one group of lines ends and the next begins.
  public let divided: Bool

  public init(_ value: Value, _ label: String, note: String? = nil, keys: String? = nil, danger: Bool = false, divided: Bool = false) {
    self.danger = danger
    self.divided = divided
    self.keys = keys
    self.value = value
    self.label = label
    self.note = note
  }
}

/// The quiet line over a menu's: whose it is, or when.
struct MenuHead: View {
  let words: String

  init(_ words: String) { self.words = words }

  var body: some View {
    Text(words).font(.kos(.control)).foregroundStyle(Theme.muted).lineLimit(1).truncationMode(.middle)
      .padding(.horizontal, 8).padding(.vertical, ChatHead.Look.Menu.head)
  }
}

/// How tall a line of a menu is.
enum MenuLine {
  #if os(macOS)
    static let height: CGFloat = 30
  #else
    static let height: CGFloat = 44
  #endif
}

/// The lines of a menu, a check on the chosen one, under a `head` of its own where it has one. It has the keyboard
/// while it is up: `MenuWalk`. It scrolls itself unless what holds it does.
struct MenuList<Value: Hashable, Head: View>: View {
  let options: [MenuOption<Value>]
  let selected: Value?
  /// The one chosen, or nil to close with none.
  let done: (Value?) -> Void
  private let scrolls: Bool
  private let head: Head
  /// What the lines choose, to VoiceOver, where the head has choices of its own.
  private let named: String?
  private let height: CGFloat
  /// The lines are things to do, not one to choose: the check leads, and the first is lit.
  private let does: Bool
  /// Some line may have the check: none has, where nothing is chosen for good.
  private let checks: Bool
  @State private var walk: MenuWalk
  /// When a key last moved the light, for the lines to follow.
  @State private var keyed = Date.distantPast
  /// The lines come and scroll under a still pointer, which is no pointing.
  @State private var pointer = PointerMoves()
  @FocusState private var focused: Bool
  @AccessibilityFocusState private var spoken: Int?

  init(
    options: [MenuOption<Value>], selected: Value?, named: String? = nil, height: CGFloat = MenuLine.height, scrolls: Bool = true, does: Bool = false, checks: Bool = true,
    done: @escaping (Value?) -> Void, @ViewBuilder head: () -> Head
  ) {
    self.does = does
    self.checks = checks
    self.options = options
    self.selected = selected
    self.done = done
    self.named = named
    self.height = height
    self.scrolls = scrolls
    self.head = head()
    _walk = State(initialValue: MenuWalk(labels: options.map(\.label), lit: options.firstIndex { $0.value == selected } ?? (does ? 0 : nil)))
  }

  var body: some View {
    ScrollViewReader { reader in
      Group { if scrolls { scrolled } else { lines } }
      .padding(.horizontal, inset)
      // The chosen line in the middle, or under a head no further from it than it must be.
      .onAppear { if let lit = walk.lit { reader.scrollTo(Self.id(lit), anchor: Head.self == EmptyView.self ? .center : nil) } }
      // For the keys alone: lit by the pointer, a line is under it already.
      .onChange(of: keyed) { if let lit = walk.lit { reader.scrollTo(Self.id(lit)) } }
    }
    .focusable()
    .focusEffectDisabled()
    .focused($focused)
    .onAppear {
      focused = true
      spoken = walk.lit
    }
    .onKeyPress(phases: [.down, .repeat]) { press in
      switch walk.press(press.key, press.characters, command: !press.modifiers.isDisjoint(with: [.command, .control, .option]), now: Date()) {
      case .moved:
        keyed = Date()
        spoken = walk.lit
      case .chose(let i): done(options[i].value)
      case .closed: done(nil)
      case .ignored: return .ignored
      }
      return .handled
    }
  }

  /// Chosen by what fits, the blank at its foot apart, so a list that is all there never scrolls.
  private var scrolled: some View {
    ViewThatFits(in: .vertical) {
      lines
      lines.padding(.bottom, -inset)
      MenuScroll(row: height + Self.gap, edge: inset) { lines }
    }
  }

  private var lines: some View {
    VStack(alignment: .leading, spacing: 1) {
      head
      if let named { choices.accessibilityElement(children: .contain).accessibilityLabel(named) } else { choices }
    }
    .padding(.vertical, inset)
  }

  private var choices: some View {
    VStack(alignment: .leading, spacing: Self.gap) {
      ForEach(Array(options.enumerated()), id: \.offset) { i, option in
        if option.divided { Hairline().padding(.horizontal, 6).padding(.vertical, 2).accessibilityHidden(true) }
        line(i, option)
      }
    }
  }

  /// The air round the lines.
  private var inset: CGFloat { does ? ChatHead.Look.Menu.pad : 5 }
  private static var gap: CGFloat { 1 }

  /// A line's place to scroll to.
  private static func id(_ line: Int) -> String { "line \(line)" }

  private func line(_ i: Int, _ option: MenuOption<Value>) -> some View {
    MenuRow(lit: .clear, height: height, action: { done(option.value) }) { _ in
      HStack(spacing: does ? 8 : 12) {
        if does, checks { check(option).frame(width: 14) }
        HStack(spacing: 6) {
          Text(option.label).foregroundStyle(option.danger ? Theme.danger : Theme.text).lineLimit(1).truncationMode(.middle).layoutPriority(1)
          if let note = option.note { Text(note).foregroundStyle(Theme.muted).lineLimit(1).truncationMode(.middle) }
        }
        .font(.kos(.control))
        Spacer(minLength: 0)
        if let keys = option.keys {
          Text(keys).font(.kos(.control)).foregroundStyle(Theme.muted).accessibilityHidden(true)
        } else if !does {
          check(option)
        }
      }
    }
    .background(walk.lit == i ? Theme.panel2 : .clear, in: RoundedRectangle(cornerRadius: Theme.radiusSm, style: .continuous))
    .onContinuousHover(coordinateSpace: .global) { over in if case .active(let at) = over, pointer.moved(to: at) { walk.lit = i } }
    #if os(macOS)
      // Two long names cut in the middle can look the same.
      .help([option.label, option.note].compactMap { $0 }.joined(separator: " "))
    #endif
    .accessibilityAddTraits(option.value == selected ? .isSelected : [])
    .accessibilityFocused($spoken, equals: i)
    .fadesWhole()
    // Scrolled to with a line's room each side of it, so it comes to rest clear of the fades.
    .background { Color.clear.frame(height: height * 3).id(Self.id(i)) }
  }

  private func check(_ option: MenuOption<Value>) -> some View {
    Image(systemName: "checkmark").font(.kos(.tiny, .semibold)).foregroundStyle(Theme.accent).opacity(option.value == selected ? 1 : 0)
      .accessibilityHidden(true)
  }
}

extension MenuList where Head == EmptyView {
  init(options: [MenuOption<Value>], selected: Value?, done: @escaping (Value?) -> Void) {
    self.init(options: options, selected: selected, done: done, head: { EmptyView() })
  }
}

/// How the keys move through a menu: the arrows, Home and End, letters to the line they start, Return or Space to
/// take it, Escape or Tab to leave.
struct MenuWalk: Equatable {
  enum Outcome: Equatable { case moved, chose(Int), closed, ignored }

  let labels: [String]
  var lit: Int?
  private var typed = ""
  private var typedAt = Date.distantPast

  /// Letters this far apart are one word being typed.
  static let pause: TimeInterval = 1

  init(labels: [String], lit: Int? = nil) {
    self.labels = labels
    self.lit = lit
  }

  mutating func press(_ key: KeyEquivalent, _ characters: String, command: Bool = false, now: Date) -> Outcome {
    guard !labels.isEmpty, !command else { return key == .escape ? .closed : .ignored }
    switch key {
    case .downArrow: lit = lit.map { ($0 + 1) % labels.count } ?? 0
    case .upArrow: lit = lit.map { ($0 + labels.count - 1) % labels.count } ?? labels.count - 1
    case .home: lit = 0
    case .end: lit = labels.count - 1
    case .escape, .tab: return .closed
    case .return: return lit.map(Outcome.chose) ?? .ignored
    default:
      let going = now.timeIntervalSince(typedAt) < Self.pause
      if key == .space, !going { return lit.map(Outcome.chose) ?? .ignored }
      guard !characters.isEmpty, characters.unicodeScalars.allSatisfy({ !CharacterSet.controlCharacters.contains($0) && $0.value < 0xF700 }) else { return .ignored }
      typed = (going ? typed : "") + characters.lowercased()
      typedAt = now
      if let found = find(typed) { lit = found }
      return .moved
    }
    typedAt = .distantPast
    return .moved
  }

  /// The first line that starts so, else the first with a word that does.
  private func find(_ typed: String) -> Int? {
    let lower = labels.map { $0.lowercased() }
    return lower.firstIndex { $0.hasPrefix(typed) } ?? lower.firstIndex { $0.contains(" " + typed) }
  }
}
