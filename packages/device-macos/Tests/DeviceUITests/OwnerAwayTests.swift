import CoreGraphics
import Foundation
import Testing

@testable import DeviceCore
@testable import DeviceUI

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
    away.whenAway { _ in sessions.end() }
    distributed.post(name: Notification.Name("com.apple.screenIsLocked"), object: nil)
    #expect(sessions.phase == .idle)
    #expect(throws: DeviceError.self) { try sessions.authorize("s1", from: "dev_home", now: now) }
    #expect(EndReason.away.rawValue == "away")
  }

  @Test func theLockAndAnotherUserAreReadFromMacOSAtAStart() {
    #expect(OwnerAway.isAway(session: ["CGSSessionScreenIsLocked": true, kCGSessionOnConsoleKey as String: true]))
    #expect(OwnerAway.isAway(session: [kCGSessionOnConsoleKey as String: false]))
    #expect(!OwnerAway.isAway(session: [kCGSessionOnConsoleKey as String: true]))
    #expect(!OwnerAway.isAway(session: [:]))
  }
}
