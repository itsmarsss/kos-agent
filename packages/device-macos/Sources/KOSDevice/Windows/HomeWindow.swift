import AppKit
import Combine
import DeviceCore
import DeviceLink
import DeviceUI
import SwiftUI

/// The window KOS for Mac opens: pairing, permissions and the owner's rules, in one place.
///
/// A pairing link fills the form, whether pasted or opened, but never pairs
/// by itself: any web page can open a link, and pairing with a KOS that is
/// not the owner's would let a stranger ask for this Mac. The owner reads
/// the address and presses Pair.
@MainActor
final class HomeWindow: NSObject, NSWindowDelegate {
  let model = HomeModel()
  /// Paired: keep this and dial it.
  var onPaired: ((Pairing) -> Void)?

  private let settings: Settings
  private lazy var window: NSWindow = makeWindow()
  /// The window has a place on screen: one it was given before, or one it was centred in.
  private var placed = false
  private var refresher: Timer?
  private var watches: [AnyCancellable] = []
  /// Apps installed on this Mac, by bundle id, found when the window opens.
  private var installed: Set<String> = []
  /// Each app's entry, made once, so the lists keep the same icons and compare equal.
  private var entries: [String: AppEntry] = [:]

  init(settings: Settings) {
    self.settings = settings
    super.init()
    sayProblems()
    model.name = Host.current().localizedName ?? "Mac"
    model.longestChoices = Durations.longestChoices
    model.promptWaitChoices = Settings.promptWaitChoices
    model.idleChoices = Settings.idleChoices
    model.actions.pair = { [weak self] in self?.pair() }
    model.actions.grant = { [weak self] grant in self?.grant(grant) }
    model.actions.restart = { SystemPermissions.relaunch() }
    model.actions.hide = { [weak self] id in
      self?.settings.hide(id)
      self?.refreshSystem()
    }
    model.actions.unhide = { [weak self] id in
      self?.settings.unhide(id)
      self?.refreshSystem()
    }
    model.actions.refuse = { [weak self] id in
      self?.settings.refuse(id)
      self?.refreshSystem()
    }
    model.actions.unrefuse = { [weak self] id in
      self?.settings.unrefuse(id)
      self?.refreshSystem()
    }
    model.actions.close = { [weak self] in self?.window.performClose(nil) }
    model.actions.minimize = { [weak self] in self?.window.miniaturize(nil) }
    model.actions.copyLog = { [weak self] in self?.copyLog() }
    watches = [
      // A pasted pairing link fills the address and the code.
      model.$address.sink { [weak self] text in self?.readLink(text) },
    ]
  }

  var isVisible: Bool { window.isVisible }

  func show(prefill link: PairingLink? = nil) {
    if let link {
      model.showPairing = true
      model.address = link.address.base.absoluteString
      model.code = link.code
      say("Check this is your KOS, then press Pair.")
    } else if model.note.isEmpty {
      say("")
    }
    findInstalledApps()
    refreshSystem()
    refresher?.invalidate()
    refresher = Timer.scheduledTimer(withTimeInterval: 1.5, repeats: true) { [weak self] _ in
      MainActor.assumeIsolated { self?.refreshSystem() }
    }
    NSApp.activate(ignoringOtherApps: true)
    // Where the owner left it last time; centred only the first time there is nowhere to go back to.
    if !window.isVisible && !placed {
      window.center()
      placed = true
    }
    window.makeKeyAndOrderFront(nil)
  }

  func windowWillClose(_ notification: Notification) {
    refresher?.invalidate()
    refresher = nil
    settings.readProblem()
  }

  /// Why the owner's rules take no change. Beside the Pause switch, and so in the menu, only that it is on by itself:
  /// what a press of that switch said stands otherwise.
  private func sayProblems() {
    let problem = settings.rulesProblem
    if model.rulesProblem != problem { model.rulesProblem = problem }
    if settings.rulesRefused { model.pauseProblem = RulesKeeper.refusal } else if model.pauseProblem == RulesKeeper.refusal { model.pauseProblem = nil }
  }

  /// What macOS has granted and which apps are hidden or could be: read again while the window is open.
  func refreshSystem() {
    let now = SystemPermissions.current()
    model.screenGranted = now.screen
    model.inputGranted = now.input
    model.longestMinutes = settings.longestMinutes
    model.promptWaitSeconds = settings.promptWaitSeconds
    model.idleMinutes = settings.idleMinutes
    model.wholeMinutes = settings.wholeMinutes
    model.paymentsAsk = settings.paymentsAsk
    model.connectWhenOpened = settings.connectWhenOpened
    model.takeover = settings.takeover
    model.pace = settings.pace
    model.sounds = settings.sounds
    model.speechServers = settings.speechServers
    model.onlyStopInSession = settings.onlyStopInSession
    model.timeInMenuBar = settings.timeInMenuBar
    model.pausedHere = settings.pausedHere
    sayProblems()
    model.stopKey = settings.stopKey
    let several = model.kos.count > 1
    let grants = settings.grants.grants.map { grant -> GrantEntry in
      let whose = several ? (model.kos.first { $0.id == grant.kos }?.host ?? "a KOS") : nil
      guard let bundle = grant.target.bundle else { return GrantEntry(kos: grant.kos, kosName: whose, target: grant.target, name: TargetChoice.anyApp, icon: nil) }
      let known = entry(bundle, running: false)
      return GrantEntry(kos: grant.kos, kosName: whose, target: grant.target, name: grant.name.isEmpty ? known.name : grant.name, icon: known.icon)
    }
    if grants != model.grants { model.grants = grants }
    model.theme = settings.theme
    let login: LoginState = switch LaunchAtLogin.state {
    case .on: .on
    case .off: .off
    case .needsApproval: .needsApproval
    }
    if login != model.openAtLogin { model.openAtLogin = login }
    let hidden = settings.hiddenApps.map { entry($0, running: false) }
    if hidden != model.hidden { model.hidden = hidden }
    let running = Set(NSWorkspace.shared.runningApplications.filter { $0.activationPolicy == .regular }.compactMap(\.bundleIdentifier))
    let mine = Bundle.main.bundleIdentifier
    let pickable = installed.union(running)
      .filter { $0 != mine && !settings.isHidden($0) }
      .map { entry($0, running: running.contains($0)) }
      .sorted { a, b in a.running != b.running ? a.running : a.name.localizedCaseInsensitiveCompare(b.name) == .orderedAscending }
    if pickable != model.pickable { model.pickable = pickable }
    let refused = settings.neverTouch.map { entry($0, running: false) }
    if refused != model.refused { model.refused = refused }
    let refusable = pickable.filter { RefusedApps.kind(of: $0.id) == nil && !HiddenApps.contains($0.id, in: settings.neverTouch) }
    if refusable != model.refusable { model.refusable = refusable }
  }

  /// Every app in the usual places, read off the main thread; the picker lists them as they arrive.
  private func findInstalledApps() {
    let home = FileManager.default.homeDirectoryForCurrentUser
    let places = ["/Applications", "/Applications/Utilities", "/System/Applications", "/System/Applications/Utilities"]
      .map { URL(fileURLWithPath: $0) } + [home.appendingPathComponent("Applications")]
    Task.detached(priority: .utility) {
      var found: Set<String> = []
      for place in places {
        let apps = (try? FileManager.default.contentsOfDirectory(at: place, includingPropertiesForKeys: nil)) ?? []
        for app in apps where app.pathExtension == "app" {
          if let id = Bundle(url: app)?.bundleIdentifier { found.insert(id) }
        }
      }
      let apps = found
      await MainActor.run { [weak self] in
        guard let self, apps != self.installed else { return }
        self.installed = apps
        self.refreshSystem()
      }
    }
  }

  /// This run's log onto the clipboard, for the owner to send when something went wrong.
  private func copyLog() {
    Clipboard.copy(Log.recent())
    model.logCopied = true
    Task { [weak self] in
      try? await Task.sleep(nanoseconds: 2_000_000_000)
      self?.model.logCopied = false
    }
  }

  // MARK: Pairing

  private func readLink(_ text: String) {
    let typed = text.trimmingCharacters(in: .whitespaces)
    model.devicesPage = typed.isEmpty ? nil : (try? KOSAddress(typed))?.devicesPage
    guard let link = try? PairingLink.parse(text) else { return }
    model.address = link.address.base.absoluteString
    model.code = link.code
    say("Check this is your KOS, then press Pair.")
  }

  private func pair() {
    let link: PairingLink
    do {
      link = try PairingLink(address: KOSAddress(model.address), code: model.code)
    } catch let error as DeviceError {
      return say(error.message, failed: true)
    } catch {
      return say(error.localizedDescription, failed: true)
    }
    let label = model.name.trimmingCharacters(in: .whitespaces)
    model.busy = true
    say("Pairing with \(link.address.display)…")
    Task {
      defer { model.busy = false }
      do {
        let pairing = try await PairingClient.pair(link, name: label.isEmpty ? "Mac" : label, platform: "macos")
        model.showPairing = false
        model.code = ""
        say("")
        onPaired?(pairing)
      } catch let error as DeviceError {
        say(error.message, failed: true)
      } catch {
        say(error.localizedDescription, failed: true)
      }
    }
  }

  private func say(_ text: String, failed: Bool = false) {
    model.note = text
    model.noteFailed = failed
  }

  // MARK: Permissions

  private func grant(_ grant: Grant) {
    let kind: SystemPermissions.Kind = grant == .screen ? .screen : .input
    // The first press puts KOS for Mac in the list with macOS's own prompt; after that, straight to the switch.
    if model.asked.insert(grant).inserted {
      SystemPermissions.request(kind)
    } else {
      SystemPermissions.openSettings(kind)
    }
    refreshSystem()
  }

  // MARK: Window

  // Where the window was left is kept under the app's first name.
  private static let place = "KOS Device"

  /// One height for every page, on any screen with room for it; the page scrolls.
  private static func height(on screen: NSScreen?) -> CGFloat {
    min(HomeView.height, (screen?.visibleFrame.height ?? 900) - 40)
  }

  private func makeWindow() -> NSWindow {
    let host = NSHostingView(rootView: HomeView(model: model).kosWindowVisibility())
    // The window keeps one height and the page scrolls in it; the host must not size it to the page.
    host.sizingOptions = []
    let window = NSWindow(
      contentRect: CGRect(x: 0, y: 0, width: HomeView.width, height: Self.height(on: NSScreen.main)),
      styleMask: [.titled, .closable, .miniaturizable, .fullSizeContentView], backing: .buffered, defer: false)
    window.contentView = host
    window.titlebarAppearsTransparent = true
    window.titleVisibility = .hidden
    // The window draws its own Close and Minimise; the system's lights stay out of the way.
    for button in [NSWindow.ButtonType.closeButton, .miniaturizeButton, .zoomButton] {
      window.standardWindowButton(button)?.isHidden = true
    }
    window.title = "KOS for Mac"
    window.isMovableByWindowBackground = true
    window.backgroundColor = NSColor(Theme.bg)
    window.isReleasedWhenClosed = false
    window.delegate = self
    // Its place is kept between runs; its size is not, since the window has one height.
    placed = window.setFrameUsingName(Self.place)
    window.setContentSize(CGSize(width: HomeView.width, height: Self.height(on: window.screen ?? NSScreen.main)))
    window.setFrameAutosaveName(Self.place)
    return window
  }

  /// An app's entry: its name and icon looked up once, its open state as of now.
  private func entry(_ bundleId: String, running: Bool) -> AppEntry {
    let known = entries[bundleId] ?? Self.lookUp(bundleId)
    entries[bundleId] = known
    guard known.running != running else { return known }
    let now = AppEntry(id: known.id, name: known.name, icon: known.icon, installed: known.installed, running: running)
    entries[bundleId] = now
    return now
  }

  private static func lookUp(_ bundleId: String) -> AppEntry {
    guard let url = NSWorkspace.shared.urlForApplication(withBundleIdentifier: bundleId) else {
      let name = Settings.knownNames[bundleId] ?? bundleId.split(separator: ".").last.map(String.init) ?? bundleId
      return AppEntry(id: bundleId, name: name, icon: nil, installed: false)
    }
    let name = FileManager.default.displayName(atPath: url.path).replacingOccurrences(of: ".app", with: "")
    return AppEntry(id: bundleId, name: name, icon: NSWorkspace.shared.icon(forFile: url.path))
  }
}
