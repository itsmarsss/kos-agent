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

  private func place(_ chat: ChatModel) throws -> OpenSteps.Place { try #require(chat.items.compactMap(chat.steps(of:)).last) }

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
  @Test func openStepsStayOpenAsTheTurnEnds() throws {
    let chat = chat()
    tell(chat, "› Read a")
    let running = try place(chat)
    #expect(!chat.opened.isOpen(running))
    chat.opened.toggle(running)
    let steps = ChatModel.Line.steps([.init(summary: "Read a")])
    chat.show(
      conversation: "c", title: "KOS",
      lines: [.you("Before", files: []), steps, .kos("Done."), .you("Run the checks", files: []), steps, .kos("One more."), steps, .kos("All green.")])
    let places = chat.items.compactMap(chat.steps(of:))
    #expect(places.map(chat.opened.isOpen) == [false, true, true])
    chat.opened.toggle(places[1])
    #expect(places.map(chat.opened.isOpen) == [false, false, true])
  }
}
