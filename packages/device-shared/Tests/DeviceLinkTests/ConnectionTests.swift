import DeviceCore
import Foundation
import Network
import OSLog
import Testing

@testable import DeviceLink

/// What answers at an address, on this computer alone and for a test: a web server with one status, or a KOS with a key.
private final class Answering: @unchecked Sendable {
  enum Kind {
    case page(Int)
    case kos(DeviceKey)
    /// Proves itself, then closes as KOS does when the owner removes the device there.
    case removes(DeviceKey)
    /// Lets the device in or not, never says who it is: closes as KOS does for a device it does not know.
    case turnsAway
  }

  private let listener: NWListener
  private let queue = DispatchQueue(label: "answering")
  private var lines: [NWConnection] = []

  init(_ kind: Kind) throws {
    let parameters = NWParameters.tcp
    parameters.requiredLocalEndpoint = .hostPort(host: "127.0.0.1", port: .any)
    if case .page = kind {} else { parameters.defaultProtocolStack.applicationProtocols.insert(NWProtocolWebSocket.Options(), at: 0) }
    listener = try NWListener(using: parameters)
    listener.newConnectionHandler = { [weak self] line in
      guard let self else { return }
      self.lines.append(line)
      line.start(queue: self.queue)
      switch kind {
      case .page(let status): Self.page(line, status)
      case .kos(let key): Self.kos(line, key)
      case .removes(let key): Self.kos(line, key) { Self.close(line, 4003) }
      case .turnsAway:
        Self.say(line, #"{"t":"challenge","protocol":1,"nonce":"\#(Handshake.makeNonce())"}"#)
        line.receiveMessage { _, _, _, _ in Self.close(line, 4003) }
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

  private static func page(_ line: NWConnection, _ status: Int) {
    line.receive(minimumIncompleteLength: 1, maximumLength: 65536) { _, _, _, _ in
      let answer = "HTTP/1.1 \(status) Status\r\nContent-Type: text/html\r\nContent-Length: 2\r\nConnection: close\r\n\r\nhi"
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

  private static func close(_ line: NWConnection, _ code: UInt16) {
    let metadata = NWProtocolWebSocket.Metadata(opcode: .close)
    metadata.closeCode = .privateCode(code)
    line.send(content: nil, contentContext: .init(identifier: "close", metadata: [metadata]), completion: .contentProcessed { _ in })
  }
}

@MainActor
@Suite("The line to KOS", .timeLimit(.minutes(2)))
struct ConnectionTests {
  private let kos = DeviceKey()

  private func pairing(_ address: String) -> Pairing {
    Pairing(deviceId: "dev_a", address: address, hostKey: kos.publicKeyBase64, deviceKey: DeviceKey().rawRepresentation, name: "Studio")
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
    for status in [502, 503] {
      let (end, line) = try await tried(.page(status))
      #expect(end == .offline("KOS is not answering."), "\(status)")
      line.stop()
    }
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

  /// Dials what answers there as a paired device does, and keeps on until it says the device was removed: whether that
  /// was taken as KOS's word, and how the line stood on the way.
  private func turnedAway(by kind: Answering.Kind) async throws -> (taken: Bool, told: [Connection.Status], line: Connection, there: Answering) {
    let there = try Answering(kind)
    let address = try await there.start()
    let line = Connection(log: Logger(subsystem: "test", category: "line"), app: AppInfo(version: "1", platform: "macos", os: "test"))
    var taken = false
    var told: [Connection.Status] = []
    line.onRemoved = { taken = true }
    await withCheckedContinuation { ended in
      line.onStatus = {
        told.append($0)
        if $0 == .removed { ended.resume() }
      }
      line.start(pairing(address))
    }
    line.onStatus = nil
    return (taken, told, line, there)
  }

  /// Anyone at the address can close the line as KOS does for a device it removed: it is a state, and nothing goes.
  @Test func aHostThatHasNotProvedItselfCannotHaveAnythingForgotten() async throws {
    let (taken, told, line, there) = try await turnedAway(by: .turnsAway)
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
    let there = try Answering(.turnsAway)
    let address = try await there.start()
    defer { there.stop() }
    let line = Connection(log: Logger(subsystem: "test", category: "line"), app: AppInfo(version: "1", platform: "macos", os: "test"))
    var heard = false
    line.onRemoved = { heard = true }
    line.onStatus = { _ in heard = true }
    let end = await line.start(proving: pairing(address))
    #expect(end == .removed)
    #expect(end.refuses(try KOSAddress("https://kos.example.ts.net")) == "kos.example.ts.net does not know this device.")
    line.stop()
    #expect(!heard)
  }
}
