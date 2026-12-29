import DeviceCore
import SwiftUI

#if os(macOS)
import AppKit
#else
import UIKit
#endif

/// The few controls every window here is made of, drawn in KOS's own style
/// rather than the system's grey, so they match the dashboard. A window
/// builds from these; one that draws its own copy of one drifts from it.

/// A group on a panel, like a card on the dashboard. `tone` edges it in a
/// colour (an ask is the warn's), `wash` fills it with that colour's faint
/// tint instead of the panel (a quote, a notice). A card that is itself a
/// choice is `picked` on the accent's tint when chosen, and `lit` under the pointer.
/// Its padding and gap are the kit's `.card` (0.75rem by 0.85rem, 0.5rem between).
public struct Card<Content: View>: View {
  private let tone: Color?
  private let wash: Bool
  private let picked: Bool
  private let lit: Bool
  private let padding: EdgeInsets
  private let spacing: CGFloat
  private let content: Content

  public init(tone: Color? = nil, wash: Bool = false, picked: Bool = false, lit: Bool = false, padding: EdgeInsets = EdgeInsets(top: 12, leading: 14, bottom: 12, trailing: 14), spacing: CGFloat = 8, @ViewBuilder content: () -> Content) {
    self.tone = tone
    self.wash = wash
    self.picked = picked
    self.lit = lit
    self.padding = padding
    self.spacing = spacing
    self.content = content()
  }

  /// Even padding all round.
  public init(tone: Color? = nil, wash: Bool = false, picked: Bool = false, lit: Bool = false, padding: CGFloat, spacing: CGFloat = 8, @ViewBuilder content: () -> Content) {
    self.init(tone: tone, wash: wash, picked: picked, lit: lit, padding: EdgeInsets(top: padding, leading: padding, bottom: padding, trailing: padding), spacing: spacing, content: content)
  }

  private var fill: Color {
    if picked { return Theme.accent.opacity(Theme.tint) }
    if wash { return (tone ?? Theme.accent).opacity(0.08) }
    return lit ? Theme.panel2 : Theme.panel
  }

  private var edge: Color {
    if picked { return Theme.accent.opacity(Theme.edge) }
    if let tone { return tone.opacity(wash ? 0.25 : Theme.edge).blended(over: Theme.line) }
    return lit ? Theme.lineStrong : Theme.line
  }

  public var body: some View {
    let shape = RoundedRectangle(cornerRadius: Theme.radiusMd, style: .continuous)
    VStack(alignment: .leading, spacing: spacing) { content }
      .padding(padding)
      .frame(maxWidth: .infinity, alignment: .leading)
      .background(fill, in: shape)
      .overlay(shape.strokeBorder(edge, lineWidth: picked ? 1.5 : 1))
  }
}

/// A small heading over a card: the kit's `.label` (11, semibold, 0.08em apart, faint).
public struct SectionLabel: View {
  private let text: String

  public init(_ text: String) {
    self.text = text
  }

  public var body: some View {
    Text(text.uppercased())
      .font(.kos(.tiny, .semibold))
      .tracking(0.88)
      .foregroundStyle(Theme.faint)
  }
}

/// A group of a page: its label, what it may do on the right, and its cards under them.
public struct KOSSection<Content: View, Trailing: View>: View {
  private let title: String
  private let trailing: Trailing
  private let content: Content

  public init(_ title: String, @ViewBuilder trailing: () -> Trailing, @ViewBuilder content: () -> Content) {
    self.title = title
    self.trailing = trailing()
    self.content = content()
  }

  public var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      HStack {
        SectionLabel(title)
        Spacer()
        trailing
      }
      .frame(minHeight: 22)
      content
    }
  }
}

extension KOSSection where Trailing == EmptyView {
  public init(_ title: String, @ViewBuilder content: () -> Content) {
    self.init(title, trailing: { EmptyView() }, content: content)
  }
}

/// A row's words: its title, and the line of detail under it.
public struct RowText: View {
  private let title: String
  private let detail: String?
  private let size: KOSType
  private let titleLines: Int?
  private let detailLines: Int?
  private let cut: Text.TruncationMode
  private let setting: Bool

  /// `size` is the title's; `cut` is where a title too long for the row is cut (the middle, for an address).
  /// `setting` sets a setting's words as the web kit's SettingRow: the title at the control size, regular, as macOS
  /// thickens its strokes to the web's medium; both lines on the body's 1.4 leading rather than the system's tighter one.
  public init(_ title: String, _ detail: String? = nil, size: KOSType = .dense, titleLines: Int? = nil, detailLines: Int? = nil, cut: Text.TruncationMode = .tail, setting: Bool = false) {
    self.title = title
    self.detail = detail
    self.size = setting ? .control : size
    self.titleLines = titleLines
    self.detailLines = detailLines
    self.cut = cut
    self.setting = setting
  }

  public var body: some View {
    VStack(alignment: .leading, spacing: 2) {
      Text(title).font(.kos(size, setting ? .regular : .semibold)).foregroundStyle(Theme.text).lineLimit(titleLines).truncationMode(cut)
        .modifier(Leading(size: size.rawValue, on: setting))
      if let detail {
        Text(detail).font(.kos(.small)).foregroundStyle(Theme.muted).lineLimit(detailLines)
          .fixedSize(horizontal: false, vertical: detailLines == 1 ? false : true)
          .modifier(Leading(size: KOSType.small.rawValue, on: setting))
      }
    }
  }

  /// The web's line-height of 1.4 over the system's own (about 1.2): the difference between lines, and half of it above and below.
  private struct Leading: ViewModifier {
    let size: CGFloat
    let on: Bool

    func body(content: Content) -> some View {
      let extra = on ? size * 0.2 : 0
      content.lineSpacing(extra).padding(.vertical, extra / 2)
    }
  }
}

/// A setting that is on or off: what it is, what it does now where the name does not say, and its switch.
public struct SwitchRow: View {
  private let title: String
  private let detail: String?
  private let isOn: Bool
  private let set: (Bool) -> Void

  public init(_ title: String, _ detail: String? = nil, isOn: Bool, set: @escaping (Bool) -> Void) {
    self.title = title
    self.detail = detail
    self.isOn = isOn
    self.set = set
  }

  public var body: some View {
    HStack(spacing: 12) {
      RowText(title, detail, setting: true)
      Spacer(minLength: 8)
      KOSSwitch(isOn: isOn, set: set).accessibilityLabel(title)
    }
  }
}

/// A symbol on its own tint: what a row is about, at a glance. `small` for a line inside something else, as the tab card's is.
/// What a step saw (a tab, a screen), as the dashboard's and the side panel's StepPicture (kit):
/// small under its step, larger when `open`, a press asking for the other. Decoded once by its frame id, off the
/// main actor (Thumbnails); until then it holds its place.
public struct StepPicture: View {
  /// How wide it is small.
  public static let small: CGFloat = 150
  private let picture: ChatModel.Picture
  private let open: Bool
  private let press: () -> Void
  /// The picture decoded, with its key: a view handed another picture never shows the last one's.
  @State private var made: (key: Thumbnails.Key, image: CGImage)?

  public init(_ picture: ChatModel.Picture, open: Bool = false, press: @escaping () -> Void = {}) {
    self.picture = picture
    self.open = open
    self.press = press
  }

  public var body: some View {
    let shown = Self.shown(picture, made: made)
    Group {
      if let shown {
        Button(action: press) {
          Image(decorative: shown, scale: 2)
            .resizable()
            .aspectRatio(contentMode: .fit)
            .frame(maxWidth: open ? .infinity : Self.small, alignment: .leading)
            .clipShape(RoundedRectangle(cornerRadius: Theme.radiusSm, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: Theme.radiusSm, style: .continuous).strokeBorder(Theme.line))
        }
        .buttonStyle(.plain)
        .help(open ? "Smaller" : "What this step saw")
        .accessibilityLabel("What this step saw")
      } else {
        RoundedRectangle(cornerRadius: Theme.radiusSm, style: .continuous).fill(Theme.panel2)
          .frame(width: Self.small, height: Self.small * 0.62)
      }
    }
    .task(id: picture.key) {
      guard made?.key != picture.key, let image = await Thumbnails.shared.image(picture.key, from: picture.data) else { return }
      made = (picture.key, image)
    }
  }

  /// What a picture shows: the one decoded for it here, else the one decoded for it anywhere, else nothing yet.
  static func shown(_ picture: ChatModel.Picture, made: (key: Thumbnails.Key, image: CGImage)?, from thumbnails: Thumbnails = .shared) -> CGImage? {
    made?.key == picture.key ? made?.image : thumbnails.cached(picture.key)
  }
}

public struct Tile: View {
  private let symbol: String
  private let tint: Color
  private let small: Bool

  public init(_ symbol: String, tint: Color, small: Bool = false) {
    self.symbol = symbol
    self.tint = tint
    self.small = small
  }

  public var body: some View {
    Image(systemName: symbol)
      .font(.kos(small ? .detail : .table, .medium))
      .foregroundStyle(tint)
      .frame(width: small ? 26 : 32, height: small ? 26 : 32)
      .background(tint.opacity(Theme.tint), in: RoundedRectangle(cornerRadius: Theme.radiusSm, style: .continuous))
  }
}

/// A capsule's edge, to stroke. SwiftUI's own Capsule stroke drew a stray straight stroke beside the curve at each
/// end, a ghost edge on the session bar and every bordered capsule; corners of half the height draw the same
/// outline without it.
public struct CapsuleEdge: InsettableShape {
  private var inset: CGFloat = 0

  public init() {}

  public func path(in rect: CGRect) -> Path {
    let r = rect.insetBy(dx: inset, dy: inset)
    return RoundedRectangle(cornerRadius: min(r.width, r.height) / 2, style: .circular).path(in: r)
  }

  public func inset(by amount: CGFloat) -> CapsuleEdge {
    var edge = self
    edge.inset += amount
    return edge
  }
}

/// A round mark of a state: live, paused, waiting.
public struct Dot: View {
  private let colour: Color
  private let size: CGFloat

  public init(_ colour: Color, size: CGFloat = 6) {
    self.colour = colour
    self.size = size
  }

  public var body: some View {
    Circle().fill(colour).frame(width: size, height: size)
  }
}

/// The one-point line between rows and under a header.
public struct Hairline: View {
  public init() {}

  public var body: some View {
    Rectangle().fill(Theme.line).frame(height: 1)
  }
}

/// A round button holding one symbol: the gear, the way back, close and minimise, a new chat.
/// `bare` is the small one inside a tag or a row (the kit's .icon-btn--bare): no ring, its tint's wash under the pointer.
/// `lit` is one whose thing is on (the microphone, listening): the accent on its tint, or `tint` on its own, pointer or no.
/// `help` is what the pointer is told when it is more than the label, as a shortcut's keys.
public struct IconButton: View {
  private let symbol: String
  private let label: String
  /// The colour it takes under the pointer, for one that does something final, like Close.
  private let tint: Color?
  private let bare: Bool
  private let lit: Bool
  private let help: String
  private let action: () -> Void
  @Environment(\.isEnabled) private var enabled
  @State private var hovering = false

  public init(
    symbol: String, label: String, help: String? = nil, tint: Color? = nil, bare: Bool = false, lit: Bool = false, action: @escaping () -> Void
  ) {
    self.symbol = symbol
    self.label = label
    self.help = help ?? label
    self.tint = tint ?? (lit ? Theme.accent : nil)
    self.bare = bare
    self.lit = lit
    self.action = action
  }

  public var body: some View {
    let hovering = hovering && enabled, on = hovering || lit
    Button(action: action) {
      Image(systemName: symbol)
        .font(bare ? .system(size: 8.5, weight: .bold) : .kos(.control, .semibold))
        .foregroundStyle(on ? (tint ?? Theme.text) : bare ? Theme.faint : Theme.muted)
        .frame(width: bare ? 14 : 26, height: bare ? 14 : 26)
        .background(on ? (tint?.opacity(Theme.tint) ?? (bare ? .clear : Theme.panel2)) : .clear, in: Circle())
        .overlay(Circle().strokeBorder(hovering && !bare ? (tint?.opacity(Theme.edge) ?? Theme.line) : .clear))
    }
    .buttonStyle(.plain)
    .onHover { self.hovering = $0 }
    .pointingHand(enabled)
    .animation(Theme.hover, value: hovering)
    .accessibilityLabel(label)
    .help(help)
  }
}

/// How large a chip is drawn: for a pointer, 24 high, or 28 in the message box and its menu; or for a thumb, 34, its
/// words growing with the owner's text size as far as a row of them holds.
public enum ChipSize: Sendable {
  /// `finger` is the desk's under one, among words rather than in a box's row.
  case desk, box, thumb, finger

  /// How much larger than set the owner's text is.
  private static var grown: CGFloat { KOSType.dense.scaled / KOSType.dense.rawValue }
  /// How much larger than set a thumb's row draws its words and symbols.
  public static var growth: CGFloat { min(grown, 1.5) }

  var words: Font {
    switch self {
    case .desk, .box: .kos(.detail)
    case .thumb: .system(size: KOSType.dense.rawValue * Self.growth)
    case .finger: .kos(.dense)
    }
  }
  var symbol: CGFloat {
    switch self {
    case .desk, .box: 10
    case .thumb: 13 * Self.growth
    case .finger: 11 * Self.grown
    }
  }
  var chevron: CGFloat {
    switch self {
    case .desk: 8
    case .box: 9
    case .finger: 9 * Self.grown
    case .thumb: 11 * Self.growth
    }
  }
  var ends: CGFloat { self == .thumb || self == .finger ? 12 : 10 }
  public var height: CGFloat {
    switch self {
    case .desk: 24
    case .box: 28
    case .finger: 28 * max(1, Self.grown)
    case .thumb: max(34, (26 * Self.growth).rounded())
    }
  }
}

extension View {
  /// The dashboard's chip: 12 in the muted grey on a capsule of panel-2 with no edge, 24 high; the accent's tint
  /// when lit. One that can be pressed lightens under the pointer, as the panel's do.
  public func chip(lit: Bool = false, pressable: Bool = true, size: ChipSize = .desk) -> some View {
    modifier(ChipLook(lit: lit, pressable: pressable, size: size))
  }
}

private struct ChipLook: ViewModifier {
  let lit: Bool
  let pressable: Bool
  let size: ChipSize
  @State private var hovering = false

  func body(content: Content) -> some View {
    let lifted = hovering && pressable
    content
      .font(size.words)
      .foregroundStyle(lit ? Theme.accent : lifted ? Theme.text : Theme.muted)
      .padding(.horizontal, size.ends)
      .frame(minHeight: size.height)
      .background(Capsule().fill(lit ? Theme.accent.opacity(Theme.tint).blended(over: Theme.panel) : lifted ? Theme.line : Theme.panel2))
      .contentShape(Capsule())
      .onHover { hovering = $0 }
      .pointingHand(pressable)
      .animation(Theme.hover, value: lifted)
  }
}

/// A chip of a symbol and a word or two, cut at its end (`cut`) when there is no room.
/// `opens` adds the chevron of one that opens something: nil for none, true turned while it is open.
public struct Chip: View {
  private let symbol: String?
  private let words: Text?
  private let lit: Bool
  private let dim: Bool
  private let pressable: Bool
  private let opens: Bool?
  private let size: ChipSize
  private let cut: Text.TruncationMode

  public init(
    _ text: String, symbol: String? = nil, lit: Bool = false, dim: Bool = false, pressable: Bool = true, opens: Bool? = nil, size: ChipSize = .desk,
    cut: Text.TruncationMode = .tail
  ) {
    self.init(text.isEmpty ? nil : Text(text), symbol: symbol, lit: lit, dim: dim, pressable: pressable, opens: opens, size: size, cut: cut)
  }

  /// `words` may have colours of their own; the rest of them take the chip's.
  public init(
    _ words: Text?, symbol: String? = nil, lit: Bool = false, dim: Bool = false, pressable: Bool = true, opens: Bool? = nil, size: ChipSize = .desk,
    cut: Text.TruncationMode = .tail
  ) {
    self.words = words
    self.symbol = symbol
    self.lit = lit
    self.dim = dim
    self.pressable = pressable
    self.opens = opens
    self.size = size
    self.cut = cut
  }

  public var body: some View {
    HStack(spacing: 4) {
      if let symbol { Image(systemName: symbol).font(.system(size: size.symbol, weight: .semibold)) }
      // Dimmed, its symbol is not: Auto is never on without a sign in plain sight.
      Group {
        if let words { words.lineLimit(1).truncationMode(cut) }
        if let opens {
          Image(systemName: "chevron.down").font(.system(size: size.chevron, weight: size == .desk ? .bold : .semibold)).rotationEffect(.degrees(opens ? 180 : 0))
        }
      }
      .opacity(dim ? 0.45 : 1)
    }
    .chip(lit: lit, pressable: pressable, size: size)
  }
}

/// A fact in a word or two on a bordered capsule, not a state: the web kit's Tag. What leads it
/// (an app's icon) is drawn first, and one that can be taken away carries its bare cross.
public struct Tag<Leading: View>: View {
  private let text: String
  private let leading: Leading
  private let remove: (label: String, action: () -> Void)?
  @State private var hovering = false

  public init(_ text: String, remove: (label: String, action: () -> Void)? = nil, @ViewBuilder leading: () -> Leading) {
    self.text = text
    self.leading = leading()
    self.remove = remove
  }

  public var body: some View {
    HStack(spacing: 5) {
      leading
      Text(text).font(.kos(.small, .medium)).foregroundStyle(Theme.text).lineLimit(1)
      if let remove {
        IconButton(symbol: "xmark", label: remove.label, tint: Theme.danger, bare: true, action: remove.action)
      }
    }
    .padding(.leading, 7)
    .padding(.trailing, remove == nil ? 7 : 5)
    .padding(.vertical, 4)
    .background(hovering ? Theme.line.opacity(0.7) : Theme.panel2, in: Capsule())
    .overlay(CapsuleEdge().strokeBorder(hovering ? Theme.lineStrong : Theme.line))
    .onHover { hovering = $0 }
    .animation(Theme.hover, value: hovering)
  }
}

extension Tag where Leading == EmptyView {
  public init(_ text: String, remove: (label: String, action: () -> Void)? = nil) {
    self.init(text, remove: remove) { EmptyView() }
  }
}

/// A warning to read before a choice, in the warn's words on its tint: the web kit's `.kos-ask-detached`, an ask's
/// note that approving it runs it for no waiting turn. `leads` for what an ask must be weighed by, at its head: the web
/// kit's `.kos-ask-bar`, larger and in the text's own color.
public struct WarnNote: View {
  private let text: String
  private let leads: Bool

  public init(_ text: String, leads: Bool = false) {
    self.text = text
    self.leads = leads
  }

  public var body: some View {
    Text(text)
      .font(leads ? .kos(.body, .medium) : .kos(.detail))
      .foregroundStyle(leads ? Theme.text : Theme.warn)
      .fixedSize(horizontal: false, vertical: true)
      .padding(.horizontal, leads ? 10 : 8)
      .padding(.vertical, leads ? 8 : 6)
      .frame(maxWidth: .infinity, alignment: .leading)
      .background(Theme.warn.opacity(Theme.tint), in: RoundedRectangle(cornerRadius: leads ? Theme.radiusSm : Theme.radiusXs, style: .continuous))
      .accessibilityLabel("Warning: \(text)")
  }
}

/// How a toast went, the web kit's `ToastVariant`: done, not done, done with something that did not follow, a fact
/// worth a glance, a plain acknowledgement, or still under way.
public enum ToastVariant: Sendable, Equatable {
  case success, error, warning, info, neutral, progress

  /// Its mark, outlined as the web kit's are; none for progress, which spins.
  var symbol: String? {
    switch self {
    case .success: "checkmark.circle"
    case .error: "xmark.circle"
    case .warning: "exclamationmark.triangle"
    case .info: "info.circle"
    case .neutral: "bell"
    case .progress: nil
    }
  }

  /// Its accent, on the left edge and the mark, never as a fill.
  var accent: Color {
    switch self {
    case .success: Theme.ok
    case .error: Theme.danger
    case .warning: Theme.warn
    case .info, .progress: Theme.accent
    case .neutral: Theme.lineStrong
    }
  }

  /// How long it stays with nothing to press, the web kit's `TOAST_MS`: nil, until it resolves.
  public var lasting: Duration? {
    switch self {
    case .success, .neutral: .seconds(4)
    case .info: .seconds(6)
    case .warning: .seconds(8)
    case .error: .seconds(10)
    case .progress: nil
    }
  }
}

/// The web kit's toast: on the panel with a strong hairline and a soft shadow, the variant only as the accent at its
/// left edge and its mark, the title over a muted line, then an action and the close. KOS for Mac sets it at the
/// bottom right of its window; KOS for iPhone across the top, clear of the tabs and the composer.
public struct ToastCard: View {
  private let title: String
  private let variant: ToastVariant
  private let description: String?
  private let action: (label: String, run: () -> Void)?
  private let dismiss: (() -> Void)?

  public init(_ title: String, variant: ToastVariant, description: String? = nil, action: (label: String, run: () -> Void)? = nil, dismiss: (() -> Void)? = nil) {
    self.title = title
    self.variant = variant
    self.description = description
    self.action = action
    self.dismiss = dismiss
  }

  public var body: some View {
    let shape = RoundedRectangle(cornerRadius: Theme.radiusMd, style: .continuous)
    HStack(spacing: 10) {
      Group {
        if let symbol = variant.symbol {
          Image(systemName: symbol).font(.system(size: 14, weight: .medium)).foregroundStyle(variant == .neutral ? Theme.muted : variant.accent)
        } else {
          ProgressView().controlSize(.small).tint(variant.accent)
        }
      }
      .frame(width: 16, height: 16)
      .accessibilityHidden(true)
      VStack(alignment: .leading, spacing: 1) {
        Text(verbatim: title).font(.kos(.dense, .medium)).foregroundStyle(Theme.text)
        if let description {
          Text(verbatim: description).font(.kos(.detail)).foregroundStyle(Theme.muted)
        }
      }
      .lineLimit(3)
      .fixedSize(horizontal: false, vertical: true)
      .frame(maxWidth: .infinity, alignment: .leading)
      if let action {
        Button(action.label, action: action.run).buttonStyle(KOSButtonStyle(.secondary, small: true)).fixedSize()
      }
      if let dismiss {
        IconButton(symbol: "xmark", label: "Dismiss", action: dismiss)
      }
    }
    .padding(.leading, 13)
    .padding(.trailing, dismiss == nil ? 13 : 8)
    .padding(.vertical, 8)
    .frame(minHeight: 44)
    .background(Theme.panel)
    .overlay(alignment: .leading) { Rectangle().fill(variant.accent).frame(width: 3) }
    .clipShape(shape)
    .overlay(shape.strokeBorder(Theme.lineStrong))
    .shadow(color: .black.opacity(0.22), radius: 14, y: 6)
    .accessibilityElement(children: .contain)
    .accessibilityLabel(description.map { "\(title). \($0)" } ?? title)
  }
}

/// Why an ask asks when nothing about it warns, quietly: the web kit's `.kos-ask-notice` on the raised panel, muted.
public struct QuietNote: View {
  private let text: String

  public init(_ text: String) {
    self.text = text
  }

  public var body: some View {
    Text(text)
      .font(.kos(.detail))
      .foregroundStyle(Theme.muted)
      .fixedSize(horizontal: false, vertical: true)
      .padding(.horizontal, 8)
      .padding(.vertical, 6)
      .frame(maxWidth: .infinity, alignment: .leading)
      .background(Theme.panel2, in: RoundedRectangle(cornerRadius: Theme.radiusXs, style: .continuous))
  }
}

/// What the owner quoted with their words, the web kit's QuoteLine: a small head (the quote mark, a label, where it
/// is from, and × when it can be left out), then the words in quotes, cut to a few lines, on a soft tint with a
/// hairline edge. In the composer it is the selection going with the next words; in a bubble, what went with them.
/// Cut short, the whole of it is the card's help.
public struct QuoteCard: View {
  private let text: String
  private let from: String
  private let label: String?
  private let lines: Int
  private let remove: (() -> Void)?

  public init(text: String, from: String, label: String? = nil, lines: Int = 3, remove: (() -> Void)? = nil) {
    self.text = text
    self.from = from
    self.label = label
    self.lines = lines
    self.remove = remove
  }

  public var body: some View {
    VStack(alignment: .leading, spacing: 3) {
      HStack(spacing: 5) {
        Image(systemName: "text.quote").font(.system(size: 9.5, weight: .semibold))
        Text(label ?? (from.isEmpty ? "Quoted" : from)).font(.kos(.tiny, .semibold)).lineLimit(1).truncationMode(.tail)
        if label != nil, !from.isEmpty {
          Text("· \(from)").font(.kos(.tiny)).foregroundStyle(Theme.faint).lineLimit(1).truncationMode(.tail).layoutPriority(-1)
        }
        Spacer(minLength: 4)
        if let remove {
          IconButton(symbol: "xmark", label: "Leave the selection out", tint: Theme.text, bare: true, action: remove)
        }
      }
      .foregroundStyle(Theme.muted)
      .frame(minHeight: 16)
      Text("\u{201C}\(text.split(whereSeparator: \.isNewline).joined(separator: " "))\u{201D}")
        .font(.kos(.detail))
        .foregroundStyle(Theme.text)
        .lineLimit(lines)
        .truncationMode(.tail)
        .fixedSize(horizontal: false, vertical: true)
    }
    .padding(.horizontal, 9)
    .padding(.top, 6)
    .padding(.bottom, 7)
    .frame(maxWidth: .infinity, alignment: .leading)
    .background(Theme.text.opacity(0.05), in: RoundedRectangle(cornerRadius: Theme.radiusMd, style: .continuous))
    .overlay(RoundedRectangle(cornerRadius: Theme.radiusMd, style: .continuous).strokeBorder(Theme.text.opacity(0.09)))
    .help(text)
  }
}

/// A row of a menu the window draws itself (the chats, the apps to hide):
/// lighter under the pointer, the current one on the accent's tint. `lit`
/// is what the pointer lights it with; the content is told when it is under it.
public struct MenuRow<Content: View>: View {
  private let on: Bool
  private let lit: Color
  private let height: CGFloat
  private let inset: CGFloat
  private let action: () -> Void
  private let content: (Bool) -> Content
  @State private var hovering = false

  public init(on: Bool = false, lit: Color = Theme.panel2, height: CGFloat = 30, inset: CGFloat = 8, action: @escaping () -> Void, @ViewBuilder content: @escaping (_ hovering: Bool) -> Content) {
    self.on = on
    self.lit = lit
    self.height = height
    self.inset = inset
    self.action = action
    self.content = content
  }

  public var body: some View {
    Button(action: action) {
      content(hovering)
        .padding(.horizontal, inset)
        .frame(maxWidth: .infinity, minHeight: height, alignment: .leading)
        .foregroundStyle(on ? Theme.accent : Theme.text)
        .background(on ? Theme.accent.opacity(Theme.tint) : hovering ? lit : .clear, in: RoundedRectangle(cornerRadius: Theme.radiusSm, style: .continuous))
        .contentShape(Rectangle())
    }
    .buttonStyle(.plain)
    .onHover { hovering = $0 }
    .pointingHand()
    .animation(Theme.hover, value: hovering)
  }
}

/// A state in a word, coloured by what it means.
public struct Pill: View {
  public enum Tone: String, Sendable {
    case ok, warn, danger, accent, muted

    public var colour: Color {
      switch self {
      case .ok: Theme.ok
      case .warn: Theme.warn
      case .danger: Theme.danger
      case .accent: Theme.accent
      case .muted: Theme.muted
      }
    }
  }

  private let text: String
  private let tone: Tone
  private let dot: Bool

  public init(_ text: String, tone: Tone, dot: Bool = false) {
    self.text = text
    self.tone = tone
    self.dot = dot
  }

  public var body: some View {
    HStack(spacing: 5) {
      if dot { Dot(tone.colour) }
      Text(text).font(.kos(.tiny, .medium)).lineLimit(1)
    }
    .foregroundStyle(tone.colour)
    .padding(.horizontal, 8)
    .padding(.vertical, 3)
    .background(tone.colour.opacity(Theme.tint), in: Capsule())
    .fixedSize()
  }
}

/// A button: the one thing to do, a quieter one beside it, or one that removes.
/// It answers the pointer: lighter under it, a touch smaller pressed.
public struct KOSButtonStyle: ButtonStyle {
  public enum Kind { case primary, secondary, ghost, danger }

  private let kind: Kind
  private let capsule: Bool
  private let small: Bool
  private let large: Bool
  private let round: CGFloat?
  private let reach: CGFloat

  /// `capsule` for a button inside something round, such as the session bar, whose corners a small radius would fight;
  /// `small` for one among words, as the extension's .btn--sm is; `large` for one a thumb presses, on a phone, at
  /// least 44 points high and as wide as it is given; `round` for a circle of that size holding a symbol, the send
  /// button, which with nothing to do greys on the line rather than fading, as the dashboard's .send does; `reach` for how far
  /// above and below what is drawn a press still counts: room the button takes, given back by negative padding outside
  /// it, as none given back within it is pressed.
  public init(_ kind: Kind = .secondary, capsule: Bool = false, small: Bool = false, large: Bool = false, round: CGFloat? = nil, reach: CGFloat = 0) {
    self.kind = kind
    self.reach = reach
    self.capsule = capsule
    self.small = small
    self.large = large
    self.round = round
  }

  public func makeBody(configuration: Configuration) -> some View {
    StyledButton(kind: kind, radius: capsule ? StyledButton.capsule : large ? Theme.radiusMd : Theme.radiusSm, small: small, large: large, round: round, reach: reach, configuration: configuration)
  }

  private struct StyledButton: View {
    let kind: Kind
    let radius: CGFloat
    let small: Bool
    let large: Bool
    let round: CGFloat?
    let reach: CGFloat
    let configuration: ButtonStyleConfiguration
    @Environment(\.isEnabled) private var enabled
    @Environment(\.kosLabelsGiveWay) private var givesWay
    @State private var hovering = false

    /// A capsule's ends are circular: continuous corners past half the height overshoot, and the fill and its inset
    /// edge overshoot apart, leaving a ghost line at each end.
    private var shape: RoundedRectangle {
      RoundedRectangle(cornerRadius: radius, style: radius >= Self.capsule ? .circular : .continuous)
    }

    static let capsule: CGFloat = 999

    var body: some View {
      let lit = hovering && enabled
      if let round {
        configuration.label
          .foregroundStyle(enabled ? foreground(lit) : Theme.faint)
          .frame(width: round, height: round)
          .background(enabled ? background(lit: lit, pressed: false) : Theme.line, in: Circle())
          .scaleEffect(configuration.isPressed ? 0.97 : 1)
          .contentShape(Circle())
          .onHover { hovering = $0 }
          .pointingHand(enabled)
          .animation(Theme.hover, value: lit)
          .animation(Theme.press, value: configuration.isPressed)
      } else {
        LabelFit(givesWay: givesWay || large) { configuration.label }
          .font(.kos(small ? .detail : large ? .body : .control, .semibold))
          .foregroundStyle(foreground(lit))
          .padding(.horizontal, small ? 8 : large ? 16 : 12)
          .padding(.vertical, small ? 3 : large ? 11 : 6.5)
          .frame(maxWidth: large ? .infinity : nil, minHeight: large ? 44 : nil)
          .background(background(lit: lit, pressed: configuration.isPressed), in: shape)
          .overlay(shape.strokeBorder(border(lit)))
          .scaleEffect(configuration.isPressed ? 0.97 : 1)
          .opacity(enabled ? 1 : 0.45)
          .padding(.vertical, reach)
          .contentShape(Rectangle())
          .onHover { hovering = $0 }
          .pointingHand(enabled)
          .animation(Theme.hover, value: lit)
          .animation(Theme.press, value: configuration.isPressed)
      }
    }

    private func foreground(_ lit: Bool) -> Color {
      switch kind {
      case .primary: return Theme.onAccent
      case .secondary: return Theme.text
      case .ghost: return lit ? Theme.text : Theme.muted
      case .danger: return Theme.danger
      }
    }

    private func background(lit: Bool, pressed: Bool) -> Color {
      switch kind {
      case .primary: return pressed ? Theme.accent.opacity(0.8) : lit ? Theme.accentLit : Theme.accent
      case .secondary: return pressed ? Theme.line : lit ? Theme.line.opacity(0.7) : Theme.panel2
      case .ghost: return pressed ? Theme.line : lit ? Theme.panel2 : .clear
      case .danger: return pressed ? Theme.danger.opacity(0.24) : lit ? Theme.danger.opacity(0.17) : Theme.danger.opacity(0.1)
      }
    }

    private func border(_ lit: Bool) -> Color {
      switch kind {
      case .primary: return .clear
      case .secondary: return lit ? Theme.lineStrong : Theme.line
      case .ghost: return .clear
      case .danger: return Theme.danger.opacity(lit ? Theme.edge : 0.25)
      }
    }
  }
}

/// A link: KOS's blue, underlined under the pointer, with an arrow that says it leaves the app.
public struct KOSLink: View {
  private let title: String
  private let url: URL
  private let size: CGFloat
  private let help: String
  private let quiet: Bool
  private let reach: CGFloat?
  @Environment(\.openURL) private var open
  @State private var hovering = false

  /// `help`: its tooltip, the address unless the title may be cut. `quiet`: muted until pointed at, with no arrow, as in a menu.
  /// `reach`: how tall it is pressed.
  public init(_ title: String, to url: URL, size: CGFloat = 12, help: String? = nil, quiet: Bool = false, reach: CGFloat? = nil) {
    self.reach = reach
    self.quiet = quiet
    self.help = help ?? url.absoluteString
    self.title = title
    self.url = url
    self.size = size
  }

  public var body: some View {
    Button {
      open(url)
    } label: {
      HStack(spacing: 3) {
        Text(title).underline(hovering)
        if !quiet {
          Image(systemName: "arrow.up.right")
            .font(.system(size: size * 0.72, weight: .bold))
            .offset(x: hovering ? 1.5 : 0, y: hovering ? -1.5 : 0)
        }
      }
      .font(.system(size: size, weight: quiet ? .regular : .medium))
      .foregroundStyle(quiet ? (hovering ? Theme.accent : Theme.muted) : hovering ? Theme.accentLit : Theme.accent)
      .frame(minHeight: reach)
      .contentShape(Rectangle())
    }
    .buttonStyle(.plain)
    .onHover { hovering = $0 }
    .pointingHand()
    .animation(Theme.hover, value: hovering)
    .help(help)
  }
}

extension View {
  /// The pointing hand over something clickable, balanced however the pointer leaves.
  public func pointingHand(_ on: Bool = true) -> some View {
    modifier(PointingHand(on: on))
  }
}

private struct PointingHand: ViewModifier {
  let on: Bool
  @State private var pushed = false

  func body(content: Content) -> some View {
    #if os(macOS)
    content
      .onHover { inside in
        if inside && on && !pushed {
          NSCursor.pointingHand.push()
          pushed = true
        } else if !inside && pushed {
          NSCursor.pop()
          pushed = false
        }
      }
      .onDisappear {
        if pushed {
          NSCursor.pop()
          pushed = false
        }
      }
    #else
    // A finger has no cursor to change; a pointer on an iPad is answered by the control's own hover.
    content
    #endif
  }
}

/// One choice of a few, as chips: the chosen one lit, the rest answering the pointer.
public struct KOSChoices<Value: Hashable>: View {
  private let options: [(value: Value, label: String)]
  private let selected: Value
  private let choose: (Value) -> Void
  private let paired: Bool
  private let size: ChipSize

  /// `paired`: short of one row, two and two rather than one left over. `size`: other than `desk`, the message box's
  /// menu's own, a thumb's answering past what is drawn.
  public init(_ options: [(value: Value, label: String)], selected: Value, paired: Bool = false, size: ChipSize = .desk, choose: @escaping (Value) -> Void) {
    self.paired = paired
    self.size = size
    self.options = options
    self.selected = selected
    self.choose = choose
  }

  public var body: some View {
    if paired {
      ViewThatFits(in: .horizontal) {
        flow
        VStack(spacing: rows) {
          ForEach(Array(stride(from: 0, to: options.count, by: 2)), id: \.self) { i in
            HStack(spacing: 6) {
              ForEach(options[i..<min(i + 2, options.count)], id: \.value) { chip($0, wide: true) }
            }
          }
        }
      }
    } else {
      flow
    }
  }

  /// Between rows: a thumb's chips have it in their reach.
  private var rows: CGFloat { size == .thumb ? 0 : 6 }

  /// The kit's .chips wrap: a row too long for the card goes on under itself.
  private var flow: some View {
    ChipFlow(spacing: 6, rows: rows) { ForEach(options, id: \.value) { chip($0, wide: false) } }
  }

  private func chip(_ option: (value: Value, label: String), wide: Bool) -> some View {
    Button { choose(option.value) } label: { Text(option.label).frame(maxWidth: wide ? .infinity : nil) }
      .buttonStyle(ChipStyle(selected: option.value == selected, size: size))
  }
}

private struct LabelsGiveWayKey: EnvironmentKey {
  #if os(iOS)
  static let defaultValue = true
  #else
  static let defaultValue = false
  #endif
}

extension EnvironmentValues {
  /// A button's or a chip's words may be given less than their own width: on a phone, where the owner's text size can
  /// outgrow the screen, and for a label that says itself what is cut (`NamedLabel`). Elsewhere never.
  public var kosLabelsGiveWay: Bool {
    get { self[LabelsGiveWayKey.self] }
    set { self[LabelsGiveWayKey.self] = newValue }
  }
}

/// A button's label on one line, never narrower than its words, wider when it asks (`maxWidth: .infinity`): a row
/// with no room for it moves it, never squeezes it. One that `givesWay` is as its row makes it.
private struct LabelFit<Label: View>: View {
  let givesWay: Bool
  @ViewBuilder let label: Label

  var body: some View {
    if givesWay { label } else { AtLeastItsOwn { label.lineLimit(1) } }
  }

  private struct AtLeastItsOwn: Layout {
    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
      guard let label = subviews.first else { return .zero }
      return label.sizeThatFits(offer(proposal.width, label))
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
      subviews.first?.place(at: bounds.origin, proposal: offer(bounds.width, subviews[0]))
    }

    private func offer(_ width: CGFloat?, _ label: LayoutSubview) -> ProposedViewSize {
      ProposedViewSize(width: width.map { max($0, label.sizeThatFits(.unspecified).width) }, height: nil)
    }
  }
}

/// A button's words with a name of any length after them: the words always whole, the name cut in its middle when the
/// row is short of room, all of it in the tooltip and for a screen reader.
public struct NamedLabel: View {
  private let words: String
  private let name: String

  public init(_ words: String, name: String) {
    self.words = words
    self.name = CalendarText.line(name)
  }

  public var body: some View {
    HStack(spacing: 0) {
      Text(verbatim: words + " ").fixedSize()
      Text(verbatim: name).truncationMode(.middle)
    }
    .lineLimit(1)
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(Text(verbatim: "\(words) \(name)"))
    .help(Text(verbatim: "\(words) \(name)"))
  }
}

/// A question's foot: No at the left, the ways to say yes at the right, and under one another where they do not fit,
/// so nothing is ever over No.
public struct AnswerRow: Layout {
  private let spacing: CGFloat

  public init(spacing: CGFloat = 8) {
    self.spacing = spacing
  }

  public func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
    let (no, yes, beside) = measure(proposal.width, subviews)
    let least = beside ? no.width + spacing + yes.width : max(no.width, yes.width)
    let width = proposal.width.flatMap { $0.isFinite ? $0 : nil } ?? least
    return CGSize(width: max(width, least), height: beside ? max(no.height, yes.height) : yes.height + spacing + no.height)
  }

  public func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
    let (_, yes, _) = measure(bounds.width, subviews)
    subviews[0].place(at: CGPoint(x: bounds.minX, y: bounds.maxY), anchor: .bottomLeading, proposal: .unspecified)
    subviews[1].place(at: CGPoint(x: bounds.maxX, y: bounds.minY), anchor: .topTrailing, proposal: ProposedViewSize(yes))
  }

  private func measure(_ width: CGFloat?, _ subviews: Subviews) -> (no: CGSize, yes: CGSize, beside: Bool) {
    precondition(subviews.count == 2, "a No and its yeses")
    let no = subviews[0].sizeThatFits(.unspecified)
    guard let width, width.isFinite else { return (no, subviews[1].sizeThatFits(.unspecified), true) }
    let room = max(0, width - no.width - spacing)
    let yes = subviews[1].sizeThatFits(ProposedViewSize(width: room, height: nil))
    if yes.width <= room { return (no, yes, true) }
    return (no, subviews[1].sizeThatFits(ProposedViewSize(width: width, height: nil)), false)
  }
}

/// Chips left to right, on to the next line when the next one does not fit, as flex-wrap lays them.
/// `trailing` for a dialog's buttons, each line at the right. One wider than a whole line is offered the line, and
/// the row says how wide it came out, so what is beside it is pushed and never covered.
public struct ChipFlow: Layout {
  let spacing: CGFloat
  let between: CGFloat
  let trailing: Bool

  /// `rows`: between one row and the next, `spacing` unless told.
  public init(spacing: CGFloat, rows: CGFloat? = nil, trailing: Bool = false) {
    self.spacing = spacing
    between = rows ?? spacing
    self.trailing = trailing
  }

  public func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
    let rows = self.rows(subviews, width: proposal.width ?? .infinity)
    // As wide as offered, as a block of flex-wrap is; its widest row when offered any width.
    let widest = rows.map(\.width).max() ?? 0
    let width = max(widest, proposal.width.flatMap { $0.isFinite ? $0 : nil } ?? 0)
    let height = rows.map(\.height).reduce(0, +) + between * CGFloat(max(0, rows.count - 1))
    return CGSize(width: width, height: height)
  }

  public func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
    var y = bounds.minY
    for row in rows(subviews, width: bounds.width) {
      var x = trailing ? bounds.maxX - row.width : bounds.minX
      for i in row.items {
        let size = size(subviews[i], in: bounds.width)
        subviews[i].place(at: CGPoint(x: x, y: y), proposal: ProposedViewSize(size))
        x += size.width + spacing
      }
      y += row.height + between
    }
  }

  private struct Row {
    var items: [Int] = []
    var width: CGFloat = 0
    var height: CGFloat = 0
  }

  private func size(_ view: LayoutSubview, in width: CGFloat) -> CGSize {
    let own = view.sizeThatFits(.unspecified)
    return own.width <= width ? own : view.sizeThatFits(ProposedViewSize(width: width, height: nil))
  }

  private func rows(_ subviews: Subviews, width: CGFloat) -> [Row] {
    var rows: [Row] = []
    var row = Row()
    for (i, view) in subviews.enumerated() {
      let size = size(view, in: width)
      let next = row.items.isEmpty ? size.width : row.width + spacing + size.width
      if !row.items.isEmpty && next > width {
        rows.append(row)
        row = Row()
      }
      row.width = row.items.isEmpty ? size.width : row.width + spacing + size.width
      row.height = max(row.height, size.height)
      row.items.append(i)
    }
    if !row.items.isEmpty { rows.append(row) }
    return rows
  }
}

/// A chip: lit when chosen, lighter under the pointer, a touch smaller pressed.
public struct ChipStyle: ButtonStyle {
  private let selected: Bool
  private let size: ChipSize

  public init(selected: Bool, size: ChipSize = .desk) {
    self.selected = selected
    self.size = size
  }

  public func makeBody(configuration: Configuration) -> some View {
    Chip(selected: selected, size: size, configuration: configuration)
  }

  private struct Chip: View {
    let selected: Bool
    let size: ChipSize
    let configuration: ButtonStyleConfiguration
    @Environment(\.kosLabelsGiveWay) private var givesWay
    @State private var hovering = false

    var body: some View {
      LabelFit(givesWay: givesWay) { configuration.label }
        // The kit's .box-menu-chips weigh their words alike and stand on the panel until chosen or pointed at.
        .font(size == .desk ? .kos(.detail, selected ? .semibold : .medium) : size.words)
        .foregroundStyle(selected ? Theme.accent : hovering ? Theme.text : Theme.muted)
        // The kit's .chips button: 0.3rem by 0.65rem around a line of 1.4, 28 high.
        .padding(.horizontal, 10.5)
        .padding(.vertical, 6.5)
        .frame(minHeight: size == .desk ? nil : size.height)
        .background(ground, in: RoundedRectangle(cornerRadius: Theme.radiusSm, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: Theme.radiusSm, style: .continuous).strokeBorder(selected ? Theme.accent.opacity(Theme.edge) : hovering ? Theme.lineStrong : Theme.line))
        .scaleEffect(configuration.isPressed ? 0.97 : 1)
        .frame(minWidth: size == .thumb ? RoundFace.reach : nil, minHeight: size == .thumb ? RoundFace.reach : nil)
        .contentShape(Rectangle())
        .onHover { hovering = $0 }
        .pointingHand()
        .animation(Theme.hover, value: hovering)
        .animation(Theme.hover, value: selected)
    }

    private var ground: Color {
      if selected { return Theme.accent.opacity(Theme.tint) }
      if size == .desk { return hovering ? Theme.line.opacity(0.7) : Theme.panel2 }
      return hovering ? Theme.panel2 : Theme.panel
    }
  }
}

/// Minutes in the shortest words: "45 min", "2 h", "1 h 30".
public func minutesWords(_ minutes: Int) -> String {
  if minutes < 60 { return "\(minutes) min" }
  let hours = minutes / 60, rest = minutes % 60
  return rest == 0 ? "\(hours) h" : "\(hours) h \(rest)"
}

/// The time a session has left, as KOS for Chrome says it: "12 min left".
public func minutesLeft(until: Date, now: Date) -> String {
  let minutes = Int((until.timeIntervalSince(now) / 60).rounded(.up))
  return minutes <= 1 ? "under a minute left" : "\(minutesWords(minutes)) left"
}

/// How long KOS has been at it, as the web kit's formatElapsed says it: "45s", "3m 20s", "1h 4m".
public func elapsedWords(_ seconds: TimeInterval) -> String {
  let total = max(0, Int(seconds.rounded()))
  if total < 60 { return "\(total)s" }
  let minutes = total / 60
  if minutes < 60 { return "\(minutes)m \(total % 60)s" }
  return "\(minutes / 60)h \(minutes % 60)m"
}

/// What is left before an ask answers itself, as the prompt counts it: "42s", "2m 05s".
public func secondsLeft(until: Date, now: Date) -> String {
  let left = max(0, Int(until.timeIntervalSince(now).rounded(.up)))
  return left < 60 ? "\(left)s" : "\(left / 60)m \(String(format: "%02d", left % 60))s"
}

/// A text field on the page's own well, with its label above it when it has one. `secure` masks what is typed, as a
/// password's field does (a one-time code's box); `lines` lets it grow down over that many lines (an event's notes).
public struct KOSField: View {
  private let label: String?
  private let placeholder: String
  @Binding private var text: String
  private let mono: Bool
  private let secure: Bool
  private let lines: ClosedRange<Int>?
  private let keys: FocusState<Bool>.Binding?
  @FocusState private var own: Bool
  @Environment(\.isEnabled) private var enabled

  /// `keys`: whether it has the keys, for one that gives them to it. Disabled, its words are there to read.
  public init(
    _ label: String?, placeholder: String, text: Binding<String>, mono: Bool = false, secure: Bool = false, lines: ClosedRange<Int>? = nil,
    keys: FocusState<Bool>.Binding? = nil
  ) {
    self.label = label
    self.placeholder = placeholder
    _text = text
    self.mono = mono
    self.secure = secure
    self.lines = lines
    self.keys = keys
  }

  private var font: Font { .kos(.dense, design: mono ? .monospaced : .default) }

  public var body: some View {
    VStack(alignment: .leading, spacing: 5) {
      if let label { Text(label).font(.kos(.small, .medium)).foregroundStyle(Theme.muted) }
      // The placeholder drawn under the field: a prompt takes the field's own colour, and an empty field read as filled.
      Group {
        if secure {
          SecureField("", text: $text)
        } else if let lines {
          TextField("", text: $text, axis: .vertical).lineLimit(lines)
        } else {
          TextField("", text: $text)
        }
      }
        .focused(keys ?? $own)
        .textFieldStyle(.plain)
        .font(font)
        .foregroundStyle(enabled ? Theme.text : Theme.muted)
        .overlay(alignment: lines == nil ? .leading : .topLeading) {
          if text.isEmpty {
            Text(placeholder).font(font).foregroundStyle(Theme.faint).allowsHitTesting(false)
          }
        }
        .accessibilityLabel(label ?? placeholder)
        .modifier(OneLine(font: font, on: lines == nil))
        .padding(.horizontal, 10)
        .padding(.vertical, 8)
        .background(Theme.bg, in: RoundedRectangle(cornerRadius: Theme.radiusSm, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: Theme.radiusSm, style: .continuous).strokeBorder(Theme.line))
    }
  }
}

/// A field of one line, as tall as a line of its font. Left to itself, one in a window opened while the Mac was busy was
/// now and then two points taller, for as long as the window stood, with all below pushed down.
struct OneLine: ViewModifier {
  let font: Font
  let on: Bool

  func body(content: Content) -> some View {
    if on {
      Text(verbatim: " ").font(font).hidden().frame(maxWidth: .infinity, alignment: .leading).overlay { content }
    } else {
      content
    }
  }
}

/// An on/off switch in KOS's colours.
public struct KOSSwitch: View {
  private let isOn: Bool
  private let reach: CGFloat?
  private let set: (Bool) -> Void

  /// `reach`: how large it is pressed, past what is drawn at its end.
  public init(isOn: Bool, reach: CGFloat? = nil, set: @escaping (Bool) -> Void) {
    self.isOn = isOn
    self.reach = reach
    self.set = set
  }

  @State private var hovering = false
  /// Off, the knob is the page's light: the text's in dark, the panel's white in light, as a switch on paper is.
  private static let offKnob = Color(dark: Theme.Dark.text, light: Theme.Light.panel)

  public var body: some View {
    Button {
      set(!isOn)
    } label: {
      Capsule()
        .fill(isOn ? (hovering ? Theme.accentLit : Theme.accent) : (hovering ? Theme.faint : Theme.track))
        .frame(width: 34, height: 20)
        .overlay(alignment: isOn ? .trailing : .leading) {
          Circle().fill(isOn ? Theme.onAccent : Self.offKnob).frame(width: 14, height: 14).padding(3)
        }
        .animation(Theme.hover, value: isOn)
        .animation(Theme.hover, value: hovering)
        .frame(minWidth: reach, minHeight: reach, alignment: .trailing)
        .contentShape(Rectangle())
    }
    .buttonStyle(.plain)
    .onHover { hovering = $0 }
    .pointingHand()
    .accessibilityAddTraits(.isToggle)
    .accessibilityValue(isOn ? "On" : "Off")
  }
}

/// A command for the owner to run in Terminal, on the code block's ground,
/// selectable, with Copy beside it. Copying is the app's to do: `copied`
/// says it was, for a moment.
public struct CommandBox: View {
  private let command: String
  private let copied: Bool
  private let copy: () -> Void

  public init(_ command: String, copied: Bool = false, copy: @escaping () -> Void) {
    self.command = command
    self.copied = copied
    self.copy = copy
  }

  public var body: some View {
    let shape = RoundedRectangle(cornerRadius: Theme.radiusSm, style: .continuous)
    HStack(alignment: .center, spacing: 8) {
      Text(command).font(.kos(.small, design: .monospaced)).foregroundStyle(Theme.text)
        .textSelection(.enabled).fixedSize(horizontal: false, vertical: true)
        .frame(maxWidth: .infinity, alignment: .leading)
      // One width whatever it says: the wider word sits under the shown one, unseen.
      Button(action: copy) {
        ZStack {
          Text("Copied").hidden()
          Text(copied ? "Copied" : "Copy")
        }
      }
      .buttonStyle(KOSButtonStyle(.secondary, small: true))
      .accessibilityLabel(copied ? "Copied" : "Copy the command")
    }
    .padding(.leading, 10).padding(.trailing, 6).padding(.vertical, 6)
    .background(Theme.panel2, in: shape)
    .overlay(shape.strokeBorder(Theme.line, lineWidth: 1))
  }
}
