import DeviceKit
import Foundation
import Testing

@testable import DeviceUI

/// The menu bar panel's rows: the same actions, on the same conditions, as the system menu had.
@Suite("The menu bar panel")
struct StatusPanelTests {
  private func titles(_ edit: (inout StatusPanelState) -> Void) -> [String] {
    var state = StatusPanelState()
    edit(&state)
    return StatusRow.rows(for: state).map(\.title)
  }

  private let line = StatusLine(id: "1", host: "home.local", words: "Connected as Mac", tone: .ok)

  @Test("idle and paired: the line's own row, the windows, the pause, Quit")
  func idle() {
    #expect(titles { $0.kos = [line]; $0.canDisconnect = true } == ["Disconnect", "Chat with KOS", "Send Clipboard to KOS", "Calendar", "Open KOS for Mac…", "Pause KOS on this Mac", "Quit"])
    #expect(titles { $0.kos = [line]; $0.canConnect = true } == ["Connect", "Chat with KOS", "Send Clipboard to KOS", "Calendar", "Open KOS for Mac…", "Pause KOS on this Mac", "Quit"])
    #expect(titles { _ in } == ["Pair with KOS…", "Pause KOS on this Mac", "Quit"])
  }

  @Test("several KOS act together, as the menu's rows did")
  func several() {
    let rows = titles {
      $0.kos = [line, StatusLine(id: "2", host: "work.local", words: "Offline", tone: .warn)]
      $0.canRetry = true
      $0.canConnect = true
      $0.canDisconnect = true
    }
    #expect(Array(rows.prefix(3)) == ["Try all now", "Connect All", "Disconnect All"])
  }

  @Test("Stop KOS leads in danger whenever a session is live or asked for, and a running turn has Stop")
  func stop() {
    var live = StatusPanelState()
    live.kos = [line]
    live.sessionLive = true
    let first = StatusRow.rows(for: live)[0]
    #expect(first.title == "Stop KOS")
    #expect(first.tone == .danger)
    #expect(first.kind == .stop)
    // An idle session of the window's own chat between turns: still live, still Stop KOS.
    #expect(live.turn == .idle)
    var chat = StatusPanelState()
    chat.kos = [line]
    chat.turn = MenuTurn(state: .working, step: "Thinking")
    #expect(StatusRow.rows(for: chat)[0].title == "Stop")
    #expect(!titles { $0.kos = [line] }.contains { $0.hasPrefix("Stop") })
  }

  @Test("what the turn offers follows Stop: an ask to decide, a takeover, a hand back, more time")
  func turn() {
    let ask = ChatModel.Ask(id: "a1", tool: "computer.act", summary: "Click Submit", chat: "mac:owner")
    func rows(_ turn: MenuTurn) -> [String] {
      Array(titles { $0.kos = [line]; $0.turn = turn; $0.sessionLive = turn.session }.prefix(4))
    }
    #expect(rows(MenuTurn(state: .waiting, ask: ask, session: true)) == ["Stop KOS", "Approve", "Deny", "15 more minutes"])
    #expect(rows(MenuTurn(state: .working, session: true)) == ["Stop KOS", "Take over", "15 more minutes", "Chat with KOS"])
    #expect(rows(MenuTurn(state: .paused, session: true)) == ["Stop KOS", "Hand back", "15 more minutes", "Chat with KOS"])
    var state = StatusPanelState()
    state.turn = MenuTurn(state: .waiting, ask: ask, session: true)
    #expect(StatusRow.rows(for: state).contains { $0.kind == .approve("a1") })
  }

  @Test("the pause is a switch that says where it stands, above Quit")
  func pause() {
    var state = StatusPanelState()
    state.pausedHere = true
    let rows = StatusRow.rows(for: state)
    #expect(rows.suffix(2).map(\.kind) == [.pause(true), .quit])
    #expect(rows.last?.keys == "⌘Q")
  }

  private func rows(ask: Bool) -> [StatusRow] {
    var state = StatusPanelState()
    state.kos = [line]
    state.canDisconnect = true
    if ask {
      state.sessionLive = true
      state.turn = MenuTurn(state: .waiting, ask: ChatModel.Ask(id: "a1", tool: "computer.act", summary: "Click Submit", chat: "mac:owner"), session: true)
    }
    return StatusRow.rows(for: state)
  }

  @Test("the open panel's rows are never rearranged under the pointer")
  func heldUnderThePointer() {
    let idle = rows(ask: false)
    let asking = rows(ask: true)
    // An ask arrives with the pointer inside: Approve would land where another row was. Held until the pointer leaves.
    #expect(!StatusPanelRule.mayRedraw(shown: idle, next: asking, pointerInside: true))
    #expect(StatusPanelRule.mayRedraw(shown: idle, next: asking, pointerInside: false))
    #expect(!StatusPanelRule.mayRedraw(shown: asking, next: idle, pointerInside: true))
    // The same rows in the same order are drawn at once: the pause switch flipping, a line's words changing.
    var paused = StatusPanelState()
    paused.kos = [line]
    paused.canDisconnect = true
    paused.pausedHere = true
    #expect(StatusPanelRule.mayRedraw(shown: idle, next: StatusRow.rows(for: paused), pointerInside: true))
  }

  @Test("a press on Approve or Deny counts only once the row has stood in place; Stop counts at once")
  func settles() throws {
    let now = Date(timeIntervalSince1970: 1_000)
    let idle = StatusPanelRule.placements(rows(ask: false), before: [:], now: now.addingTimeInterval(-60))
    let asking = rows(ask: true)
    let placed = StatusPanelRule.placements(asking, before: idle, now: now)
    let approve = try #require(asking.first { $0.title == "Approve" })
    let deny = try #require(asking.first { $0.title == "Deny" })
    let stop = try #require(asking.first { $0.title == "Stop KOS" })
    // Just arrived: a press on a deciding row is ignored; Stop, which arrived with them, is not.
    #expect(!StatusPanelRule.mayPress(approve, placed: placed[approve.id], now: now.addingTimeInterval(0.2)))
    #expect(!StatusPanelRule.mayPress(deny, placed: placed[deny.id], now: now.addingTimeInterval(0.49)))
    #expect(StatusPanelRule.mayPress(stop, placed: placed[stop.id], now: now))
    #expect(StatusPanelRule.mayPress(approve, placed: placed[approve.id], now: now.addingTimeInterval(0.5)))
    // A row that kept its place keeps its time; one that moved starts again.
    let quit = try #require(asking.last)
    #expect(placed[quit.id]?.since == now)
    #expect(idle["Disconnect"]?.index == 0)
    #expect(placed["Disconnect"]?.since == now)
    let still = StatusPanelRule.placements(asking, before: placed, now: now.addingTimeInterval(5))
    #expect(still[approve.id]?.since == now)
    // Approve moved by a row arriving above it is held again.
    let above = StatusRow(kind: .takeOver, title: "Take over", symbol: "hand.raised")
    let moved = StatusPanelRule.placements([stop, above, approve], before: placed, now: now.addingTimeInterval(9))
    #expect(!StatusPanelRule.mayPress(approve, placed: moved[approve.id], now: now.addingTimeInterval(9.1)))
    // A deciding row nobody placed is never pressed; any other row always is.
    #expect(!StatusPanelRule.mayPress(approve, placed: nil, now: now))
    #expect(StatusPanelRule.mayPress(quit, placed: nil, now: now))
  }

  @Test("the arrows walk the rows round the ends")
  @MainActor func arrows() {
    #expect(StatusPanel.step(nil, by: 1, of: 5) == 0)
    #expect(StatusPanel.step(nil, by: -1, of: 5) == 4)
    #expect(StatusPanel.step(4, by: 1, of: 5) == 0)
    #expect(StatusPanel.step(0, by: -1, of: 5) == 4)
    #expect(StatusPanel.step(2, by: 1, of: 5) == 3)
    #expect(StatusPanel.step(nil, by: 1, of: 0) == nil)
  }
}
