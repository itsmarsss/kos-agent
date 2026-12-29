import AppKit
import DeviceCore
@testable import DeviceKit
import SwiftUI
import Testing

@testable import DeviceUI

/// A message's menu in KOS for Mac's window, in every state, as the other surfaces draw it.
@MainActor
@Suite("A message's menu in the window")
struct MessageMenuRenderTests {
  private static let last = "Move the rollback test to Thursday, and tell Bo it needs the spare box from ten"
  private static let reply = "Moved to Thursday at 10:00 AM. Bo has the note."

  private static func chat(running: Bool = false, rewinds: Bool = true, files: [String] = []) -> ChatModel {
    let model = ChatModel()
    model.paired = true
    model.link = .connected
    let day = Calendar.current.startOfDay(for: Date()), at = { (minute: Double) in day.addingTimeInterval((21 * 60 + minute) * 60) }
    let steps = ChatModel.Line.steps([.init(summary: "Read notes/plan.md"), .init(summary: "List notes"), .init(summary: "Check the spare box")])
    let lines: [ChatModel.Line] = [
      .you("What is still open for Friday?", files: []), steps, .kos("Two things are open:\n\n1. **Release notes**: Ana has the draft\n2. **Rollback test**: not run since `v2.3`"),
      .you(last, files: files), .steps([.init(summary: "Move the test"), .init(summary: "Write to Bo")]), .kos(reply),
    ]
    let shown = running ? Array(lines.prefix(4)) : lines
    model.show(
      conversation: "c", title: "Friday launch checklist", lines: shown, times: [at(38), nil, at(38), at(41), nil, at(41)],
      named: shown.enumerated().map { i, line in line.isOwner ? .init(number: i / 3, at: Double(i)) : nil }, takesChat: true, ids: true, rewinds: rewinds, running: running)
    if running { model.status(taken: false, story: .some("› Write to Bo"), error: nil, said: last, conversation: "c") }
    return model
  }

  private static func drawn(_ model: ChatModel, _ reached: ReachedMessage? = nil, theme: NSAppearance.Name = .darkAqua) -> Drawn {
    let drawn = Drawn(ChatView(model: model).environment(\.reachedMessage, reached), size: ChatView.size)
    drawn.window.appearance = NSAppearance(named: theme)
    return drawn
  }

  private static func item(_ words: String, _ model: ChatModel) throws -> ChatModel.Item { try #require(model.items.first { model.message($0)?.words == words }) }

  private static func queued(_ model: ChatModel) {
    model.say("And book the room")
    model.status(taken: true, story: nil, error: nil, said: "And book the room", mid: model.sentKeys.last, conversation: "c")
    model.status(taken: false, story: .some(MessageSaid.queuedStory), error: nil, said: "And book the room", mid: model.sentKeys.last, conversation: "c")
  }

  @Test func everyState() async throws {
    let states: [(name: String, reached: ReachedMessage?, make: () throws -> ChatModel)] = [
      ("rest", nil, { Self.chat() }),
      ("reached", .init(words: Self.last), { Self.chat() }),
      ("last", .init(words: Self.last, open: true), { Self.chat() }),
      ("earlier", .init(words: "What is still open for Friday?", open: true), { Self.chat() }),
      ("reply", .init(words: Self.reply), { Self.chat() }),
      ("older", .init(words: Self.last), { Self.chat(rewinds: false) }),
      ("working", .init(words: Self.last), { Self.chat(running: true) }),
      ("queued", .init(words: "And book the room", open: true), { let m = Self.chat(running: true); Self.queued(m); return m }),
      ("editing", nil, { let m = Self.chat(); m.edit(try Self.item(Self.last, m)); return m }),
      ("editing-files", nil, { let m = Self.chat(files: ["box.jpg", "plan.pdf"]); m.edit(try Self.item(Self.last, m)); return m }),
      ("editing-new", nil, { let m = Self.chat(); m.edit(try Self.item("What is still open for Friday?", m)); return m }),
      ("editing-queued", nil, { let m = Self.chat(running: true); m.selected(.init(text: "Room 4 is free from ten", from: "Notes")); Self.queued(m); m.unqueued(m.sentKeys.last!, in: "c", taken: true, words: nil); return m }),
      ("sent-again", nil, { let m = Self.chat(); m.retry(try Self.item(Self.last, m)); return m }),
    ]
    for (name, reached, make) in states {
      for theme in [NSAppearance.Name.darkAqua, .aqua] {
        let drawn = Self.drawn(try make(), reached, theme: theme)
        await drawn.until(turns: 25) { false }
        try drawn.save("message-\(name)-\(theme == .aqua ? "light" : "dark")")
      }
    }
  }

  @Test func theMenusEditPutsTheWordsInTheBoxUnderEditing() async throws {
    let model = Self.chat()
    let drawn = Self.drawn(model, .init(words: Self.last, open: true))
    await drawn.until { drawn.element("Retry") != nil }
    #expect(drawn.frames["Edit"]!.minY < drawn.frames["Retry"]!.minY)
    #expect(drawn.element("Edit")?.press() == true)
    await drawn.until { drawn.element(MessageMenu.Words.cancel) != nil }
    #expect(model.editing != nil && model.draft == Self.last && drawn.element("Retry") == nil && drawn.element("Editing") != nil)
    #expect(drawn.element(MessageMenu.Words.cancel)?.press() == true)
    await drawn.until { drawn.element("Editing") == nil }
    #expect(model.editing == nil && model.draft.isEmpty && drawn.element("Editing") == nil)
  }

  @Test func nothingUnderAMessageAndTheRoomAfterTheOwnersWords() throws {
    let drawn = Self.drawn(Self.chat())
    let words = try #require(drawn.frames["What is still open for Friday?"]), steps = try #require(drawn.elements.first { $0.words.hasPrefix("3 steps") }?.frame)
    #expect(abs(steps.minY - words.maxY - MessageMenu.Look.after) < 1, "\(words) \(steps)")
  }

  /// VoiceOver has the menu's entries on the message itself.
  @Test func voiceOverHasTheSameEntries() throws {
    let drawn = Self.drawn(Self.chat())
    let node = try #require(drawn.element(Self.last)?.node)
    let actions = (node.value(forKey: "accessibilityCustomActions") as? [NSAccessibilityCustomAction] ?? []).map(\.name)
    #expect(actions == ["Copy", "Edit", "Retry"])
  }

  /// Full Keyboard Access finds the mark of every message with nothing over it.
  @Test func theMarksAreThereForTheKeyboard() {
    let drawn = Self.drawn(Self.chat())
    let marks = drawn.elements.filter { [MessageMenu.Words.more, MessageMenu.Words.copy].contains($0.words) }.map(\.words)
    #expect(marks.filter { $0 == "More" }.count == 2 && marks.filter { $0 == "Copy" }.count == 2)
  }

  /// KOS begins the message the menu is open on, and all there is left is Copy: the menu shuts, for good.
  @Test func theMenuShutsAsWhatItHoldsChanges() async throws {
    let model = Self.chat()
    let drawn = Self.drawn(model, .init(words: Self.last, open: true))
    await drawn.until { drawn.element("Retry") != nil }
    model.link = .offline("")
    await drawn.until { drawn.element("Retry") == nil }
    #expect(drawn.element("Retry") == nil)
    model.link = .connected
    await drawn.turns()
    #expect(drawn.element("Retry") == nil)
  }

  @Test func escapeStopsAnEditAndGivesTheDraftBack() async throws {
    let model = Self.chat()
    model.draft = "Water the basil"
    let drawn = Self.drawn(model)
    model.edit(try Self.item(Self.last, model))
    await drawn.until { drawn.element("Editing") != nil }
    let escape = try #require(
      NSEvent.keyEvent(
        with: .keyDown, location: .zero, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: drawn.window.windowNumber, context: nil, characters: "\u{1b}",
        charactersIgnoringModifiers: "\u{1b}", isARepeat: false, keyCode: 53))
    // Again on each try: tests at the same main actor share one editor, and another's can take the keys.
    for _ in 0..<20 where model.editing != nil {
      drawn.window.makeFirstResponder(try #require(drawn.fields.first { $0.isEditable }))
      if !drawn.window.performKeyEquivalent(with: escape) { drawn.window.sendEvent(escape) }
      await drawn.until(turns: 10) { model.editing == nil }
    }
    #expect(model.editing == nil && model.draft == "Water the basil")
  }
}
