import DeviceCore
import SwiftUI
import Testing

@testable import DeviceKit
@testable import DeviceUI

/// Where a running turn is drawn: at the thread's left edge, its steps and its words where they stand once it is over.
@MainActor
@Suite("A turn on the go")
struct StoryPlaceTests {
  /// Wider than the chip, which a stack that centres would put in the middle of them.
  private static let words = "The plan has three parts, and the second is the one that needs another look today."

  private func places(_ chat: ChatModel) throws -> (chip: CGRect, words: CGRect) {
    let drawn = Drawn(ChatView(model: chat), size: ChatView.size).elements
    let chip = try #require(drawn.first { $0.words.hasPrefix("Working: Read notes/plan.md") || $0.words.hasPrefix("1 step") })
    let words = try #require(drawn.first { $0.words.hasPrefix("The plan has three parts") })
    return (chip.frame, words.frame)
  }

  @Test func standsWhereItStaysOnceItIsOver() throws {
    let chat = ChatModel()
    chat.paired = true
    chat.link = .connected
    chat.show(conversation: "mac:owner", title: "Mac", lines: [])
    chat.say("Look at the plan")
    chat.status(taken: true, story: nil, error: nil, said: "Look at the plan")
    chat.status(taken: false, story: .some("› Read notes/plan.md\n\(Self.words)"), error: nil)
    let live = try places(chat)
    chat.show(conversation: "mac:owner", title: "Mac", lines: [.you("Look at the plan", files: []), .steps([.init(summary: "Read notes/plan.md")]), .kos(Self.words)])
    let over = try places(chat)
    #expect(live.chip.minX == 16 && over.chip.minX == 16)
    #expect(live.words.minX == over.words.minX)
    #expect(abs((live.words.minY - live.chip.maxY) - (over.words.minY - over.chip.maxY)) <= 1)
  }
}
