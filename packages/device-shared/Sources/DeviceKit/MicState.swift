import SwiftUI

/// Where the microphone stands, as the session's bar, the chat window and the menu bar all show it.
public enum MicState: Equatable, Sendable {
  case off
  /// Open, hands-free between two things said included.
  case live
  /// Hands-free lost the recognizer and is trying it again.
  case reconnecting
  /// The owner muted it: closed until they unmute.
  case muted

  public static func of(state: VoiceModel.State, handsFree: Bool, reconnecting: Bool, muted: Bool) -> MicState {
    if muted { return .muted }
    switch state {
    case .asking, .listening, .finishing: break
    case .idle, .unavailable: if !handsFree { return .off }
    }
    return reconnecting ? .reconnecting : .live
  }

  /// Each its own shape, so none is told by its colour alone. Struck through is muted and nothing else.
  public var symbol: String {
    switch self {
    case .off: return "mic"
    case .live: return "mic.fill"
    case .reconnecting: return "mic.badge.xmark"
    case .muted: return "mic.slash.fill"
    }
  }

  /// What the state is called.
  public var says: String {
    switch self {
    case .off: return "Off"
    case .live: return "Listening"
    case .reconnecting: return "Reconnecting"
    case .muted: return "Muted"
    }
  }

  /// The colour it is lit in.
  public var tone: Color {
    switch self {
    case .off, .live: return Theme.accent
    case .reconnecting: return Theme.warn
    // Not the danger's: that is Stop's alone.
    case .muted: return Theme.muted
    }
  }

  /// What a press on its mute does.
  public var press: String { self == .muted ? "Unmute" : "Mute" }
}
