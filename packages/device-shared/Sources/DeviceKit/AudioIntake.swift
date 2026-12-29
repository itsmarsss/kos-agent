import Accelerate
import AVFoundation
import DeviceCore

/// What stands between the microphone and the recognizer. The audio thread may still hold a buffer when the engine
/// is stopped: once this is closed, muted or over, nothing more goes through. Of what goes through it keeps how loud the
/// last buffer was, a number for each of the bars' steps in it: the system hands over a tenth of a second or more at
/// once, whatever it is asked for, and one number for that would run the syllables together.
final class AudioIntake: @unchecked Sendable {
  private let lock = NSLock()
  private var into: ((AVAudioPCMBuffer) -> Void)?
  /// The last buffer's levels, each `piece` long, and when it came. Made once: the audio thread allocates nothing.
  private var levels = [Float](repeating: 0, count: 40)
  private var filled = 0
  private var piece: TimeInterval = 0
  private var came: TimeInterval = 0

  init(into: @escaping (AVAudioPCMBuffer) -> Void) {
    self.into = into
  }

  func take(_ buffer: AVAudioPCMBuffer, at now: TimeInterval = ProcessInfo.processInfo.systemUptime) {
    lock.withLock {
      guard let into else { return }
      measure(buffer)
      came = now
      into(buffer)
    }
  }

  func close() {
    lock.withLock {
      into = nil
      filled = 0
    }
  }

  /// How loud it is, as the root mean square of the samples, 0 to 1: the last buffer's, played over as long as it is.
  func level(at now: TimeInterval = ProcessInfo.processInfo.systemUptime) -> Double {
    lock.withLock {
      guard filled > 0 else { return 0 }
      return Double(levels[min(filled - 1, max(0, Int((now - came) / piece + 0.001)))])
    }
  }

  /// Read where the samples lie, the loudest channel's: a voice may be on any one of an interface's inputs.
  private func measure(_ buffer: AVAudioPCMBuffer) {
    let frames = Int(buffer.frameLength), rate = buffer.format.sampleRate
    filled = 0
    guard let samples = buffer.floatChannelData, frames > 0, rate > 0 else { return }
    filled = min(levels.count, max(1, Int((Double(frames) / rate / VoiceBars.step).rounded())))
    let each = frames / filled
    piece = Double(each) / rate
    for i in 0..<filled {
      levels[i] = 0
      for channel in 0..<Int(buffer.format.channelCount) {
        var rms: Float = 0
        vDSP_rmsqv(samples[channel] + i * each * buffer.stride, buffer.stride, &rms, vDSP_Length(each))
        levels[i] = max(levels[i], rms)
      }
    }
  }
}
