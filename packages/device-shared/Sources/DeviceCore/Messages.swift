import Foundation

/// The protocol version this device speaks (docs/computer.md).
public let protocolVersion = 1

/// Who allows a session: the owner on this device, or KOS's approval queue.
public enum Consent: String, Codable, Sendable {
  case device
  case kos
}

public struct Permissions: Codable, Equatable, Sendable {
  public var screen: Bool
  public var input: Bool

  public init(screen: Bool, input: Bool) {
    self.screen = screen
    self.input = input
  }
}

/// A display as KOS sees it: its size in points and how many pixels each point is.
public struct DisplayInfo: Codable, Equatable, Sendable {
  public var id: UInt32
  public var width: Double
  public var height: Double
  public var scale: Double
  public var main: Bool

  public init(id: UInt32, width: Double, height: Double, scale: Double, main: Bool) {
    self.id = id
    self.width = width
    self.height = height
    self.scale = scale
    self.main = main
  }
}

public struct AppInfo: Codable, Equatable, Sendable {
  public var version: String
  public var platform: String
  public var os: String

  public init(version: String, platform: String = "macos", os: String) {
    self.version = version
    self.platform = platform
    self.os = os
  }
}

/// What the device tells KOS about itself, in the hello and again whenever it changes.
public struct DeviceState: Equatable, Sendable {
  public var consent: Consent
  public var permissions: Permissions
  public var displays: [DisplayInfo]
  /// The version of the element index this device answers a look with, said in its hello; nil for one that sends
  /// pictures alone (a phone, which shows KOS no screen at all).
  public var index: Int?
  /// The version of standing grants this device keeps (`GrantVersion`), said in its hello: a session it allows says
  /// what it allowed (`auto`). Nil for a device that asks every session and says nothing more.
  public var grants: Int?

  public init(consent: Consent, permissions: Permissions, displays: [DisplayInfo], index: Int? = nil, grants: Int? = nil) {
    self.consent = consent
    self.permissions = permissions
    self.displays = displays
    self.index = index
    self.grants = grants
  }
}

/// A message from KOS.
public enum Inbound: Equatable {
  case challenge(protocol: Int, nonce: String)
  /// `here`: KOS's proof it runs on this computer, sent to a Mac that proved the same (HereProof.verifyHost).
  /// `chat`: KOS shows devices its chats, so one it has not shown yet is only slow to come.
  /// `places`: KOS reads where a yes was given (`DecidedFrom`).
  case welcome(name: String, signature: String, here: String?, chat: Bool = false, places: Bool = false)
  case call(Call)
  case face(FaceDrawing)
  /// The dashboard's theme and the palette it is drawn in, after the welcome and whenever either changes.
  case theme(DashboardTheme)
  /// Where this app's build stands with KOS's, after the welcome and whenever it changes.
  case update(UpdateNotice)

  public static func decode(_ data: Data) throws -> Inbound {
    let decoder = JSONDecoder()
    let kind = try decoder.decode(Kind.self, from: data).t
    switch kind {
    case "challenge":
      let m = try decoder.decode(ChallengeBody.self, from: data)
      return .challenge(protocol: m.protocolVersion, nonce: m.nonce)
    case "welcome":
      let m = try decoder.decode(WelcomeBody.self, from: data)
      return .welcome(name: m.name, signature: m.signature, here: m.here, chat: m.chat ?? false, places: (m.places ?? 0) >= 1)
    case "call":
      let m = try decoder.decode(CallHeader.self, from: data)
      return .call(Call(id: m.id, method: m.method, raw: data))
    case "face":
      let face = try decoder.decode(FaceBody.self, from: data).face
      guard face.isValid else { throw DeviceError.badRequest("A face that does not read.") }
      return .face(face)
    case "theme":
      let body = try decoder.decode(ThemeBody.self, from: data)
      guard let mode = body.mode.flatMap(ThemeMode.init(rawValue:)) else {
        throw DeviceError.badRequest("A theme this app does not know.")
      }
      // A palette this app does not know is no palette: the mode alone still reads.
      return .theme(DashboardTheme(mode: mode, drawn: body.drawn.flatMap(DrawnTheme.init(rawValue:))))
    case "update":
      let body = try decoder.decode(UpdateBody.self, from: data)
      guard let state = UpdateNotice.State(rawValue: body.state) else { throw DeviceError.badRequest("An update state this app does not know.") }
      return .update(UpdateNotice(
        state: state, build: body.build.flatMap { $0.isValid ? $0 : nil }, reason: body.reason.flatMap(UpdateNotice.Reason.init(rawValue:)),
        detail: body.detail, command: body.command))
    default:
      throw DeviceError.badRequest("Unknown message type \(kind).")
    }
  }

  private struct Kind: Decodable { let t: String }

  private struct ChallengeBody: Decodable {
    let protocolVersion: Int
    let nonce: String
    enum CodingKeys: String, CodingKey {
      case protocolVersion = "protocol"
      case nonce
    }
  }

  private struct WelcomeBody: Decodable {
    let name: String
    let signature: String
    let here: String?
    let chat: Bool?
    let places: Int?
  }

  private struct FaceBody: Decodable {
    let face: FaceDrawing
  }

  private struct ThemeBody: Decodable {
    let mode: String?
    let drawn: String?
  }

  private struct UpdateBody: Decodable {
    let state: String
    let build: Build?
    let reason: String?
    let detail: String?
    let command: String?
  }

  private struct CallHeader: Decodable {
    let id: Int
    let method: String
  }
}

/// A call from KOS. Its params are read once the method is known, so a bad
/// param is answered as a bad request on that call rather than dropped.
public struct Call: Equatable {
  public let id: Int
  public let method: String
  let raw: Data

  public func params<P: Decodable>(_ type: P.Type) throws -> P {
    do {
      return try JSONDecoder().decode(Envelope<P>.self, from: raw).params
    } catch let error as DecodingError {
      throw DeviceError.badRequest("Bad params for \(method): \(Self.describe(error))")
    }
  }

  private struct Envelope<P: Decodable>: Decodable { let params: P }

  private static func describe(_ error: DecodingError) -> String {
    switch error {
    case .keyNotFound(let key, _): return "\(key.stringValue) is missing."
    case .typeMismatch(_, let context), .valueNotFound(_, let context), .dataCorrupted(let context):
      let path = context.codingPath.map(\.stringValue).filter { $0 != "params" }.joined(separator: ".")
      return path.isEmpty ? context.debugDescription : "\(path) is not valid."
    @unknown default: return "unreadable."
    }
  }
}

/// A message to KOS.
public enum Outbound {
  public static func hello(device: String, nonce: String, signature: String, app: AppInfo, build: Build? = nil, here: String? = nil, state: DeviceState) throws -> Data {
    try encode(HelloBody(
      protocolVersion: protocolVersion, device: device, nonce: nonce, signature: signature, app: app, build: build, here: here,
      consent: state.consent, permissions: state.permissions, displays: state.displays, index: state.index, grants: state.grants))
  }

  public static func state(_ state: DeviceState) throws -> Data {
    try encode(StateBody(consent: state.consent, permissions: state.permissions, displays: state.displays))
  }

  public static func reply<R: Encodable>(id: Int, result: R) throws -> Data {
    try encode(ReplyOK(id: id, result: result))
  }

  public static func reply(id: Int, error: DeviceError) throws -> Data {
    try encode(ReplyError(id: id, error: .init(code: error.code, message: error.message)))
  }

  public static func event<D: Encodable>(_ name: EventName, data: D) throws -> Data {
    try encode(EventBody(name: name.rawValue, data: data))
  }

  /// An event of the chat window's (ChatEvent says which there are).
  static func chatEvent<D: Encodable>(_ name: String, data: D) throws -> Data {
    try encode(EventBody(name: name, data: data))
  }

  /// The owner unpaired this device here: the KOS on this line forgets it too.
  public static func unpair() throws -> Data {
    try encode(UnpairBody())
  }

  private struct UnpairBody: Encodable {
    let t = "unpair"
  }

  private static func encode<T: Encodable>(_ value: T) throws -> Data {
    let encoder = JSONEncoder()
    encoder.outputFormatting = [.withoutEscapingSlashes]
    return try encoder.encode(value)
  }

  private struct HelloBody: Encodable {
    let t = "hello"
    let protocolVersion: Int
    let device: String
    let nonce: String
    let signature: String
    let app: AppInfo
    /// Left out when there is none: KOS reads no build as a build it does not know.
    let build: Build?
    /// Sent only by an app on the computer KOS runs on (HereProof).
    let here: String?
    let consent: Consent
    let permissions: Permissions
    let displays: [DisplayInfo]
    /// Left out by a device that indexes no screen: KOS then asks it for pictures alone.
    let index: Int?
    /// Left out by a device that keeps no standing grants.
    let grants: Int?
    /// The version of a running turn's story in pieces (`keep` and `more` of `chat.status`) the chat takes.
    let story = 1
    /// A yes a key gave goes as `keyed` on `chat.decide`, and only where KOS says a key may: an app that says nothing
    /// here is refused a yes to any other ask.
    let keyed = 1
    /// Its card draws an ask's blocks: KOS gives any other the old title, which holds more.
    let blocks = 1
    /// Every yes says where it was given (`from`): KOS holds one that does not as a list's row's.
    let places = 1
    enum CodingKeys: String, CodingKey {
      case t, device, nonce, signature, app, build, here, consent, permissions, displays, index, grants, story, keyed, blocks, places
      case protocolVersion = "protocol"
    }
  }

  private struct StateBody: Encodable {
    let t = "state"
    let consent: Consent
    let permissions: Permissions
    let displays: [DisplayInfo]
  }

  private struct ReplyOK<R: Encodable>: Encodable {
    let t = "reply"
    let id: Int
    let ok = true
    let result: R
  }

  private struct ReplyError: Encodable {
    struct Body: Encodable {
      let code: ErrorCode
      let message: String
    }
    let t = "reply"
    let id: Int
    let ok = false
    let error: Body
  }

  private struct EventBody<D: Encodable>: Encodable {
    let t = "event"
    let name: String
    let data: D
  }
}
