import DeviceCore
import SwiftUI

/// One thing in the thread, on both devices, drawn from its own values alone, so it is redrawn only when they change.
public struct ThreadItem: View, Equatable {
  let item: ChatModel.Item
  let pictures: [ChatModel.Picture]
  /// The names of the files with words on their way.
  let files: [String]
  /// The thread's own, between two things in it.
  let gap: CGFloat
  let finger: Bool
  let opened: OpenSteps
  let steps: Int?
  /// When KOS went out of reach, where a step's clock stands still.
  let out: Date?
  /// What may be done with it, where it is a message.
  let acts: MessageActs?
  /// Sending what is edited drops it.
  let replaced: Bool

  @MainActor public init(_ item: ChatModel.Item, in chat: ChatModel, gap: CGFloat, finger: Bool = false) {
    self.item = item
    self.gap = gap
    self.finger = finger
    opened = chat.opened
    steps = chat.steps(of: item)
    if case .story = item { out = chat.lineOut } else { out = nil }
    acts = MessageActs(item, in: chat, finger: finger)
    replaced = chat.replaces(item)
    pictures = chat.pictures(for: item)
    if case .sending(let at, _, _) = item { files = chat.files(onWay: at) } else { files = [] }
  }

  public var body: some View {
    drawnItem.opacity(replaced ? MessageMenu.Look.replaced : 1).animation(Theme.hover, value: replaced)
  }

  /// The room under the owner's words, whatever follows.
  private var after: CGFloat { max(0, MessageMenu.Look.after - gap) }

  @ViewBuilder private var drawnItem: some View {
    switch item {
    case .line(_, let line, let time):
      if case .steps(let steps) = line { drawn(steps, live: false) } else { ChatLine(line, time: time, acts: acts).padding(.bottom, line.isOwner ? after : 0) }
    case .mark(_, let mark):
      TimeMarkLine(mark)
    case .notice(_, let notice):
      VStack(alignment: .leading, spacing: 2) {
        From(notice.from)
        Reply(text: notice.text, time: nil, acts: acts)
      }
    case .sending(_, let text, let queued):
      SentBubble(text: text, files: files, queued: queued, acts: acts).padding(.bottom, after)
    case .story(_, let story):
      // A turn on the go: its steps so far, live, and what KOS is saying after them, streamed.
      // Placed as the thread places the lines they become, so nothing moves as the turn ends.
      let stepped = !TurnSteps.shown(story.steps).isEmpty || !pictures.isEmpty
      if stepped || !story.words.isEmpty {
        VStack(alignment: .leading, spacing: gap) {
          From(story.from)
          if stepped { drawn(story.steps, live: true) }
          if !story.words.isEmpty { ChatMarkdown(story.words) }
        }
      }
    }
  }

  @ViewBuilder private func drawn(_ steps: [TurnStep], live: Bool) -> some View {
    if let id = self.steps { Steps(steps: steps, live: live, pictures: pictures, opened: opened, id: id, finger: finger, out: out) }
  }
}

/// Who answered, when it was not KOS itself, in the violet a passed-on sender is named in.
private struct From: View {
  let name: String?

  init(_ name: String?) { self.name = name }

  var body: some View {
    if let name { Text(name).font(.kos(.tiny, .semibold)).foregroundStyle(Theme.violet) }
  }
}
