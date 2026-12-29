import AppKit
import DeviceCore
import DeviceLink
import DeviceUI
import SwiftUI

/// The menu bar item: what KOS is at (idle, working at a step, waiting on the owner, paused while they have the
/// Mac), and its panel: where KOS for Mac stands with each KOS, what can be done now with Stop always first, the
/// pause, and the windows. The panel is the app's own, drawn from its kit, not a system menu.
@MainActor
final class StatusMenu: NSObject {
  struct Snapshot {
    /// Each KOS this Mac is paired with, by name, and its line.
    var kos: [(name: String, link: Connection.Status)]
    var session: LiveSession?
    /// What KOS is at, on this Mac and in the chat window.
    var turn: MenuTurn
    /// The session's time left beside the icon.
    var timeInMenuBar: Bool
  }

  var snapshot: () -> Snapshot
  var onOpen: (() -> Void)?
  /// The chat window, as its key opens it.
  var onChat: (() -> Void)?
  /// The calendar's window.
  var onCalendar: (() -> Void)?
  /// What the owner copied, sent into the chat window's chat as their message.
  var onSendClipboard: (() -> Void)?
  /// Each of these acts on every KOS it can: one at a time is the window's.
  var onReconnect: (() -> Void)?
  var onConnect: (() -> Void)?
  var onDisconnect: (() -> Void)?
  var onPause: (() -> Void)?
  var onResume: (() -> Void)?
  var onStop: (() -> Void)?
  /// Whether a session is live or being asked for: the panel then opens on Stop KOS.
  var sessionLive: () -> Bool = { false }
  /// Where the chat's microphone stands, and the owner's word to mute it or unmute it, and to close it.
  var mic: () -> MicState = { .off }
  var onToggleMute: (() -> Void)?
  /// The key that mutes, while KOS for Mac holds it.
  var muteKey: () -> String? = { nil }
  /// The chat window's key, while KOS for Mac holds it.
  var chatKey: () -> String? = { nil }
  var onStopListening: (() -> Void)?
  /// "Pause KOS on this Mac": where it stands, and the owner's change to it.
  var pausedHere: () -> Bool = { false }
  var onSetPaused: ((Bool) -> Void)?
  /// Why the pause could not be changed, when the Keychain refused: said in the panel beside the switch.
  var pauseProblem: () -> String? = { nil }
  var onExtend: (() -> Void)?
  /// An approval decided from the panel, by its id.
  var onDecide: ((_ ask: String, _ approved: Bool, _ keyed: Bool) -> Void)?

  private let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
  private var panel: NSPanel?
  /// What closes the panel when the owner clicks anywhere else: one for other apps, one for this app's own windows.
  private var outside: [Any] = []
  /// The rows the open panel shows, where each has stood and since when, and whether a rearrangement is waiting
  /// for the pointer to leave (StatusPanelRule).
  private var shown: [StatusRow] = []
  private var placed: [String: RowPlacement] = [:]
  /// The row under the pointer, by its place among `shown`, and the head drawn over the rows.
  private var hovered: Int?
  /// The row the arrows are on, by what it is, so it is still theirs after a redraw.
  private var picked: String?
  private var head: StatusPanelState?
  private var held: Timer?
  /// Open now: its keys are the panel's while it is, so nothing is typed for KOS then.
  var isOpen: Bool { panel != nil }

  init(snapshot: @escaping () -> Snapshot) {
    self.snapshot = snapshot
    super.init()
    item.button?.target = self
    item.button?.action = #selector(toggle)
    item.button?.setAccessibilityLabel("KOS for Mac")
    refresh()
  }

  // MARK: The panel

  @objc private func toggle() {
    if isOpen { close() } else { open() }
  }

  /// The panel under the menu bar item, with the keyboard, as it stands now.
  private func open() {
    guard let button = item.button, let anchor = button.window else { return }
    let host = hosted(state()).view
    let size = host.frame.size
    let panel = KeyPanel(contentRect: CGRect(origin: .zero, size: size), styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
    panel.isFloatingPanel = true
    panel.level = .popUpMenu
    panel.hidesOnDeactivate = false
    panel.isReleasedWhenClosed = false
    panel.backgroundColor = .clear
    panel.isOpaque = false
    panel.hasShadow = true
    panel.contentView = host
    let under = anchor.convertToScreen(button.convert(button.bounds, to: nil))
    let screen = anchor.screen?.visibleFrame ?? .zero
    // Under the item, its left edge on the item's, kept on the screen.
    let x = min(max(under.minX, screen.minX + 6), max(screen.minX + 6, screen.maxX - size.width - 6))
    panel.setFrameOrigin(CGPoint(x: x, y: under.minY - size.height - 4))
    panel.makeKeyAndOrderFront(nil)
    self.panel = panel
    button.highlight(true)
    // A click anywhere but the panel or the item closes it.
    let mask: NSEvent.EventTypeMask = [.leftMouseDown, .rightMouseDown, .otherMouseDown]
    if let global = NSEvent.addGlobalMonitorForEvents(matching: mask, handler: { [weak self] _ in MainActor.assumeIsolated { self?.close() } }) {
      outside.append(global)
    }
    if let local = NSEvent.addLocalMonitorForEvents(matching: mask, handler: { [weak self] event in
      MainActor.assumeIsolated {
        guard let self, let panel = self.panel, event.window !== panel, event.window !== self.item.button?.window else { return }
        self.close()
      }
      return event
    }) {
      outside.append(local)
    }
  }

  func close() {
    held?.invalidate()
    held = nil
    shown = []
    placed = [:]
    hovered = nil
    picked = nil
    head = nil
    outside.forEach(NSEvent.removeMonitor)
    outside = []
    panel?.orderOut(nil)
    panel = nil
    item.button?.highlight(false)
  }

  /// The panel's content as things stand; drawn again whenever they change while it is open.
  private func state() -> StatusPanelState {
    let now = snapshot()
    var state = StatusPanelState()
    state.kos = now.kos.enumerated().map { index, kos in
      let (words, tone) = Self.line(kos.link)
      return StatusLine(id: "\(index) \(kos.name)", host: kos.name, words: words, tone: tone)
    }
    state.turn = now.turn
    state.sessionLive = sessionLive()
    state.mic = mic()
    state.muteKey = muteKey()
    state.chatKey = chatKey()
    state.pausedHere = pausedHere()
    let links = now.kos.map(\.link)
    state.canRetry = links.contains(where: Self.redialable)
    state.canConnect = links.contains(.disconnected)
    state.canDisconnect = links.contains { $0 != .disconnected }
    state.pauseProblem = pauseProblem()
    return state
  }

  /// The panel as things stand, drawn without moving the row under the pointer (StatusPanelRule.arrange): when it
  /// would move, that row and the head over it stay as drawn and the rest follows, Stop KOS among it at once; false
  /// then, and it is drawn in its proper order when the pointer leaves. A row that is new or has moved stands where
  /// it is from now.
  private func content(_ state: StatusPanelState) -> (panel: StatusPanel, settled: Bool) {
    let headMoved = head.map { $0.kos != state.kos || $0.turn != state.turn } ?? false
    let arranged = StatusPanelRule.arrange(shown: shown, next: StatusRow.rows(for: state), hovered: hovered, headMoved: headMoved)
    var drawn = state
    if !arranged.settled, let head {
      drawn.kos = head.kos
      drawn.turn = head.turn
    }
    head = drawn
    shown = arranged.rows
    placed = StatusPanelRule.placements(shown, before: placed, now: Date())
    var actions = StatusPanelActions()
    actions.stop = { [weak self] in self?.onStop?() }
    actions.toggleMute = { [weak self] in self?.onToggleMute?() }
    actions.stopListening = { [weak self] in self?.onStopListening?() }
    actions.approve = { [weak self] id, keyed in self?.onDecide?(id, true, keyed) }
    actions.deny = { [weak self] id in self?.onDecide?(id, false, false) }
    actions.takeOver = { [weak self] in self?.onPause?() }
    actions.handBack = { [weak self] in self?.onResume?() }
    actions.extend = { [weak self] in self?.onExtend?() }
    actions.retry = { [weak self] in self?.onReconnect?() }
    actions.connect = { [weak self] in self?.onConnect?() }
    actions.disconnect = { [weak self] in self?.onDisconnect?() }
    actions.chat = { [weak self] in self?.onChat?() }
    actions.sendClipboard = { [weak self] in self?.onSendClipboard?() }
    actions.calendar = { [weak self] in self?.onCalendar?() }
    actions.open = { [weak self] in self?.onOpen?() }
    actions.setPaused = { [weak self] on in
      self?.onSetPaused?(on)
      self?.redraw()
    }
    actions.quit = { NSApp.terminate(nil) }
    actions.close = { [weak self] in self?.close() }
    actions.hover = { [weak self] index in self?.hovered = index }
    actions.pick = { [weak self] id in self?.picked = id }
    let panel = StatusPanel(
      state: drawn, rows: shown, ask: state.turn.ask?.id, actions: actions, placed: placed, picked: StatusPanelRule.picked(picked, in: shown))
    return (panel, arranged.settled)
  }

  /// The panel's content in a view of its own shape: rounded, hairlined, as tall as its rows.
  private func hosted(_ state: StatusPanelState) -> (view: NSView, settled: Bool) {
    let (content, settled) = content(state)
    let host = NSHostingView(rootView: content.kosWindowVisibility())
    host.frame = CGRect(origin: .zero, size: host.fittingSize)
    host.wantsLayer = true
    host.layer?.cornerRadius = 10
    host.layer?.masksToBounds = true
    host.layer?.borderWidth = 1
    host.layer?.borderColor = NSColor.separatorColor.cgColor
    return (host, settled)
  }

  /// The open panel drawn again as things changed, at once, at the size its rows now need, its top where it was.
  /// Only the row under the pointer is never moved: while that keeps the rows out of their proper order, it is
  /// looked at again until the pointer has left.
  private func redraw() {
    guard let panel else { return }
    if !panel.frame.contains(NSEvent.mouseLocation) { hovered = nil }
    let (host, settled) = hosted(state())
    let top = panel.frame.maxY
    panel.contentView = host
    panel.setFrame(CGRect(x: panel.frame.minX, y: top - host.frame.height, width: host.frame.width, height: host.frame.height), display: true)
    if settled {
      held?.invalidate()
      held = nil
    } else if held == nil {
      held = Timer.scheduledTimer(withTimeInterval: 0.15, repeats: true) { [weak self] _ in
        MainActor.assumeIsolated {
          guard let self, let panel = self.panel, !panel.frame.contains(NSEvent.mouseLocation) else { return }
          self.redraw()
        }
      }
    }
  }

  /// Redraws the icon and the words beside it; the menu itself is built fresh each time it opens.
  func refresh() {
    let now = snapshot()
    let mic = mic()
    let connected = now.kos.contains { if case .connected = $0.link { return true } else { return false } }
    // The mark is a microphone for as long as the chat's is on, whatever KOS for Mac's windows do (StatusIcon).
    let mark = StatusIcon.symbol(now.turn.state, connected: connected, mic: mic, pausedHere: pausedHere())
    var image = NSImage(systemSymbolName: mark.name, accessibilityDescription: mark.says)
    var tint: NSColor?
    switch now.turn.state {
    case .idle: tint = mic == .off ? (pausedHere() ? Palette.amber : nil) : mic == .muted ? Palette.danger : Palette.accent
    case .working: tint = Palette.accent
    case .paused: tint = Palette.amber
    case .waiting: image = image.map { Self.badged($0, Palette.amber) }
    }
    image?.isTemplate = tint == nil && now.turn.state == .idle
    item.button?.image = image
    item.button?.contentTintColor = tint
    let left = now.timeInMenuBar ? now.session.map { Self.left(until: $0.until) } : nil
    let words = now.turn.title ?? left
    item.length = words == nil ? NSStatusItem.squareLength : NSStatusItem.variableLength
    item.button?.title = words.map { " \($0)" } ?? ""
    item.button?.imagePosition = words == nil ? .imageOnly : .imageLeading
    redraw()
  }

  /// The icon with a dot of `colour` at its top right: something waits on the owner.
  private static func badged(_ symbol: NSImage, _ colour: NSColor) -> NSImage {
    let size = symbol.size
    let badged = NSImage(size: size, flipped: false) { rect in
      let tinted = symbol.withSymbolConfiguration(NSImage.SymbolConfiguration(paletteColors: [colour])) ?? symbol
      tinted.draw(in: rect)
      let dot = min(size.width, size.height) * 0.42
      colour.setFill()
      NSBezierPath(ovalIn: CGRect(x: rect.maxX - dot, y: rect.maxY - dot, width: dot, height: dot)).fill()
      return true
    }
    badged.isTemplate = false
    return badged
  }

  /// Time left, as short as the menu bar wants it: "12m", "1h 05m".
  static func left(until: Date, now: Date = Date()) -> String {
    let minutes = max(1, Int((until.timeIntervalSince(now) / 60).rounded(.up)))
    return minutes < 60 ? "\(minutes)m" : String(format: "%dh %02dm", minutes / 60, minutes % 60)
  }

  /// A line that dropped or was taken, which Try now dials again.
  static func redialable(_ link: Connection.Status) -> Bool {
    switch link {
    case .offline, .notThere, .phonesOnly, .replaced, .untrusted, .removed: return true
    default: return false
    }
  }

  /// One KOS's line: the words for where it stands, and how that reads.
  private static func line(_ link: Connection.Status) -> (String, StatusLine.Tone) {
    switch link {
    case .connecting: return ("Connecting…", .busy)
    case .connected(let deviceName): return ("Connected as \(deviceName)", .ok)
    case .offline(let reason): return ("Offline: \(reason)", .warn)
    case .notThere: return ("KOS is not at this address", .warn)
    case .phonesOnly: return ("This address takes phones only", .warn)
    case .untrusted: return ("Could not prove it is KOS", .warn)
    case .addressRefused: return ("The saved address is not allowed. Pair again.", .warn)
    case .removed: return ("KOS removed this Mac. Pair again.", .warn)
    case .replaced: return ("Connected from another copy", .warn)
    case .outdated: return ("Speaks a newer protocol. Update KOS for Mac.", .warn)
    case .disconnected: return ("Disconnected", .off)
    }
  }
}

/// A borderless panel that takes the keyboard, so the arrows, Return and Escape are the panel's.
private final class KeyPanel: NSPanel {
  override var canBecomeKey: Bool { true }
}
