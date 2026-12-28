import DeviceCore
import Foundation
import Testing

@testable import DeviceKit

/// Messages known by the ids they went with: nothing is said of one until KOS says how it stands, its own words are
/// told from others that read the same, and it is kept over a relaunch.
@MainActor
@Suite("Messages by their ids")
struct MessageIdsTests {
  @MainActor
  private final class Rig {
    let model = ChatModel()
    var sent: [(words: String, id: String?)] = []
    var asked: [[String]] = []
    var moves: [ChatModel.BoxMove] = []

    init(_ store: WordStore? = nil, source: String = "one") {
      model.source = source
      model.link = .connected
      if let store { model.keepWords(in: store) }
      model.send = { [unowned self] words, _, _, id in sent.append((words, id)) }
      model.askStanding = { [unowned self] in asked.append($0) }
      model.boxMoved = { [unowned self] in moves.append($0) }
    }

    /// The chat with the owner's lines, each with its id.
    func show(_ chat: String? = "a", _ lines: [(String, String?)] = [], ids: Bool = true, answered: Bool = false) {
      let all = lines.map { ChatModel.Line.you($0.0, files: []) } + (answered ? [.kos("Done.")] : [])
      model.show(conversation: chat, title: "T", lines: all, mids: lines.map(\.1), takesChat: true, ids: ids)
    }

    func say(_ words: String, files: [String] = []) -> String {
      model.say(words, files: files)
      return sent.last?.id ?? "none"
    }

    func status(_ id: String, _ words: String, taken: Bool = false, story: String?? = nil, error: String? = nil, back: Bool = false, chat: String? = "a") {
      model.status(taken: taken, story: story, error: error, said: words, mid: id, conversation: chat, back: back)
    }
  }

  @MainActor
  private final class Disk {
    var data: Data?
    var locked = false, full = false
    var store: WordStore {
      WordStore(
        read: { if self.locked { throw CocoaError(.fileReadNoPermission) }; return self.data },
        write: { if self.full, $0 != nil { throw CocoaError(.fileWriteOutOfSpace) }; self.data = $0 })
    }
    var text: String { data.map { String(decoding: $0, as: UTF8.self) } ?? "" }
  }

  @Test func anIdGoesOnlyToAKOSThatKnowsThem() {
    let rig = Rig()
    rig.show(ids: false)
    rig.model.say("old")
    #expect(rig.sent.last?.id == nil)
    #expect(rig.model.giveBack().isEmpty && rig.model.draft == "old")
    rig.show()
    let id = rig.say("new")
    #expect(UUID(uuidString: id) != nil && id == id.lowercased())
  }

  /// Cut at each moment, KOS then saying how it stands: the words are in one place, and there once.
  @Test func aLineCutSaysNothingUntilKOSDoes() {
    let ways: [(name: String, cut: (Rig, String) -> Void, stands: ChatStanding?, way: [String], box: String, error: String?)] = [
      ("before KOS had it", { _, _ in }, nil, [], "basil", MessageSaid.Words.unsent),
      ("as it took it", { _, _ in }, .init("waiting", chat: "a"), ["basil"], "", nil),
      ("taken, then lost", { $0.status($1, "basil", taken: true) }, nil, [], "basil", MessageSaid.Words.unsent),
      ("queued", { $0.status($1, "basil", taken: true); $0.status($1, "basil", story: MessageSaid.queuedStory) }, .init("waiting", chat: "a"), ["basil"], "", nil),
      ("queued too long", { $0.status($1, "basil", taken: true) }, .init("notrun", chat: "a", why: "Not run."), [], "basil", "Not run."),
      ("begun", { $0.status($1, "basil", taken: true); $0.status($1, "basil", story: "› Look") }, .init("running", chat: "a"), ["basil"], "", nil),
      ("begun, and KOS restarted", { $0.status($1, "basil", taken: true); $0.status($1, "basil", story: "› Look") }, .init("failed", chat: "a", why: "KOS restarted."), [], "", "KOS restarted."),
      ("dropped from the queue", { $0.status($1, "basil", taken: true) }, .init("dropped", chat: "a"), [], "", nil),
    ]
    for way in ways {
      let rig = Rig()
      rig.show()
      let id = rig.say("basil")
      way.cut(rig, id)
      rig.model.link = .offline("gone")
      rig.model.giveBack()
      #expect(rig.model.sending == ["basil"] && rig.model.draft.isEmpty && rig.model.error == nil, "\(way.name), the line out")
      rig.model.link = .connected
      #expect(rig.model.toAsk == [id], "\(way.name)")
      rig.model.stand([id], way.stands.map { [id: $0] } ?? [:])
      #expect(rig.model.sending == way.way && rig.model.draft == way.box && rig.model.error == way.error, "\(way.name)")
      #expect(rig.sent.count == 1, "\(way.name): nothing goes by itself")
    }
  }

  @Test func oneGivenBackThatKOSHadAfterAllLeavesTheBox() {
    let rig = Rig()
    rig.show()
    let id = rig.say("basil")
    rig.model.stand([id], [:])
    #expect(rig.model.draft == "basil")
    rig.show("a", [("basil", id)])
    #expect(rig.model.draft.isEmpty && rig.model.error == nil && rig.model.sending.isEmpty)
  }

  @Test func ofTwoThatReadTheSameEachIsItsOwn() {
    let rig = Rig()
    rig.show("a", [("yes", nil)])
    let one = rig.say("yes"), two = rig.say("yes")
    rig.status(two, "yes", taken: true)
    rig.show("a", [("yes", nil), ("yes", two)])
    #expect(rig.model.sentKeys == [one] && rig.model.sending == ["yes"])
    rig.model.stand([one, two], [two: .init("answered", chat: "a")])
    #expect(rig.model.sending.isEmpty && rig.model.draft == "yes")
  }

  @Test func ofTwoPhotosWithNoWordsEachKeepsItsOwn() {
    let rig = Rig()
    rig.show()
    let one = rig.say("", files: ["a.jpg"]), two = rig.say("", files: ["b.jpg"])
    #expect(rig.model.files(of: one) == ["a.jpg"] && rig.model.files(onWay: 1) == ["b.jpg"])
    rig.show("a", [("", one)])
    #expect(rig.model.files(onWay: 0) == ["b.jpg"])
    rig.model.stand([two], [:])
    #expect(rig.moves.last == .wentBack(two, nil) && rig.model.sending.isEmpty)
  }

  /// A turn that failed: KOS says why, and the message is where it says, not the box.
  @Test func aFailedTurnIsAskedAboutAndGivesNoWordsBack() {
    let rig = Rig()
    rig.show()
    let id = rig.say("basil")
    rig.status(id, "basil", taken: true)
    rig.status(id, "basil", story: "› Look")
    rig.status(id, "basil", error: "No credit left.")
    #expect(rig.model.error == "No credit left." && rig.model.draft.isEmpty && !rig.model.working && rig.asked == [[id]])
    rig.model.stand([id], [id: .init("failed", chat: "a", why: "No credit left.")])
    rig.show("a", [("basil", id)])
    #expect(rig.model.sending.isEmpty && rig.model.draft.isEmpty && !rig.model.working)
    // Given back by name, they are the owner's.
    let next = rig.say("mint")
    rig.status(next, "mint", error: "Stopped.", back: true)
    #expect(rig.model.draft == "mint" && rig.model.sending.isEmpty)
  }

  @Test func aTurnARestartCutIsSaidOnceByTheChat() {
    let rig = Rig()
    rig.show()
    let id = rig.say("basil")
    rig.show("a", [("basil", id)], answered: true)
    rig.model.stand([id], [id: .init("failed", chat: "a", why: "KOS restarted.")])
    #expect(rig.model.error == nil && rig.model.draft.isEmpty)
  }

  @Test func aNewChatNotMadeGivesItsBoxBack() {
    let rig = Rig()
    rig.show()
    let new = rig.say("/new")
    rig.model.draft = "Mine"
    rig.model.giveBack()
    #expect(rig.model.toAsk == [new] && rig.model.error == nil)
    rig.model.stand([new], [:])
    #expect(rig.model.draft == "Mine" && rig.model.error == MessageSaid.Words.unsent && rig.model.toAsk.isEmpty)
    #expect(rig.model.target == .chat("a"))
  }

  @Test func theAppClosedKeepsWhatKOSMayNotHave() {
    let disk = Disk()
    let rig = Rig(disk.store)
    rig.show()
    let id = rig.say("basil")
    #expect(disk.text.contains("basil"))
    let next = Rig(disk.store)
    #expect(next.model.toAsk == [id])
    next.show()
    #expect(next.model.sending == ["basil"] && next.model.draft.isEmpty)
    next.model.stand([id], [:])
    #expect(next.model.draft == "basil" && next.model.error == MessageSaid.Words.unsent)
    // In the box, given back, and typed on: closed again, it is there again.
    next.model.draft = "basil and mint"
    next.model.saveWords()
    let last = Rig(disk.store)
    last.show()
    #expect(last.model.draft == "basil and mint" && last.model.sending.isEmpty && last.model.toAsk.isEmpty)
    _ = last.model.sendDraft()
    last.show("a", [("basil and mint", last.sent[0].id)])
    #expect(disk.data == nil)
  }

  @Test func theAppClosedAndKOSHadIt() {
    let disk = Disk()
    let rig = Rig(disk.store)
    rig.show()
    let id = rig.say("basil")
    let next = Rig(disk.store)
    next.show("a", [("basil", id)], answered: true)
    #expect(next.model.sending.isEmpty && next.model.draft.isEmpty && !next.model.working && disk.data == nil)
  }

  @Test func aSecretIsNeverWritten() {
    let disk = Disk()
    let rig = Rig(disk.store)
    rig.show()
    let id = rig.say("password: hunter2")
    #expect(disk.data == nil)
    rig.model.stand([id], [:])
    #expect(rig.model.draft == "password: hunter2" && disk.data == nil)
  }

  @Test func whatIsTypedIsWrittenAtAPauseAndNeverTheStartOfASecret() async throws {
    let disk = Disk()
    let rig = Rig(disk.store)
    rig.model.typingPause = .milliseconds(20)
    rig.show()
    rig.model.stand([rig.say("basil")], [:])
    rig.model.draft = "basil and mint"
    #expect(!disk.text.contains("mint"))
    for _ in 0..<200 where !disk.text.contains("mint") { try await Task.sleep(for: .milliseconds(10)) }
    #expect(disk.text.contains("basil and mint"))
    rig.model.draft = "basil and mint 4242 4242"
    rig.model.saveWords()
    #expect(disk.data == nil, "nor as it was before that")
    rig.model.draft = "basil and mint 4242 4242 today"
    rig.model.saveWords()
    #expect(disk.text.contains("4242 today"))
    rig.model.draft = "basil and mint 4242 4242 4242 4242"
    #expect(disk.data == nil)
  }

  @Test func keptWordsEnd() throws {
    let now = Date()
    let message = { (id: String, age: TimeInterval, words: String) in
      KeptWords.Message(place: "one a", id: id, words: words, mark: nil, edited: false, at: now.addingTimeInterval(-age), files: false)
    }
    let week = KeptWords.keptFor
    let written = { (all: [KeptWords.Message]) in KeptWords(messages: all).written(now: now).messages.map(\.id) }
    #expect(written([message("old", week + 1, "a"), message("new", week - 1, "b")]) == ["new"])
    #expect(written((0..<60).map { message("\($0)", Double(100 - $0), "a") }).count == KeptWords.mostMessages)
    let long = String(repeating: "a ", count: KeptWords.mostCharacters / 3)
    #expect(written([message("a", 9, long)]).isEmpty, "longer than words are kept")
    let most = (0..<12).map { message("\($0)", Double(20 - $0), String(repeating: "a ", count: $0 == 0 ? 10 : 9_500)) }
    #expect(written(most) == (0..<12).filter { $0 != 1 }.map(String.init), "one that does not fit is left out alone")
    // Past a week they are not there again either.
    let disk = Disk()
    disk.data = try JSONEncoder().encode(KeptWords(messages: [message("old", week + 1, "a")]))
    #expect(Rig(disk.store).model.toAsk.isEmpty && disk.data == nil)
  }

  @Test func aStoreThatIsFullOrLockedLosesNoWords() throws {
    let disk = Disk()
    let rig = Rig(disk.store)
    rig.show()
    let id = rig.say("basil")
    disk.locked = true
    let next = Rig(disk.store)
    next.show()
    let other = next.say("mint")
    #expect(next.model.toAsk == [other] && disk.text.contains("basil") && !disk.text.contains("mint"))
    disk.locked = false
    next.model.readWords()
    #expect(Set(next.model.toAsk) == [id, other] && disk.text.contains("basil") && disk.text.contains("mint"))
    // Full: what was there before does not stay in its place.
    disk.full = true
    _ = next.say("thyme")
    #expect(disk.data == nil)
    disk.full = false
    next.model.saveWords()
    #expect(["basil", "mint", "thyme"].allSatisfy(disk.text.contains))
  }

  @Test func theFileIsTheOwnersAloneAndInNoBackup() throws {
    let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: folder) }
    let store = WordStore.file(in: folder)
    #expect(try store.read() == nil)
    try store.write(nil)
    try store.write(Data("a".utf8))
    #expect(try store.read() == Data("a".utf8))
    #expect(try URL(fileURLWithPath: folder.path).resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup == true)
    #expect(try FileManager.default.attributesOfItem(atPath: folder.path)[.posixPermissions] as? Int == 0o700)
    try store.write(nil)
    #expect(try store.read() == nil)
  }

  @Test func aPhotoNotKeptIsSaid() {
    let disk = Disk()
    let rig = Rig(disk.store)
    rig.show()
    let id = rig.say("", files: ["a.jpg"])
    let next = Rig(disk.store)
    next.show()
    #expect(next.model.toAsk == [id])
    next.model.stand([id], [:])
    #expect(next.model.error == MessageSaid.Words.files)
  }

  /// The same address answered by another key is another KOS: what was written for the first is not for it.
  @Test func onlyTheSameKOSPairedAgainHasTheWords() {
    let pairing = { (id: String, key: String) in Pairing(deviceId: id, address: "https://kos.example.ts.net", hostKey: key, deviceKey: Data(), name: "Mac") }
    for (was, now, moves) in [("k", "k", true), ("k", "other", false), ("", "", false)] {
      let disk = Disk()
      let rig = Rig(disk.store)
      rig.show()
      let id = rig.say("basil")
      rig.model.reset()
      rig.model.source = "two"
      rig.model.paired(with: pairing("two", now), replacing: [pairing("one", was)])
      #expect(rig.model.toAsk == (moves ? [id] : []) && (disk.data != nil) == moves, "\(was) then \(now)")
      rig.model.keepWords(onlyFor: ["three"])
      #expect(disk.data == nil)
    }
  }

  @Test func aNewChatsBoxIsTheChatsAsAnotherKOSIsChosen() {
    let rig = Rig()
    rig.show()
    rig.model.draft = "first"
    _ = rig.say("/new")
    rig.model.draft = "for the new one"
    rig.model.reset()
    rig.model.source = "two"
    rig.show("b")
    #expect(rig.model.draft.isEmpty)
    rig.model.reset()
    rig.model.source = "one"
    rig.show()
    #expect(rig.model.draft.contains("first") && rig.model.draft.contains("for the new one"))
  }

  /// The line out as its turn failed: the chat has the message, and KOS is asked what became of it.
  @Test func aTurnThatFailedWhileTheLineWasOutIsOverAndSaysWhy() {
    let rig = Rig()
    rig.show()
    let id = rig.say("basil")
    rig.status(id, "basil", taken: true)
    rig.status(id, "basil", story: "› Look")
    rig.model.link = .offline("gone")
    rig.model.link = .connected
    rig.show("a", [("basil", id)])
    #expect(!rig.model.working && rig.model.stories.isEmpty)
    #expect(rig.model.toAsk == [id])
    rig.model.stand([id], [id: .init("failed", chat: "a", why: "No credit left.")])
    #expect(rig.model.error == "No credit left." && rig.model.toAsk.isEmpty && rig.model.draft.isEmpty)
  }

  @Test func aTurnThatFailedInAChatSinceLeftSaysWhyByItsName() {
    let rig = Rig()
    rig.show()
    let id = rig.say("basil")
    rig.status(id, "basil", taken: true)
    rig.show("b")
    rig.status(id, "basil", error: "No credit left.")
    #expect(rig.asked == [[id]] && rig.model.error == "T: No credit left.")
    rig.model.stand([id], [id: .init("failed", chat: "a", why: "No credit left.")])
    #expect(rig.model.error == "T: No credit left." && rig.model.draft.isEmpty)
    // Drawn once as its turn ran, it is held here no more: why is said all the same.
    let first = rig.say("mint")
    rig.show("b", [("mint", first)])
    rig.show("a")
    rig.status(first, "mint", error: "It ran out.", chat: "b")
    #expect(rig.model.error == "T: It ran out.")
  }

  /// Nothing is offered to ask over words of the owner's that KOS has not answered for, whichever chat they were for.
  @Test func anEmptyChatOffersNothingWhileWordsAreUnsettled() {
    let rig = Rig()
    rig.model.paired = true
    rig.show(nil)
    #expect(rig.model.asksOffered)
    rig.show()
    let id = rig.say("basil")
    rig.show(nil)
    #expect(rig.model.blank && !rig.model.asksOffered)
    rig.model.stand([id], [id: .init("waiting", chat: "a")])
    #expect(rig.model.asksOffered)
  }

  @Test func aFailureOfOneLeavesTheTurnThatRuns() {
    let rig = Rig()
    rig.model.show(conversation: "a", title: "T", lines: [], takesChat: true, ids: true, running: true)
    let id = rig.say("basil")
    rig.status(id, "basil", error: "No credit left.")
    rig.model.stand([id], [id: .init("failed", chat: "a", why: "No credit left.")])
    #expect(rig.model.working)
  }

  @Test func beforeAChatIsShownAMessageHasAnIdToo() {
    let rig = Rig()
    let id = rig.say("basil", files: ["a.jpg"])
    #expect(UUID(uuidString: id) != nil && rig.model.toAsk == [id])
    // This KOS knows none: they go by their words, and what went with them too.
    rig.show(ids: false)
    #expect(rig.moves.contains(.unnamed(id, "basil")) && rig.model.sentKeys == ["basil"] && rig.model.toAsk.isEmpty)
    rig.model.giveBack()
    #expect(rig.model.draft == "basil")
  }

  /// The Mac turned to another KOS and back: each is asked of its own, and nothing is said of the other's meanwhile.
  @Test func anotherKOSIsNotAskedOfThem() {
    let disk = Disk()
    let rig = Rig(disk.store)
    rig.show()
    let id = rig.say("basil")
    rig.model.reset()
    rig.model.source = "two"
    rig.show("b")
    #expect(rig.model.toAsk.isEmpty && rig.model.draft.isEmpty && rig.model.error == nil)
    #expect(disk.text.contains("basil"))
    rig.model.reset()
    rig.model.source = "one"
    #expect(rig.model.toAsk == [id])
    rig.show()
    #expect(rig.model.sending == ["basil"])
    rig.model.forgetWords(for: "one")
    rig.model.reset()
    #expect(rig.model.toAsk == [id])
    rig.model.forgetWords(for: "one")
    #expect(rig.model.toAsk.isEmpty && disk.data == nil)
  }

  @Test func theIdsGoOverTheWire() throws {
    let send = String(decoding: try ChatEvent.send(text: "hi", to: nil, beside: .none, mid: "m1").frame(), as: UTF8.self)
    #expect(send.contains(#""mid":"m1""#))
    #expect(!String(decoding: try ChatEvent.send(text: "hi", to: nil, beside: .none).frame(), as: UTF8.self).contains("mid"))
    #expect(String(decoding: try ChatEvent.standing(["m1"]).frame(), as: UTF8.self).contains(#""mids":["m1"]"#))
    let rig = Rig()
    let draw = { (method: ChatMethod, params: String) in
      let json = #"{"t":"call","id":3,"method":""# + method.rawValue + #"","params":"# + params + "}"
      guard case .call(let call) = try Inbound.decode(Data(json.utf8)) else { return }
      try ChatCalls.draw(call, as: method, into: rig.model)
    }
    try draw(.show, #"{"chat":"a","title":"T","messages":[],"ids":true,"takesChat":true}"#)
    let id = rig.say("basil")
    try draw(.standing, #"{"asked":["\#(id)"],"standings":{"\#(id)":{"standing":"running","chat":"a"}}}"#)
    #expect(rig.model.waitOver && rig.model.sending == ["basil"])
    try draw(.show, #"{"chat":"a","title":"T","messages":[{"role":"you","text":"basil","mid":"\#(id)"}],"ids":true}"#)
    #expect(rig.model.sending.isEmpty)
  }
}
