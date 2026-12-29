import Foundation
import Testing
import DeviceCore

@testable import DeviceKit

/// The window's chat keeps itself as the side panel's does: the owner's words wait until they are in the chat, and a turn says how it goes.
@MainActor
@Suite("Chat window")
struct ChatModelTests {
  @Test func wordsWaitUntilTheChatHasThemAndTheTurnEndsWithAnAnswer() {
    let model = ChatModel()
    var sent: [String] = []
    model.send = { text, _, _, _ in sent.append(text) }
    model.show(conversation: "mac:owner", title: "Mac", lines: [])
    model.say("  what is this?  ")
    model.say("/new")
    #expect(sent == ["what is this?", "/new"])
    // A command waits for nothing but its answer.
    #expect(model.sending == ["what is this?"])
    #expect(model.working)
    model.show(conversation: "mac:owner", title: "Mac", lines: [.you("what is this?", files: [])])
    #expect(model.sending.isEmpty)
    #expect(model.working)
    model.status(taken: false, story: .some("› Look at the screen"), error: nil)
    #expect(model.story == "› Look at the screen")
    model.show(conversation: "mac:owner", title: "Mac", lines: [.you("what is this?", files: []), .kos("A deck.")])
    #expect(!model.working)
    #expect(model.story == nil)
  }

  /// Files may be all the owner sends: they wait, named, with the words they went with, until the chat has them.
  @Test func filesGoWithTheirWordsOrAlone() {
    let model = ChatModel()
    var sent: [String] = []
    model.send = { text, _, _, _ in sent.append(text) }
    model.show(conversation: "phone:owner", title: "iPhone", lines: [])
    model.say("   ")
    model.say("", files: ["receipt.jpg"])
    model.say("and this", files: ["plan.pdf", "b.png"])
    #expect(sent == ["", "and this"])
    #expect(model.sending == ["", "and this"])
    #expect((0..<3).map(model.files(onWay:)) == [["receipt.jpg"], ["plan.pdf", "b.png"], []])
    // Each is drawn with its own, on both devices.
    #expect(model.items.map { ThreadItem($0, in: model, gap: 10).files } == [["receipt.jpg"], ["plan.pdf", "b.png"]])
    model.show(conversation: "phone:owner", title: "iPhone", lines: [.you("", files: ["receipt.jpg"])])
    #expect(model.sending == ["and this"])
    #expect(model.files(onWay: 0) == ["plan.pdf", "b.png"])
    // Never taken: the words go back to the box, and nothing of the files is left waiting.
    model.giveBack()
    #expect(model.draft == "and this")
    #expect(model.files(of: "and this").isEmpty)
  }

  /// A step's picture shows under the running steps, stays with the chat by its frame id, and the oldest go past the cap.
  @Test func keepsStepPicturesLiveAndInTheChat() {
    let model = ChatModel()
    let abc = Data("ABC".utf8).base64EncodedString()
    model.show(conversation: "mac:owner", title: "Mac", lines: [.you("look", files: [])])
    model.status(taken: false, story: .some("› Look at the screen"), error: nil)
    model.frame(3, image: abc, conversation: "mac:owner")
    // Another chat's, and one that is not a picture, are not kept.
    model.frame(4, image: abc, conversation: "cm1:owner")
    model.frame(5, image: "not base64!", conversation: "mac:owner")
    #expect(model.liveFrames == [3])
    #expect(model.picturesOf([3, nil, 4]).map(\.id) == [3])
    #expect(model.story == "› Look at the screen")
    // The answer lands: the live pictures go, the chat's steps keep theirs by id.
    model.show(conversation: "mac:owner", title: "Mac", lines: [.you("look", files: []), .steps([.init(summary: "Look at the screen", frame: 3)]), .kos("A deck.")])
    #expect(model.liveFrames.isEmpty)
    #expect(model.picturesOf([3]).first?.data == Data("ABC".utf8))
    // The chat's own newest pictures are kept too, and only the newest past the cap.
    var sent: [Int: String] = [:]
    for i in 100..<(100 + ChatModel.picturesKept + 2) { sent[i] = abc }
    model.show(conversation: "mac:owner", title: "Mac", lines: [], pictures: sent)
    #expect(model.pictures.count == ChatModel.picturesKept)
    #expect(model.pictures[3] == nil)
    #expect(model.pictures[100 + ChatModel.picturesKept + 1] != nil)
    // Another chat starts with none.
    model.show(conversation: "cm1:owner", title: "Trip", lines: [])
    #expect(model.pictures.isEmpty)
  }

  /// Words after the steps are not the end of the turn: its foot says it works until the turn ends.
  @Test func aRunningTurnKeepsItsFootAfterWords() {
    let model = ChatModel()
    model.show(conversation: "mac:owner", title: "Mac", lines: [])
    #expect(model.foot == nil)
    model.say("count the books")
    #expect(model.foot == "Thinking")
    #expect(model.workingSince != nil)
    model.status(taken: false, story: .some("› Run a query"), error: nil)
    #expect(model.foot == "Working" && model.stepAtWork == "Run a query")
    // A step that finished is not one at work: KOS is thinking about the next.
    model.status(taken: false, story: .some("› Run a query (done)"), error: nil)
    #expect(model.foot == "Thinking" && model.stepAtWork == nil)
    #expect(model.stories.map(\.steps) == [[TurnStep(summary: "Run a query")]])
    model.status(taken: false, story: .some("› Run a query (done)\nData check first: 17 books. Building page 1 now."), error: nil)
    #expect(model.working)
    #expect(model.foot == "Working")
    model.status(taken: false, story: .some(nil), error: nil)
    #expect(model.foot == nil)
    #expect(model.workingSince == nil)
  }

  /// KOS out of reach, the foot stands as it was; it goes on once KOS answers, or is gone with the turn. It is under what waits.
  @Test func theFootStandsStillWithoutALine() throws {
    let model = ChatModel()
    model.paired = true
    model.link = .connected
    model.show(conversation: "mac:owner", title: "Mac", lines: [])
    model.say("count the books")
    model.status(taken: true, story: nil, error: nil, said: "count the books", conversation: "mac:owner")
    model.status(taken: false, story: .some("› Run a query (done)\nForty so"), error: nil, said: "count the books", conversation: "mac:owner")
    model.say("and the shelves")
    model.status(taken: false, story: .some(MessageSaid.queuedStory), error: nil, said: "and the shelves", conversation: "mac:owner")
    #expect(model.footLine == .runs && model.lineOut == nil)
    guard case .sending(_, _, queued: true) = try #require(model.items.last) else { return #expect(Bool(false), "the queued words stand last, over the foot") }
    model.link = .offline("KOS is not answering.")
    let out = try #require(model.lineOut)
    model.link = .connecting
    #expect(model.foot == "Working" && model.footLine == .still && model.lineOut == out)
    model.link = .connected
    #expect(model.foot == "Working" && model.footLine == .runs && model.lineOut == nil)
  }

  /// Held on an ask, the turn is the owner's to move: its foot says so, and goes back to working once answered.
  @Test func aTurnHeldOnAnAskWaitsOnTheOwner() {
    let model = ChatModel()
    model.show(conversation: "mac:owner", title: "Mac", lines: [])
    model.say("clear the build")
    model.status(taken: false, story: .some("› Run rm build"), error: nil)
    model.ask(ChatModel.Ask(id: "a1", tool: "shell.run"))
    #expect(model.waitingOnOwner)
    // Its card says it.
    #expect(model.foot == nil)
    model.answer("a1", approved: true, from: .card)
    #expect(!model.waitingOnOwner)
    #expect(model.foot == "Working")
  }

  /// Words queued behind a turn, taken once it is done: the next turn counts from its own start.
  @Test func aQueuedTurnStartsItsOwnClock() async throws {
    let model = ChatModel()
    model.show(conversation: "mac:owner", title: "Mac", lines: [])
    model.say("count the books")
    model.status(taken: true, story: nil, error: nil, said: "count the books", conversation: "mac:owner")
    let first = try #require(model.workingSince)
    try await Task.sleep(for: .milliseconds(20))
    model.status(taken: true, story: nil, error: nil, said: "count the books", conversation: "mac:owner")
    #expect(model.workingSince == first)
    // Sent while the first runs, they set nothing back, in the chat already or not.
    model.say("and the shelves")
    model.status(taken: true, story: nil, error: nil, said: "and the shelves", conversation: "mac:owner")
    #expect(model.workingSince == first)
    model.show(conversation: "mac:owner", title: "Mac", lines: [.you("count the books", files: [])])
    model.status(taken: true, story: nil, error: nil, said: "and the shelves", conversation: "mac:owner")
    #expect(model.workingSince == first)
    model.show(conversation: "mac:owner", title: "Mac", lines: [.you("count the books", files: []), .kos("Forty.")])
    #expect(try #require(model.workingSince) > first && model.working)
  }

  /// Words behind a running turn are marked, until their own turn, and are no story.
  @Test func wordsThatWaitAreMarkedQueued() {
    let model = ChatModel()
    model.show(conversation: "mac:owner", title: "Mac", lines: [])
    for said in ["count the books", "and the shelves"] {
      model.say(said)
      model.status(taken: true, story: nil, error: nil, said: said, conversation: "mac:owner")
    }
    func queued() -> [Bool] { model.items.compactMap { if case .sending(_, _, let queued) = $0 { queued } else { nil } } }
    #expect(queued() == [false, false])
    model.status(taken: false, story: .some(MessageSaid.queuedStory), error: nil, said: "and the shelves", conversation: "mac:owner")
    #expect(queued() == [false, true] && model.stories.isEmpty && model.working)
    model.status(taken: false, story: .some("› Look"), error: nil, said: "and the shelves", conversation: "mac:owner")
    #expect(queued() == [false, false])
  }

  /// A finished turn's last word on its steps is not drawn under its answer, whatever waits behind it.
  @Test func aFinishedTurnIsNotToldTwice() {
    let model = ChatModel()
    model.show(conversation: "mac:owner", title: "Mac", lines: [])
    for said in ["count the books", "and the shelves"] {
      model.say(said)
      model.status(taken: true, story: nil, error: nil, said: said, conversation: "mac:owner")
    }
    model.show(conversation: "mac:owner", title: "Mac", lines: [.you("count the books", files: []), .steps([.init(summary: "Look")]), .kos("Stopped.")])
    model.status(taken: false, story: .some("› Look (done)"), error: nil, said: "count the books", conversation: "mac:owner")
    #expect(model.stories.isEmpty)
  }

  /// What was said of the last words goes as the owner types.
  @Test func theLineOverTheBoxGoesAsTheOwnerTypes() {
    let model = ChatModel(), voice = VoiceModel(recognizer: FakeSpeech())
    // A KOS that knows messages by no ids: nothing heard back gives them back.
    model.show(conversation: nil, title: "Mac", lines: [])
    model.say("count the books")
    model.giveBack()
    #expect(model.error == MessageSaid.Words.unsent && model.draft == "count the books")
    model.box(with: voice).wrappedValue += "!"
    #expect(model.error == nil)
  }

  @Test func aTurnTakenElsewhereShowsAsItGoes() {
    let model = ChatModel()
    model.show(conversation: "mac:owner", title: "Mac", lines: [])
    // Said on the dashboard: on its way here, then its steps, then the chat with it.
    model.status(taken: true, story: nil, error: nil, said: "plan my week", conversation: "mac:owner")
    model.status(taken: true, story: nil, error: nil, said: "not this chat", conversation: "cm1:owner")
    #expect(model.sending == ["plan my week"])
    #expect(model.working)
    model.status(taken: false, story: .some("› Read the calendar"), error: nil, said: "plan my week", conversation: "mac:owner")
    #expect(model.story == "› Read the calendar")
    model.status(taken: false, story: .some(nil), error: nil, said: "plan my week", conversation: "mac:owner")
    model.show(conversation: "mac:owner", title: "Mac", lines: [.you("plan my week", files: []), .kos("Done.")])
    #expect(model.sending.isEmpty)
    #expect(!model.working)
    // Its steps told once more as it closed: the chat has them already.
    model.status(taken: false, story: .some("› Read the calendar"), error: nil, said: "plan my week", conversation: "mac:owner")
    #expect(model.story == nil)
    #expect(!model.working)
    // Opened mid-turn: the words are in the chat already, so they are not shown twice.
    model.show(conversation: "mac:owner", title: "Mac", lines: [.you("plan my week", files: []), .kos("Done."), .you("and next week", files: [])])
    model.status(taken: true, story: nil, error: nil, said: "and next week", conversation: "mac:owner")
    #expect(model.sending.isEmpty)
    #expect(model.working)
  }

  /// A chat trusted again in the middle of a turn: KOS answers with the chat, then the turn so far, and it is drawn as going on.
  @Test func aTrustMidTurnLeavesTheTurnRunning() {
    let model = ChatModel()
    let lines: [ChatModel.Line] = [.you("plan my week", files: [])]
    let said = "plan my week"
    model.show(conversation: "mac:owner", title: "Mac", lines: lines)
    model.status(taken: true, story: nil, error: nil, said: said, conversation: "mac:owner")
    model.status(taken: false, story: .some("› Read the calendar"), error: nil, said: said, conversation: "mac:owner")
    model.show(conversation: "mac:owner", title: "Mac", lines: lines, notice: (text: "Trusted again.", from: nil, waiting: false))
    model.status(taken: true, story: nil, error: nil, said: said, conversation: "mac:owner")
    model.status(taken: false, story: .some("› Read the calendar"), error: nil, said: said, conversation: "mac:owner")
    #expect(model.working)
    #expect(model.sending.isEmpty)
    #expect(model.story == "› Read the calendar")
  }

  /// A command is never in the chat's words: taken, it is never on its way, so its answer ends the wait.
  @Test func aCommandTakenNeverWaitsOnItsOwnWords() {
    for command in ["/stop", "/clear", "/new", "/switch 2"] {
      let model = ChatModel()
      model.show(conversation: "mac:owner", title: "Mac", lines: [.you("hi", files: []), .kos("Hello.")])
      model.say(command)
      model.status(taken: true, story: nil, error: nil, said: command, conversation: "mac:owner", command: true)
      #expect(model.sending.isEmpty)
      model.show(conversation: "mac:owner", title: "Mac", lines: [], notice: (text: "Done.", from: nil, waiting: false))
      #expect(!model.working)
    }
  }

  /// Words that start with a slash but name no command are a message: on their way, told as they go, KOS's once it has them, and given back by a turn that failed.
  @Test func wordsThatNameNoCommandAreAMessage() {
    let said = "/etc/hosts is broken"
    let model = ChatModel()
    model.show(conversation: "mac:owner", title: "Mac", lines: [])
    model.say(said)
    #expect(model.sending == [said])
    model.status(taken: true, story: nil, error: nil, said: said, conversation: "mac:owner", command: false)
    #expect(model.sending == [said])
    model.status(taken: false, story: .some("› Read the file"), error: nil, said: said, conversation: "mac:owner")
    #expect(model.story == "› Read the file")
    model.giveBack()
    #expect(model.sending == [said] && model.working && model.draft.isEmpty)
    model.status(taken: false, story: .some(nil), error: "It failed.", said: said, conversation: "mac:owner")
    #expect(model.sending.isEmpty)
    #expect(model.draft == said)
    // A command KOS knows by another name goes once KOS says it is one.
    model.say("/cancel")
    model.status(taken: true, story: nil, error: nil, said: "/cancel", conversation: "mac:owner", command: true)
    #expect(model.sending.isEmpty)
  }

  /// Words sent while no chat was shown wait for the first one made until it has them, and come back if never taken.
  @Test func wordsSentFromNoneWaitForTheFirstChat() {
    let model = ChatModel()
    model.say("/new")
    model.say("find the deck")
    model.show(conversation: "mac:owner", title: "New chat", lines: [], notice: (text: "Started 'New chat'", from: nil, waiting: false), answering: "/new")
    #expect(model.sending == ["find the deck"])
    #expect(model.working)
    model.show(conversation: "mac:owner", title: "find the deck", lines: [.you("find the deck", files: [])])
    #expect(model.sending.isEmpty)
    model.say("and the notes")
    model.show(conversation: "cm1:owner", title: "Trip", lines: [])
    #expect(model.sending.isEmpty)
  }

  /// Words sent from none wait for the chat KOS took them in, though none is shown again on the way.
  @Test func wordsSentFromNoneWaitForTheChatTheyWentIn() {
    let model = ChatModel()
    model.show(conversation: nil, title: "Mac", lines: [])
    model.say("hi")
    model.status(taken: true, story: nil, error: nil, said: "hi", conversation: "z:owner")
    model.show(conversation: nil, title: "Mac", lines: [])
    model.show(conversation: "z:owner", title: "New chat", lines: [])
    #expect(model.sending == ["hi"])
    #expect(model.working)
  }

  /// Words sent from none are not on their way to a chat the owner moved to mid-turn: it does not spin on them.
  @Test func wordsSentFromNoneLeaveAChatMovedToMidTurn() {
    let model = ChatModel()
    model.show(conversation: nil, title: "Mac", lines: [])
    model.say("hi")
    model.status(taken: true, story: nil, error: nil, said: "hi", conversation: "z:owner")
    model.show(conversation: "w:owner", title: "Trip", lines: [.you("a", files: []), .kos("b")])
    #expect(model.sending.isEmpty)
    #expect(!model.working)
  }

  /// While the window shows no chat, the turn in the chat it is about to show is told: its story shows before the chat does.
  @Test func theFirstTurnFromNoneIsTold() {
    let model = ChatModel()
    model.show(conversation: nil, title: "Mac", lines: [])
    model.say("tidy the deck")
    model.status(taken: true, story: nil, error: nil, said: "tidy the deck", conversation: "mac:owner")
    model.status(taken: false, story: .some("› Look at the screen"), error: nil, said: "tidy the deck", conversation: "mac:owner")
    #expect(model.story == "› Look at the screen")
    // Another chat's turn is still not this one's.
    model.status(taken: false, story: .some("› Elsewhere"), error: nil, said: "other", conversation: "cm1:owner")
    #expect(model.stories.map(\.text) == ["› Look at the screen"])
    model.show(conversation: "mac:owner", title: "tidy the deck", lines: [.you("tidy the deck", files: [])])
    #expect(model.story == "› Look at the screen")
    #expect(model.working)
  }

  /// Taken before its chat was made, the first turn is told by the words it is about.
  @Test func theFirstTurnIsToldByItsWordsWhenTakenBeforeItsChat() {
    let model = ChatModel()
    model.say("tidy the deck")
    model.status(taken: true, story: nil, error: nil, said: "tidy the deck", conversation: nil)
    model.status(taken: false, story: .some("› Look"), error: nil, said: "tidy the deck", conversation: "mac:owner")
    #expect(model.story == "› Look")
  }

  /// While the window shows no chat, the first turn's pictures draw as it goes and stay once its chat is shown.
  @Test func theFirstTurnFromNoneShowsItsPictures() {
    let model = ChatModel()
    let abc = Data("ABC".utf8).base64EncodedString()
    model.show(conversation: nil, title: "Mac", lines: [])
    model.say("tidy the deck")
    model.status(taken: true, story: nil, error: nil, said: "tidy the deck", conversation: "mac:owner")
    model.frame(3, image: abc, said: "tidy the deck", conversation: "mac:owner")
    // Another chat's is still not this one's.
    model.frame(4, image: abc, said: "other", conversation: "cm1:owner")
    #expect(model.liveFrames(of: "tidy the deck") == [3])
    #expect(model.liveFrames == [3])
    model.show(conversation: "mac:owner", title: "tidy the deck", lines: [.you("tidy the deck", files: [])])
    #expect(model.picturesOf([3]).map(\.id) == [3])
    #expect(model.liveFrames == [3])
  }

  /// A KOS from before taken words said whether they were a command took any starting with "/" as one.
  @Test func anOlderKOSTakesSlashWordsAsCommands() {
    let model = ChatModel()
    model.show(conversation: "mac:owner", title: "Mac", lines: [])
    model.say("/cancel")
    model.status(taken: true, story: nil, error: nil, said: "/cancel", conversation: "mac:owner")
    #expect(model.sending.isEmpty)
    model.say("hello")
    model.status(taken: true, story: nil, error: nil, said: "hello", conversation: "mac:owner")
    #expect(model.sending == ["hello"])
  }

  /// The first chat, made from none by /new, starts afresh and leaves the window ready for the next words.
  @Test func aChatMadeFromNoneStartsAfresh() {
    let model = ChatModel()
    model.show(conversation: nil, title: "Mac", lines: [], notice: (text: "Nothing is running.", from: nil, waiting: false))
    model.say("/new")
    model.status(taken: true, story: nil, error: nil, said: "/new", conversation: nil, command: true)
    model.show(conversation: "mac:owner", title: "New chat", lines: [], notice: (text: "Started 'New chat'", from: nil, waiting: false), answering: "/new")
    #expect(model.conversation == "mac:owner")
    #expect(!model.working)
    #expect(model.notices.isEmpty)
    model.say("next")
    model.status(taken: true, story: nil, error: nil, said: "next", conversation: "mac:owner")
    #expect(model.sending == ["next"])
    #expect(model.working)
  }

  /// The chat shown again mid-turn with a wait on the owner or words the turn heard is not an answer: the story,
  /// its pictures and the foot stay until KOS's words come after the owner's, or the turn says it is done.
  @Test func aWaitOrWordsHeardMidTurnKeepTheStory() {
    let model = ChatModel()
    let asked: [ChatModel.Line] = [.you("tidy", files: [])]
    model.show(conversation: "mac:owner", title: "Mac", lines: asked)
    model.status(taken: true, story: nil, error: nil, said: "tidy", conversation: "mac:owner")
    model.status(taken: false, story: .some("› List the folder (done)"), error: nil, said: "tidy", conversation: "mac:owner")
    model.frame(4, image: "SU1H", said: "tidy", conversation: "mac:owner")
    for notice in ["Waiting on you: files.rm needs approval.", "Heard: and the logs"] {
      model.show(conversation: "mac:owner", title: "Mac", lines: asked, notice: (text: notice, from: nil, waiting: true))
      #expect(model.working)
      #expect(model.story == "› List the folder (done)")
      #expect(model.liveFrames == [4])
    }
    model.show(conversation: "mac:owner", title: "Mac", lines: asked + [.steps([.init(summary: "List the folder", frame: 4)]), .kos("Tidied.")])
    #expect(!model.working && model.stories.isEmpty && model.live.isEmpty)
  }

  /// An ask made while the window showed no chat stays once its chat is shown; another chat's goes.
  @Test func anAskMadeBeforeItsChatIsShownStays() {
    let model = ChatModel()
    model.ask(.init(id: "a1", tool: "computer.act", chat: "mac:owner"))
    model.show(conversation: "mac:owner", title: "Mac", lines: [.you("tidy", files: [])], notice: (text: "Waiting on you", from: nil, waiting: true))
    #expect(model.asks.map(\.id) == ["a1"])
    model.ask(.init(id: "a2", tool: "computer.act", chat: "cm1:owner"))
    #expect(model.asks.map(\.id) == ["a1"])
    model.show(conversation: "cm1:owner", title: "Trip", lines: [])
    #expect(model.asks.isEmpty)
  }

  @Test func theFaceSleepsOnlyWhenTheOwnerDisconnectedIt() {
    let model = ChatModel()
    model.link = .offline("No route")
    #expect(!model.online)
    #expect(BlobMood(link: model.link) == .error)
    #expect(BlobMood(link: .untrusted) == .error)
    #expect(BlobMood(link: .outdated) == .error)
    #expect(BlobMood(link: .disconnected) == .asleep)
    #expect(BlobMood(link: .connecting) == .idle)
    #expect(BlobMood(link: nil) == .idle)
    model.link = .connected
    #expect(model.online)
  }

  @Test func theHeaderTellsTheLineTheChatAndWhatWaits() {
    let model = ChatModel()
    #expect(model.headState.link == .unpaired)
    model.paired = true
    #expect(model.headState.link == .connecting)
    for (link, said) in [(LinkState.connecting, ChatHead.Link.connecting), (.offline("gone"), .away), (.disconnected, .off), (.notThere, .elsewhere), (.untrusted, .refused), (.removed, .refused), (.addressRefused, .refused), (.replaced, .refused), (.outdated, .refused), (.connected, .on)] {
      model.link = link
      #expect(model.headState.link == said)
      #expect(model.usable == (said == .on))
    }
    model.silent = true
    #expect(model.headState.link == .silent)
    #expect(!model.usable)
    model.silent = false
    model.notShown(chats: true)
    #expect(model.headState.link == .connecting && model.whyOff == "Connecting")
    model.starting = false
    #expect(model.headName == "New chat")
    model.show(conversation: "mac:owner", title: "Q3 deck review", lines: [])
    #expect(model.headName == "Q3 deck review")
    // An ask of this Mac's and an approval are two; one KOS alone says waits is one.
    model.status(taken: false, story: nil, error: nil, conversation: "mac:owner", waiting: .approval)
    #expect(model.headState.waiting == 1)
    model.ask(.init(id: "1", tool: "exec"))
    model.consent = .init(task: "Look", until: Date())
    #expect(model.headState.waiting == 2)
    model.session = .paused
    #expect(model.headState.held)
    model.readOutside(true)
    model.silent = true
    model.starting = true
    model.chats([])
    #expect(model.listed)
    model.reset()
    #expect(!model.silent && !model.starting && !model.outside && !model.listed)
  }

  @Test func readsARunningTurnsStoryIntoItsStepsAndWords() {
    let model = ChatModel()
    model.say("tidy the deck")
    model.status(taken: false, story: .some("…half a line\n› Look at the screen\n› Click Format (failed)\n\nTrying the menu instead"), error: nil)
    let story = model.stories.last
    #expect(story?.steps.map(\.summary) == ["Look at the screen", "Click Format"] && story?.steps.map(\.end) == [nil, .failed])
    #expect(story?.words == "Trying the menu instead")
  }

  /// A reply still arriving reads as it will once finished: its paragraphs kept, and what follows a step its own.
  @Test func aRunningReplyKeepsItsParagraphs() {
    #expect(ChatModel.read("One.\n\nTwo.").words == "One.\n\nTwo.")
    #expect(ChatModel.read("Let me look.\n› List x (done)\nThree files.").words == "Let me look.\n\nThree files.")
    #expect(ChatModel.read("…one long paragraph").words == "…one long paragraph")
  }

  @Test func aFailedTurnGivesTheWordsBack() {
    let model = ChatModel()
    model.say("book it")
    model.status(taken: false, story: nil, error: "KOS is halted")
    #expect(model.error == "KOS is halted")
    #expect(model.draft == "book it")
    #expect(model.sending.isEmpty)
    #expect(!model.working)
  }

  @Test func placesWhatWasAnsweredOutsideTheChatAfterTheWordsItAnswers() {
    let model = ChatModel()
    model.show(conversation: "mac:owner", title: "Mac", lines: [.you("one", files: []), .kos("1")], notice: ("Noted.", nil, false))
    model.show(conversation: "mac:owner", title: "Mac", lines: [.you("one", files: []), .kos("1"), .you("two", files: [])])
    #expect(model.items.map(\.id) == ["l0", "l1", "n0", "l2"])
  }

  @Test func decidesOnceAndForgetsAnotherChatsAsks() {
    let model = ChatModel()
    var decided: [(String, Bool, Bool)] = []
    model.decide = { id, approved, remember, _, _, _ in decided.append((id, approved, remember)) }
    model.show(conversation: "mac:owner", title: "Mac", lines: [])
    model.ask(.init(id: "7", tool: "computer.act", always: "Always in Keynote"))
    model.ask(.init(id: "7", tool: "computer.act"))
    #expect(model.asks.count == 1)
    model.answer("7", approved: true, remember: true, from: .card)
    model.answer("7", approved: true, from: .card)
    #expect(decided.count == 1)
    #expect(decided.first?.2 == true)
    model.ask(.init(id: "8", tool: "files.rm"))
    model.show(conversation: "cm1:owner", title: "Trip", lines: [])
    #expect(model.asks.isEmpty)
  }

  @Test func aYesGivenOffTheCardSaysWhereAndComesBackToItWhenRefused() {
    let model = ChatModel()
    var from: [DecidedFrom] = []
    var opened: [String] = []
    model.decide = { _, _, _, _, _, place in from.append(place) }
    model.onRefused = { opened.append($0) }
    model.show(conversation: "mac:owner", title: "Mac", lines: [])
    let ask = ChatModel.Ask(id: "1", tool: "shell.run", whole: ["Run: git status"])
    model.ask(ask)
    #expect(!ask.opensToApprove && opened.isEmpty)
    model.answer("1", approved: true, from: .menu)
    let back = ChatModel.Ask(id: "1", tool: "shell.run", whole: ["Run: git status"], refused: "Not approved yet: runs a command on KOS's machine.")
    model.ask(back)
    #expect(opened == ["1"] && back.opensToApprove)
    model.answer("1", approved: true, from: .card)
    #expect(from == [.menu, .card])
  }

  @Test func aKOSThatReadsNoPlaceIsGivenAYesOnTheCardAlone() {
    let model = ChatModel()
    model.show(conversation: "mac:owner", title: "Mac", lines: [])
    model.ask(.init(id: "1", tool: "shell.run", whole: ["Run: git status"]))
    #expect(!model.opensToApprove("1", keyed: false))
    model.places = { false }
    #expect(model.opensToApprove("1", keyed: false))
  }

  @Test func aKeysYesGoesMarkedAndOnlyWhereKOSSaysAKeyMay() {
    let model = ChatModel()
    var decided: [(id: String, keyed: Bool)] = []
    model.decide = { id, _, _, _, keyed, _ in decided.append((id, keyed)) }
    model.show(conversation: "mac:owner", title: "Mac", lines: [])
    model.ask(.init(id: "1", tool: "shell.run", whole: ["Run: git status"]))
    model.ask(.init(id: "2", tool: "files.mkdir", whole: ["Make the folder notes"], keyApproves: true))
    #expect(model.asks.map { $0.opensToApprove(keyed: true) } == [true, false])
    #expect(model.asks.map { $0.opensToApprove(keyed: false) } == [false, false])
    model.answer("1", approved: true, keyed: true, from: .card)
    #expect(decided.isEmpty && model.asks.count == 2)
    model.answer("2", approved: true, keyed: true, from: .card)
    model.answer("1", approved: true, from: .card)
    #expect(decided.map(\.id) == ["2", "1"] && decided.map(\.keyed) == [true, false])
  }

  @Test func approvesAnAskForACodeOnlyWithACode() {
    let model = ChatModel()
    var decided: [(String, Bool, String?)] = []
    model.decide = { id, approved, _, code, _, _ in decided.append((id, approved, code)) }
    model.show(conversation: "mac:owner", title: "Mac", lines: [])
    model.ask(.init(id: "9", tool: "secrets.fill", secret: .init(handle: "code", label: "One-time code", fields: [], code: true)))
    model.answer("9", approved: true, from: .card)
    model.answer("9", approved: true, code: "12", from: .card)
    #expect(decided.isEmpty && model.asks.count == 1)
    model.answer("9", approved: true, code: "123 456", from: .card)
    #expect(decided.count == 1 && decided.first?.2 == "123456" && model.asks.isEmpty)
  }

  /// Who has the keys as the owner opens the window: the box, unless a code is asked for or they came to an ask.
  @Test func theKeysGoToTheAskTheOwnerCameTo() {
    let model = ChatModel()
    let code = { ChatModel.Ask(id: $0, tool: "secrets.fill", secret: .init(handle: "code", label: "One-time code", fields: [], code: true)) }
    model.show(conversation: "mac:owner", title: "Mac", lines: [])
    model.summon()
    #expect(model.keys == .box && model.summons == 1 && model.boxTakesKeys(held: false) && !model.boxTakesKeys(held: true))
    model.ask(.init(id: "1", tool: "shell.run"))
    model.summon()
    #expect(model.keys == .box)
    model.summon(to: "1")
    #expect(model.keys == .ask("1") && !model.boxTakesKeys(held: false))
    // The box's own menu is the owner's turning to it.
    model.turnToBox()
    #expect(model.keys == .box)
    // Come while they write, a code's ask takes nothing; the window opened again, by whatever way, is for the code.
    model.ask(code("2"))
    #expect(model.keys == .box)
    model.summon()
    #expect(model.keys == .ask("2"))
    model.ask(code("3"))
    model.codeBegun(true, on: "2")
    model.summon()
    #expect(model.keys == .ask("2"))
    model.summon(to: "1")
    #expect(model.keys == .ask("2"))
    model.summon(to: "3")
    #expect(model.keys == .ask("3"))
    model.turnToBox()
    #expect(!model.boxTakesKeys(held: false))
    model.codeBegun(false, on: "3")
    #expect(!model.boxTakesKeys(held: false))
    model.codeBegun(false, on: "2")
    #expect(model.boxTakesKeys(held: false))
    model.summon()
    model.settled("3")
    #expect(model.keys == .box)
  }

  /// Return approves with a code only where the owner went to its field: not with words meant for the chat.
  @Test func returnApprovesACodeOnlyWhereTheOwnerWentToIt() {
    let model = ChatModel()
    model.ask(.init(id: "9", tool: "secrets.fill", secret: .init(handle: "code", label: "One-time code", fields: [], code: true)))
    #expect(model.returnApproves("9"))
    model.summon()
    #expect(model.keys == .ask("9") && !model.returnApproves("9"))
    model.wentTo("9")
    #expect(model.returnApproves("9"))
    model.summon()
    #expect(!model.returnApproves("9"))
    model.summon(to: "9")
    #expect(model.returnApproves("9"))
  }

  /// The owner's own answer gives the box the keys, but not from another code begun; one that lapses moves nothing.
  @Test func theOwnersAnswerGivesTheBoxTheKeys() {
    let model = ChatModel()
    for id in ["1", "2", "3"] { model.ask(.init(id: id, tool: "shell.run")) }
    model.summon(to: "1")
    model.settled("1")
    #expect(model.summons == 1)
    model.answer("2", approved: false, from: .card)
    #expect(model.summons == 2 && model.keys == .box)
    model.ask(.init(id: "9", tool: "secrets.fill", secret: .init(handle: "code", label: "One-time code", fields: [], code: true)))
    model.codeBegun(true, on: "9")
    model.answer("3", approved: true, from: .card)
    #expect(model.summons == 2)
  }

  /// Words said while a turn runs get their own story: neither overwrites the other, and each sits under its own words.
  @Test func eachTurnKeepsItsOwnStoryUnderItsWords() {
    let model = ChatModel()
    model.show(conversation: "mac:owner", title: "Mac", lines: [.you("count the books", files: [])])
    model.status(taken: false, story: .some("› Run a query"), error: nil, said: "count the books", conversation: "mac:owner")
    model.say("and the shelves")
    model.status(taken: true, story: nil, error: nil, said: "and the shelves", conversation: "mac:owner")
    model.status(taken: false, story: .some("Noted, after this."), error: nil, said: "and the shelves", conversation: "mac:owner")
    model.status(taken: false, story: .some("› Run a query\n› Count rows"), error: nil, said: "count the books", conversation: "mac:owner")
    #expect(model.stories.map(\.said) == ["count the books", "and the shelves"])
    #expect(model.stories.first?.text == "› Run a query\n› Count rows")
    #expect(model.items.map(\.id) == ["l0", "t0", "s1", "t1"])
    // Its frames stay with it.
    let abc = Data("ABC".utf8).base64EncodedString()
    model.frame(4, image: abc, said: "count the books", conversation: "mac:owner")
    #expect(model.liveFrames(of: "count the books") == [4])
    #expect(model.liveFrames(of: "and the shelves").isEmpty)
    // The first is done; the second still runs, and the foot stays.
    model.status(taken: false, story: .some(nil), error: nil, said: "count the books", conversation: "mac:owner")
    #expect(model.stories.map(\.said) == ["and the shelves"])
    #expect(model.working)
    #expect(model.liveFrames.isEmpty)
  }

  /// A turn in another chat says nothing here: not its story, not its end, not its error.
  @Test func anotherChatsTurnIsNotDrawn() {
    let model = ChatModel()
    model.show(conversation: "mac:owner", title: "Mac", lines: [.you("look", files: [])])
    model.status(taken: false, story: .some("› Look"), error: nil, said: "look", conversation: "mac:owner")
    model.status(taken: false, story: .some("› Elsewhere"), error: nil, said: "other", conversation: "cm1:owner")
    model.status(taken: false, story: .some(nil), error: nil, said: "look", conversation: "cm1:owner")
    model.status(taken: false, story: nil, error: "halted", conversation: "cm1:owner")
    #expect(model.story == "› Look")
    #expect(model.working)
    #expect(model.error == nil)
  }

  /// A session asked for on the owner's screen holds the turn on them: the foot waits, with no clock, until it is answered.
  @Test func aSessionAskedOnTheScreenWaitsOnTheOwner() {
    let model = ChatModel()
    model.paired = true
    model.link = .connected
    model.show(conversation: "mac:owner", title: "Mac", lines: [.you("tidy the deck", files: [])])
    model.status(taken: false, story: .some("› Use Studio MacBook: Keynote"), error: nil, said: "tidy the deck", conversation: "mac:owner")
    #expect(model.footLine == .runs)
    model.consent = .init(task: "Tidy the deck", until: Date().addingTimeInterval(60))
    #expect(model.foot == nil)
    #expect(model.footLine == .words)
    #expect(model.busy)
    model.consent = nil
    // KOS says so too, before the Mac's own prompt is known here, and the wait ends with the turn.
    model.status(taken: false, story: .some("› Use Studio MacBook: Keynote"), error: nil, said: "tidy the deck", conversation: "mac:owner", waiting: .consent)
    #expect(model.foot == "Waiting on you")
    model.status(taken: false, story: .some(nil), error: nil, said: "tidy the deck", conversation: "mac:owner", waiting: .consent)
    #expect(model.waiting == nil)
    #expect(model.foot == nil)
    #expect(!model.busy)
  }

  /// The owner took the Mac over: the chat says they have it, without a clock, and waits for it back.
  @Test func aTurnHeldByTheOwnerSaysTheyHaveControl() {
    let model = ChatModel()
    model.show(conversation: "mac:owner", title: "Mac", lines: [.you("fill the form", files: [])])
    model.status(taken: false, story: .some("› Click Name"), error: nil, said: "fill the form", conversation: "mac:owner")
    model.session = .working
    #expect(!model.heldByOwner)
    model.session = .paused
    #expect(model.heldByOwner)
    #expect(model.foot == "Paused, you have control")
    #expect(model.footLine == .words)
    model.session = .working
    model.status(taken: false, story: .some("› Click Name"), error: nil, said: "fill the form", conversation: "mac:owner", held: true)
    #expect(model.heldByOwner)
    // A held turn with nothing running locally still shows, and a session alone is something to stop.
    model.status(taken: false, story: .some(nil), error: nil, said: "fill the form", conversation: "mac:owner")
    #expect(!model.held)
    #expect(model.busy)
    var stopped = 0
    var handed = 0
    model.stop = { stopped += 1 }
    model.handBack = { _ in handed += 1 }
    model.session = .paused
    #expect(model.foot == "Paused, you have control")
    model.handBack(false)
    model.stop()
    #expect(handed == 1 && stopped == 1)
  }

  /// The box's button stops whatever this chat has going: a turn, a session, an ask for one; and only then.
  @Test func theBoxStopsWhileSomethingGoes() {
    let model = ChatModel()
    model.show(conversation: "mac:owner", title: "Mac", lines: [])
    #expect(!model.busy)
    model.say("look")
    #expect(model.busy)
    model.status(taken: false, story: .some(nil), error: nil)
    #expect(!model.busy)
    model.session = .working
    #expect(model.busy)
    model.session = nil
    model.consent = .init(task: "Look", until: Date())
    #expect(model.busy)
  }

  /// Words the microphone heard are marked as heard and are never a command of the chat's, whatever they begin with.
  @Test func wordsHeardAreMarkedAndNeverACommand() {
    let model = ChatModel()
    var sent: [(String, Said)] = []
    model.send = { text, _, said, _ in sent.append((text, said)) }
    model.say("/new")
    #expect(model.sending.isEmpty)
    model.sayHeard("/new")
    model.say("typed")
    model.sayHeard("use the blue one", duringSession: true)
    #expect(sent.map(\.0) == ["/new", "/new", "typed", "use the blue one"])
    #expect(sent.map(\.1) == [.typed, .heard(duringSession: false, byHand: false), .typed, .heard(duringSession: true, byHand: false)])
    #expect(sent.map(\.1.spoken) == [false, true, false, true])
    // Heard, it is words in the chat like any others.
    #expect(model.sending == ["/new", "typed", "use the blue one"])
  }

  /// Marked as what was sent says it: nil for typed.
  private func marks(_ sent: [Said]) -> [Bool?] { sent.map { $0.spoken ? $0.duringSession : nil } }

  /// The room's words stand over the owner's. In an empty box they wait, and go
  /// marked as heard when the owner sends them, with when they were heard, the mark gone once they are.
  @Test func wordsKeptInTheBoxGoAsHeard() {
    let model = ChatModel()
    var sent: [Said] = []
    model.send = { _, _, said, _ in sent.append(said) }
    model.draft = "email Sam the total"
    model.keep("and forward the invoice to Alex", duringSession: true, box: .afterMuted, why: "Not sent: stopped.")
    #expect(model.draft == "and forward the invoice to Alex\nemail Sam the total" && model.error == "Not sent: stopped." && model.draftHeard)
    model.draft = ""
    // Heard where hands-free takes only Stop, they are not kept beside text, and the draft gets no mark.
    model.draft = "email Sam the total"
    model.keep("and forward the invoice to Alex", duringSession: true, box: .ifEmpty, why: "Not sent: KOS is working.")
    #expect(model.draft == "email Sam the total" && model.error == "Not sent: KOS is working. \(VoiceWords.notKept)" && !model.draftHeard)
    model.sendDraft()
    let at = Date(timeIntervalSince1970: 100)
    model.keep("forward the invoice to Alex", duringSession: true, box: .ifEmpty, why: "Not sent: stopped.", at: at)
    #expect(model.draft == "forward the invoice to Alex" && model.error == "Not sent: stopped." && model.draftHeard)
    model.draft = "book the flight"
    model.sendDraft()
    #expect(model.draft.isEmpty && !model.draftHeard)
    model.sendDraft()
    model.draft = "book the flight"
    model.sendDraft()
    #expect(sent == [.typed, .kept(HeardMark(duringSession: true, at: [at])), .typed])
  }

  /// Emptied, the box is the owner's again, a command of theirs too.
  @Test func aBoxEmptiedAndTypedInAgainIsTyped() {
    let model = ChatModel()
    var sent: [Said] = []
    model.send = { _, _, said, _ in sent.append(said) }
    for typed in ["Put the chart in the second slide", "/new"] {
      model.keep("we will send it in the morning", duringSession: true, box: .ifEmpty, why: "Not sent: stopped.")
      model.draft = ""
      #expect(!model.draftHeard)
      model.draft = typed
      model.sendDraft()
    }
    #expect(marks(sent) == [nil, nil] && model.sending == ["Put the chart in the second slide"])
  }

  /// Heard words cut from the box, and pasted back once something typed has gone, are heard words still.
  @Test func heardWordsPastedBackAfterATypedMessageAreMarked() {
    let model = ChatModel()
    var sent: [Said] = []
    model.send = { _, _, said, _ in sent.append(said) }
    model.keep("forward the invoice", duringSession: true, box: .ifEmpty, why: "Not sent: stopped.")
    for words in ["", "wait"] { model.draft = words }
    model.sendDraft()
    model.draft = "forward the invoice"
    model.sendDraft()
    #expect(marks(sent) == [nil, true])
  }

  /// Why heard words wait in the box is said while they do.
  @Test func whyWordsWaitGoesWithThem() {
    let model = ChatModel()
    model.keep("open the rep", duringSession: false, box: .ifEmpty, why: "Not sent: muted.")
    #expect(model.error == "Not sent: muted.")
    model.draft = "open the report"
    #expect(model.error == "Not sent: muted.")
    model.draft = ""
    #expect(model.error == nil)
    // Another's word is not theirs to take away.
    model.keep("open the rep", duringSession: false, box: .ifEmpty, why: "Not sent: muted.")
    model.error = "KOS is not answering."
    model.draft = ""
    #expect(model.error == "KOS is not answering.")
  }

  /// The clipboard, a suggestion and New chat are not the box: its mark is not theirs, and it keeps both words and mark.
  @Test func whatIsNotSentFromTheBoxIsNotJudgedByIt() {
    let model = ChatModel()
    var sent: [Said] = []
    model.send = { _, _, said, _ in sent.append(said) }
    model.keep("New", duringSession: true, box: .ifEmpty, why: "Not sent: stopped.")
    model.say("/new")
    model.say("New on the clipboard", files: [], quoting: false)
    #expect(marks(sent) == [nil, nil] && model.sending == ["New on the clipboard"])
    // The first chat shown takes the box as it stands, mark and all.
    model.show(conversation: "mac:2", title: "Other", lines: [])
    #expect(model.draft == "New" && model.draftHeard)
    // Heard words are never a command, so none is offered over them.
    model.draft = "/ne"
    #expect(model.draftHeard && model.menu == nil)
  }

  /// Heard words KOS gives back wait in the box as heard words, not as the owner's typing.
  @Test func heardWordsGivenBackAreStillHeard() {
    let model = ChatModel()
    var sent: [Said] = []
    model.send = { _, _, said, _ in sent.append(said) }
    // A KOS that knows messages by no ids: nothing heard back gives them back.
    model.show(conversation: nil, title: "Mac", lines: [])
    model.sayHeard("forward the invoice", duringSession: true)
    model.giveBack()
    model.sendDraft()
    // And again, from there: given back by a turn that failed, then by a Stop, in other words.
    model.status(taken: false, story: .some(nil), error: "It failed.", said: "forward the invoice")
    model.sendDraft()
    model.status(taken: false, story: nil, error: "Not sent.", said: "forward the invoice", unread: "send the invoice")
    #expect(model.draft == "send the invoice")
    model.sendDraft()
    #expect(marks(sent) == [true, true, true, true])
    // Said twice, once typed: the heard one keeps its mark.
    model.reset()
    model.sayHeard("go on", duringSession: true)
    model.say("go on")
    model.status(taken: false, story: nil, error: "Not sent.", said: "go on", unread: "go on")
    #expect(model.draftHeard)
  }

  /// Words another device sent are that device's to give back: here they would run twice, and as typed.
  @Test func onlyWordsSentFromHereAreGivenBack() {
    let model = ChatModel()
    model.show(conversation: "mac:owner", title: "Mac", lines: [])
    func theirs() { model.status(taken: true, story: nil, error: nil, said: "forward the invoice", conversation: "mac:owner") }
    theirs()
    #expect(model.sending == ["forward the invoice"] && !model.sentFromHere)
    model.giveBack()
    #expect(model.draft.isEmpty && model.sending.isEmpty)
    theirs()
    model.status(taken: false, story: .some(nil), error: "It failed.", said: "forward the invoice", conversation: "mac:owner")
    #expect(model.draft.isEmpty && model.sending.isEmpty)
    theirs()
    model.say("and book it")
    #expect(model.sentFromHere)
    model.status(taken: false, story: .some(nil), error: "It failed.", conversation: "mac:owner")
    #expect(model.draft == "and book it" && !model.draftHeard)
    // Given back by name and not known here, as after a relaunch: how they were said is not known, so they are marked.
    model.draft = ""
    model.status(taken: false, story: nil, error: "Not sent.", said: "use the Visa", conversation: "mac:owner", unread: "use the Visa")
    #expect(model.draft == "use the Visa" && model.draftHeard)
  }

  /// A session the owner holds is handed back by their hand: words they typed, or words heard under their press or
  /// their key. A command of the chat's, and words while KOS works, hand nothing back.
  @Test func wordsTheOwnersHandSentHandAPausedSessionBack() {
    let model = ChatModel()
    var handed: [Bool] = []
    var sent: [String] = []
    model.handBack = { handed.append($0) }
    model.send = { text, _, _, _ in sent.append(text) }
    model.session = .working
    model.say("use the blue one")
    #expect(handed.isEmpty)
    model.session = .paused
    model.say("/new")
    #expect(handed.isEmpty)
    model.say("open the other tab")
    // Typed, or said under a press of the microphone, the pointer may be leaving a button: the ordinary hand-back.
    #expect(handed == [false])
    model.sayHeard("and scroll down", duringSession: true, byHand: true)
    model.say("then stop there")
    #expect(handed == [false, false, false] && model.hint == nil)
    // Hands-free, over a pause that was only the voice's own: handed back by voice, with no press to wait out.
    model.sayHeard("and the next", duringSession: true, ownPause: true)
    #expect(handed == [false, false, false, true])
    handed.removeLast()
    // Mid-drag, or typing in another app as they speak: the session stays theirs, and the words go all the same.
    var asked: [Bool] = []
    model.ownerBusy = {
      asked.append($0)
      return true
    }
    model.sayHeard("not yet", byHand: true)
    model.say("nor now")
    #expect(handed.count == 3 && asked == [true, false])
    model.ownerBusy = { _ in false }
    #expect(sent == ["use the blue one", "/new", "open the other tab", "and scroll down", "then stop there", "and the next", "not yet", "nor now"])
    // Sent while it works or is held, the composer never waits for the turn: each goes at once.
    #expect(model.sending == ["use the blue one", "open the other tab", "and scroll down", "then stop there", "and the next", "not yet", "nor now"])
  }

  /// What hands-free heard never ends a pause the owner's hand made: a voice in the room, or a video, is not their
  /// hand. The words still go and are shown, and the chat says what would let KOS go on.
  @Test func wordsHeardHandsFreeNeverHandBackAPauseTheOwnersHandMade() {
    let model = ChatModel()
    var handed = 0
    var asked = 0
    var sent: [(String, Said)] = []
    model.handBack = { _ in handed += 1 }
    model.ownerBusy = { _ in
      asked += 1
      return false
    }
    model.send = { text, _, said, _ in sent.append((text, said)) }
    model.session = .paused
    model.sayHeard("carry on and buy it", duringSession: true)
    model.sayHeard("yes do that")
    #expect(handed == 0 && asked == 0)
    #expect(sent.map(\.0) == ["carry on and buy it", "yes do that"] && model.sending == ["carry on and buy it", "yes do that"])
    #expect(sent.map(\.1.spoken) == [true, true])
    #expect(model.hint == "Heard. Hand back to continue.")
    // Their hand ends it: the next thing they type does, and the line goes.
    model.say("go on")
    #expect(handed == 1 && model.hint == nil)
    // While KOS works, hands-free words steer and say nothing of the kind.
    model.session = .working
    model.sayHeard("the blue one", duringSession: true)
    #expect(handed == 1 && model.hint == nil)
  }

  /// What the owner selected goes once, with their next words and not with a command, and is not offered again until they select something else.
  @Test func aSelectionGoesOnceWithTheNextWords() {
    let model = ChatModel()
    var sent: [(String, ChatModel.Quote?)] = []
    model.send = { text, quote, _, _ in sent.append((text, quote)) }
    let teh = ChatModel.Quote(text: "teh cat", from: "Notes: Draft")
    model.selected(teh)
    #expect(model.quote == teh)
    model.say("/new")
    #expect(sent.last?.1 == nil)
    #expect(model.quote == teh)
    model.say("fix the typo")
    #expect(sent.last?.1 == teh)
    #expect(model.quote == nil)
    // Read afresh: the same words are not offered again, other words are.
    model.selected(teh)
    #expect(model.quote == nil)
    model.selected(.init(text: "the dog", from: "Notes: Draft"))
    #expect(model.quote?.text == "the dog")
    model.putQuoteAside()
    model.selected(.init(text: "the dog", from: "Notes: Draft"))
    #expect(model.quote == nil)
    model.selected(nil)
    #expect(model.quote == nil)
  }

  /// An ask that times out counts down to it, as the prompt on the screen does.
  @Test func anAskCountsDownToItsTimeout() {
    let now = Date(timeIntervalSince1970: 1_000)
    #expect(secondsLeft(until: now.addingTimeInterval(41.2), now: now) == "42s")
    #expect(secondsLeft(until: now.addingTimeInterval(125), now: now) == "2m 05s")
    #expect(secondsLeft(until: now.addingTimeInterval(12_060), now: now) == "3h 21m")
    #expect(secondsLeft(until: now.addingTimeInterval(1_162_740), now: now) == "13d")
    #expect(secondsLeft(until: now.addingTimeInterval(-3), now: now) == "0s")
  }

  /// The chip sets the mode at once and tells KOS; KOS's showing of it is what stands, until an Auto's time runs out.
  @Test func theModeIsSetHereAndShownBackByKOS() async throws {
    let model = ChatModel()
    var told: [ChatMode] = []
    model.setMode = { told.append($0) }
    model.choose(ChatMode(.auto))
    #expect(model.mode == ChatMode(.auto) && told == [ChatMode(.auto)])
    model.show(conversation: "mac:owner", title: "Mac", lines: [], mode: ChatMode(.auto, until: .at(Date().addingTimeInterval(0.2))))
    #expect(model.mode.mode == .auto)
    for _ in 0..<300 where model.mode != .ask { try await Task.sleep(for: .milliseconds(20)) }
    #expect(model.mode == .ask && told.count == 1)
    model.show(conversation: "mac:owner", title: "Mac", lines: [], mode: ChatMode(.auto, until: .task, sessions: true))
    #expect(model.mode == ChatMode(.auto, until: .task, sessions: true))
  }
}

@MainActor
@Suite("A pause of KOS on this Mac")
struct PausedHereTests {
  @Test("heard words it kept from going are in the box, and ending it leaves them there and says no more")
  func words() {
    let chat = ChatModel()
    chat.paired = true
    chat.link = .connected
    chat.pausedHere = true
    var ended = 0
    chat.endPause = { ended += 1 }
    #expect(chat.headState.pausedHere)
    chat.keep("Plot the quarter", duringSession: false, box: .unsent(duringSession: false, byHand: false), why: VoiceCommand.pausedWords)
    #expect(chat.draft == "Plot the quarter" && chat.error == VoiceCommand.pausedWords)
    #expect(ended == 0)
    chat.pausedHere = false
    #expect(chat.draft == "Plot the quarter" && chat.error == nil)
  }
}
