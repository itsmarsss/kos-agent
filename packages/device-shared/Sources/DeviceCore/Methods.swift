import CryptoKit
import Foundation

/// The calls KOS may make (docs/computer.md, Calls).
public enum CallMethod: String, CaseIterable, Sendable {
  case sessionBegin = "session.begin"
  case sessionEnd = "session.end"
  case sessionStatus = "session.status"
  case screenCapture = "screen.capture"
  case pointerMove = "pointer.move"
  case pointerClick = "pointer.click"
  case pointerDrag = "pointer.drag"
  case pointerScroll = "pointer.scroll"
  case keysType = "keys.type"
  case keysPress = "keys.press"
  /// What field has focus, never what it holds: the stamp a secret's ask is approved against.
  case keysFocus = "keys.focus"
  /// A saved secret typed into that field, once the owner approved it (docs/secrets.md).
  case keysSecret = "keys.secret"
  /// Something done to the element a ref names, from the last look's index (docs/computer.md, The element index).
  case elementAct = "element.act"
  /// What the index would list at a point: asked before a click there is judged.
  case elementAt = "element.at"
  /// An app brought to the front by its name or bundle id, started if it is not running.
  case appOpen = "app.open"
  /// The clipboard read once, outside any session: a preview for the owner's card, then the text they said yes to.
  case clipboardRead = "clipboard.read"
  /// This Mac's vault key's point, made the first time: only for the KOS on this Mac (docs/secrets.md, Device slots).
  case vaultKey = "vault.key"
  /// A device slot's key, sealed to the host's ephemeral point: only for the KOS on this Mac.
  case vaultUnwrap = "vault.unwrap"
}

public enum EventName: String, Sendable {
  case sessionPaused = "session.paused"
  case sessionResumed = "session.resumed"
  case sessionScrolled = "session.scrolled"
  case sessionExtended = "session.extended"
  case sessionEnded = "session.ended"
  /// Whole screen turned on under a live session. Its end ends the session, which is said as that. Only ever said by this device.
  case sessionWhole = "session.whole"
}

public enum MouseButton: String, Codable, Sendable {
  case left, right, middle
}

// MARK: Params

public struct SessionBeginParams: Decodable, Sendable {
  public let session: String
  public let task: String
  public let requester: String
  /// The chat asking, by id, so the owner can open it on the dashboard.
  public let conversation: String?
  public let target: TargetHint?
  public let minutes: Double
  public let maxEdge: Double?
  /// KOS's own addresses (`host:port`, or a host on any port): its dashboard, which KOS never acts on in the session.
  public let kosHosts: [String]?
  /// Whose turn asks. None from a KOS that knows nothing of Whole screen, which starts as it always did.
  public let turn: TurnKind?
}

public struct SessionRef: Decodable, Sendable {
  public let session: String
  /// With `session.end`: the owner pressed Stop on the session's chat somewhere off this device. Remembered here as
  /// a Stop pressed here is (Stops): this KOS's next start asks, grant or not.
  public let stopped: Bool?
  /// With `session.end`: KOS's kill switch, or computer use going off there. Ends Whole screen, with a session or none.
  public let halted: Bool?
}

/// What KOS says the session is at: the step under way, and whether its chat waits on the owner. Either may be left out.
public struct SessionStatusParams: Decodable, Sendable {
  public let session: String
  public let step: String?
  public let waiting: Bool?
  /// Steps just done in Whole screen that would have asked outside it.
  public let skipped: Int?
}

public struct CaptureParams: Decodable, Sendable {
  public let session: String
  public let region: Rect?
  /// After an action: wait, up to this many milliseconds, for the screen to stop changing before the picture.
  public let settle: Int?
  /// The version of the element index KOS reads: the look answers with one. A KOS that names none gets the picture alone.
  public let index: Int?
  /// With an index: whether the picture comes too. Left out, it does.
  public let picture: PictureWish?
}

/// When a look that asks for the index wants its picture as well.
public enum PictureWish: String, Decodable, Sendable {
  /// Every time.
  case always
  /// Only where the index is thin: the picture then carries what the words cannot.
  case thin
  /// Not at all: the words alone, with no picture taken.
  case never
}

public struct MoveParams: Decodable, Sendable {
  public let session: String
  public let x: Double
  public let y: Double
}

/// A click at a point, or at the element a ref names. `expect` is what KOS judged it to be: for a ref the element,
/// for a point what the index would list there (role `none` for nothing).
public struct ClickParams: Decodable, Sendable {
  public let session: String
  public let x: Double?
  public let y: Double?
  public let ref: String?
  public let expect: ExpectedElement?
  public let button: MouseButton?
  public let count: Int?
  public let modifiers: [String]?
}

public struct AppOpenParams: Decodable, Sendable {
  public let session: String
  /// The app's name as the Mac shows it, or its bundle id.
  public let app: String
  /// KOS says the owner approved starting it: an app that is not running is otherwise started only on its own grant.
  public let start: Bool?
}

/// `app.open`'s answer: the app as the Mac names it, whether it had to be started, and whether it is in front now.
public struct AppOpenResult: Encodable, Sendable {
  public let app: String
  public let launched: Bool
  public let front: Bool
  /// False when it is not running and was not started: starting it is the owner's to approve.
  public let running: Bool

  public init(app: String, launched: Bool, front: Bool, running: Bool = true) {
    self.app = app
    self.launched = launched
    self.front = front
    self.running = running
  }
}

public struct DragParams: Decodable, Sendable {
  public let session: String
  public let from: Point
  public let to: Point
  /// What KOS judged to be at each end, as a click's `expect` says it: the drag is made only while both still are.
  public let expect: Ends?

  public struct Ends: Decodable, Equatable, Sendable {
    public let from: ExpectedElement?
    public let to: ExpectedElement?
  }
}

/// A scroll at a point, or over the element a ref names.
public struct ScrollParams: Decodable, Sendable {
  public let session: String
  public let x: Double?
  public let y: Double?
  public let ref: String?
  public let expect: ExpectedElement?
  public let dx: Double
  public let dy: Double
}

public struct TypeParams: Decodable, Sendable {
  public let session: String
  public let text: String
  /// What KOS judged the keys to act on; typed only while that still holds.
  public let expect: ExpectedKeys?
}

public struct PressParams: Decodable, Sendable {
  public let session: String
  public let keys: String
  public let `repeat`: Int?
  /// What KOS judged the keys to act on; pressed only while that still holds.
  public let expect: ExpectedKeys?
}

// MARK: Results

public struct SessionBeginResult: Encodable, Sendable {
  public let granted = true
  /// When the session ends on its own, epoch milliseconds.
  public let until: Int64
  public let space: Size
  /// What the owner gave KOS: the screen, or one window.
  public let target: TargetInfo
  /// What the owner allowed on this Mac, this time or always: its ordinary steps are not asked one by one. None when
  /// the start was left to KOS's own approvals.
  public let auto: SessionAuto?

  public init(until: Int64, space: Size, target: TargetInfo, auto: SessionAuto? = nil) {
    self.until = until
    self.space = space
    self.target = target
    self.auto = auto
  }
}

/// A session the owner did not grant without saying no: they let the ask lapse, or it was taken down before they answered.
/// An answer, not an error, as KOS for Chrome gives it, so KOS remembers it for what it was.
public struct SessionNotGrantedResult: Encodable, Sendable {
  public enum Reason: String, Encodable, Sendable {
    case unanswered, withdrawn
  }

  public let granted = false
  public let reason: Reason

  public init(reason: Reason) {
    self.reason = reason
  }
}

/// What a session works in, as KOS is told.
public struct TargetInfo: Encodable, Equatable, Sendable {
  public let kind: String
  public let app: String?
  public let title: String?

  public static let screen = TargetInfo(kind: "screen", app: nil, title: nil)

  public static func window(app: String, title: String) -> TargetInfo {
    TargetInfo(kind: "window", app: app, title: title)
  }
}

/// What KOS would like to work in; the owner picks on the Mac.
public struct TargetHint: Decodable, Sendable {
  /// An app's name or bundle id: one of its windows is offered first.
  public let app: String?
}

public struct EmptyResult: Encodable, Sendable {
  public init() {}
}

public struct FrontApp: Codable, Equatable, Sendable {
  public let name: String
  public let bundle: String

  public init(name: String, bundle: String) {
    self.name = name
    self.bundle = bundle
  }
}

public struct CaptureResult: Encodable, Sendable {
  /// The picture; none when the look asked for the index without it.
  public let image: String?
  public let mediaType: String
  public let width: Int
  public let height: Int
  public let cursor: Point
  public let app: FrontApp?
  /// Set when the picture waited for the screen to settle, as asked: KOS then need not wait itself.
  public let settled: Bool?
  /// Set when a whole web page is blacked out: a field KOS typed a secret into was hidden by it.
  public let pageMasked: Bool?
  /// A fingerprint of the picture taken, sent with an index: two looks with one digest show the same screen.
  public let digest: String?
  /// The screen in words, when the look asked for it.
  public let index: ScreenIndex?

  public init(
    image: String?, mediaType: String, width: Int, height: Int, cursor: Point, app: FrontApp?, settled: Bool? = nil, pageMasked: Bool? = nil,
    digest: String? = nil, index: ScreenIndex? = nil
  ) {
    self.image = image
    self.mediaType = mediaType
    self.width = width
    self.height = height
    self.cursor = cursor
    self.app = app
    self.settled = settled
    self.pageMasked = pageMasked
    self.digest = digest
    self.index = index
  }
  /// This look with the screen in words: a fingerprint of the picture and the words together, and the picture itself
  /// only where it was asked for every time, or the index is thin and the picture carries what the words cannot.
  public func indexed(_ index: ScreenIndex, picture: PictureWish) -> CaptureResult {
    let encoder = JSONEncoder()
    encoder.outputFormatting = [.sortedKeys]
    var seen = Data((image ?? "").utf8)
    seen.append((try? encoder.encode(index)) ?? Data())
    let digest = SHA256.hash(data: seen).prefix(16).map { String(format: "%02x", $0) }.joined()
    let kept = picture == .always || (picture == .thin && index.thin == true)
    return CaptureResult(
      image: kept ? image : nil, mediaType: mediaType, width: width, height: height, cursor: cursor, app: app, settled: settled,
      pageMasked: pageMasked, digest: image == nil ? nil : digest, index: index)
  }
}

public struct CursorResult: Encodable, Sendable {
  public let cursor: Point

  public init(cursor: Point) {
    self.cursor = cursor
  }
}

// MARK: Events

public struct SessionPausedEvent: Encodable, Sendable {
  public let session: String
  public let reason = "owner"

  public init(session: String) {
    self.session = session
  }
}

public struct SessionResumedEvent: Encodable, Sendable {
  public let session: String
  /// True when the pause was only the owner on their way to answer an ask, and ended with the answer: nothing was
  /// taken over, so KOS has nothing to look at again.
  public let answered: Bool?

  public init(session: String, answered: Bool = false) {
    self.session = session
    self.answered = answered ? true : nil
  }
}

/// The owner scrolled while KOS works: a coordinate in KOS's last picture may land on something else now.
public struct SessionScrolledEvent: Encodable, Sendable {
  public let session: String

  public init(session: String) {
    self.session = session
  }
}

/// The owner gave the session more time; `until` in epoch milliseconds, as session.begin answers it.
public struct SessionExtendedEvent: Encodable, Sendable {
  public let session: String
  public let until: Int64

  public init(session: String, until: Date) {
    self.session = session
    self.until = Int64(until.timeIntervalSince1970 * 1000)
  }
}

public struct SessionWholeEvent: Encodable, Sendable {
  public let session: String
  public let on: Bool
  /// The session's end now: the mode's own.
  public let until: Int64
  /// A step that pays, by what it acts on, still asks.
  public let paymentsAsk: Bool

  public init(session: String, on: Bool, until: Date, paymentsAsk: Bool) {
    self.session = session
    self.on = on
    self.until = Int64(until.timeIntervalSince1970 * 1000)
    self.paymentsAsk = paymentsAsk
  }
}

public struct SessionEndedEvent: Encodable, Sendable {
  public let session: String
  public let reason: EndReason

  public init(session: String, reason: EndReason) {
    self.session = session
    self.reason = reason
  }
}

// MARK: Limits

public enum Limits {
  /// The longest text one keys.type may carry.
  public static let typedCharacters = 4000
  /// How many lines one scroll may move, either way.
  public static let scrollLines = 100.0
  /// How many times one keys.press may repeat its combination.
  public static let pressRepeats = 50
  /// The longest side of a capture when KOS names none.
  public static let defaultMaxEdge = 1280.0
  /// The bounds KOS may ask for in maxEdge.
  public static let maxEdgeRange = 320.0...2560.0
}
