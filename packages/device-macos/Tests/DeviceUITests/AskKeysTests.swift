import AppKit
import DeviceKit
import SwiftUI
import Testing

@testable import DeviceUI

/// The approval card's keys: a yes only from a card the owner reached with Tab, a no from the card focused at all.
@Suite("The approval card's keys")
struct AskKeysTests {
  @Test func returnApprovesOnlyACardReachedByTab() {
    #expect(AskKeys.decision(.return, command: false, focused: true, byTab: true, canApprove: true, keyApproves: true) == .approve)
    // Focused by a click, or by the window's own first focus: Return is no yes.
    #expect(AskKeys.decision(.return, command: false, focused: true, byTab: false, canApprove: true, keyApproves: true) == nil)
    #expect(AskKeys.decision(.return, command: false, focused: false, byTab: true, canApprove: true, keyApproves: true) == nil)
    // Too long to have been sent whole: there is nothing here to approve.
    #expect(AskKeys.decision(.return, command: false, focused: true, byTab: true, canApprove: false, keyApproves: true) == nil)
  }

  @Test func returnGoesToTheButtonOfAnAskOnlyThatApproves() {
    #expect(AskKeys.decision(.return, command: false, focused: true, byTab: true, canApprove: true, keyApproves: false) == .goToButton)
    #expect(AskKeys.decision(.return, command: false, focused: true, byTab: false, canApprove: true, keyApproves: false) == nil)
    #expect(AskKeys.decision(.return, command: false, focused: true, byTab: true, canApprove: false, keyApproves: false) == nil)
  }

  /// On Approve, a key presses it, but not at once.
  @Test func aKeyPressesTheButtonOnceItHasStoodThere() {
    let came = Date(timeIntervalSince1970: 1_000)
    func act(_ key: KeyEquivalent, after: TimeInterval, canApprove: Bool = true) -> AskKeys.Act? {
      AskKeys.decision(key, command: false, focused: true, byTab: true, canApprove: canApprove, keyApproves: false, onButton: came, now: came.addingTimeInterval(after))
    }
    #expect(act(.return, after: 0.1) == .wait && act(.space, after: 0.1) == .wait)
    #expect(act(.return, after: 0.6) == .press && act(.space, after: 0.6) == .press)
    #expect(act(.return, after: 0.6, canApprove: false) == .wait && act(.escape, after: 0.1) == .deny)
    #expect(AskKeys.decision(.space, command: false, focused: true, byTab: true, canApprove: true, keyApproves: true) == nil)
  }

  @Test func escapeAndCommandDeleteDenyAFocusedCard() {
    #expect(AskKeys.decision(.escape, command: false, focused: true, byTab: false, canApprove: true, keyApproves: false) == .deny)
    #expect(AskKeys.decision(.delete, command: true, focused: true, byTab: false, canApprove: true, keyApproves: false) == .deny)
    #expect(AskKeys.decision(.delete, command: false, focused: true, byTab: false, canApprove: true, keyApproves: true) == nil)
    #expect(AskKeys.decision(.escape, command: false, focused: false, byTab: false, canApprove: true, keyApproves: true) == nil)
  }

  @Test func onlyATabKeyPressIsFocusByTab() throws {
    let tab = try #require(NSEvent.keyEvent(with: .keyDown, location: .zero, modifierFlags: [], timestamp: 0, windowNumber: 0, context: nil, characters: "\t", charactersIgnoringModifiers: "\t", isARepeat: false, keyCode: 48))
    let other = try #require(NSEvent.keyEvent(with: .keyDown, location: .zero, modifierFlags: [], timestamp: 0, windowNumber: 0, context: nil, characters: "a", charactersIgnoringModifiers: "a", isARepeat: false, keyCode: 0))
    let click = try #require(NSEvent.mouseEvent(with: .leftMouseDown, location: .zero, modifierFlags: [], timestamp: 0, windowNumber: 0, context: nil, eventNumber: 0, clickCount: 1, pressure: 1))
    #expect(AskKeys.cameByTab(tab))
    #expect(!AskKeys.cameByTab(other))
    #expect(!AskKeys.cameByTab(click))
    #expect(!AskKeys.cameByTab(nil))
  }

  /// A card in a window, its focus taken as one the Tab key brought, and the yeses it gave.
  @MainActor private final class Card: ObservableObject {
    @Published var summons: Int?
    var yeses: [Bool] = []
    var announced: [String] = []
    var drawn: Drawn!

    init(_ ask: ChatModel.Ask) async {
      drawn = Drawn(Holder(card: self, ask: ask), size: CGSize(width: 340, height: 260))
      summons = 1
      await drawn.turns()
    }

    private func key(_ code: UInt16, _ characters: String) throws -> NSEvent {
      try #require(NSEvent.keyEvent(
        with: .keyDown, location: .zero, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: drawn.window.windowNumber, context: nil,
        characters: characters, charactersIgnoringModifiers: characters, isARepeat: false, keyCode: code))
    }

    func press(_ code: UInt16, _ characters: String) throws {
      drawn.window.sendEvent(try key(code, characters))
      RunLoop.main.run(until: Date().addingTimeInterval(0.05))
    }

    private struct Holder: View {
      @ObservedObject var card: Card
      let ask: ChatModel.Ask
      var body: some View {
        AskCard(ask: ask, summons: card.summons, tabbed: { true }, announce: { [weak card] in card?.announced.append($0) }) { [weak card] _, approved, _, _, keyed in if approved { card?.yeses.append(keyed) } }
      }
    }
  }

  @Test @MainActor func returnOnACardAKeyMayApproveIsAMarkedYes() async throws {
    let card = await Card(.init(id: "1", tool: "files.write", keyApproves: true))
    try card.press(36, "\r")
    #expect(card.announced.isEmpty)
    #expect(card.yeses == [true], "the keys are with \(card.drawn.keysWith)")
  }

  /// A quick second Return pays for nothing: Approve has to have had the focus a moment.
  @Test @MainActor func returnTwiceOnABarredCardApprovesNothing() async throws {
    let card = await Card(.init(id: "1", tool: "browser.act"))
    try card.press(36, "\r")
    try card.press(36, "\r")
    try card.press(49, " ")
    #expect(card.yeses.isEmpty)
    // The ring is on Approve, the focus is not: said once.
    #expect(card.announced == ["Press Approve to approve"])
    try await Task.sleep(for: .seconds(Settle.time))
    try card.press(49, " ")
    #expect(card.yeses == [false], "the keys are with \(card.drawn.keysWith)")
  }
}
