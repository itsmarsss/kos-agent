import SwiftUI

#if os(macOS)
import AppKit
#endif

/// Whether anything of the window can be seen, as `kosWindowVisibility()` says; true where nothing says otherwise.
private struct VisibleKey: EnvironmentKey {
  static let defaultValue = true
}

extension EnvironmentValues {
  /// The window this view is in can be seen: shown, not minimised, hidden or covered, its scene not in the background.
  /// Live pieces stop drawing when it is false.
  public var kosVisible: Bool {
    get { self[VisibleKey.self] }
    set { self[VisibleKey.self] = newValue }
  }
}

extension View {
  /// Tells the live pieces within whether their window can be seen, so a face, a pulse or a clock stops drawing while
  /// nobody could see it: on a Mac from the window's occlusion, on a phone from the scene's phase. Put on a window's root.
  public func kosWindowVisibility() -> some View {
    modifier(WindowVisibility())
  }
}

private struct WindowVisibility: ViewModifier {
  #if os(macOS)
  @State private var visible = true

  func body(content: Content) -> some View {
    content
      .environment(\.kosVisible, visible)
      .background(VisibilityProbe { visible = $0 })
  }
  #else
  @Environment(\.scenePhase) private var phase

  func body(content: Content) -> some View {
    content.environment(\.kosVisible, phase != .background)
  }
  #endif
}

#if os(macOS)
/// Whether a window can be seen at all: not wholly covered, ordered out or on a hidden app (its occlusion), and not
/// in the Dock. Unsure, as with no window yet, it says yes: a piece left running costs frames, one left paused freezes.
@MainActor
public func windowCanBeSeen(_ window: NSWindow?) -> Bool {
  guard let window else { return true }
  return window.occlusionState.contains(.visible) && !window.isMiniaturized
}

/// An empty view that watches its window and says whenever it comes into sight or goes out of it.
private struct VisibilityProbe: NSViewRepresentable {
  let report: (Bool) -> Void

  func makeNSView(context: Context) -> VisibilityView {
    let view = VisibilityView()
    view.report = report
    return view
  }

  func updateNSView(_ view: VisibilityView, context: Context) {
    view.report = report
  }
}

/// Watches a window for anything that may change whether it can be seen, and asks again on each.
final class VisibilityView: NSView {
  var report: ((Bool) -> Void)?
  private var watch: WindowWatch?
  /// What it last said; nothing yet, so the first ask is always said.
  private var said: Bool?

  override func viewDidMoveToWindow() {
    super.viewDidMoveToWindow()
    watch = window.map { WindowWatch($0) { [weak self] in self?.check() } }
    check()
  }

  func check() {
    let now = windowCanBeSeen(window)
    guard now != said else { return }
    said = now
    // Said after this pass of layout, as state must not change while a view is being drawn.
    DispatchQueue.main.async { [weak self] in self?.report?(now) }
  }
}

/// The observers on one window, removed when the watch goes: with its view, or when the view moves to another window.
private final class WindowWatch {
  private var tokens: [NSObjectProtocol] = []
  private var shown: NSKeyValueObservation?

  @MainActor
  init(_ window: NSWindow, changed: @escaping @MainActor () -> Void) {
    // The occlusion says ordered in or out, covered, uncovered and a hidden app; the Dock is said apart. Becoming
    // key, being exposed and each update are fallbacks, cheap, for an order-in that says nothing of its occlusion.
    let names: [Notification.Name] = [
      NSWindow.didChangeOcclusionStateNotification, NSWindow.didMiniaturizeNotification, NSWindow.didDeminiaturizeNotification,
      NSWindow.didBecomeKeyNotification, NSWindow.didExposeNotification, NSWindow.didUpdateNotification,
    ]
    tokens = names.map { name in
      NotificationCenter.default.addObserver(forName: name, object: window, queue: .main) { _ in
        MainActor.assumeIsolated { changed() }
      }
    }
    shown = window.observe(\.isVisible) { _, _ in
      DispatchQueue.main.async { changed() }
    }
  }

  deinit {
    tokens.forEach(NotificationCenter.default.removeObserver)
    shown?.invalidate()
  }
}
#endif

/// A schedule that runs as its base does while open, and while shut gives only the moment it starts from: a
/// `TimelineView` on it draws once and then waits.
public struct GatedSchedule<Base: TimelineSchedule>: TimelineSchedule {
  public let base: Base
  public let open: Bool

  public init(_ base: Base, open: Bool) {
    self.base = base
    self.open = open
  }

  public func entries(from start: Date, mode: TimelineScheduleMode) -> AnySequence<Date> {
    open ? AnySequence(base.entries(from: start, mode: mode)) : AnySequence(CollectionOfOne(start))
  }
}

/// A `TimelineView` that only runs while it can be seen: its window shown and uncovered (`kosVisible`), the view
/// itself on screen, and `paused` false. Every live piece in the kit is drawn on one, so nothing animates unseen.
public struct LiveTimeline<Schedule: TimelineSchedule, Content: View>: View {
  private let schedule: Schedule
  private let paused: Bool
  private let content: (Date) -> Content
  @Environment(\.kosVisible) private var visible
  @State private var shown = false

  public init(_ schedule: Schedule, paused: Bool = false, @ViewBuilder content: @escaping (Date) -> Content) {
    self.schedule = schedule
    self.paused = paused
    self.content = content
  }

  public var body: some View {
    let open = visible && shown && !paused
    // Made anew when the gate turns, so a schedule that was shut starts again whether or not SwiftUI asks it.
    TimelineView(GatedSchedule(schedule, open: open)) { context in content(context.date) }
      .id(open)
      .onAppear { shown = true }
      .onDisappear { shown = false }
  }
}

extension TimelineSchedule where Self == AnimationTimelineSchedule {
  /// For a slow fade, which reads the same at 30 frames a second as at the display's 60 or 120.
  public static var pulse: AnimationTimelineSchedule { .animation(minimumInterval: 1.0 / 30) }
}

/// A slow pulse for a glow or a dot: 0 up to 1 and back, eased, `period` seconds each way, as a
/// `repeatForever(autoreverses:)` animation runs one; drawn 30 times a second, and only while it can be seen.
/// Not `running`, it rests at 0.
public struct Pulsing<Content: View>: View {
  private let period: Double
  private let running: Bool
  private let content: (Double) -> Content

  public init(period: Double, running: Bool = true, @ViewBuilder content: @escaping (Double) -> Content) {
    self.period = period
    self.running = running
    self.content = content
  }

  public var body: some View {
    LiveTimeline(.pulse, paused: !running) { date in
      content(running ? Self.swing(at: date.timeIntervalSinceReferenceDate, period: period) : 0)
    }
  }

  /// Where the pulse is at `time`: 0 to 1 over the first `period`, back over the next, eased in and out.
  public static func swing(at time: Double, period: Double) -> Double {
    let cycle = (time / period).truncatingRemainder(dividingBy: 2)
    let leg = cycle < 0 ? cycle + 2 : cycle
    let x = leg <= 1 ? leg : 2 - leg
    return (1 - cos(x * .pi)) / 2
  }
}
