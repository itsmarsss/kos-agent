import DeviceCore
import Foundation
import SwiftUI
import DeviceCore

/// The chat in KOS for Mac's window, as it stands and as it goes: what KOS
/// last showed, the owner's words on their way, the running turn's steps,
/// and what waits on the owner. The side panel's chat, kept the same way
/// (packages/browser-extension panel.tsx): the transcript KOS shows is the
/// truth, and the owner's words leave the waiting ones as they arrive in it.
/// The window draws it; the app fills it from the line and sends on what the
/// owner does.
@MainActor
public final class ChatModel: ObservableObject {
  public enum Line: Equatable {
    case you(String, files: [String], quote: Quote? = nil)
    case kos(String)
    case note(String)
    case steps([TurnStep])

    var isOwner: Bool {
      if case .you = self { return true }
      return false
    }

    /// The same line told again: a turn's steps may have grown, or their ends come to be known.
    func begins(as other: Line) -> Bool {
      if case .steps(let mine) = self, case .steps(let theirs) = other { return mine.first?.summary == theirs.first?.summary }
      return self == other
    }
  }

  /// A step's picture as the thread draws it: one frame id is one picture for good on its KOS, so it is the same by
  /// the KOS and the id.
  public struct Picture: Equatable, Sendable {
    public let id: Int
    public let data: Data
    /// The KOS it came from, by its pairing's device id; empty where there is one.
    public let source: String

    public init(id: Int, data: Data, source: String = "") {
      self.id = id
      self.data = data
      self.source = source
    }

    public var key: Thumbnails.Key { Thumbnails.Key(source: source, id: id) }

    public static func == (a: Picture, b: Picture) -> Bool { a.key == b.key }
  }

  /// The KOS this chat's pictures come from, by its pairing's device id: their frame ids are that KOS's.
  public var source = "" {
    // What was typed to this KOS with no chat shown is in sight again with it.
    didSet {
      guard source != oldValue else { return }
      lineUp = Date()
      if conversation == nil { takeOut() }
    }
  }

  /// How many step pictures the window keeps; the oldest go first.
  public static let picturesKept = 40

  /// An approval to decide here.
  public struct Ask: Equatable, Identifiable, Sendable {
    public let id: String
    public let tool: String
    /// The action in words with its ids named, as the Inbox lists it.
    public let summary: String?
    /// What the card leads with, from the host; the summary, or the tool, from an older one.
    public let title: String?
    public let args: String?
    /// What the step does, action by action, when its words are the model's account of it.
    public let mechanics: String?
    /// The same actions as lines, keys as caps, repeats counted.
    public let steps: [StepLine]?
    /// What the model said the step is for, as KOS's words.
    public let said: String?
    /// Where it acts.
    public let place: String?
    /// Too big to have been sent whole: the card offers no Approve and sends the owner to the dashboard.
    public let tooLong: Bool
    /// Why it asks, as a phrase; an older host's, drawn when no notice came.
    public let risk: String?
    public let why: String?
    public let reason: String?
    /// Why it asks, as one plain sentence, and the technical reason behind it, shown only under Details.
    public let notice: String?
    public let detail: String?
    /// The notice warns, on the warn's tint; else it is drawn quietly.
    public let warns: Bool
    /// The words of a yes that is remembered, when one may be, and exactly what it keeps.
    public let always: String?
    public let alwaysTip: String?
    /// Why there is no remembered yes, when there could have been one.
    public let alwaysNote: String?
    /// Who asks, by the chat's name.
    public let asker: String?
    /// When it times out if the owner does not answer, when it does.
    public let expires: Date?
    /// The chat it is asked in, as KOS says: what keeps it up once that chat is shown.
    public let chat: String?
    /// The secret a secrets tool's ask places, and where.
    public let secret: ChatSecret?
    /// Why approving runs it for no waiting turn, as the host words it: the card warns of it before any yes.
    public let detached: String?
    /// What the asking turn read that the owner did not write, as the host words it: warned of before any yes.
    public let after: String?
    /// The whole of it in a few short lines, as KOS says; nil where there is more to it, or an older KOS did not say.
    public let whole: [String]?
    /// The lines that must be in sight before a yes, as KOS sends them; nil from an older one.
    public let must: [AskLine]?
    /// What a yes does that the title cannot hold, each whole; none from an older KOS, whose arguments are under Details.
    public let blocks: [AskBlock]
    /// KOS says a key may approve it; else only its button does.
    public let keyApproves: Bool
    /// Why KOS did not take a yes given off the card: said there, and no other is offered but there.
    public let refused: String?

    /// Its card is opened before a yes: not all of it is in sight before, or there is a code to type.
    public var opensToApprove: Bool { whole == nil || refused != nil || secret?.asksCode == true }
    /// The same of a press by a key, which approves no ask that is its button's.
    public func opensToApprove(keyed: Bool) -> Bool { opensToApprove || (keyed && !keyApproves) }

    public init(
      id: String, tool: String, summary: String? = nil, title: String? = nil, args: String? = nil, mechanics: String? = nil,
      steps: [StepLine]? = nil, said: String? = nil, place: String? = nil, tooLong: Bool = false, risk: String? = nil, why: String? = nil, reason: String? = nil,
      notice: String? = nil, warns: Bool = false, detail: String? = nil, always: String? = nil, alwaysTip: String? = nil, alwaysNote: String? = nil, asker: String? = nil, expires: Date? = nil,
      chat: String? = nil, secret: ChatSecret? = nil, detached: String? = nil, after: String? = nil, whole: [String]? = nil, must: [AskLine]? = nil, keyApproves: Bool = false, blocks: [AskBlock] = [], refused: String? = nil
    ) {
      self.id = id
      self.secret = secret
      self.detached = detached
      self.after = after
      // A block beside the title is not in a few lines, whatever was said of them.
      self.whole = whole?.isEmpty == false && blocks.isEmpty ? whole : nil
      self.must = must
      self.blocks = blocks
      self.keyApproves = keyApproves
      self.refused = refused
      self.summary = summary
      self.title = title
      self.chat = chat
      self.tool = tool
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
      self.expires = expires
    }

    /// Whether a yes still waits on a part of it being opened; `read` is the ask whose part has been.
    public func waits(read: String?) -> Bool { read != id && blocks.contains(where: \.waits) }

    /// The card's title: the host's, or the summary or tool an older host sent alone.
    public var heading: String { title ?? summary ?? tool }
    /// The words its step has in the running turn.
    var asked: String { summary ?? title ?? "" }

    /// Why it asks, as the card says it: the host's sentence, or an older host's risk or reason.
    public var warning: String? { notice ?? risk ?? reason.flatMap(AskWords.risk) }

    /// The lines the card draws before a yes: the host's, or an older host's as its own fields say them. Not what an
    /// Always keeps, which goes with its button.
    public var lines: [AskLine] {
      if let must { return must.filter { $0.role != "scope" } }
      return [
        warning.map { AskLine(id: "notice", role: "why", tone: warns ? "warn" : "quiet", text: $0) },
        after.map { AskLine(id: "after", role: "after", tone: "warn", text: $0) },
        detached.map { AskLine(id: "detached", role: "detached", tone: "warn", text: $0) },
      ].compactMap { $0 }
    }

    /// Why KOS did not take the last yes, as the card says it: the line that leads has the reason already.
    public var refusal: String? { refused.map { must?.contains(where: \.leads) == true ? "Not approved yet." : $0 } }

    /// The steps the card lists: the host's lines, or an older host's mechanics as one line.
    public var stepLines: [StepLine] {
      if let steps { return steps }
      return mechanics.map { [[.text($0)]] } ?? []
    }
  }

  /// A chat the window may continue.
  public struct Pick: Equatable, Identifiable, Sendable {
    public let id: String
    public let title: String
    public let updated: Date
    /// Where it lives, when KOS said.
    public let place: Place?

    public init(id: String, title: String, updated: Date, place: Place? = nil) {
      self.id = id
      self.title = title
      self.updated = updated
      self.place = place
    }
  }

  /// Where a chat lives: at the root with KOS, in a project, or a blob's own.
  public enum Place: Equatable, Hashable, Sendable {
    case kos
    case project(String)
    case blob(String)
  }

  public struct Models: Equatable, Sendable {
    public let current: String
    public let choices: [String]
    /// What to call each choice, where the engine names its models apart from their ids ("" is its default).
    public let labels: [String: String]?
    /// The names of models known by their ids, where one answers every chat.
    public let names: [String: String]?

    public init(current: String, choices: [String], labels: [String: String]? = nil, names: [String: String]? = nil) {
      self.current = current
      self.choices = choices
      self.labels = labels
      self.names = names
    }

    /// A choice as the owner reads it.
    public func label(_ choice: String) -> String { labels?[choice] ?? names?[choice] ?? choice }

    /// What answers, by its name alone: the list says which is the default.
    public var name: String { ModelName.plain(label(current)) }

    /// One model answers every chat, and a pick is for them all.
    public var everyChat: Bool { labels == nil }

    /// Something to pick from, and something chosen to show.
    public var offered: Bool { !choices.isEmpty && (labels != nil || !current.isEmpty) }
  }

  /// A KOS the window may talk to.
  public struct KOSChoice: Equatable, Identifiable, Sendable {
    public let id: String
    public let name: String

    public init(id: String, name: String) {
      self.id = id
      self.name = name
    }
  }

  public enum Session: Equatable, Sendable { case working, paused }

  /// What a turn waits on the owner for, as KOS says it.
  public enum Wait: String, Equatable, Sendable { case consent, approval }

  /// What the owner selected in the app in front: its words, and the app and window they are from.
  public struct Quote: Equatable, Sendable {
    public let text: String
    public let from: String

    public init(text: String, from: String) {
      self.text = text
      self.from = from
    }
  }

  /// A session asked for on this Mac's screen by this chat: what for, and when it says no by itself.
  public struct Consent: Equatable, Sendable {
    public let task: String
    public let until: Date

    public init(task: String, until: Date) {
      self.task = task
      self.until = until
    }
  }

  /// A turn's steps so far, "› " before each, and the owner's words it is about, when KOS said.
  public struct Story: Equatable, Sendable {
    /// Its own among the chat's stories and lines, the later the larger.
    let id: Int
    public let said: String?
    /// The id of the message it is about, for one sent from here.
    var mid: String?
    public let text: String
    /// Whose words it is, when not KOS's own: a blob asked by name.
    public let from: String?
    /// Its steps, each at work with when it began, and what KOS is saying.
    public private(set) var steps: [TurnStep]
    public let words: String
    /// Its first steps are gone, and with them the count of those left: no ask is tied to one.
    private let cut: Bool
    /// What tells its message from the others: its id, or its words where it has none.
    public var key: String? { mid ?? said }

    /// `last` is the same turn's story before this one. A step at work began when it was first seen so, less what its
    /// line had already counted.
    init(id: Int, said: String?, mid: String?, text: String, from: String?, last: Story?, now: Date = Date()) {
      self.id = id
      self.said = said
      self.mid = mid
      self.text = text
      self.from = from
      cut = text.hasPrefix("…")
      var (steps, words) = ChatModel.read(text)
      // A long story loses its first steps: what is left goes on from the ones it was.
      let was = last?.steps ?? []
      let gone = was.indices.first { from in zip(was[from...], steps).allSatisfy { $0.summary == $1.summary } } ?? was.count
      for at in steps.indices {
        if steps[at].state == .running { steps[at].since = now.addingTimeInterval(-steps[at].soFar) }
        if was.indices.contains(gone + at) { steps[at].goOn(from: was[gone + at], sure: !cut) }
      }
      self.steps = steps
      self.words = words
    }

    /// Ties each ask to the step that waits on it, for as long as the turn is told.
    mutating func tie(_ asks: [Ask]) {
      if !cut { TurnSteps.tie(&steps, to: asks.map { ($0.id, $0.asked) }) }
    }

    /// An ask left with no yes: the step tied to it is over, however long an older KOS tells it as at work. Nil takes
    /// that back.
    mutating func end(_ ask: String, _ how: TurnStep.End?) {
      for at in steps.indices where steps[at].ask == ask && steps[at].undone != how { steps[at].undone = how }
    }
  }

  /// The frame ids a turn on the go saw, oldest first, by the message it is about (Story.key).
  public struct Live: Equatable, Sendable {
    let key: String?
    public var frames: [Int]
  }

  /// What was answered outside the chat's words, placed after the owner's `after`th message.
  public struct Notice: Equatable, Sendable {
    public let after: Int
    public let text: String
    public let from: String?
    /// A turn waiting on the owner: gone once the chat is shown again.
    public let waiting: Bool
    /// Which of the owner's words it answers, when KOS says, and the id of that message, for one sent from here.
    public let said: String?
    var mid: String?
    var key: String? { mid ?? said }
  }

  @Published public private(set) var conversation: String?
  @Published public private(set) var title = "KOS"
  @Published public private(set) var lines: [Line] = []
  /// When each line was said, by its place in `lines`; nil for steps and for a line kept before lines kept their time.
  @Published public private(set) var times: [Date?] = []
  /// The id each of the owner's lines was sent with, by its place in `lines`; nil for one not sent from here.
  private var mids: [String?] = []
  /// What KOS names each of the owner's lines by, to say it again, by its place in `lines`; nil for one that may not be.
  private var named: [ChatRewind.Line?] = []
  /// This KOS says a message again and gives back one that waits (`ChatShow.rewind`).
  private var rewinds = false
  /// The owner's words sent, and not yet in the chat.
  public var sending: [String] { onWay.map(\.words) }
  /// Words on their way, from any of the owner's devices.
  private struct OnWay {
    var words: String
    /// The id it went with, to a KOS that knows messages by them: asked what became of it, nothing is said of it till then.
    var id: String?
    /// The names of the files with it.
    var files: [String] = []
    /// Sent from here: only these are given back here.
    var mine = false
    /// Heard: given back, they are heard words still.
    var mark: HeardMark?
    /// The owner had typed on what was heard.
    var edited = false
    /// How many a /new was still to make as they were said: they are for the last of those chats.
    var ahead = 0
    /// KOS said it has them.
    var taken = false
    /// They wait behind the turn that runs, as KOS says.
    var queued = false
    /// When it was sent, and when KOS last said how it stands: what happened to it over a line since cut is asked.
    var at = Date()
    var known = Date()
    /// Files went with it and were not kept as the app closed.
    var filesLost = false
    /// The line it is said again in place of: from there the thread stands no more.
    var over: ChatRewind.Line?
    /// Said again as it was: its words never left the thread, so they never come back to the box.
    var inThread = false
    /// The edit it was, and what the box held once that had left it: refused, it is one again.
    var edit: (Editing, left: String)?
    /// The selection that went with it.
    var quote: Quote?
    /// The owner took it back as it waited, to edit it or be rid of it, and KOS has not answered.
    var takenBack: MessageMenu.Entry?
    /// Its place among the messages that went, for those given back to stand in the order they were sent.
    var n = 0
    /// What tells it from the others: its id, or its words where it has none.
    var key: String { id ?? words }
    /// The same message in the words KOS had it in, where it said.
    func reading(_ now: String?) -> OnWay {
      var sent = self
      sent.words = now ?? words
      return sent
    }
    /// Not run, its words come back to the box.
    var boxed: Bool { !words.isEmpty && !inThread }
  }
  /// One of the owner's messages as a chat shows it, and when it was said; nil for a line kept before lines kept that.
  private struct HadLine {
    let words: String
    let id: String?
    let at: Date?
    var key: String { id ?? words }
  }
  /// The owner's messages in each chat shown, as it was last, by place, and the latest any was said, whether it still
  /// stands there or not: what a chat had before a message went is not that message, though the words are the same.
  private var had: [String: (said: [HadLine], newest: Date)] = [:]
  private var went = 0
  /// The place of the next message that goes, or of one given back that is not known here.
  private func nextPlace() -> Int {
    went += 1
    return went
  }
  /// Given back as KOS never said it took them, which it may say yet, by the place of the chat they were for.
  private var lapsed: [(place: String, sent: OnWay)] = []
  /// Why they were given back, while it is said.
  private var lapsedWhy: String?
  /// Words sent from here to a chat since left, by its place, the newest few: KOS may still give them back.
  private var left: [(place: String, sent: OnWay)] = [] { didSet { save() } }
  private static let leftKept = 20
  /// Words KOS may still refuse: on their way here, or to a chat since left.
  public var unsettled: [String] { sending + left.filter { !$0.sent.taken && isHere($0.place) }.map(\.sent.words) }
  /// Words sent to chats since left, taken or not.
  public var sentElsewhere: [String] { left.map(\.sent.words) }
  /// All sent from here that may yet come back, by what tells each from the others: its id, or its words where it has none.
  public var sentKeys: [String] { (onWay + left.map(\.sent)).map(\.key) }
  func knows(_ key: String?) -> Bool { sentKeys.contains { $0 == key } }
  @Published private var onWay: [OnWay] = [] { didSet { save() } }
  /// The names of the files with a message on its way, by its key.
  public func files(of key: String) -> [String] { onWay.last { $0.key == key }?.files ?? [] }
  /// The names of the files with a message on its way, as `items` has it.
  func files(of item: Item) -> [String] { waiting(item).map { onWay[$0].files } ?? [] }
  /// Whether this KOS knows messages by the ids they are sent with; nil until it has shown a chat.
  private var knowsIds: Bool?
  /// When the line to this KOS last came up.
  private var lineUp = Date.distantPast
  /// Messages their chat has that went before the line last came up, until KOS says what became of their turns.
  private var landed: [(place: String, id: String)] = []
  /// The words on their way that nothing has answered: a blob's answer is a notice, and the words it answers never come
  /// to the chat.
  private var owed: [String] {
    var owed = onWay.map(\.key)
    for notice in notices where !notice.waiting {
      if let key = notice.key, let at = owed.firstIndex(of: key) { owed.remove(at: at) }
    }
    return owed
  }
  /// Any of the words on their way were sent from here, and KOS has not said it has them.
  public var sentFromHere: Bool { onWay.contains { $0.mine && !$0.taken } }
  /// What becomes of the boxes, by the place each belongs to: what lies beside the words, a phone's files, does the same.
  public enum BoxMove: Equatable, Sendable {
    /// The box in sight waits at this place.
    case putAway(String)
    /// What waited at this place is in sight, before what is there.
    case takenOut(String)
    /// What waited at the first place waits at the second.
    case moved(String, String)
    /// A message sent from here, by its key (`sentKeys`), is back: in the box in sight, or, given one, at a place.
    case wentBack(String, String?)
    /// The message of this id goes by its words from here on: its KOS knows no ids.
    case unnamed(String, String)
    /// KOS had this one after all: what came back with them is out of the box they came back to.
    case tookAfterAll(String)
  }
  public var boxMoved: (BoxMove) -> Void = { _ in }
  /// This KOS runs words in the chat they name (`ChatShow.takesChat`), so the last of them may go as that one is left.
  private var takesChat = false
  /// Each /new said here, until the chat it makes is shown or KOS says it made none. Each has a box of its own from
  /// the press, which is that chat's once it is shown.
  private var begun: [(words: String, id: String?, box: Int)] = []
  private var newBoxes = 0
  /// The chat what the owner says or sets now is for, as KOS is told it: nil names none, before a KOS that takes names
  /// has shown a chat.
  public var target: ChatTarget? {
    guard takesChat else { return nil }
    return begun.isEmpty ? conversation.map(ChatTarget.chat) ?? .new : .new
  }
  /// Told as this chat is about to be left for another, by the owner here or by KOS: what is being heard is its own.
  public var leaving: () -> Void = {}
  private var settle: () -> Void = {}
  /// What is being heard, into the box now.
  private var heardNow: () -> Void = {}
  /// Whether files wait beside the box's words, which are the owner's own hand in it.
  public var withFiles: () -> Bool = { false }
  /// What was given back into the box in sight.
  private var givenBack = GivenBack() { didSet { save() } }
  /// The boxes of the chats not shown, by chat.
  private var boxes: [String: Box] = [:] { didSet { save() } }
  /// The titles of the chats shown so far, by place.
  private var titles: [String: String] = [:]
  /// Why the words heard and kept in the box were not sent, while it is said.
  private var kept: String?
  /// The owner's own hand has been in the box since it was empty.
  public private(set) var draftTyped = false
  /// All that is in the box is what a mute cut off, hands-free on since.
  private var heldByMute = false
  /// Heard words are being put in the box: no hand of the owner's.
  private var putting = false
  /// Whether heard words are in the box, for how what is sent from it is marked.
  @Published private var heardInBox = HeardInBox()
  /// The box holds heard words: sent, they go as heard, and are no command.
  public var draftHeard: Bool { heardInBox.mark != nil }
  @Published public private(set) var notices: [Notice] = []
  @Published public private(set) var working = false {
    didSet {
      guard working != oldValue else { return }
      workingSince = working ? Date() : nil
      // A turn over, or a new one begun: the last press of Stop is answered, or was for another turn.
      stopOver()
    }
  }
  /// When Stop was pressed on what is going here, until its turn ends: the foot says so at once, before KOS answers.
  @Published public private(set) var stopPressed: Date?
  /// The press has waited `stopLateAfter` and nothing has ended: the foot says KOS has not answered, and Stop can be pressed again.
  @Published public private(set) var stopLate = false
  /// How long a pressed Stop waits for the turn's end before the window says so (the dashboard's STOP_LATE_MS).
  var stopLateAfter: TimeInterval = 2
  private var stopWait: Task<Void, Never>?
  /// When the running turn began, as this window saw it: what the foot counts from.
  @Published public private(set) var workingSince: Date?
  /// The message of the turn on the go: one queued behind it starts its own clock once that is over.
  private var takenKey: String?
  /// The chat a turn is in while the window shows none: the one KOS is about to show, its first turn told as it goes.
  private var upcoming: String?
  /// Words went since a chat was last shown: the next one shown from none is theirs, unless a status named another.
  private var unshown = false
  /// The story of each turn on the go, under the words it is about: one running, and one said meanwhile.
  @Published public private(set) var stories: [Story] = [] {
    // The steps of one that was open are carried to the chat's own once those come (`carry`).
    didSet { parted += oldValue.filter { was in opened.isOpen(was.id) && !stories.contains { $0.id == was.id } } }
  }
  /// What each turn on the go saw, by the words it is about.
  @Published public private(set) var live: [Live] = []
  /// The steps' pictures, JPEG by frame id: sent as each step ran, and with the chat as it stands.
  @Published public private(set) var pictures: [Int: Data] = [:]
  /// The order pictures came in, so the oldest go first past the cap.
  private var pictureOrder: [Int] = []
  @Published public private(set) var asks: [Ask] = []
  /// An ask this model was showing was answered: by the owner here, or, as KOS says, somewhere else.
  public var onAnswered: ((String) -> Void)?
  /// KOS did not take a yes given off the card: the ask is back, to be opened.
  public var onRefused: ((String) -> Void)?
  @Published public private(set) var chats: [Pick] = []
  /// KOS has said which chats there are: with none, there are none.
  @Published public private(set) var listed = false
  /// The last chat shown was shown with a turn running in it.
  private var toldRunning = false
  /// The chat the last New chat said here made: with KOS, before the list says so.
  private var madeHere: String?
  /// KOS has shown the chat: before that it is not known to be empty.
  @Published public private(set) var read = false
  /// The chat shown read text the owner did not write.
  @Published public private(set) var outside = false
  @Published public private(set) var models: Models?
  /// The chat's mode as KOS last showed it; `live(now:)` reads an Auto whose time ran out as Ask.
  @Published public private(set) var mode = ChatMode.ask {
    didSet { if mode != oldValue { watchMode() } }
  }
  private var modeEnd: Task<Void, Never>?
  @Published public var error: String?
  /// What the box holds: typed, or words KOS never took, given back.
  @Published public var draft = "" {
    didSet {
      guard draft != oldValue else { return }
      heardInBox.changed(from: oldValue, to: draft)
      draftTyped = !draft.allSatisfy(\.isWhitespace) && (draftTyped || !putting)
      heldByMute = heldByMute && putting && !draft.isEmpty
      if draft.isEmpty { (givenBack, about) = (GivenBack(), nil) } else if !givenBack.isEmpty { save(typing: !putting) }
      // Why words wait in the box goes when they do.
      if draft.isEmpty, let why = kept {
        kept = nil
        if error == why { error = nil }
      }
      typed()
    }
  }
  /// What an @ may name, as KOS last answered it, for the start of it asked.
  @Published public private(set) var mentionsFor = ""
  @Published public private(set) var mentions: [ChatMenus.Mention] = []
  /// The token the owner closed the menu on, so it stays closed until they type on.
  @Published public private(set) var menuClosedAt: String?
  private var mentionAsk: Task<Void, Never>?
  /// What the owner has selected in the app in front, to go once with their next words unless they put it aside.
  /// Words given back with what they were said about have that, whatever is selected since.
  @Published public private(set) var quote: Quote? {
    didSet { if quote != nil, quote != oldValue { letGo() } }
  }
  /// What the box's words, given back, were said about: it goes when they do.
  private var about: Quote? {
    didSet {
      offerQuote()
      if about != oldValue { save() }
    }
  }
  private var selection: Quote? { didSet { offerQuote() } }
  /// What is selected now, unless it was put aside or sent.
  private var offered: Quote? { selection.flatMap { $0.text == quoteSetAside ? nil : $0 } }
  /// The selection put aside or sent: not offered again until the owner selects something else.
  private var quoteSetAside: String?
  /// Said once over the box when a selection cannot be read, as when Accessibility is not allowed.
  @Published public var hint: String?
  /// The app in front of the window, which "this" means: its name, or nil for none.
  @Published public var beside: String?
  /// That app's front window, by its title, when macOS says it.
  @Published public var besideTitle: String?
  /// The app in front is one the owner hid from KOS.
  @Published public var besideHidden = false
  /// This chat's session on this Mac, working or paused for the owner: what the app card says of the app in front.
  @Published public var session: Session? {
    didSet { if !stoppable { stopOver() } }
  }
  /// This chat's ask for a session, up on the owner's screen.
  @Published public var consent: Consent? {
    didSet { if !stoppable { stopOver() } }
  }
  /// What KOS says the running turn waits on the owner for.
  @Published public private(set) var waiting: Wait?
  /// KOS says the owner has the Mac, and the turn waits for it back.
  @Published public private(set) var held = false {
    didSet { if !stoppable { stopOver() } }
  }
  /// Whether this Mac is paired with any KOS at all.
  @Published public var paired = false
  /// The line to the KOS this window talks to; none while nothing is paired.
  @Published public var link: LinkState? {
    didSet {
      lineOut = online ? nil : lineOut ?? Date()
      if online, oldValue != .connected { lineUp = Date() }
    }
  }
  /// When KOS went out of reach, for as long as it is: where the foot's clock stands.
  public private(set) var lineOut: Date?
  /// "Pause KOS on this Mac" is on: nothing heard goes and no session starts until the owner ends it, here or in the menu bar.
  @Published public var pausedHere = false {
    didSet { if !pausedHere, error?.hasPrefix(VoiceCommand.pausedWords) == true { error = nil } }
  }
  /// The owner's press on this Mac that ends the pause.
  public var endPause: () -> Void = {}
  /// The KOS is on and never showed the chat: one from before this window, that cannot talk here.
  @Published public var silent = false {
    didSet { if silent, knowsIds == nil { noIds() } }
  }
  /// The KOS is on, says it shows its chats here, and has not shown this one yet: it is still starting.
  @Published public var starting = false
  /// The chat did not come in its time, from a KOS that says it shows its `chats` here or does not.
  public func notShown(chats: Bool) {
    if chats { starting = true } else { silent = true }
  }
  /// Which KOS this is, when the Mac is paired with more than one.
  @Published public var kosName: String?
  /// Every KOS this Mac is paired with, to choose which one the window talks to; one is no choice.
  @Published public var kosChoices: [KOSChoice] = []
  /// The face of the KOS this window talks to.
  @Published public var face: FaceLook = .kos

  /// What the owner does, for the app to send on. `id`: the message's, to a KOS that knows them by it.
  public var send: (_ text: String, _ quote: Quote?, _ said: Said, _ id: String?) -> Void = { _, _, _, _ in }
  /// Says one of the owner's messages again.
  public var rewind: (ChatRewind) -> Void = { _ in }
  /// Takes back a message that waits, by its chat and its id.
  public var unqueue: (_ chat: String, _ id: String) -> Void = { _, _ in }
  /// Asks KOS how these messages stand, by their ids.
  public var askStanding: ([String]) -> Void = { _ in }
  /// The box has the owner's attention: what they selected in the app in front is read afresh.
  public var readSelection: () -> Void = {}
  /// What the owner copied, read once as they asked and sent as their message.
  public var sendClipboard: () -> Void = {}
  /// `code` is the one-time code typed on the card of an ask for one.
  /// `keyed` for a yes a key gave, `from` where it was given.
  public var decide: (_ approval: String, _ approved: Bool, _ remember: Bool, _ code: String?, _ keyed: Bool, _ from: DecidedFrom) -> Void = { _, _, _, _, _, _ in }
  /// Whether KOS reads where a yes was given: one that does not is given it on the card alone.
  public var places: () -> Bool = { true }
  public var list: () -> Void = {}
  public var switchTo: (String) -> Void = { _ in }
  public var chooseModel: (String) -> Void = { _ in }
  /// Sets the chat's mode on KOS, which shows it back.
  public var setMode: (ChatMode) -> Void = { _ in }
  /// The owner trusts the chat again: what it read holds nothing back from here on.
  public var trust: () -> Void = {}
  public var close: () -> Void = {}
  /// Opens where this device is paired with a KOS; none where its chat is never shown unpaired, as on a phone.
  public var pair: (() -> Void)?
  public var chooseKOS: (String) -> Void = { _ in }
  /// What an @ may name, by the start of it.
  public var askMentions: (String) -> Void = { _ in }
  /// Stop this chat's turn, its session and any ask for one.
  public var stop: () -> Void = {}
  /// Give the Mac back to KOS after taking it over. `byVoice`: by words hands-free heard, with no press of Hand
  /// back or of the microphone and no pointer on its way off a button, so the device starts no wait on the pointer.
  public var handBack: (_ byVoice: Bool) -> Void = { _ in }
  /// Whether the owner's hands are on the device this moment, asked as their words go (`spoken`: heard, not typed):
  /// a session they hold is not handed back from under a drag, or under what they are typing elsewhere.
  public var ownerBusy: (_ spoken: Bool) -> Bool = { _ in false }

  public init() {}

  // MARK: The owner

  /// The owner set the chat's mode: drawn at once, and told to KOS, which shows it back as it keeps it.
  public func choose(_ mode: ChatMode) {
    self.mode = mode
    setMode(mode)
  }

  /// The owner's words. A command (/new) is never in the chat's words, so it waits for nothing but its answer.
  public func say(_ text: String) {
    say(text, files: [])
  }

  /// Words the microphone heard: the owner's, and never a command, whatever they begin with.
  /// Hands-free, they go with the heard words a mute or a Stop left in the box, after them.
  /// `byHand`: the owner's hand was on the button or the key for them. `ownPause`: the pause on the session is the
  /// voice's own (Said).
  public func sayHeard(_ words: String, duringSession: Bool = false, byHand: Bool = false, ownPause: Bool = false) {
    let stop = VoiceCommand.isStop(words)
    // A Stop goes alone, and what waited goes on waiting.
    if stop { letGo() }
    // Heard while a message is edited, they are what it says next.
    if editing != nil, !stop { return join(words, duringSession: duringSession) }
    guard !byHand, !stop, carries, let left = heardInBox.mark else {
      // The box keeps what its own words are about.
      return say(words, files: [], said: .heard(duringSession: duringSession, byHand: byHand, ownPause: ownPause))
    }
    let whole = HeardBox.append.draft(draft, adding: words), quote = quote
    draft = ""
    say(whole, files: [], about: quote, said: .carried(HeardMark(duringSession: duringSession).joined(left), ownPause: ownPause), edited: false)
  }

  /// Auto whose time runs out is Ask here at that moment, with nothing from KOS: every sign of it goes at once.
  private func watchMode() {
    modeEnd?.cancel()
    guard case .at(let end) = mode.until, end > Date() else { return }
    modeEnd = Task { [weak self] in
      try? await Task.sleep(for: .seconds(max(0, end.timeIntervalSinceNow)))
      guard !Task.isCancelled else { return }
      self?.mode = .ask
    }
  }

  /// Words heard for the box (`VoiceModel.add`): after what is in it, marked as heard, for the owner to send.
  public func join(_ words: String, duringSession: Bool, at: Date = Date()) {
    guard !words.isEmpty else { return }
    putting = true
    draft = HeardBox.append.draft(draft, adding: words)
    putting = false
    heldByMute = false
    heardInBox.add(words, HeardMark(duringSession: duringSession, at: [at]))
  }

  /// Words heard and not sent: why is said, and they wait in the box as it takes them (HeardBox), for the owner to
  /// send by hand, or, `byMute`, for hands-free to go on from. What the box does not take is said too.
  public func keep(_ words: String, duringSession: Bool, box: HeardBox, why: String, byMute: Bool = false, at: Date = Date()) {
    let taken = put(words, HeardMark(duringSession: duringSession, at: [at]), as: box, byMute: byMute)
    error = taken || box == .leave ? why : "\(why)\(why.hasSuffix(".") ? "" : ".") \(VoiceWords.notKept)"
    kept = taken ? why : nil
  }

  /// What is in the box, sent by the owner's hand with the names of the files that go with it, the box empty after.
  /// The box's mark goes with it, read before the box is emptied; nothing sent any other way has it.
  public func sendDraft(files: [String] = []) {
    if editing != nil { return sendEdit() }
    let words = draft
    guard !files.isEmpty || !words.allSatisfy(\.isWhitespace) else { return }
    let mark = heardInBox.mark, edited = draftTyped, quote = quote
    draft = ""
    say(words, files: files, about: quote, said: mark.map(Said.kept) ?? .typed, edited: edited)
  }

  /// The owner's words and the names of the files that go with them, which may be all there is. `quoting` false
  /// sends them without the selection, which waits for the next words: what the owner sent from their clipboard.
  public func say(_ text: String, files: [String], quoting: Bool = true, said how: Said = .typed, edited: Bool = false) {
    say(text, files: files, about: quoting ? offered : nil, said: how, edited: edited)
  }

  /// `again`: one that waited goes back to wait. Nothing was said by that, so it hands no session back.
  private func say(_ text: String, files: [String], about: Quote?, said how: Said, edited: Bool, again: Bool = false) {
    let said = text.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !said.isEmpty || !files.isEmpty else { return }
    error = nil
    hint = nil
    // A command is about the chat, not the app: it goes without the selection, which waits for the next words.
    let command = !how.spoken && ChatMenus.isCommand(said)
    let another = command && ChatEmpty.starts(said)
    if another {
      endEditing(keeping: true)
      leaveForAnother()
    }
    let quoted = command ? nil : about
    // Before this KOS has shown a chat it is not known whether it reads ids: one that does not leaves it be.
    let id = knowsIds == false ? nil : UUID().uuidString.lowercased()
    if !command {
      let mark = how.mark ?? (how.spoken ? HeardMark(duringSession: how.duringSession) : nil)
      onWay.append(OnWay(words: said, id: id, files: files, mine: true, mark: mark, edited: edited, ahead: begun.count, quote: quoted, n: nextPlace()))
      unshown = true
    }
    if let quoted, quoted == offered {
      quoteSetAside = quoted.text
      selection = nil
    }
    working = true
    send(said, quoted, how, id)
    if another {
      putAway()
      newBoxes += 1
      begun.append((said, id, newBoxes))
    }
    // Words to a chat whose session the owner holds hand it back with them, when their hand sent them: typed, or
    // heard under their press or their key (or the pause was only the voice's own). KOS takes them at its next
    // step, and nobody has to press Hand back first. Not from under their hands: mid-drag or mid-word elsewhere,
    // it stays theirs. What hands-free heard over a pause their hand made goes and is shown, and hands nothing
    // back: a voice in the room does not end it. The chat says so.
    guard !command, !again, session == .paused else { return }
    if how.handsBack, !ownerBusy(how.aloud) { handBack(how.byVoice) } else if !how.handsBack { hint = VoiceWords.desk.heardHeld }
  }

  /// What the owner has selected now, read afresh: nothing, or what they put aside or sent, offers nothing.
  public func selected(_ fresh: Quote?) {
    selection = fresh
  }

  /// The chip's ×: the selection stays out until the owner selects something else.
  public func putQuoteAside() {
    quoteSetAside = quote?.text
    selection = nil
    about = nil
  }

  private func offerQuote() {
    let now = about ?? offered
    if now != quote { quote = now }
  }

  /// Words for a box that is about something already: it has one such, so what these were said about, being another, is
  /// quoted in them.
  private func words(_ words: String, about quote: Quote?, beside: Quote?) -> String {
    "\(quoted(quote, beside: beside))\(words)"
  }

  private func quoted(_ quote: Quote?, beside: Quote?) -> String {
    guard let quote, let beside, quote.text != beside.text else { return "" }
    return "> \(quote.text.replacingOccurrences(of: "\n", with: "\n> "))\n\n"
  }

  /// Whether a yes to this ask, given off its card, opens the card instead.
  public func opensToApprove(_ id: String, keyed: Bool) -> Bool {
    guard let ask = asks.first(where: { $0.id == id }) else { return false }
    return !places() || ask.opensToApprove(keyed: keyed)
  }

  /// An approval answered: its card goes at once, and a yes goes on working. A yes to an ask for a one-time code
  /// goes only with a code the card takes; without one it is no answer, and the card stays to type it in. Nor is a yes
  /// by a key (`keyed`) to an ask that is its button's.
  public func answer(_ id: String, approved: Bool, remember: Bool = false, code: String? = nil, keyed: Bool = false, from: DecidedFrom) {
    guard let ask = asks.first(where: { $0.id == id }) else { return }
    let typed = code.flatMap(OneTimeCode.typed)
    if approved && ask.secret?.asksCode == true && typed == nil { return }
    if approved && keyed && !ask.keyApproves { return }
    asks.removeAll { $0.id == id }
    if approved { working = true }
    leave(ask)
    decide(id, approved, remember, approved ? typed : nil, approved && keyed, from)
    // Their own answer brings them back to the box, but not from another code begun.
    if !asks.contains(where: { $0.id == codeBegun }) {
      summoned = .box
      summons += 1
    }
    onAnswered?(id)
  }

  // MARK: KOS

  /// The chat as KOS says it stands now. Another chat than the one shown, the first one made from none too, starts afresh:
  /// nothing on its way to the last one is on its way to this, though words sent while none was shown are on their way
  /// to the first: the chat a status named them in, or, before any did, the first one shown. An ask made in the chat now
  /// shown stays, though it came
  /// before it was: the first chat's first turn can ask while the window still shows none.
  public func show(conversation: String?, title: String, lines: [Line], times: [Date?] = [], mids: [String?] = [], named: [ChatRewind.Line?] = [], notice: (text: String, from: String?, waiting: Bool)? = nil, answering: String? = nil, answeringId: String? = nil, mode: ChatMode = .ask, takesChat: Bool = false, ids: Bool = false, rewinds: Bool = false, running: Bool = false, pictures: [Int: String] = [:]) {
    if ids { knowsIds = true } else { noIds() }
    let fresh = conversation != self.conversation
    if fresh { endEditing(keeping: true) }
    self.rewinds = rewinds
    // The box in sight since a New chat was asked for, and a listening in it, are the chat's now shown.
    let answering = (said: answering, key: answeringId ?? answering)
    let made = answering.key.flatMap { key in begun.firstIndex { ($0.id ?? $0.words) == key } }
    if fresh, made == nil, self.conversation != nil || !begun.isEmpty {
      leaving()
      if begun.isEmpty { putAway() }
    }
    // Words sent while no chat was shown are on their way to the chat they went in, what their turn saw with them.
    let theirs = self.conversation == nil && (upcoming.map { $0 == conversation } ?? unshown)
    if fresh && !theirs {
      let last = place(of: self.conversation)
      left += onWay.filter { $0.mine && $0.ahead == 0 }.map { (place: last, sent: $0) }
      left = left.suffix(Self.leftKept)
      // Said after a /new, they are on their way to the chat it made.
      onWay = onWay.filter { $0.ahead > 0 }
    }
    var opened: [Int] = []
    if let made {
      opened = [begun.remove(at: made).box]
      for at in onWay.indices where onWay[at].ahead > 0 { onWay[at].ahead -= 1 }
    } else if fresh {
      opened = begun.map(\.box)
      begun = []
      for at in onWay.indices { onWay[at].ahead = 0 }
    }
    self.takesChat = takesChat
    if fresh && !theirs {
      self.pictures = [:]
      pictureOrder = []
    }
    for (id, image) in pictures.sorted(by: { $0.key < $1.key }) { keepPicture(id, image) }
    let messages = lines.enumerated().compactMap { at, line -> HadLine? in
      if case .you(let text, _, _) = line { return HadLine(words: text, id: mids.indices.contains(at) ? mids[at] : nil, at: times.indices.contains(at) ? times[at] : nil) }
      return nil
    }
    let said = messages.map(\.key)
    let there = place(of: conversation)
    // Back in a chat left with words not taken yet: they are on their way here again.
    if fresh { onItsWayAgain { $0.place == there && !$0.sent.taken } }
    // Still waiting until the chat has them.
    // One KOS made for the words said here had none before them.
    let new = made != nil || (conversation != nil && upcoming == conversation)
    let before = had[there] ?? (new ? ([], .distantPast) : nil)
    // Said again, it has the last exchange's place: what was answered to that outside the chat's words went with it.
    if onWay.contains(where: { $0.over != nil && said.contains($0.key) }) { notices.removeAll { $0.after >= said.count } }
    arrived(at: there, messages, since: before)
    had[there] = (messages, ([before?.newest ?? .distantPast] + messages.compactMap(\.at)).max() ?? .distantPast)
    // Words said elsewhere are told again to a device back mid-turn, their line here already. They are never given back.
    onWay.removeAll { !$0.mine && said.contains($0.key) }
    var kept = fresh ? [] : notices.filter { !$0.waiting }
    // A new chat is its own answer: empty, with the things to ask.
    if let notice, !(answering.said.map(ChatEmpty.starts) ?? false) { kept.append(Notice(after: said.count, text: notice.text, from: notice.from, waiting: notice.waiting, said: answering.said, mid: answeringId)) }
    notices = kept
    // A turn of the chat left is not this one's; one this chat shows answered has its words there, never twice.
    let elsewhere = fresh && !theirs
    // One a notice answers (a blob's, whose words this chat never holds) is said there, under its name.
    let noticed = notice?.waiting == false ? answering.key : nil
    stories.removeAll { story in elsewhere || (story.key.map { $0 == noticed || Self.answer(to: $0, in: lines, mids) } ?? false) }
    if elsewhere {
      live = []
      working = false
    }
    let lastIsKOS: Bool = {
      if case .kos = lines.last { return true }
      return false
    }()
    // Answered by KOS's words after the owner's, or by an answer outside them; a wait on the owner or words the turn
    // heard leave the turn running, its story and pictures with it.
    let answered = owed.isEmpty && ((notice.map { !$0.waiting } ?? false) || lastIsKOS)
    // KOS says none runs here, where it said one did or would: it is over, though nothing came of it, as when KOS starts
    // again mid-turn. A turn that waits on the owner is not.
    let over = (toldRunning || (ids && waiting == nil && notice?.waiting != true)) && !running && owed.isEmpty
    toldRunning = running
    working = running || !owed.isEmpty || (working && !answered && !over)
    if answered || over {
      stories = []
      live = []
    }
    if fresh {
      asks = asks.filter { $0.chat != nil && $0.chat == conversation }
      untold = []
    }
    read = true
    if made != nil { madeHere = conversation }
    self.conversation = conversation
    defer { if working, let on = takenKey, !onTheGo(on), let next = owed.first { nextUp(next) } }
    // Shown none again, the words still wait for the first chat.
    if conversation != nil {
      upcoming = nil
      unshown = false
    }
    self.title = title
    let was = zip(self.lines, zip(self.times, self.mids)).map { ($0, $1.0, $1.1) }
    self.lines = lines
    self.times = lines.indices.map { times.indices.contains($0) ? times[$0] : nil }
    self.mids = lines.indices.map { mids.indices.contains($0) ? mids[$0] : nil }
    self.named = lines.indices.map { named.indices.contains($0) ? named[$0] : nil }
    // Its message is gone: there is nothing left to say again, and the words are the box's own.
    if let line = editing?.line, gone(line) { endEditing(keeping: true, unchanged: true) }
    if elsewhere { parted = [] }
    if fresh { lineIds = [] }
    number(after: fresh ? [] : was)
    carry()
    self.mode = mode
    if conversation != nil { titles[place(of: conversation)] = title }
    if begun.isEmpty {
      if fresh || made != nil { takeOut(opened) }
    } else if let box = opened.first {
      // Another New chat was asked for since: the box in sight is that one's.
      move(place(ofNew: box), to: place(of: conversation))
    }
  }

  /// The box holds heard words alone, nobody's hand in it.
  private var onlyHeard: Bool { draftHeard && !draftTyped && !withFiles() }

  /// What hands-free hears next goes on from what is in the box: what a mute cut off in this chat, nothing added since.
  /// Anything else heard and kept there (KOS was working, a Stop, a send that failed) waits for a press of Send, so no
  /// later sound sends it.
  public var carries: Bool { heldByMute && onlyHeard }

  /// Something was put beside the words, or hands-free ended, or was stopped: they wait for a press of Send from here on,
  /// what was beside them taken away again or not.
  public func letGo() { heldByMute = false }

  /// Ties the microphone to the chat: `voice` listens for the one shown, and what it was hearing as that is left stays
  /// in its box.
  public func hears(by voice: VoiceModel) {
    voice.carries = { [weak self] in self?.carries ?? false }
    voice.letGo = { [weak self] in self?.letGo() }
    settle = { [weak voice] in voice?.settleNow() }
    heardNow = { [weak self, weak voice] in voice.map { self?.takeHeard(from: $0) } }
    leaving = { [weak self, weak voice] in
      guard let self, let heard = voice?.leaveChat(begun.isEmpty && conversation != nil ? title : nil) else { return }
      if !put(heard) { error = VoiceWords.notKept }
    }
  }

  /// The owner asks for another chat: what they had finished saying goes to this one before KOS is asked, and the rest
  /// stays in its box, as all of it does with a KOS that would run it in the other chat. A chat KOS shows by itself is
  /// another matter: what was said would come after it.
  public func leaveForAnother() {
    if takesChat { settle() }
    leaving()
  }

  /// Whose the box in sight is, on its KOS: the chat shown's, or that of the New chat last asked for.
  private var place: String { begun.last.map { place(ofNew: $0.box) } ?? place(of: conversation) }
  private func isHere(_ place: String) -> Bool { place.hasPrefix("\(source) ") }
  private func place(of chat: String?) -> String { "\(source) \(chat ?? "")" }
  private func place(ofNew box: Int) -> String { "\(source) new \(box)" }
  private func title(of chat: String) -> String? { titles[place(of: chat)] ?? chats.first { $0.id == chat }?.title }

  /// The box in sight waits for its chat.
  private func putAway() { putAway(at: place) }

  private func putAway(at place: String) {
    boxMoved(.putAway(place))
    if !draft.isEmpty { boxes[place] = joined(boxes[place], Box(draft: draft, mark: heardInBox.mark, typed: draftTyped, given: givenBack, about: about)) }
    draft = ""
  }

  /// The box of the chat now shown, before what was typed while none was, here or before another KOS was looked at, and
  /// after what waited for New chats that are not coming, or are this one.
  private func takeOut(_ news: [Int] = []) {
    for key in news.reversed().map({ place(ofNew: $0) }) + ["\(source) ", place] { takeOut(at: key) }
  }

  private func takeOut(at key: String) {
    boxMoved(.takenOut(key))
    guard let box = boxes.removeValue(forKey: key) else { return }
    var given = box.given
    putting = !box.typed
    let mine = about
    let whole = given.lead(quoted(box.about, beside: mine), box.draft)
    draft = given.join(whole, givenBack, draft)
    putting = false
    givenBack = given
    about = mine ?? box.about
    if let mark = box.mark { heardInBox.add(box.draft, mark) }
  }

  private func move(_ from: String, to: String) {
    boxMoved(.moved(from, to))
    if let box = boxes.removeValue(forKey: from) { boxes[to] = joined(boxes[to], box) }
  }

  private struct Box {
    var draft = ""
    var mark: HeardMark?
    var typed = false
    var given = GivenBack()
    var about: Quote?
  }

  private func joined(_ box: Box?, _ next: Box) -> Box {
    guard var box else { return next }
    var given = next.given
    let draft = given.lead(quoted(next.about, beside: box.about), next.draft)
    box.draft = box.given.join(box.draft, given, draft)
    box.about = box.about ?? next.about
    box.mark = next.mark?.joined(box.mark) ?? box.mark
    box.typed = box.typed || next.typed
    return box
  }

  private func put(_ heard: Unsent) -> Bool { heard.why == .tookOver || put(heard.words, HeardMark(duringSession: heard.duringSession), as: heard.box, byMute: heard.why == .muted) }

  /// The lines of heard words the box begins with, over what the owner typed.
  private var heardAhead = ""

  /// Heard words into the box, marked, if it takes them.
  private func put(_ words: String, _ mark: HeardMark, as box: HeardBox, byMute: Bool) -> Bool {
    guard box != .leave, box != .ifEmpty || draft.allSatisfy(\.isWhitespace) else { return false }
    let follows = box == .append || (box == .afterHeard && onlyHeard) || (box == .afterMuted && carries)
    let next = (follows ? .append : box).draft(draft, adding: words, under: onlyHeard ? draft : heardAhead)
    if !follows, next != words {
      let under = onlyHeard ? draft : draft.hasPrefix("\(heardAhead)\n") ? heardAhead : ""
      heardAhead = under.isEmpty ? words : "\(under)\n\(words)"
    }
    let alone = heldByMute || draft.allSatisfy(\.isWhitespace)
    putting = true
    draft = next
    putting = false
    heldByMute = byMute && alone
    heardInBox.add(words, mark)
    return true
  }

  /// The box for the owner to type in, whatever the microphone is doing: typed over what is being heard, that joins the
  /// box first and what they typed comes after it.
  public func box(with voice: VoiceModel) -> Binding<String> {
    Binding(get: { self.draft }, set: {
      guard $0 != self.draft else { return }
      voice.dismiss()
      // Typed on, what was said of the last words is over.
      self.error = nil
      self.typed($0, over: voice.takeWords())
    })
  }

  /// What is being heard, into the box now, for the owner to go on from by hand.
  public func takeHeard(from voice: VoiceModel) { typed(draft, over: voice.takeWords()) }

  /// Escape: the microphone closes, hands-free and a mute with it, and what was being heard is in the box. Closed, what
  /// it had to say for itself goes. Whether there was either.
  public func endHearing(by voice: VoiceModel) -> Bool {
    guard voice.mic != .off else { return voice.dismiss() }
    typed(draft, over: voice.takeWords(ending: true))
    voice.cancel()
    return true
  }

  func typed(_ text: String, over heard: Unsent?) {
    guard let heard else { return draft = text }
    let after = text.hasPrefix(draft) ? String(text.dropFirst(draft.count)) : nil
    if after == nil { draft = text }
    if !put(heard) { error = VoiceWords.notKept }
    if let after { draft += after }
  }

  // MARK: Kept on this device

  private var store: WordStore?
  private var written: KeptWords?
  /// What was kept cannot be read yet: nothing is written over it.
  public private(set) var unread = false
  /// When the words of each box that is kept last changed.
  private var changed: [String: (words: String, at: Date)] = [:]
  /// Set while the owner types in a box that is kept: it is written once they pause.
  private var pausing: Task<Void, Never>?
  var typingPause: Duration = .milliseconds(700)

  /// Keeps in `store` the words KOS may not have, and has those of an app closed since: boxes as they were, and messages
  /// KOS never answered for, to ask it about.
  public func keepWords(in store: WordStore) {
    self.store = store
    unread = true
    readWords()
  }

  /// Those of the app closed since, if they could not be read before, as on an iPhone still locked.
  public func readWords() {
    guard unread, let store, let data = try? (store.read() ?? Data()) else { return }
    written = try? JSONDecoder().decode(KeptWords.self, from: data)
    let kept = (written ?? KeptWords()).written(now: Date())
    for box in kept.boxes {
      var given = GivenBack()
      let draft = given.put(box.words, nextPlace(), in: "")
      boxes[box.place] = joined(boxes[box.place], Box(draft: draft, mark: box.mark, typed: box.typed, given: given, about: box.quote.map { Quote(text: $0.text, from: $0.from) }))
    }
    for box in kept.boxes { changed[box.place] = (box.words, box.at) }
    left += kept.messages.map { ($0.place, OnWay(words: $0.words, id: $0.id, mine: true, mark: $0.mark, edited: $0.edited, at: $0.at, known: $0.at, filesLost: $0.files, quote: $0.quote.map { Quote(text: $0.text, from: $0.from) }, takenBack: $0.takenBack == true ? .edit : nil, n: nextPlace())) }
    takeOut()
    unread = false
    saveWords()
  }

  /// Paired with `new` in place of `old`: the owner's words for the same KOS, by its key, wait for it still. Another key
  /// at the same address is another KOS, or whatever answers there, and gets none of them.
  public func paired(with new: Pairing, replacing old: [Pairing]) {
    let same = Pairings.sameKOS(as: new, in: old).map(\.deviceId)
    for id in old.map(\.deviceId) {
      if !same.contains(id) { forgetWords(for: id) } else if id != new.deviceId { moveWords(from: id, to: new.deviceId) }
    }
  }

  /// This device is paired with these alone: what waits for any other KOS goes.
  public func keepWords(onlyFor kos: [String]) {
    let all = Set((Array(boxes.keys) + left.map(\.place)).map { String($0.prefix { $0 != " " }) })
    for id in all where !id.isEmpty && !kos.contains(id) { forgetWords(for: id) }
  }

  /// The owner has parted with a KOS: nothing they wrote for it stays here.
  public func forgetWords(for kos: String) { wordsMoved(from: kos, to: nil) }

  /// What waits for a KOS under one pairing waits for it under the one that took its place.
  public func moveWords(from kos: String, to next: String) { wordsMoved(from: kos, to: next) }

  private func wordsMoved(from kos: String, to next: String?) {
    let theirs = "\(kos) "
    let moved = { (place: String) in "\(next ?? "") \(place.dropFirst(theirs.count))" }
    for (place, box) in boxes where place.hasPrefix(theirs) {
      boxes[place] = nil
      if next != nil { boxes[moved(place)] = joined(boxes[moved(place)], box) }
    }
    left = left.compactMap { !$0.place.hasPrefix(theirs) ? $0 : next == nil ? nil : (moved($0.place), $0.sent) }
    lapsed.removeAll { $0.place.hasPrefix(theirs) }
    landed.removeAll { $0.place.hasPrefix(theirs) }
  }

  private func save(typing: Bool = false) {
    guard store != nil else { return }
    pausing?.cancel()
    pausing = nil
    guard typing, SecretWords.mayKeep(draft) else { return saveWords() }
    let pause = typingPause
    pausing = Task { [weak self] in
      try? await Task.sleep(for: pause)
      if !Task.isCancelled { self?.saveWords() }
    }
  }

  /// Written now, typing or not: the app is about to be closed.
  public func saveWords() {
    guard let store, !unread else { return }
    // A New chat not made yet has no place after a relaunch: what was for it is for the one shown then.
    // Nor does a message being edited: the draft put aside for it is its chat's.
    let lasting = { (place: String) in place == self.aside ? self.place(of: self.conversation) : place.firstRange(of: " new ").map { "\(place[..<$0.lowerBound]) " } ?? place }
    let sent = left + onWay.filter(\.mine).map { (place(of: $0.ahead == 0 ? conversation : nil), $0) }
    var kept = KeptWords()
    kept.messages = sent.compactMap { place, sent in
      // One taken back may be no longer KOS's, whatever it has not said yet.
      (sent.taken && sent.takenBack != .edit) || sent.inThread ? nil : sent.id.map { .init(place: place, id: $0, words: sent.words, mark: sent.mark, edited: sent.edited, at: sent.at, files: !sent.files.isEmpty || sent.filesLost, takenBack: sent.takenBack == .edit ? true : nil, quote: sent.quote.map { .init(text: $0.text, from: $0.from) }) }
    }
    // One that waited is nowhere but in the box: changed out of all likeness it is kept, and emptied it is kept as it was.
    let waited = editing.flatMap { $0.line == nil ? $0 : nil }
    let inSight = givenBack.isEmpty && waited == nil ? [] : [(place, waited != nil && emptied ? Box(draft: waited!.words, mark: waited!.mark, typed: waited!.edited, about: waited!.quote) : Box(draft: draft, mark: heardInBox.mark, typed: draftTyped, about: waited?.quote ?? about))]
    let now = Date()
    kept.boxes = (boxes.filter { !$0.value.given.isEmpty }.sorted { $0.key < $1.key }.map { ($0.key, $0.value) } + inSight).map { place, box in
      let place = lasting(place)
      return .init(place: place, words: box.draft, mark: box.mark, typed: box.typed, at: changed[place].flatMap { $0.words == box.draft ? $0.at : nil } ?? now, quote: box.about.map { .init(text: $0.text, from: $0.from) })
    }
    changed = Dictionary(kept.boxes.map { ($0.place, ($0.words, $0.at)) }, uniquingKeysWith: { $1 })
    kept = kept.written(now: now)
    guard kept != written else { return }
    do {
      try store.write(kept == KeptWords() ? nil : JSONEncoder().encode(kept))
      written = kept
    } catch {
      // A disk that is full: what was there before does not stay, and the words live as long as the app.
      try? store.write(nil)
      written = nil
    }
  }

  /// Every chat's box is emptied: their KOS is forgotten.
  public func forgetBoxes() {
    editing = nil
    unread = false
    landed = []
    boxes = [:]
    titles = [:]
    left = []
    lapsed = []
    had = [:]
    draft = ""
  }

  /// The words KOS gave back here, by its ids for them, the latest last.
  private var backs: [String] = []

  /// Whether KOS says this give-back for the first time.
  func firstBack(_ id: String) -> Bool {
    if backs.contains(id) { return false }
    backs = (backs + [id]).suffix(50)
    return true
  }

  /// A turn as it goes, for the owner's words `said` in `conversation`. `story` is `.some(nil)` when KOS said the turn is done.
  /// Another chat's turn is not this one's: nothing of it is drawn. `command` says KOS took the words as a command; a KOS
  /// from before it said so (nil) took any words starting with "/" as one. `unread`, with `error`: a Stop took the
  /// words `said` before KOS read them, and these are the words as they stood. `since`, with `taken`: when the turn on
  /// them began.
  public func status(
    taken: Bool, story: String??, from: String? = nil, error: String?, said: String? = nil, mid: String? = nil, conversation: String? = nil, waiting: Wait? = nil, held: Bool = false,
    command: Bool? = nil, unread: String? = nil, gone: Bool = false, back: Bool = false, since: Date? = nil
  ) {
    // It names words that went with an id without it: it knows none.
    if knowsIds == nil, mid == nil, let said, onWay.contains(where: { $0.id != nil && $0.words == said }) || begun.contains(where: { $0.id != nil && $0.words == said }) { noIds() }
    let key = mid ?? said
    let isIt = { (sent: OnWay) in sent.key == key }
    // The running turn's words, told again as the line is back, and in the chat already: no other message with the same
    // words, on its way or given back, is KOS's for it.
    let again = taken && since.map { since in had[place(of: conversation ?? self.conversation)]?.said.contains { $0.key == key && (mid != nil || ($0.at ?? .distantPast) >= since) } ?? false } ?? false
    if error != nil, let at = begun.firstIndex(where: { ($0.id ?? $0.words) == key }) { noNew(at) }
    if let error, let mid, !back, unread == nil, !gone { return over(mid, in: conversation, why: error) }
    // Of the same words twice, KOS is taken to mean the ones still on their way.
    let waited = (onWay.filter(\.mine) + left.map(\.sent)).contains { isIt($0) && (error != nil || !$0.taken) }
    if !waited, !again, said != nil, taken || error != nil, let sent = noLonger(lapsedWhere: { ofChat($0, conversation) && isIt($1) }, atMost: 1).first {
      if let error {
        // Not taken after all, and in the box already.
        if gone, let conversation { bringBack(from: conversation) }
        return self.error = error
      }
      // On its way again, as one KOS has: it may yet give it back. In the owner's hand, it is theirs.
      if !giveUp(sent) {
        if let conversation, self.conversation != nil, conversation != self.conversation { left.append((place(of: conversation), sent)) } else { onWay.append(sent) }
      }
    }
    if gone, let error { return ofGone(conversation, why: error, said: said, key: key, unread: unread) }
    if let conversation, self.conversation != nil, conversation != self.conversation { return ofLeft(conversation, taken: taken, error: error, key: key, unread: unread) }
    guard isAbout(conversation, key: key, taken: taken) else { return }
    // Refused once this chat is back in sight, having been left with them.
    if error != nil, key != nil, !onWay.contains(where: isIt), let sent = left.last(where: { $0.place == place(of: self.conversation) && isIt($0.sent) })?.sent {
      onItsWayAgain { $0.sent.n == sent.n }
    }
    if let error, let unread {
      // One message given back. The turn that was stopped is still ending, and ends by its own status: its words are
      // not given back (sent again, they would run the stopped task again), and Stop stays down until it has ended.
      self.error = error
      // KOS gives back only to the device they came from. Not known here any more, as after a relaunch, how they
      // were said is not known either: they are taken for heard.
      let sent = noLongerSending(key)
      comeBack([OnWay(words: unread, mark: sent?.mine == true ? sent?.mark : HeardMark(duringSession: true), edited: sent?.edited == true, ahead: sent?.ahead ?? 0, quote: sent?.quote, n: sent?.n ?? nextPlace())], sentAs: key)
      // That turn may be over already, these words then all there was to wait for.
      if stories.isEmpty, owed.isEmpty, takenKey.map(onTheGo) != true { working = false }
      return
    }
    self.waiting = error == nil && story != .some(nil) ? waiting : nil
    self.held = error == nil && story != .some(nil) && held
    if let error {
      self.error = error
      // A turn on words the chat has already: what else is on its way is not in it.
      if key != nil, !onWay.contains(where: isIt), had[place(of: self.conversation)]?.said.contains(where: { $0.key == key }) == true {
        stories.removeAll { $0.key == key }
        live.removeAll { $0.key == key }
        working = !stories.isEmpty || !owed.isEmpty
        return
      }
      working = false
      stories = []
      live = []
      // The words the failed turn was on go back to the owner; what waits behind it is still KOS's to run. A KOS
      // that names none gives back all that was on its way.
      if onWay.contains(where: isIt) {
        comeBack([noLongerSending(key)].compactMap { $0 }.filter(\.mine))
      } else {
        comeBack(onWay.filter(\.mine))
        onWay = []
      }
      return
    }
    if taken {
      if !again, let at = onWay.firstIndex(where: { isIt($0) && $0.mine && !$0.taken }) { onWay[at].taken = true }
      // Words said somewhere else (on the dashboard, in a Chrome) show here on their way, as if typed here.
      // What KOS took as a command (/stop) is never in the chat's words, so it is never on its way to them.
      if let said, command ?? said.hasPrefix("/") {
        onWay.removeAll(where: isIt)
        return
      }
      guard let key, conversation != nil else { return }
      if let said, !again && !onWay.contains(where: isIt) && !awaiting(key) { onWay.append(OnWay(words: said, id: mid, taken: true, n: nextPlace())) }
      // Words behind a turn that runs set nothing back: it keeps its clock.
      let running = working && takenKey.map(onTheGo) == true
      working = true
      if key != takenKey, !running {
        takenKey = key
        workingSince = Date()
      }
      return
    }
    switch story {
    case .some(.some(let steps)):
      // Behind the turn that runs, told in words older apps draw: said under the message, and no story of its own.
      if key != nil, steps == MessageSaid.queuedStory {
        if let at = onWay.lastIndex(where: isIt) { onWay[at].queued = true }
        working = true
        return
      }
      // The steps of a turn the chat already shows answered, told once more as it closed: nothing new.
      if let key, !onWay.contains(where: isIt), answered(key) { return }
      for at in onWay.indices where isIt(onWay[at]) { onWay[at].queued = false }
      // Each turn keeps its own: one said meanwhile does not overwrite the one running.
      let at = stories.firstIndex { $0.key == key }
      let next = Story(id: at.map { stories[$0].id } ?? newId(), said: said, mid: mid, text: steps, from: from, last: at.map { stories[$0] })
      if let at {
        stories[at] = next
      } else {
        parted = []
        stories.append(next)
      }
      tie()
      working = true
    case .some(.none):
      // That turn is done; one still going, or words still waiting, keep the foot. One that names no words ends them all.
      stories.removeAll { key == nil || $0.key == key }
      if stories.isEmpty { untold = [] }
      live.removeAll { key == nil || $0.key == key }
      for at in onWay.indices where isIt(onWay[at]) { onWay[at].queued = false }
      let next = owed.first { $0 != key }
      working = !stories.isEmpty || (key != nil && next != nil)
      if let key, key == takenKey, let next { nextUp(next) }
    case .none:
      break
    }
  }

  /// The chat words named is not there, nil one that was never made: they come back to the box in sight, taken or not,
  /// and so does what waited in that chat's own, which nobody can open again.
  private func ofGone(_ chat: String?, why: String, said: String?, key: String?, unread: String?) {
    let at = left.lastIndex { $0.sent.key == key && (chat == nil || $0.place == place(of: chat)) }
    let sent = at.map { left.remove(at: $0).sent } ?? noLongerSending(key)
    if chat == nil, begun.count == 1 { takeOut([begun.removeLast().box]) }
    if let chat { bringBack(from: chat) }
    // As they stood: changed on the dashboard while they waited, or not.
    if let sent, sent.mine {
      backInBox([OnWay(words: unread ?? sent.words, mark: sent.mark, edited: sent.edited || unread != nil, inThread: sent.inThread, quote: sent.quote, n: sent.n)], sentAs: key)
    } else if let said, !ChatMenus.isCommand(said) {
      backInBox([OnWay(words: unread ?? said, mark: HeardMark(duringSession: true), n: nextPlace())])
    }
    working = !stories.isEmpty || !owed.isEmpty
    error = why
  }

  /// That chat is not there any more: what waited in its box is in the one in sight.
  public func bringBack(from chat: String) {
    guard chat != conversation else { return }
    takeOut(at: place(of: chat))
    // One taken back from it comes to the box in sight too, once KOS answers.
    for at in left.indices where left[at].place == place(of: chat) && left[at].sent.takenBack != nil { left[at].place = place }
  }

  /// What KOS says of words sent to a chat since left. Given back, they wait in its box; ones KOS had begun on are in
  /// the chat already.
  private func ofLeft(_ chat: String, taken: Bool, error: String?, key: String?, unread: String?) {
    if taken, let at = left.firstIndex(where: { $0.place == place(of: chat) && $0.sent.key == key && !$0.sent.taken }) { left[at].sent.taken = true }
    guard let error else { return }
    let at = left.lastIndex { $0.place == place(of: chat) && $0.sent.key == key }
    let sent = at.map { left.remove(at: $0).sent }
    guard unread != nil || sent?.taken == false else { return }
    // How words not known here any more were said is not known either: they are taken for heard.
    let back = OnWay(words: unread ?? sent?.words ?? "", mark: sent == nil ? HeardMark(duringSession: true) : sent?.mark, edited: sent?.edited == true, inThread: sent?.inThread == true, quote: sent?.quote, n: sent?.n ?? nextPlace())
    self.error = VoiceWords.moved(title(of: chat), why: error)
    keep(back, in: place(of: chat), sentAs: key)
  }

  /// Words given back to the box of a chat not in sight, ahead of what was typed there.
  private func keep(_ back: OnWay, in place: String, sentAs: String? = nil) {
    boxMoved(.wentBack(sentAs ?? back.key, place))
    guard back.boxed else { return }
    var box = boxes[place] ?? Box()
    box.draft = box.given.put(words(back.words, about: back.quote, beside: box.about), back.n, in: box.draft)
    box.about = box.about ?? back.quote
    box.mark = back.mark?.joined(box.mark) ?? box.mark
    box.typed = box.typed || back.mark == nil || back.edited
    boxes[place] = box
  }

  private func ofChat(_ place: String, _ chat: String?) -> Bool { place == self.place(of: chat) || place == self.place(of: nil) }

  /// Those of the words given back unanswered that KOS has answered now, the oldest first.
  private func noLonger(lapsedWhere answered: (_ place: String, _ sent: OnWay) -> Bool, atMost most: Int = .max) -> [OnWay] {
    let those = lapsed.indices.filter { answered(lapsed[$0].place, lapsed[$0].sent) }.prefix(most)
    let sent = those.map { at in
      var sent = lapsed[at].sent
      sent.taken = true
      sent.ahead = 0
      return sent
    }
    for at in those.reversed() { lapsed.remove(at: at) }
    return sent
  }

  /// KOS had these words after all: out of the box they came back to, unless the owner has touched that since. Whether
  /// they are in the owner's hand.
  @discardableResult
  private func giveUp(_ sent: OnWay) -> Bool {
    if let editing, editing.back == sent.n {
      guard draft == sent.words else {
        error = MessageSaid.Words.took
        return true
      }
      endEditing(keeping: false)
    }
    if givenBack.holds(sent.n) {
      var given = givenBack
      switch given.take(sent.n, from: draft) {
      case .inHand:
        error = MessageSaid.Words.took
        return true
      case .out(let rest):
        putting = true
        draft = rest
        putting = false
        givenBack = given
        if about == sent.quote { about = nil }
      case .notThere: break
      }
    } else if let key = boxes.first(where: { $0.value.given.holds(sent.n) })?.key, var box = boxes[key] {
      switch box.given.take(sent.n, from: box.draft) {
      case .inHand:
        error = MessageSaid.Words.took
        return true
      case .out(let rest):
        box.draft = rest
        if box.about == sent.quote { box.about = nil }
        boxes[key] = rest.isEmpty ? nil : box
      case .notThere: break
      }
    }
    boxMoved(.tookAfterAll(sent.key))
    if error == lapsedWhy { error = nil }
    return false
  }

  private func onItsWayAgain(_ these: ((place: String, sent: OnWay)) -> Bool) {
    let back = left.filter(these).map(\.sent)
    guard !back.isEmpty else { return }
    left.removeAll(where: these)
    onWay = (onWay + back).sorted { $0.n < $1.n }
  }

  /// The chat at `there` shows the owner's messages `now`, and showed `before` last. Each said later than any it had is
  /// one that got there, the first sent first: known by its time, as an older line with the same words may go while the
  /// new one lands. Lines with no time are counted. Where what it had is not known, only those KOS said it has count, and
  /// only as the chat's latest.
  private func arrived(at there: String, _ now: [HadLine], since before: (said: [HadLine], newest: Date)?) {
    let elsewhere = (left + lapsed).filter { $0.place == there }.map(\.sent)
    let all = (onWay.filter { $0.ahead == 0 } + elsewhere).sorted { $0.n < $1.n }
    // Known by its id wherever it was sent, where it has one.
    let ids = Set(now.compactMap(\.id))
    var arrived = Set((onWay + (left + lapsed).map(\.sent)).filter { $0.id.map(ids.contains) == true }.map(\.n))
    let since = onWay.filter(\.mine) + left.map(\.sent)
    landed = (landed + since.compactMap { sent in sent.id.flatMap { ids.contains($0) && sent.known < lineUp ? (there, $0) : nil } }).suffix(Self.leftKept)
    let waiting = all.filter { $0.id == nil }, now = now.filter { $0.id == nil }
    if let before {
      for words in Set(waiting.map(\.words)) {
        let later = now.filter { $0.words == words && ($0.at ?? .distantPast) > before.newest }.count
        let untimed = [now, before.said].map { said in said.filter { $0.words == words && $0.id == nil && $0.at == nil }.count }
        arrived.formUnion(waiting.filter { $0.words == words }.prefix(later + max(0, untimed[0] - untimed[1])).map(\.n))
      }
    } else if let latest = waiting.first(where: { $0.taken && $0.words == now.last?.words }) {
      arrived.insert(latest.n)
    }
    guard !arrived.isEmpty else { return }
    onWay.removeAll { arrived.contains($0.n) }
    left.removeAll { arrived.contains($0.sent.n) }
    for sent in noLonger(lapsedWhere: { arrived.contains($1.n) }) { giveUp(sent) }
  }

  /// Whether a turn in `chat` is this window's: the chat shown, or, while none is, the one about to be, as KOS took the
  /// owner's words there or tells the turn on words on their way from here.
  private func isAbout(_ chat: String?, key: String?, taken: Bool) -> Bool {
    guard let chat, chat != conversation else { return true }
    guard conversation == nil else { return false }
    if upcoming == nil, taken || onWay.contains(where: { $0.key == key }) { upcoming = chat }
    return chat == upcoming
  }

  /// A step's picture as the turn on `said` takes it, in `conversation`: kept, and shown under its steps. While the window
  /// shows none, the first turn's pictures show as its story does.
  public func frame(_ id: Int, image: String, said: String? = nil, mid: String? = nil, conversation: String? = nil) {
    let key = mid ?? said
    let about = conversation == self.conversation || (conversation != nil && isAbout(conversation, key: key, taken: false))
    guard about, keepPicture(id, image) else { return }
    if let at = live.firstIndex(where: { $0.key == key }) {
      live[at].frames = live[at].frames.filter { $0 != id } + [id]
    } else {
      live.append(Live(key: key, frames: [id]))
    }
  }

  /// What every turn on the go saw, oldest first.
  public var liveFrames: [Int] { live.flatMap(\.frames) }

  /// What the turn on a message saw, by its key.
  public func liveFrames(of key: String?) -> [Int] {
    live.first { $0.key == key }?.frames ?? []
  }

  /// What an item's steps saw, the pictures the window has of them: a finished turn's by its steps, a running one's
  /// by the words it is about.
  public func pictures(for item: Item) -> [Picture] {
    switch item {
    case .line(_, .steps(let steps), _, _): return picturesOf(steps.map(\.frame))
    case .story(_, let story): return picturesOf(liveFrames(of: story.key))
    default: return []
    }
  }

  /// The latest turn's steps so far.
  public var story: String? { stories.last?.text }

  /// The pictures of these frame ids that the window has, in order.
  public func picturesOf(_ frames: [Int?]) -> [Picture] {
    frames.compactMap { id in id.flatMap { id in pictures[id].map { Picture(id: id, data: $0, source: source) } } }
  }

  @discardableResult
  private func keepPicture(_ id: Int, _ image: String) -> Bool {
    guard let data = Data(base64Encoded: image), !data.isEmpty else { return false }
    pictures[id] = data
    pictureOrder = pictureOrder.filter { $0 != id } + [id]
    while pictureOrder.count > Self.picturesKept { pictures[pictureOrder.removeFirst()] = nil }
    return true
  }

  /// The owner's latest words, and the lines after them.
  private func after(_ key: String) -> ArraySlice<Line>? {
    guard let at = lines.lastIndex(where: { if case .you = $0 { return true } else { return false } }), Self.key(at, in: lines, mids) == key
    else { return nil }
    return lines[(at + 1)...]
  }

  /// What tells the owner's message at `at` from the others; nil for a line that is not theirs.
  private static func key(_ at: Int, in lines: [Line], _ mids: [String?]) -> String? {
    guard case .you(let text, _, _) = lines[at] else { return nil }
    return (mids.indices.contains(at) ? mids[at] : nil) ?? text
  }

  /// The latest such words of the owner's have KOS's answer somewhere under them.
  private static func answer(to key: String, in lines: [Line], _ mids: [String?]) -> Bool {
    guard let at = lines.indices.last(where: { self.key($0, in: lines, mids) == key }) else { return false }
    return lines[(at + 1)...].contains { if case .kos = $0 { return true } else { return false } }
  }

  /// A story told in pieces, whole again: the first `keep` characters of the one on the turn for `key`, and what
  /// follows them. Nil when this window does not have that much of it.
  public func pieced(_ key: String?, keep: Int, more: String) -> String? {
    let has = (stories.first { $0.key == key }?.text ?? "").unicodeScalars
    guard keep >= 0, let end = has.index(has.startIndex, offsetBy: keep, limitedBy: has.endIndex) else { return nil }
    return String(String.UnicodeScalarView(has[..<end])) + more
  }

  /// The owner's words are the chat's latest and not yet answered: the turn on them is in the chat already.
  private func awaiting(_ key: String) -> Bool {
    after(key)?.allSatisfy { if case .steps = $0 { return true } else { return false } } ?? false
  }

  /// Whether the turn on these words may still run: its story stands, or nothing in the chat answers them.
  private func onTheGo(_ key: String) -> Bool { stories.contains { $0.key == key } || onWay.contains { $0.key == key } || awaiting(key) }

  /// The turn that ran is over and these words waited behind it: theirs is next, on a clock of its own.
  private func nextUp(_ key: String) {
    takenKey = key
    workingSince = Date()
  }

  /// The owner's latest words have KOS's answer under them.
  private func answered(_ key: String) -> Bool {
    after(key)?.contains { if case .kos = $0 { return true } else { return false } } ?? false
  }

  // MARK: The / and @ menus

  /// How long the box waits on a pause in typing an @ before it asks KOS what it may name.
  static let mentionPause: Duration = .milliseconds(120)

  /// The menu open on what is typed at the end of the box, and its options; nil when there is none.
  public var menu: (token: ChatMenus.Token, options: [ChatMenus.Option])? {
    guard let token = ChatMenus.token(in: draft), token.raw != menuClosedAt else { return nil }
    let options: [ChatMenus.Option]
    switch token.kind {
    // Heard words are never a command.
    // Nor are a message's own in other words.
    case .command: options = draftHeard || editing != nil ? [] : ChatMenus.commands(token.q)
    case .mention: options = token.q == mentionsFor ? mentions.map(ChatMenus.option) : []
    }
    return options.isEmpty ? nil : (token, options)
  }

  /// What was picked in the menu, in place of what was typed.
  public func take(_ option: ChatMenus.Option) {
    guard let token = ChatMenus.token(in: draft) else { return }
    draft = ChatMenus.take(option, for: token, in: draft)
  }

  /// Escape: the menu stays closed until the owner types on.
  public func closeMenu() {
    menuClosedAt = ChatMenus.token(in: draft)?.raw
  }

  /// What an @ may name, as KOS answered for the start of it.
  public func mentions(_ list: [ChatMenus.Mention], for q: String) {
    mentionsFor = q
    mentions = list
  }

  private func typed() {
    menuClosedAt = nil
    mentionAsk?.cancel()
    guard let token = ChatMenus.token(in: draft), token.kind == .mention else { return }
    mentionAsk = Task { [weak self] in
      try? await Task.sleep(for: Self.mentionPause)
      guard !Task.isCancelled else { return }
      self?.askMentions(token.q)
    }
  }

  /// An approval to decide here; one asked in another chat than the one shown is not this one's.
  public func ask(_ approval: Ask) {
    if let chat = approval.chat, let conversation, chat != conversation { return }
    asks = asks.filter { $0.id != approval.id } + [approval]
    untold.removeAll { $0.id == approval.id }
    end(approval.id, nil)
    tie()
    if approval.refused != nil { onRefused?(approval.id) }
  }

  /// Asks gone from here that KOS has not said the end of: answered here, or on another page. Their steps wait still, so
  /// they are told apart from the asks that are up.
  private var untold: [Ask] = []
  private func leave(_ ask: Ask) { untold = (untold.filter { $0.id != ask.id } + [ask]).suffix(Self.leftKept) }

  /// Ties each ask not yet decided to the step of the running turn that waits on it, as either comes in.
  private func tie() {
    guard let at = stories.indices.last else { return }
    stories[at].tie((untold + asks).filter { $0.chat == nil || $0.chat == conversation })
  }

  /// How an ask left the step tied to it: nil for one said yes to, or back.
  private func end(_ id: String, _ how: TurnStep.End?) {
    for at in stories.indices { stories[at].end(id, how) }
  }

  /// `outcome` as KOS says it: approved, denied or expired.
  public func settled(_ id: String, _ outcome: String? = nil) {
    // Only an ask this model was showing is one whose answer it can vouch for.
    let shown = asks.first { $0.id == id }
    asks.removeAll { $0.id == id }
    // A press here is not yet KOS's word, which may be another's yes.
    if let outcome {
      untold.removeAll { $0.id == id }
      end(id, outcome == "denied" ? .denied : outcome == "expired" ? .lapsed : nil)
    } else if let shown {
      leave(shown)
    }
    if shown != nil { onAnswered?(id) }
  }

  public func chats(_ list: [Pick]) {
    chats = list
    listed = true
  }

  /// Every status says it; only a change is told on.
  public func readOutside(_ read: Bool) {
    if read != outside { outside = read }
  }

  public func models(_ models: Models?, error: String? = nil) {
    if let error { self.error = error }
    self.models = error == nil ? models : self.models
  }

  /// Who has the keys in the chat's window: its box, or the ask the owner came to, in its code's field if it has one.
  public enum Keys: Equatable, Sendable { case box, ask(String) }

  /// How many times the owner has opened the chat's window, or answered in it: on each, `keys` says where theirs go.
  @Published public private(set) var summons = 0
  private var summoned = Keys.box
  /// The ask whose code the owner has begun to type: that there is one, never what it is.
  private var codeBegun: String?
  /// The code's ask whose field has the keys by an opening that was not for it: words meant for the chat may be typed there.
  private var unasked: String?

  public var keys: Keys {
    if case .ask(let id) = summoned, !asks.contains(where: { $0.id == id }) { return .box }
    return summoned
  }

  /// The owner opened the window, to answer `ask` or as they do to write. A code typed in the message box would be
  /// sent in the clear: one that is asked for, begun before any other, has the keys however the window was opened.
  public func summon(to ask: String? = nil) {
    let codes = asks.filter { $0.secret?.asksCode == true }.map(\.id)
    let id = codes.first { $0 == ask } ?? codes.first { $0 == codeBegun } ?? ask ?? codes.last
    summoned = id.map(Keys.ask) ?? .box
    unasked = id == ask ? nil : id
    summons += 1
  }

  /// The owner pressed into the code's field.
  public func wentTo(_ ask: String) {
    if unasked == ask { unasked = nil }
  }

  /// Whether Return in the code's field is a yes.
  public func returnApproves(_ ask: String) -> Bool { unasked != ask }

  /// The owner turned to the box, or to a menu of its own.
  public func turnToBox() {
    summoned = .box
  }

  public func codeBegun(_ begun: Bool, on ask: String) {
    if begun { codeBegun = ask } else if codeBegun == ask { codeBegun = nil }
  }

  /// Whether the box, come into the window, takes the keys: not from words `held` elsewhere in it, nor from a code.
  public func boxTakesKeys(held: Bool) -> Bool {
    !held && keys == .box && !asks.contains { $0.id == codeBegun }
  }

  /// Another KOS: nothing of the last one's chat stays, its pictures included.
  public func reset() {
    endEditing(keeping: true)
    if conversation != nil { leaving() }
    // What it never said it has waits for its owner in the box it was sent from, as when the line drops; with an id,
    // until this KOS is back and says.
    left = (left + onWay.filter { $0.mine && !unasked($0) }.map { (place(of: $0.ahead == 0 ? conversation : nil), $0) }).suffix(Self.leftKept)
    onWay.removeAll { !unasked($0) }
    giveBack()
    knowsIds = nil
    // The box of a New chat not made yet is the last chat's again: that chat is not coming to one who has left.
    let news = begun.map(\.box)
    begun = []
    if !news.isEmpty { takeOut(news) }
    putAway()
    takesChat = false
    rewinds = false
    Thumbnails.shared.clear()
    silent = false
    starting = false
    conversation = nil
    upcoming = nil
    unshown = false
    title = "KOS"
    lines = []
    times = []
    mids = []
    named = []
    onWay = []
    left.removeAll { unasked($0.sent) }
    notices = []
    working = false
    stories = []
    live = []
    waiting = nil
    held = false
    pictures = [:]
    pictureOrder = []
    asks = []
    untold = []
    chats = []
    listed = false
    read = false
    toldRunning = false
    madeHere = nil
    outside = false
    models = nil
    mode = .ask
    error = nil
  }

  /// Nothing heard back: the words sent from here go back in the box, and that is said once. Those KOS said it has
  /// are its own to run, and another device's are that device's to give back. Of one with an id nothing is said until
  /// KOS says how it stands: the ids to ask about.
  @discardableResult
  public func giveBack() -> [String] {
    let news = begun.filter { $0.id == nil || knowsIds == false }.map(\.box)
    let gone = left.filter { !$0.sent.taken && unasked($0.sent) }
    if !news.isEmpty || !gone.isEmpty || onWay.contains(where: { unasked($0) && !($0.mine && $0.taken) }) { lapse(news, gone) }
    return waited.filter { !$0.taken }.map(\.id)
  }

  /// The messages with ids that KOS may be asked about, those of New chats not made with them.
  private var waited: [(id: String, taken: Bool)] {
    guard knowsIds != false else { return [] }
    return begun.compactMap { new in new.id.map { ($0, false) } }
      + (onWay.filter(\.mine) + left.filter { isHere($0.place) }.map(\.sent)).compactMap { sent in sent.id.map { ($0, sent.taken) } }
  }

  /// Nothing more is waited to be heard of: KOS has said it has all those with ids.
  public var waitOver: Bool { waited.allSatisfy(\.taken) }

  /// How long after the line is back KOS is asked about what went before: some of it may be on its way in there still.
  public static let askAfter: Duration = .seconds(2)

  /// All of them, to ask about once the line is back: one KOS had may be lost since.
  public var toAsk: [String] { waited.map(\.id) + landed.filter { isHere($0.place) }.map(\.id) }

  /// Given back with no word from KOS: it knows messages by no ids.
  private func unasked(_ sent: OnWay) -> Bool { sent.id == nil || knowsIds == false }

  /// This KOS knows messages by no ids: those sent before it was known go by their words.
  private func noIds() {
    knowsIds = false
    let unnamed = { (sent: inout OnWay) in
      guard let id = sent.id else { return }
      sent.id = nil
      if self.takenKey == id { self.takenKey = sent.words }
      self.boxMoved(.unnamed(id, sent.words))
    }
    if onWay.contains(where: { $0.id != nil }) {
      var all = onWay
      for at in all.indices { unnamed(&all[at]) }
      onWay = all
    }
    if left.contains(where: { isHere($0.place) && $0.sent.id != nil }) {
      var all = left
      for at in all.indices where isHere(all[at].place) { unnamed(&all[at].sent) }
      left = all
    }
    for at in begun.indices { begun[at].id = nil }
    landed.removeAll { isHere($0.place) }
  }

  private func lapse(_ news: [Int], _ gone: [(place: String, sent: OnWay)]) {
    begun.removeAll { news.contains($0.box) }
    if !news.isEmpty { takeOut(news) }
    let back = onWay.filter { $0.mine && !$0.taken && unasked($0) }
    onWay.removeAll { unasked($0) && !($0.mine && $0.taken) }
    working = !onWay.isEmpty
    if !working {
      stories = []
      live = []
    }
    backInBox(back)
    for (place, sent) in gone { keep(sent, in: place) }
    left.removeAll { !$0.sent.taken && unasked($0.sent) }
    let unsent = MessageSaid.Words.unsent
    if let why = !back.isEmpty || !news.isEmpty ? unsent : gone.last.map({ VoiceWords.moved(titles[$0.place], why: unsent) }) {
      error = why
      lapsedWhy = why
    }
    lapsed = (lapsed + gone + back.map { (place(of: $0.ahead == 0 ? conversation : nil), $0) }).suffix(Self.leftKept)
  }

  /// The turn on a message is over with why. Whether KOS has the message, or it is the owner's again, it is asked.
  private func over(_ id: String, in chat: String?, why: String) {
    if isAbout(chat, key: id, taken: false) {
      error = why
      waiting = nil
      held = false
      stories.removeAll { $0.key == id }
      live.removeAll { $0.key == id }
      if takenKey == id { toldRunning = false }
      // Another KOS says is running is not put out with it.
      working = toldRunning || !stories.isEmpty || owed.contains { $0 != id }
    } else {
      // Said now, as a message its chat was drawn with is held here no more.
      error = MessageSaid.of(chat: chat.flatMap { title(of: $0) }, why)
    }
    if waited.contains(where: { $0.id == id }) { askStanding([id]) }
  }

  /// A New chat KOS did not make: what waited for it is in the box in sight.
  private func noNew(_ at: Int) {
    let box = begun.remove(at: at).box
    for i in onWay.indices where onWay[i].ahead > at + 1 { onWay[i].ahead -= 1 }
    takeOut([box])
  }

  /// How messages of this device's stand, of the `asked` ones: one KOS has not told of never reached it.
  func stand(_ asked: [String], _ standings: [String: ChatStanding]) {
    for id in asked {
      let there = landed.first { $0.id == id }?.place
      landed.removeAll { $0.id == id }
      guard let had = standings[id], had.ran else {
        // In its chat, KOS has it, whatever its list has let go of since.
        if there == nil { notHad(id, why: standings[id]?.why ?? MessageSaid.Words.unsent) }
        continue
      }
      // Taken back, its answer lost with the line: the owner's again, or what they let go of.
      if had.standing == "dropped", (onWay + left.map(\.sent)).contains(where: { $0.id == id && $0.takenBack != nil }) {
        notHad(id, why: MessageSaid.Words.unsent)
        continue
      }
      if let at = begun.firstIndex(where: { $0.id == id }), had.failed || had.standing == "answered" { noNew(at) }
      if let at = onWay.firstIndex(where: { $0.id == id && $0.mine }) { (onWay[at].taken, onWay[at].known, onWay[at].takenBack) = (true, Date(), nil) }
      if let at = left.firstIndex(where: { $0.sent.id == id }) {
        (left[at].sent.taken, left[at].sent.known, left[at].sent.takenBack) = (true, Date(), nil)
        if left[at].place == place(of: nil), let chat = had.chat { left[at].place = place(of: chat) }
      }
      guard had.failed else { continue }
      if let why = had.why, let place = there ?? left.first(where: { $0.sent.id == id })?.place ?? (onWay.contains { $0.id == id } ? place(of: conversation) : nil) { failed(why, in: place) }
      left.removeAll { $0.sent.id == id }
      onWay.removeAll { $0.id == id }
    }
    if !toldRunning, stories.isEmpty, owed.isEmpty, takenKey.map(onTheGo) != true { working = false }
  }

  /// Why a turn failed: with its chat's name where that is not in sight, and not again where the chat says it.
  private func failed(_ why: String, in place: String) {
    guard place == self.place(of: conversation) else { return error = MessageSaid.of(chat: titles[place], why) }
    let said = lines.suffix(3).contains { line in
      switch line {
      case .kos(let text), .note(let text): text.contains(why)
      default: false
      }
    }
    if !said { error = why }
  }

  /// KOS did not run this one: the owner's again, in the box it was sent from.
  private func notHad(_ id: String, why: String) {
    if letGoOf(id) { return }
    let sent = onWay.first { $0.id == id } ?? left.first { $0.sent.id == id }?.sent
    let why = sent?.filesLost == true ? MessageSaid.Words.files : why
    if let at = begun.firstIndex(where: { $0.id == id }) {
      noNew(at)
      error = why
    } else if let at = onWay.firstIndex(where: { $0.id == id && $0.mine }) {
      let sent = onWay.remove(at: at)
      lapsed = (lapsed + [(place(of: sent.ahead == 0 ? conversation : nil), sent)]).suffix(Self.leftKept)
      error = why
      comeBack([sent])
      lapsedWhy = error
    } else if let at = left.firstIndex(where: { $0.sent.id == id }) {
      let (was, sent) = left.remove(at: at)
      lapsed = (lapsed + [(was, sent)]).suffix(Self.leftKept)
      let here = was == place || was == place(of: nil)
      error = here ? why : VoiceWords.moved(titles[was], why: why)
      lapsedWhy = error
      if here { backInBox([sent]) } else { keep(sent, in: was) }
    }
  }

  /// Words KOS did not run, back in the box of the chat shown, or, said since a New chat was asked for, in that one's.
  private func comeBack(_ sent: [OnWay], sentAs: String? = nil) {
    let own = begun.isEmpty ? [] : sent.filter { $0.ahead == 0 }
    for sent in own { keep(sent, in: place(of: conversation), sentAs: sentAs) }
    if !own.isEmpty { error = VoiceWords.moved(conversation.flatMap { title(of: $0) }, why: error) }
    backInBox(begun.isEmpty ? sent : sent.filter { $0.ahead > 0 }, sentAs: sentAs)
  }

  /// Words KOS did not run, back in the box in sight: ahead of what the owner has typed since, never in place of it.
  private func backInBox(_ sent: [OnWay], sentAs: String? = nil) {
    if sent.count == 1, let was = sent[0].edit, editAgain(sent[0], as: was) { return }
    // A message is being edited in it: they are with the draft that waits for that.
    if editing != nil {
      for sent in sent.reversed() { keep(sent, in: aside, sentAs: sentAs) }
      return
    }
    for sent in sent.reversed() { boxMoved(.wentBack(sentAs ?? sent.key, nil)) }
    for sent in sent where sent.boxed {
      var given = givenBack
      putting = sent.mark != nil && !sent.edited
      let mine = about
      draft = given.put(words(sent.words, about: sent.quote, beside: mine), sent.n, in: draft)
      putting = false
      givenBack = given
      about = mine ?? sent.quote
      heldByMute = false
      if let mark = sent.mark { heardInBox.add(sent.words, mark) }
    }
  }

  /// One message is no longer on its way: the latest of those words, where they were said twice; one from here before
  /// another device's, and a heard one before a typed one, so that none given back loses its mark.
  @discardableResult
  private func noLongerSending(_ key: String?) -> OnWay? {
    let those = onWay.indices.filter { onWay[$0].key == key }
    guard let at = those.last(where: { onWay[$0].mine && onWay[$0].mark != nil }) ?? those.last(where: { onWay[$0].mine }) ?? those.last else { return nil }
    return onWay.remove(at: at)
  }

  /// The last press of Stop is answered, or what it was for is gone.
  private func stopOver() {
    stopPressed = nil
    stopLate = false
  }

  // MARK: As drawn

  /// A KOS is on the line.
  public var online: Bool { link == .connected }

  /// The chat can be talked to: a KOS on the line that answers this window.
  public var usable: Bool { online && !silent }

  /// Nothing is said here, on its way or waiting: the empty chat stands in the thread.
  public var blank: Bool { items.isEmpty && foot == nil && asks.isEmpty && consent == nil }

  /// The things to ask are offered: KOS can take one now, and this is a chat with KOS, not a project's or a blob's.
  /// One the list does not hold may be either, unless it was just made here.
  /// Before KOS has shown the chat it is not known to be empty; paused on this Mac, KOS sees no window to be asked about.
  public var asksOffered: Bool {
    let withKOS = chats.first { $0.id == conversation }.map { ($0.place ?? .kos) == .kos } ?? (conversation == nil || conversation == madeHere)
    return blank && unsettled.isEmpty && read && !pausedHere && withKOS && ChatEmpty.row(headState.link).asks
  }

  /// A story's lines, cut where KOS cut them, whatever sign follows.
  nonisolated private static func told(_ story: String) -> [String] {
    story.unicodeScalars.split(separator: "\n", omittingEmptySubsequences: false).map { String($0) }
  }

  /// A story as the thread draws it: the steps so far, and what KOS is saying, its paragraphs as they were said.
  nonisolated static func read(_ story: String) -> (steps: [TurnStep], words: String) {
    // A KOS that sends only the end of a long story starts it with "…": its first line is then a fragment, left out
    // where more follows.
    let all = told(story)
    var steps: [TurnStep] = []
    var words: [String] = []
    for line in story.hasPrefix("…") && all.count > 1 ? all.dropFirst() : all[...] {
      guard TurnSteps.isStep(line) else {
        words.append(line)
        continue
      }
      steps.append(TurnSteps.read(line: line))
      // What is said after a step is another paragraph than what was said before it.
      words.append("")
    }
    return (steps, words.joined(separator: "\n").trimmingCharacters(in: .whitespacesAndNewlines))
  }

  /// An approval or a session ask is up: the running turn is held on the owner, and its foot says so with no dots and no clock.
  public var waitingOnOwner: Bool { !asks.isEmpty || consent != nil || waiting != nil }

  /// The owner took the Mac over from this chat's turn: it waits for them to hand it back.
  public var heldByOwner: Bool { held || session == .paused }

  /// Something of this chat's is going: a turn, a session, or an ask for one.
  public var busy: Bool { working || session != nil || consent != nil }

  /// Something Stop would end: what is going, or a session the owner holds with no turn running.
  public var stoppable: Bool { busy || heldByOwner }

  /// Stop was pressed and what was going has not ended yet.
  public var stopping: Bool { stopPressed != nil && stoppable }

  /// The button is down: pressed, and not yet so late that it can be pressed again.
  public var stopDown: Bool { stopping && !stopLate }

  /// Stop was pressed for this chat, in its box or on the bar, the menu or the key: said now, as KOS is told and
  /// whatever it takes to answer. Whoever tells KOS calls this (the Mac's `ChatController.tellStop`).
  public func stopTold() {
    letGo()
    guard stoppable else { return }
    let pressed = Date()
    stopPressed = pressed
    stopLate = false
    stopWait?.cancel()
    let wait = stopLateAfter
    stopWait = Task { [weak self] in
      try? await Task.sleep(nanoseconds: UInt64(wait * 1_000_000_000))
      guard !Task.isCancelled, let self, self.stopPressed == pressed else { return }
      self.stopLate = true
    }
  }

  /// How the foot stands: it counts the turn's time, or is its words alone, waiting on the owner or stopped by them, or stands still, KOS out of reach.
  public var footLine: WorkingLine.State { WorkingLine.state(link: headLink, waiting: waitingOnOwner || heldByOwner, stopping: stopping) }

  /// What the running turn's foot says, for as long as it runs, whatever came last; nil once it ends, and while the
  /// card of what waits on the owner says it. Never the step, which the steps' chip says.
  public var foot: String? {
    guard working || heldByOwner || consent != nil else { return nil }
    if stopping { return stopLate ? "Stopping, no answer from KOS yet" : "Stopping" }
    if heldByOwner { return "Paused, you have control" }
    let last = story.map(Self.told)?.last { !$0.trimmingCharacters(in: .whitespaces).isEmpty }
    return TurnSteps.foot(step: stepAtWork != nil, words: last.map { !TurnSteps.isStep($0) } ?? false, waiting: waitingOnOwner, card: !asks.isEmpty || consent != nil)
  }

  /// The latest step at work, for what has no chip to say it on: the menu bar.
  public var stepAtWork: String? { stories.last?.steps.last { $0.state == .running }?.summary }

  /// Which of the chat's steps the owner opened, by their story's id or their line's.
  public let opened = OpenSteps()
  /// The id of each line, its own for as long as the chat is shown, wherever it stands.
  private var lineIds: [Int] = []
  /// Some line of the chat as it was is in it still: what is new is what came since.
  private var goesOn = false
  private var lastId = 0
  /// Stories that left with their steps open, until the chat has those as lines: they may come after it left.
  private var parted: [Story] = []

  private func newId() -> Int {
    lastId += 1
    return lastId
  }

  /// What an item's steps are opened by.
  func steps(of item: Item) -> Int? {
    switch item {
    case .story(_, let story): return story.id
    case .line(let at, .steps, _, _): return lineIds.indices.contains(at) ? lineIds[at] : nil
    default: return nil
    }
  }

  /// Gives each line shown the id it had, by the words, time and message id of what `was`, and one of its own to each that is new.
  private func number(after was: [(line: Line, time: Date?, mid: String?)]) {
    let now = zip(lines, zip(times, mids)).map { (line: $0, time: $1.0, mid: $1.1) }
    let changed = now.difference(from: was) { $0.line.begins(as: $1.line) && $0.time == $1.time && $0.mid == $1.mid }
    let new = Set(changed.insertions.map(\.offset)), gone = Set(changed.removals.map(\.offset))
    var kept = lineIds.indices.filter { !gone.contains($0) }.map { lineIds[$0] }[...]
    goesOn = was.isEmpty || !kept.isEmpty
    lineIds = lines.indices.map { new.contains($0) ? newId() : kept.popFirst() ?? newId() }
  }

  /// Opens the steps the chat has now for each story that left open: those that came since it began, after its words
  /// and before another turn's.
  private func carry() {
    let begins = { (story: Story) in story.key.flatMap { key in self.lines.indices.last { Self.key($0, in: self.lines, self.mids) == key } } }
    parted.removeAll { story in
      let from = begins(story)
      guard from != nil || goesOn else { return false }
      let end = stories.compactMap(begins).filter { $0 > from ?? -1 }.min() ?? lines.endIndex
      let its = lines.indices.filter { at in
        guard case .steps = lines[at] else { return false }
        return at > from ?? -1 && at < end && lineIds[at] > story.id
      }
      its.forEach { opened.open(lineIds[$0]) }
      return !its.isEmpty
    }
    opened.keep(Set(lineIds + stories.map(\.id)))
  }

  /// One thing in the thread, in the order it is drawn: a line with when it was said, the day or pause over the line
  /// of the same place, a notice, words on their way, a turn's story.
  public enum Item: Equatable, Identifiable {
    /// `named`: what KOS calls the owner's line, which is that line's wherever it comes to stand.
    case line(Int, Line, Date?, named: ChatRewind.Line?)
    case mark(Int, ChatTimes.Mark)
    case notice(Int, Notice)
    /// By its place among all that went, which is no other's: never where it stands among those still on their way.
    case sending(Int, String, queued: Bool)
    case story(Int, Story)

    public var id: String {
      switch self {
      case .line(_, _, _, let line?): return "y\(line.number) \(line.at ?? 0)"
      case .line(let i, _, _, nil): return "l\(i)"
      case .mark(let i, _): return "m\(i)"
      case .notice(let i, _): return "n\(i)"
      case .sending(let i, _, _): return "s\(i)"
      case .story(let i, _): return "t\(i)"
      }
    }
  }

  /// The chat's words and the words still on their way, with each turn's story and each notice after the exchange it is about.
  public var items: [Item] {
    var out: [Item] = []
    var yours = 0
    var placed = Set<Int>()
    var told = Set<Int>()
    // Said again, a message stands at the end, on its way, and what it takes the place of does not.
    let cut = onWay.compactMap { $0.over.flatMap(spot) }.min()
    let lines = self.lines[..<(cut ?? self.lines.endIndex)]
    let last = cut == nil ? Int.max : lines.filter(\.isOwner).count
    let words = lines.indices.compactMap { Self.key($0, in: self.lines, mids) } + onWay.map(\.key)
    // A story goes after the exchange its words began, or after the latest when they are not there.
    let anchors = stories.map { story in story.key.flatMap { words.lastIndex(of: $0) }.map { $0 + 1 } ?? words.count }
    let place = { (upTo: Int) in
      for (i, story) in self.stories.enumerated() where anchors[i] <= upTo && !told.contains(i) {
        out.append(.story(i, story))
        told.insert(i)
      }
      for (i, notice) in self.notices.enumerated() where notice.after <= min(upTo, last) && !placed.contains(i) {
        out.append(.notice(i, notice))
        placed.insert(i)
      }
    }
    let marks = ChatTimes.marks(times)
    for (i, line) in lines.enumerated() {
      if case .you = line {
        place(yours)
        yours += 1
      }
      if let mark = marks[i] { out.append(.mark(i, mark)) }
      out.append(.line(i, line, times[i], named: named.indices.contains(i) ? named[i] : nil))
    }
    for sent in onWay {
      place(yours)
      yours += 1
      out.append(.sending(sent.n, sent.words, queued: sent.queued))
    }
    place(Int.max)
    return out
  }

  // MARK: A message's menu

  /// A message of the owner's in the box, to be said again in other words, or one that waited, taken back.
  public struct Editing: Equatable, Sendable {
    /// Where the chat has it; nil for one that waited, which it never had.
    let line: ChatRewind.Line?
    let words: String
    /// The names of the files that go with it, from KOS's own copy.
    public var files: [String] = []
    /// It was asked for in a new chat.
    var new = false
    /// How one that waited was said, to wait again as it was.
    var mark: HeardMark?
    var edited = false
    /// The selection it was sent with.
    public internal(set) var quote: Quote?
    /// Sent and refused, its place among the messages that went.
    var back: Int?
  }
  @Published public private(set) var editing: Editing?
  /// How many times a press elsewhere in the chat gave the keys back to the box.
  @Published public private(set) var toBox = 0
  /// Where the draft that was in the box waits, its files with it, while a message is edited there.
  private var aside: String { "\(source) edit" }

  /// What a message's menu goes by: how the message stands, whether its words may be said again here, what they are
  /// and when they were said.
  struct Message {
    let state: MessageMenu.State
    let own: Bool
    let words: String
    let time: Date?
  }

  /// Where among those on their way the one an item is stands now, if it is still there.
  private func waiting(_ item: Item) -> Int? {
    guard case .sending(let n, _, _) = item else { return nil }
    return onWay.firstIndex { $0.n == n }
  }

  /// The message an item is; nil for one that is none, or is there no more: a menu may be open on it longer than it stands.
  func message(_ item: Item) -> Message? {
    // One at a time is said again, by a KOS that knows how and is there to hear it.
    let says = usable && rewinds && editing == nil
    switch item {
    case .line(let was, .you(let words, _, _), let time, let line):
      guard let at = line == nil ? was : spot(of: line!) else { return nil }
      let state = MessageMenu.state(later: lines.lastIndex(where: \.isOwner) != at, busy: stoppable || waitingOnOwner || !onWay.isEmpty || !begun.isEmpty)
      return Message(state: state, own: says && line != nil, words: words, time: time)
    case .line(_, .kos(let words), let time, _):
      return Message(state: .kos, own: false, words: words, time: time)
    case .notice(_, let notice) where !notice.waiting:
      return Message(state: .kos, own: false, words: notice.text, time: nil)
    case .sending(_, let words, _):
      guard let sent = waiting(item).map({ onWay[$0] }) else { return nil }
      // The files of one that waits are KOS's by now.
      return Message(state: sent.queued ? .queued : .working, own: says && sent.mine && sent.id != nil && sent.ahead == 0 && sent.files.isEmpty, words: words, time: sent.at)
    default: return nil
    }
  }

  /// Where in the thread the message KOS names so stands.
  private func spot(of line: ChatRewind.Line) -> Int? { named.firstIndex(of: line) }

  /// It is in the chat no more, as when folded away. One above the first line shown is there still: a device has the
  /// end of a long chat only.
  private func gone(_ line: ChatRewind.Line) -> Bool {
    spot(of: line) == nil && line.number >= named.lazy.compactMap { $0?.number }.first ?? 0
  }

  /// Edit pressed, or Edit in new chat: the message's words are in the box and the draft waits aside. One that waits
  /// behind a turn is asked back from KOS first.
  func edit(_ item: Item) {
    guard let message = self.message(item), message.own else { return }
    switch item {
    case .sending:
      if message.state == .queued { takeBack(item, for: .edit) }
    case .line(_, .you(let words, let files, _), _, let line?):
      guard message.state != .working else { return }
      error = nil
      hint = nil
      // What was being said is the draft's.
      heardNow()
      putAway(at: aside)
      editing = Editing(line: line, words: words, files: files, new: message.state == .earlier)
      draft = words
      focusBox()
    default: break
    }
  }

  /// Drop pressed on one that waits behind a turn: gone once KOS says it will not run it.
  func drop(_ item: Item) {
    guard let message = self.message(item), message.own, message.state == .queued else { return }
    takeBack(item, for: .drop)
  }

  private func takeBack(_ item: Item, for entry: MessageMenu.Entry) {
    guard let conversation, let at = waiting(item), let id = onWay[at].id else { return }
    onWay[at].takenBack = entry
    // KOS may be rid of it before it says so.
    saveWords()
    unqueue(conversation, id)
  }

  /// One the owner dropped that KOS will not run: gone.
  private func letGoOf(_ id: String) -> Bool {
    let was = onWay.count + left.count
    onWay.removeAll { $0.id == id && $0.takenBack == .drop }
    left.removeAll { $0.sent.id == id && $0.sent.takenBack == .drop }
    return onWay.count + left.count < was
  }

  /// This is the message being edited in the box.
  func edits(_ item: Item) -> Bool {
    guard let line = editing?.line, case .line(_, _, _, let its) = item else { return false }
    return its == line
  }

  /// Retry pressed on the owner's last message.
  func retry(_ item: Item) {
    guard let message = self.message(item), message.own, message.state == .last, case .line(_, .you(let words, let files, _), _, let line?) = item else { return }
    sayAgain(line, words: words, text: nil, files: files, new: false)
  }

  /// The × over the box: the draft is back in it, and the message was never touched. One that waited goes back to wait as
  /// it was, or with KOS out of reach stays in the box, ahead of the draft.
  public func stopEditing() {
    let was = editing
    endEditing(keeping: false)
    guard let was, was.line == nil else { return }
    if usable {
      say(was.words, files: [], about: was.quote, said: was.mark.map(Said.kept) ?? .typed, edited: was.edited, again: true)
    } else {
      backInBox([OnWay(words: was.words, mark: was.mark, edited: was.edited, quote: was.quote, n: nextPlace())])
    }
  }

  private var emptied: Bool { draft.allSatisfy(\.isWhitespace) }

  /// The box is a draft's again. `keeping`: words the owner changed stay in it, as when their chat is left, and so do
  /// those of one that waited, which are nowhere else, as it was if the box was emptied.
  /// `unchanged`: also those as they were.
  private func endEditing(keeping: Bool, unchanged: Bool = false) {
    guard let was = editing else { return }
    if keeping, was.line == nil, emptied { draft = was.words }
    editing = nil
    if !keeping || (!unchanged && was.line != nil && draft == was.words) { draft = "" } else if let quote = was.quote { about = quote }
    takeOut(at: aside)
  }

  /// What is being edited goes to a new chat: asked for so, or another message of the owner's came after it since, which
  /// saying it again in its place would drop.
  public var editsInNewChat: Bool {
    guard let editing, let line = editing.line else { return false }
    return editing.new || !onWay.isEmpty || spot(of: line).map { $0 != lines.lastIndex(where: \.isOwner) } ?? true
  }

  /// Sending the edit drops this: the message, and all that follows it.
  public func replaces(_ item: Item) -> Bool {
    guard let editing, !editsInNewChat, let from = editing.line.flatMap(spot) else { return false }
    switch item {
    case .line(let at, _, _, _): return at >= from
    case .mark(let at, _): return at > from
    case .notice(_, let notice): return notice.after > lines[..<from].filter(\.isOwner).count
    case .sending, .story: return false
    }
  }

  private func sendEdit() {
    let words = draft.trimmingCharacters(in: .whitespacesAndNewlines)
    guard let editing, !words.isEmpty || !editing.files.isEmpty else { return }
    let new = editsInNewChat, said = heardInBox.mark.map(Said.kept) ?? .typed, typed = draftTyped
    endEditing(keeping: false)
    guard let line = editing.line else { return say(words, files: [], about: editing.quote, said: said, edited: typed) }
    sayAgain(line, words: words, text: words, files: editing.files, new: new, said: said, edited: typed)
    onWay[onWay.count - 1].edit = (editing, left: draft)
  }

  /// An edit KOS refused is in the box as it was, unless the owner has touched that since or its message is gone.
  private func editAgain(_ sent: OnWay, as was: (Editing, left: String)) -> Bool {
    guard editing == nil, sent.boxed, draft == was.left, let line = was.0.line, !gone(line) else { return false }
    var again = was.0
    again.back = sent.n
    putBack(sent, as: again)
    return true
  }

  /// A message that is no longer KOS's, in the box as an edit: kept as words given back are, as they may be nowhere else.
  private func putBack(_ sent: OnWay, as edit: Editing) {
    // What was being said is the draft's.
    heardNow()
    putAway(at: aside)
    editing = edit
    var given = GivenBack()
    putting = sent.mark != nil && !sent.edited
    draft = given.put(sent.words, sent.n, in: "")
    putting = false
    givenBack = given
    if let mark = sent.mark { heardInBox.add(sent.words, mark) }
  }

  /// It is on its way from the press, in place of what it replaces, until the chat has it or KOS refuses.
  private func sayAgain(_ line: ChatRewind.Line, words: String, text: String?, files: [String], new: Bool, said: Said = .typed, edited: Bool = false) {
    guard let conversation else { return }
    error = nil
    hint = nil
    let id = UUID().uuidString.lowercased()
    onWay.append(OnWay(words: words, id: id, files: files, mine: true, mark: said.mark, edited: edited, over: new ? nil : line, inThread: text == nil, n: nextPlace()))
    working = true
    rewind(ChatRewind(chat: conversation, line: line, text: text, new: new, said: said, mid: id))
  }

  /// KOS on a message the owner took back: theirs again, in the box, or its own by now, and then nothing moves.
  func unqueued(_ id: String, in chat: String, taken: Bool, words: String?) {
    let at = onWay.firstIndex { $0.id == id && $0.mine }
    guard taken else {
      if let at { (onWay[at].queued, onWay[at].takenBack) = (false, nil) }
      if let at = left.firstIndex(where: { $0.sent.id == id }) { left[at].sent.takenBack = nil }
      if chat == conversation { error = MessageSaid.Words.started }
      return
    }
    defer { if !toldRunning, stories.isEmpty, owed.isEmpty, takenKey.map(onTheGo) != true { working = false } }
    if letGoOf(id) { return saveWords() }
    if let at {
      var sent = onWay.remove(at: at)
      sent.edited = sent.edited || (words != nil && words != sent.words)
      sent = sent.reading(words)
      // A New chat was asked for since: the box in sight is that one's.
      if !begun.isEmpty, sent.ahead == 0 {
        error = VoiceWords.moved(conversation.flatMap { title(of: $0) }, why: error)
        return keep(sent, in: place(of: conversation))
      }
      // Another is in the box by now: these are with the draft.
      if editing == nil {
        putBack(sent, as: Editing(line: nil, words: sent.words, mark: sent.mark, edited: sent.edited, quote: sent.quote))
      } else {
        backInBox([sent])
      }
      focusBox()
    } else if let at = left.firstIndex(where: { $0.sent.id == id }) {
      let (place, sent) = left.remove(at: at)
      if place == self.place { backInBox([sent.reading(words)]) } else { keep(sent.reading(words), in: place) }
    } else if let words, !lapsed.contains(where: { $0.sent.id == id }) {
      // Not known here any more, as after a relaunch: heard or not is not known either, so they are taken for heard.
      let sent = OnWay(words: words, mark: HeardMark(duringSession: true), n: nextPlace())
      if chat == conversation { backInBox([sent]) } else { keep(sent, in: place(of: chat)) }
    }
  }

  /// The box has the keys, whichever press took them.
  func focusBox() { toBox += 1 }
}

extension CollectionDifference.Change {
  /// Where in its collection it stood, or stands.
  fileprivate var offset: Int {
    switch self {
    case .insert(let at, _, _), .remove(let at, _, _): at
    }
  }
}
