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
  let steps: OpenSteps.Place?
  /// When KOS went out of reach, where a step's clock stands still.
  let out: Date?

  @MainActor public init(_ item: ChatModel.Item, in chat: ChatModel, gap: CGFloat, finger: Bool = false) {
    self.item = item
    self.gap = gap
    self.finger = finger
    opened = chat.opened
    steps = chat.steps(of: item)
    if case .story = item, chat.footLine == .still { out = chat.lineOut } else { out = nil }
    pictures = chat.pictures(for: item)
    if case .sending(let at, _, _) = item { files = chat.files(onWay: at) } else { files = [] }
  }

  public var body: some View {
    switch item {
    case .line(_, let line, let time):
      if case .steps(let steps) = line { drawn(steps, live: false) } else { ChatLine(line, time: time) }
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
    if let place = self.steps { Steps(steps: steps, live: live, pictures: pictures, opened: opened, place: place, finger: finger, out: out) }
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
