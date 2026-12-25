import AppKit
import DeviceKit

/// Nothing listens while the owner cannot see that it does. The menu bar says
/// the microphone is open for as long as it is, whatever KOS for Mac's own
/// windows do; so what ends the listening, hands-free too, is the Mac itself
/// leaving the owner's eyes: the display or the Mac asleep, the screen
/// locked or its saver up, another user switched to. Turning it on again is
/// the owner's.
@MainActor
public final class ListeningGuard {
  /// Where macOS says each of those: its own two notification centers, or a test's.
  public struct Centers {
    public var workspace: NotificationCenter
    public var distributed: NotificationCenter

    public init(workspace: NotificationCenter, distributed: NotificationCenter) {
      self.workspace = workspace
      self.distributed = distributed
    }

    public static var system: Centers {
      Centers(workspace: NSWorkspace.shared.notificationCenter, distributed: DistributedNotificationCenter.default())
    }
  }

  /// The display asleep, the Mac going to sleep, another user's session in front.
  public static let workspaceEnds: [Notification.Name] = [
    NSWorkspace.screensDidSleepNotification, NSWorkspace.willSleepNotification, NSWorkspace.sessionDidResignActiveNotification,
  ]
  /// The screen locked, or its saver started: macOS says these to every app, by name.
  public static let distributedEnds: [Notification.Name] = [
    Notification.Name("com.apple.screenIsLocked"), Notification.Name("com.apple.screensaver.didstart"),
  ]

  public init(voice: VoiceModel, centers: Centers = .system) {
    for (center, names) in [(centers.workspace, Self.workspaceEnds), (centers.distributed, Self.distributedEnds)] {
      for name in names {
        // Kept for as long as the app runs, as the chat is; a voice that is gone is told nothing.
        _ = center.addObserver(forName: name, object: nil, queue: .main) { [weak voice] _ in
          MainActor.assumeIsolated { voice?.cancel("locked or asleep: \(name.rawValue)") }
        }
      }
    }
  }
}
