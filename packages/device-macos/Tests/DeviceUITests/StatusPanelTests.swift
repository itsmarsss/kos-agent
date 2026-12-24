import DeviceKit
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
