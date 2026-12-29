import AppKit
import DeviceKit
import SwiftUI
import Testing

@testable import DeviceUI

/// A long reply arriving in the chat window: the thread goes down with it, stays where the owner reads, and does not
/// move as the finished reply takes the live one's place.
@MainActor
@Suite("A reply arriving in the window")
struct StreamTests {
  private let said = "tell me a long story"

  private func story(_ paragraphs: Int) -> String {
    (0..<paragraphs).map { "Paragraph \($0), of a **story** that runs on and on, and says so at some length for as long as it is told." }.joined(separator: "\n\n")
  }

  private func window(_ model: ChatModel) throws -> (NSView, NSScrollView, NSWindow) {
    let host = NSHostingView(rootView: ChatView(model: model))
    host.frame = CGRect(origin: .zero, size: ChatView.size)
    let window = NSWindow(contentRect: host.frame, styleMask: .borderless, backing: .buffered, defer: false)
    window.isReleasedWhenClosed = false
    window.contentView = host
    host.layoutSubtreeIfNeeded()
    // The thread's, not the box's: the tallest there is.
    let all = scrollViews(in: host)
    return (host, try #require(all.max { $0.frame.height < $1.frame.height }), window)
  }

  private func scrollViews(in view: NSView) -> [NSScrollView] {
    ((view as? NSScrollView).map { [$0] } ?? []) + view.subviews.flatMap(scrollViews(in:))
  }

  private func tell(_ model: ChatModel, _ text: String) {
    model.status(taken: false, story: .some(text), error: nil, said: said, conversation: "mac:owner")
  }

  /// Past the thread's pause before it scrolls, and what that lays out.
  private func settle(_ host: NSView) async throws {
    for _ in 0..<12 {
      host.layoutSubtreeIfNeeded()
      try await Task.sleep(for: .milliseconds(25))
    }
  }

  /// How far the thread's end, the padding under it too, is below what shows.
  private func below(_ scroll: NSScrollView) -> CGFloat {
    (scroll.documentView?.frame.height ?? 0) - scroll.contentView.bounds.maxY
  }

  @Test func theThreadFollowsAReplyAndNeverPullsTheOwnerFromWhatTheyRead() async throws {
    let model = ChatModel()
    model.paired = true
    model.link = .connected
    model.show(conversation: "mac:owner", title: "Mac", lines: [])
    model.say(said)
    // Held for the test: a view with no window is not drawn again.
    let (host, scroll, held) = try window(model)
    defer { held.close() }
    for n in stride(from: 4, through: 24, by: 4) {
      tell(model, story(n))
      try await settle(host)
      #expect(below(scroll) < ChatView.threadFoot + 2, "after \(n) paragraphs")
    }
    #expect((scroll.documentView?.frame.height ?? 0) > ChatView.size.height)
    // Up to read the beginning.
    scroll.contentView.scroll(to: NSPoint(x: 0, y: 40))
    scroll.reflectScrolledClipView(scroll.contentView)
    try await settle(host)
    let reading = scroll.contentView.bounds.minY
    #expect(below(scroll) > 400)
    tell(model, story(32))
    try await settle(host)
    #expect(abs(scroll.contentView.bounds.minY - reading) < 1)
    // The finished reply in its place: the same words at the same size, and nothing moved.
    let live = scroll.documentView?.frame.height ?? 0
    model.show(conversation: "mac:owner", title: "Mac", lines: [.you(said, files: []), .kos(story(32))])
    try await settle(host)
    #expect(abs(scroll.contentView.bounds.minY - reading) < 1)
    #expect(model.stories.isEmpty && !model.working)
    // Shorter by the foot, no more.
    #expect(abs((scroll.documentView?.frame.height ?? 0) - live) < 60)
    // Their next words bring the end back.
    model.say("and then?")
    try await settle(host)
    #expect(below(scroll) < ChatView.threadFoot + 2)
  }
}
