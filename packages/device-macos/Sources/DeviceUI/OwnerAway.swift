import AppKit
import DeviceCore

/// A center that holds a notice back while the app that watches is not in front, unless it is asked not to.
/// KOS for Mac is almost never in front.
protocol HoldingCenter {
  func watch(_ observer: Any, _ selector: Selector, _ name: Notification.Name, _ behavior: DistributedNotificationCenter.SuspensionBehavior)
}

extension DistributedNotificationCenter: HoldingCenter {
  func watch(_ observer: Any, _ selector: Selector, _ name: Notification.Name, _ behavior: DistributedNotificationCenter.SuspensionBehavior) {
    addObserver(observer, selector: selector, name: name, object: nil, suspensionBehavior: behavior)
  }
}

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
    Notification.Name("com.apple.screenIsLocked"), saverUpNotice,
  ]

  /// The saver gone, by its own notice or by the unlock.
  static let saverGone: [Notification.Name] = [
    Notification.Name("com.apple.screensaver.didstop"), Notification.Name("com.apple.screenIsUnlocked"),
  ]
  /// What tells of the owner back at the Mac, should those undocumented notices be lost: a wake alone does not, since
  /// power plugged in wakes a display with the saver still up.
  static let returns: [Notification.Name] = [NSWorkspace.screensDidWakeNotification, NSWorkspace.sessionDidBecomeActiveNotification]
  private static let saverUpNotice = Notification.Name("com.apple.screensaver.didstart")

  private var told: [(String) -> Void] = []
  /// When the saver came up, by `Reading.uptime`; none while it is not.
  private var saverSince: TimeInterval?
  private let reading: () -> Reading

  /// What macOS says of the Mac at one moment.
  struct Reading {
    /// The login session in front; none when macOS says nothing of one.
    var session: [String: Any]?
    /// Each display there is, and whether it is asleep.
    var displaysAsleep: [Bool]
    /// Seconds since the Mac started, its sleep left out, and since anyone last touched the keyboard or pointer.
    var uptime: TimeInterval = 0
    var untouched: TimeInterval = 0

    static func now() -> Reading {
      var ids = [CGDirectDisplayID](repeating: 0, count: 16)
      var count: UInt32 = 0
      let read = CGGetOnlineDisplayList(UInt32(ids.count), &ids, &count) == .success
      return Reading(
        session: CGSessionCopyCurrentDictionary() as? [String: Any],
        displaysAsleep: read ? ids.prefix(Int(count)).map { CGDisplayIsAsleep($0) != 0 } : [],
        uptime: ProcessInfo.processInfo.systemUptime,
        untouched: CGEventSource.secondsSinceLastEventType(.hidSystemState, eventType: CGEventType(rawValue: ~0)!))
    }
  }

  public convenience init(centers: Centers) {
    self.init(centers: centers, reading: Reading.now)
  }

  init(centers: Centers, reading: @escaping () -> Reading) {
    self.reading = reading
    super.init()
    watch(centers, workspace: Self.workspaceNotices, distributed: Self.distributedNotices, #selector(left(_:)))
    watch(centers, workspace: [], distributed: Self.saverGone, #selector(saverStopped(_:)))
    watch(centers, workspace: Self.returns, distributed: [], #selector(cameBack(_:)))
  }

  /// The one way any notice is watched: at once, in front or not.
  private func watch(_ centers: Centers, workspace: [Notification.Name], distributed: [Notification.Name], _ selector: Selector) {
    for name in workspace { centers.workspace.addObserver(self, selector: selector, name: name, object: nil) }
    for name in distributed {
      if let holding = centers.distributed as? HoldingCenter {
        holding.watch(self, selector, name, .deliverImmediately)
      } else {
        centers.distributed.addObserver(self, selector: selector, name: name, object: nil)
      }
    }
  }

  /// Whether the owner's eyes are off the Mac at this moment: the screen locked, another user's session in front, every
  /// display asleep, or the saver up. What a start is refused by, since one made meanwhile would outlive the end their
  /// leaving brought: no second notice comes for a display already dark. What cannot be read counts as away.
  public var isAwayNow: Bool {
    let now = reading()
    guard saverSince == nil, let session = now.session else { return true }
    return session["CGSSessionScreenIsLocked"] as? Bool == true || session[kCGSessionOnConsoleKey] as? Bool == false
      || now.displaysAsleep.allSatisfy { $0 }
  }

  /// Why a step of a live session is not taken now, if it is not: one reading is enough to hold a step back, where the
  /// session's end waits for two (`AwayLooks`).
  public var stepRefusal: DeviceError? {
    isAwayNow ? DeviceError(.away, "This Mac is locked, its displays are asleep, its screen saver is up or another user is in front, so nothing was done.") : nil
  }

  /// `act` is told each time the owner's eyes leave the Mac, with the notice that said so. Kept as long as the watch is.
  public func whenAway(_ act: @escaping (String) -> Void) {
    told.append(act)
  }

  /// macOS says these on the main thread, before it sleeps or locks: what must end has ended when this returns.
  @objc private func left(_ note: Notification) {
    if note.name == Self.saverUpNotice { saverSince = reading().uptime }
    for act in told { act(note.name.rawValue) }
  }

  /// The owner found away with no notice of it (`AwayLooks`): all that a notice ends, ends.
  public func leftUnsaid() {
    for act in told { act("no notice came") }
  }

  @objc private func saverStopped(_: Notification) {
    saverSince = nil
  }

  /// Someone at the Mac puts the saver away; a wake with nobody's hand in it leaves it as it was.
  @objc private func cameBack(_: Notification) {
    let now = reading()
    if let since = saverSince, now.untouched < now.uptime - since { saverSince = nil }
  }
}

/// The once-a-second look for an end no notice told of. One reading alone ends nothing: a monitor unplugged or
/// switched leaves the Mac with no display for a moment.
public struct AwayLooks: Sendable {
  private var before = false

  public init() {}

  /// Whether this look and the one before it both found the owner away.
  public mutating func saw(away: Bool) -> Bool {
    defer { before = away }
    return away && before
  }
}
