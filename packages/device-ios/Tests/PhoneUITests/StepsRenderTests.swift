import DeviceCore
@testable import DeviceKit
import SwiftUI
import Testing

@testable import PhoneCore
@testable import PhoneUI

/// A turn's steps in each state, as the other surfaces draw theirs.
extension RenderTests {
  private static let asked = "What is still open for Friday?"
  private static let rollback = "Run: ./rollback.sh --box spare --release v2.3"
  private static let open = ChatModel.Line.kos("Two things are open:\n\n1. **Release notes**: Ana has the draft\n2. **Rollback test**: not run since `v2.3`")

  private static func steps(_ end: TurnStep.End? = nil, time: String) -> ChatModel.Line {
    .steps([.init(summary: "Read notes/plan.md"), .init(summary: "List notes"), .init(summary: "Run the release checks", end: end, time: time)])
  }

  private static func over(_ lines: ChatModel.Line...) -> @MainActor (ChatModel) -> Void {
    { $0.show(conversation: "c", title: "Friday launch checklist", lines: [.you(asked, files: [])] + lines, times: [Date()] + lines.map { _ in nil }) }
  }

  private static func going(_ story: String, _ said: String) -> @MainActor (ChatModel) -> Void {
    { chat in
      chat.show(conversation: "c", title: "Friday launch checklist", lines: [.you(said, files: [])], times: [Date()])
      chat.status(taken: true, story: nil, error: nil, said: said, conversation: "c")
      chat.status(taken: false, story: .some(story), error: nil, said: said, conversation: "c")
    }
  }

  private static let atWork = going("› Read notes/plan.md (done)\n› List notes (done)\n› Run the release checks · 9s so far", asked)
  private static let done = over(steps(time: "41s"), open)
  private static let failed = over(steps(.failed, time: "12s"), .kos("The checks stopped: there is no box named spare."))
  private static let denied = over(
    .steps([.init(summary: "Read notes/plan.md"), .init(summary: "List notes")]), open, .you("Run the rollback test", files: []), .steps([.init(summary: rollback, end: .denied)]),
    .kos("I left the rollback test alone."))
  private static let waits: @MainActor (ChatModel) -> Void = { chat in
    going("› Read notes/plan.md (done)\n› List notes (done)\n› \(rollback) · waiting on you", "Run the rollback test")(chat)
    chat.ask(ChatModel.Ask(id: "7", tool: "exec", title: rollback, notice: "A command that may write", always: "Always allow rollback.sh", expires: Date().addingTimeInterval(1800), chat: "c"))
  }
  /// Words with no room beside their time wrap: a row here opens to nothing that would say the rest.
  private static let long = over(
    .steps([
      .init(summary: "Run: ./checks.sh --all --box spare --release v2.3 --report notes/checks.md", end: .failed, time: "1m 04s"), .init(summary: "Read notes/plan.md", end: .lapsed),
      .init(summary: "List notes", end: .notRun),
    ]), .kos("The checks stopped at the first."))

  private static let stepStates: [(name: String, open: Bool, put: @MainActor (ChatModel) -> Void)] = [
    ("runs", false, atWork), ("runs-open", true, atWork), ("done", false, done), ("done-open", true, done), ("failed", false, failed), ("failed-open", true, failed),
    ("denied", false, denied), ("denied-open", true, denied), ("ask", false, waits), ("runs-long", false, going("› Run: ./checks.sh --all --box spare --release v2.3 --report notes/checks.md", asked)), ("long-open", true, long),
  ]

  @Test func aTurnsSteps() throws {
    for (name, open, put) in Self.stepStates {
      let phone = Self.headPhone()
      let chat = phone.chat
      put(chat)
      if open { chat.items.compactMap(chat.steps(of:)).last.map(chat.opened.toggle) }
      try render("steps-\(name)", only: ["390"]) { Tabbed { ChatScreen(phone: phone) } }
      guard name == "long-open" || name == "runs-open" else { continue }
      // Nothing waits between here and the end, so no other suite is drawn in it.
      KOSType.scale = 2
      defer { KOSType.scale = nil }
      try render("steps-\(name)-accessibility-text", only: ["390"]) { Tabbed { ChatScreen(phone: phone) } }
    }
  }
}
