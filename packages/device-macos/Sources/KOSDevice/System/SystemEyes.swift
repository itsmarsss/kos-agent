import AppKit
import DeviceCore
import DeviceUI

/// A running app as the rules judge it, by its pid.
@MainActor
enum Reached {
  /// What each app's Info.plist declares, read once per app.
  private static var shells: [URL: Bool] = [:]

  static func app(_ running: NSRunningApplication?) -> ReachedApp? {
    running.map { app($0.processIdentifier) }
  }

  static func app(_ pid: pid_t) -> ReachedApp {
    let running = NSRunningApplication(processIdentifier: pid)
    return ReachedApp(
      pid: pid, bundle: running?.bundleIdentifier, name: running?.localizedName, shell: declaresShell(running?.bundleURL),
      system: ReachedApp.isSystem(path: path(of: pid)))
  }

  /// An app found by its name, open or not.
  static func app(_ found: AppCandidate) -> ReachedApp {
    ReachedApp(pid: 0, bundle: found.bundle, name: found.name, shell: declaresShell(NSWorkspace.shared.urlForApplication(withBundleIdentifier: found.bundle)))
  }

  private static func declaresShell(_ url: URL?) -> Bool {
    guard let url else { return false }
    if let known = shells[url] { return known }
    let declares = RefusedApps.declaresShell(Bundle(url: url)?.infoDictionary ?? [:])
    shells[url] = declares
    return declares
  }

  private static func path(of pid: pid_t) -> String? {
    var buffer = [CChar](repeating: 0, count: Int(4 * MAXPATHLEN))
    return proc_pidpath(pid, &buffer, UInt32(buffer.count)) > 0 ? String(cString: buffer) : nil
  }
}

/// The Mac as a step in Whole screen reads it at each beat. An app that does not answer holds this up for a moment
/// only: with the keyboard's place unread the step is refused.
@MainActor
final class SystemEyes: StepEyes {
  private let tree: ScreenTree

  init(_ tree: ScreenTree) {
    self.tree = tree
  }

  func keys() -> KeyScene {
    let front = Targets.frontmost()
    let focus = tree.keyboard()
    return KeyScene(
      front: Reached.app(front), keyboard: focus.app.map(Reached.app), element: focus.element.map(Reached.app),
      floating: Targets.floating().map(Reached.app), secure: Targets.passwordFieldHasFocus, appleMenu: appleMenuOpen(front))
  }

  func pointer(at points: [Point], pressing: Bool) -> PointerScene {
    PointerScene(
      under: points.map { point in
        switch Targets.landing(at: point.cg) {
        case .own: return .own
        case .nothing: return .desktop
        case .app(let pid): return .app(Reached.app(pid))
        }
      }, appleMenu: pressing && appleMenuOpen(Targets.frontmost()))
  }

  private func appleMenuOpen(_ front: NSRunningApplication?) -> Bool {
    front.map { MenuPath.appleMenuOpen(in: tree.application($0.processIdentifier), tree) } ?? false
  }
}
