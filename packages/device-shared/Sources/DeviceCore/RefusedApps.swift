import Foundation

/// The apps KOS uses nothing of while Whole screen is on, whoever asks: with no ask before a step, these are the
/// ways one steered step could outlast the mode or undo it. Compiled in, so no program and no setting takes one off.
///
/// Matched by bundle id and by what an app declares it is (`declaresShell`); an app with no bundle id is refused as one
/// nobody can name. It raises the bar and is not a jail: an editor's own terminal, a file dropped on a terminal's Dock
/// icon, a `.command` file opened from Finder, a Service or Spotlight running a script, and a shell in a web page all
/// pass it.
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

    /// The kind as the owner reads it.
    public var label: String {
      switch self {
      case .password: return "Password apps"
      case .kos: return "KOS for Mac"
      case .shell: return "Terminals and scripts"
      case .system: return "System Settings"
      }
    }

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
          // `com.apple.ScriptEditor` is where a script saved as an app begins its id.
          "com.apple.ScriptEditor2", "com.apple.ScriptEditor", "com.apple.Automator", "com.apple.shortcuts", "com.latenightsw.ScriptDebugger7",
          "com.latenightsw.ScriptDebugger8", "com.stairways.keyboardmaestro", "com.apple.FolderActionsSetup",
          // Launchers and automation: a line typed in one runs a script. And another Mac's screen, with its own shells.
          "org.hammerspoon.Hammerspoon", "com.raycast.macos", "com.runningwithcrayons.Alfred", "at.obdev.LaunchBar",
          "com.hegenberg.BetterTouchTool", "com.apple.ScreenSharing", "com.apple.RemoteDesktop",
        ]
      case .system:
        return [
          "com.apple.systempreferences", "com.apple.UserNotificationCenter", "com.apple.loginwindow", "com.apple.ActivityMonitor",
          // The sheet that lets a downloaded program open, and the one that installs a package.
          "com.apple.coreservices.uiagent", "com.apple.installer",
        ]
      }
    }
  }

  /// The keys that do what the Apple menu does from any app: Log Out (at once with Option), Lock Screen, Force Quit. The
  /// ones that open it are refused in and out of the mode (OwnKeys). By key position on a US keyboard, which is what
  /// KOS presses by: on another layout the shortcut sits on another key.
  public static func refusal(_ combo: KeyCombo) -> DeviceError? {
    let mods = combo.modifiers.subtracting([.function, .numericPad])
    let quits = combo.code == 12 && mods.contains(.command) && (mods.contains(.shift) || mods.contains(.control))
    let forces = combo.code == 53 && mods.isSuperset(of: [.command, .option])
    return quits || forces
      ? DeviceError(.refused, "Those keys are the Mac's own (log out, lock, force quit), which KOS does not press while Whole screen is on.") : nil
  }

  /// Whether an app says of itself, in its Info.plist, that it runs shells: it opens executables as a shell, answers
  /// the addresses of remote ones (ssh, telnet, vnc) and of the manual's pages, as Terminal does, or is a script itself,
  /// saved as an app by Script Editor or Automator under whatever name and id it was given.
  public static func declaresShell(_ info: [String: Any]) -> Bool {
    let documents = info["CFBundleDocumentTypes"] as? [[String: Any]] ?? []
    let opens = documents.contains { type in
      let types = type["LSItemContentTypes"] as? [String] ?? []
      return type["CFBundleTypeRole"] as? String == "Shell" && !shellTypes.isDisjoint(with: types)
    }
    let addresses = (info["CFBundleURLTypes"] as? [[String: Any]] ?? []).flatMap { $0["CFBundleURLSchemes"] as? [String] ?? [] }
    if let program = info["CFBundleExecutable"] as? String, scriptPrograms.contains(program) { return true }
    return opens || !shellSchemes.isDisjoint(with: addresses.map { $0.lowercased() })
  }

  private static let shellTypes: Set = ["public.unix-executable", "public.shell-script", "com.apple.terminal.shell-script"]
  /// The programs Script Editor and Automator put in every app they save.
  private static let scriptPrograms: Set = ["applet", "droplet", "Application Stub", "Automator Application Stub"]
  private static let shellSchemes: Set = ["ssh", "telnet", "vnc", "x-man-page"]

  public static func kind(of bundle: String?) -> Kind? {
    Kind.allCases.first { matches(bundle, any: $0.apps) }
  }

  static func matches(_ bundle: String?, any apps: [String]) -> Bool {
    guard let bundle = bundle?.lowercased(), !bundle.isEmpty else { return false }
    return apps.contains { bundle == $0.lowercased() || bundle.hasPrefix($0.lowercased() + ".") }
  }
}

/// What KOS may reach of this Mac's apps in a session, one rule for every way of reaching one: a click, a drag, keys,
/// a pick, opening it, starting a session in it, a secret, a look.
public struct AppReach: Equatable, Sendable {
  private let hidden: [String]
  /// The session is in Whole screen.
  public let whole: Bool
  /// The owner's own additions to the refused apps.
  private let never: [String]

  public init(hidden: [String], whole: Bool, never: [String] = []) {
    self.hidden = hidden
    self.whole = whole
    self.never = never
  }

  /// Nothing of the app is pictured, listed or named: the owner hid it, or it holds passwords and nothing asks.
  public func unseen(_ bundle: String?) -> Bool {
    HiddenApps.contains(bundle, in: hidden) || (whole && RefusedApps.kind(of: bundle) == .password)
  }

  /// Why KOS does nothing in an app, if it may not. None: this Mac cannot say which app it is.
  public func refusal(_ app: ReachedApp?) -> DeviceError? {
    if HiddenApps.contains(app?.bundle, in: hidden) { return DeviceError(.hiddenApp, "\(app?.said ?? "That app") is hidden from KOS on this Mac.", app: app?.name) }
    guard whole else { return nil }
    guard let app else { return DeviceError(.refused, "This Mac does not say which app that is, so KOS does nothing in it while Whole screen is on.") }
    guard app.shell || app.unnamed || RefusedApps.kind(of: app.bundle) != nil || RefusedApps.matches(app.bundle, any: never) else { return nil }
    return DeviceError(
      .refused, "\(app.said) is refused while Whole screen is on. Nothing asks the owner for it; tell them if the work needs it.", app: app.name)
  }

  /// Whether a window of the app's over the others is reason enough not to type: a shell's, a password app's or one the owner added. The
  /// Mac's own notices and KOS's bar are over everything all the time, and take no keys.
  func mayTakeKeys(_ app: ReachedApp) -> Bool {
    guard whole else { return false }
    if app.shell || app.unnamed || RefusedApps.matches(app.bundle, any: never) { return true }
    switch RefusedApps.kind(of: app.bundle) {
    case .password, .shell: return true
    case .kos, .system, nil: return false
    }
  }

  /// Why no menu is used now, if none is: Paste is an item of one, and typing in a password field is refused.
  public func menuRefusal(secure: Bool) -> DeviceError? {
    whole && secure ? DeviceError(.secureInput, "A password field has focus, so KOS uses no menu: Paste is in one, and KOS puts nothing in that field.") : nil
  }
}

/// A running app as the rules judge it.
public struct ReachedApp: Equatable, Sendable {
  public let pid: Int32
  public let bundle: String?
  /// What the owner calls it.
  public let name: String?
  /// It says of itself that it runs shells (RefusedApps.declaresShell).
  public let shell: Bool
  /// Part of macOS itself, by where its program is: the window server, which draws the menu bar, has no bundle id.
  public let system: Bool

  public init(pid: Int32, bundle: String?, name: String?, shell: Bool = false, system: Bool = false) {
    self.pid = pid
    self.bundle = bundle
    self.name = name
    self.shell = shell
    self.system = system
  }

  /// Whether a program is part of macOS, by where it is: folders nothing but the system writes to.
  public static func isSystem(path: String?) -> Bool {
    guard let path, !path.hasPrefix("/System/Volumes/") else { return false }
    return ["/System/", "/usr/libexec/", "/usr/sbin/"].contains { path.hasPrefix($0) }
  }

  /// A bare program with windows, as a terminal run from its build folder is: nobody can say what it is.
  var unnamed: Bool { !system && (bundle ?? "").isEmpty }
  var said: String { name ?? "That app" }
}
