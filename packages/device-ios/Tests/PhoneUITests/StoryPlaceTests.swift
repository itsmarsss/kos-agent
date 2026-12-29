import AppKit
import DeviceCore
import DeviceKit
import SwiftUI
import Testing

@testable import PhoneCore
@testable import PhoneUI

/// Where a running turn is drawn: at the thread's left edge, its steps and its words where they stand once it is over.
@MainActor
@Suite("A turn on the go")
struct StoryPlaceTests {
  /// Wider than the chip, which a stack that centres would put in the middle of them.
  private static let words = "The plan has three parts, and the second is the one that needs another look today."

  private func places(_ chat: ChatModel) throws -> (chip: CGRect, words: CGRect) {
    // SwiftUI makes its accessibility tree only for an app something reads.
    NSApplication.shared.accessibilitySetValue(true, forAttribute: NSAccessibility.Attribute(rawValue: "AXEnhancedUserInterface"))
    let size = CGSize(width: 390, height: 600)
    let host = NSHostingView(rootView: PhoneUI.Thread(chat: chat) {}.frame(width: size.width, height: size.height))
    let window = NSWindow(contentRect: CGRect(origin: .zero, size: size), styleMask: .borderless, backing: .buffered, defer: false)
    window.isReleasedWhenClosed = false
    window.contentView = host
    host.layoutSubtreeIfNeeded()
    let all = window.convertToScreen(host.frame)
    var found: [(words: String, frame: CGRect)] = []
    /// SwiftUI's nodes answer the accessibility getters without declaring the protocol.
    func read(_ node: NSObject, _ key: String) -> Any? { node.responds(to: Selector((key))) ? node.value(forKey: key) : nil }
    func walk(_ node: Any) {
      guard let node = node as? NSObject else { return }
      if let frame = (read(node, "accessibilityFrame") as? NSValue)?.rectValue {
        let here = CGRect(x: frame.minX - all.minX, y: all.maxY - frame.maxY, width: frame.width, height: frame.height)
        for key in ["accessibilityLabel", "accessibilityTitle", "accessibilityValue"] { if let words = read(node, key) as? String { found.append((words, here)) } }
      }
      (read(node, "accessibilityChildren") as? [Any])?.forEach(walk)
    }
    host.accessibilityChildren()?.forEach(walk)
    let chip = try #require(found.first { $0.words.hasPrefix("Working: Read notes/plan.md") || $0.words.hasPrefix("1 step") })
    let words = try #require(found.first { $0.words.hasPrefix("The plan has three parts") })
    return (chip.frame, words.frame)
  }

  @Test func standsWhereItStaysOnceItIsOver() throws {
    let chat = ChatModel()
    chat.show(conversation: "phone:owner", title: "iPhone", lines: [])
    chat.say("Look at the plan")
    chat.status(taken: true, story: nil, error: nil, said: "Look at the plan")
    chat.status(taken: false, story: .some("› Read notes/plan.md\n\(Self.words)"), error: nil)
    let live = try places(chat)
    chat.show(conversation: "phone:owner", title: "iPhone", lines: [.you("Look at the plan", files: []), .steps([.init(summary: "Read notes/plan.md")]), .kos(Self.words)])
    let over = try places(chat)
    #expect(live.chip.minX == 16 && over.chip.minX == 16)
    #expect(live.words.minX == over.words.minX)
    #expect(abs((live.words.minY - live.chip.maxY) - (over.words.minY - over.chip.maxY)) <= 1)
  }
}
