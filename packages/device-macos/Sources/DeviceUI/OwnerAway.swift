import AppKit

/// The Mac leaving the owner's eyes: the display or the Mac asleep, the screen locked or its saver up, another user
/// switched to. One watch for all that may not go on unseen: the microphone (`ListeningGuard`) and a computer
/// session. It says when the owner left and never when they came back: nothing it ended starts again by itself.
@MainActor
public final class OwnerAway: NSObject {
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

  /// The one watch of the running app.
  public static let system = OwnerAway(centers: .system)

  /// The display asleep, the Mac going to sleep, another user's session in front.
  public static let workspaceNotices: [Notification.Name] = [
    NSWorkspace.screensDidSleepNotification, NSWorkspace.willSleepNotification, NSWorkspace.sessionDidResignActiveNotification,
  ]
  /// The screen locked, or its saver started: macOS says these to every app, by name.
  public static let distributedNotices: [Notification.Name] = [
    Notification.Name("com.apple.screenIsLocked"), Notification.Name("com.apple.screensaver.didstart"),
  ]

  private var told: [(String) -> Void] = []

  public init(centers: Centers) {
    super.init()
    for name in Self.workspaceNotices {
      centers.workspace.addObserver(self, selector: #selector(left(_:)), name: name, object: nil)
    }
    for name in Self.distributedNotices {
      // KOS for Mac is rarely the app in front, and macOS may hold these back from one that is not.
      if let distributed = centers.distributed as? DistributedNotificationCenter {
        distributed.addObserver(self, selector: #selector(left(_:)), name: name, object: nil, suspensionBehavior: .deliverImmediately)
      } else {
        centers.distributed.addObserver(self, selector: #selector(left(_:)), name: name, object: nil)
      }
    }
  }

  /// Whether the screen is locked, or another user's session is in front, as macOS says it at this moment: what a
  /// start is refused by, since one made while the owner is away would outlive the end their leaving brought.
  public static var isAwayNow: Bool {
    isAway(session: CGSessionCopyCurrentDictionary() as? [String: Any] ?? [:])
  }

  static func isAway(session: [String: Any]) -> Bool {
    session["CGSSessionScreenIsLocked"] as? Bool == true || session[kCGSessionOnConsoleKey] as? Bool == false
  }

  /// `act` is told each time the owner's eyes leave the Mac, with the notice that said so. Kept as long as the watch is.
  public func whenAway(_ act: @escaping (String) -> Void) {
    told.append(act)
  }

  /// macOS says these on the main thread, before it sleeps or locks: what must end has ended when this returns.
  @objc private func left(_ note: Notification) {
    for act in told { act(note.name.rawValue) }
  }
}
