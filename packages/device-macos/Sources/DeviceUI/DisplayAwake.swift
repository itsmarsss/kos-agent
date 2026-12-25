import DeviceCore
import Foundation

/// Keeps the display on while KOS works, and only then: a display that idles off, or a saver that comes up, ends the
/// session (`OwnerAway`), and much of KOS's work posts no input. Follows the session itself, so whatever ends or
/// pauses it lets the display go; macOS lets go of it with the process, however that ends. The Mac so does not lock by
/// itself while a session is live, which its time limit and idle limit bound.
@MainActor
public final class DisplayAwake {
  private let hold: () -> NSObjectProtocol
  private let release: (NSObjectProtocol) -> Void
  private var held: NSObjectProtocol?

  public convenience init() {
    self.init(
      hold: { ProcessInfo.processInfo.beginActivity(options: [.userInitiated, .idleDisplaySleepDisabled], reason: "KOS is working on this Mac's screen") },
      release: { ProcessInfo.processInfo.endActivity($0) })
  }

  init(hold: @escaping () -> NSObjectProtocol, release: @escaping (NSObjectProtocol) -> Void) {
    self.hold = hold
    self.release = release
  }

  /// Live, and not the owner's to hand back. A wait for their yes keeps it: they may give it from their phone, and the
  /// idle limit runs meanwhile.
  public func follow(_ session: LiveSession?) {
    let working = session.map { !$0.paused } ?? false
    if working, held == nil {
      held = hold()
    } else if !working, let token = held {
      release(token)
      held = nil
    }
  }
}
