import AppKit
import DeviceUI

/// Everything the owner sees while KOS has the computer: the border and
/// KOS's cursor on the session's display, and the bar with Take over and Stop.
/// Up for the whole session and gone when it ends.
@MainActor
final class OverlayController {
  var onPause: (() -> Void)?
  var onResume: (() -> Void)?
  var onStop: (() -> Void)?
  var onExtend: (() -> Void)?
  var onToggleMute: (() -> Void)?

  private var screen: ScreenOverlay?
  private var hud: HUDPanel?
  /// The chat's microphone: shown on the bar, this one and the next.
  private var mic = MicState.off
  private var muteKey: String?

  /// `window`, when given, is what the border wraps; the overlay is on the display it is on.
  func show(display: CGDirectDisplayID, task: String, until: Date, face: FaceLook, window: CGRect? = nil) {
    hide()
    guard let nsScreen = Displays.screen(for: display) else { return }
    let overlay = ScreenOverlay(screen: nsScreen, display: display)
    let bar = HUDPanel(
      screen: nsScreen, task: task, until: until, face: face,
      pause: { [weak self] in self?.onPause?() },
      resume: { [weak self] in self?.onResume?() },
      stop: { [weak self] in self?.onStop?() },
      extend: { [weak self] in self?.onExtend?() },
      toggleMute: { [weak self] in self?.onToggleMute?() })
    overlay.focus(on: window)
    overlay.show()
    bar.setMic(mic, muteKey: muteKey)
    bar.alphaValue = 0
    bar.orderFrontRegardless()
    bar.fade(to: 1)
    screen = overlay
    hud = bar
  }

  func hide() {
    if let overlay = screen {
      overlay.hide {}
    }
    if let bar = hud {
      bar.fade(to: 0) { bar.orderOut(nil) }
    }
    screen = nil
    hud = nil
  }

  func setPaused(_ paused: Bool) {
    screen?.setPaused(paused)
    hud?.setPaused(paused)
  }

  /// The chat's microphone opened, closed or was muted: the bar carries it for as long as it is on.
  func setMic(_ mic: MicState, muteKey: String?) {
    self.mic = mic
    self.muteKey = muteKey
    hud?.setMic(mic, muteKey: muteKey)
  }

  func setUntil(_ until: Date) {
    hud?.setUntil(until)
  }

  /// What KOS says it is at: the bar says the step, and that the turn waits on the owner.
  func setStatus(step: String?, waiting: Bool) {
    hud?.setStatus(step: step, waiting: waiting)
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
