import Foundation
import OSLog

/// The dashboard's own routes, asked over the line (docs/computer.md, The
/// dashboard's pages): every page KOS for iPhone has reads through here, and
/// KOS for Mac's calendar too; the few things the owner does from one go
/// through here as well. A request goes by
/// a call number of the phone's own and its answer comes back by it; one KOS
/// does not answer in time is given up on, and one asked off the line fails
/// at once. KOS takes a few at a time from a phone, so the rest wait here
/// for a turn rather than being refused there.
@MainActor
public final class Dashboard {
  /// Why a page could not be read or a thing done, in the owner's words.
  public struct Refusal: Error, Equatable, Sendable {
    public let message: String
    /// The route's own status when it answered with an error (409: the calendar is switched off); none otherwise.
    public let status: Int?
    public init(_ message: String, status: Int? = nil) {
      self.message = message
      self.status = status
    }
  }

  /// What the app says to KOS, and whether it could: the app sends it on the line.
  public var tell: (ChatEvent) -> Bool = { _ in false }
  /// The paths this app asks, refused here before anything goes on the line; every path when none is set.
  /// KOS for Mac asks the calendar's alone, as KOS answers it alone from a Mac.
  public var asks: ((String) -> Bool)?
  /// Whether KOS's own refusal of an ask (its relay's words, written for a phone) is said as it is, or in words
  /// that fit any app: KOS for Mac says the latter.
  public var relayWords = true

  private let log: Logger
  private var calls = 0
  private var waiting: [Int: CheckedContinuation<DashboardReply, Never>] = [:]
  /// Requests waiting for one of KOS's few turns, in the order asked.
  private var queued: [CheckedContinuation<Void, Never>] = []
  /// The turns taken: a request holds one from its ask until its answer, and hands it straight to the next waiting,
  /// so none is asked in the gap. KOS gives a turn back after the same wait, so the two keep count together.
  private var taken = 0
  private let within: Duration
  private let sleep: @Sendable (Duration) async -> Void

  /// How many KOS takes from a phone at once (docs/computer.md, The dashboard's pages).
  public static let atOnce = 4

  /// A file of a few megabytes can take a while over the Wi-Fi, so a call waits longer than a read in an artifact.
  /// `subsystem` is the app's own, so what a route refused is in that app's log.
  public init(
    within: Duration = .seconds(25), subsystem: String = "com.itsmarsss.kos-phone",
    sleep: @escaping @Sendable (Duration) async -> Void = { try? await Task.sleep(for: $0) }
  ) {
    log = Logger(subsystem: subsystem, category: "dashboard")
    self.within = within
    self.sleep = sleep
  }

  /// A route's JSON, decoded.
  public func get<Value: Decodable>(_ type: Value.Type, _ path: String, query: [String: String] = [:]) async throws -> Value {
    try decode(type, try await json("GET", path, query: query))
  }

  /// One of the things the owner does on the dashboard; its answer, as JSON.
  @discardableResult
  public func post(_ path: String, body: JSONValue = .object([:])) async throws -> JSONValue {
    try await json("POST", path, body: body)
  }

  /// A route that answers a file: its bytes and their type.
  public func bytes(_ path: String, query: [String: String] = [:]) async throws -> (type: String, data: Data) {
    let reply = try await ask(DashboardRequest(call: next(), method: "GET", path: path, query: query))
    guard let data = reply.data.flatMap({ Data(base64Encoded: $0) }), let type = reply.type else {
      throw Refusal(reply.body.flatMap(Self.words) ?? "KOS sent that file in a shape this app does not read.")
    }
    return (type, data)
  }

  /// KOS's answer, to the request it is for.
  public func received(_ reply: DashboardReply) {
    guard let wait = waiting.removeValue(forKey: reply.call) else { return }
    wait.resume(returning: reply)
    if queued.isEmpty { taken -= 1 } else { queued.removeFirst().resume() }
  }

  /// Off the line, or another KOS: nothing asked of the last one is waited on.
  public func reset() {
    let left = waiting, behind = queued
    waiting = [:]
    queued = []
    taken = behind.count
    for (call, wait) in left { wait.resume(returning: DashboardReply(call: call, error: Self.closed)) }
    // Those waiting a turn go on, and are told the line is down as they are asked.
    for turn in behind { turn.resume() }
  }

  private func json(_ method: String, _ path: String, query: [String: String] = [:], body: JSONValue? = nil) async throws -> JSONValue {
    let reply = try await ask(DashboardRequest(call: next(), method: method, path: path, query: query, body: body))
    return reply.body ?? .null
  }

  private func next() -> Int {
    calls += 1
    return calls
  }

  /// Asked, and waited on until KOS answers, the wait runs out, or the line closes; any answer but a good one throws.
  private func ask(_ request: DashboardRequest) async throws -> DashboardReply {
    if taken < Self.atOnce {
      taken += 1
    } else {
      await withCheckedContinuation { queued.append($0) }
    }
    let reply = await withCheckedContinuation { wait in
      waiting[request.call] = wait
      if let asks, !asks(request.path) { return received(DashboardReply(call: request.call, error: Self.notAsked)) }
      guard tell(.dashboard(request)) else { return received(DashboardReply(call: request.call, error: Self.offLine)) }
      let sleep = sleep, within = within
      Task { [weak self] in
        await sleep(within)
        self?.received(DashboardReply(call: request.call, error: Self.late))
      }
    }
    if let error = reply.error {
      // The app's own words stand; KOS's refusal is said as it is only where its words fit.
      if relayWords || Self.own.contains(error) { throw Refusal(error) }
      log.notice("\(request.path, privacy: .public) refused: \(error, privacy: .public)")
      throw Refusal(Self.refused)
    }
    let status = reply.status ?? 0
    guard (200..<300).contains(status) else {
      // The route's own words are KOS's account, not always the owner's: kept in the log, said plainly.
      let words = reply.body.flatMap(Self.words) ?? "no words"
      log.notice("\(request.path, privacy: .public) answered \(status): \(words, privacy: .public)")
      throw Refusal(status == 404 ? "That isn't there any more." : "KOS couldn't do that: \(words)", status: status)
    }
    return reply
  }

  private func decode<Value: Decodable>(_ type: Value.Type, _ body: JSONValue) throws -> Value {
    do {
      return try JSONDecoder().decode(type, from: body.json)
    } catch {
      log.error("\(String(describing: type), privacy: .public) did not read: \(error.localizedDescription, privacy: .public)")
      throw Refusal("KOS sent this page in a shape this app does not read. Update the app or KOS.")
    }
  }

  static let notAsked = "This app doesn't ask KOS for that."
  static let offLine = "Not connected to KOS."
  static let late = "KOS didn't answer in time. Try again."
  static let closed = "The line to KOS closed."
  /// What KOS for Mac says for a refusal by KOS's relay, whatever its words were.
  public static let refused = "KOS didn't take that request. Try again in a moment."
  private static let own: Set<String> = [notAsked, offLine, late, closed]

  /// A route's error body, `{ "error": "..." }`, as its words.
  private static func words(_ body: JSONValue) -> String? {
    guard case .object(let fields) = body, case .string(let words) = fields["error"] else { return nil }
    return words
  }
}
