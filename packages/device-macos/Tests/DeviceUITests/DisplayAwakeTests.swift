import Foundation
import Testing

@testable import DeviceCore
@testable import DeviceUI

@MainActor
@Suite("The display kept on while KOS works")
struct DisplayAwakeTests {
  final class Holds {
    var up = 0
    var made = 0
  }

  private let now = Date(timeIntervalSince1970: 1_700_000_000)
  private let holds = Holds()

  private func awake() -> DisplayAwake {
    DisplayAwake(
      hold: { [holds] in
        holds.up += 1
        holds.made += 1
        return NSObject()
      },
      release: { [holds] _ in holds.up -= 1 })
  }

  private func live() throws -> Sessions {
    var sessions = Sessions()
    try sessions.ask("s1", from: "dev_home")
    _ = try sessions.grant("s1", task: "t", requester: "r", minutes: 15, space: Space(display: Rect(x: 0, y: 0, width: 100, height: 100), maxEdge: 100), now: now)
    return sessions
  }

  @Test func heldOnceWhileLiveAndLetGoWithTheSession() throws {
    let awake = awake()
    var sessions = Sessions()
    awake.follow(sessions.live)
    try sessions.ask("s0", from: "dev_home")
    awake.follow(sessions.live)
    #expect(holds.up == 0)
    sessions = try live()
    awake.follow(sessions.live)
    awake.follow(sessions.live)
    #expect(holds.up == 1 && holds.made == 1)
    _ = sessions.end()
    awake.follow(sessions.live)
    awake.follow(sessions.live)
    #expect(holds.up == 0)
  }

  @Test func letGoWhilePausedAndTakenAgainWhenHandedBack() throws {
    let awake = awake()
    var sessions = try live()
    awake.follow(sessions.live)
    _ = sessions.pause()
    awake.follow(sessions.live)
    #expect(holds.up == 0)
    _ = sessions.resume(now: now)
    awake.follow(sessions.live)
    #expect(holds.up == 1)
  }

  /// They may say yes from their phone; the idle limit ends a wait nobody answers, and the hold with it.
  @Test func heldWhileKOSWaitsOnTheOwnerUntilTheIdleLimit() throws {
    let awake = awake()
    var sessions = try live()
    _ = sessions.status("s1", from: "dev_home", step: nil, waiting: true)
    awake.follow(sessions.live)
    #expect(holds.up == 1)
    #expect(sessions.due(now.addingTimeInterval(sessions.idleLimit)) == .idle)
    _ = sessions.end()
    awake.follow(sessions.live)
    #expect(holds.up == 0)
  }
}
