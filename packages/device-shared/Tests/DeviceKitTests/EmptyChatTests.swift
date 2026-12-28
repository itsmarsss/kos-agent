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

  /// A chat the list does not hold may be a project's or a blob's; one just made here is with KOS.
  @Test func aChatNotInTheListOffersNothingUnlessItWasJustMade() {
    let model = ChatModel()
    model.paired = true
    model.link = .connected
    model.show(conversation: "a", title: "New chat", lines: [])
    #expect(model.blank && !model.asksOffered)
    model.chats([.init(id: "a", title: "New chat", updated: Date(), place: .kos)])
    #expect(model.asksOffered)
    model.say("/n")
    model.show(conversation: "b", title: "New chat", lines: [], answering: "/n")
    #expect(model.asksOffered)
    // The list has the last word.
    model.chats([.init(id: "b", title: "New chat", updated: Date(), place: .project("Garden"))])
    #expect(!model.asksOffered)
  }

  /// "/n" is "/new": what is said next waits for the chat it makes, and does not go to the one left.
  @Test func theShortFormStartsAChatToo() {
    for start in ["/new", "/n"] {
      let model = shown()
      model.say(start)
      #expect(model.sending.isEmpty)
      model.say("find the deck")
      model.show(conversation: "b", title: "New chat", lines: [], notice: (text: "Started “New chat”.", from: nil, waiting: false), answering: start)
      #expect(model.sending == ["find the deck"] && model.working && model.notices.isEmpty, "\(start)")
    }
  }

  /// A turn KOS showed as running is over once it shows the chat without it, though the owner's words came last.
  @Test func aTurnShownRunningEndsWithAShowThatHasNone() {
    let model = shown()
    let asked: [ChatModel.Line] = [.you("tidy", files: [])]
    model.show(conversation: "a", title: "Tidy", lines: asked, running: true)
    model.status(taken: false, story: .some("› Look at the screen"), error: nil, said: "tidy", conversation: "a")
    #expect(model.working && model.foot != nil)
    model.show(conversation: "a", title: "Tidy", lines: asked)
    #expect(!model.working && model.foot == nil && model.stories.isEmpty)
    // Words still on their way are KOS's to take yet.
    model.show(conversation: "a", title: "Tidy", lines: asked, running: true)
    model.say("and the notes")
    model.show(conversation: "a", title: "Tidy", lines: asked)
    #expect(model.working && model.sending == ["and the notes"])
    // An older KOS never says it: what is known of the turn stays.
    let older = shown()
    older.status(taken: false, story: .some("› Look at the screen"), error: nil, conversation: "a")
    older.show(conversation: "a", title: "Tidy", lines: asked)
    #expect(older.working)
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
    // Words begun in the box meanwhile stay, after them.
    let begun = shown()
    begun.draft = "and the notes"
    begun.say("What am I looking at?")
    #expect(begun.draft == "and the notes")
    begun.giveBack("KOS did not answer.")
    #expect(begun.draft == "What am I looking at?\nand the notes")
  }
}
