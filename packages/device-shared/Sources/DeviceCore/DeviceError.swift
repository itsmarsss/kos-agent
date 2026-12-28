/// The refusals the protocol names, so KOS can tell the owner why rather than that it failed.
public enum ErrorCode: String, Codable, Sendable {
  case noSession = "no_session"
  case paused
  case busy
  case denied
  /// The owner has KOS paused on this Mac: not a no to what was asked.
  case pausedHere = "paused_here"
  case permission
  case secureInput = "secure_input"
  case hiddenApp = "hidden_app"
  case badRequest = "bad_request"
  case `internal`
  /// keys.secret: the app in front is not the one approved, or not one the secret allows, or is KOS for Mac.
  case target
  /// keys.secret: the page in the browser in front is not on the site approved.
  case origin
  /// keys.secret: the field with focus is not a text field of the kind the secret goes into, or not the one approved.
  case field
  /// A field KOS typed a secret into is in the way: focused and not found for a picture, or asked to copy or type.
  case secretField = "secret_field"
  /// keys.secret: stopped after part of the secret went in; the message says how much.
  case partial
  /// A ref's element is gone, or is no longer what KOS judged it to be: KOS looks again.
  case stale
  /// clipboard.read: an item on the clipboard is marked concealed, transient or auto-generated.
  case concealed
  /// clipboard.read: something else was copied since the owner was shown the preview.
  case changed
  /// vault.key, vault.unwrap: asked by a KOS that does not run on this Mac.
  case notHere = "not_here"
  /// chat.status: words given back, and no window shows the chats of the KOS that gives them.
  case noPanel = "no_panel"
  /// vault.unwrap: the slot was sealed to another Mac's vault key.
  case key
  /// session.begin: the Mac is locked, its displays are asleep, its screen saver is up or another user is in front, or it came
  /// to that before the session began: there is nobody's screen to share.
  case away
}

/// A call refused: the code KOS reads and the sentence the owner reads.
public struct DeviceError: Error, Equatable, Sendable {
  public let code: ErrorCode
  public let message: String
  /// What the log says of it, for anyone to read: the message, unless that holds words from the other end.
  public let logged: String

  public init(_ code: ErrorCode, _ message: String, logged: String? = nil) {
    self.code = code
    self.message = message
    self.logged = logged ?? message
  }

  /// "Pause KOS on this Mac", as every refusal it makes says it.
  public static let pausedHere = DeviceError(.pausedHere, "KOS is paused on this Mac. The owner turns it back on in KOS for Mac.")

  public static func badRequest(_ message: String) -> DeviceError {
    DeviceError(.badRequest, message)
  }
}
