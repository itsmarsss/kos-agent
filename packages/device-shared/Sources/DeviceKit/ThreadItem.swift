import SwiftUI

/// One thing in the thread, on both devices, drawn from its own values alone, so it is redrawn only when they change.
public struct ThreadItem: View, Equatable {
  let item: ChatModel.Item
  let pictures: [ChatModel.Picture]
  /// The names of the files with words on their way.
  let files: [String]
  /// The thread's own, between two things in it.
  let gap: CGFloat

  @MainActor public init(_ item: ChatModel.Item, in chat: ChatModel, gap: CGFloat) {
    self.item = item
    self.gap = gap
    pictures = chat.pictures(for: item)
    if case .sending(let at, _, _) = item { files = chat.files(onWay: at) } else { files = [] }
  }

  public var body: some View {
    switch item {
    case .line(_, let line, let time):
      ChatLine(line, time: time, pictures: pictures)
    case .mark(_, let mark):
      TimeMarkLine(mark)
    case .notice(_, let notice):
      VStack(alignment: .leading, spacing: 2) {
        From(notice.from)
        ChatMarkdown(notice.text)
      }
    case .sending(_, let text, let queued):
      SentBubble(text: text, files: files, queued: queued)
    case .story(_, let story):
      // A turn on the go: its steps so far, live, and what KOS is saying after them, streamed.
      let told = ChatModel.read(story.text)
      // Placed as the thread places the lines they become, so nothing moves as the turn ends.
      VStack(alignment: .leading, spacing: gap) {
        From(story.from)
        if !told.steps.isEmpty { Steps(steps: told.steps, live: true, pictures: pictures) }
        if !told.words.isEmpty { ChatMarkdown(told.words) }
      }
    }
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
