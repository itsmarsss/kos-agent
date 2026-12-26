import AppKit
import SwiftUI
import Testing

@testable import DeviceKit
@testable import DeviceUI

/// What "More below" says as a box is scrolled: for words to read until their end has been in sight, in a menu which
/// way the rest is.
@MainActor
@Suite("More below")
struct MoreBelowTests {
  private static let size = CGSize(width: 200, height: 200)

  @MainActor private struct Box {
    let drawn: Drawn

    /// `height` of content, in a room of 200.
    init(_ height: CGFloat, menu edge: CGFloat? = nil) {
      let content = Color.red.frame(width: 200, height: height)
      let view = Group { if let edge { MoreBelow(menu: edge) { content } } else { MoreBelow { content } } }
      drawn = Drawn(view.frame(width: 200, height: 200, alignment: .top), size: MoreBelowTests.size)
      settle()
    }

    private func settle() {
      for _ in 0..<5 {
        RunLoop.main.run(until: Date().addingTimeInterval(0.03))
        drawn.window.contentView?.layoutSubtreeIfNeeded()
      }
    }

    var says: [String] { ["More below", "More above"].filter { drawn.element($0) != nil } }

    func press(_ sign: String) throws {
      try #require(drawn.element(sign)).press()
      settle()
    }

    /// How much of the page is over the top, and how much under a foot 200 down.
    func rest() throws -> (above: CGFloat, below: CGFloat) {
      let scroll = try scroll(), at = scroll.contentView.bounds.minY
      return (at, (scroll.documentView?.frame.height ?? 0) - at - 200)
    }

    /// Scrolls until `rest` of the page is under a foot 200 down, with no sign there, or under what shows over the sign.
    func scroll(leaving rest: CGFloat, overTheSign: Bool = false) throws {
      let scroll = try scroll(), page = try #require(scroll.documentView).frame.height
      scroll.contentView.scroll(to: CGPoint(x: 0, y: page - rest - (overTheSign ? scroll.contentView.bounds.height : 200)))
      scroll.reflectScrolledClipView(scroll.contentView)
      settle()
    }

    private func scroll() throws -> NSScrollView {
      let host = try #require(drawn.window.contentView)
      return try #require(OverlayScrollTests.scrollView(in: host))
    }
  }

  @Test func wordsToReadSayItUntilTheirEnd() throws {
    #expect(Box(200).says == [])
    // Even a little, that no scroll has shown.
    #expect(Box(210).says == ["More below"])
    let box = Box(600)
    #expect(box.says == ["More below"])
    try box.scroll(leaving: 20)
    #expect(box.says == ["More below"], "20 would still be under the foot")
    // All that is left is under the sign itself.
    try box.scroll(leaving: 0)
    #expect(box.says == [])
    try box.scroll(leaving: 400)
    #expect(box.says == [], "it has been read")
  }

  @Test func aMenuSaysWhichWayTheRestIs() throws {
    let box = Box(600, menu: 5)
    #expect(box.says == ["More below"])
    try box.press("More below")
    #expect(box.says == ["More below", "More above"])
    for _ in 0..<6 where box.says.contains("More below") { try box.press("More below") }
    #expect(box.says == ["More above"])
    for _ in 0..<6 where box.says.contains("More above") { try box.press("More above") }
    #expect(box.says == ["More below"])
    #expect(try box.rest().above <= 13)
  }

  /// The blank at a menu's top and foot is nothing to see: no sign for that alone, nor for a line whose words show.
  @Test func aMenusBlankFootIsNoMore() throws {
    let box = Box(600, menu: 5)
    try box.scroll(leaving: 10, overTheSign: true)
    #expect(box.says == ["More above"])
    try box.scroll(leaving: 20, overTheSign: true)
    #expect(box.says == ["More below", "More above"])
    #expect(Box(205, menu: 5).says == [])
    #expect(Box(207, menu: 5).says == ["More below"])
  }

  /// A list opened at a choice near its end says the rest is above.
  @Test func aListOpenedAtItsEndSaysMoreAbove() throws {
    let options = (1...24).map { MenuOption($0, "provider-model-\($0)") }
    func says(_ chosen: Int) -> [String] {
      let drawn = Drawn(MenuList(options: options, selected: chosen) { _ in }.frame(width: 200, height: 300), size: CGSize(width: 200, height: 300))
      for _ in 0..<5 {
        RunLoop.main.run(until: Date().addingTimeInterval(0.03))
        drawn.window.contentView?.layoutSubtreeIfNeeded()
      }
      return ["More below", "More above"].filter { drawn.element($0) != nil }
    }
    #expect(says(24) == ["More above"])
    #expect(says(1) == ["More below"])
    #expect(says(12) == ["More below", "More above"])
  }
}
