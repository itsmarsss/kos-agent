/// The refusals the protocol names, so KOS can tell the owner why rather than that it failed.
public enum ErrorCode: String, Codable, Sendable {
  case noSession = "no_session"
  case paused
  case busy
  case denied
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
  /// vault.unwrap: the slot was sealed to another Mac's vault key.
  case key
  /// session.begin: the Mac is locked, its displays are asleep, its screen saver is up or another user is in front, or it came
  /// to that before the session began: there is nobody's screen to share.
  case away
  /// Whole screen is on, and this is none of what it covers: an app it refuses, or work that is not the owner's turn.
  case refused
}

/// A call refused: the code KOS reads and the sentence the owner reads.
public struct DeviceError: Error, Equatable, Sendable {
  public let code: ErrorCode
  public let message: String
  /// The app it is about, as the owner calls it: for this Mac's own bar, and never sent.
  public let app: String?

  public init(_ code: ErrorCode, _ message: String, app: String? = nil) {
    self.code = code
    self.message = message
    self.app = app
  }

  public static func badRequest(_ message: String) -> DeviceError {
    DeviceError(.badRequest, message)
  }
}
