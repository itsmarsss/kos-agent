import Accessibility
import Foundation
#if canImport(UIKit)
  import UIKit
#endif

/// A line the phone says over its pages when something the owner did there
/// went, or did not: "Running Nightly backup", "Couldn't approve files.write".
public struct Toast: Equatable, Identifiable, Sendable {
  public enum Tone: Sendable { case done, warn }

  public let id = UUID()
  public let words: String
  public let tone: Tone

  public init(_ words: String, tone: Tone = .done) {
    self.words = words
    self.tone = tone
  }
}

/// The line on show, one at a time: a newer one takes the place of the last, and each goes by itself. A screen reader is
/// told it here, once, however many pages draw it.
@MainActor
public final class Toasts: ObservableObject {
  @Published public private(set) var shown: Toast?

  private let sleep: @Sendable (Duration) async -> Void
  private let assisted: @MainActor () -> Bool
  private let announce: (AttributedString) -> Void

  public init(
    sleep: @escaping @Sendable (Duration) async -> Void = { try? await Task.sleep(for: $0) }, assisted: @escaping @MainActor () -> Bool = Toasts.assisted,
    announce: @escaping (AttributedString) -> Void = { AccessibilityNotification.Announcement($0).post() }
  ) {
    self.sleep = sleep
    self.assisted = assisted
    self.announce = announce
  }

  /// Heard, or gone through one thing at a time: reaching the line's button takes longer.
  public static func assisted() -> Bool {
    #if canImport(UIKit)
      UIAccessibility.isVoiceOverRunning || UIAccessibility.isSwitchControlRunning
    #else
      false
    #endif
  }

  /// What a screen reader says of it: what did not go is said over anything else.
  static func spoken(_ toast: Toast) -> AttributedString {
    var words = AttributedString(toast.words)
    if toast.tone == .warn { words.accessibilitySpeechAnnouncementPriority = .high }
    return words
  }

  public func say(_ toast: Toast) {
    shown = toast
    announce(Self.spoken(toast))
    let sleep = sleep, lasting = Duration.seconds(assisted() ? 10 : 3)
    Task { [weak self] in
      await sleep(lasting)
      if self?.shown?.id == toast.id { self?.shown = nil }
    }
  }

  public func dismiss() {
    shown = nil
  }
}
