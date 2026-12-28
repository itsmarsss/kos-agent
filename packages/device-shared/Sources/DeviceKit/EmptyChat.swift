import DeviceCore
import SwiftUI

/// A chat with nothing in it, as the kit's `EmptyChat` draws it on the web: KOS's face and the things to ask, no
/// sentence; where KOS cannot be asked, the face asleep, and why is the header's to say, with Pair under it where
/// that is what is missing. What it shows on each link is
/// `ChatEmpty.row`.
struct EmptyChat: View {
  @ObservedObject var chat: ChatModel
  let asks: [String]
  /// Under a finger the words are a size larger.
  let finger: Bool
  let ask: (String) -> Void
  @Environment(\.accessibilityReduceMotion) private var still

  private typealias Look = ChatEmpty.Look

  var body: some View {
    let offered = chat.asksOffered
    VStack(spacing: Look.gap) {
      KOSFace(size: Look.face, mood: chat.pausedHere ? .asleep : BlobMood(ChatEmpty.row(chat.headState.link).face), look: chat.face)
      if offered { choices.transition(.opacity) }
      if !chat.paired, let pair = chat.pair {
        Button("Pair", action: pair).buttonStyle(KOSButtonStyle(.primary, capsule: true)).transition(.opacity)
      }
    }
    .padding(.horizontal, 16)
    .padding(.vertical, 24)
    .frame(maxWidth: .infinity)
    .animation(still ? nil : Theme.spring, value: offered)
    .animation(still ? nil : Theme.spring, value: chat.paired)
  }

  /// On one line where there is the room, else one under the other. Each is a press of `tap` over a smaller capsule, so
  /// what is left between two of them is the gap less what the presses take.
  private var choices: some View {
    ViewThatFits(in: .horizontal) {
      HStack(spacing: Look.Ask.gap) { each.fixedSize() }
      VStack(spacing: Look.Ask.gap - (Look.Ask.tap - Look.Ask.height)) { each }
    }
  }

  private var each: some View {
    ForEach(asks, id: \.self) { words in
      Button(words) { ask(words) }.buttonStyle(AskStyle(finger: finger))
    }
  }

  private struct AskStyle: ButtonStyle {
    let finger: Bool

    func makeBody(configuration: Configuration) -> some View { Drawn(finger: finger, configuration: configuration) }

    private struct Drawn: View {
      let finger: Bool
      let configuration: ButtonStyleConfiguration
      @State private var hovering = false

      var body: some View {
        configuration.label
          .font(.kos(finger ? .body : .table))
          .foregroundStyle(Theme.text)
          .multilineTextAlignment(.center)
          .padding(.horizontal, Look.Ask.pad)
          .padding(.vertical, 4)
          .frame(minHeight: Look.Ask.height)
          .background(Theme.panel2, in: CapsuleEdge())
          .overlay(CapsuleEdge().strokeBorder(hovering ? Theme.lineStrong : Theme.line))
          .scaleEffect(configuration.isPressed ? 0.97 : 1)
          // Air of its own, not a height: a capsule grown by large text still stands clear of the next.
          .padding(.vertical, (Look.Ask.tap - Look.Ask.height) / 2)
          .contentShape(Rectangle())
          .onHover { hovering = $0 }
          .pointingHand()
          .animation(Theme.hover, value: hovering)
          .animation(Theme.press, value: configuration.isPressed)
      }
    }
  }
}

/// The empty chat in the middle of a thread for as long as the chat is blank, over the thread, so that nothing in it moves
/// as one gives way to the other. Taller than the thread, as at the largest text sizes, it scrolls.
private struct EmptyChatOver: ViewModifier {
  @ObservedObject var chat: ChatModel
  let asks: [String]
  let finger: Bool
  @Environment(\.accessibilityReduceMotion) private var still

  func body(content: Content) -> some View {
    content.overlay {
      ZStack {
        if chat.blank {
          ViewThatFits(in: .vertical) {
            empty
            ScrollView { empty }.scrollIndicators(.hidden)
          }
          .frame(maxWidth: .infinity, maxHeight: .infinity)
          .transition(.asymmetric(insertion: .offset(y: 8).combined(with: .opacity), removal: .opacity))
        }
      }
      .animation(still ? nil : Theme.spring, value: chat.blank)
    }
  }

  private var empty: some View {
    EmptyChat(chat: chat, asks: asks, finger: finger) { words in
      // A second press on what is on its way out asks nothing.
      // It goes alone: a selection waits for the owner's own words.
      if chat.asksOffered { chat.say(words, files: [], quoting: false) }
    }
  }
}

extension View {
  /// The empty chat over this thread while `chat` has nothing in it.
  public func emptyChat(_ chat: ChatModel, asks: [String], finger: Bool = false) -> some View {
    modifier(EmptyChatOver(chat: chat, asks: asks, finger: finger))
  }
}
