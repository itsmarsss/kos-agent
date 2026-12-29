import DeviceCore
@testable import DeviceKit
import SwiftUI
import Testing

@testable import PhoneCore
@testable import PhoneUI

/// A message said again on the phone, in every state but the system's own menu, which no picture here can hold.
extension RenderTests {
  private static let last = "Move the rollback test to Thursday, and tell Bo it needs the spare box from ten"

  private static func again(running: Bool = false, files: [String] = []) -> Phone {
    let phone = headPhone()
    let day = Calendar.current.startOfDay(for: Date()), at = { (minute: Double) in day.addingTimeInterval((21 * 60 + minute) * 60) }
    let lines: [ChatModel.Line] = [
      .you("What is still open for Friday?", files: []), .steps([.init(summary: "Read notes/plan.md"), .init(summary: "List notes"), .init(summary: "Check the spare box")]),
      .kos("Two things are open:\n\n1. **Release notes**: Ana has the draft\n2. **Rollback test**: not run since `v2.3`"), .you(last, files: files),
      .steps([.init(summary: "Move the test"), .init(summary: "Write to Bo")]), .kos("Moved to Thursday at 10:00 AM. Bo has the note."),
    ]
    let shown = running ? Array(lines.prefix(4)) : lines
    phone.chat.show(
      conversation: "c", title: "Friday launch checklist", lines: shown, times: [at(38), nil, at(38), at(41), nil, at(41)],
      named: shown.enumerated().map { i, line in line.isOwner ? .init(number: i / 3, at: Double(i)) : nil }, takesChat: true, ids: true, rewinds: true, running: running)
    if running { phone.chat.status(taken: false, story: .some("› Write to Bo"), error: nil, said: last, conversation: "c") }
    return phone
  }

  private static func item(_ words: String, _ chat: ChatModel) throws -> ChatModel.Item { try #require(chat.items.first { chat.message($0)?.words == words }) }

  @Test func aMessageSaidAgain() throws {
    let states: [(name: String, make: () throws -> Phone)] = [
      ("rest", { Self.again() }),
      ("working", { Self.again(running: true) }),
      ("editing", { let p = Self.again(); p.chat.edit(try Self.item(Self.last, p.chat)); return p }),
      ("editing-files", { let p = Self.again(files: ["box.jpg", "plan.pdf"]); p.chat.edit(try Self.item(Self.last, p.chat)); return p }),
      ("editing-empty", { let p = Self.again(); p.chat.edit(try Self.item(Self.last, p.chat)); p.chat.draft = ""; return p }),
      ("editing-new", { let p = Self.again(); p.chat.edit(try Self.item("What is still open for Friday?", p.chat)); return p }),
      ("sent-again", { let p = Self.again(); p.chat.retry(try Self.item(Self.last, p.chat)); return p }),
    ]
    for (name, make) in states {
      let phone = try make()
      try render("message-\(name)", only: ["390"]) { Tabbed { ChatScreen(phone: phone) } }
    }
    try render("message-times", only: ["390"]) { Tabbed { ChatScreen(phone: Self.again()).environment(\.chatTimesShown, true) } }
    try render("message-select", only: ["390"]) { SelectText(words: "Two things are open:\n\n1. **Release notes**: Ana has the draft\n2. **Rollback test**: not run since `v2.3`") }
    let phone = try states[2].make()
    KOSType.scale = 2
    defer { KOSType.scale = nil }
    try render("message-editing-accessibility-text", only: ["390"]) { Tabbed { ChatScreen(phone: phone) } }
    try render("message-times-accessibility-text", only: ["390"]) { Tabbed { ChatScreen(phone: Self.again()).environment(\.chatTimesShown, true) } }
  }
}
