import Accelerate
import AVFoundation

/// What stands between the microphone and the recognizer. The audio thread may still hold a buffer when the engine
/// is stopped: once this is closed, muted or over, nothing more goes through. Of what goes through it keeps one number,
/// how loud the last of it was, for the bars.
final class AudioIntake: @unchecked Sendable {
  private let lock = NSLock()
  private var into: ((AVAudioPCMBuffer) -> Void)?
  private var loudness: Float = 0

  init(into: @escaping (AVAudioPCMBuffer) -> Void) {
    self.into = into
  }

  func take(_ buffer: AVAudioPCMBuffer) {
    let rms = Self.rms(buffer)
    lock.withLock {
      guard let into else { return }
      loudness = rms
      into(buffer)
    }
  }

  func close() {
    lock.withLock {
      into = nil
      loudness = 0
    }
  }

  /// The root mean square of the last buffer's samples, 0 to 1.
  var level: Double { Double(lock.withLock { loudness }) }

  /// Read where the samples lie: the audio thread allocates nothing for it.
  private static func rms(_ buffer: AVAudioPCMBuffer) -> Float {
    guard let samples = buffer.floatChannelData, buffer.frameLength > 0 else { return 0 }
    var rms: Float = 0
    vDSP_rmsqv(samples[0], buffer.stride, &rms, vDSP_Length(buffer.frameLength))
    return rms
  }
}
