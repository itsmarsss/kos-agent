import Foundation
import Testing

@testable import DeviceCore

@MainActor
private struct Given: OwnerHandProving {
  func prove(_ reason: String) async -> Bool { true }
}

/// The session and the mode together, as the app drives them: what a start becomes when the owner takes the Mac under
/// it, what else may work here, and what the border says.
@MainActor
@Suite("Whole screen over the session")
struct ScreenUseTests {
  private let now = Moment(date: Date(timeIntervalSince1970: 1_700_000_000), steady: .now)
  private let home = "dev_home"
  private let work = "dev_work"
  private let ready = WholeScreen.Ready(unlocked: true, permitted: true, pausedHere: false, lineUp: true)
  private let space = Space(display: Rect(x: 0, y: 0, width: 800, height: 600), maxEdge: 800)

  private func later(_ seconds: TimeInterval) -> Moment {
    Moment(date: now.date.addingTimeInterval(seconds), steady: now.steady.advanced(by: .seconds(seconds)))
  }

  private func turnOn(_ use: inout ScreenUse, minutes: Int = 30) async throws -> String? {
    let at = now
    let proof = await HandProof.ask(Given(), reason: "test", now: { at })!
    return try use.turnOn(proof, for: home, minutes: minutes, ready: ready, now: now)
  }

  private func grant(_ use: inout ScreenUse, _ id: String = "s1", minutes: Int = 60) throws -> LiveSession {
    try use.grant(id, task: "t", requester: "r", minutes: minutes, space: space, now: now)
  }

  private func code(_ work: () throws -> Void) -> ErrorCode? {
    do { try work() } catch { return (error as? DeviceError)?.code }
    return nil
  }

  /// On, with a session of its own live.
  private func working() async throws -> ScreenUse {
    var use = ScreenUse()
    _ = try await turnOn(&use)
    try use.ask("s1", from: home, turn: .owner)
    _ = try grant(&use)
    return use
  }

  // MARK: The owner takes the Mac under a start

  @Test("Take over while an app opens for a start: the start is over, and no session comes of it")
  func takenDuringAStart() async throws {
    var use = ScreenUse()
    _ = try await turnOn(&use)
    try use.ask("s1", from: home, turn: .owner)
    #expect(use.start(now: now) == .allowed(until: now.date.addingTimeInterval(30 * 60)))
    try use.standing("s1", now: now)
    // There is no session to pause yet, only the mode.
    let paused = use.pause(now: now.date, showing: nil)
    #expect(paused == nil && use.whole.phase == .paused)
    #expect(code { try use.standing("s1", now: now) } == .refused)
    #expect(code { _ = try grant(&use) } == .refused)
    #expect(use.sessions.phase == .idle && use.shown == .whole)
    // Handed back, the next one starts.
    _ = use.handBack(heard: false, now: now.date)
    try use.ask("s2", from: home, turn: .owner)
    #expect(try grant(&use, "s2").until == now.date.addingTimeInterval(30 * 60))
  }

  @Test("Take over as the session is given holds its first step, and every one until Hand back")
  func takenAsGiven() async throws {
    var use = try await working()
    let paused = use.pause(now: now.date, showing: "ask1")
    #expect(paused == "s1" && use.refusal(of: "s1", now: now)?.code == .paused)
    #expect(code { _ = try use.authorize("s1", from: home, now: now) } == .paused)
    // Neither an answer to an ask nor words a microphone heard give it back.
    let answered = use.answered(ask: "ask1", now: now.date)
    let heard = use.handBack(heard: true, now: now.date)
    #expect(answered == nil && heard == nil && use.whole.phase == .paused)
    let back = use.handBack(heard: false, now: now.date)
    #expect(back == "s1" && use.refusal(of: "s1", now: now) == nil)
    #expect(try use.authorize("s1", from: home, now: now).id == "s1")
  }

  @Test("the mode's own pause holds a step whatever the session says of itself")
  func pausedModeAlone() async throws {
    var use = try await working()
    _ = use.pause(now: now.date, showing: nil)
    _ = use.sessions.resume(now: now.date)
    #expect(use.sessions.live?.paused == false && use.refusal(of: "s1", now: now)?.code == .paused)
    #expect(code { _ = try use.authorize("s1", from: home, now: now) } == .paused)
  }

  // MARK: What else may work here

  @Test("on or paused, a dispatch, a schedule and another KOS are given no session, asked for before the mode or after")
  func othersStart() async throws {
    for pausing in [false, true] {
      for (kos, turn) in [(work, TurnKind.owner), (home, .other), (home, nil)] as [(String, TurnKind?)] {
        // Its ask was up as the mode came on: a yes to it, or a standing grant, gives nothing now.
        var use = ScreenUse()
        try use.ask("s1", from: kos, turn: turn)
        #expect(use.start(now: now) == .asEver)
        _ = try await turnOn(&use)
        if pausing { _ = use.pause(now: now.date, showing: nil) }
        #expect(code { try use.standing("s1", now: now) } == .refused)
        #expect(code { _ = try grant(&use) } == .refused)
        #expect(use.sessions.phase == .idle && use.shown == .whole)
      }
    }
  }

  @Test("one live as the mode comes on goes on as itself: its own border, its own end, and paused by the same hand")
  func othersLive() async throws {
    var use = ScreenUse()
    try use.ask("s1", from: work, turn: .owner)
    let before = try grant(&use)
    let mine = try await turnOn(&use)
    #expect(mine == nil && !use.inWhole && use.shown == .session)
    #expect(use.sessions.live?.until == before.until)
    let paused = use.pause(now: now.date, showing: "ask1")
    #expect(paused == "s1" && use.whole.phase == .paused && use.shown == .session)
    #expect(use.refusal(of: "s1", now: now)?.code == .paused)
    // More time is its own, not the mode's behind it.
    let end = use.whole.until(now)
    let more = use.extend(now: now)
    #expect(more == before.until.addingTimeInterval(Sessions.extension_) && use.whole.until(now) == end)
    // Over, the border is the mode's again, and says the owner has the Mac.
    use.sessions.end()
    #expect(use.shown == .whole && use.whole.phase == .paused)
  }

  @Test("the border is of what is live, of the mode with none, and of nothing when it is off")
  func shown() async throws {
    var use = ScreenUse()
    #expect(use.shown == .nothing)
    try use.ask("s1", from: home, turn: .owner)
    #expect(use.shown == .nothing)
    _ = try grant(&use)
    #expect(use.shown == .session)
    _ = try await turnOn(&use)
    #expect(use.shown == .whole)
    use.endWhole()
    #expect(use.shown == .session)
  }

  // MARK: Its end

  @Test("a session the mode comes on over has the mode's end from then on, so more time is one number")
  func oneEnd() async throws {
    var use = ScreenUse()
    try use.ask("s1", from: home, turn: .owner)
    _ = try grant(&use, minutes: 5)
    let mine = try await turnOn(&use)
    #expect(mine == "s1" && use.sessions.live?.until == now.date.addingTimeInterval(30 * 60))
    let more = use.extend(now: now)
    #expect(more == now.date.addingTimeInterval(45 * 60))
    #expect(use.sessions.live?.until == more && use.whole.until(now) == more)
    #expect(use.refusal(of: "s1", now: later(45 * 60))?.code == .noSession)
  }

  @Test("turned on while the owner has the Mac, they have it still")
  func onWhilePaused() async throws {
    for kos in [home, work] {
      var use = ScreenUse()
      try use.ask("s1", from: kos, turn: .owner)
      _ = try grant(&use)
      _ = use.pause(now: now.date, showing: "ask1")
      _ = try await turnOn(&use)
      let answered = use.answered(ask: "ask1", now: now.date)
      #expect(use.whole.phase == .paused && answered == nil && use.sessions.live?.paused == true)
    }
  }

  @Test("with the mode off a pause, an answer and a hand back are the session's as ever")
  func offIsAsEver() throws {
    var use = ScreenUse()
    try use.ask("s1", from: home, turn: .owner)
    _ = try grant(&use)
    let paused = use.pause(now: now.date, showing: "ask1")
    let answered = use.answered(ask: "ask1", now: now.date)
    #expect(paused == "s1" && answered == "s1" && use.refusal(of: "s1", now: now) == nil)
    _ = use.pause(now: now.date, showing: nil)
    let heard = use.handBack(heard: true, now: now.date)
    #expect(heard == "s1")
  }
}
