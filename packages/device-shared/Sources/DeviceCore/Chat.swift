import Foundation

/// The chat KOS draws in this Mac's window: what it calls with, read off the
/// wire. The same calls a Chrome's side panel takes (docs/browser-extension.md);
/// none needs a session, since they carry the chat and not the computer.
public enum ChatMethod: String, CaseIterable, Sendable {
  case show = "chat.show"
  case status = "chat.status"
  case ask = "chat.ask"
  case settled = "chat.settled"
  case standing = "chat.standing"
  case unqueued = "chat.unqueued"
  case chats = "chat.chats"
  case models = "chat.models"
  case mentions = "chat.mentions"
}

public struct ChatStep: Decodable, Equatable, Sendable {
  public let summary: String
  /// How it ended, when it did not simply run; an older KOS says only that it `failed`.
  public let end: String?
  public let failed: Bool?
  /// The frame id of what the step saw, when it kept a picture.
  public let frame: Int?
  /// How long it ran, ms, when it was timed; none for a step kept before steps were.
  public let ms: Double?

  public init(summary: String, end: String? = nil, failed: Bool? = nil, frame: Int? = nil, ms: Double? = nil) {
    self.summary = summary
    self.end = end
    self.ms = ms
    self.failed = failed
    self.frame = frame
  }
}

/// What a step just saw, sent as the turn runs: its frame id and the picture, base64 JPEG.
public struct ChatFrame: Decodable, Equatable, Sendable {
  public let id: Int
  public let image: String
}

/// One entry in the chat: the owner's words, KOS's, a note, or the steps a turn took.
public struct ChatMessage: Decodable, Equatable, Sendable {
  public let role: String
  public let text: String?
  public let files: [String]?
  public let steps: [ChatStep]?
  /// What the owner quoted with their words, from a page or an app.
  public let quote: Quote?
  /// When a line of words was said, epoch milliseconds; none for one kept before lines kept their time.
  public let at: Double?
  /// The id it was sent with, for one sent from this device.
  public let mid: String?
  /// KOS's own number for one of the owner's messages that may be said again (`ChatRewind`).
  public let line: Int?

  public init(role: String, text: String? = nil, files: [String]? = nil, steps: [ChatStep]? = nil, quote: Quote? = nil, at: Double? = nil, mid: String? = nil, line: Int? = nil) {
    self.role = role
    self.text = text
    self.files = files
    self.steps = steps
    self.quote = quote
    self.at = at
    self.mid = mid
    self.line = line
  }

  /// When it was said, as a date; none for a line kept before lines kept their time.
  public var said: Date? { at.flatMap { $0 > 0 ? Date(timeIntervalSince1970: $0 / 1000) : nil } }
}

/// What was answered and is not in the chat's words: a command's answer, a turn waiting on the owner.
public struct ChatNotice: Decodable, Equatable, Sendable {
  public let text: String
  public let from: String?
  public let waiting: Bool?
  /// Which of the owner's messages it answers, and its id, for one sent from this device.
  public let said: String?
  public let mid: String?
}

/// The chat as it stands.
public struct ChatShow: Decodable, Equatable, Sendable {
  public let conversation: String?
  /// The chat it shows, by id: the same as `conversation`, and named so by every chat call.
  public let chat: String?
  public let title: String
  public let messages: [ChatMessage]
  public let notice: ChatNotice?
  /// The chat's mode, as KOS keeps it.
  public let mode: ChatMode?
  /// Whether this chat is in Auto, from a KOS before modes.
  public let auto: Bool?
  /// Words and a mode may name the chat they are for (`ChatTarget`); nil from a KOS that runs them in the one open then.
  public let takesChat: Bool?
  /// This KOS knows messages by the ids they are sent with, and says how one stands.
  public let ids: Bool?
  /// This KOS says one of the owner's messages again, and gives back one that waits.
  public let rewind: Bool?
  /// The chat read text the owner did not write.
  public let outside: Bool?
  /// A turn runs in it now. Absent where none does, and from a KOS that tells of one only after, by its status.
  public let running: Bool?
  /// The chat this device showed until now, which is not there any more: what waits in its box comes to this one's.
  public let gone: String?
  /// The newest steps' pictures, base64 JPEG by frame id.
  public let pictures: [String: String]?

  /// The mode to draw: KOS's, or what a KOS before modes said of Auto.
  public var chatMode: ChatMode {
    mode ?? (auto == true ? ChatMode(.auto) : .ask)
  }
}

/// What a running turn waits on the owner for: a session asked on this Mac, or an approval.
public enum ChatWaiting: String, Decodable, Equatable, Sendable {
  case consent, approval
}

/// A turn as it goes: taken, its steps so far, done, or failed.
public struct ChatStatus: Decodable, Equatable, Sendable {
  public let conversation: String?
  /// The chat the turn is in, by id.
  public let chat: String?
  /// Which of the owner's messages the turn is for, and its id, for one sent from this device.
  public let said: String?
  public let mid: String?
  public let taken: Bool?
  /// With `taken`: when the turn on the words began, epoch milliseconds; none where KOS only says it has them.
  public let since: Double?
  /// KOS took the words as a command, never in the chat's words.
  public let command: Bool?
  public let error: String?
  /// With `error`: a Stop took the owner's words `said` before KOS read them, and these are the words as they stood
  /// (edited while they waited, or not). One message given back; the turn that was stopped ends by its own status.
  public let unread: String?
  /// With `error`: the chat the words named is not there, so they go back to the box in sight.
  public let gone: Bool?
  /// With `error`: the id of words given back, the same each time they are said, until KOS hears that they are had.
  public let back: String?
  /// The turn's steps so far; `.some(nil)` when KOS said null, the turn done; nil when it said nothing of them.
  public let story: String??
  /// The story in pieces: how many of its characters (Unicode code points) this device keeps, and what follows them.
  public let keep: Int?
  public let more: String?
  /// Whose words the story is, when it is not KOS's own: a blob asked by name.
  public let from: String?
  /// A step's picture, sent on its own as the step lands.
  public let frame: ChatFrame?
  /// The turn is held on the owner's answer.
  public let waiting: ChatWaiting?
  /// The owner took the Mac over, and the turn waits for it back.
  public let held: Bool?
  /// The chat read text the owner did not write.
  public let outside: Bool?

  enum CodingKeys: String, CodingKey { case conversation, chat, said, mid, taken, since, command, error, unread, gone, back, story, keep, more, from, frame, waiting, held, outside }

  public init(from decoder: Decoder) throws {
    let c = try decoder.container(keyedBy: CodingKeys.self)
    conversation = try c.decodeIfPresent(String.self, forKey: .conversation)
    chat = try c.decodeIfPresent(String.self, forKey: .chat)
    said = try c.decodeIfPresent(String.self, forKey: .said)
    mid = try c.decodeIfPresent(String.self, forKey: .mid)
    taken = try c.decodeIfPresent(Bool.self, forKey: .taken)
    since = try c.decodeIfPresent(Double.self, forKey: .since)
    command = try c.decodeIfPresent(Bool.self, forKey: .command)
    error = try c.decodeIfPresent(String.self, forKey: .error)
    unread = try c.decodeIfPresent(String.self, forKey: .unread)
    gone = try c.decodeIfPresent(Bool.self, forKey: .gone)
    back = try c.decodeIfPresent(String.self, forKey: .back)
    story = c.contains(.story) ? .some(try c.decodeIfPresent(String.self, forKey: .story)) : nil
    keep = try c.decodeIfPresent(Int.self, forKey: .keep)
    more = try c.decodeIfPresent(String.self, forKey: .more)
    from = try c.decodeIfPresent(String.self, forKey: .from)
    frame = try c.decodeIfPresent(ChatFrame.self, forKey: .frame)
    // A wait this window does not know of is still a wait.
    waiting = try c.decodeIfPresent(String.self, forKey: .waiting).map { ChatWaiting(rawValue: $0) ?? .approval }
    held = try c.decodeIfPresent(Bool.self, forKey: .held)
    outside = try c.decodeIfPresent(Bool.self, forKey: .outside)
  }

  /// The chat the turn is in, by either name.
  public var turnChat: String? { chat ?? conversation }
}

/// A piece of an ask's step line (`@kos/shared` StepPiece): words, or one key chord as its keycap ("⌘−").
public enum StepPiece: Decodable, Equatable, Sendable {
  case text(String)
  case key(String)

  private enum Keys: String, CodingKey { case text, key }

  public init(from decoder: Decoder) throws {
    let c = try decoder.container(keyedBy: Keys.self)
    if let key = try c.decodeIfPresent(String.self, forKey: .key) {
      self = .key(key)
    } else {
      self = .text(try c.decode(String.self, forKey: .text))
    }
  }

  /// The piece as plain words, a key as its cap.
  public var words: String {
    switch self {
    case .text(let text), .key(let text): return text
    }
  }
}

/// One line of an ask's steps: "Press ", ⌘−, " 4 times, then ", ⌘Home.
public typealias StepLine = [StepPiece]

/// Whether only an ask's button approves it, as KOS judged it: `barred` is null where a key may, else why not. Nothing
/// said, by an older KOS, is a no to the key.
public enum AskBarred: Decodable, Equatable, Sendable {
  case unsaid, no, yes

  public init(from decoder: Decoder) throws {
    self = try decoder.singleValueContainer().decodeNil() ? .no : .yes
  }
}

extension KeyedDecodingContainer {
  /// A key left out and a null are not the same here, as they are for an optional.
  public func decode(_: AskBarred.Type, forKey key: Key) throws -> AskBarred {
    guard contains(key) else { return .unsaid }
    return try decodeNil(forKey: key) ? .no : .yes
  }
}

/// An approval to decide in the window, as every card lays it out (`askView`): what KOS wants to do, where, each
/// action it takes, why it asks and what a remembered yes keeps; then the arguments, cut to fit, for Details.
public struct ChatApproval: Decodable, Equatable, Sendable {
  public let id: String
  public let tool: String
  /// The action in words with its ids named, as the Inbox lists it.
  public let summary: String?
  /// What the card leads with: the step's purpose, or what a run of actions acts on.
  public let title: String?
  public let args: String?
  /// Every action a step said by its purpose takes, which the arguments, cut to fit, may not reach.
  public let mechanics: String?
  /// The same actions as lines, keys as caps, repeats counted.
  public let steps: [StepLine]?
  /// What the model said the step is for, in its words: shown as KOS's, quieter than what the step does.
  public let said: String?
  /// Where it acts: "In your Chrome on docs.google.com".
  public let place: String?
  /// Too big to have been sent whole: no arguments or steps came, so the card offers no Approve.
  public let tooLong: Bool?
  /// Why it asks, as a phrase: "Clicks, types or fills on the page"; an older host's, drawn when no notice came.
  public let risk: String?
  public let why: String?
  public let reason: String?
  /// Why it asks, as one plain sentence: "KOS read this page's text, so it asks before clicking, even in Auto."
  public let notice: String?
  /// The notice warns (the turn read outside text, or a control's name may mislead): drawn on the warn's tint, else quietly.
  public let warns: Bool?
  /// The technical reason behind the notice, shown only under Details.
  public let detail: String?
  /// What a remembered yes covers, as its button says it, when one may be.
  public let always: String?
  /// What that yes keeps, exactly, and where to take it back.
  public let alwaysTip: String?
  /// Why there is no remembered yes, when the ask could otherwise have one: "Secrets always ask".
  public let alwaysNote: String?
  /// Who asks, by the name the owner knows the chat by.
  public let asker: String?
  /// When it is decided for the owner if they do not, epoch milliseconds.
  public let expiresAt: Double?
  /// The secret a secrets tool's ask places, and where; never its value.
  public let secret: ChatSecret?
  /// Why approving runs it for no waiting turn, warned of before any yes; never on a secret's ask.
  public let detached: String?
  /// What the asking turn read that the owner did not write, warned of before any yes: "After reading: an email from x@y".
  public let after: String?
  /// The whole ask in a few short lines: a row or a menu offers Approve only where it draws every one of them uncut.
  /// Absent, from an older KOS or for an ask with more to it, a yes there opens the card.
  public let whole: [String]?
  /// The lines that must be in sight before a yes; none said by an older KOS, whose card is drawn from its fields.
  public let must: [AskLine]?
  /// Whether a key may approve it, or only its button.
  public let barred: AskBarred
  /// What a yes does that the title cannot hold, each whole.
  public let blocks: [AskBlock]?
  /// Why KOS did not take the yes just given off its card, on the ask as it comes back.
  public let refused: String?

  public init(
    id: String, tool: String, summary: String? = nil, title: String? = nil, args: String? = nil, mechanics: String? = nil,
    steps: [StepLine]? = nil, said: String? = nil, place: String? = nil, tooLong: Bool? = nil, risk: String? = nil, why: String? = nil, reason: String? = nil,
    notice: String? = nil, warns: Bool? = nil, detail: String? = nil, always: String? = nil, alwaysTip: String? = nil, alwaysNote: String? = nil, asker: String? = nil, expiresAt: Double? = nil,
    secret: ChatSecret? = nil, detached: String? = nil, after: String? = nil, whole: [String]? = nil, must: [AskLine]? = nil, barred: AskBarred = .unsaid, blocks: [AskBlock]? = nil, refused: String? = nil
  ) {
    self.id = id
    self.tool = tool
    self.summary = summary
    self.title = title
    self.args = args
    self.mechanics = mechanics
    self.steps = steps
    self.place = place
    self.tooLong = tooLong
    self.said = said
    self.risk = risk
    self.why = why
    self.reason = reason
    self.notice = notice
    self.warns = warns
    self.detail = detail
    self.always = always
    self.alwaysTip = alwaysTip
    self.alwaysNote = alwaysNote
    self.asker = asker
    self.expiresAt = expiresAt
    self.secret = secret
    self.detached = detached
    self.after = after
    self.whole = whole
    self.must = must
    self.barred = barred
    self.blocks = blocks
    self.refused = refused
  }
}

/// Where an ask is decided, said with every yes: KOS judges one given off its card again, and may send it to its card.
/// Never said with a no, which no KOS refuses.
public enum DecidedFrom: String, Encodable, Sendable {
  case card, row, menu, push
}

/// A secret's ask as every card shows it (AskSecret, docs/secrets.md): the secret by label and handle, its fields,
/// and where it goes (a page's origin, an app on a device). Never a value.
public struct ChatSecret: Codable, Equatable, Sendable {
  public struct App: Codable, Equatable, Sendable {
    public let name: String
    public let bundle: String

    public init(name: String, bundle: String) {
      self.name = name
      self.bundle = bundle
    }
  }

  public let handle: String
  public let label: String
  public let fields: [String]
  public let origin: String?
  /// The app it is typed into on a Mac.
  public let app: App?
  /// The paired device it goes into, by name.
  public let device: String?
  public let warnings: [String]?
  /// A one-time code: the card has a masked box for it, and a yes sends what the owner typed there (OneTimeCode).
  public let code: Bool?

  public init(
    handle: String, label: String, fields: [String], origin: String? = nil, app: App? = nil, device: String? = nil, warnings: [String]? = nil,
    code: Bool? = nil
  ) {
    self.handle = handle
    self.label = label
    self.fields = fields
    self.origin = origin
    self.app = app
    self.device = device
    self.warnings = warnings
    self.code = code
  }

  /// Whether the card asks for a one-time code.
  public var asksCode: Bool { code == true }
}

/// A one-time code as a card takes it (shared/src/secrets.ts `codeProblem`): 6 to 32 letters, digits or dashes once
/// spaces are taken out. Never saved: it goes with the yes and is gone from the card.
public enum OneTimeCode {
  /// How long KOS may use a code once given, in minutes, as the card says.
  public static let minutes = 5

  /// The code to send for what was typed, spaces taken out; nil when it is not one a card takes.
  public static func typed(_ raw: String) -> String? {
    let code = raw.filter { !$0.isWhitespace }
    guard (6...32).contains(code.count), code.allSatisfy({ $0.isASCII && ($0.isLetter || $0.isNumber || $0 == "-") }) else { return nil }
    return code
  }
}

public struct ChatAsk: Decodable, Equatable, Sendable {
  /// The chat it is asked in.
  public let chat: String?
  public let approval: ChatApproval
}

public struct ChatSettled: Decodable, Equatable, Sendable {
  public let approval: String
  public let outcome: String
}

/// How messages of this device stand with KOS, by their ids: one asked about and not told of never reached it.
public struct ChatStandings: Decodable, Equatable, Sendable {
  public let asked: [String]
  public let standings: [String: ChatStanding]
}

/// Whether a message the owner took back is theirs again (`ChatEvent.unqueue`).
public struct ChatUnqueued: Decodable, Equatable, Sendable {
  public let chat: String
  public let mid: String
  public let taken: Bool
  /// Its words as they stood, when KOS had them.
  public let text: String?
}

public struct ChatStanding: Decodable, Equatable, Sendable {
  /// waiting, running, heard, answered, failed, dropped, or notrun.
  public let standing: String
  public let chat: String?
  /// Why it failed, or did not run.
  public let why: String?

  public init(_ standing: String, chat: String? = nil, why: String? = nil) {
    self.standing = standing
    self.chat = chat
    self.why = why
  }

  /// KOS had it and never ran it: the owner's to send again.
  public var ran: Bool { standing != "notrun" }
  /// It is over, and not in the chat for that.
  public var failed: Bool { standing == "failed" || standing == "dropped" }
}

public struct ChatItem: Decodable, Equatable, Sendable {
  public let id: String
  public let title: String
  /// Epoch milliseconds.
  public let updatedAt: Double
  /// Where the chat lives, when KOS says: at the root with KOS, in a project, or a blob's.
  public let place: ChatPlace?
}

/// Where a chat lives (docs/computer.md): `kos` at the root, `project` or `blob` by its name.
public struct ChatPlace: Decodable, Equatable, Sendable {
  public let kind: String
  public let name: String?

  public init(kind: String, name: String? = nil) {
    self.kind = kind
    self.name = name
  }
}

/// The chats the window may continue, newest first.
public struct ChatChats: Decodable, Equatable, Sendable {
  public let chats: [ChatItem]
  public let current: String?
}

/// Something an @ can name, as KOS's index answers it.
public struct ChatMention: Decodable, Equatable, Sendable {
  public let kind: String
  public let id: String
  public let label: String
  public let hint: String?
}

/// What an @ the owner is typing may name.
public struct ChatMentions: Decodable, Equatable, Sendable {
  public let q: String
  public let mentions: [ChatMention]
}

/// What answers: the model, and the ones it may be changed to; on the chat engine, "" is the default and each has the engine's name.
public struct ChatModels: Decodable, Equatable, Sendable {
  public let current: String
  public let choices: [String]
  public let labels: [String: String]?
  /// Their display names, where one model answers every chat.
  public let names: [String: String]?
  public let error: String?
}

/// Where the owner was when they spoke: the app in front of the window, one they hid, or none.
public enum Beside: Encodable, Equatable, Sendable {
  case app(name: String, bundle: String?, title: String?)
  case hidden
  case none

  public func encode(to encoder: Encoder) throws {
    var c = encoder.container(keyedBy: Keys.self)
    switch self {
    case .app(let name, let bundle, let title):
      try c.encode("app", forKey: .kind)
      try c.encode(name, forKey: .name)
      try c.encodeIfPresent(bundle, forKey: .bundle)
      try c.encodeIfPresent(title, forKey: .title)
    case .hidden:
      try c.encode("hidden", forKey: .kind)
    case .none:
      try c.encode("none", forKey: .kind)
    }
  }

  private enum Keys: String, CodingKey { case kind, name, bundle, title }
}

/// What the owner selected in the app in front, sent once with their words and kept with them: the words, and where
/// they are from.
public struct Quote: Codable, Equatable, Sendable {
  public let text: String
  public let from: String

  public init(text: String, from: String) {
    self.text = text
    self.from = from
  }
}

/// The chat the owner's words or a mode are for, named so that KOS never runs them in one opened since: by its id, or
/// one there is no id of yet, which is what a /new said here makes, or the first.
public enum ChatTarget: Encodable, Equatable, Sendable {
  case chat(String), new

  public func encode(to encoder: Encoder) throws {
    var c = encoder.singleValueContainer()
    switch self {
    case .chat(let id): try c.encode(id)
    case .new: try c.encodeNil()
    }
  }
}

/// One of the owner's messages said again (docs/browser-extension.md, Said again): the chat goes back to it, or with
/// `new` a copy of the chat does.
public struct ChatRewind: Equatable, Sendable {
  /// Which message, as KOS showed it: its number, and what the owner saw there, by when it was said and by its id.
  public struct Line: Equatable, Sendable {
    public let number: Int
    public let at: Double?
    public let seen: String?

    public init(number: Int, at: Double?, seen: String? = nil) {
      self.number = number
      self.at = at
      self.seen = seen
    }
  }

  public let chat: String
  public let line: Line
  /// The owner's words in its place; nil says its own again.
  public let text: String?
  public let new: Bool
  public let said: Said
  /// The id it goes with, a new one.
  public let mid: String

  public init(chat: String, line: Line, text: String?, new: Bool = false, said: Said = .typed, mid: String) {
    self.chat = chat
    self.line = line
    self.text = text
    self.new = new
    self.said = said
    self.mid = mid
  }
}

/// What the window tells KOS: it opened, the owner's words, a decision, and what to show next.
public enum ChatEvent: Sendable {
  case open
  /// The owner's words, with the ids of the files sent ahead of them (`attach`). `said` marks words the microphone
  /// heard (`voice`): KOS reads no command in them, and keeps the mark with the message. Heard while KOS worked the
  /// device (`duringSession`), the turn that takes them is tainted as by text off the screen. Sent later from the
  /// box, they say how long ago they were heard (`heardAgo`), for KOS to look back at its sessions then. `to` nil names
  /// no chat, for a KOS that has said of none that it may be named. `mid` is the message's id: KOS runs it once.
  case send(text: String, to: ChatTarget?, beside: Beside, quote: Quote? = nil, files: [String] = [], said: Said = .typed, mid: String? = nil)
  /// One of the owner's messages again, in other words or its own.
  case rewind(ChatRewind, beside: Beside)
  /// The owner takes back a message of this device's that waits.
  case unqueue(chat: String, mid: String)
  /// How do these messages of this device's stand?
  case standing([String])
  /// One part of a file, ahead of the words it goes with.
  case attach(AttachmentPart)
  /// Stop the chat's turn, its sessions on this Mac and any ask for one; nil, the one KOS has open.
  case stop(chat: String?)
  /// What an @ may name, by the start of it.
  case mentions(String)
  /// `code` is the one-time code typed on the card of an ask for one; it goes only with a yes.
  /// `keyed` (a key gave it) and `from` (where) go only with a yes too; no `from` to a KOS that does not read one.
  case decide(approval: String, approved: Bool, remember: Bool, code: String? = nil, keyed: Bool = false, from: DecidedFrom?)
  case list
  case switchTo(conversation: String)
  case models
  case model(String)
  /// The chat's mode, set by the owner here.
  case mode(ChatMode, for: ChatTarget?)
  /// The chat trusted again, by a press on its mark: no words of the owner's, so it lifts no Stop.
  case trust(ChatTarget?)
  /// What is running, failing and next across KOS, asked by a phone (docs/computer.md, Glance).
  case glance
  /// The owner's artifacts to pick from, and one drawn in this theme, asked by a phone (docs/computer.md, Artifacts).
  case artifacts
  case artifact(id: String, theme: String)
  /// A read the open artifact's window.kos made, by the call the page gave it.
  case read(artifact: String, call: Int, method: String, args: JSONValue)
  /// A request of the dashboard's own routes, asked by a phone (docs/computer.md, The dashboard's pages).
  case dashboard(DashboardRequest)
  /// Where KOS pushes this phone's asks, or that it no longer may (docs/computer.md, Push).
  case push(PushToken)

  /// The event as a frame for the line.
  public func frame(now: Date = Date()) throws -> Data {
    switch self {
    case .open: return try Outbound.chatEvent("chat.open", data: Empty())
    case .send(let text, let chat, let beside, let quote, let files, let said, let mid):
      return try Outbound.chatEvent(
        "chat.send",
        data: Send(text: text, chat: chat, beside: beside, quote: quote, files: files.isEmpty ? nil : files, voice: said.spoken ? true : nil, duringSession: said.duringSession ? true : nil,
          heardAgo: said.heardAgo(now), mid: mid))
    case .rewind(let again, let beside):
      let line = again.line, said = again.said
      return try Outbound.chatEvent(
        "chat.rewind",
        data: Rewind(chat: again.chat, line: line.number, at: line.at, seen: line.seen, text: again.text, new: again.new ? true : nil, beside: beside, voice: said.spoken ? true : nil,
          duringSession: said.duringSession ? true : nil, heardAgo: said.heardAgo(now), mid: again.mid))
    case .unqueue(let chat, let mid): return try Outbound.chatEvent("chat.unqueue", data: Unqueue(chat: chat, mid: mid))
    case .standing(let mids): return try Outbound.chatEvent("chat.standing", data: Standing(mids: mids))
    case .attach(let part): return try Outbound.chatEvent("chat.attach", data: part)
    case .stop(let chat): return try Outbound.chatEvent("chat.stop", data: Stop(chat: chat))
    case .mentions(let q): return try Outbound.chatEvent("chat.mentions", data: Mentions(q: q))
    case .decide(let approval, let approved, let remember, let code, let keyed, let from):
      return try Outbound.chatEvent("chat.decide", data: Decide(approval: approval, approved: approved, remember: remember ? true : nil, code: approved ? code : nil, keyed: approved && keyed ? true : nil, from: approved ? from : nil))
    case .list: return try Outbound.chatEvent("chat.list", data: Empty())
    case .switchTo(let conversation): return try Outbound.chatEvent("chat.switch", data: Switch(conversation: conversation))
    case .models: return try Outbound.chatEvent("chat.models", data: Empty())
    case .model(let model): return try Outbound.chatEvent("chat.model", data: Model(model: model))
    case .mode(let mode, let chat): return try Outbound.chatEvent("chat.mode", data: Mode(mode: mode, chat: chat))
    case .trust(let chat): return try Outbound.chatEvent("chat.trust", data: Trust(chat: chat))
    case .glance: return try Outbound.chatEvent("chat.glance", data: Empty())
    case .artifacts: return try Outbound.chatEvent("chat.artifacts", data: Empty())
    case .artifact(let id, let theme): return try Outbound.chatEvent("chat.artifact", data: Open(id: id, theme: theme))
    case .read(let artifact, let call, let method, let args):
      return try Outbound.chatEvent("chat.read", data: Read(artifact: artifact, call: call, method: method, args: args))
    case .dashboard(let request): return try Outbound.chatEvent(DashboardRequest.event, data: request)
    case .push(let token): return try Outbound.chatEvent(PushToken.event, data: token)
    }
  }

  private struct Empty: Encodable {}
  private struct Stop: Encodable { let chat: String? }
  /// The mode's own fields, and the chat beside them.
  private struct Mode: Encodable {
    let mode: ChatMode
    let chat: ChatTarget?

    enum CodingKeys: CodingKey { case chat }

    func encode(to encoder: Encoder) throws {
      try mode.encode(to: encoder)
      var c = encoder.container(keyedBy: CodingKeys.self)
      try c.encodeIfPresent(chat, forKey: .chat)
    }
  }
  private struct Trust: Encodable { let chat: ChatTarget? }
  private struct Send: Encodable {
    let text: String
    let chat: ChatTarget?
    let beside: Beside
    let quote: Quote?
    let files: [String]?
    let voice: Bool?
    let duringSession: Bool?
    let heardAgo: [Int]?
    let mid: String?
  }
  private struct Rewind: Encodable {
    let chat: String
    let line: Int
    let at: Double?
    let seen: String?
    let text: String?
    let new: Bool?
    let beside: Beside
    let voice: Bool?
    let duringSession: Bool?
    let heardAgo: [Int]?
    let mid: String
  }
  private struct Unqueue: Encodable {
    let chat: String
    let mid: String
  }
  private struct Standing: Encodable { let mids: [String] }
  private struct Open: Encodable {
    let id: String
    let theme: String
  }
  private struct Read: Encodable {
    let artifact: String
    let call: Int
    let method: String
    let args: JSONValue
  }
  private struct Mentions: Encodable { let q: String }
  private struct Decide: Encodable {
    let approval: String
    let approved: Bool
    let remember: Bool?
    let code: String?
    /// A key gave the yes and not its button: KOS judges it again.
    let keyed: Bool?
    let from: DecidedFrom?
  }
  private struct Switch: Encodable { let conversation: String }
  private struct Model: Encodable { let model: String }
}
