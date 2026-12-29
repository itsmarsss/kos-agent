import DeviceCore
import SwiftUI

/// What may be done with one message now, by a pointer or a finger, and what does it.
struct MessageActs: Equatable {
  let item: ChatModel.Item
  let entries: [MessageMenu.Entry]
  let words: String
  let time: Date?
  let finger: Bool
  private let chat: ChatModel

  /// Nil where the item is no message, or there is nothing to do with it.
  @MainActor init?(_ item: ChatModel.Item, in chat: ChatModel, finger: Bool) {
    guard let message = chat.message(item) else { return nil }
    // The message in the box is dealt with there, and what sending it replaces is on its way out.
    let inBox = chat.edits(item) || chat.replaces(item)
    entries = inBox ? [] : MessageMenu.entries(message.state, finger: finger, own: message.own, wordless: message.words.isEmpty)
    guard inBox || !entries.isEmpty else { return nil }
    self.item = item
    words = message.words
    time = message.time
    self.finger = finger
    self.chat = chat
  }

  static func == (a: MessageActs, b: MessageActs) -> Bool {
    a.chat === b.chat && a.item == b.item && a.entries == b.entries && a.words == b.words && a.time == b.time && a.finger == b.finger
  }

  var clock: String? { time.map { ChatTimes.clock($0) } }

  /// Select text is the view's own, which has the sheet for it.
  @MainActor func take(_ entry: MessageMenu.Entry) {
    switch entry {
    case .copy: Clipboard.copy(words)
    case .edit, .editNew: chat.edit(item)
    case .retry: chat.retry(item)
    case .drop: chat.drop(item)
    case .select, .undo: break
    }
  }

  @MainActor func focusBox() { chat.focusBox() }
}

/// Where what opens a message's menu stands: beside the owner's bubble, or under KOS's words.
enum MenuSide { case beside, under }

extension View {
  /// A message's menu: under a pointer or by Tab a small mark, a ⋯, or Copy itself where that is all there is; under
  /// a finger's hold the system's own menu, lifting `preview`. VoiceOver has the same as actions.
  @ViewBuilder
  func messageMenu<S: InsettableShape>(_ acts: MessageActs?, preview: S, _ side: MenuSide) -> some View {
    if let acts {
      if acts.finger { modifier(HeldMenu(acts: acts, preview: preview)) } else { modifier(MarkedMenu(acts: acts, side: side)) }
    } else {
      self
    }
  }
}

/// A message reached from the first, its menu open or not, for a picture: no pointer is over a view that is not on screen.
struct ReachedMessage: Equatable {
  let words: String
  var open = false
}

private struct ReachedMessageKey: EnvironmentKey { static let defaultValue: ReachedMessage? = nil }

extension EnvironmentValues {
  var reachedMessage: ReachedMessage? {
    get { self[ReachedMessageKey.self] }
    set { self[ReachedMessageKey.self] = newValue }
  }
}

/// The menu's entries as VoiceOver's actions, which it names from the last given.
private struct SpokenActs: ViewModifier {
  let entries: [MessageMenu.Entry]
  let take: (MessageMenu.Entry) -> Void

  func body(content: Content) -> some View {
    content.accessibilityActions { ForEach(entries.reversed(), id: \.self) { entry in Button(entry.word) { take(entry) } } }
  }
}

private struct MarkedMenu: ViewModifier {
  let acts: MessageActs
  let side: MenuSide
  @State private var hovered = false
  @State private var open = false
  @State private var copied = false
  /// What is left of the bubble in the thread, and what the mark takes of it with the time.
  @State private var room: CGFloat = .infinity
  @State private var wide: CGFloat = 0
  /// Opened from the keyboard, which goes back to the mark when nothing was taken.
  @State private var keyed = false
  @State private var took = false
  @FocusState private var focused: Bool
  @Environment(\.reachedMessage) private var reached
  @Environment(\.accessibilityVoiceOverEnabled) private var spoken

  private typealias Look = MessageMenu.Look
  private var shown: Bool { !acts.entries.isEmpty && (hovered || open || focused || copied) }
  private var copies: Bool { acts.entries == [.copy] }
  /// The time is beside Copy, and not in what the mark says of itself.
  private var fits: Bool { side == .under || room >= wide + Look.Mark.gap + Look.Mark.time }

  func body(content: Content) -> some View {
    content
      .modifier(SpokenActs(entries: acts.entries, take: acts.take))
      .overlay(alignment: .bottomLeading) {
        placed.opacity(shown ? 1 : Self.unseen).allowsHitTesting(shown).animation(Theme.hover, value: shown)
          // VoiceOver has the entries on the message itself; Full Keyboard Access comes to the mark.
          .accessibilityHidden(spoken || acts.entries.isEmpty).disabled(acts.entries.isEmpty)
      }
      .onGeometryChange(for: CGFloat.self) { $0.frame(in: .scrollView).minX } action: { room = $0 }
      // The pointer is on the message all the way to its mark.
      .padding(reach)
      .contentShape(Rectangle())
      .onHover { hovered = $0 }
      .padding(reach.negative)
      .zIndex(shown ? 1 : 0)
      .onAppear {
        guard let reached, reached.words == acts.words else { return }
        (hovered, open) = (true, reached.open)
      }
      .onChange(of: open) { _, now in
        if now { (keyed, took) = (focused, false) } else if keyed, !took { focused = true } else { acts.focusBox() }
      }
      // What it held is not what may be done now: it shuts, and never opens again by itself.
      .onChange(of: acts.entries) { open = false }
      .task(id: copied) {
        guard copied else { return }
        try? await Task.sleep(for: Self.said)
        if !Task.isCancelled { copied = false }
      }
  }

  /// Not there to the eye; at none at all it would be out of the keyboard's reach too.
  private static let unseen = 0.001

  /// How long Copy says that it did.
  private static let said: Duration = .seconds(1.4)

  private var reach: EdgeInsets {
    side == .beside ? EdgeInsets(top: 0, leading: Look.Mark.size + Look.Mark.gap, bottom: 0, trailing: 0) : EdgeInsets(top: 0, leading: 0, bottom: Look.Under.height, trailing: 0)
  }

  @ViewBuilder private var placed: some View {
    switch side {
    case .beside:
      HStack(spacing: Look.Mark.time) {
        // A menu has the time at its head.
        if copies { time.opacity(fits ? 1 : 0) }
        mark
      }
      .fixedSize()
      .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { wide = $0 }
      .frame(width: 0, alignment: .trailing)
      .offset(x: -Look.Mark.gap, y: -5)
    case .under:
      HStack(spacing: 2) {
        mark
        time
      }
      .frame(height: Look.Under.height)
      .offset(x: Look.Under.inset, y: Look.Under.height)
    }
  }

  @ViewBuilder private var time: some View {
    if let time = acts.time { MessageTime(time, shown: shown).accessibilityHidden(true) }
  }

  @ViewBuilder private var mark: some View {
    if copies {
      IconButton(symbol: copied ? "checkmark" : "doc.on.doc", label: copied ? MessageMenu.Words.copied : MessageMenu.Words.copy, help: fits ? nil : acts.clock) {
        acts.take(.copy)
        copied = true
      }
      .focused($focused)
    } else {
      IconButton(symbol: "ellipsis", label: MessageMenu.Words.more, tint: Theme.text, lit: open) { open.toggle() }
        .focused($focused)
        .menuCard(MessageMenu.Words.more, isOpen: $open, snug: true, trailing: true) {
          MenuList(options: acts.entries.map { MenuOption($0, $0.word, danger: $0 == .drop) }, selected: nil, does: true, checks: false) { entry in
            took = entry != nil
            open = false
            if let entry { acts.take(entry) }
          } head: {
            if let clock = acts.clock { MenuHead(clock) }
          }
        }
    }
  }
}

extension EdgeInsets {
  fileprivate var negative: EdgeInsets { EdgeInsets(top: -top, leading: -leading, bottom: -bottom, trailing: -trailing) }
}

private struct HeldMenu<S: InsettableShape>: ViewModifier {
  let acts: MessageActs
  let preview: S
  @State private var selecting = false

  func body(content: Content) -> some View {
    content
      // The hold is the menu's: words selected in place would take it.
      .textSelection(.disabled)
      #if os(iOS)
        .contentShape(.contextMenuPreview, preview)
      #endif
      .contextMenu {
        if !acts.entries.isEmpty {
          Section(acts.clock ?? "") {
            ForEach(acts.entries, id: \.self) { entry in
              Button(role: entry == .drop ? .destructive : nil) { take(entry) } label: { Label(entry.word, systemImage: Self.symbol(entry)) }
            }
          }
        }
      }
      .modifier(SpokenActs(entries: acts.entries, take: take))
      .sheet(isPresented: $selecting) { SelectText(words: acts.words) }
  }

  private func take(_ entry: MessageMenu.Entry) {
    if entry == .select { selecting = true } else { acts.take(entry) }
  }

  private static func symbol(_ entry: MessageMenu.Entry) -> String {
    switch entry {
    case .copy: "doc.on.doc"
    case .select: "character.cursor.ibeam"
    case .edit, .editNew: "pencil"
    case .retry: "arrow.clockwise"
    case .undo: "arrow.uturn.backward"
    case .drop: "trash"
    }
  }
}

/// Over the box's words while a message is edited in it: that it is, the × that puts everything back, and the files
/// that go with it by name.
public struct EditingLine: View {
  @ObservedObject private var chat: ChatModel
  private let reach: CGFloat

  /// `reach`: how large the × is pressed.
  public init(chat: ChatModel, reach: CGFloat = MessageMenu.Look.Mark.size) {
    self.chat = chat
    self.reach = reach
  }

  public var body: some View {
    if let editing = chat.editing {
      VStack(alignment: .leading, spacing: 4) {
        HStack(spacing: 8) {
          Text(chat.editsInNewChat ? MessageMenu.Words.editingNew : MessageMenu.Words.editing).font(.kos(.detail)).foregroundStyle(Theme.muted)
          Spacer(minLength: 0)
          RoundButton(symbol: "xmark", label: MessageMenu.Words.cancel, kind: .bare, size: Self.cross, reach: reach) { chat.stopEditing() }
            // Its reach is over the line's own height and end.
            .frame(width: Self.cross, height: Self.cross)
        }
        ForEach(editing.files, id: \.self) { FileName($0) }
      }
      .transition(.opacity)
    }
  }

  private static let cross: CGFloat = 20
}
