import AppKit
import DeviceCore
import SwiftUI
import Testing

@testable import DeviceKit
@testable import DeviceUI

/// What "More below" says as words are scrolled, and which way a menu says the rest is.
@MainActor
@Suite("More below")
struct MoreBelowTests {
  private static let size = CGSize(width: 200, height: 200)

  @MainActor private struct Box {
    let drawn: Drawn

    init(_ view: some View, size: CGSize = MoreBelowTests.size) {
      drawn = Drawn(view.frame(width: size.width, height: size.height, alignment: .top), size: size)
      settle()
    }

    /// `height` of words, in a room of 200.
    init(words height: CGFloat) {
      self.init(MoreBelow(font: .kos(.dense)) { Color.red.frame(width: 200, height: height) })
    }

    func settle(_ passes: Int = 6) {
      for _ in 0..<passes {
        RunLoop.main.run(until: Date().addingTimeInterval(0.03))
        drawn.window.contentView?.layoutSubtreeIfNeeded()
      }
    }

    var says: [String] { ["More below", "More above"].filter { drawn.element($0) != nil } }

    func press(_ sign: String) throws {
      try #require(drawn.element(sign)).press()
      settle(12)
    }

    func rest() throws -> (above: CGFloat, below: CGFloat) {
      let scroll = try scroll(), at = scroll.contentView.bounds
      return (at.minY, (scroll.documentView?.frame.height ?? 0) - at.maxY)
    }

    /// Scrolls until `rest` of the page is under a foot `foot` down, or under the box's own.
    func scroll(leaving rest: CGFloat, foot: CGFloat? = nil) throws {
      let scroll = try scroll(), page = try #require(scroll.documentView).frame.height
      scroll.contentView.scroll(to: CGPoint(x: 0, y: page - rest - (foot ?? scroll.contentView.bounds.height)))
      scroll.reflectScrolledClipView(scroll.contentView)
      settle()
    }

    private func scroll() throws -> NSScrollView {
      let host = try #require(drawn.window.contentView)
      return try #require(OverlayScrollTests.scrollView(in: host))
    }
  }

  @Test func wordsToReadSayItUntilTheirEnd() throws {
    #expect(Box(words: 200).says == [])
    // Even a little, that no scroll has shown.
    #expect(Box(words: 210).says == ["More below"])
    let box = Box(words: 600)
    #expect(box.says == ["More below"])
    try box.scroll(leaving: 30, foot: 200)
    #expect(box.says == ["More below"], "30 would still be under the foot")
    // What is left is under the sign itself.
    try box.scroll(leaving: 0)
    #expect(box.says == [])
    try box.scroll(leaving: 400)
    #expect(box.says == [], "it has been read")
  }

  private static func list(_ count: Int, chosen: Int? = 1) -> MenuList<Int, EmptyView> {
    MenuList(options: (1...count).map { MenuOption($0, "provider-model-\($0)") }, selected: chosen) { _ in }
  }

  @Test func aMenuSaysWhichWayTheRestIs() throws {
    let box = Box(Self.list(24))
    #expect(box.says == ["More below"])
    try box.press("More below")
    #expect(box.says == ["More below", "More above"])
    for _ in 0..<12 where box.says.contains("More below") { try box.press("More below") }
    #expect(box.says == ["More above"])
    for _ in 0..<12 where box.says.contains("More above") { try box.press("More above") }
    #expect(box.says == ["More below"])
    #expect(try box.rest().above <= 13)
  }

  /// The chevron at the foot and at the top stands in the menu, over its lines, and takes no room of its own.
  @Test func theSignIsAtTheEdge() throws {
    var picked: [Int?] = []
    let box = Box(MenuList(options: (1...24).map { MenuOption($0, "provider-model-\($0)") }, selected: 12) { picked.append($0) })
    box.drawn.window.orderFront(nil)
    box.settle()
    let below = try #require(box.drawn.frames["More below"]), above = try #require(box.drawn.frames["More above"])
    #expect(below.maxY == 200 && above.minY == 0 && below.height <= 20 && above.height <= 20)
    // It is what the mouse presses there, and chooses no line.
    let was = try box.rest().above
    box.drawn.click(CGPoint(x: 100, y: 194))
    box.settle(12)
    #expect(try box.rest().above > was + 30 && picked.isEmpty, "from \(was), picked \(picked)")
  }

  /// A menu that is all there but the blank at its foot does not scroll; one line more, and it does.
  @Test func aMenusBlankFootIsNoMore() throws {
    let whole = CGFloat(6 * 31 - 1 + 10)
    #expect(Box(Self.list(6), size: CGSize(width: 200, height: whole)).says == [])
    #expect(Box(Self.list(6), size: CGSize(width: 200, height: whole - 5)).says == [])
    #expect(Box(Self.list(7), size: CGSize(width: 200, height: whole)).says == ["More below"])
    let box = Box(Self.list(24))
    try box.scroll(leaving: 10)
    #expect(box.says == ["More above"])
    try box.scroll(leaving: 20)
    #expect(box.says == ["More below", "More above"])
  }

  /// A list opened at its choice shows it, clear of what fades, and says which way the rest is.
  @Test(arguments: [1, 12, 24]) func theChoiceIsInSight(_ chosen: Int) throws {
    let box = Box(Self.list(24, chosen: chosen), size: CGSize(width: 200, height: 300))
    #expect(box.says == [1: ["More below"], 12: ["More below", "More above"], 24: ["More above"]][chosen])
    let line = try #require(box.drawn.frames["provider-model-\(chosen)"])
    #expect(line.minY >= (chosen == 1 ? 0 : 16) && line.maxY <= (chosen == 24 ? 300 : 284), "\(line)")
  }

  /// Under a head too: the box's models, opened with one far down chosen.
  @Test func theChoiceIsInSightUnderAHead() throws {
    let list = MenuList(options: (1...24).map { MenuOption($0, "provider-model-\($0)") }, selected: 18, done: { _ in }) { Color.red.frame(height: 120) }
    let line = try #require(Box(list, size: CGSize(width: 200, height: 300)).drawn.frames["provider-model-18"])
    #expect(line.minY >= 16 && line.maxY <= 284, "\(line)")
  }

  /// The mode's chips over the models: scrolled half out they fade as one, never cut (`RowFade`). Kept to look at.
  @Test(arguments: [18, 34, 60]) func aHeadScrolledPast(_ down: Int) throws {
    let list = MenuList(options: (1...24).map { MenuOption($0, "provider-model-\($0)") }, selected: 1, done: { _ in }) {
      ModeMenu(mode: ChatMode(.auto)) { _ in }.padding(9)
    }
    let box = Box(list.background(Theme.panel), size: CGSize(width: 336, height: 300))
    let rest = try box.rest()
    try box.scroll(leaving: rest.above + rest.below - CGFloat(down))
    #expect(box.says == ["More below", "More above"])
    try box.drawn.save("menu-head-\(down)")
  }
}
