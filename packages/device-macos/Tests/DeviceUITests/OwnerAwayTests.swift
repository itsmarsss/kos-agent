import CoreGraphics
import Foundation
import Testing

@testable import DeviceCore
@testable import DeviceUI

/// macOS's distributed center as an app that is not in front has it: a notice it did not ask for at once never comes.
private final class NotInFront: NotificationCenter, HoldingCenter, @unchecked Sendable {
  private(set) var heldBack: [Notification.Name] = []

  func watch(_ observer: Any, _ selector: Selector, _ name: Notification.Name, _ behavior: DistributedNotificationCenter.SuspensionBehavior) {
    guard behavior == .deliverImmediately else { return heldBack.append(name) }
    super.addObserver(observer, selector: selector, name: name, object: nil)
  }

  override func addObserver(_ observer: Any, selector: Selector, name: NSNotification.Name?, object: Any?) {
    if let name { heldBack.append(name) }
  }
}

/// What a computer session and the microphone both end on: one watch, told by macOS's own notices.
@MainActor
@Suite("The Mac leaving the owner's eyes")
struct OwnerAwayTests {
  @Test func eachNoticeTellsAllThatWatchAndNothingTellsOfAReturn() {
    let workspace = NotificationCenter()
    let distributed = NotificationCenter()
    let away = OwnerAway(centers: .init(workspace: workspace, distributed: distributed))
    var first: [String] = []
    var second = 0
    away.whenAway { first.append($0) }
    away.whenAway { _ in second += 1 }
    for name in OwnerAway.workspaceNotices { workspace.post(name: name, object: nil) }
    for name in OwnerAway.distributedNotices { distributed.post(name: name, object: nil) }
    #expect(first == (OwnerAway.workspaceNotices + OwnerAway.distributedNotices).map(\.rawValue))
    #expect(second == 5)
    // Unlocked, awake, the saver gone, the owner's session back: nothing is told, so nothing resumes.
    for name in ["com.apple.screenIsUnlocked", "com.apple.screensaver.didstop"] { distributed.post(name: .init(name), object: nil) }
    for name in ["NSWorkspaceDidWakeNotification", "NSWorkspaceScreensDidWakeNotification", "NSWorkspaceSessionDidBecomeActiveNotification"] {
      workspace.post(name: .init(name), object: nil)
    }
    #expect(second == 5)
  }

  @Test func aLiveSessionEndsWithItsReasonAndIsNotThereAfter() throws {
    let distributed = NotificationCenter()
    let away = OwnerAway(centers: .init(workspace: NotificationCenter(), distributed: distributed))
    var sessions = Sessions()
    try sessions.ask("s1", from: "dev_home")
    let now = Date(timeIntervalSince1970: 1_700_000_000)
    _ = try sessions.grant("s1", task: "t", requester: "r", minutes: 15, space: Space(display: Rect(x: 0, y: 0, width: 100, height: 100), maxEdge: 100), now: now)
    var told: String?
    away.whenAway { _ in told = sessions.ownerLeft() }
    distributed.post(name: Notification.Name("com.apple.screenIsLocked"), object: nil)
    #expect(sessions.phase == .idle && told == "s1" && sessions.leftBehind("s1"))
    #expect(throws: DeviceError.self) { try sessions.authorize("s1", from: "dev_home", now: now) }
    #expect(EndReason.away.rawValue == "away")
  }

  /// A watch on a Mac whose login session and displays read as given.
  private func watch(_ session: [String: Any]?, asleep: [Bool] = [false], workspace: NotificationCenter = NotificationCenter(), distributed: NotificationCenter = NotificationCenter()) -> OwnerAway {
    OwnerAway(centers: .init(workspace: workspace, distributed: distributed)) { .init(session: session, displaysAsleep: asleep) }
  }

  private static let front: [String: Any] = [kCGSessionOnConsoleKey as String: true]

  @Test func aStartIsRefusedBehindTheLockAndUnderAnotherUser() {
    #expect(!watch(Self.front).isAwayNow)
    #expect(watch(["CGSSessionScreenIsLocked": true, kCGSessionOnConsoleKey as String: true]).isAwayNow)
    #expect(watch([kCGSessionOnConsoleKey as String: false]).isAwayNow)
    // macOS says nothing of a session: not taken for one in front.
    #expect(watch(nil).isAwayNow)
  }

  @Test func aStartIsRefusedWithEveryDisplayAsleepThoughNotLockedYet() {
    #expect(watch(Self.front, asleep: [true]).isAwayNow)
    #expect(watch(Self.front, asleep: [true, true]).isAwayNow)
    #expect(watch(Self.front, asleep: []).isAwayNow)
    #expect(!watch(Self.front, asleep: [true, false]).isAwayNow)
  }

  @Test func aStartIsRefusedWhileTheSaverIsUpAndNotAfterWithAnotherAppInFront() {
    #expect(OwnerAway.saverGone.count == 2)
    for name in OwnerAway.saverGone {
      let distributed = NotInFront()
      let away = watch(Self.front, distributed: distributed)
      #expect(distributed.heldBack.isEmpty)
      distributed.post(name: Notification.Name("com.apple.screensaver.didstart"), object: nil)
      #expect(away.isAwayNow)
      distributed.post(name: name, object: nil)
      #expect(!away.isAwayNow, "\(name.rawValue)")
    }
  }

  /// The saver came up at 1000 s, and its own notices are lost.
  @Test func aWakeClearsTheSaverOnlyWithAHandAtTheMacSince() {
    #expect(OwnerAway.returns.count == 2)
    for name in OwnerAway.returns {
      for (untouched, away) in [(700.0, true), (2.0, false)] {
        let workspace = NotificationCenter()
        let distributed = NotInFront()
        var now = OwnerAway.Reading(session: Self.front, displaysAsleep: [false], uptime: 1_000, untouched: 400)
        let watch = OwnerAway(centers: .init(workspace: workspace, distributed: distributed)) { now }
        distributed.post(name: Notification.Name("com.apple.screensaver.didstart"), object: nil)
        // Five minutes on, the display wakes: power plugged in, or the owner's hand two seconds ago.
        (now.uptime, now.untouched) = (1_300, untouched)
        workspace.post(name: name, object: nil)
        #expect(watch.isAwayNow == away, "\(name.rawValue)")
      }
    }
  }

  @Test func oneReadingHoldsAStepBack() {
    #expect(watch(Self.front).stepRefusal == nil)
    #expect(watch(Self.front, asleep: [true]).stepRefusal?.code == .away)
  }

  @Test func oneReadingAloneEndsNoSession() {
    var looks = AwayLooks()
    var ends: [Bool] = []
    // A monitor switched over, seen gone once; then the owner really away.
    for away in [false, true, false, true, true] { ends.append(looks.saw(away: away)) }
    #expect(ends == [false, false, false, false, true])
  }
}
