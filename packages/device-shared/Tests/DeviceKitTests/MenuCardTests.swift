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
    // Too tall for the window: cut to the room, its foot still on the box.
    let cut = MenuCardPlace.frame(CGSize(width: 240, height: 900), against: box, above: true, in: window)
    #expect(cut.minY == MenuCardPlace.margin && cut.maxY == box.minY - MenuCardPlace.gap)
    // No room over it: under.
    let title = CGRect(x: 300, y: 20, width: 60, height: 20)
    let under = MenuCardPlace.frame(CGSize(width: 200, height: 120), against: title, above: true, in: window)
    #expect(under.minY == title.maxY + MenuCardPlace.gap && under.maxX == window.width - MenuCardPlace.margin)
    // Wider than the window: as wide as it is, less its margins.
    #expect(MenuCardPlace.frame(CGSize(width: 336, height: 100), against: box, above: true, in: CGSize(width: 320, height: 560)).width == 320 - 2 * MenuCardPlace.margin)
  }

  /// With little room over a tall box, a card goes over the box rather than hide what it must show.
  @Test func whatACardMustShowGoesOverWhatOpenedIt() {
    let window = CGSize(width: 320, height: 380)
    let box = CGRect(x: 12, y: 78, width: 296, height: 290)
    let mode = MenuCardPlace.frame(CGSize(width: 296, height: 182), against: box, above: true, least: .infinity, in: window)
    #expect(mode.height == 182 && mode.minY == MenuCardPlace.margin)
    let list = MenuCardPlace.frame(CGSize(width: 200, height: 760), against: box, above: true, least: MenuCardPlace.lines, in: window)
    #expect(list.height == MenuCardPlace.lines && list.minY == MenuCardPlace.margin)
    // Never past the window, nor taller than what it holds.
    #expect(MenuCardPlace.frame(CGSize(width: 200, height: 760), against: box, above: true, least: .infinity, in: window).height == 380 - 2 * MenuCardPlace.margin)
    let under = MenuCardPlace.frame(CGSize(width: 200, height: 150), against: CGRect(x: 12, y: 20, width: 296, height: 290), above: false, least: .infinity, in: window)
    #expect(under.height == 150 && under.maxY == 380 - MenuCardPlace.margin)
  }
}
