import DeviceCore
import Foundation
import Testing

@testable import DeviceKit

extension ChatModel {
  /// The names of the files with the message on its way at `at`, as the thread has them.
  func files(onWay at: Int) -> [String] {
    let sent = items.filter { if case .sending = $0 { true } else { false } }
    return sent.indices.contains(at) ? files(of: sent[at]) : []
  }
}

/// One of the owner's messages said again, in other words or its own: what is offered, what the box does, what goes to
/// KOS, and what stands in the thread until it answers.
@MainActor
@Suite("A message said again")
struct SaidAgainTests {
  @MainActor
  private final class Rig {
    let model = ChatModel()
    var again: [ChatRewind] = []
    var backs: [String] = []
    var sent: [(words: String, id: String?)] = []
    var asked: [[String]] = []
    var moves: [ChatModel.BoxMove] = []

    init() {
      model.source = "one"
      model.link = .connected
      model.rewind = { [unowned self] in again.append($0) }
      model.unqueue = { [unowned self] _, id in backs.append(id) }
      model.send = { [unowned self] words, _, _, id in sent.append((words, id)) }
      model.askStanding = { [unowned self] in asked.append($0) }
      model.boxMoved = { [unowned self] in moves.append($0) }
    }

    static func line(_ n: Int) -> ChatRewind.Line { .init(number: n, at: Double(n) * 1000) }

    /// The owner's words, each answered; the last has `id`.
    func show(_ chat: String = "a", _ words: [String] = ["basil", "mint"], id: String? = nil, rewinds: Bool = true, named: Bool = true, running: Bool = false, files: [String] = []) {
      let lines = words.flatMap { [ChatModel.Line.you($0, files: files), .kos("Done: \($0).")] }
      let lined = running ? Array(lines.dropLast()) : lines
      model.show(
        conversation: chat, title: "T", lines: lined, mids: lined.indices.map { $0 == (words.count - 1) * 2 ? id : nil },
        named: lined.indices.map { named && $0 % 2 == 0 ? Self.line($0 / 2) : nil }, takesChat: true, ids: true, rewinds: rewinds, running: running)
    }

    func item(_ words: String) -> ChatModel.Item {
      model.items.first { model.message($0)?.words == words }!
    }

    func offers(_ words: String, finger: Bool = false) -> [MessageMenu.Entry]? { MessageActs(item(words), in: model, finger: finger)?.entries }

    /// The thread as it reads.
    var thread: [String] { model.items.compactMap { model.message($0)?.words } }
  }

  @Test func whatIsOfferedGoesByHowTheMessageStands() {
    let rig = Rig()
    rig.show()
    #expect(rig.offers("mint") == [.copy, .edit, .retry] && rig.offers("basil") == [.copy, .editNew] && rig.offers("Done: mint.") == [.copy])
    #expect(rig.offers("mint", finger: true) == [.copy, .select, .edit, .retry])
    // A guest's, or one from before lines kept their time.
    rig.show(named: false)
    #expect(rig.offers("mint") == [.copy] && rig.offers("basil") == [.copy])
    // A KOS from before.
    rig.show(rewinds: false)
    #expect(rig.offers("mint") == [.copy] && rig.offers("mint", finger: true) == [.copy, .select])
    rig.show()
    rig.model.link = .offline("")
    #expect(rig.offers("mint") == [.copy])
    rig.model.link = .connected
    rig.show(running: true)
    #expect(rig.offers("mint") == [.copy] && rig.offers("basil") == [.copy])
    // A decision waits.
    rig.show()
    rig.model.ask(.init(id: "7", tool: "exec", chat: "a"))
    #expect(rig.offers("mint") == [.copy])
  }

  @Test func filesAloneHaveNoWordsToCopy() {
    let rig = Rig()
    rig.show("a", [""], files: ["a.jpg"])
    #expect(MessageActs(rig.model.items[0], in: rig.model, finger: true)?.entries == [.edit, .retry])
  }

  @Test func editKeepsTheDraftAndItsFilesAndTheCrossGivesThemBack() {
    let rig = Rig()
    rig.show()
    rig.model.draft = "buy pots"
    let keys = rig.model.toBox
    rig.model.edit(rig.item("mint"))
    #expect(rig.model.draft == "mint" && rig.model.editing != nil && !rig.model.editsInNewChat && rig.model.toBox == keys + 1)
    #expect(rig.model.items.map(rig.model.replaces) == [false, false, true, true])
    // The box is taken: another message offers its words alone, and the one in it nothing.
    #expect(rig.offers("basil") == [.copy] && rig.offers("mint")?.isEmpty == true && rig.offers("Done: mint.")?.isEmpty == true)
    #expect(rig.moves.last == .putAway("one edit"))
    rig.model.draft = "thyme"
    rig.model.stopEditing()
    #expect(rig.model.draft == "buy pots" && rig.model.editing == nil && rig.again.isEmpty && !rig.model.items.contains(where: rig.model.replaces))
    #expect(rig.moves.last == .takenOut("one edit"))
  }

  @Test func theEditStandsInPlaceOfWhatItReplacesFromThePress() throws {
    let rig = Rig()
    rig.show()
    rig.model.draft = "buy pots"
    rig.model.edit(rig.item("mint"))
    rig.model.draft = " thyme\n"
    rig.model.sendDraft()
    let again = try #require(rig.again.first)
    #expect(again.chat == "a" && again.line == Rig.line(1) && again.text == "thyme" && !again.new && again.said == .typed && rig.sent.isEmpty)
    #expect(rig.thread == ["basil", "Done: basil.", "thyme"] && rig.model.working && rig.model.draft == "buy pots" && rig.model.editing == nil)
    rig.model.status(taken: true, story: nil, error: nil, said: "thyme", mid: again.mid, conversation: "a", command: false)
    rig.show("a", ["basil", "thyme"], id: again.mid, running: true)
    #expect(rig.thread == ["basil", "Done: basil.", "thyme"] && rig.model.sending.isEmpty && rig.model.working)
  }

  @Test func retrySaysItsOwnWordsAgainAndNeverPutsThemInTheBox() throws {
    let rig = Rig()
    rig.show()
    rig.model.retry(rig.item("mint"))
    let again = try #require(rig.again.first)
    #expect(again.text == nil && rig.thread == ["basil", "Done: basil.", "mint"])
    // KOS names no words of one said again as it was.
    rig.model.status(taken: true, story: nil, error: nil, mid: again.mid, conversation: "a", command: false)
    #expect(rig.model.working)
    rig.show()
    rig.model.status(taken: false, story: nil, error: "This chat is working: stop it or wait, then try again.", mid: again.mid, conversation: "a")
    #expect(rig.asked == [[again.mid]])
    rig.model.stand([again.mid], [again.mid: .init("notrun", chat: "a", why: "This chat is working: stop it or wait, then try again.")])
    #expect(rig.model.draft.isEmpty && rig.model.error?.hasPrefix("This chat is working") == true && !rig.model.working)
    #expect(rig.thread == ["basil", "Done: basil.", "mint", "Done: mint."])
  }

  @Test func aRetryKOSNeverHeardLeavesTheThreadAsItWas() throws {
    let rig = Rig()
    rig.show()
    rig.model.retry(rig.item("mint"))
    let id = try #require(rig.again.first?.mid)
    #expect(rig.model.giveBack() == [id])
    rig.model.stand([id], [:])
    #expect(rig.model.draft.isEmpty && rig.model.error == MessageSaid.Words.unsent && rig.thread.last == "Done: mint.")
    // Had after all.
    rig.model.status(taken: true, story: nil, error: nil, mid: id, conversation: "a", command: false)
    rig.show("a", ["basil", "mint"], id: id, running: true)
    #expect(rig.model.draft.isEmpty && rig.thread == ["basil", "Done: basil.", "mint"])
  }

  /// KOS shows the chat it goes to first, then says why, naming no words.
  @Test func aRetryInAChatThatIsGoneLeavesTheBoxAlone() throws {
    let rig = Rig()
    rig.show()
    rig.model.retry(rig.item("mint"))
    let id = try #require(rig.again.first?.mid)
    rig.show("b", ["other"])
    rig.model.draft = "buy pots"
    rig.model.status(taken: false, story: nil, error: "That chat is gone.", mid: id, conversation: "a", gone: true)
    #expect(rig.model.draft == "buy pots" && rig.model.error == "That chat is gone." && !rig.model.working && rig.thread == ["other", "Done: other."])
  }

  @Test func aRefusedEditIsInTheBoxAgainAsOne() throws {
    let rig = Rig()
    rig.show()
    rig.model.draft = "buy pots"
    rig.model.edit(rig.item("mint"))
    rig.model.draft = "thyme"
    rig.model.sendDraft()
    let id = try #require(rig.again.first?.mid)
    rig.show()
    rig.model.status(taken: false, story: nil, error: "KOS is halted: resume it, then try again.", said: "thyme", mid: id, conversation: "a", back: true)
    #expect(rig.model.draft == "thyme" && rig.model.editing != nil && rig.model.error == "KOS is halted: resume it, then try again." && !rig.model.working)
    #expect(rig.thread.last == "Done: mint.")
    rig.model.sendDraft()
    #expect(rig.again.last?.line == Rig.line(1) && rig.again.last?.text == "thyme" && rig.again.last?.mid != id && rig.model.draft == "buy pots")
    // Over a box touched since, the words are given back as any are.
    rig.model.draft = "buy big pots"
    let next = try #require(rig.again.last?.mid)
    rig.model.stand([next], [next: .init("notrun", chat: "a")])
    #expect(rig.model.editing == nil && rig.model.draft == "thyme\nbuy big pots")
  }

  @Test func anEarlierOneGoesToANewChatAndThisOneStaysWhole() throws {
    let rig = Rig()
    rig.show()
    rig.model.edit(rig.item("basil"))
    #expect(rig.model.editsInNewChat && !rig.model.items.contains(where: rig.model.replaces))
    rig.model.draft = "parsley"
    rig.model.sendDraft()
    let again = try #require(rig.again.first)
    #expect(again.new && again.line == Rig.line(0) && rig.thread == ["basil", "Done: basil.", "mint", "Done: mint.", "parsley"])
    rig.model.status(taken: true, story: nil, error: nil, said: "parsley", mid: again.mid, conversation: "a", command: false)
    rig.show("b", ["parsley"], id: again.mid, running: true)
    #expect(rig.model.conversation == "b" && rig.thread == ["parsley"] && rig.model.sentKeys.isEmpty && rig.model.working)
  }

  /// Said on another device meanwhile, it would be dropped with the message the edit was to take the place of.
  @Test func anEditOvertakenByAnotherMessageDropsNothing() throws {
    let rig = Rig()
    rig.show()
    rig.model.edit(rig.item("mint"))
    rig.show("a", ["basil", "mint", "sage"])
    #expect(rig.model.editsInNewChat && rig.model.draft == "mint")
    rig.model.sendDraft()
    #expect(rig.again.first?.new == true)
  }

  @Test func aCommandIsPlainWordsInAnEdit() {
    let rig = Rig()
    rig.show()
    rig.model.edit(rig.item("mint"))
    rig.model.draft = "/new"
    #expect(rig.model.menu == nil)
    rig.model.sendDraft()
    #expect(rig.again.first?.text == "/new" && rig.sent.isEmpty && rig.model.conversation == "a")
  }

  @Test func wordsDictatedIntoAnEditGoAsHeard() {
    let rig = Rig()
    rig.show()
    rig.model.edit(rig.item("mint"))
    rig.model.join("by the door", duringSession: true)
    rig.model.sendDraft()
    #expect(rig.again.first?.text == "mint by the door" && rig.again.first?.said.spoken == true && rig.again.first?.said.duringSession == true)
  }

  @Test func whatHandsFreeHearsDuringAnEditIsTheEdits() {
    let rig = Rig()
    rig.show()
    rig.model.edit(rig.item("mint"))
    rig.model.sayHeard("by the door")
    #expect(rig.sent.isEmpty && rig.model.draft == "mint by the door" && rig.model.editing != nil)
    rig.model.sayHeard("stop")
    #expect(rig.sent.map(\.words) == ["stop"] && rig.model.draft == "mint by the door")
  }

  @Test func anEditsFilesGoWithItAndNothingElseDoes() {
    let rig = Rig()
    rig.show("a", ["look"], files: ["a.jpg"])
    rig.model.edit(rig.item("look"))
    #expect(rig.model.editing?.files == ["a.jpg"])
    rig.model.draft = ""
    rig.model.sendDraft()
    #expect(rig.again.first?.text == "" && rig.model.files(onWay: 0) == ["a.jpg"])
    // With no files an empty box sends nothing.
    rig.show("b", ["look"])
    rig.model.edit(rig.item("look"))
    rig.model.draft = " "
    rig.model.sendDraft()
    #expect(rig.again.count == 1 && rig.model.editing != nil)
  }

  @Test func leavingTheChatKeepsWhatWasChangedAndNothingElse() {
    let rig = Rig()
    rig.show()
    rig.model.draft = "buy pots"
    rig.model.edit(rig.item("mint"))
    rig.show("b", ["other"])
    #expect(rig.model.editing == nil && rig.model.draft.isEmpty)
    rig.show()
    #expect(rig.model.draft == "buy pots")
    rig.model.edit(rig.item("mint"))
    rig.model.draft = "thyme by the door"
    rig.show("b", ["other"])
    rig.show()
    #expect(rig.model.draft.contains("buy pots") && rig.model.draft.contains("thyme by the door"))
  }

  @Test func wordsThatComeBackWhileOneIsEditedWaitWithTheDraft() throws {
    let rig = Rig()
    rig.show()
    rig.model.say("sage")
    let id = try #require(rig.sent.first?.id)
    rig.show("a", ["basil", "mint", "sage"], id: id)
    rig.model.say("dill")
    let lost = try #require(rig.sent.last?.id)
    rig.model.stand([lost], [lost: .init("failed", chat: "a", why: "x")])
    rig.model.error = nil
    rig.model.draft = "buy pots"
    rig.model.edit(rig.item("sage"))
    rig.model.status(taken: false, story: nil, error: MessageSaid.Words.unsent, said: "dill", mid: lost, conversation: "a", unread: "dill", back: true)
    #expect(rig.model.draft == "sage")
    rig.model.stopEditing()
    #expect(rig.model.draft == "dill\nbuy pots")
  }

  @Test func oneThatWaitsIsTakenBackToTheBox() throws {
    let rig = Rig()
    rig.show(running: true)
    rig.model.say("and sage")
    let id = try #require(rig.sent.first?.id)
    let queue = { rig.model.status(taken: false, story: .some(MessageSaid.queuedStory), error: nil, said: "and sage", mid: id, conversation: "a") }
    #expect(rig.offers("and sage") == [.copy])
    queue()
    #expect(rig.offers("and sage") == [.copy, .edit, .drop] && rig.offers("mint") == [.copy])
    rig.model.draft = "buy pots"
    rig.model.edit(rig.item("and sage"))
    #expect(rig.backs == [id] && rig.model.sending == ["and sage"] && rig.model.editing == nil)
    // KOS has begun on it.
    rig.model.unqueued(id, in: "a", taken: false, words: nil)
    #expect(rig.model.error == "KOS already started on this.")
    rig.model.error = nil
    #expect(rig.model.sending == ["and sage"] && rig.offers("and sage") == [.copy] && rig.model.draft == "buy pots")
    queue()
    // As it was last edited, on the dashboard.
    rig.model.unqueued(id, in: "a", taken: true, words: "and sage twice")
    #expect(rig.model.sending.isEmpty && rig.model.draft == "and sage twice" && rig.model.working && rig.model.error == nil)
    #expect(rig.model.editing != nil && !rig.model.editsInNewChat && !rig.model.items.contains(where: rig.model.replaces))
    // Let go, it waits again as it was; sent, it goes as any message does.
    rig.model.draft = "and thyme"
    rig.model.stopEditing()
    #expect(rig.sent.map(\.words) == ["and sage", "and sage twice"] && rig.model.draft == "buy pots" && rig.model.sending == ["and sage twice"])
    let next = try #require(rig.sent.last?.id)
    rig.model.unqueued(next, in: "a", taken: true, words: nil)
    rig.model.draft = "and thyme"
    rig.model.sendDraft()
    #expect(rig.sent.last?.words == "and thyme" && rig.again.isEmpty && rig.model.draft == "buy pots" && rig.model.editing == nil)
  }

  /// One waits behind a turn in `a`, and Edit or Drop is pressed on it.
  private func takingBack(_ rig: Rig, dropping: Bool = false) throws -> String {
    rig.show(running: true)
    rig.model.say("and sage")
    let id = try #require(rig.sent.first?.id)
    rig.model.status(taken: true, story: nil, error: nil, said: "and sage", mid: id, conversation: "a", command: false)
    rig.model.status(taken: false, story: .some(MessageSaid.queuedStory), error: nil, said: "and sage", mid: id, conversation: "a")
    if dropping { rig.model.drop(rig.item("and sage")) } else { rig.model.edit(rig.item("and sage")) }
    #expect(rig.backs == [id])
    return id
  }

  @Test func theCrossOverAnEmptiedBoxStillSendsItBackAndHandsNothingBack() throws {
    let rig = Rig()
    var handed = 0
    rig.model.handBack = { _ in handed += 1 }
    let id = try takingBack(rig)
    rig.model.unqueued(id, in: "a", taken: true, words: nil)
    rig.model.session = .paused
    rig.model.draft = " "
    rig.model.stopEditing()
    #expect(rig.sent.map(\.words) == ["and sage", "and sage"] && rig.model.draft.isEmpty && rig.model.sending == ["and sage"] && handed == 0)
  }

  /// A menu is open on the first of two that wait while KOS begins it, or on a line while the chat moves under it.
  @Test func aHeldItemIsItsOwnMessageOrNone() throws {
    let rig = Rig()
    rig.show(running: true)
    for words in ["and sage", "and dill"] {
      rig.model.say(words)
      rig.model.status(taken: false, story: .some(MessageSaid.queuedStory), error: nil, said: words, mid: rig.sent.last?.id, conversation: "a")
    }
    let first = rig.item("and sage"), second = rig.item("and dill")
    #expect(first.id != second.id)
    rig.show("a", ["basil", "mint", "and sage"], id: rig.sent[0].id, running: true)
    #expect(rig.model.sending == ["and dill"] && rig.item("and dill").id == second.id && !rig.model.items.map(\.id).contains(first.id))
    rig.model.drop(first)
    rig.model.edit(first)
    rig.model.retry(first)
    #expect(rig.backs.isEmpty && rig.again.isEmpty && rig.model.editing == nil && MessageActs(first, in: rig.model, finger: true) == nil)
    rig.model.drop(second)
    #expect(rig.backs == [rig.sent[1].id])
  }

  @Test func aHeldLineIsNeverAnotherAtItsPlace() {
    let rig = Rig()
    rig.show()
    let mint = rig.item("mint")
    // Another took its place, as where KOS said it again on the dashboard.
    rig.model.show(conversation: "a", title: "T", lines: [.you("basil", files: []), .kos("Done."), .you("sage", files: []), .kos("Done.")], named: [Rig.line(0), nil, Rig.line(9), nil], takesChat: true, ids: true, rewinds: true)
    rig.model.retry(mint)
    rig.model.edit(mint)
    #expect(rig.again.isEmpty && rig.model.editing == nil && MessageActs(mint, in: rig.model, finger: false) == nil)
    // Folded up, the same one stands elsewhere, and is still itself.
    rig.show()
    rig.model.show(conversation: "a", title: "T", lines: [.you("mint", files: []), .kos("Done.")], named: [Rig.line(1), nil], takesChat: true, ids: true, rewinds: true)
    rig.model.retry(mint)
    #expect(rig.again.last?.line == Rig.line(1))
  }

  @Test func anEditWhoseMessageIsFoldedAwayIsPlainWords() {
    let rig = Rig()
    rig.show()
    rig.model.draft = "buy pots"
    rig.model.edit(rig.item("mint"))
    rig.show("a", ["basil"])
    #expect(rig.model.editing == nil && rig.model.draft.contains("mint") && rig.model.draft.contains("buy pots"))
  }

  /// A device has the end of a long chat only: one off its top is there still.
  @Test func anEditStandsWhenItsMessageIsAboveWhatIsShown() {
    let rig = Rig()
    rig.show()
    rig.model.edit(rig.item("mint"))
    #expect(!rig.model.editsInNewChat)
    rig.model.draft = "mint, two pots"
    rig.model.show(
      conversation: "a", title: "T", lines: [.kos("Done."), .you("sage", files: []), .kos("Done.")], named: [nil, Rig.line(2), nil], takesChat: true, ids: true, rewinds: true)
    #expect(rig.model.editing?.line == Rig.line(1) && rig.model.draft == "mint, two pots" && rig.model.editsInNewChat)
    #expect(rig.model.items.allSatisfy { !rig.model.replaces($0) })
    rig.model.sendDraft()
    #expect(rig.sent.isEmpty && rig.again.last?.line == Rig.line(1) && rig.again.last?.text == "mint, two pots" && rig.again.last?.new == true)
  }

  /// Hands-free words go about what is selected now, and the box keeps its own words and what they are about.
  @Test func heardWordsLeaveTheBoxItsQuote() {
    let rig = Rig()
    var about: [ChatModel.Quote?] = []
    rig.show()
    rig.model.selected(.init(text: "Room 4", from: "Notes"))
    rig.model.say("sage")
    rig.model.stand([rig.sent[0].id!], [:])
    rig.model.send = { _, quote, _, _ in about.append(quote) }
    rig.model.sayHeard("what is the time")
    rig.model.selected(.init(text: "another", from: "Mail"))
    rig.model.sayHeard("and what is this")
    #expect(about.map { $0?.text } == [nil, "another"])
    #expect(rig.model.draft == "sage" && rig.model.quote?.text == "Room 4")
    rig.model.sendDraft()
    #expect(about.last??.text == "Room 4" && rig.model.quote == nil)
  }

  @Test func aQuotePutAsideLeavesNone() {
    let rig = Rig()
    rig.show()
    rig.model.selected(.init(text: "Room 4", from: "Notes"))
    rig.model.say("sage")
    rig.model.stand([rig.sent[0].id!], [:])
    rig.model.selected(.init(text: "another", from: "Mail"))
    rig.model.putQuoteAside()
    #expect(rig.model.quote == nil && rig.model.draft == "sage")
    rig.model.sendDraft()
    #expect(rig.model.quote == nil)
  }

  /// Two boxes in one, each about its own: words KOS had after all are still found in it, with the quote before them.
  @Test func wordsAreKnownWithTheQuoteAheadOfThem() {
    var mine = GivenBack(), theirs = GivenBack()
    let first = mine.put("sage", 1, in: "")
    var second = theirs.put("dill", 2, in: "")
    second = theirs.lead("> Room 5\n\n", "\(second)\ntyped")
    #expect(second == "> Room 5\n\ndill\ntyped")
    let both = mine.join(first, theirs, second)
    #expect(both == "sage\n> Room 5\n\ndill\ntyped")
    #expect(mine.take(2, from: both) == .out("sage\ntyped"))
  }

  @Test func oneTakenBackAsANewChatIsAskedForStaysWithItsOwn() throws {
    let rig = Rig()
    let id = try takingBack(rig)
    rig.model.say("/new")
    rig.model.draft = "for the new one"
    rig.model.unqueued(id, in: "a", taken: true, words: nil)
    #expect(rig.model.draft == "for the new one" && rig.model.editing == nil && rig.model.error == "Not sent: kept in T.")
    rig.show("b", [], id: nil)
    rig.show()
    #expect(rig.model.draft.contains("and sage"))
  }

  /// What a waiting message was said about, `text`, comes with it on every way back.
  @Test func aQuoteComesBackWithItsWords() throws {
    let about = ChatModel.Quote(text: "Room 4", from: "Notes")
    func waiting(_ store: WordStore = .memory()) throws -> (Rig, String) {
      let rig = Rig()
      rig.model.keepWords(in: store)
      rig.model.selected(about)
      let id = try takingBack(rig)
      #expect(rig.model.quote == nil)
      return (rig, id)
    }
    // Let go with KOS away: the selection it went with is set aside, and is its own still.
    var (rig, id) = try waiting()
    rig.model.unqueued(id, in: "a", taken: true, words: nil)
    #expect(rig.model.editing?.quote == about)
    rig.model.link = .offline("")
    rig.model.stopEditing()
    #expect(rig.model.quote == about)
    rig.model.selected(.init(text: "another", from: "Mail"))
    #expect(rig.model.quote == about)
    rig.model.draft = ""
    #expect(rig.model.quote?.text == "another")
    // Its chat left, and back in it.
    (rig, id) = try waiting()
    rig.model.unqueued(id, in: "a", taken: true, words: nil)
    rig.show("b", ["other"])
    #expect(rig.model.quote == nil)
    rig.show()
    #expect(rig.model.quote == about && rig.model.draft == "and sage")
    // KOS never had it, or dropped it with the line.
    (rig, id) = try waiting()
    rig.model.stand([id], [id: .init("dropped", chat: "a")])
    #expect(rig.model.quote == about && rig.model.draft == "and sage")
    // Quit before KOS answers, and after.
    for answered in [false, true] {
      let store = WordStore.memory()
      let (rig, id) = try waiting(store)
      if answered { rig.model.unqueued(id, in: "a", taken: true, words: nil) }
      rig.model.saveWords()
      let next = Rig()
      next.model.keepWords(in: store)
      next.show()
      if !answered { next.model.stand([id], [id: .init("dropped", chat: "a")]) }
      #expect(next.model.quote == about && next.model.draft == "and sage")
      next.model.sendDraft()
      #expect(next.sent.last?.words == "and sage" && next.model.quote == nil)
    }
  }

  @Test func aSecondQuoteGoesInTheWords() throws {
    let rig = Rig()
    rig.show()
    for (words, text) in [("sage", "Room 4"), ("dill", "Room 5")] {
      rig.model.selected(.init(text: text, from: "Notes"))
      rig.model.say(words)
    }
    for sent in rig.sent { rig.model.stand([sent.id!], [:]) }
    #expect(rig.model.quote?.text == "Room 4" && rig.model.draft == "sage\n> Room 5\n\ndill")
  }

  @Test func oneDroppedIsGoneOnceKOSLetsGoOfIt() throws {
    let rig = Rig()
    let id = try takingBack(rig, dropping: true)
    #expect(rig.model.sending == ["and sage"])
    rig.model.unqueued(id, in: "a", taken: true, words: "and sage")
    #expect(rig.model.sending.isEmpty && rig.model.draft.isEmpty && rig.model.editing == nil && rig.model.working)
    // The answer lost with the line, KOS says so when asked.
    let other = Rig(), lost = try takingBack(other, dropping: true)
    other.model.stand([lost], [lost: .init("dropped", chat: "a")])
    #expect(other.model.sending.isEmpty && other.model.draft.isEmpty && other.model.error == nil)
  }

  /// The words an app opened again has, KOS having let go of all it was asked about.
  private func reopened(_ store: WordStore) -> String {
    let rig = Rig()
    rig.model.keepWords(in: store)
    rig.show()
    let asked = rig.model.toAsk
    rig.model.stand(asked, Dictionary(uniqueKeysWithValues: asked.map { ($0, .init("dropped", chat: "a")) }))
    return rig.model.draft
  }

  @Test func oneTakenBackOutlivesTheAppAtEveryStep() throws {
    let rig = Rig(), store = WordStore.memory()
    rig.model.keepWords(in: store)
    let id = try takingBack(rig)
    #expect(reopened(store) == "and sage")
    // The app above wrote what it had: this one's words again.
    rig.model.unqueued(id, in: "a", taken: true, words: nil)
    rig.model.saveWords()
    #expect(reopened(store) == "and sage")
    let edited = Rig(), kept = WordStore.memory()
    edited.model.keepWords(in: kept)
    edited.model.unqueued(try takingBack(edited), in: "a", taken: true, words: nil)
    edited.model.draft = "something else"
    edited.model.saveWords()
    #expect(reopened(kept) == "something else")
    let emptied = Rig(), last = WordStore.memory()
    emptied.model.keepWords(in: last)
    emptied.model.unqueued(try takingBack(emptied), in: "a", taken: true, words: nil)
    emptied.model.draft = ""
    emptied.model.saveWords()
    #expect(reopened(last) == "and sage")
  }

  @Test func oneTakenBackIsNotLostWithKOSAway() throws {
    let rig = Rig()
    let id = try takingBack(rig)
    rig.model.unqueued(id, in: "a", taken: true, words: nil)
    rig.model.link = .offline("")
    rig.model.stopEditing()
    #expect(rig.model.draft == "and sage" && rig.sent.count == 1 && rig.model.editing == nil)
    // The line went before the answer came.
    let other = Rig(), lost = try takingBack(other)
    #expect(other.model.toAsk.contains(lost))
    other.model.stand([lost], [lost: .init("dropped", chat: "a")])
    #expect(other.model.draft == "and sage" && other.model.sending.isEmpty)
  }

  @Test func oneTakenBackIsNotLostWithItsChat() throws {
    let rig = Rig()
    rig.model.unqueued(try takingBack(rig), in: "a", taken: true, words: nil)
    rig.model.draft = ""
    rig.show("b", ["other"])
    rig.model.bringBack(from: "a")
    #expect(rig.model.draft == "and sage" && rig.model.editing == nil)
    // Gone before the answer came.
    let other = Rig(), id = try takingBack(other)
    other.show("b", ["other"])
    other.model.bringBack(from: "a")
    other.model.unqueued(id, in: "a", taken: true, words: nil)
    #expect(other.model.draft == "and sage")
  }

  @Test func wordsOfAnEditNoLongerHereGoInTheBox() {
    let rig = Rig()
    rig.show()
    rig.model.draft = "buy pots"
    rig.model.unqueued("another", in: "a", taken: true, words: "and sage")
    #expect(rig.model.draft == "and sage\nbuy pots")
    rig.model.unqueued("another", in: "b", taken: true, words: "and dill")
    #expect(rig.model.draft == "and sage\nbuy pots")
    rig.show("b", ["other"])
    #expect(rig.model.draft == "and dill")
  }

  /// Nobody else has its words by then.
  @Test func oneTakenBackIsKeptAsItsChatIsLeftAndAsTheAppCloses() throws {
    let rig = Rig(), store = WordStore.memory()
    rig.model.keepWords(in: store)
    rig.show(running: true)
    rig.model.say("and sage")
    rig.model.unqueued(try #require(rig.sent.first?.id), in: "a", taken: true, words: nil)
    rig.model.saveWords()
    #expect(try store.read().map { String(decoding: $0, as: UTF8.self).contains("and sage") } == true)
    rig.show("b", ["other"])
    #expect(rig.model.draft.isEmpty && rig.model.editing == nil)
    rig.show()
    #expect(rig.model.draft == "and sage")
  }

  @Test func oneThatWaitsWithFilesStays() throws {
    let rig = Rig()
    rig.show(running: true)
    rig.model.say("look", files: ["a.jpg"])
    let id = try #require(rig.sent.first?.id)
    rig.model.status(taken: false, story: .some(MessageSaid.queuedStory), error: nil, said: "look", mid: id, conversation: "a")
    #expect(rig.offers("look") == [.copy])
  }

  @Test func wordsToSelectReadAsTheThreadShowsThem() {
    #expect(ChatBlock.plain("Two are **open**:\n\n1. `v2.3`\n2. [Plan](https://example.com)\n\n- a\n- b") == "Two are open:\n\n1. v2.3\n2. Plan\n\n• a\n• b")
  }
}
