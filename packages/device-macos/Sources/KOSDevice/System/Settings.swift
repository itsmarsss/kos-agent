import DeviceCore
import DeviceUI
import Foundation

/// The owner's choices for this device, kept on this device.
///
/// Only the menu and windows here write them. There is no call in the
/// protocol that reaches this type, which is what "nothing KOS sends can
/// change the device's settings" rests on.
@MainActor
final class Settings {
  /// What the default hidden apps are called, for when one is not on this Mac to ask.
  static let knownNames = [
    "com.1password.1password": "1Password",
    "com.agilebits.onepassword7": "1Password 7",
    "com.bitwarden.desktop": "Bitwarden",
    "com.apple.keychainaccess": "Keychain Access",
    "com.apple.Passwords": "Passwords",
    "com.dashlane.Dashlane": "Dashlane",
    "com.lastpass.LastPass": "LastPass",
  ]

  private enum Key {
    static let askFirst = "askBeforeEachSession"
    static let askFirstByKOS = "askBeforeEachSessionByKOS"
    /// Where the hidden list was kept before the Keychain: read once to move it, then removed.
    static let oldHiddenApps = "hiddenApps"
    static let longest = "longestSessionMinutes"
    static let promptWait = "promptWaitSeconds"
    static let idle = "idleMinutes"
    static let connect = "connectWhenOpened"
    static let takeover = "takeover"
    static let pace = "pace"
    static let sounds = "sounds"
    static let timeInMenuBar = "timeInMenuBar"
    static let theme = "theme"
    static let themeByKOS = "themeByKOS"
    static let drawnByKOS = "drawnByKOS"
    static let dismissedUpdate = "dismissedUpdate"
    static let talkKey = "talkKey"
    static let speechServers = "speechOnAppleServers"
    static let onlyStopInSession = "voiceOnlyStopInSession"
  }

  static let promptWaitChoices = [30, 60, 120, 300]
  static let idleChoices = [1, 3, 5, 10, 15]

  private let defaults: UserDefaults
  /// Told whenever a setting changes, so KOS hears the new consent and captures leave the right apps out.
  var onChange: (() -> Void)?

  init(
    defaults: UserDefaults = .standard, loadRules: @escaping () -> RulesKeeper.Loaded = OwnerRulesStore.load,
    saveRules: @escaping (OwnerRules) -> Bool = OwnerRulesStore.save
  ) {
    self.defaults = defaults
    self.loadRules = loadRules
    self.saveRules = saveRules
    defaults.register(defaults: [
      Key.askFirst: true, Key.longest: Durations.defaultLongest,
      Key.promptWait: 60, Key.idle: 3, Key.connect: true,
      Key.pace: Pace.shown.rawValue, Key.sounds: true, Key.timeInMenuBar: true,
      Key.theme: ThemeChoice.dashboard.rawValue,
    ])
  }

  /// On: the owner allows each session from `kos`, a pairing's device id,
  /// here. Off: that KOS's approval queue decides. A KOS the owner has not
  /// set follows the one switch there was before a Mac could pair with
  /// several; one paired since starts on.
  func askFirst(for kos: String) -> Bool {
    askFirstByKOS[kos] ?? defaults.bool(forKey: Key.askFirst)
  }

  func setAskFirst(_ on: Bool, for kos: String) {
    var map = askFirstByKOS
    map[kos] = on
    defaults.set(map, forKey: Key.askFirstByKOS)
    onChange?()
  }

  func consent(for kos: String) -> Consent { askFirst(for: kos) ? .device : .kos }

  /// A KOS unpaired: nothing of it is kept.
  func forget(kos: String) {
    change { $0.grants.forget(kos: kos) }
    var map = askFirstByKOS
    map[kos] = nil
    defaults.set(map, forKey: Key.askFirstByKOS)
    var themes = themeByKOS
    themes[kos] = nil
    defaults.set(themes, forKey: Key.themeByKOS)
    var drawn = drawnByKOS
    drawn[kos] = nil
    defaults.set(drawn, forKey: Key.drawnByKOS)
  }

  /// How the owner set this app to look: as the dashboard is, or a theme of its own.
  var theme: ThemeChoice {
    get { defaults.string(forKey: Key.theme).flatMap(ThemeChoice.init(rawValue:)) ?? .dashboard }
    set { flag(newValue.rawValue, Key.theme) }
  }

  /// The theme and palette `kos`'s dashboard last sent, kept so the app opens in them before that KOS answers.
  func theme(of kos: String) -> DashboardTheme? {
    guard let mode = themeByKOS[kos].flatMap(ThemeMode.init(rawValue:)) else { return nil }
    return DashboardTheme(mode: mode, drawn: drawnByKOS[kos].flatMap(DrawnTheme.init(rawValue:)))
  }

  /// Kept when it is new; false when it is the one already kept. Not the owner's setting, so no onChange.
  @discardableResult
  func keep(theme: DashboardTheme, of kos: String) -> Bool {
    guard self.theme(of: kos) != theme else { return false }
    var themes = themeByKOS
    themes[kos] = theme.mode.rawValue
    defaults.set(themes, forKey: Key.themeByKOS)
    var drawn = drawnByKOS
    drawn[kos] = theme.drawn?.rawValue
    defaults.set(drawn, forKey: Key.drawnByKOS)
    return true
  }

  private var themeByKOS: [String: String] {
    defaults.dictionary(forKey: Key.themeByKOS) as? [String: String] ?? [:]
  }

  /// Apart from the modes, so a mode kept by an older version still reads.
  private var drawnByKOS: [String: String] {
    defaults.dictionary(forKey: Key.drawnByKOS) as? [String: String] ?? [:]
  }

  private var askFirstByKOS: [String: Bool] {
    defaults.dictionary(forKey: Key.askFirstByKOS) as? [String: Bool] ?? [:]
  }

  /// The owner's grants, pause, stop key and hidden apps (DeviceCore, OwnerRules): read once from this app's Keychain
  /// item and written back there, never to preferences. A write the Keychain refuses changes nothing.
  private lazy var keeper = RulesKeeper(
    load: loadRules, save: saveRules,
    oldHidden: { [defaults] in defaults.stringArray(forKey: Key.oldHiddenApps) ?? [] },
    moved: { [defaults] in defaults.removeObject(forKey: Key.oldHiddenApps) })
  private var rules: OwnerRules { keeper.rules }
  private let loadRules: () -> RulesKeeper.Loaded
  private let saveRules: (OwnerRules) -> Bool

  private func change(_ edit: (inout OwnerRules) -> Void) {
    if keeper.change(edit) { onChange?() }
  }

  /// The rules written to the Keychain as they stand: done when a KOS is first paired, so that from then on a
  /// missing item is one that was taken away (OwnerRules.read).
  func keepRules() {
    keeper.keep()
  }

  /// The owner's standing grants. Written only by their own choices on this Mac: Always allow on the ask, Remove
  /// in Settings, and unpairing a KOS, which takes its grants with it.
  var grants: GrantTable {
    rules.grants
  }

  /// The owner chose Always for `target`: whether it is kept.
  func allow(_ target: GrantTarget, for kos: String, name: String) -> Bool {
    change { $0.allow(target, for: kos, name: name, now: Date()) }
    return grants.grants.contains { $0.kos == kos && $0.target == target }
  }

  /// The owner took grants back: one, or all of them.
  func editGrants(_ edit: (inout GrantTable) -> Void) {
    change { edit(&$0.grants) }
  }

  /// "Pause KOS on this Mac": every session ends and none starts until the owner turns it off.
  var pausedHere: Bool {
    get { rules.paused }
    set { change { $0.paused = newValue } }
  }

  /// How long Whole screen lasts from when it is turned on.
  var wholeMinutes: Int {
    get { Self.oneOf(Durations.wholeChoices, rules.wholeMinutes ?? 0, else: WholeScreen.defaultMinutes) }
    set {
      guard Durations.wholeChoices.contains(newValue) else { return }
      change { $0.wholeMinutes = newValue }
    }
  }

  /// Whether a step that pays still asks while Whole screen is on. KOS judges which those are, by what they act on.
  var paymentsAsk: Bool {
    get { rules.paymentsAsk ?? false }
    set { change { $0.paymentsAsk = newValue } }
  }

  /// The apps the owner added to those Whole screen refuses, by bundle id.
  var neverTouch: [String] { rules.neverTouch ?? [] }

  func refuse(_ bundle: String) { change { $0.refuse(bundle) } }
  func unrefuse(_ bundle: String) { change { $0.unrefuse(bundle) } }

  /// The key that stops KOS from any app, when the owner set one.
  var stopKey: StopKey {
    get { rules.stopKey }
    set { change { $0.stopKey = newValue } }
  }

  /// The longest a session may run, whatever KOS asks for.
  var longestMinutes: Int {
    get { Self.oneOf(Durations.longestChoices, defaults.integer(forKey: Key.longest), else: Durations.defaultLongest) }
    set { store(newValue, in: Durations.longestChoices, key: Key.longest) }
  }

  /// How long the prompt waits for an answer before saying no.
  var promptWaitSeconds: Int {
    get { Self.oneOf(Self.promptWaitChoices, defaults.integer(forKey: Key.promptWait), else: 60) }
    set { store(newValue, in: Self.promptWaitChoices, key: Key.promptWait) }
  }

  /// How long a session may sit with nothing done before it ends.
  var idleMinutes: Int {
    get { Self.oneOf(Self.idleChoices, defaults.integer(forKey: Key.idle), else: 3) }
    set { store(newValue, in: Self.idleChoices, key: Key.idle) }
  }

  /// The update notice the owner put away (UpdateNotice.key): it stays away until KOS says something new.
  /// Not a rule of the owner's, so nobody is told it changed.
  var dismissedUpdate: String? {
    get { defaults.string(forKey: Key.dismissedUpdate) }
    set { defaults.set(newValue, forKey: Key.dismissedUpdate) }
  }

  /// Dial KOS as soon as the app opens; off, it waits for Connect.
  var connectWhenOpened: Bool {
    get { defaults.bool(forKey: Key.connect) }
    set { flag(newValue, Key.connect) }
  }

  /// What of the owner's own hand pauses KOS. Not registered: absent is the standard, whatever it is now.
  var takeover: Takeover {
    get { Takeover(kept: defaults.string(forKey: Key.takeover)) }
    set { flag(newValue.rawValue, Key.takeover) }
  }

  /// The key held to talk, as KeyCombo reads it. Not registered: absent is the standard while it is free
  /// (TalkKey.resolve), and empty is the owner's own choice of none.
  var talkKey: String? {
    get { defaults.string(forKey: Key.talkKey) }
    set { flag(newValue ?? "", Key.talkKey) }
  }

  /// Apple's servers may turn the owner's voice to words where this Mac cannot itself. Off until the owner says so.
  var speechServers: Bool {
    get { defaults.bool(forKey: Key.speechServers) }
    set { flag(newValue, Key.speechServers) }
  }

  /// While KOS works this Mac, hands-free takes Stop and nothing else. Off unless the owner says so: what they say
  /// steers the work.
  var onlyStopInSession: Bool {
    get { defaults.bool(forKey: Key.onlyStopInSession) }
    set { flag(newValue, Key.onlyStopInSession) }
  }

  /// How KOS moves the pointer.
  var pace: Pace {
    get { defaults.string(forKey: Key.pace).flatMap(Pace.init(rawValue:)) ?? .shown }
    set { flag(newValue.rawValue, Key.pace) }
  }

  /// A chime when KOS asks, when a session starts without asking, and when one ends.
  var sounds: Bool {
    get { defaults.bool(forKey: Key.sounds) }
    set { flag(newValue, Key.sounds) }
  }

  /// The time a session has left, beside the icon in the menu bar.
  var timeInMenuBar: Bool {
    get { defaults.bool(forKey: Key.timeInMenuBar) }
    set { flag(newValue, Key.timeInMenuBar) }
  }

  private func flag(_ value: Any, _ key: String) {
    defaults.set(value, forKey: key)
    onChange?()
  }

  private func store(_ value: Int, in choices: [Int], key: String) {
    guard choices.contains(value) else { return }
    defaults.set(value, forKey: key)
    onChange?()
  }

  /// A stored choice, or the default when what is stored is not one of the choices.
  private static func oneOf(_ choices: [Int], _ value: Int, else fallback: Int) -> Int {
    choices.contains(value) ? value : fallback
  }

  /// Bundle ids KOS never sees and never acts on.
  var hiddenApps: [String] {
    keeper.hiddenApps
  }

  func hide(_ bundle: String) { change { $0.hide(bundle) } }
  func unhide(_ bundle: String) { change { $0.unhide(bundle) } }

  /// Why what the owner changes here is not kept, when it is not.
  var rulesProblem: String? { keeper.problem }
  var rulesRefused: Bool { keeper.refused }
  func readProblem() { keeper.read() }

  func isHidden(_ bundleId: String?) -> Bool {
    HiddenApps.contains(bundleId, in: hiddenApps)
  }
}
