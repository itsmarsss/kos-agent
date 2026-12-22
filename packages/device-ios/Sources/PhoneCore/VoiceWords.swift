import DeviceCore
import DeviceKit

// The shared voice machine (DeviceKit's VoiceModel) in a phone's words: where to allow it, and that the keyboard
// is the other way in.

extension VoiceWords {
  public static let phone = VoiceWords(
    denied: "Allow the microphone and speech recognition for KOS in Settings, or type.",
    noStart: "Could not start listening.",
    missed: "Did not catch that.",
    empty: "Did not catch that. Try again, or type.",
    silence: "Heard nothing. Press to try again, or type.")
}

extension SpeechWords {
  public static let phone = SpeechWords(
    unavailable: "Speech recognition is not available right now. Type, or use the keyboard's microphone.",
    restricted: "Speech recognition is restricted on this iPhone.",
    busy: "The microphone is busy right now. Try again in a moment, or type.",
    offDevice: "This iPhone cannot transcribe here itself. Allow Apple's servers in Settings, or type.")
}

extension NoSpeech {
  /// The phone's app run on a Mac to be looked at: no microphone of its own.
  public static var phone: NoSpeech { NoSpeech("Voice is the iPhone's. Type here instead.") }
}
