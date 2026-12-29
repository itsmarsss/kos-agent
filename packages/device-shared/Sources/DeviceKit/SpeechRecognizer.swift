import Foundation

/// Whether the device may listen: allowed, or why not, in words the owner can act on.
public enum SpeechAccess: Equatable, Sendable {
  case allowed
  case denied
  case unavailable(String)
}

/// Words heard through the microphone, as they firm up. The device's own
/// speech recognition (SystemSpeechRecognizer), or a stand-in where there is
/// none, as on a Mac running the phone's app to look at it.
@MainActor
public protocol SpeechRecognizer: AnyObject {
  /// Asks for the microphone and speech recognition the first time; after that it answers at once.
  func requestAccess() async -> SpeechAccess
  /// Starts listening. The words so far come through `heard` as they firm up, the last of them with `final`
  /// true; a failure comes through `failed`, once, and ends the listening.
  func start(heard: @escaping (_ words: String, _ final: Bool) -> Void, failed: @escaping (String) -> Void) throws
  /// Stops listening: the words heard so far come once more, as final.
  func finish()
  /// Stops listening and drops what was heard.
  func cancel()
  /// How loud the microphone is now, as RMS from 0 to 1; 0 while it is closed. Never kept, never sent.
  var level: Double { get }
  /// Whether something else has the sound: a call, Siri, an alarm.
  var hold: SoundHold { get }
  /// Has `free` told once what had the sound lets go of it.
  func onFree(_ free: @escaping () -> Void)
}

/// What has the device's sound in place of the listening, as far as the system says.
public enum SoundHold: Sendable {
  case none
  /// Something took it, and has not been heard to give it back: it may have without a word.
  case taken
  /// Taken, and another app is playing.
  case playing
}

extension SpeechRecognizer {
  public var level: Double { 0 }
  public var hold: SoundHold { .none }
  public func onFree(_ free: @escaping () -> Void) {}
}

/// No microphone to listen with: the box is the way in, and `why` says so.
@MainActor
public final class NoSpeech: SpeechRecognizer {
  private let why: String

  public init(_ why: String) {
    self.why = why
  }

  public func requestAccess() async -> SpeechAccess { .unavailable(why) }
  public func start(heard: @escaping (String, Bool) -> Void, failed: @escaping (String) -> Void) throws {
    throw SpeechFailure(message: why)
  }
  public func finish() {}
  public func cancel() {}
}

public struct SpeechFailure: Error, Equatable {
  public let message: String

  public init(message: String) {
    self.message = message
  }
}
