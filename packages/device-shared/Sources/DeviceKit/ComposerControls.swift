import DeviceCore
import SwiftUI

/// How a chat's box stands now: `ComposerBox`'s row for the chat and the microphone as they are, and which of its
/// controls are off. The Mac's window and the phone's screen are both drawn from it.
@MainActor
public struct ComposerControls {
  /// What VoiceOver adds to the box while KOS cannot take words: the header says why, and the box keeps its own.
  public static let offWords = "Sending is off"

  private let chat: ChatModel
  private let voice: VoiceModel
  private let files: Bool
  private let width: ComposerBox.Width

  /// `files` go with the words, and are something to send by themselves.
  public init(chat: ChatModel, voice: VoiceModel, files: Bool = false, width: ComposerBox.Width = .wide) {
    self.chat = chat
    self.voice = voice
    self.files = files
    self.width = width
  }

  /// The box holds something to send.
  private var draft: Bool { files || !chat.draft.allSatisfy(\.isWhitespace) }

  public var state: ComposerBox.State {
    let words: ComposerBox.Words =
      // What joins the box leaves its own words in sight; anything else heard stands in their place.
      voice.hearing && !voice.adding ? .hearing : !draft ? .none : !chat.draftHeard ? .typed : files || chat.draftTyped ? .edited : .heard
    let mic: ComposerBox.Mic = voice.muted ? .muted : voice.handsFree ? .handsfree : voice.active ? .dictating : .off
    return .init(words: words, working: chat.stoppable, mic: mic, auto: chat.mode.live(now: Date()).mode == .auto, width: width)
  }

  public var row: ComposerBox.Row { ComposerBox.row(state) }

  /// Dictating: Send is for what is being heard, not for the box alone.
  public var speaks: Bool { voice.adding || state.mic == .dictating }

  /// Send has something to take: what is heard, else the box's words.
  public var sends: Bool { chat.usable && (speaks ? voice.listening && (voice.adding || !voice.words.isEmpty) : draft) }

  /// More may be dictated on to what is in the box.
  public var adds: Bool { chat.usable && draft && voice.mic == .off }

  public func enabled(_ control: ComposerBox.Control) -> Bool {
    switch control {
    // The microphone is always the owner's to shut, whatever the line does, and what the plus adds waits with the words.
    case .plus, .cross, .repeat, .mute, .unmute, .bars, .bolt, .muted: true
    // A session of the chat's here ends at the press, whatever the line does.
    case .stop: (chat.usable || chat.session != nil) && !chat.stopDown
    case .send: sends
    case .chip, .mode, .time, .mic: chat.usable
    }
  }
}

/// How long a control that decides something must have stood in its place before a press on it counts: one drawn
/// under a finger already on its way was not what the finger was for.
public enum Settle {
  public static let time: TimeInterval = 0.5

  public static func counts(since: Date?, now: Date, after time: TimeInterval = time) -> Bool {
    since.map { now.timeIntervalSince($0) >= time } ?? false
  }
}

/// Which of a box's controls came into another's place, and when. Told each row as it changes (`stand`).
public struct Newcomers: Equatable {
  private var row: ComposerBox.Row?
  private(set) var since: [ComposerBox.Control: Date] = [:]

  public init() {}

  public mutating func stand(_ now: ComposerBox.Row, at date: Date = Date()) {
    let came = row.map(now.newcomers) ?? []
    since = since.filter { (now.left + now.right).contains($0.key) }
    for control in came { since[control] = date }
    row = now
  }
}

extension View {
  /// A control that came into another's place at `since` takes no pointer's or thumb's press until it has stood
  /// there a while (`Settle`): the second press of two was the other's. A key, Return, Escape and VoiceOver's own
  /// press go by it.
  func settles(since: Date?) -> some View { modifier(Settling(since: since)) }
}

private struct Settling: ViewModifier {
  let since: Date?
  @State private var settled: Date?

  func body(content: Content) -> some View {
    content.overlay {
      if let since, since != settled {
        Color.clear.contentShape(Rectangle())
          .onTapGesture {}
          .accessibilityHidden(true)
          .transition(.identity)
          .task(id: since) {
            try? await Task.sleep(for: .seconds(max(0, Settle.time + since.timeIntervalSinceNow)))
            if !Task.isCancelled { settled = since }
          }
      }
    }
  }
}
