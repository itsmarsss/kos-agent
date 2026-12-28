import DeviceCore
import Foundation
import Testing

@testable import DeviceKit

/// When a chat is blank, and what of KOS's is not drawn in one just made.
@MainActor
@Suite("The empty chat")
struct EmptyChatTests {
  @Test func itsTypesAreTheTables() {
    #expect([KOSType.table, .row, .detail, .dense, .body].map(\.rawValue) == [14, 16, 12, 13, 15])
  }

  /// New chat is answered by the empty chat, not by a note; another command's answer is still said.
  @Test func aNewChatIsItsOwnAnswer() {
    let model = ChatModel()
    model.show(conversation: "a", title: "Trip", lines: [.you("hi", files: []), .kos("Hello.")])
    #expect(!model.blank)
    model.say("/new")
    model.show(conversation: "b", title: "New chat", lines: [], notice: (text: "Started “New chat”.", from: nil, waiting: false), answering: "/new")
    #expect(model.notices.isEmpty && model.blank && !model.working)
    model.say("/model")
    model.show(conversation: "b", title: "New chat", lines: [], notice: (text: "On the large model.", from: nil, waiting: false), answering: "/model")
    #expect(model.notices.map(\.text) == ["On the large model."] && !model.blank)
  }

  @Test func whatIsOnItsWayOrWaitsIsNoBlankChat() {
    let model = ChatModel()
    #expect(model.blank && !model.read)
    model.show(conversation: nil, title: "Mac", lines: [])
    #expect(model.blank && model.read)
    model.say("What am I looking at?")
    #expect(!model.blank)
    model.reset()
    #expect(model.blank && !model.read)
    model.ask(.init(id: "7", tool: "shell.run"))
    #expect(!model.blank)
  }

  private func shown(_ id: String = "a", place: ChatModel.Place? = nil, running: Bool = false) -> ChatModel {
    let model = ChatModel()
    model.paired = true
    model.link = .connected
    model.chats([.init(id: id, title: "New chat", updated: Date(), place: place)])
    model.show(conversation: id, title: "New chat", lines: [], running: running)
    return model
  }

  /// In a chat with KOS alone, once KOS has shown it and can take one.
  @Test func whatMayBeAskedIsOfferedWhereItFits() {
    #expect(shown().asksOffered && shown(place: .kos).asksOffered)
    #expect(!shown(place: .project("Garden")).asksOffered && !shown(place: .blob("scout")).asksOffered)
    let model = shown()
    model.link = .offline("KOS is not answering.")
    #expect(!model.asksOffered && model.blank && model.whyOff == "Can't reach KOS")
    model.link = .connected
    #expect(model.whyOff.isEmpty)
    model.silent = true
    #expect(!model.asksOffered && model.whyOff == "Cannot talk here yet")
    model.silent = false
    model.pausedHere = true
    #expect(!model.asksOffered)
    model.pausedHere = false
    #expect(model.asksOffered)
    model.reset()
    #expect(!model.asksOffered)
  }

  /// Its first turn runs, begun here or somewhere else: nothing is offered, before a word of it is in the chat.
  @Test func nothingIsOfferedWhileTheFirstTurnRuns() {
    let running = shown(running: true)
    #expect(running.working && !running.asksOffered && !running.blank)
    running.status(taken: false, story: .some(nil), error: nil, conversation: "a")
    #expect(!running.working && running.asksOffered)
    // An older KOS says it only by what it tells of the turn after.
    let elsewhere = shown()
    elsewhere.status(taken: true, story: nil, error: nil, said: "Plan the week", conversation: "a", command: false)
    #expect(!elsewhere.asksOffered && !elsewhere.blank)
    let told = shown()
    told.status(taken: false, story: .some("› Read the calendar"), error: nil, conversation: "a")
    #expect(!told.asksOffered && !told.blank)
  }

  /// One asked goes at once, and if it cannot be sent its words are in the box.
  @Test func oneAskedGoesAndIsKeptIfItFails() {
    let model = shown()
    model.say("What am I looking at?")
    #expect(!model.asksOffered)
    model.giveBack("KOS did not answer.")
    #expect(model.draft == "What am I looking at?" && model.error == "KOS did not answer.")
  }
}
