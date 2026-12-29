import DeviceCore
import SwiftUI

extension ChatModel {
  /// The chat as its header tells it.
  public var headState: ChatHead.State {
    .init(
      link: headLink, working: working, waiting: max(asks.count + (consent == nil ? 0 : 1), waiting == nil ? 0 : 1),
      held: heldByOwner, outside: outside, pausedHere: pausedHere)
  }

  var headLink: ChatHead.Link {
    guard paired else { return .unpaired }
    switch link {
    case .connected: return silent ? .silent : starting ? .connecting : .on
    case .connecting, nil: return .connecting
    case .offline: return .away
    case .disconnected: return .off
    case .notThere: return .elsewhere
    case .untrusted, .addressRefused, .removed, .replaced, .outdated: return .refused
    }
  }

  /// Why KOS cannot be asked, as the header says it, for VoiceOver to add to the message box, which keeps its own words;
  /// empty while it can.
  public var whyOff: String {
    let row = ChatHead.row(.init(link: headLink))
    return headLink == .on ? "" : row.under ?? row.line
  }

  /// The chat's name, or that this is a new one.
  public var headName: String { conversation == nil ? ChatHead.Words.newChat : title }
}

extension BlobMood {
  init(_ face: ChatHead.Face) {
    switch face {
    case .idle: self = .idle
    case .working: self = .working
    case .needsYou: self = .needsYou
    case .asleep: self = .asleep
    }
  }
}

/// A chat's header in KOS for Mac and KOS for iPhone, as `ChatHead` draws it on the dashboard's phone and in KOS for
/// Chrome: KOS's face; who is on the other end, or why they are not, with what waits on the owner and whether the chat
/// read outside text as amber marks beside it; and the chat's name under that, which opens the chats. What it says in
/// each state is `ChatHead.row`. Its view wears `menuCardHost()`, where the marks' menu is drawn.
public struct ChatHeadBar<Who: View, Acts: View>: View {
  @ObservedObject private var chat: ChatModel
  private let open: Bool
  private let rows: Double
  private let chats: () -> Void
  private let waiting: () -> Void
  private let who: ((ChatHead.Row) -> Who)?
  private let acts: Acts
  @State private var card: Bool
  @State private var hovering = false
  @AccessibilityFocusState private var named: Bool

  /// `open`: the chats are up. `rows` is how tall a row of the marks' menu is: `tap` on a phone. `waiting` brings what waits on the owner into sight. `who` is drawn for line one's words,
  /// where there are several KOS to choose from. `card`: the marks' menu is up from the first, for a picture. `acts` are the
  /// buttons at its end.
  public init(
    _ chat: ChatModel, open: Bool, rows: Double = ChatHead.Look.Menu.row, chats: @escaping () -> Void, waiting: @escaping () -> Void, who: ((ChatHead.Row) -> Who)?, card: Bool = false, @ViewBuilder acts: () -> Acts
  ) {
    self.chat = chat
    self.open = open
    self.rows = rows
    self.chats = chats
    self.waiting = waiting
    self.who = who
    _card = State(initialValue: card)
    self.acts = acts()
  }

  private typealias Look = ChatHead.Look

  public var body: some View {
    let row = ChatHead.row(chat.headState)
    HStack(spacing: 0) {
      HStack(spacing: Look.gap) {
        KOSFace(size: Look.face, mood: BlobMood(row.face), look: chat.face, bang: row.hand == 0).allowsHitTesting(false)
        VStack(alignment: .leading, spacing: 0) {
          HStack(spacing: 7) {
            if let who { who(row) } else { ChatHeadLine(row) }
            if row.hand > 0 || row.globe { marks(row).transition(.scale(scale: 0.6).combined(with: .opacity)) }
          }
          name(row).allowsHitTesting(false)
        }
        // The room is the names' first.
        .layoutPriority(1)
        Spacer(minLength: 0)
      }
      .frame(minHeight: Look.tap)
      // The whole of face and words is one press, under what is drawn on it.
      .background { if chat.usable { opener(row) } }
      // Under all of it, the chat's name still in sight.
      .menuCard(ChatHead.Words.outside, isOpen: $card, snug: true) { offered(row) }
      acts
    }
    .padding(.leading, 16)
    .padding(.trailing, 4)
    .frame(minHeight: Look.height)
    .animation(Theme.spring, value: row)
    .animation(Theme.spring, value: open)
    .onChange(of: row.globe) { _, globe in if !globe { card = false } }
  }

  private func opener(_ row: ChatHead.Row) -> some View {
    Button(action: chats) { Color.clear.contentShape(Rectangle()) }
      .buttonStyle(.plain)
      .onHover { hovering = $0 }
      .pointingHand()
      .accessibilityLabel("Chats, \(chat.headName)")
      .accessibilityFocused($named)
      #if os(macOS)
        .help("Switch chat")
      #endif
  }

  private func name(_ row: ChatHead.Row) -> some View {
    HStack(spacing: 3) {
      Text(row.under ?? chat.headName).lineLimit(1).truncationMode(.tail).contentTransition(.opacity)
      if chat.usable {
        Image(systemName: "chevron.down").font(.system(size: 9 * KOSType.dense.scaled / KOSType.dense.rawValue, weight: .semibold)).rotationEffect(.degrees(open ? 180 : 0))
      }
    }
    .font(.kos(.dense))
    .foregroundStyle(hovering || open ? Theme.text : Theme.muted)
    .accessibilityElement(children: .combine)
    // The press under it says the name.
    .accessibilityHidden(chat.usable)
  }

  private func waits(_ row: ChatHead.Row) -> String { "\(row.hand) \(ChatHead.Words.waiting)" }

  private func marks(_ row: ChatHead.Row) -> some View {
    Button {
      // What waits alone is gone to at once; what was read has a choice to make.
      if row.globe { card.toggle() } else { waiting() }
    } label: {
      HStack(spacing: 7) {
        if row.hand > 0 {
          HStack(spacing: 3) {
            Image(systemName: "hand.raised")
            Text("\(row.hand)").monospacedDigit().contentTransition(.numericText())
          }
        }
        if row.globe { Image(systemName: "globe") }
      }
      .font(.kos(.dense, .semibold))
      .foregroundStyle(Theme.warn)
      .fixedSize()
      // Drawn at the line's height, pressed over a finger's box that goes up from the name and leaves the name its own.
      .padding(EdgeInsets(top: 24, leading: 12, bottom: 4, trailing: 12))
      .contentShape(Rectangle())
    }
    .buttonStyle(.plain)
    .pointingHand()
    .padding(EdgeInsets(top: -24, leading: -12, bottom: -4, trailing: -12))
    .accessibilityLabel([row.hand > 0 ? waits(row) : nil, row.globe ? ChatHead.Words.outside : nil].compactMap { $0 }.joined(separator: ", "))
  }

  /// The marks' menu: the chat trusted again, and to what waits.
  private func offered(_ row: ChatHead.Row) -> some View {
    VStack(alignment: .leading, spacing: 1) {
      Text(ChatHead.Words.outside).font(.kos(.dense)).foregroundStyle(Theme.muted).padding(.horizontal, Look.Menu.inset).padding(.vertical, Look.Menu.head)
        // The menu's own name to VoiceOver.
        .accessibilityHidden(true)
      verb(ChatHead.Words.trust) {
        chat.trust()
        // The mark it was pressed from goes with what it marked.
        named = true
      }
      if row.hand > 0 { verb(waits(row), act: waiting) }
    }
    .padding(Look.Menu.pad)
    .fixedSize()
  }

  private func verb(_ words: String, act: @escaping () -> Void) -> some View {
    MenuRow(height: rows, inset: Look.Menu.inset) {
      card = false
      act()
    } content: { _ in Text(words).font(.kos(.dense)) }
  }
}

extension ChatHeadBar where Who == EmptyView {
  public init(_ chat: ChatModel, open: Bool, rows: Double = ChatHead.Look.Menu.row, chats: @escaping () -> Void, waiting: @escaping () -> Void, card: Bool = false, @ViewBuilder acts: () -> Acts) {
    self.init(chat, open: open, rows: rows, chats: chats, waiting: waiting, who: nil, card: card, acts: acts)
  }
}

/// Line one's words in their tone, fading to the next.
public struct ChatHeadLine: View {
  private let row: ChatHead.Row
  private let words: String

  /// `words` in place of the row's, where which KOS it is belongs on the line.
  public init(_ row: ChatHead.Row, words: String? = nil) {
    self.row = row
    self.words = words ?? row.line
  }

  private var tint: Color {
    switch row.tone {
    case .text: Theme.text
    case .warn: Theme.warn
    case .muted: Theme.muted
    }
  }

  public var body: some View {
    Text(words).font(.kos(.body, .semibold)).foregroundStyle(tint).lineLimit(1).truncationMode(.tail).contentTransition(.opacity).allowsHitTesting(false)
  }
}

/// A button at the header's end: a finger's box round a small mark.
public struct ChatHeadButton: View {
  private let symbol: String
  private let label: String
  private let final: Bool
  private let action: () -> Void
  @Environment(\.isEnabled) private var enabled
  @State private var hovering = false

  /// `final` lights as danger under the pointer: Close.
  public init(symbol: String, label: String, final: Bool = false, action: @escaping () -> Void) {
    self.symbol = symbol
    self.label = label
    self.final = final
    self.action = action
  }

  public var body: some View {
    Button(action: action) {
      Image(systemName: symbol)
        .font(.kos(.title))
        .foregroundStyle(!enabled ? Theme.faint : hovering ? (final ? Theme.danger : Theme.text) : Theme.muted)
        // Grown by large text past what is pressed, it keeps its air, and so the bar's margin.
        .padding(.horizontal, 12)
        .frame(minWidth: ChatHead.Look.tap, minHeight: ChatHead.Look.tap)
        .contentShape(Rectangle())
    }
    .buttonStyle(.plain)
    .onHover { hovering = $0 }
    .pointingHand(enabled)
    .animation(Theme.hover, value: hovering)
    .accessibilityLabel(label)
    #if os(macOS)
      .help(label)
    #endif
  }
}
