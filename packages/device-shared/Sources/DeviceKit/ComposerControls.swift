import Foundation
import SwiftUI

/// A control at the end of a chat's box.
public enum ComposerControl: Hashable, Sendable {
  /// Ends the listening, what it heard dropped.
  case cancel
  case handsFree
  case stop
  /// The microphone: listen, or send what it hears.
  case talk
  /// The microphone as its mute, where hands-free sends by itself.
  case mute
  case send
}

/// What the end of a chat's box offers, left to right, on the Mac and the phone alike: the one place that is decided.
///
/// Stop is there for as long as there is something to stop, always as far from the end, and no control that sends,
/// listens, mutes or cancels ever stands there: a second press on it as the turn ends does none of that, and one on
/// any other control never stops what the first one sent. The chips may come there while it is away, and a press on
/// them then opens a menu at most (`ComposerChips`). While Stop is there Send is too, off until there is something to
/// send, so words that come or go move nothing.
public struct ComposerControls: Equatable, Sendable {
  public struct Place: Equatable, Identifiable, Sendable {
    public let control: ComposerControl
    public let enabled: Bool
    /// The one thing to do: the phone's empty box, which leads with talking.
    public let leads: Bool

    public init(_ control: ComposerControl, enabled: Bool = true, leads: Bool = false) {
      self.control = control
      self.enabled = enabled
      self.leads = leads
    }

    public var id: [AnyHashable] { [control, leads] }
  }

  /// Something of this chat's can be stopped: a turn, a session, one asked for, or one the owner holds.
  public var stoppable: Bool
  /// Stop is pressed, and what was going has not ended.
  public var stopDown: Bool
  public var usable: Bool
  /// The box holds something to send.
  public var draft: Bool
  /// What is heard stands in the box's place.
  public var hearing: Bool
  /// The microphone is open, past being asked for.
  public var listening: Bool
  /// Listening, about to, or muted.
  public var micOn: Bool
  public var handsFree: Bool
  public var muted: Bool

  public init(
    stoppable: Bool = false, stopDown: Bool = false, usable: Bool = true, draft: Bool = false, hearing: Bool = false, listening: Bool = false,
    micOn: Bool = false, handsFree: Bool = false, muted: Bool = false
  ) {
    self.stoppable = stoppable
    self.stopDown = stopDown
    self.usable = usable
    self.draft = draft
    self.hearing = hearing
    self.listening = listening
    self.micOn = micOn
    self.handsFree = handsFree
    self.muted = muted
  }

  @MainActor
  public init(chat: ChatModel, voice: VoiceModel, files: Bool = false) {
    self.init(
      stoppable: chat.stoppable, stopDown: chat.stopDown, usable: chat.usable,
      draft: files || !chat.draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty, hearing: voice.hearing, listening: voice.listening,
      micOn: voice.mic != .off, handsFree: voice.handsFree, muted: voice.muted)
  }

  /// Send has something to take: the words heard, else the box's.
  public var sends: Bool { usable && (hearing ? listening : draft) }

  private var stop: Place? { stoppable ? Place(.stop, enabled: usable && !stopDown) : nil }

  /// The Mac's, Stop fourth from the end: hands-free always beside the microphone, and the cross outside them all,
  /// nil between them while there is nothing to stop, so neither comes to stand where Stop was.
  public var desk: [Place?] {
    (micOn ? [Place(.cancel), stop] : stop.map { [$0] } ?? []) + [
      Place(.handsFree, enabled: usable), handsFree || muted ? Place(.mute) : Place(.talk, enabled: usable), Place(.send, enabled: sends),
    ]
  }

  /// The phone's, Stop third from the end, which has neither hands-free nor a mute: at rest the microphone alone, its
  /// one thing to do.
  public var thumb: [Place] {
    guard hearing || draft || stoppable else { return [Place(.talk, enabled: usable, leads: true)] }
    return (stop.map { [$0] } ?? []) + [hearing ? Place(.cancel) : Place(.talk, enabled: usable), Place(.send, enabled: sends)]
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
