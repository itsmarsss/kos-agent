import DeviceCore

/// The owner's Stop, wherever they press it on this Mac: what ends, what KOS is told, and what becomes of the words
/// the microphone was hearing. The app fills in how each is done.
@MainActor
public final class OwnerStop {
  /// Why a session was ended for the owner.
  public enum Reason: Equatable, Sendable {
    /// They pressed Stop, or paused KOS on this Mac.
    case pressed
    /// The standing grant it ran on was removed: the session's end, and nothing of the microphone's.
    case grantRemoved
  }

  /// The session live or asked for: whether it is the chat window's own, or none.
  public var session: () -> Bool? = { nil }
  /// Whole screen is on, or paused: with a session or none, every Stop ends it.
  public var wholeOn: () -> Bool = { false }
  public var chatBusy: () -> Bool = { false }
  /// Ends the session here, which comes back as `ended`.
  public var endSession: () -> Void = {}
  /// KOS stops the turn of the chat the window shows.
  public var tellChat: () -> Void = {}
  /// What the microphone was hearing is not sent (VoiceModel.drop).
  public var dropHeard: () -> Void = {}

  public init() {}

  /// Whether there is anything for a Stop said aloud to stop. Whole screen is, with no session and no turn: the word is
  /// this Mac's own Stop then too, and never a message to KOS.
  public var going: Bool { session() != nil || wholeOn() || chatBusy() }

  /// The menu's Stop, the stop key and Stop said aloud. Whatever is live or asked for ends, an idle session of the
  /// window's own chat too; a turn of that chat which the end did not reach is told as well (ShutOff.stop).
  public func everything() {
    let mine = session()
    let does = ShutOff.stop(sessionLive: mine != nil, wholeOn: wholeOn(), sessionIsChats: mine == true, chatBusy: chatBusy())
    if does.endSession { endSession() }
    if mine == nil { dropHeard() }
    if does.tellChat { tellChat() }
  }

  /// The chat window's Stop: its own chat's session, if that is what there is, Whole screen, and its turn either way.
  public func chat() {
    let mine = session()
    let whole = wholeOn()
    if mine == true || whole { endSession() }
    if mine == true { return }
    // Another chat's session that ended with Whole screen came back as `ended`, and dropped it.
    if mine == nil || !whole { dropHeard() }
    tellChat()
  }

  /// A session or an ask ended here for the owner, by any of the above or by a Stop of the session's own (the bar,
  /// Escape twice, the home window). `mine`: it was the window's chat's.
  public func ended(mine: Bool, _ reason: Reason) {
    if reason == .pressed { dropHeard() }
    if mine { tellChat() }
  }
}
