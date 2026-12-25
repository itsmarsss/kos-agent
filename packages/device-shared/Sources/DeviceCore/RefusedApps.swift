import Foundation

/// The apps KOS uses nothing of while Whole screen is on, whoever asks: with no ask before a step, these are the
/// ways one steered step could outlast the mode or undo it. Compiled in, so no program and no setting takes one off.
///
/// Matched by bundle id, so it raises the bar and is not a jail: an editor's own terminal, a `.command` file opened
/// from Finder, a shell in a web page and a terminal not listed here all pass it.
public enum RefusedApps {
  public enum Kind: CaseIterable, Sendable {
    /// One look or one paste outlasts the mode: not touched, and not seen either.
    case password
    /// Where the owner answers KOS: it would approve its own asks and change its own limits.
    case kos
    /// Runs anything as the owner, outside KOS's own jail.
    case shell
    /// Changes what the Mac permits, or signs the owner out.
    case system

    /// Each by its bundle id; an id that carries on after a dot is the same app's (a helper, a preview build).
    public var apps: [String] {
      switch self {
      case .password:
        return HiddenApps.standard + [
          "com.apple.SecurityAgent", "com.apple.LocalAuthentication.UIAgent",
          "org.keepassxc.keepassxc", "com.hicknhacksoftware.MacPass", "com.markmcguill.strongbox", "me.proton.pass", "in.sinew.Enpass-Desktop",
        ]
      case .kos:
        // A phone mirrored here and a notification's own buttons answer an ask as well as KOS's windows do.
        return ["com.itsmarsss.kos-device", "com.apple.ScreenContinuity", "com.apple.notificationcenterui"]
      case .shell:
        return [
          "com.apple.Terminal", "com.googlecode.iterm2", "dev.warp", "com.mitchellh.ghostty", "net.kovidgoyal.kitty", "org.alacritty",
          "io.alacritty", "com.github.wez.wezterm", "co.zeit.hyper", "org.tabby", "com.raphaelamorim.rio", "dev.commandline.waveterm",
          "com.termius", "com.termius-dmg", "org.xquartz.X11", "com.panic.prompt",
          "com.apple.ScriptEditor2", "com.apple.Automator", "com.apple.shortcuts", "com.latenightsw.ScriptDebugger7",
          "com.latenightsw.ScriptDebugger8", "com.stairways.keyboardmaestro",
        ]
      case .system:
        return ["com.apple.systempreferences", "com.apple.UserNotificationCenter", "com.apple.loginwindow"]
      }
    }
  }

  /// The keys that do what the Apple menu does from any app (Log Out, at once with Option, Lock Screen, Force
  /// Quit), and the ones that open it.
  public static func refusal(_ combo: KeyCombo) -> DeviceError? {
    let mods = combo.modifiers.subtracting([.function, .numericPad])
    let quits = combo.code == 12 && mods.contains(.command) && (mods.contains(.shift) || mods.contains(.control))
    let forces = combo.code == 53 && mods.isSuperset(of: [.command, .option])
    // Control-F2 and Control-F8 put the keyboard on the Apple menu and on the menu bar's own items, KOS's among them.
    let menus = [120, 100].contains(combo.code) && mods.contains(.control)
    return quits || forces || menus
      ? DeviceError(.refused, "Those keys are the Mac's own (log out, lock, force quit, the menu bar), which KOS does not press while Whole screen is on.") : nil
  }

  public static func kind(of bundle: String?) -> Kind? {
    guard let bundle = bundle?.lowercased(), !bundle.isEmpty else { return nil }
    return Kind.allCases.first { kind in
      kind.apps.contains { bundle == $0.lowercased() || bundle.hasPrefix($0.lowercased() + ".") }
    }
  }
}

/// What KOS may reach of this Mac's apps in a session, one rule for every way of reaching one: a click, a drag, keys,
/// a pick, opening it, starting a session in it, a secret, a look.
public struct AppReach: Equatable, Sendable {
  private let hidden: [String]
  /// The session is in Whole screen.
  public let whole: Bool

  public init(hidden: [String], whole: Bool) {
    self.hidden = hidden
    self.whole = whole
  }

  /// Nothing of the app is pictured, listed or named: the owner hid it, or it holds passwords and nothing asks.
  public func unseen(_ bundle: String?) -> Bool {
    HiddenApps.contains(bundle, in: hidden) || (whole && RefusedApps.kind(of: bundle) == .password)
  }

  /// Why KOS does nothing in an app, if it may not. `name` is what the owner calls it.
  public func refusal(_ bundle: String?, name: String?) -> DeviceError? {
    if HiddenApps.contains(bundle, in: hidden) { return DeviceError(.hiddenApp, "\(name ?? "That app") is hidden from KOS on this Mac.") }
    guard whole, RefusedApps.kind(of: bundle) != nil else { return nil }
    return DeviceError(.refused, "\(name ?? "That app") is refused while Whole screen is on. Nothing asks the owner for it; tell them if the work needs it.")
  }
}
