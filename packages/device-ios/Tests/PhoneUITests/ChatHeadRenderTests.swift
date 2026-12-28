import DeviceCore
@testable import DeviceKit
import SwiftUI
import Testing

@testable import PhoneCore
@testable import PhoneUI

/// The Chat tab's header in each state, as the other surfaces draw theirs.
extension RenderTests {
  /// One chat, put in each state of `ChatHead`.
  private static let states: [(name: String, put: @MainActor (ChatModel) -> Void)] = [
    ("rest", { _ in }),
    ("working", { $0.status(taken: false, story: .some("› Read notes/release.md"), error: nil, said: "Yes, run it", conversation: "c") }),
    ("needs", { $0.ask(headAsk) }),
    ("outside", { $0.readOutside(true) }),
    ("both", { $0.ask(headAsk); $0.readOutside(true) }),
    ("away", { $0.link = .offline("KOS is not answering.") }),
    ("connecting", { $0.link = .connecting }),
    ("not-there", { $0.link = .notThere }),
    ("removed", { $0.link = .removed }),
    ("refused", { $0.link = .addressRefused }),
    ("off", { $0.link = .disconnected }),
    ("new", { $0.show(conversation: nil, title: "KOS", lines: []) }),
    ("long", { $0.ask(headAsk); $0.readOutside(true); $0.show(conversation: "c", title: "Friday launch checklist for the Northwind release", lines: $0.lines); $0.readOutside(true) }),
  ]

  private static let headAsk = ChatModel.Ask(id: "7", tool: "exec", title: "Run: ./rollback.sh --box spare --release v2.3", steps: [[.text("./rollback.sh --box spare --release v2.3")]], notice: "A command that may write", warns: true, always: "Always allow rollback.sh", expires: Date().addingTimeInterval(1800), chat: "c")

  static func pairedAt(_ address: String) -> Pairing {
    Pairing(deviceId: "d1", address: address, hostKey: "", deviceKey: Data(), name: "iPhone")
  }

  static func headPhone() -> Phone {
    let phone = Phone.preview(paired: Self.pairedAt("https://kos.example.ts.net"))
    let model = phone.chat
    model.paired = true
    model.link = .connected
    model.show(
      conversation: "c", title: "Friday launch checklist",
      lines: [
        .you("What is still open for Friday?", files: []), .steps([.init(summary: "Read notes/release.md"), .init(summary: "List notes")]),
        .kos("Two things are open:\n\n1. **Release notes**: Ana has the draft\n2. **Rollback test**: not run since `v2.3`\n\nWant me to run the rollback test?"), .you("Yes, run it", files: []),
      ])
    return phone
  }

  @Test func aReasonOnlyTheOwnerMendsIsSaidWithItsAct() {
    let chat = Self.headPhone().chat
    for (link, said, pairs) in [
      (LinkState.addressRefused, "The saved address is not allowed.", true), (.untrusted, "Something answered that is not your KOS. Nothing was sent to it.", true),
      (.removed, "KOS removed this iPhone.", true),
      (.notThere, "kos.example answers, but KOS is not there.", false), (.outdated, "KOS speaks another version of the device protocol. Update this app or KOS.", false),
    ] {
      chat.link = link
      #expect(LineBanner.words(chat, at: "kos.example") == said && LineBanner.pairs(link) == pairs)
    }
    chat.link = .offline("KOS is not answering.")
    #expect(LineBanner.words(chat, at: "kos.example") == nil)
  }

  @Test func theChatsHeader() throws {
    for (name, put) in Self.states {
      let phone = Self.headPhone()
      put(phone.chat)
      try render("head-\(name)", only: ["430"]) { Tabbed { ChatScreen(phone: phone) } }
    }
    let both = Self.headPhone()
    both.chat.ask(Self.headAsk)
    both.chat.readOutside(true)
    try render("head-card", only: ["430"]) {
      VStack(spacing: 0) {
        ChatHeadBar(both.chat, open: false, rows: ChatHead.Look.tap, chats: {}, waiting: {}, card: true) { ChatHeadButton(symbol: "square.and.pencil", label: "New chat") {} }
        Hairline()
        Spacer()
      }
      .menuCardHost()
      .background(Theme.bg)
    }
    let phone = Self.headPhone()
    phone.chat.chats([("c", "Friday launch checklist", 120.0), ("d", "Watering schedule", 3600), ("e", "Reading list", 7200), ("f", "Groceries", 90000)].map { .init(id: $0.0, title: $0.1, updated: Date().addingTimeInterval(-$0.2)) })
    try render("head-chats", only: ["430"]) {
      SheetOver(height: 0.6) { Tabbed { ChatScreen(phone: phone) } } sheet: { ChatPicker(chat: phone.chat, shelf: phone.artifacts) { _ in } read: { _ in } all: {} }
    }
  }
}
