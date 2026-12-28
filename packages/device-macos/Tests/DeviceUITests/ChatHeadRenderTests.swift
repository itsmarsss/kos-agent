import AppKit
import DeviceCore
@testable import DeviceKit
import SwiftUI
import Testing

@testable import DeviceUI

/// The chat window's header in each state, as the other surfaces draw theirs.
extension RenderTests {
  /// One chat, put in each state of `ChatHead`.
  private static let states: [(name: String, put: @MainActor (ChatModel) -> Void)] = [
    ("rest", { _ in }),
    ("working", { $0.status(taken: false, story: .some("› Read notes/release.md"), error: nil, said: "Yes, run it", conversation: "c") }),
    ("needs", { $0.ask(headAsk) }),
    ("outside", { $0.readOutside(true) }),
    ("both", { $0.ask(headAsk); $0.readOutside(true) }),
    ("away", { $0.link = .offline("KOS is not answering.") }),
    ("paused", { $0.pausedHere = true }),
    ("paused-refused", { $0.pausedHere = true; $0.keep("Plot the quarter by region", duringSession: false, box: .append, why: VoiceCommand.pausedWords) }),
    ("connecting", { $0.link = .connecting }),
    ("off", { $0.link = .disconnected }),
    ("new", { $0.show(conversation: nil, title: "KOS", lines: []) }),
    ("long", { $0.ask(headAsk); $0.readOutside(true); $0.show(conversation: "c", title: "Friday launch checklist for the Northwind release", lines: $0.lines); $0.readOutside(true) }),
    ("several", { $0.kosChoices = [.init(id: "a", name: "studio.local"), .init(id: "b", name: "box")]; $0.kosName = "studio.local" }),
  ]

  private static let headAsk = ChatModel.Ask(id: "7", tool: "exec", title: "Run: ./rollback.sh --box spare --release v2.3", steps: [[.text("./rollback.sh --box spare --release v2.3")]], notice: "A command that may write", warns: true, always: "Always allow rollback.sh", expires: Date().addingTimeInterval(1800), chat: "c")

  static func headChat() -> ChatModel {
    let model = ChatModel()
    model.paired = true
    model.link = .connected
    model.show(
      conversation: "c", title: "Friday launch checklist",
      lines: [
        .you("What is still open for Friday?", files: []), .steps([.init(summary: "Read notes/release.md"), .init(summary: "List notes")]),
        .kos("Two things are open:\n\n1. **Release notes**: Ana has the draft\n2. **Rollback test**: not run since `v2.3`\n\nWant me to run the rollback test?"), .you("Yes, run it", files: []),
      ])
    return model
  }

  @Test func theChatsHeader() throws {
    for (name, put) in Self.states {
      let model = Self.headChat()
      put(model)
      let size = try render("head-\(name)", ChatView(model: model), height: ChatView.size.height, width: ChatView.size.width)
      #expect(size.height == ChatView.size.height)
    }
    let trusted = Self.headChat()
    trusted.ask(Self.headAsk)
    trusted.readOutside(true)
    _ = try render("head-card", ChatView(model: trusted, opened: .marks), height: ChatView.size.height, width: ChatView.size.width, settle: true)
  }

  @Test func theWindowsChats() throws {
    let now = Date()
    let chats: [ChatModel.Pick] = [("c", "Friday launch checklist", 120.0), ("d", "Watering schedule", 3600), ("e", "Reading list", 7200), ("f", "Groceries", 90000)].map { .init(id: $0.0, title: $0.1, updated: now.addingTimeInterval(-$0.2)) }
    for (name, list, listed) in [("open", chats, true), ("none", [], true), ("loading", [], false)] {
      _ = try render("head-chats-\(name)", Switcher(chats: list, listed: listed, current: "c") { _ in }, width: 260)
    }
  }
}
