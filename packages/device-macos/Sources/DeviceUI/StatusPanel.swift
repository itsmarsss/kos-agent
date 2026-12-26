import DeviceCore
import DeviceKit
import SwiftUI

/// One KOS this Mac is paired with, as the menu bar's panel says it: its host, where its line stands, and how that reads.
public struct StatusLine: Equatable, Identifiable {
  public enum Tone: Equatable { case ok, busy, warn, off }

  public let id: String
  /// The KOS, by its host.
  public let host: String
  /// Where the line stands, with this Mac's name there when it is connected: "Connected as Studio MacBook".
  public let words: String
  public let tone: Tone

  public init(id: String, host: String, words: String, tone: Tone) {
    self.id = id
    self.host = host
    self.words = words
    self.tone = tone
  }
}

/// KOS for Mac's own mark in the menu bar, which is there whatever its windows do: so it is what says the
/// microphone is on. On, the mark is a microphone, struck through while muted, whatever else KOS is at (the tint and the words beside it
/// still say that); off, it is the pointer, as ever.
public enum StatusIcon {
  public static func symbol(_ turn: MenuTurn.State, connected: Bool, mic: MicState = .off, whole: Bool = false) -> (name: String, says: String) {
    var at: String
    switch turn {
    case .idle: at = ""
    case .working: at = ", working"
    case .paused: at = ", paused: you have control"
    case .waiting: at = ", waiting on you"
    }
    if whole { at += ", Whole screen on" }
    if mic != .off { return (mic.symbol, "KOS for Mac, \(mic == .live ? "listening" : "microphone \(mic.says.lowercased())")\(at)") }
    if turn == .idle, !whole { return (connected ? "cursorarrow" : "cursorarrow.slash", "KOS for Mac") }
    return ("cursorarrow.rays", "KOS for Mac\(at)")
  }

  public enum Tint: Equatable { case none, accent, violet, amber, danger }

  /// The mark's colour. Whole screen's own for as long as it is on, whatever else is, but amber while the owner has
  /// the Mac: the mark is the sign of it that no window covers.
  public static func tint(_ turn: MenuTurn.State, mic: MicState = .off, whole: Bool = false) -> Tint {
    switch turn {
    case .paused: return .amber
    case _ where whole: return .violet
    case .idle: return mic == .off ? .none : mic == .muted ? .danger : .accent
    case .working: return .accent
    case .waiting: return .none
    }
  }
}

/// What the menu bar's panel shows: each KOS's line, what KOS is at, and what can be done now.
public struct StatusPanelState: Equatable {
  public var kos: [StatusLine] = []
  public var turn: MenuTurn = .idle
  /// A session is live or being asked for: Stop KOS leads the panel.
  public var sessionLive = false
  /// The chat's microphone: on, the panel says so, with the ways to mute it and to close it.
  public var mic = MicState.off
  /// The key that mutes, while KOS for Mac holds it.
  public var muteKey: String?
  /// Whole screen's switch, where it is offered.
  public var whole: WholeState?
  /// "Pause KOS on this Mac" is on.
  public var pausedHere = false
  /// A line dropped or was taken, which Try now dials again; some line is off; some line is on.
  public var canRetry = false
  public var canConnect = false
  public var canDisconnect = false
  /// Why the pause could not be changed, when the Keychain refused to keep it.
  public var pauseProblem: String?

  public init() {}
}

/// What the panel's rows do. Each closes the panel after it, but the pause switch.
public struct StatusPanelActions {
  public var stop: () -> Void = {}
  public var toggleMute: () -> Void = {}
  public var stopListening: () -> Void = {}
  public var approve: (String) -> Void = { _ in }
  public var deny: (String) -> Void = { _ in }
  public var takeOver: () -> Void = {}
  public var handBack: () -> Void = {}
  public var extend: () -> Void = {}
  public var retry: () -> Void = {}
  public var connect: () -> Void = {}
  public var disconnect: () -> Void = {}
  public var chat: () -> Void = {}
  public var sendClipboard: () -> Void = {}
  public var calendar: () -> Void = {}
  public var open: () -> Void = {}
  public var setPaused: (Bool) -> Void = { _ in }
  public var setWhole: (Bool) -> Void = { _ in }
  /// The KOS it is for, by its id, when several are connected.
  public var chooseWhole: (String) -> Void = { _ in }
  public var quit: () -> Void = {}
  /// The row the pointer is over, by its place, or none: what an open panel never moves (StatusPanelRule.arrange).
  public var hover: (Int?) -> Void = { _ in }
  /// The row the arrows are on, by what it is, or none.
  public var pick: (String?) -> Void = { _ in }
  /// Escape, or a row that is done with: the panel goes.
  public var close: () -> Void = {}

  public init() {}
}

/// One row of the panel: what it says, its symbol, its key when it has one, and what it is.
public struct StatusRow: Equatable, Identifiable {
  public enum Kind: Equatable {
    case stop, mute, stopListening, approve(String), deny(String), takeOver, handBack, extend, retry, connect, disconnect, chat, sendClipboard, calendar, open, quit
    /// The pause switch, with where it stands.
    case pause(Bool)
    /// Whole screen's switch, with where it stands, and a KOS to turn it on for.
    case whole(Bool)
    case wholeFor(String)
  }

  public enum Tone: Equatable { case plain, accent, violet, danger }

  public let kind: Kind
  public let title: String
  public let symbol: String
  public var keys: String?
  public var tone = Tone.plain
  /// A hairline above it: where one group of rows ends and the next begins.
  public var leads = false

  /// What makes a row the same row from one drawing to the next: its title, and for Approve and Deny the ask they
  /// decide. A new ask's rows are new rows: they stand from when they are drawn, and never take an old ask's place.
  public var id: String {
    switch kind {
    case .approve(let ask): return "approve \(ask)"
    case .deny(let ask): return "deny \(ask)"
    case .wholeFor(let kos): return "whole \(kos)"
    default: return title
    }
  }

  /// A row that decides something for the owner: an approval given or refused. Stop is not one: a mistaken Stop is
  /// safe, so it is pressable the moment it is drawn.
  public var decides: Bool {
    switch kind {
    case .approve, .deny: return true
    default: return false
    }
  }

  /// The panel's rows for a state, top to bottom: the same actions, on the same conditions, as the menu had.
  /// Stop leads whenever a session is live or asked for, or a turn is running; then what the turn offers; each
  /// KOS's line; the windows; the pause; Quit.
  public static func rows(for state: StatusPanelState) -> [StatusRow] {
    var out: [StatusRow] = []
    let turn = state.turn
    if state.sessionLive {
      out.append(StatusRow(kind: .stop, title: "Stop KOS", symbol: "stop.fill", tone: .danger))
    } else if turn.state != .idle {
      out.append(StatusRow(kind: .stop, title: "Stop", symbol: "stop.fill", tone: .danger))
    }
    // The microphone on is said here whatever else is: a row that shows where it stands and mutes it, and one that closes it.
    if state.mic != .off {
      let muted = state.mic == .muted
      out.append(StatusRow(kind: .mute, title: muted ? "Unmute" : "Mute", symbol: state.mic.symbol, keys: state.muteKey, tone: muted ? .danger : .accent))
      out.append(StatusRow(kind: .stopListening, title: "Stop listening", symbol: "xmark"))
    }
    switch turn.state {
    case .waiting:
      if let ask = turn.ask {
        out.append(StatusRow(kind: .approve(ask.id), title: "Approve", symbol: "checkmark", tone: .accent))
        out.append(StatusRow(kind: .deny(ask.id), title: "Deny", symbol: "xmark"))
      }
    case .paused:
      out.append(StatusRow(kind: .handBack, title: "Hand back", symbol: "hand.raised", tone: .accent))
    case .working:
      if turn.session || turn.whole { out.append(StatusRow(kind: .takeOver, title: "Take over", symbol: "hand.raised")) }
    case .idle:
      if turn.whole { out.append(StatusRow(kind: .takeOver, title: "Take over", symbol: "hand.raised")) }
    }
    if (turn.session && turn.state != .idle) || turn.whole { out.append(StatusRow(kind: .extend, title: "15 more minutes", symbol: "clock")) }
    let several = state.kos.count > 1
    var lines: [StatusRow] = []
    if state.canRetry { lines.append(StatusRow(kind: .retry, title: several ? "Try all now" : "Try now", symbol: "arrow.clockwise")) }
    if state.canConnect { lines.append(StatusRow(kind: .connect, title: several ? "Connect All" : "Connect", symbol: "bolt")) }
    if state.canDisconnect { lines.append(StatusRow(kind: .disconnect, title: several ? "Disconnect All" : "Disconnect", symbol: "bolt.slash")) }
    if !state.kos.isEmpty {
      lines.append(StatusRow(kind: .chat, title: "Chat with KOS", symbol: "bubble.left", keys: "⌥⌘K"))
      lines.append(StatusRow(kind: .sendClipboard, title: "Send Clipboard to KOS", symbol: "doc.on.clipboard"))
      lines.append(StatusRow(kind: .calendar, title: "Calendar", symbol: "calendar"))
    }
    lines.append(StatusRow(kind: .open, title: state.kos.isEmpty ? "Pair with KOS…" : "Open KOS for Mac…", symbol: "macwindow"))
    if !out.isEmpty, !lines.isEmpty { lines[0].leads = true }
    out += lines
    if let whole = state.whole {
      let on = whole.phase != .off
      out.append(StatusRow(kind: .whole(on), title: "Whole screen", symbol: WholeState.symbol, keys: whole.left, tone: on ? .violet : .plain, leads: true))
      out += whole.choices.map { StatusRow(kind: .wholeFor($0.id), title: "For \($0.name)", symbol: "arrow.turn.down.right") }
    }
    out.append(StatusRow(kind: .pause(state.pausedHere), title: "Pause KOS on this Mac", symbol: "pause", leads: state.whole == nil))
    out.append(StatusRow(kind: .quit, title: "Quit", symbol: "power", keys: "⌘Q", leads: true))
    return out
  }
}

/// Where a row stands in the panel, and since when: what a press on a row that decides is held to.
public struct RowPlacement: Equatable {
  public let index: Int
  public let since: Date

  public init(index: Int, since: Date) {
    self.index = index
    self.since = since
  }
}

/// The panel is open while things change under it. Two rules keep a row that decides something (Approve, Deny) from
/// arriving under a pointer that did not move onto it, and neither ever keeps Stop back: the row under the pointer
/// is never moved, everything else is drawn at once; and a press on a deciding row counts only once the row has
/// stood where it is for a moment.
public enum StatusPanelRule {
  /// How long a deciding row must have stood in its place before a press on it counts.
  public static let settle: TimeInterval = 0.5

  /// The rows to draw now, and whether they are in their proper order. With no row under the pointer, or when the
  /// rows as they should be leave that row and all above it where they are, they are drawn as they should be. When
  /// they would move the row under the pointer (`hovered`, its place among `shown`), or the head over the rows has
  /// changed height (`headMoved`), that row and those above it stay exactly as drawn, and everything else follows it
  /// in its proper order: so a row that belongs at the top, Stop KOS above all, is in the panel at once, just under
  /// the pointer's row, and goes to its own place when the pointer leaves.
  public static func arrange(shown: [StatusRow], next: [StatusRow], hovered: Int?, headMoved: Bool = false) -> (rows: [StatusRow], settled: Bool) {
    guard let hovered, shown.indices.contains(hovered) else { return (next, true) }
    let kept = Array(shown.prefix(hovered + 1))
    if !headMoved, next.prefix(hovered + 1).map(\.id) == kept.map(\.id), zip(next, kept).allSatisfy({ $0.leads == $1.leads }) { return (next, true) }
    // The rows kept in place say what they say now where they still exist (a switch's side), else what they said.
    let now = Dictionary(next.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
    let held = kept.map { row -> StatusRow in
      guard var fresh = now[row.id] else { return row }
      fresh.leads = row.leads
      return fresh
    }
    let ids = Set(kept.map(\.id))
    return (held + next.filter { !ids.contains($0.id) }, false)
  }

  /// Where each row stands now and since when: a row that is new, or that moved, stands there from `now`.
  public static func placements(_ rows: [StatusRow], before: [String: RowPlacement], now: Date) -> [String: RowPlacement] {
    var out: [String: RowPlacement] = [:]
    for (index, row) in rows.enumerated() {
      if let was = before[row.id], was.index == index { out[row.id] = was } else { out[row.id] = RowPlacement(index: index, since: now) }
    }
    return out
  }

  /// Whether a press on a row counts, by the pointer or by Return. Any row that decides nothing, Stop above all,
  /// at once. Approve and Deny only for the ask that is waiting now (`ask`: a row kept under the pointer may be an
  /// ask's that was settled since), and only after standing in place for `settle`.
  public static func mayPress(_ row: StatusRow, placed: RowPlacement?, ask: String?, now: Date) -> Bool {
    switch row.kind {
    case .approve(let id), .deny(let id):
      guard id == ask, let placed else { return false }
      return now.timeIntervalSince(placed.since) >= settle
    default:
      return true
    }
  }

  /// The row the arrows are on after a redraw: the same row, by what it is, wherever it now stands; none when it
  /// has gone, or when it decides something, so the arrows never rest on an Approve that was drawn under them.
  public static func picked(_ id: String?, in rows: [StatusRow]) -> Int? {
    guard let id, let index = rows.firstIndex(where: { $0.id == id }), !rows[index].decides else { return nil }
    return index
  }
}

/// The menu bar item's panel, in the app's own look: each KOS's line at its head, what KOS is at, then rows the
/// arrows walk and Return presses, Stop first in danger whenever KOS has this Mac or asks for it, the pause as a
/// switch, Quit last.
public struct StatusPanel: View {
  let state: StatusPanelState
  let rows: [StatusRow]
  let ask: String?
  let actions: StatusPanelActions
  let placed: [String: RowPlacement]
  @State private var picked: Int?
  @FocusState private var focused: Bool

  public static let width: CGFloat = 280
  /// How wide the rows' symbols stand, and the head's dots with them.
  static let symbolColumn: CGFloat = 16

  /// `rows`: the rows as whoever shows the panel arranged them (StatusPanelRule.arrange); the state's own when none
  /// are given. `placed`: where each row has stood and since when, kept across redraws.
  /// `ask`: the ask waiting now, which the rows drawn may no longer be about.
  public init(
    state: StatusPanelState, rows: [StatusRow]? = nil, ask: String? = nil, actions: StatusPanelActions, placed: [String: RowPlacement] = [:],
    picked: Int? = nil
  ) {
    self.state = state
    self.ask = ask ?? state.turn.ask?.id
    self.rows = rows ?? StatusRow.rows(for: state)
    self.actions = actions
    self.placed = placed
    _picked = State(initialValue: picked)
  }

  public var body: some View {
    VStack(alignment: .leading, spacing: 2) {
      head
      Hairline().padding(.horizontal, 8).padding(.bottom, 3)
      if state.turn.state != .idle { turnHead }
      ForEach(Array(rows.enumerated()), id: \.element.id) { index, row in
        if row.leads { Hairline().padding(.vertical, 3).padding(.horizontal, 8) }
        line(row, lit: picked == index).onHover { over in actions.hover(over ? index : nil) }
        if let problem = problem(under: row) {
          Text(problem).font(.kos(.detail)).foregroundStyle(Theme.warn).fixedSize(horizontal: false, vertical: true)
            .padding(.horizontal, 8).padding(.leading, Self.symbolColumn + 8).padding(.bottom, 4)
        }
      }
    }
    .padding(5)
    .frame(width: Self.width, alignment: .leading)
    .background(Theme.panel)
    .focusable()
    .focusEffectDisabled()
    .focused($focused)
    .onAppear { focused = true }
    .onKeyPress { press in key(press, rows) }
    .accessibilityElement(children: .contain)
    .accessibilityLabel("KOS for Mac")
  }

  /// Why a switch did not move, said under it.
  private func problem(under row: StatusRow) -> String? {
    switch row.kind {
    case .pause: return state.pauseProblem
    case .whole: return state.whole?.problem
    default: return nil
    }
  }

  /// Each KOS's line: a dot for where it stands, its host, and the words for it under.
  private var head: some View {
    VStack(alignment: .leading, spacing: 6) {
      if state.kos.isEmpty {
        HStack(spacing: 8) {
          Dot(Theme.faint, size: 7).frame(width: Self.symbolColumn)
          Text("Not paired").font(.kos(.control, .semibold)).foregroundStyle(Theme.text)
        }
      }
      ForEach(state.kos) { kos in
        HStack(alignment: .firstTextBaseline, spacing: 8) {
          Dot(Self.colour(kos.tone), size: 7).frame(width: Self.symbolColumn).alignmentGuide(.firstTextBaseline) { $0[.bottom] - 1 }
          VStack(alignment: .leading, spacing: 1) {
            Text(kos.host).font(.kos(.control, .semibold)).foregroundStyle(Theme.text).lineLimit(1).truncationMode(.middle)
            Text(kos.words).font(.kos(.detail)).foregroundStyle(Theme.muted).lineLimit(1).truncationMode(.tail)
          }
        }
        .accessibilityElement(children: .combine)
      }
    }
    .padding(.horizontal, 8)
    .padding(.top, 6)
    .padding(.bottom, 7)
  }

  /// What KOS is at, over the rows that act on it.
  private var turnHead: some View {
    let turn = state.turn
    let tone: Color = turn.state == .working ? Theme.accent : Theme.warn
    return VStack(alignment: .leading, spacing: 0) {
      HStack(alignment: .firstTextBaseline, spacing: 8) {
        Dot(tone, size: 7).frame(width: Self.symbolColumn).alignmentGuide(.firstTextBaseline) { $0[.bottom] - 1 }
        VStack(alignment: .leading, spacing: 1) {
          Text(turn.headline).font(.kos(.control, .semibold)).foregroundStyle(Theme.text)
          if let detail = turn.detail {
            Text(detail).font(.kos(.detail)).foregroundStyle(Theme.muted).lineLimit(2).truncationMode(.tail)
              .fixedSize(horizontal: false, vertical: true)
          }
        }
      }
      .accessibilityElement(children: .combine)
    }
    .padding(.horizontal, 8)
    .padding(.top, 3)
    .padding(.bottom, 5)
  }

  private func line(_ row: StatusRow, lit: Bool) -> some View {
    let colour: Color = Self.colour(row.tone)
    return MenuRow(on: false, lit: Theme.panel2, action: { press(row) }) { _ in
      HStack(spacing: 8) {
        // One column for the symbols, so every row's words start together.
        Image(systemName: row.symbol).frame(width: Self.symbolColumn).accessibilityHidden(true)
        Text(row.title).lineLimit(1)
        Spacer(minLength: 8)
        if let keys = row.keys {
          Text(keys).font(.kos(.detail)).monospacedDigit().foregroundStyle(row.tone == .violet ? Theme.muted : Theme.faint).accessibilityHidden(true)
        }
        if case .pause(let on) = row.kind {
          KOSSwitch(isOn: on) { actions.setPaused($0) }.accessibilityLabel(row.title)
        } else if case .whole(let on) = row.kind {
          KOSSwitch(isOn: on, tint: Theme.violet) { actions.setWhole($0) }.accessibilityLabel(row.title)
        }
      }
      .font(.kos(.control, row.tone == .plain ? .regular : .semibold))
      .foregroundStyle(colour)
    }
    // The row the arrows are on, lit as the pointer lights one.
    .background(lit ? Theme.panel2 : .clear, in: RoundedRectangle(cornerRadius: Theme.radiusSm, style: .continuous))
    .accessibilityLabel(row.keys.map { "\(row.title), \($0)" } ?? row.title)
  }

  /// A row pressed, by the pointer or Return. A switch leaves the panel up; any other is done with.
  private func press(_ row: StatusRow) {
    // A row that decides, pressed before it has stood where it is: the press was aimed at what was there before.
    guard StatusPanelRule.mayPress(row, placed: placed[row.id], ask: ask, now: Date()) else { return }
    switch row.kind {
    case .pause(let on): return actions.setPaused(!on)
    case .whole(let on): return actions.setWhole(!on)
    case .wholeFor(let kos): return actions.chooseWhole(kos)
    case .stop: actions.stop()
    case .mute: actions.toggleMute()
    case .stopListening: actions.stopListening()
    case .approve(let id): actions.approve(id)
    case .deny(let id): actions.deny(id)
    case .takeOver: actions.takeOver()
    case .handBack: actions.handBack()
    case .extend: actions.extend()
    case .retry: actions.retry()
    case .connect: actions.connect()
    case .disconnect: actions.disconnect()
    case .chat: actions.chat()
    case .sendClipboard: actions.sendClipboard()
    case .calendar: actions.calendar()
    case .open: actions.open()
    case .quit: actions.quit()
    }
    actions.close()
  }

  /// The arrows walk the rows, round the ends; Return or Space presses the one they are on; Escape closes.
  private func key(_ press: KeyPress, _ rows: [StatusRow]) -> KeyPress.Result {
    switch press.key {
    case .downArrow: picked = Self.step(picked, by: 1, of: rows.count)
    case .upArrow: picked = Self.step(picked, by: -1, of: rows.count)
    case .return, .space:
      guard let picked, rows.indices.contains(picked) else { return .ignored }
      self.press(rows[picked])
    case .escape: actions.close()
    default: return .ignored
    }
    // Told, so the row the arrows are on is still the one they are on when the panel is drawn again.
    actions.pick(picked.flatMap { rows.indices.contains($0) ? rows[$0].id : nil })
    return .handled
  }

  /// The row after or before the one picked, round the ends; from none, the first going down and the last going up.
  static func step(_ picked: Int?, by delta: Int, of count: Int) -> Int? {
    guard count > 0 else { return nil }
    guard let picked else { return delta > 0 ? 0 : count - 1 }
    return (picked + delta + count) % count
  }

  private static func colour(_ tone: StatusRow.Tone) -> Color {
    switch tone {
    case .plain: Theme.text
    case .accent: Theme.accent
    case .violet: Theme.violet
    case .danger: Theme.danger
    }
  }

  private static func colour(_ tone: StatusLine.Tone) -> Color {
    switch tone {
    case .ok: Theme.ok
    case .busy: Theme.accent
    case .warn: Theme.warn
    case .off: Theme.faint
    }
  }
}
