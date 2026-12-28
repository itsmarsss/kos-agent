import CoreGraphics
import DeviceCore
import DeviceLink
@testable import DeviceUI
import Foundation
import OSLog
import Testing

@testable import KOSDevice

/// A session's start and its end by the owner, on a Mac of the test's own: nothing is asked of macOS, and no session
/// goes live here, whose border and bar would be on the screen of whoever runs this.
@MainActor
@Suite("A session asked for on this Mac")
struct BeginTests {
  /// The prompt, held open until it is answered or taken down.
  private final class Prompt: Consenting {
    private(set) var asked = 0
    private var up: CheckedContinuation<ConsentPrompt.Answer, Never>?
    var showing: Bool { up != nil }
    func ask(_ request: ConsentPrompt.Request) async -> ConsentPrompt.Answer {
      asked += 1
      return await withCheckedContinuation { up = $0 }
    }
    func cancel() {
      up?.resume(returning: .withdrawn)
      up = nil
    }
  }

  /// The windows, read only once the test lets them be.
  private final class Reading {
    private(set) var began = false
    private var held: CheckedContinuation<Void, Never>?
    func windows() async -> [WindowCatalog.Entry] {
      began = true
      await withCheckedContinuation { held = $0 }
      return []
    }
    func done() {
      held?.resume()
      held = nil
    }
  }

  @MainActor
  private final class Desk {
    let prompt = Prompt()
    let reading = Reading()
    let settings: Settings
    let controller: DeviceController
    private let defaults: UserDefaults
    private let name = "kos-device-test-\(UUID().uuidString)"

    init(slow: Bool = false, live: String? = nil) throws {
      defaults = UserDefaults(suiteName: name)!
      defaults.set(false, forKey: "sounds")
      settings = Settings(defaults: defaults, loadRules: { .init(OwnerRules().kept()) }, saveRules: { _ in true })
      var sessions = Sessions()
      if let live {
        try sessions.ask("s0", from: live)
        _ = try sessions.grant(
          "s0", task: "File the receipts", requester: "KOS", minutes: 15,
          space: Space(display: Rect(x: 0, y: 0, width: 100, height: 100), maxEdge: 100), now: Date())
      }
      let here = OwnerAway(centers: .init(workspace: NotificationCenter(), distributed: NotificationCenter())) {
        .init(session: ["CGSSessionScreenIsLocked": false], displaysAsleep: [false])
      }
      controller = DeviceController(
        settings: settings, overlay: OverlayController(), consent: prompt,
        mac: MacReach(
          permissions: { Permissions(screen: true, input: true) },
          windows: { [reading] _ in slow ? await reading.windows() : [] }, away: here),
        sessions: sessions)
    }

    deinit { defaults.removePersistentDomain(forName: name) }

    /// A start from that KOS, and how it is answered.
    func begin(_ session: String, from origin: String) throws -> Task<[String: Any], Error> {
      let words = #"{"t":"call","id":1,"method":"session.begin","params":{"session":"\#(session)","task":"File the receipts","requester":"KOS","minutes":15}}"#
      guard case .call(let call) = try Inbound.decode(Data(words.utf8)) else { throw DeviceError.badRequest("not a call") }
      return Task { [controller] in
        let reply = try #require(await controller.handle(call, from: origin))
        return try #require(try JSONSerialization.jsonObject(with: reply) as? [String: Any])
      }
    }
  }

  /// Turns, not seconds: every other test of the package is at the same main actor.
  private func until(_ what: String, _ holds: () -> Bool) async throws {
    for _ in 0..<2000 {
      if holds() { return }
      try await Task.sleep(for: .milliseconds(10))
    }
    try #require(holds(), "\(what)")
  }

  /// Disconnect and Unpair end what their KOS asks for, its line up or not, and nothing of another's.
  @Test func aKOSLetGoLosesItsOpenAsk() async throws {
    let desk = try Desk()
    let start = try desk.begin("s1", from: "d1")
    try await until("the ask") { desk.prompt.showing }
    desk.controller.lineDropped(from: "d2")
    #expect(desk.prompt.showing && desk.controller.asking?.origin == "d1")
    desk.controller.lineDropped(from: "d1")
    #expect(!desk.prompt.showing)
    let reply = try await start.value
    #expect((reply["result"] as? [String: Any])?["granted"] as? Bool == false, "\(reply)")
    #expect(desk.controller.asking == nil && desk.controller.live == nil)
    // The Mac is free: the next one asks.
    let next = try desk.begin("s2", from: "d2")
    try await until("the next ask") { desk.prompt.showing }
    #expect(desk.prompt.asked == 2)
    desk.controller.lineDropped(from: "d2")
    _ = try await next.value
  }

  /// As the owner presses Disconnect and Unpair: on the app's own lines, which nothing here dials.
  @Test(arguments: [false, true])
  func theLinesEndWhatTheirKOSHasHere(unpairs: Bool) throws {
    let desk = try Desk(live: "d1")
    let lines = desk.controller.lines()
    let kos = ["d1", "d2"].map { Pairing(deviceId: $0, address: "https://\($0).example", hostKey: "k", deviceKey: Data(), name: "Mac") }
    for paired in kos {
      lines.add(Connection(log: Logger(subsystem: "test", category: "line"), app: AppInfo(version: "1", platform: "macos", os: "test")), for: paired.deviceId)
    }
    let press: (Pairing) -> Void = { if unpairs { lines.unpair($0.deviceId) } else { lines.disconnect($0) } }
    press(kos[1])
    #expect(desk.controller.live?.id == "s0")
    press(kos[0])
    #expect(desk.controller.live == nil)
  }

  @Test func aKOSLetGoLosesItsSession() throws {
    let desk = try Desk(live: "d1")
    desk.controller.lineDropped(from: "d2")
    #expect(desk.controller.live?.id == "s0")
    desk.controller.lineDropped(from: "d1")
    #expect(desk.controller.live == nil)
  }

  /// Whatever ends a start while the windows are read, no ask comes up after it.
  @Test(arguments: ["stop", "disconnect", "pause"])
  func aStartEndedWhileTheWindowsAreReadAsksNothing(by what: String) async throws {
    let desk = try Desk(slow: true)
    let start = try desk.begin("s1", from: "d1")
    try await until("the windows") { desk.reading.began }
    switch what {
    case "stop": desk.controller.stop()
    case "disconnect": desk.controller.lineDropped(from: "d1")
    default: #expect(desk.controller.setPausedHere(true))
    }
    desk.reading.done()
    // One that asked all the same would wait for an answer: it is taken down here, and counted.
    let watch = Task { @MainActor in
      while desk.prompt.asked == 0 { try await Task.sleep(for: .milliseconds(20)) }
      desk.prompt.cancel()
    }
    let reply = try await start.value
    watch.cancel()
    #expect(desk.prompt.asked == 0)
    #expect(reply["error"] != nil, "\(reply)")
    #expect(desk.controller.live == nil && desk.controller.asking == nil)
  }
}
