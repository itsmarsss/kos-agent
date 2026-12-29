import DeviceCore
@testable import DeviceKit
import SwiftUI
import Testing

@testable import PhoneCore
@testable import PhoneUI

/// What became of the owner's messages, as the other surfaces draw it.
extension RenderTests {
  private static func told(_ chat: ChatModel, _ story: String, of said: String) {
    chat.status(taken: false, story: .some(story), error: nil, said: said, conversation: "c")
  }

  /// A turn runs, with words waiting behind it.
  private static func queued(_ chat: ChatModel) {
    chat.say("And tell Ana when it is done")
    chat.status(taken: true, story: nil, error: nil, said: "And tell Ana when it is done", conversation: "c")
    told(chat, MessageSaid.queuedStory, of: "And tell Ana when it is done")
  }

  private static let saidStates: [(name: String, put: @MainActor (ChatModel) -> Void)] = [
    ("queued", { queued($0) }),
    ("stopped", { queued($0); $0.status(taken: false, story: nil, error: MessageSaid.Words.unsent, said: "And tell Ana when it is done", conversation: "c", unread: "And tell Ana when it is done") }),
    ("lineout", { queued($0); $0.link = .offline("KOS is not answering.") }),
    ("dropped", { $0.say("And tell Ana when it is done"); $0.link = .offline("KOS is not answering."); $0.giveBack() }),
    ("failed", { $0.status(taken: false, story: nil, error: "gpt-5.5 answered 401: add your key again", said: "Yes, run it", conversation: "c") }),
    ("heard", { $0.draft = "Plot the quarter"; $0.keep("by region", duringSession: true, box: .afterMuted, why: "Interrupted") }),
  ]

  @Test func whatBecameOfAMessage() throws {
    for (name, put) in Self.saidStates {
      let phone = Self.headPhone()
      phone.chat.status(taken: true, story: nil, error: nil, said: "Yes, run it", conversation: "c")
      Self.told(phone.chat, "› Read notes/release.md (done)\nThe rollback works on the spare box, and", of: "Yes, run it")
      put(phone.chat)
      #expect((phone.chat.error == nil) == ["queued", "lineout"].contains(name), "\(name)")
      try render("said-\(name)", only: ["430"]) { Tabbed { ChatScreen(phone: phone) } }
    }
  }
}
