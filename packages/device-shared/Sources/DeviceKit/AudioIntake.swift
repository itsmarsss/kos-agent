import AVFoundation

/// What stands between the microphone and the recognizer. The audio thread may still hold a buffer when the engine
/// is stopped: once this is closed, muted or over, nothing more goes through.
final class AudioIntake: @unchecked Sendable {
  private let lock = NSLock()
  private var into: ((AVAudioPCMBuffer) -> Void)?

  init(into: @escaping (AVAudioPCMBuffer) -> Void) {
    self.into = into
  }

  func take(_ buffer: AVAudioPCMBuffer) {
    lock.withLock { into?(buffer) }
  }

  func close() {
    lock.withLock { into = nil }
  }
}
