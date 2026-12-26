import AppKit
import DeviceUI

/// Everything the owner sees while KOS has the computer: the border and
/// KOS's cursor on the session's display, and the bar with Take over and Stop.
/// Up for the whole session and gone when it ends.
///
/// Whole screen has its own, there for as long as it is on: a border on every
/// display, in place of the session's, and the bar, a session or none.
@MainActor
final class OverlayController {
  /// Whole screen as the overlay shows it.
  struct Whole {
    let until: Date
    let paused: Bool
    let face: FaceLook
    /// The session there is, if there is one, is in it: another KOS's has the bar to itself.
    let covers: Bool
  }

  var onPause: (() -> Void)?
  var onResume: (() -> Void)?
  var onStop: (() -> Void)?
  var onExtend: (() -> Void)?
  var onToggleMute: (() -> Void)?

  private var screen: ScreenOverlay?
  private var hud: HUDPanel?
  private var whole: Whole?
  /// Whole screen's border on each display.
  private var borders: [WholeBorder] = []
  private var note: FloatingBar?
  private var noteTimer: Timer?
  /// The chat's microphone: shown on the bar, this one and the next.
  private var mic = MicState.off
  private var muteKey: String?
  private var displays: NSObjectProtocol?

  init() {
    displays = NotificationCenter.default.addObserver(forName: NSApplication.didChangeScreenParametersNotification, object: nil, queue: .main) { [weak self] _ in
      MainActor.assumeIsolated { self?.displaysChanged() }
    }
  }

  /// `window`, when given, is what the border wraps; the overlay is on the display it is on.
  func show(display: CGDirectDisplayID, task: String, until: Date, face: FaceLook, window: CGRect? = nil) {
    screen?.hide()
    screen = nil
    putNoteAway()
    guard let nsScreen = Displays.screen(for: display) else { return }
    let overlay = ScreenOverlay(screen: nsScreen, display: display)
    overlay.focus(on: window)
    overlay.framed = whole == nil
    overlay.show()
    screen = overlay
    if let hud, hud.display == display {
      // Whole screen's bar, there already: it says what this session is for.
      hud.bar.task = task
      hud.bar.until = until
      hud.bar.face = face
      hud.bar.paused = false
    } else {
      put(SessionBarModel(task: task, until: until, face: face), on: nsScreen)
    }
    dress()
  }

  func hide() {
    screen?.hide()
    screen = nil
    guard let whole else { return takeBarDown() }
    hud?.bar.task = nil
    hud?.bar.step = nil
    hud?.bar.waiting = false
    hud?.bar.refused = nil
    hud?.bar.face = whole.face
    dress()
  }

  // MARK: Whole screen

  /// Whole screen came on, went off, or stands otherwise than it did.
  func setWhole(_ now: Whole?) {
    whole = now
    screen?.framed = now == nil
    guard let now else {
      borders.forEach { $0.leave() }
      borders = []
      if screen == nil { takeBarDown() } else { dress() }
      return
    }
    putNoteAway()
    if borders.isEmpty { borders = NSScreen.screens.map { WholeBorder(screen: $0) } }
    borders.forEach { $0.setPaused(now.paused) }
    if hud == nil, let here = Displays.screen(for: Displays.underCursor()) {
      put(SessionBarModel(task: nil, until: now.until, face: now.face), on: here)
    }
    dress()
  }

  /// What the last step in it was refused, or that one has gone through since.
  func setRefused(_ refused: String?) {
    hud?.bar.refused = refused
  }

  /// The bar says Whole screen, its time and whether the owner has the Mac, unless the session is not of it.
  private func dress() {
    guard let bar = hud?.bar else { return }
    bar.whole = whole.map { $0.covers || screen == nil } ?? false
    guard bar.whole, let whole else { return bar.refused = nil }
    bar.until = whole.until
    bar.paused = whole.paused
  }

  /// A display came or went while it is on: its border is on each there is, and its bar on one of them.
  private func displaysChanged() {
    guard let now = whole else { return }
    borders.forEach { $0.leave() }
    borders = NSScreen.screens.map { WholeBorder(screen: $0) }
    borders.forEach { $0.setPaused(now.paused) }
    guard let bar = hud?.bar, let here = hud.flatMap({ Displays.screen(for: $0.display) }) ?? Displays.screen(for: Displays.underCursor()) else { return }
    put(bar, on: here)
  }

  /// The note that Whole screen ended: gone by itself once it has been there to be seen for a while, which a locked Mac
  /// does not count.
  func noteEnd(_ words: String, log: (() -> Void)?) {
    putNoteAway()
    guard let here = Displays.screen(for: Displays.underCursor()) else { return }
    let panel = FloatingBar(WholeEndedNote(
      words: words,
      log: log.map { open in
        { [weak self] in
          open()
          self?.putNoteAway()
        }
      },
      close: { [weak self] in self?.putNoteAway() }))
    panel.setFrame(SessionBar.frame(ideal: panel.host.fittingSize, visible: here.visibleFrame, bottom: false), display: true)
    panel.appear()
    note = panel
    var seen = 0
    noteTimer = Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { [weak self] _ in
      MainActor.assumeIsolated {
        if !OwnerAway.system.isAwayNow { seen += 1 }
        if seen >= Self.noteSeconds { self?.putNoteAway() }
      }
    }
  }

  private static let noteSeconds = 12

  private func putNoteAway() {
    noteTimer?.invalidate()
    noteTimer = nil
    note?.leave()
    note = nil
  }

  // MARK: The bar

  private func put(_ bar: SessionBarModel, on screen: NSScreen) {
    takeBarDown()
    bar.pause = { [weak self] in self?.onPause?() }
    bar.resume = { [weak self] in self?.onResume?() }
    bar.stop = { [weak self] in self?.onStop?() }
    bar.extend = { [weak self] in self?.onExtend?() }
    bar.toggleMute = { [weak self] in self?.onToggleMute?() }
    bar.mic = mic
    bar.muteKey = muteKey
    let panel = HUDPanel(screen: screen, bar: bar)
    panel.appear()
    hud = panel
  }

  private func takeBarDown() {
    hud?.leave()
    hud = nil
  }

  func setPaused(_ paused: Bool) {
    screen?.setPaused(paused)
    hud?.bar.paused = paused
  }

  /// The chat's microphone opened, closed or was muted: the bar carries it for as long as it is on.
  func setMic(_ mic: MicState, muteKey: String?) {
    self.mic = mic
    self.muteKey = muteKey
    hud?.bar.mic = mic
    hud?.bar.muteKey = muteKey
  }

  func setUntil(_ until: Date) {
    hud?.bar.until = until
  }

  /// What KOS says it is at: the bar says the step, and that the turn waits on the owner.
  func setStatus(step: String?, waiting: Bool) {
    hud?.bar.step = step
    hud?.bar.waiting = waiting
  }

  /// While KOS's pointer acts, the bar lets it through to what is under it.
  func letThrough(_ on: Bool) {
    hud?.ignoresMouseEvents = on
  }

  /// The window moved: the border follows it. False when it is off this display now, for the overlay to move.
  func follow(window frame: CGRect) -> Bool {
    guard let screen, screen.covers(CGPoint(x: frame.midX, y: frame.midY)) else { return false }
    screen.focus(on: frame)
    return true
  }

  func pointer(at global: CGPoint) {
    screen?.pointer(at: global)
  }

  func ripple(at global: CGPoint) {
    screen?.ripple(at: global)
  }

  func typing() {
    screen?.typing()
  }

  /// Gets the bar out from under the points KOS is about to use, and waits for it to move.
  func clear(_ points: [CGPoint]) async {
    guard let hud, points.contains(where: { hud.dodge($0) }) else { return }
    try? await Task.sleep(nanoseconds: 250_000_000)
  }
}
