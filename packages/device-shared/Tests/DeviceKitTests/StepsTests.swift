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

  /// The turn on the go with an ask up for each of `asked`, each come in as its line waits.
  private func asking(_ story: String, _ asked: (id: String, words: String)...) -> ChatModel {
    let chat = chat()
    tell(chat, story)
    for (id, words) in asked { chat.ask(ChatModel.Ask(id: id, tool: "shell.run", summary: words)) }
    return chat
  }

  private func ends(_ chat: ChatModel) -> [TurnStep.End?] { chat.stories.last?.steps.map(\.end) ?? [] }

  /// Each of the table's turns, as a KOS from before a step's end tells it: its story, and its asks as they come and go.
  @Test func anAskGoneWithNoYesEndsTheStepTheTableSays() throws {
    struct Table: Decodable {
      struct Steps: Decodable { let undone: [Turn] }
      struct Turn: Decodable {
        let tells: [Tell]
        let ends: [String?]
      }
      struct Tell: Decodable { let story: [String]?, ask, asked, pressed, left, `as`: String? }
      let steps: Steps
    }
    let url = URL(fileURLWithPath: #filePath).deletingLastPathComponent().appendingPathComponent("../../../shared/fixtures/chatpieces.json").standardized
    let turns = try JSONDecoder().decode(Table.self, from: Data(contentsOf: url)).steps.undone
    #expect(!turns.isEmpty)
    for turn in turns {
      let chat = chat()
      for told in turn.tells {
        if let story = told.story { tell(chat, story.joined(separator: "\n")) }
        if let id = told.ask { chat.ask(ChatModel.Ask(id: id, tool: "shell.run", summary: told.asked)) }
        if let id = told.pressed { chat.answer(id, approved: true, from: .card) }
        if let id = told.left { chat.settled(id, told.as == "lapsed" ? "expired" : told.as) }
      }
      #expect(ends(chat).map { $0?.rawValue } == turn.ends, "\(turn)")
    }
  }

  /// An ask whose step was never seen to wait marks none, nor do two while one step waits.
  @Test func anAskWithNoStepOfItsOwnMarksNone() {
    let late = asking("› Run c", ("a1", "Run c"))
    late.settled("a1", "denied")
    #expect(ends(late) == [nil] && late.stepAtWork == "Run c")
    for other in ["Run c", "List b"] {
      let two = chat()
      for (id, words) in [("a1", "Run c in ~/notes"), ("a2", other + " in ~/notes")] { two.ask(ChatModel.Ask(id: id, tool: "shell.run", summary: words)) }
      tell(two, "› Run c (in notes) · waiting on you")
      two.settled("a1", "denied")
      #expect(ends(two) == [nil])
    }
  }

  /// One answered here waits on its step until KOS says so: the other is not tied to that step in its place.
  @Test(arguments: [true, false]) func anAskJustAnsweredKeepsItsStepFromAnother(pressed: Bool) {
    let chat = chat()
    for id in ["a1", "a2"] { chat.ask(ChatModel.Ask(id: id, tool: "shell.run", summary: "Run c")) }
    // Pressed here, or on another of the phone's pages.
    if pressed { chat.answer("a1", approved: true, from: .card) } else { chat.settled("a1") }
    tell(chat, "› Run c · waiting on you")
    chat.settled("a1", "approved")
    tell(chat, "› Run c")
    chat.settled("a2", "denied")
    #expect(ends(chat) == [nil] && chat.stepAtWork == "Run c")
  }

  /// A press is not KOS's word: someone else's yes may have come first, and the step run.
  @Test func aDenialPressedHereEndsNothingUntilKOSSaysIt() {
    let chat = asking("› Run c · waiting on you", ("a1", "Run c"))
    chat.answer("a1", approved: false, from: .card)
    #expect(ends(chat) == [nil])
    chat.settled("a1", "approved")
    tell(chat, "› Run c")
    #expect(ends(chat) == [nil] && chat.stepAtWork == "Run c")
    let denied = asking("› Run c · waiting on you", ("a1", "Run c"))
    denied.answer("a1", approved: false, from: .card)
    denied.settled("a1", "denied")
    tell(denied, "› Run c")
    #expect(ends(denied) == [.denied] && denied.stepAtWork == nil)
    // Closed by KOS with no word beside it, it ran.
    tell(denied, "› Run c · 5s (done)")
    #expect(ends(denied) == [nil])
    tell(denied, "› Run c · 5s (failed)")
    #expect(ends(denied) == [.failed])
  }

  @Test func ofTwoLikeAsksTheOneDeniedEnds() {
    let chat = asking("› Run c · waiting on you", ("a1", "Run c"))
    chat.answer("a1", approved: true, from: .card)
    tell(chat, "› Run c\n› Run c · waiting on you")
    chat.ask(ChatModel.Ask(id: "a2", tool: "shell.run", summary: "Run c"))
    chat.settled("a1", "approved")
    chat.settled("a2", "denied")
    tell(chat, "› Run c\n› Run c")
    #expect(ends(chat) == [nil, .denied])
    // Both asked at once, neither is known from the other: none is said to be denied.
    let both = asking("› Run c · waiting on you\n› Run c · waiting on you", ("a1", "Run c"), ("a2", "Run c"))
    both.settled("a2", "denied")
    #expect(ends(both) == [nil, nil])
  }

  /// Its line ended under other words than it asked with, the step beside it is not its.
  @Test func aDenialMarksNoOtherStep() {
    for other in ["› Read b", "› Read b · 3s so far"] {
      let chat = asking("› Run c (in notes) · waiting on you", ("a1", "Run c in ~/notes"))
      tell(chat, "› Run c (in notes) · denied (done)\n\(other)")
      chat.settled("a1", "denied")
      #expect(ends(chat) == [.denied, nil] && chat.stepAtWork == "Read b")
      // Never seen as it waited, it is known still less.
      let late = asking("› Run c (in notes) · denied (done)\n\(other)", ("a1", "Run c in ~/notes"))
      late.settled("a1", "denied")
      #expect(ends(late) == [.denied, nil] && late.stepAtWork == "Read b")
    }
  }

  /// The Deny that never reached KOS: the ask comes back, and is approved.
  @Test(arguments: [true, false]) func anAskThatIsBackHasItsStepBack(asksAgain: Bool) {
    let chat = asking("› Run c · waiting on you", ("a1", "Run c"))
    chat.settled("a1", "denied")
    #expect(ends(chat) == [.denied])
    if asksAgain {
      chat.ask(ChatModel.Ask(id: "a1", tool: "shell.run", summary: "Run c"))
      #expect(ends(chat) == [nil])
    }
    chat.settled("a1", "approved")
    tell(chat, "› Run c")
    #expect(ends(chat) == [nil] && chat.stepAtWork == "Run c")
  }
}
