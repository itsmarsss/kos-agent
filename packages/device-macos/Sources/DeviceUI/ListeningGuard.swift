import DeviceKit

/// Nothing listens while the owner cannot see that it does. The menu bar says
/// the microphone is open for as long as it is, whatever KOS for Mac's own
/// windows do; so what ends the listening, hands-free too, is the Mac itself
/// leaving the owner's eyes (`OwnerAway`), and while it is out of them nothing
/// opens the microphone. Turning it on again is the owner's.
@MainActor
public final class ListeningGuard {
  public init(voice: VoiceModel, away: OwnerAway? = nil) {
    // The watch is kept for as long as the app runs, as the chat is; a voice that is gone is told nothing.
    let away = away ?? .system
    away.whenAway { [weak voice] notice in voice?.leave("locked or asleep: \(notice)") }
    voice.unseen = { [weak away] in away?.isAwayNow == true }
  }
}
