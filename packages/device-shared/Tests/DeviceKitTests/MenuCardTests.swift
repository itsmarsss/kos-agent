import Foundation
import SwiftUI
import Testing

@testable import DeviceKit

/// The menus these apps draw: the keys through one, and where its card stands.
@Suite("Menu card")
struct MenuCardTests {
  private let labels = ["Default: Opus 5.5", "Opus 5.5", "Sonnet 5", "Haiku 5"]

  @Test func theArrowsGoRoundAndReturnTakesTheLine() {
    var walk = MenuWalk(labels: labels, lit: 3)
    let now = Date()
    #expect(walk.press(.downArrow, "", now: now) == .moved && walk.lit == 0)
    #expect(walk.press(.upArrow, "", now: now) == .moved && walk.lit == 3)
    #expect(walk.press(.home, "", now: now) == .moved && walk.lit == 0)
    #expect(walk.press(.end, "", now: now) == .moved && walk.lit == 3)
    #expect(walk.press(.return, "\r", now: now) == .chose(3))
    #expect(walk.press(.space, " ", now: now) == .chose(3))
    #expect(walk.press(.escape, "", now: now) == .closed)
    #expect(walk.press(.tab, "\t", now: now) == .closed)
    // With none lit, the first press lights one and Return takes nothing.
    var fresh = MenuWalk(labels: labels)
    #expect(fresh.press(.return, "\r", now: now) == .ignored)
    #expect(fresh.press(.downArrow, "", now: now) == .moved && fresh.lit == 0)
  }

  @Test func typingFindsTheLine() {
    var walk = MenuWalk(labels: labels, lit: 0)
    let now = Date()
    #expect(walk.press("s", "s", now: now) == .moved && walk.lit == 2)
    // Letters soon after go on with the word, its spaces too; after a pause a new one begins.
    #expect(walk.press("h", "h", now: now.addingTimeInterval(2)) == .moved && walk.lit == 3)
    for (i, letter) in "opus 5".enumerated() { _ = walk.press(KeyEquivalent(letter), String(letter), now: now.addingTimeInterval(5 + Double(i) * 0.2)) }
    #expect(walk.lit == 1, "the line that starts so, before the one with the word in it")
    // What matches nothing leaves the light where it is, and a shortcut is not typing.
    #expect(walk.press("z", "z", now: now.addingTimeInterval(20)) == .moved && walk.lit == 1)
    #expect(walk.press("w", "w", command: true, now: now) == .ignored)
  }

  @Test func theCardStandsWhereThereIsRoomInsideTheWindow() {
    let window = CGSize(width: 380, height: 560)
    let box = CGRect(x: 12, y: 460, width: 356, height: 88)
    let over = MenuCardPlace.frame(CGSize(width: 240, height: 200), against: box, above: true, in: window)
    #expect(over == CGRect(x: 12, y: 254, width: 240, height: 200))
    // Too tall for the room over it: over the box too, as tall as the window has room for.
    let tall = MenuCardPlace.frame(CGSize(width: 240, height: 900), against: box, above: true, in: window)
    #expect(tall.minY == MenuCardPlace.margin && tall.maxY == window.height - MenuCardPlace.margin)
    // No room over it: under.
    let title = CGRect(x: 300, y: 20, width: 60, height: 20)
    let under = MenuCardPlace.frame(CGSize(width: 200, height: 120), against: title, above: true, in: window)
    #expect(under.minY == title.maxY + MenuCardPlace.gap && under.maxX == window.width - MenuCardPlace.margin)
    // Wider than the window: as wide as it is, less its margins.
    #expect(MenuCardPlace.frame(CGSize(width: 336, height: 100), against: box, above: true, in: CGSize(width: 320, height: 560)).width == 320 - 2 * MenuCardPlace.margin)
  }

  /// One from the end of a row stands under it, their ends in line.
  @Test func aRowsMenuEndsWhereItsButtonDoes() {
    let window = CGSize(width: 460, height: 680)
    let more = CGRect(x: 404, y: 300, width: 26, height: 26)
    let menu = MenuCardPlace.frame(CGSize(width: 190, height: 220), against: more, above: false, trailing: true, in: window)
    #expect(menu.maxX == more.maxX && menu.minY == more.maxY + MenuCardPlace.gap)
    // Wider than the room before it: the window's margin, not past it.
    #expect(MenuCardPlace.frame(CGSize(width: 440, height: 90), against: more, above: false, trailing: true, in: window).minX == MenuCardPlace.margin)
  }

  /// With little room over a tall box, a card goes over the box rather than hide any of itself.
  @Test func aCardGoesOverWhatOpenedItBeforeItIsCut() {
    let window = CGSize(width: 320, height: 380)
    let box = CGRect(x: 12, y: 78, width: 296, height: 290)
    let mode = MenuCardPlace.frame(CGSize(width: 296, height: 182), against: box, above: true, in: window)
    #expect(mode.height == 182 && mode.minY == MenuCardPlace.margin)
    let list = MenuCardPlace.frame(CGSize(width: 200, height: 340), against: box, above: true, in: window)
    #expect(list.height == 340 && list.minY == MenuCardPlace.margin)
    // Never past the window.
    #expect(MenuCardPlace.frame(CGSize(width: 200, height: 760), against: box, above: true, in: window).height == 380 - 2 * MenuCardPlace.margin)
    let under = MenuCardPlace.frame(CGSize(width: 200, height: 150), against: CGRect(x: 12, y: 20, width: 296, height: 290), above: false, in: window)
    #expect(under.height == 150 && under.maxY == 380 - MenuCardPlace.margin)
  }
}

/// The row past an edge fades by how much of it is out, and every other is plain.
@Suite("Row fade")
struct RowFadeTests {
  private func shows(_ fade: RowFade, _ at: CGFloat) -> CGFloat {
    let stops = fade.stops
    guard let next = stops.firstIndex(where: { $0.at >= at }) else { return 1 }
    guard next > 0, stops[next].at > stops[next - 1].at else { return stops[next].shows }
    let (a, b) = (stops[next - 1], stops[next])
    return a.shows + (b.shows - a.shows) * (at - a.at) / (b.at - a.at)
  }

  @Test func aWholeRowIsNeverFaded() throws {
    // Rows of 30 to 600, a box of 200: whatever the scroll, the rows wholly over the strip are plain.
    for offset in stride(from: CGFloat(0), to: 395, by: 7) {
      let fade = try #require(RowFade.below(offset: offset, box: 200, page: 600, row: 30, strip: 16))
      let line = offset + 184, begins = (line / 30).rounded(.down) * 30
      #expect(abs(fade.inner - (offset + 200 - (begins == line ? begins - 30 : begins))) < 0.01, "at \(offset): \(fade)")
      #expect(shows(fade, fade.inner + 1) == 1 && fade.inner <= 46 && fade.inner >= 16)
      let top = try #require(RowFade.above(offset: offset + 5, page: 600, row: 30, strip: 16))
      #expect(shows(top, top.inner + 1) == 1 && abs(((offset + 5 + top.inner) / 30).rounded() * 30 - (offset + 5 + top.inner)) < 0.01, "at \(offset + 5): \(top)")
    }
  }

  @Test func aRowHalfOutIsHalfGoneAndOneInSightIsPlain() {
    let half = RowFade(shown: 0.5, row: 30, strip: 16)
    #expect(half.inner == 31 && half.outer == 1 && half.near == 0.25 && half.far == 0 && shows(half, 0.5) == 0)
    let whole = RowFade(shown: 1, row: 30, strip: 16)
    #expect(whole.near == 1 && whole.far == 1 && shows(whole, 15) == 0 && shows(whole, 20) == 1)
    let barely = RowFade(shown: 0.05, row: 30, strip: 16)
    #expect(barely.near == 0 && shows(barely, 15) == 0)
  }

  @Test func noneWithNoMoreThere() {
    #expect(RowFade.below(offset: 400, box: 200, page: 600, row: 30, strip: 16) == nil)
    #expect(RowFade.above(offset: 0, page: 600, row: 30, strip: 16) == nil)
    #expect(RowFade.below(offset: 0, box: 200, page: 600, row: 0, strip: 16) == nil)
  }

  /// Over a menu's lines stand controls of other heights: at the top one is whole, fading as one, or gone.
  @Test func aHeadsControlsAreNeverCut() {
    let parts = [RowSpan(top: 9, foot: 37), RowSpan(top: 47, foot: 101), RowSpan(top: 111, foot: 133)] + (0..<10).map { RowSpan(top: 150 + 31 * CGFloat($0), foot: 180 + 31 * CGFloat($0)) }
    for line in stride(from: CGFloat(16), to: 400, by: 3) {
      for up in [true, false] {
        let fade = RowFade(crossing: line, up: up, parts: parts, row: 31, strip: 16)
        // Where the fade ends, in the page: a control's own edge, or the strip where none is crossed.
        let ends = up ? line - 16 + fade.inner : line + 16 - fade.inner
        if let part = parts.first(where: { $0.top < line - 0.5 && $0.foot > line + 0.5 }) {
          #expect(abs(ends - (up ? part.foot : part.top)) < 0.01, "at \(line)")
        } else {
          #expect(shows(fade, 17) == 1, "at \(line)")
          // The chevron takes no press from the whole line that begins there.
          #expect(fade.reach == 16, "at \(line)")
        }
      }
    }
  }

  @Test func onlyAPointerThatIsMovedPoints() {
    var pointer = PointerMoves()
    // Where the menu found it, still there as a line scrolls under it, moved, and still again.
    let moved = [60.5, 60, 61.5, 61.5, 62, 62.5].map { pointer.moved(to: CGPoint(x: 40, y: $0)) }
    #expect(moved == [false, false, true, false, false, true])
  }

  @Test func aBoxOfTextIsWholeLines() {
    let lines = TextLines(one: 16, two: 31)
    #expect(lines.whole(16) == 16 && lines.whole(30) == 16 && lines.whole(31) == 31 && lines.whole(90) == 76 && lines.whole(3) == 16)
    #expect(TextLines().whole(90) == 90)
  }
}
