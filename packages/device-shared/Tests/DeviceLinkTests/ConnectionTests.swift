import DeviceCore
import Foundation
import Network
import OSLog
import Testing

@testable import DeviceLink

/// What answers at an address, on this computer alone and for a test: a web server with one status, or a KOS with a key.
final class Answering: @unchecked Sendable {
  enum Kind {
    case page(Int)
    /// Sends whoever comes on to another address.
    case redirects(Int, to: String)
    /// Takes the line, and never says a word on it.
    case silent
    case kos(DeviceKey)
    /// Proves itself, then closes as KOS does when the owner removes the device there.
    case removes(DeviceKey)
    /// Proves itself, then puts the line out as KOS does when another of the same device comes.
    case replaces(DeviceKey)
    /// Proves itself, and keeps what is said to it.
    case hears(DeviceKey)
    /// Proves itself, and calls at once.
    case calls(DeviceKey)
    /// Proves itself, then puts the line out as KOS does for another of the device's, after a while.
    case replacesLater(DeviceKey)
    /// Lets the device in or not, never says who it is: closes as KOS does for a device it does not know, or with `reason`.
    case turnsAway(reason: String = "unknown device: KOS has no device by this id; pair again")
  }

  private let listener: NWListener
  private let queue = DispatchQueue(label: "answering")
  private var lines: [NWConnection] = []
  private var words: [String] = []
  /// What came on the lines after the hello.
  var heard: [String] { queue.sync { words } }
  /// How many came.
  var came: Int { queue.sync { lines.count } }

  init(_ kind: Kind) throws {
    let parameters = NWParameters.tcp
    parameters.requiredLocalEndpoint = .hostPort(host: "127.0.0.1", port: .any)
    switch kind {
    case .page, .redirects: break
    default: parameters.defaultProtocolStack.applicationProtocols.insert(NWProtocolWebSocket.Options(), at: 0)
    }
    listener = try NWListener(using: parameters)
    listener.newConnectionHandler = { [weak self] line in
      guard let self else { return }
      self.lines.append(line)
      line.start(queue: self.queue)
      switch kind {
      case .page(let status): Self.page(line, status)
      case .redirects(let status, let to): Self.page(line, status, "Location: \(to)\r\n")
      case .silent: break
      case .kos(let key): Self.kos(line, key)
      case .replaces(let key): Self.kos(line, key) { Self.close(line, 4009) }
      case .hears(let key): Self.kos(line, key) { self.hear(line) }
      case .calls(let key): Self.kos(line, key) { Self.say(line, #"{"t":"call","id":1,"method":"chat.show","params":{}}"#) }
      case .replacesLater(let key): Self.kos(line, key) { self.queue.asyncAfter(deadline: .now() + 1) { Self.close(line, 4009) } }
      case .removes(let key): Self.kos(line, key) { Self.close(line, 4003) }
      case .turnsAway(let reason):
        Self.say(line, #"{"t":"challenge","protocol":1,"nonce":"\#(Handshake.makeNonce())"}"#)
        line.receiveMessage { _, _, _, _ in Self.close(line, 4003, reason) }
      }
    }
  }

  func start() async throws -> String {
    await withCheckedContinuation { ready in
      listener.stateUpdateHandler = { [listener] state in
        guard case .ready = state else { return }
        listener.stateUpdateHandler = nil
        ready.resume()
      }
      listener.start(queue: queue)
    }
    return "http://127.0.0.1:\(try #require(listener.port).rawValue)"
  }

  func stop() {
    queue.sync {
      listener.cancel()
      lines.forEach { $0.cancel() }
    }
  }

  private func hear(_ line: NWConnection) {
    line.receiveMessage { data, _, _, error in
      guard error == nil, let data else { return }
      self.words.append(String(decoding: data, as: UTF8.self))
      self.hear(line)
    }
  }

  private static func page(_ line: NWConnection, _ status: Int, _ header: String = "") {
    line.receive(minimumIncompleteLength: 1, maximumLength: 65536) { _, _, _, _ in
      let answer = "HTTP/1.1 \(status) Status\r\nContent-Type: text/html\r\nContent-Length: 2\r\n\(header)Connection: close\r\n\r\nhi"
      line.send(content: Data(answer.utf8), completion: .contentProcessed { _ in line.cancel() })
    }
  }

  private static func kos(_ line: NWConnection, _ key: DeviceKey, then: @escaping @Sendable () -> Void = {}) {
    say(line, #"{"t":"challenge","protocol":1,"nonce":"\#(Handshake.makeNonce())"}"#)
    line.receiveMessage { data, _, _, _ in
      guard let data, let hello = try? JSONSerialization.jsonObject(with: data) as? [String: Any], let nonce = hello["nonce"] as? String,
        let device = hello["device"] as? String, let signature = try? key.sign(Handshake.hostPayload(deviceNonce: nonce, deviceId: device))
      else { return line.cancel() }
      say(line, #"{"t":"welcome","name":"Studio","signature":"\#(signature)"}"#)
      then()
    }
  }

  private static func say(_ line: NWConnection, _ text: String) {
    let frame = NWConnection.ContentContext(identifier: "text", metadata: [NWProtocolWebSocket.Metadata(opcode: .text)])
    line.send(content: Data(text.utf8), contentContext: frame, completion: .contentProcessed { _ in })
  }

  private static func close(_ line: NWConnection, _ code: UInt16, _ reason: String = "") {
    let metadata = NWProtocolWebSocket.Metadata(opcode: .close)
    metadata.closeCode = .privateCode(code)
    line.send(content: reason.isEmpty ? nil : Data(reason.utf8), contentContext: .init(identifier: "close", metadata: [metadata]), completion: .contentProcessed { _ in })
  }
}

@MainActor
@Suite("The line to KOS", .timeLimit(.minutes(2)))
struct ConnectionTests {
  private let kos = DeviceKey()

  private func pairing(_ address: String) -> Pairing {
    Pairing(deviceId: "dev_a", address: address, hostKey: kos.publicKeyBase64, deviceKey: DeviceKey().rawRepresentation, name: "Studio")
  }

  /// The owner's grants to one KOS, in memory.
  private final class Granted: GrantKeeping {
    private var keeper = RulesKeeper(load: { .init(nil) }, save: { _ in true }, oldHidden: { [] }, moved: {})
    init() { _ = keeper.change { $0.allow(.screen, for: "dev_a", name: "Screen", now: Date()) } }
    var kept: Bool { !keeper.rules.grants.grants.isEmpty }
    func dropGrants(of kos: String) { _ = keeper.dropGrants(of: kos) }
  }

  /// How a line to what answers there ends, and what was heard of it meanwhile.
  private func tried(_ kind: Answering.Kind) async throws -> (end: Connection.Status, line: Connection) {
    let there = try Answering(kind)
    let address = try await there.start()
    defer { there.stop() }
    let line = Connection(log: Logger(subsystem: "test", category: "line"), app: AppInfo(version: "1", platform: "macos", os: "test"))
    return (await line.start(proving: pairing(address)), line)
  }

  @Test func aWebPageWhereKOSWasIsToldFromNoAnswer() async throws {
    for status in [404, 200, 403] {
      let (end, line) = try await tried(.page(status))
      #expect(end == .notThere, "\(status)")
      line.stop()
    }
  }

  @Test func aProxyWhoseKOSIsStartingIsNoAnswer() async throws {
    for status in [408, 429, 502, 503] {
      let (end, line) = try await tried(.page(status))
      #expect(end == .offline("KOS is not answering."), "\(status)")
      line.stop()
    }
  }

  /// Followed, the line would be another host's, or off its encryption, and the next frame would go there.
  @Test func aRedirectIsAnotherPlaceAndIsNeverFollowed() async throws {
    let elsewhere = try Answering(.kos(kos))
    let target = try await elsewhere.start()
    defer { elsewhere.stop() }
    for status in [301, 302, 303, 307, 308] {
      let (end, line) = try await tried(.redirects(status, to: "\(target)/api/devices/socket"))
      #expect(end == .notThere, "\(status)")
      line.stop()
    }
    #expect(elsewhere.came == 0)
  }

  @Test func aTrialCancelledStopsAtOnce() async throws {
    let there = try Answering(.silent)
    let address = try await there.start()
    defer { there.stop() }
    let line = Connection(log: Logger(subsystem: "test", category: "line"), app: AppInfo(version: "1", platform: "macos", os: "test"))
    let trial = Task { await line.start(proving: pairing(address)) }
    while line.status != .connecting { try await Task.sleep(for: .milliseconds(10)) }
    let asked = ContinuousClock.now
    trial.cancel()
    #expect(await trial.value == .disconnected)
    #expect(ContinuousClock.now - asked < .seconds(5))
    line.stop()
    // One cancelled before it began dials nobody.
    let early = Connection(log: Logger(subsystem: "test", category: "line"), app: AppInfo(version: "1", platform: "macos", os: "test"))
    let never = Task { await early.start(proving: pairing(address)) }
    never.cancel()
    #expect(await never.value == .disconnected)
    early.stop()
  }

  @Test func aTrialThatMayNotGreetSaysNothingAndIsStopped() async throws {
    let there = try Answering(.kos(kos))
    let address = try await there.start()
    defer { there.stop() }
    let line = Connection(log: Logger(subsystem: "test", category: "line"), app: AppInfo(version: "1", platform: "macos", os: "test"))
    line.mayGreet = { false }
    #expect(await line.start(proving: pairing(address)) == .disconnected)
    #expect(!line.reached)
    line.stop()
  }

  /// KOS puts a device's other line out for one it lets in, and for no other.
  @Test func oneKOSTurnedAwayWasInNobodysPlace() async throws {
    for (kind, reached) in [(Answering.Kind.kos(kos), true), (.turnsAway(), false), (.kos(DeviceKey()), false)] {
      let (_, line) = try await tried(kind)
      #expect(line.reached == reached, "\(kind)")
      #expect(line.greeted, "\(kind)")
      line.stop()
    }
  }

  /// A given up trial's hello may reach KOS after the old line's: that line comes back once more, and then lets be.
  @Test func aLinePutBackOnDialsOnceMoreAndNoFurther() async throws {
    let there = try Answering(.replaces(kos))
    let address = try await there.start()
    defer { there.stop() }
    let line = Connection(log: Logger(subsystem: "test", category: "line"), app: AppInfo(version: "1", platform: "macos", os: "test"))
    func settled(at times: Int) async throws {
      let end = ContinuousClock.now + .seconds(20)
      while there.came < times || line.status != .replaced, ContinuousClock.now < end { try await Task.sleep(for: .milliseconds(20)) }
      try await Task.sleep(for: .seconds(4))
      #expect(there.came == times)
      #expect(line.status == .replaced)
    }
    line.start(pairing(address))
    try await settled(at: 1)
    line.backOn()
    try await settled(at: 3)
    line.stop()
  }

  /// A relay that passed a trial's hello on and turned the trial away: the line it puts out comes back by itself, once.
  @Test func aLineOnGuardComesBackOnceWithoutBeingDialledBefore() async throws {
    let there = try Answering(.replacesLater(kos))
    let address = try await there.start()
    defer { there.stop() }
    let line = Connection(log: Logger(subsystem: "test", category: "line"), app: AppInfo(version: "1", platform: "macos", os: "test"))
    line.start(pairing(address))
    let end = ContinuousClock.now + .seconds(20)
    while !line.isProven, ContinuousClock.now < end { try await Task.sleep(for: .milliseconds(20)) }
    line.onGuard()
    #expect(line.isProven && there.came == 1)
    while there.came < 2, ContinuousClock.now < end { try await Task.sleep(for: .milliseconds(20)) }
    try await Task.sleep(for: .seconds(5))
    #expect(there.came == 2 && line.status == .replaced)
    line.stop()
  }

  /// Consent given or taken back while an address is tried goes to the old line: the new one hears it once it is that KOS's.
  @Test func aLineAdoptedHearsWhatChangedSinceItsHello() async throws {
    let there = try Answering(.hears(kos))
    let address = try await there.start()
    defer { there.stop() }
    for changes in [true, false] {
      let before = there.heard.count
      let line = Connection(log: Logger(subsystem: "test", category: "line"), app: AppInfo(version: "1", platform: "macos", os: "test"))
      var state = DeviceState(consent: .device, permissions: Permissions(screen: true, input: true), displays: [])
      line.state = { state }
      #expect(await line.start(proving: pairing(address)) == .connected(name: "Studio"))
      if changes { state.permissions = Permissions(screen: false, input: true) }
      line.adopt()
      let end = ContinuousClock.now + .seconds(changes ? 10 : 1)
      while there.heard.count == before, ContinuousClock.now < end { try await Task.sleep(for: .milliseconds(20)) }
      let heard = there.heard.dropFirst(before)
      #expect(heard.count == (changes ? 1 : 0), "\(heard)")
      if let word = heard.first {
        let said = try #require(try JSONSerialization.jsonObject(with: Data(word.utf8)) as? [String: Any])
        #expect(said["t"] as? String == "state" && (said["permissions"] as? [String: Any])?["screen"] as? Bool == false)
      }
      line.stop()
    }
  }

  /// A trial's line is nobody's until it is taken: what KOS calls for on it waits, and is answered once.
  @Test func noCallIsTakenOnATrialUntilItIsAdopted() async throws {
    let there = try Answering(.calls(kos))
    let address = try await there.start()
    defer { there.stop() }
    let line = Connection(log: Logger(subsystem: "test", category: "line"), app: AppInfo(version: "1", platform: "macos", os: "test"))
    var called: [String] = []
    line.onCall = { called.append($0.method); return nil }
    #expect(await line.start(proving: pairing(address)) == .connected(name: "Studio"))
    try await Task.sleep(for: .milliseconds(500))
    #expect(called.isEmpty)
    line.adopt()
    let end = ContinuousClock.now + .seconds(10)
    while called.isEmpty, ContinuousClock.now < end { try await Task.sleep(for: .milliseconds(20)) }
    #expect(called == ["chat.show"])
    line.stop()
    // Held off or dropped before it is anybody's, what it called for is not acted on, adopted or not.
    let off = Connection(log: Logger(subsystem: "test", category: "line"), app: AppInfo(version: "1", platform: "macos", os: "test"))
    off.onCall = { _ in Issue.record("a call of a line held off was taken"); return nil }
    #expect(await off.start(proving: pairing(address)) == .connected(name: "Studio"))
    try await Task.sleep(for: .milliseconds(500))
    off.hold(pairing(address))
    off.adopt()
    try await Task.sleep(for: .milliseconds(300))
    off.stop()
    // An ordinary line answers at once.
    let gone = Connection(log: Logger(subsystem: "test", category: "line"), app: AppInfo(version: "1", platform: "macos", os: "test"))
    var heard = 0
    gone.onCall = { _ in heard += 1; return nil }
    gone.start(pairing(address))
    while heard == 0, ContinuousClock.now < end { try await Task.sleep(for: .milliseconds(20)) }
    #expect(heard == 1)
    gone.stop()
  }

  @Test func theLocalNetworksListenerSaysItTakesPhonesOnly() async throws {
    let (end, line) = try await tried(.turnsAway(reason: "not a phone: only phones connect over Wi-Fi"))
    #expect(end == .phonesOnly)
    #expect(end.refuses(try KOSAddress("https://192.168.1.20:4319")) == "192.168.1.20:4319 takes phones only.")
    line.stop()
  }

  @Test func nothingListeningIsNoAnswer() async throws {
    let there = try Answering(.page(200))
    let address = try await there.start()
    there.stop()
    try await Task.sleep(for: .milliseconds(100))
    let line = Connection(log: Logger(subsystem: "test", category: "line"), app: AppInfo(version: "1", platform: "macos", os: "test"))
    guard case .offline = await line.start(proving: pairing(address)) else { return #expect(Bool(false), "\(line.status)") }
    line.stop()
  }

  @Test func theKOSPairedWithIsTakenAtItsNewAddress() async throws {
    let (end, line) = try await tried(.kos(kos))
    #expect(end == .connected(name: "Studio"))
    #expect(end.refuses(try KOSAddress("https://kos.example.ts.net")) == nil)
    line.stop()
  }

  @Test func anotherKeyIsNotTaken() async throws {
    let (end, line) = try await tried(.kos(DeviceKey()))
    #expect(end == .untrusted)
    #expect(end.refuses(try KOSAddress("https://kos.example.ts.net")) == "kos.example.ts.net is not the KOS you paired with.")
    line.stop()
  }

  /// Dials what answers there as a paired device does, and keeps on until it says the device was removed: whether what
  /// was granted to that KOS went, and how the line stood on the way.
  private func turnedAway(by kind: Answering.Kind) async throws -> (taken: Bool, told: [Connection.Status], line: Connection, there: Answering) {
    let there = try Answering(kind)
    let address = try await there.start()
    let line = Connection(log: Logger(subsystem: "test", category: "line"), app: AppInfo(version: "1", platform: "macos", os: "test"))
    let granted = Granted()
    #expect(granted.kept)
    var told: [Connection.Status] = []
    line.grants = granted
    await withCheckedContinuation { ended in
      line.onStatus = {
        told.append($0)
        if $0 == .removed { ended.resume() }
      }
      line.start(pairing(address))
    }
    line.onStatus = nil
    return (!granted.kept, told, line, there)
  }

  /// Anyone at the address can close the line as KOS does for a device it removed: it is a state, and nothing goes.
  @Test func aHostThatHasNotProvedItselfCannotHaveAnythingForgotten() async throws {
    let (taken, told, line, there) = try await turnedAway(by: .turnsAway())
    defer { there.stop() }
    #expect(!taken)
    #expect(told == [.connecting, .removed])
    // The pairing is still there to dial with.
    line.redialNow()
    #expect(line.status == .connecting)
    line.stop()
  }

  @Test func theKOSPairedWithIsTakenAtItsWordWhenItRemovesTheDevice() async throws {
    let (taken, told, line, there) = try await turnedAway(by: .removes(kos))
    defer { there.stop() }
    #expect(taken)
    #expect(told == [.connecting, .connected(name: "Studio"), .removed])
    line.redialNow()
    #expect(line.status == .connecting)
    line.stop()
  }

  @Test func whatTurnsATrialAwayIsHeardByNobodyElse() async throws {
    let there = try Answering(.turnsAway())
    let address = try await there.start()
    defer { there.stop() }
    let line = Connection(log: Logger(subsystem: "test", category: "line"), app: AppInfo(version: "1", platform: "macos", os: "test"))
    var heard = false
    let granted = Granted()
    line.grants = granted
    line.onStatus = { _ in heard = true }
    let end = await line.start(proving: pairing(address))
    #expect(end == .removed)
    #expect(end.refuses(try KOSAddress("https://kos.example.ts.net")) == "kos.example.ts.net does not know this device.")
    line.stop()
    #expect(!heard && granted.kept)
  }
}
