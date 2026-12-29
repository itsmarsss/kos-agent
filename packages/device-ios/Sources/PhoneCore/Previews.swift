import DeviceCore
import DeviceKit
import DeviceLink
import Foundation

/// A line that goes nowhere: for a phone drawn in a preview or a render, filled by hand.
@MainActor
public final class QuietLine: Line {
  public var onStatus: ((Connection.Status) -> Void)?
  public let status = Connection.Status.connecting
  public var onCall: ((Call) async -> Data?)?
  public var onFace: ((FaceDrawing) -> Void)?
  public var onTheme: ((DashboardTheme) -> Void)?
  public var onUpdate: ((UpdateNotice) -> Void)?
  public var state: () -> DeviceState = { .phone }
  public let chats = false
  public let places = true

  public var reached: Bool { false }
  public var mayGreet: (() -> Bool)?

  public init() {}

  public func start(_ pairing: Pairing) {}
  public func start(proving pairing: Pairing) async -> Connection.Status { status }
  public func hold(_ pairing: Pairing) {}
  public func redialNow() {}
  public func backOn() {}
  public var greeted: Bool { false }
  public func onGuard() {}
  public func adopt() {}
  public func send(_ data: Data, done: (@MainActor () -> Void)?) { done?() }
  public func unpair(then done: @escaping () -> Void) { done() }
  public func stop() {}
}

/// A voice that says nothing, for a preview.
@MainActor
public final class QuietSpeaker: Speaker {
  public init() {}
  public func speak(_ words: String) {}
  public func stop() {}
}

/// Haptics that are felt nowhere, for a preview.
public struct NoHaptics: Haptics {
  public init() {}
  public func tap() {}
  public func attention() {}
  public func done() {}
}

extension Phone {
  /// A phone over stand-ins that reach nothing, its chat filled by hand: for previews and renders.
  public static func preview(recognizer: SpeechRecognizer? = nil, preferences: Preferences = MemoryPreferences(), paired: Pairing? = nil) -> Phone {
    let phone = Phone(
      vault: MemoryVault(paired.map { [$0] } ?? []), pairer: NetworkPairer(), recognizer: recognizer ?? NoSpeech.phone, speaker: QuietSpeaker(), haptics: NoHaptics(),
      preferences: preferences, line: { QuietLine() })
    phone.onScreen = true
    if paired != nil { phone.start() }
    return phone
  }
}
