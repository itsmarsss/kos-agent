import DeviceCore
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

  @Test("the microphone on is its mute and its off, under Stop, and both gone when it closes")
  func listening() {
    let quiet = titles { $0.kos = [line]; $0.mic = .live }
    #expect(Array(quiet.prefix(2)) == ["Mute", "Stop listening"])
    #expect(!titles { $0.kos = [line] }.contains("Stop listening"))
    let live = titles { $0.kos = [line]; $0.sessionLive = true; $0.mic = .live }
    #expect(Array(live.prefix(3)) == ["Stop KOS", "Mute", "Stop listening"])
    var state = StatusPanelState()
    state.mic = .live
    // The key only while KOS for Mac holds it.
    #expect(StatusRow.rows(for: state)[0].keys == nil)
    state.muteKey = "⌃⌥⌘M"
    let mute = StatusRow.rows(for: state)[0]
    #expect(mute.kind == .mute && mute.symbol == "mic.fill" && mute.keys == "⌃⌥⌘M")
    state.mic = .muted
    let rows = StatusRow.rows(for: state)
    #expect(rows[0].kind == .mute && rows[0].title == "Unmute" && rows[0].symbol == "mic.slash.fill" && rows[1].kind == .stopListening)
    // They decide nothing for the owner: pressable the moment they are drawn, as Stop is.
    #expect(!rows[0].decides && !rows[1].decides)
  }

  @Test("the menu bar's own mark is a microphone for as long as the chat's is open, whatever KOS is at")
  func mark() {
    #expect(StatusIcon.symbol(.idle, connected: true).name == "cursorarrow")
    #expect(StatusIcon.symbol(.idle, connected: false).name == "cursorarrow.slash")
    #expect(StatusIcon.symbol(.working, connected: true).name == "cursorarrow.rays")
    for turn in [MenuTurn.State.idle, .working, .paused, .waiting] {
      let open = StatusIcon.symbol(turn, connected: true, mic: .live)
      #expect(open.name == "mic.fill" && open.says.contains("listening"), "\(turn)")
      let lost = StatusIcon.symbol(turn, connected: false, mic: .reconnecting)
      #expect(lost.name == "mic.badge.xmark" && lost.says.contains("reconnecting"), "\(turn)")
      let muted = StatusIcon.symbol(turn, connected: true, mic: .muted)
      #expect(muted.name == "mic.slash.fill" && muted.says.contains("muted"), "\(turn)")
    }
    #expect(StatusIcon.symbol(.paused, connected: true, mic: .live).says == "KOS for Mac, listening, paused: you have control")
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

  @Test("Whole screen is a switch over the pause, with its time and the KOS to pick; none where it is not offered")
  func whole() {
    var state = StatusPanelState()
    state.kos = [line]
    #expect(!StatusRow.rows(for: state).contains { $0.title == "Whole screen" })
    state.whole = WholeState(choices: [.init(id: "h", name: "home.local"), .init(id: "w", name: "work.local")])
    #expect(StatusRow.rows(for: state).suffix(5).map(\.kind) == [.whole(false), .wholeFor("h"), .wholeFor("w"), .pause(false), .quit])
    state.whole = WholeState(phase: .on, left: "28 min")
    let row = StatusRow.rows(for: state).first { $0.kind == .whole(true) }
    #expect(row?.keys == "28 min" && row?.tone == .violet && row?.decides == false)
  }

  @Test("on with no session it can be stopped, taken over, handed back and given more time")
  @MainActor func wholeWithNoSession() {
    func rows(_ phase: WholeScreen.Phase) -> [String] {
      Array(titles {
        $0.kos = [line]
        $0.turn = MenuTurn.of(session: nil, chat: ChatModel(), whole: phase)
        $0.sessionLive = phase != .off
      }.prefix(3))
    }
    #expect(rows(.on) == ["Stop KOS", "Take over", "15 more minutes"])
    #expect(rows(.paused) == ["Stop KOS", "Hand back", "15 more minutes"])
    #expect(MenuTurn.of(session: nil, chat: ChatModel()) == .idle)
  }

  @Test("the mark is violet for as long as it is on, whatever else is, and amber while the owner has the Mac")
  func wholeMark() {
    for turn in [MenuTurn.State.idle, .working, .waiting] {
      for mic in [MicState.off, .live, .muted] { #expect(StatusIcon.tint(turn, mic: mic, whole: true) == .violet) }
      #expect(StatusIcon.symbol(turn, connected: true, whole: true).says.hasSuffix("Whole screen on"))
    }
    #expect(StatusIcon.tint(.paused, whole: true) == .amber)
    #expect(StatusIcon.tint(.idle) == .none && StatusIcon.tint(.working) == .accent && StatusIcon.tint(.idle, mic: .muted) == .danger)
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

  @Test("a session starting with the pointer over a row: Stop is in the panel at once, and that row has not moved")
  func stopAtOnce() throws {
    let idle = rows(ask: false)
    let asking = rows(ask: true)
    let chat = try #require(idle.firstIndex { $0.title == "Chat with KOS" })
    let drawn = StatusPanelRule.arrange(shown: idle, next: asking, hovered: chat)
    // The row under the pointer, and every row above it, is exactly where it was.
    #expect(drawn.rows[chat].title == "Chat with KOS")
    #expect(Array(drawn.rows.prefix(chat + 1)).map(\.id) == Array(idle.prefix(chat + 1)).map(\.id))
    // Stop KOS is drawn now, straight after it, pressable at once; Approve and Deny follow, and nothing is lost.
    #expect(drawn.rows[chat + 1].title == "Stop KOS")
    #expect(drawn.rows[chat + 1].kind == .stop)
    #expect(Set(drawn.rows.map(\.id)) == Set(asking.map(\.id)))
    #expect(!drawn.settled)
    let stop = drawn.rows[chat + 1]
    let placed = StatusPanelRule.placements(drawn.rows, before: [:], now: Date(timeIntervalSince1970: 0))
    #expect(StatusPanelRule.mayPress(stop, placed: placed[stop.id], ask: nil, now: Date(timeIntervalSince1970: 0)))
    // The pointer gone, the rows take their proper order, Stop KOS first.
    let after = StatusPanelRule.arrange(shown: drawn.rows, next: asking, hovered: nil)
    #expect(after.settled)
    #expect(after.rows == asking)
    #expect(after.rows.first?.title == "Stop KOS")
  }

  @Test("with the pointer over the top row the reflow waits, and Stop is still drawn")
  func topRowWaits() {
    let idle = rows(ask: false)
    let asking = rows(ask: true)
    let drawn = StatusPanelRule.arrange(shown: idle, next: asking, hovered: 0)
    #expect(!drawn.settled)
    #expect(drawn.rows[0].id == idle[0].id)
    #expect(drawn.rows[1].title == "Stop KOS")
    // A session ending under the pointer: the row it is on stays, though it is no longer one of the panel's.
    let ended = StatusPanelRule.arrange(shown: asking, next: idle, hovered: 1)
    #expect(!ended.settled)
    #expect(Array(ended.rows.prefix(2)).map(\.title) == ["Stop KOS", "Approve"])
  }

  @Test("what does not move the pointer's row is drawn at once, in its proper order")
  func drawnAtOnce() throws {
    let idle = rows(ask: false)
    // No row under the pointer: as it should be.
    #expect(StatusPanelRule.arrange(shown: idle, next: rows(ask: true), hovered: nil).settled)
    // The same rows, a switch flipped: at once, with the switch's new side.
    var paused = StatusPanelState()
    paused.kos = [line]
    paused.canDisconnect = true
    paused.pausedHere = true
    let pause = try #require(idle.firstIndex { $0.title == "Pause KOS on this Mac" })
    let flipped = StatusPanelRule.arrange(shown: idle, next: StatusRow.rows(for: paused), hovered: pause)
    #expect(flipped.settled)
    #expect(flipped.rows[pause].kind == .pause(true))
    // Rows changing below the pointer's row move nothing above it.
    var connecting = StatusPanelState()
    connecting.kos = [line]
    connecting.canDisconnect = true
    connecting.canRetry = true
    let before = StatusRow.rows(for: connecting)
    #expect(StatusPanelRule.arrange(shown: before, next: before.dropLast() + [before.last!], hovered: 0).settled)
    // The head over the rows changing height moves every row: held, the rows kept as drawn.
    #expect(!StatusPanelRule.arrange(shown: idle, next: idle, hovered: 2, headMoved: true).settled)
    #expect(StatusPanelRule.arrange(shown: idle, next: idle, hovered: nil, headMoved: true).settled)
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
    #expect(!StatusPanelRule.mayPress(approve, placed: placed[approve.id], ask: "a1", now: now.addingTimeInterval(0.2)))
    #expect(!StatusPanelRule.mayPress(deny, placed: placed[deny.id], ask: "a1", now: now.addingTimeInterval(0.49)))
    #expect(StatusPanelRule.mayPress(stop, placed: placed[stop.id], ask: nil, now: now))
    #expect(StatusPanelRule.mayPress(approve, placed: placed[approve.id], ask: "a1", now: now.addingTimeInterval(0.5)))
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
    #expect(!StatusPanelRule.mayPress(approve, placed: moved[approve.id], ask: "a1", now: now.addingTimeInterval(9.1)))
    // A deciding row nobody placed is never pressed; any other row always is.
    #expect(!StatusPanelRule.mayPress(approve, placed: nil, ask: "a1", now: now))
    #expect(StatusPanelRule.mayPress(quit, placed: nil, ask: nil, now: now))
  }

  private func asking(_ id: String) -> [StatusRow] {
    var state = StatusPanelState()
    state.kos = [line]
    state.canDisconnect = true
    state.sessionLive = true
    state.turn = MenuTurn(state: .waiting, ask: ChatModel.Ask(id: id, tool: "computer.act", summary: "Click Submit", chat: "mac:owner"), session: true)
    return StatusRow.rows(for: state)
  }

  @Test("a new ask's Approve is a new row: it stands from now, and never takes the old ask's place under the pointer")
  func oneAskAfterAnother() throws {
    let now = Date(timeIntervalSince1970: 1_000)
    let first = asking("a1")
    let second = asking("a2")
    let approveA = try #require(first.first { $0.kind == .approve("a1") })
    let approveB = try #require(second.first { $0.kind == .approve("a2") })
    #expect(approveA.id != approveB.id)
    #expect(approveA.title == approveB.title)
    // Ask A has stood a minute; it is settled and B arrives in one redraw. B's row has stood no time at all.
    let old = StatusPanelRule.placements(first, before: [:], now: now.addingTimeInterval(-60))
    let placed = StatusPanelRule.placements(second, before: old, now: now)
    #expect(placed[approveB.id]?.since == now)
    #expect(!StatusPanelRule.mayPress(approveB, placed: placed[approveB.id], ask: "a2", now: now.addingTimeInterval(0.1)))
    #expect(StatusPanelRule.mayPress(approveB, placed: placed[approveB.id], ask: "a2", now: now.addingTimeInterval(0.6)))
    // With the pointer on A's Approve, the row kept under it is still A's: B's rows are drawn after it, not in it.
    let index = try #require(first.firstIndex { $0.id == approveA.id })
    let drawn = StatusPanelRule.arrange(shown: first, next: second, hovered: index)
    #expect(drawn.rows[index].kind == .approve("a1"))
    #expect(drawn.rows.contains { $0.kind == .approve("a2") })
    #expect(!drawn.settled)
    // A press on A's row, whose ask is no longer the one waiting, does nothing, however long it has stood.
    #expect(!StatusPanelRule.mayPress(approveA, placed: old[approveA.id], ask: "a2", now: now.addingTimeInterval(5)))
    #expect(!StatusPanelRule.mayPress(approveA, placed: old[approveA.id], ask: nil, now: now.addingTimeInterval(5)))
    let denyA = try #require(first.first { $0.kind == .deny("a1") })
    #expect(!StatusPanelRule.mayPress(denyA, placed: old[denyA.id], ask: "a2", now: now.addingTimeInterval(5)))
  }

  @Test("the arrows stay on the row they are on across redraws, and never come to rest on Approve or Deny")
  func arrowsFollowTheRow() {
    let idle = rows(ask: false)
    let live = asking("a1")
    // On Calendar as a session starts and rows arrive above: still on Calendar, wherever it now stands.
    #expect(StatusPanelRule.picked("Calendar", in: idle) == idle.firstIndex { $0.title == "Calendar" })
    #expect(StatusPanelRule.picked("Calendar", in: live) == live.firstIndex { $0.title == "Calendar" })
    #expect(StatusPanelRule.picked("Stop KOS", in: live) == 0)
    // A row that has gone, and none, are none.
    #expect(StatusPanelRule.picked("Stop KOS", in: idle) == nil)
    #expect(StatusPanelRule.picked(nil, in: live) == nil)
    // A deciding row is not kept across a redraw: Return on it needs the arrows to go there again, and the settle.
    #expect(StatusPanelRule.picked("approve a1", in: live) == nil)
    #expect(StatusPanelRule.picked("deny a1", in: live) == nil)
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
