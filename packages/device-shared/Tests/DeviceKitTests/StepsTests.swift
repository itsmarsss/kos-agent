import DeviceCore
import Foundation
import Testing

@testable import DeviceKit

/// A turn's steps in the chat: their clocks, and the rows the owner opened, as the turn runs and ends.
@MainActor
@Suite("A chat's steps")
struct StepsTests {
  private func chat() -> ChatModel {
    let chat = ChatModel()
    chat.show(conversation: "c", title: "KOS", lines: [])
    chat.say("Run the checks")
    return chat
  }

  private func tell(_ chat: ChatModel, _ story: String) { chat.status(taken: false, story: .some(story), error: nil, said: "Run the checks", conversation: "c") }

  /// Whether each list of steps in the thread is open, from the top.
  private func open(_ chat: ChatModel) -> [Bool] { chat.items.compactMap(chat.steps(of:)).map(chat.opened.isOpen) }

  private func press(_ chat: ChatModel, _ at: Int) { chat.opened.toggle(chat.items.compactMap(chat.steps(of:))[at]) }

  private let steps = ChatModel.Line.steps([.init(summary: "Read a")])
  private func you(_ words: String) -> ChatModel.Line { .you(words, files: []) }

  /// The table's chip, as the kit's sizes have it.
  @Test func theChipIsTheTablesSize() throws {
    struct Table: Decodable {
      struct Steps: Decodable { let look: Look }
      struct Look: Decodable { let pointer, finger: Size }
      struct Size: Decodable { let height, pad: Double }
      let steps: Steps
    }
    let url = URL(fileURLWithPath: #filePath).deletingLastPathComponent().appendingPathComponent("../../../shared/fixtures/chatpieces.json").standardized
    let look = try JSONDecoder().decode(Table.self, from: Data(contentsOf: url)).steps.look
    for (size, of) in [(ChipSize.desk, look.pointer), (.finger, look.finger)] { #expect(size.height == of.height && size.ends == of.pad) }
  }

  @Test func aStepAtWorkCountsFromWhenItWasFirstSeen() throws {
    let chat = chat()
    tell(chat, "› Read a")
    let since = try #require(chat.stories.last?.steps.last?.since)
    // Told again, its clock goes on; one that starts beside it has its own.
    tell(chat, "› Read a · 30s so far\n› Run c · 1m 04s so far")
    let steps = try #require(chat.stories.last?.steps)
    #expect(steps[0].since == since)
    let begun = try #require(steps[1].since)
    #expect(abs(Date().timeIntervalSince(begun) - 64) < 5)
    #expect(steps[1].running(at: begun.addingTimeInterval(9.7)) == "9s" && steps[1].running(at: begun.addingTimeInterval(0.9)) == nil)
    // Over, or waiting on the owner, it counts nothing.
    tell(chat, "› Read a (done)\n› Run c · waiting on you")
    #expect(chat.stories.last?.steps.allSatisfy { $0.since == nil } == true)
  }

  /// The call an ask holds is no step until it is decided, and one denied says so.
  @Test func aHeldStepIsNotOnTheChip() throws {
    let chat = chat()
    tell(chat, "› Run c · waiting on you")
    chat.ask(ChatModel.Ask(id: "a1", tool: "shell.run"))
    #expect(try TurnSteps.shown(#require(chat.stories.last).steps).isEmpty && chat.stepAtWork == nil && chat.foot == nil)
    chat.settled("a1")
    tell(chat, "› Run c · denied (done)")
    let steps = try #require(chat.stories.last?.steps)
    #expect(TurnSteps.chip(steps, runs: true, open: false)?.words == "1 step · Denied")
  }

  /// Opened while the turn runs, they stay open as it ends, in every part of it; shut one by one from there.
  @Test func openStepsStayOpenAsTheTurnEnds() {
    let chat = chat()
    chat.show(conversation: "c", title: "KOS", lines: [you("Before"), steps, .kos("Done.")])
    tell(chat, "› Read a")
    #expect(open(chat) == [false, false])
    press(chat, 1)
    chat.show(conversation: "c", title: "KOS", lines: [you("Before"), steps, .kos("Done."), you("Run the checks"), steps, .kos("One more."), steps, .kos("All green.")])
    #expect(open(chat) == [false, true, true])
    press(chat, 1)
    // As the chat grows, and loses its first lines, each stays as it was put.
    chat.show(conversation: "c", title: "KOS", lines: [you("Run the checks"), steps, .kos("One more."), steps, .kos("All green."), you("And now?"), steps, .kos("Yes.")])
    #expect(open(chat) == [false, true, false])
  }

  /// Words the owner said to the running turn stand between its steps: all of them are its.
  @Test func openStepsStayOpenPastWordsSaidMeanwhile() {
    let chat = chat()
    tell(chat, "› Read a")
    press(chat, 0)
    chat.show(conversation: "c", title: "KOS", lines: [you("Run the checks"), steps, you("Only the fast ones")], running: true)
    #expect(open(chat).last == true)
    chat.show(conversation: "c", title: "KOS", lines: [you("Run the checks"), steps, you("Only the fast ones"), steps, .kos("All green.")])
    #expect(open(chat) == [true, true])
  }

  /// The same words said twice are two turns: what was opened of one is not of the other, there or in another chat.
  @Test func theSameWordsTwiceOpenNothingOfEachOther() {
    let chat = ChatModel()
    chat.show(conversation: "c", title: "KOS", lines: [])
    let say = { (story: String?) in chat.status(taken: false, story: .some(story), error: nil, said: "continue", conversation: "c") }
    say("› Read a")
    press(chat, 0)
    say(nil)
    chat.show(conversation: "c", title: "KOS", lines: [you("continue"), steps, .kos("Done.")])
    #expect(open(chat) == [true])
    chat.status(taken: true, story: nil, error: nil, said: "continue", conversation: "c")
    say("› Read a")
    #expect(open(chat) == [true, false])
    chat.show(conversation: "c", title: "KOS", lines: [you("continue"), steps, .kos("Done."), you("continue"), steps, .kos("Done.")])
    #expect(open(chat) == [true, false])
    chat.show(conversation: "d", title: "KOS", lines: [you("continue"), steps, .kos("Done.")])
    #expect(open(chat) == [false])
  }

  /// A turn KOS began has no words to be known by: its steps are its own all the same, whichever of the two comes first,
  /// its end or its lines.
  @Test(arguments: [true, false]) func aTurnOfKOSsOwnKeepsItsSteps(endsFirst: Bool) {
    let chat = ChatModel()
    chat.show(conversation: "c", title: "KOS", lines: [you("Before"), steps, .kos("Done.")])
    let own = { (story: String?) in chat.status(taken: false, story: .some(story), error: nil, conversation: "c") }
    own("› Read a")
    press(chat, 1)
    if endsFirst { own(nil) }
    chat.show(conversation: "c", title: "KOS", lines: [you("Before"), steps, .kos("Done."), steps, .kos("Backed up.")])
    #expect(open(chat) == [false, true])
    if !endsFirst { own(nil) }
    own("› Read a")
    #expect(open(chat) == [false, true, false])
  }

  /// An older KOS leaves the line of a call whose ask was denied as one at work. Its ask gone, it is over here.
  @Test(arguments: ["denied", "expired"]) func aDeniedStepOfAnOlderKOSIsNotAtWork(outcome: String) {
    let chat = chat()
    tell(chat, "› Read a (done)\n› Run c · waiting on you")
    chat.ask(ChatModel.Ask(id: "a1", tool: "shell.run", title: "Run c"))
    // Decided on another of the phone's pages, KOS says how after.
    if outcome == "denied" { chat.settled("a1") }
    chat.settled("a1", outcome)
    for story in ["› Read a (done)\n› Run c", "› Read a (done)\n› Run c\nI left it alone.", "› Read a (done)\n› Run c\n› List b"] {
      tell(chat, story)
      #expect(chat.stories.last?.steps[1].end == (outcome == "denied" ? .denied : .lapsed), "\(story)")
    }
    #expect(chat.stepAtWork == "List b")
    // Asked again, the same call is a step of its own.
    tell(chat, "› Read a (done)\n› Run c\n› List b (done)\n› Run c")
    #expect(chat.stories.last?.steps.map(\.end) == [nil, outcome == "denied" ? .denied : .lapsed, nil, nil] && chat.stepAtWork == "Run c")
  }

  @Test func aDenialHereIsSaidAtOnceAndAYesIsNot() {
    for approved in [true, false] {
      let chat = chat()
      tell(chat, "› Run c")
      chat.ask(ChatModel.Ask(id: "a1", tool: "shell.run", title: "Run c"))
      chat.answer("a1", approved: approved)
      tell(chat, "› Run c")
      #expect(chat.stepAtWork == (approved ? "Run c" : nil))
    }
  }
}
