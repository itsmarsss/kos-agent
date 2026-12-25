import DeviceCore
import Foundation

/// Keeps the display on while KOS works, and only then: a display that idles off, or a saver that comes up, ends the
/// session (`OwnerAway`), and KOS's own work is no input macOS counts. Follows the session itself, so whatever ends,
/// pauses or holds it up lets the display go; macOS lets go of it with the process, however that ends. The Mac so
/// does not lock by itself while KOS works, which the session's time limit and idle limit bound.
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

  /// Live, not the owner's to hand back, and not waiting on them: then nobody is working, and the display may sleep.
  public func follow(_ session: LiveSession?) {
    let working = session.map { !$0.paused && !$0.waiting } ?? false
    if working, held == nil {
      held = hold()
    } else if !working, let token = held {
      release(token)
      held = nil
    }
  }
}
