import AppKit
import DeviceKit

/// Nothing listens unseen. The chat's microphone is open only while the Mac
/// shows that it is, so whatever takes that from the owner's eyes ends the
/// listening, hands-free too: the chat window leaving the screen, KOS for
/// Mac hidden, the display or the Mac asleep, the screen locked or its
/// saver up, another user switched to. Turning it on again is the owner's.
@MainActor
public final class ListeningGuard {
  /// Where macOS says each of those: its own three notification centers, or a test's.
  public struct Centers {
    public var app: NotificationCenter
    public var workspace: NotificationCenter
    public var distributed: NotificationCenter

    public init(app: NotificationCenter, workspace: NotificationCenter, distributed: NotificationCenter) {
      self.app = app
      self.workspace = workspace
      self.distributed = distributed
    }

    public static var system: Centers {
      Centers(app: .default, workspace: NSWorkspace.shared.notificationCenter, distributed: DistributedNotificationCenter.default())
    }
  }

  /// KOS for Mac hidden takes its windows with it.
  public static let appEnds: [Notification.Name] = [NSApplication.didHideNotification]
  /// The display asleep, the Mac going to sleep, another user's session in front.
  public static let workspaceEnds: [Notification.Name] = [
    NSWorkspace.screensDidSleepNotification, NSWorkspace.willSleepNotification, NSWorkspace.sessionDidResignActiveNotification,
  ]
  /// The screen locked, or its saver started: macOS says these to every app, by name.
  public static let distributedEnds: [Notification.Name] = [
    Notification.Name("com.apple.screenIsLocked"), Notification.Name("com.apple.screensaver.didstart"),
  ]

  private let voice: VoiceModel

  public init(voice: VoiceModel, centers: Centers = .system) {
    self.voice = voice
    for (center, names) in [(centers.app, Self.appEnds), (centers.workspace, Self.workspaceEnds), (centers.distributed, Self.distributedEnds)] {
      for name in names {
        // Kept for as long as the app runs, as the chat is; a voice that is gone is told nothing.
        _ = center.addObserver(forName: name, object: nil, queue: .main) { [weak voice] _ in
          MainActor.assumeIsolated { voice?.cancel() }
        }
      }
    }
  }

  /// The chat window left the screen, however it did.
  public func windowLeft() {
    voice.cancel()
  }
}
