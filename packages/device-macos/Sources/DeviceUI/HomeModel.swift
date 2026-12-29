import AppKit
import DeviceCore
import SwiftUI

/// What KOS for Mac's window shows, filled by the app. The view only reads it
/// and calls the actions; nothing here reaches the system.

public enum HomePage: Equatable {
  case home, settings
}

/// Opening at login, as macOS has it.
public enum LoginState: Equatable {
  case on, off
  /// Waiting for the owner to allow it under Login Items.
  case needsApproval
}

/// What of the owner's own hand takes the Mac over from KOS. A click or a key always does.
public enum Takeover: String, CaseIterable, Sendable {
  /// Any movement of the pointer, however small, and a scroll.
  case anyMove
  /// A move as far as a deliberate one goes; a nudge or a scroll does not.
  case deliberate
  /// Only a click or a key; moving the pointer and scrolling never do.
  case clicksAndKeys

  /// What an owner who never chose gets, on the Mac as in Chrome.
  public static let standard = Takeover.clicksAndKeys

  /// The owner's choice as kept: one they made stays theirs; none kept, or
  /// one this version does not know, is the standard. Nothing is kept until
  /// they choose, so a changed standard reaches only those who never chose.
  public init(kept: String?) {
    self = kept.flatMap(Takeover.init(rawValue:)) ?? .standard
  }

  public var label: String {
    switch self {
    case .anyMove: return "Any move"
    case .deliberate: return "A real move"
    case .clicksAndKeys: return "Clicks and keys"
    }
  }

  /// How far the pointer travels, within half a second, before it is the owner
  /// taking over. Nothing: moving it never does.
  public var travel: CGFloat? {
    switch self {
    case .anyMove: return 6
    case .deliberate: return 40
    case .clicksAndKeys: return nil
    }
  }

  /// Whether a scroll is the owner taking over: reading along as KOS works is not.
  public var scrollTakesOver: Bool { self == .anyMove }
}

/// How KOS moves the pointer: so the owner can follow it, or quickly.
public enum Pace: String, CaseIterable, Sendable {
  case shown, quick

  public var label: String { self == .shown ? "Show each move" : "Quick" }
}

extension ThemeChoice {
  public var label: String {
    switch self {
    case .dashboard: return "Same as dashboard"
    case .light: return "Light"
    case .dark: return "Dark"
    case .system: return "System"
    }
  }
}

public enum Grant: CaseIterable, Hashable {
  case screen, input

  var title: String {
    switch self {
    case .screen: return "Screen Recording"
    case .input: return "Accessibility"
    }
  }

  var detail: String {
    switch self {
    case .screen: return "Shows KOS the screen it is working on."
    case .input: return "Moves the pointer and types, and notices when you take over."
    }
  }

  var icon: String {
    switch self {
    case .screen: return "rectangle.dashed.badge.record"
    case .input: return "cursorarrow.click.2"
    }
  }

  /// Its switch in System Settings, where it is turned off as easily as on.
  var settings: URL {
    let pane = self == .screen ? "Privacy_ScreenCapture" : "Privacy_Accessibility"
    return URL(string: "x-apple.systempreferences:com.apple.preference.security?\(pane)")!
  }
}

public struct AppEntry: Identifiable, Equatable {
  public let id: String
  public let name: String
  public let icon: NSImage?
  /// On this Mac now. A hidden app that is not stays hidden, should it arrive.
  public let installed: Bool
  /// Open now.
  public let running: Bool

  public init(id: String, name: String, icon: NSImage?, installed: Bool = true, running: Bool = false) {
    self.id = id
    self.name = name
    self.icon = icon
    self.installed = installed
    self.running = running
  }
}

/// One KOS this Mac is paired with, as its card shows it.
public struct KOSEntry: Identifiable, Equatable {
  /// This Mac's device id in that KOS.
  public let id: String
  /// Its address as the owner reads it.
  public let host: String
  public let dashboard: URL?
  /// What this Mac is called there.
  public let deviceName: String
  public let link: LinkState
  /// Sessions from this KOS are allowed here, each time.
  public let askFirst: Bool

  public init(id: String, host: String, dashboard: URL?, deviceName: String, link: LinkState, askFirst: Bool) {
    self.id = id
    self.host = host
    self.dashboard = dashboard
    self.deviceName = deviceName
    self.link = link
    self.askFirst = askFirst
  }
}

public struct SessionSummary: Equatable {
  public let task: String
  public let requester: String
  /// Which KOS it is for, when there are several.
  public let kos: String?
  /// The chat that asked, on the dashboard.
  public let chat: URL?
  public let until: Date
  public let paused: Bool

  public init(task: String, requester: String, kos: String? = nil, chat: URL? = nil, until: Date, paused: Bool) {
    self.task = task
    self.requester = requester
    self.kos = kos
    self.chat = chat
    self.until = until
    self.paused = paused
  }
}

/// One thing the owner said KOS may always use on this Mac, as Settings lists it.
public struct GrantEntry: Identifiable, Equatable {
  /// The KOS it was given to, by id, and by name when this Mac is paired with several.
  public let kos: String
  public let kosName: String?
  public let target: GrantTarget
  /// "Whole screen", or the app's name.
  public let name: String
  public let icon: NSImage?

  public var id: String {
    switch target {
    case .screen: return "\(kos)|screen"
    case .app(let bundle, let team): return "\(kos)|\(bundle)|\(team ?? "")"
    }
  }

  /// As the list says it: the target, and whose it is when that needs saying.
  public var label: String { kosName.map { "\(name) · \($0)" } ?? name }

  public init(kos: String, kosName: String?, target: GrantTarget, name: String, icon: NSImage?) {
    self.kos = kos
    self.kosName = kosName
    self.target = target
    self.name = name
    self.icon = icon
  }
}

public struct HomeActions {
  public var pair: () -> Void = {}
  /// Each by the KOS's id.
  public var unpair: (String) -> Void = { _ in }
  public var reconnect: (String) -> Void = { _ in }
  public var connect: (String) -> Void = { _ in }
  public var disconnect: (String) -> Void = { _ in }
  /// A KOS at another address now, as typed; why it was not taken, or nil.
  public var changeAddress: (String, String) async -> String? = { _, _ in nil }
  public var setAskFirst: (String, Bool) -> Void = { _, _ in }
  /// Read the pairing from the Keychain again, after it refused.
  public var retryKeychain: () -> Void = {}
  public var grant: (Grant) -> Void = { _ in }
  /// A grant, by its target and the KOS it was given to.
  public var removeGrant: (GrantTarget, String) -> Void = { _, _ in }
  public var removeAllGrants: () -> Void = {}
  public var setPausedHere: (Bool) -> Void = { _ in }
  public var setStopKey: (StopKey) -> Void = { _ in }
  public var hide: (String) -> Void = { _ in }
  public var unhide: (String) -> Void = { _ in }
  public var pause: () -> Void = {}
  public var resume: () -> Void = {}
  public var stop: () -> Void = {}
  public var restart: () -> Void = {}
  public var close: () -> Void = {}
  public var minimize: () -> Void = {}
  /// The chat window, as the menu's Chat with KOS opens it.
  public var openChat: () -> Void = {}
  /// The calendar's window, with an item open in it when one is given.
  public var openCalendar: (CalendarItem?) -> Void = { _ in }
  public var setLongest: (Int) -> Void = { _ in }
  public var setPromptWait: (Int) -> Void = { _ in }
  public var setIdle: (Int) -> Void = { _ in }
  public var setOpenAtLogin: (Bool) -> Void = { _ in }
  public var openLoginItems: () -> Void = {}
  public var setConnectWhenOpened: (Bool) -> Void = { _ in }
  public var setTakeover: (Takeover) -> Void = { _ in }
  /// The key held to talk, and the chat window's; none clears it.
  public var setTalkKey: (KeyCombo?) -> Void = { _ in }
  public var setChatKey: (KeyCombo?) -> Void = { _ in }
  public var setPace: (Pace) -> Void = { _ in }
  public var setSounds: (Bool) -> Void = { _ in }
  public var setSpeechServers: (Bool) -> Void = { _ in }
  public var setOnlyStopInSession: (Bool) -> Void = { _ in }
  public var setTimeInMenuBar: (Bool) -> Void = { _ in }
  public var setTheme: (ThemeChoice) -> Void = { _ in }
  /// This run's log onto the clipboard, to send.
  public var copyLog: () -> Void = {}
  /// The update notice put away, until KOS says something new of the build.
  public var dismissUpdate: () -> Void = {}
  /// A command the window shows onto the clipboard, to run in Terminal.
  public var copyCommand: (String) -> Void = { _ in }

  public init() {}
}

@MainActor
public final class HomeModel: ObservableObject {
  /// Every KOS this Mac is paired with, in the order they were paired.
  @Published public var kos: [KOSEntry] = []
  /// The Devices page of the KOS being typed in, while pairing.
  @Published public var devicesPage: URL?
  @Published public var session: SessionSummary?
  /// The face the window wears: the KOS at work, else the one it shows first.
  @Published public var face: FaceLook = .kos
  /// The Keychain would not give up the pairing: why, until a try succeeds.
  @Published public var keychainProblem: String?
  /// KOS's word on this app's build, when it is one to show (UpdateWords) and the owner has not put it away.
  @Published public var update: UpdateNotice?
  /// The notice's command was just copied: its button says so for a moment.
  @Published public var commandCopied = false
  @Published public var screenGranted = false
  @Published public var inputGranted = false
  /// A grant asked for once: the next press goes to its switch in System Settings.
  @Published public var asked: Set<Grant> = []
  /// What the owner said KOS may always use here.
  @Published public var grants: [GrantEntry] = []
  /// "Pause KOS on this Mac" is on.
  @Published public var pausedHere = false
  /// Why the pause could not be changed, when the Keychain refused to keep it.
  @Published public var pauseProblem: String?
  /// Why the owner's rules (the hidden apps, the grants, the stop key) take no change now, when they do not.
  @Published public var rulesProblem: String?
  @Published public var stopKey: StopKey = .none
  @Published public var hidden: [AppEntry] = []
  /// Apps that could be hidden: those installed and those open, not hidden yet.
  @Published public var pickable: [AppEntry] = []

  // The pairing form.
  @Published public private(set) var showPairing = false
  /// The KOS the form pairs again, in its own card, by its id.
  @Published private var pairingAgain: String?
  /// The address typed. A pairing link pasted here fills the form and leaves its own plain address: read once the
  /// link has landed, since what a subscriber sets while it is on its way is written over.
  @Published public var address = "" { didSet { if address != oldValue { readAddress(before: oldValue) } } }
  /// The code typed, or that KOS's pairing link pasted in its place.
  @Published public var code = "" { didSet { if code != oldValue { readCode(before: oldValue) } } }
  @Published public var name = ""
  @Published public var note = ""
  @Published public var noteFailed = false
  @Published public var busy = false
  /// Counts the links opened, so the window goes to the form for each, also when it is up already.
  @Published public private(set) var linksOpened = 0

  @Published public var page: HomePage = .home

  // The owner's settings for this Mac, and what each may be.
  @Published public var longestMinutes = 60
  @Published public var promptWaitSeconds = 60
  @Published public var idleMinutes = 3
  @Published public var openAtLogin: LoginState = .off
  @Published public var connectWhenOpened = true
  @Published public var takeover: Takeover = .standard
  /// The key held to talk and the chat window's, and whether KOS for Mac has them.
  @Published public var talkKey = TalkKey.Binding.none
  @Published public var chatKey = TalkKey.Binding.none
  /// Apple's servers may turn the owner's voice to words where this Mac cannot itself.
  @Published public var speechServers = false
  /// While KOS works this Mac, hands-free takes Stop and nothing else.
  @Published public var onlyStopInSession = false
  @Published public var pace: Pace = .shown
  @Published public var sounds = true
  @Published public var timeInMenuBar = true
  @Published public var theme: ThemeChoice = .dashboard
  /// The log was just copied: the button says so for a moment.
  @Published public var logCopied = false
  public var longestChoices = [15, 30, 60, 120, 240, 480]
  public var promptWaitChoices = [30, 60, 120, 300]
  public var idleChoices = [1, 3, 5, 10, 15]

  public var actions = HomeActions()
  /// The calendar of the KOS the chat talks to, for the home's Today; none before the app sets it.
  public var calendar: CalendarModel?

  /// How KOS for Mac keeps the Mac safe, in the repository's own words.
  public static let safety = URL(string: "https://github.com/itsmarsss/kos-agent/blob/main/docs/computer.md#security-model")!

  public init() {}

  /// The form for another KOS, empty.
  public func addKOS() {
    guard !busy else { return }
    clearForm()
    showPairing = true
  }

  /// To the form from elsewhere, as the unpaired chat's Pair: what is typed in it stays.
  public func toPairing() {
    page = .home
    showPairing = true
  }

  /// The form in that KOS's own card, with what is known of it filled in.
  func pairAgain(_ entry: KOSEntry) {
    guard !busy else { return }
    clearForm()
    pairingAgain = entry.id
    address = entry.dashboard?.absoluteString ?? entry.host
    ownName = name
    name = entry.deviceName
  }

  /// The KOS being paired again, until its line is well: then there is nothing to put right.
  var again: KOSEntry? { kos.first { $0.id == pairingAgain && !$0.link.well } }

  /// The address of the KOS being paired again, which the form keeps to: another address is Change address's, or another
  /// KOS. None where the one kept is not allowed, and is what must be put right.
  var lockedTo: KOSAddress? { again?.dashboard.flatMap { try? KOSAddress($0.absoluteString) } }

  /// Paired, or not after all: the form goes.
  public func endPairing() {
    showPairing = false
    clearForm()
  }

  /// This Mac's name as it was before a KOS's own took its place in the form.
  private var ownName: String?

  private func clearForm() {
    pairingAgain = nil
    name = ownName ?? name
    ownName = nil
    address = ""
    code = ""
    say("")
  }

  /// A pairing link opened from elsewhere, in the form for the owner to check. One opened while another pairs is let
  /// go, as on iPhone: that pairing's end closes the form. Nor does one for another KOS take the place of what the owner
  /// is about to press Pair on, unless that did not pair. One for the KOS being paired again goes in its card.
  public func open(_ link: PairingLink) {
    guard !busy else { return }
    let filled = (pairing || again != nil) && !noteFailed && !code.isEmpty && (try? KOSAddress(address)).map { $0 != link.address } == true
    page = .home
    linksOpened += 1
    // One with a pin could not be used if they did: `fill` says why.
    if filled, link.pin == nil { return say("A link for \(link.address.display) was opened. Clear the address, then open it again.") }
    if lockedTo != link.address {
      if pairingAgain != nil { clearForm() }
      showPairing = true
    }
    fill(link)
  }

  /// What Pair pairs with: the form as it stands. No Mac pairing has a pin (`fill`).
  public func entered() throws -> PairingLink {
    let link = try PairingLink(address: KOSAddress(address), code: code)
    // Paired again, it takes its own old pairing's place and no other's.
    if let again, kos.contains(where: { $0.id != again.id && $0.dashboard.flatMap { try? KOSAddress($0.absoluteString) } == link.address }) {
      throw DeviceError.badRequest("Another pairing here has that address.")
    }
    return link
  }

  public func say(_ text: String, failed: Bool = false) {
    note = text
    noteFailed = failed
  }

  /// The owner is putting right what was said to be wrong.
  private func corrected() {
    if noteFailed { say("") }
  }

  private func readAddress(before: String) {
    corrected()
    devicesPage = address.trimmingCharacters(in: .whitespaces).isEmpty ? nil : (try? KOSAddress(address))?.devicesPage
    do {
      guard let link = try PairingLink.parse(address) else { return }
      if link.pin != nil { address = before }
      fill(link)
    } catch {
      say((error as? DeviceError)?.message ?? error.localizedDescription, failed: true)
    }
  }

  private func readCode(before: String) {
    corrected()
    do {
      guard let link = try PairingLink.parse(code) else { return }
      code = before
      fill(link)
    } catch {
      say((error as? DeviceError)?.message ?? error.localizedDescription, failed: true)
    }
  }

  /// The link into the form; one with a pin leaves the form as it was. A pin has a certificate taken that no authority
  /// vouches for, which only a phone does, over Wi-Fi, once the owner has compared its words.
  private func fill(_ link: PairingLink) {
    guard link.pin == nil else {
      return say("That link is for a phone. For a Mac, press Copy link in KOS.", failed: true)
    }
    if let lockedTo, link.address != lockedTo {
      return say("That link is for \(link.address.display).", failed: true)
    }
    address = link.address.base.absoluteString
    code = link.code
    say("Check this is your KOS, then press Pair.")
  }

  public func granted(_ grant: Grant) -> Bool {
    grant == .screen ? screenGranted : inputGranted
  }

  public var allGranted: Bool { screenGranted && inputGranted }

  /// Screen Recording was asked for and is not seen yet: macOS applies it on a fresh start.
  public var needsRestart: Bool { asked.contains(.screen) && !screenGranted }

  /// The pairing form is up: nothing is paired yet, or another KOS is being added.
  public var pairing: Bool { kos.isEmpty || showPairing }

  /// Where this Mac stands with KOS as a whole: the best of its lines.
  public var overall: LinkState? {
    let links = kos.map(\.link)
    if links.contains(.connected) { return .connected }
    if links.contains(.connecting) { return .connecting }
    return links.first { $0 != .disconnected } ?? links.first
  }

  /// The KOS the head speaks of, its pill and its host both, as the Chrome popup picks it: the first connected, else the first.
  public var headKOS: KOSEntry? { kos.first { $0.link == .connected } ?? kos.first }
}
