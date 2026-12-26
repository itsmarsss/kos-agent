import Foundation
import Testing

@testable import DeviceCore

/// The owner at the Touch ID sheet, made up: what they answer, and what it was asked for.
@MainActor
private final class FakeHand: OwnerHandProving {
  var gives = true
  private(set) var asked: [String] = []

  func prove(_ reason: String) async -> Bool {
    asked.append(reason)
    return gives
  }
}

@MainActor
@Suite("Whole screen")
struct WholeScreenTests {
  private let now = Moment(date: Date(timeIntervalSince1970: 1_700_000_000), steady: .now)
  private let home = "dev_home"
  private let ready = WholeScreen.Ready(unlocked: true, permitted: true, pausedHere: false, lineUp: true)

  /// So long after `now`; `wall`, by the clock on the wall alone, as one set by hand reads.
  private func later(_ seconds: TimeInterval, wall: TimeInterval? = nil) -> Moment {
    Moment(date: now.date.addingTimeInterval(wall ?? seconds), steady: now.steady.advanced(by: .seconds(seconds)))
  }

  private func proof(at: Moment? = nil) async -> HandProof {
    let when = at ?? now
    return await HandProof.ask(FakeHand(), reason: "test", now: { when })!
  }

  private func on(minutes: Int = 30) async throws -> WholeScreen {
    var whole = WholeScreen()
    try whole.turnOn(await proof(), for: home, minutes: minutes, ready: ready, now: now)
    return whole
  }

  private func paused() async throws -> WholeScreen {
    var whole = try await on()
    whole.pause()
    return whole
  }

  // MARK: Off to On

  @Test("goes on by the owner's proven hand, for one KOS and thirty minutes")
  func turnsOn() async throws {
    let whole = try await on(minutes: WholeScreen.defaultMinutes)
    #expect(whole.phase == .on && whole.kos == home && whole.until(now) == now.date.addingTimeInterval(30 * 60))
    #expect(whole.start(for: home, turn: .owner, now: now) == .allowed(until: whole.until(now)!))
  }

  @Test("a hand not given is no proof, so there is nothing to turn it on with")
  func noHand() async {
    let hand = FakeHand()
    hand.gives = false
    #expect(await HandProof.ask(hand, reason: "let KOS use the screen") == nil)
    #expect(hand.asked == ["let KOS use the screen"])
  }

  @Test("needs the Mac unlocked, its permissions, no pause, the line up and a KOS chosen, read after the proof")
  func needs() async throws {
    func refusal(_ kos: String?, _ ready: WholeScreen.Ready, proof: HandProof) -> WholeScreen.Refusal? {
      var whole = WholeScreen()
      do {
        try whole.turnOn(proof, for: kos, ready: ready, now: now)
        return nil
      } catch {
        #expect(whole == WholeScreen())
        return error as? WholeScreen.Refusal
      }
    }
    let given = await proof()
    let lacking: [(WritableKeyPath<WholeScreen.Ready, Bool>, WholeScreen.End)] = [
      (\.unlocked, .away), (\.permitted, .permission), (\.pausedHere, .shutOff), (\.lineUp, .line),
    ]
    for (what, why) in lacking {
      var lacks = ready
      lacks[keyPath: what].toggle()
      #expect(refusal(home, lacks, proof: given) == .notReady(why))
    }
    #expect(refusal(nil, ready, proof: given) == .noKOS)
    #expect(refusal("", ready, proof: given) == .noKOS)
    #expect(refusal(home, ready, proof: given) == nil)
    // A proof is used as it is made, not kept for later, nor made for one.
    #expect(refusal(home, ready, proof: await proof(at: later(-6))) == .oldProof)
    #expect(refusal(home, ready, proof: await proof(at: later(1))) == .oldProof)
  }

  @Test("a second hand while it is on changes nothing: not its time, not its KOS")
  func already() async throws {
    for var whole in [try await on(), try await paused()] {
      let before = whole
      let given = await proof()
      #expect(throws: WholeScreen.Refusal.already) { try whole.turnOn(given, for: "dev_work", minutes: 480, ready: ready, now: now) }
      #expect(whole == before)
    }
  }

  // MARK: On and Paused

  @Test("the owner's hand pauses it and only their hand gives it back, never words a microphone heard")
  func pauses() async throws {
    var whole = try await on()
    whole.pause()
    #expect(whole.phase == .paused)
    // Nothing starts while they have the Mac.
    guard case .refused(let error) = whole.start(for: home, turn: .owner, now: now) else { return #expect(Bool(false), "started while paused") }
    #expect(error.code == .refused)
    let heard = whole.handBack(heard: true)
    #expect(!heard && whole.phase == .paused)
    let pressed = whole.handBack(heard: false)
    #expect(pressed && whole.phase == .on)
    // Off, neither does anything.
    var off = WholeScreen()
    off.pause()
    let back = off.handBack(heard: false)
    #expect(!back && off.phase == .off)
  }

  @Test("a pause does not stop the clock, and more time is the owner's to give either way")
  func clock() async throws {
    for var whole in [try await on(), try await paused()] {
      let end = later(30 * 60)
      #expect(whole.over(later(30 * 60 - 1), ready: ready) == nil)
      #expect(whole.over(end, ready: ready) == .limit)
      let more = whole.extend(now: now)
      #expect(more == now.date.addingTimeInterval(45 * 60))
      #expect(whole.over(end, ready: ready) == nil)
      // Never further than a session may run.
      for _ in 0..<60 { _ = whole.extend(now: now) }
      #expect(whole.until(now) == now.date.addingTimeInterval(Sessions.furthest))
    }
    var off = WholeScreen()
    let none = off.extend(now: now)
    #expect(none == nil)
  }

  @Test("the clock on the wall set back or forward changes neither its end nor what a step may do")
  func wallClock() async throws {
    var whole = try await on()
    let setBack = later(30 * 60, wall: -86_400)
    #expect(whole.isOut(setBack) && whole.over(setBack, ready: ready) == .limit)
    guard case .refused = whole.start(for: home, turn: .owner, now: setBack) else { return #expect(Bool(false), "started past its end") }
    // Its time is up, so there is none to add to.
    let more = whole.extend(now: setBack)
    #expect(more == nil)
    #expect(!whole.isOut(later(60, wall: 86_400)))
  }

  @Test("a Stop or the kill switch said by its own KOS ends it, with a session or none; another KOS's does not")
  func toldToEnd() async throws {
    for whole in [try await on(), try await paused()] {
      #expect(whole.ended(by: home, stopped: true, halted: false) == .owner)
      #expect(whole.ended(by: home, stopped: true, halted: true) == .shutOff)
      #expect(whole.ended(by: home, stopped: false, halted: false) == nil)
      #expect(whole.ended(by: "dev_work", stopped: true, halted: true) == nil)
    }
    #expect(WholeScreen().ended(by: home, stopped: true, halted: true) == nil)
  }

  @Test("the owner's Stop on the Mac reaches it with no session; one told of no session is kept only by a Mac it is on")
  func stopWithNoSession() {
    #expect(ShutOff.stop(sessionLive: false, wholeOn: true, sessionIsChats: false, chatBusy: false).endSession)
    #expect(ShutOff.stop(sessionLive: false, wholeOn: true, sessionIsChats: false, chatBusy: true).tellChat)
    #expect(!ShutOff.stop(sessionLive: false, wholeOn: false, sessionIsChats: false, chatBusy: true).endSession)
    #expect(ShutOff.remembers(stopOf: "", wholeOn: true) && ShutOff.remembers(stopOf: "s1", wholeOn: false))
    #expect(!ShutOff.remembers(stopOf: "", wholeOn: false))
  }

  // MARK: To Off

  @Test("ends, on or paused, when anything it needs goes")
  func ends() async throws {
    let going: [(WritableKeyPath<WholeScreen.Ready, Bool>, WholeScreen.End)] = [
      (\.unlocked, .away), (\.permitted, .permission), (\.pausedHere, .shutOff), (\.lineUp, .line),
    ]
    for var whole in [try await on(), try await paused()] {
      #expect(whole.over(now, ready: ready) == nil)
      for (what, why) in going {
        var gone = ready
        gone[keyPath: what].toggle()
        #expect(whole.over(now, ready: gone) == why)
      }
      let ended = whole.end()
      let again = whole.end()
      #expect(ended && !again && whole == WholeScreen())
      // Off is off: nothing of it is left to come back to, and it has no say in a start.
      #expect(whole.over(later(1e9), ready: ready) == nil)
      #expect(whole.start(for: home, turn: .owner, now: now) == .asEver && !whole.covers(home, turn: .owner))
    }
  }

  @Test("each end is told to KOS as what it was; only the owner's own ends read as a Stop")
  func reasons() {
    let said: [(WholeScreen.End, EndReason)] = [
      (.owner, .owner), (.shutOff, .owner), (.limit, .expired), (.away, .away), (.permission, .permission), (.line, .host), (.quit, .quit),
    ]
    for (end, reason) in said { #expect(end.session == reason) }
  }

  @Test("is held in memory alone: a new start finds it off, and it cannot be written down")
  func memoryOnly() async throws {
    #expect(WholeScreen().phase == .off)
    #expect(!((try await on()) as Any is any Encodable))
    #expect(!((await proof()) as Any is any Encodable))
    // Nothing of it is among the rules the Keychain keeps, nor in what this Mac says when its line comes back.
    #expect(!String(decoding: OwnerRules().kept()!, as: UTF8.self).lowercased().contains("whole"))
    let state = DeviceState(consent: .device, permissions: Permissions(screen: true, input: true), displays: [], index: 1, grants: GrantVersion.current)
    #expect(!Mirror(reflecting: state).children.contains { $0.label?.lowercased().contains("whole") == true })
  }

  // MARK: Who it is for

  @Test("covers its own KOS's owner's turns alone")
  func whose() async throws {
    let whole = try await on()
    #expect(whole.covers(home, turn: .owner))
    #expect(!whole.covers("dev_work", turn: .owner) && !whole.covers(nil, turn: .owner))
    #expect(!whole.covers(home, turn: .other) && !whole.covers(home, turn: nil))
    // Nothing else starts while it is on: another KOS, a schedule or a dispatch, or a KOS that does not say whose turn it is.
    let paused = try await paused()
    for (kos, turn) in [("dev_work", TurnKind.owner), ("dev_work", nil), (home, .other), (home, nil)] {
      for mode in [whole, paused] {
        guard case .refused(let error) = mode.start(for: kos, turn: turn, now: now) else { return #expect(Bool(false), "\(kos) started in the mode") }
        #expect(error.code == .refused)
      }
    }
  }

  @Test("starts a session unasked over the ask, a Stop and KOS's own approvals; never over the pause")
  func gate() async throws {
    let whole = try await on()
    let start = whole.start(for: home, turn: .owner, now: now)
    let app = GrantTarget.app(bundle: "dev.local.tool", team: nil)
    for askFirst in [true, false] {
      #expect(SessionGate.decide(paused: false, whole: start, askFirst: askFirst, afterStop: true, startsApp: true, target: app, kos: home, grants: GrantTable(), hidden: { _ in false }) == .whole(until: whole.until(now)!))
      #expect(SessionGate.decide(paused: true, whole: start, askFirst: askFirst, target: .screen, kos: home, grants: GrantTable(), hidden: { _ in false }) == .refused)
    }
    // What is not the owner's turn does not start on a standing grant either, nor on KOS's own approvals.
    var grants = GrantTable()
    grants.allow(.screen, for: home, name: "", now: now.date, hidden: { _ in false })
    for askFirst in [true, false] {
      guard case .notInWhole = SessionGate.decide(paused: false, whole: whole.start(for: home, turn: .other, now: now), askFirst: askFirst, target: .screen, kos: home, grants: grants, hidden: { _ in false }) else {
        return #expect(Bool(false), "work that is not the owner's turn was let through")
      }
    }
  }

  // MARK: The wire

  @Test("no message turns it on: no call is about it, and what a call carries of it is not read")
  func nothingFromKOS() throws {
    #expect(!CallMethod.allCases.contains { $0.rawValue.lowercased().contains("whole") })
    let begin = #"{"session":"s1","task":"t","requester":"r","minutes":15,"turn":"owner","whole":true,"auto":{"screen":true,"whole":true},"proof":"yes"}"#
    let params = try JSONDecoder().decode(SessionBeginParams.self, from: Data(begin.utf8))
    // Whose turn asks is all it says; with the mode off that starts nothing.
    #expect(params.turn == .owner)
    #expect(WholeScreen().start(for: home, turn: params.turn, now: now) == .asEver)
    #expect(!Mirror(reflecting: params).children.contains { $0.label?.lowercased().contains("whole") == true })
    for word in ["schedule", "OWNER", ""] {
      let other = #"{"session":"s1","task":"t","requester":"r","minutes":15,"turn":"\#(word)"}"#
      #expect(try JSONDecoder().decode(SessionBeginParams.self, from: Data(other.utf8)).turn == .other)
    }
    // What KOS may say of it only ends it.
    #expect(try JSONDecoder().decode(SessionRef.self, from: Data(#"{"session":"","halted":true}"#.utf8)).halted == true)
  }

  @Test("is said with the session as the screen and the mode, so a KOS from before it reads the screen alone")
  func said() throws {
    let auto = try JSONSerialization.jsonObject(with: JSONEncoder().encode(SessionAuto.wholeScreen(paymentsAsk: true))) as? [String: Any]
    #expect(auto?["screen"] as? Bool == true && auto?["whole"] as? Bool == true && auto?["paymentsAsk"] as? Bool == true)
    let plain = try JSONSerialization.jsonObject(with: JSONEncoder().encode(SessionAuto(.screen))) as? [String: Any]
    #expect(plain?["whole"] == nil && plain?["paymentsAsk"] == nil)
    #expect(GrantVersion.current == 2)
    let event = try JSONSerialization.jsonObject(with: Outbound.event(.sessionWhole, data: SessionWholeEvent(session: "s1", on: true, until: now.date, paymentsAsk: false))) as? [String: Any]
    #expect(event?["name"] as? String == "session.whole")
    let data = event?["data"] as? [String: Any]
    #expect(data?["on"] as? Bool == true && data?["paymentsAsk"] as? Bool == false && data?["until"] as? Int == 1_700_000_000_000)
  }
}

@Suite("What Whole screen refuses")
struct RefusedAppsTests {
  /// One app of each kind the owner knows by name, and some that only begin like one.
  static let refused: [(String, RefusedApps.Kind)] = [
    ("com.apple.Terminal", .shell), ("com.googlecode.iterm2", .shell), ("dev.warp.Warp-Stable", .shell), ("com.apple.ScriptEditor2", .shell), ("com.apple.ScriptEditor.id.Tidy-Up", .shell), ("com.apple.automator.Tidy-Up", .shell),
    ("com.apple.coreservices.uiagent", .system), ("com.apple.installer", .system),
    ("com.apple.Automator", .shell), ("com.apple.shortcuts", .shell), ("com.apple.systempreferences", .system), ("com.apple.loginwindow", .system),
    ("com.apple.keychainaccess", .password), ("com.apple.Passwords", .password), ("com.1password.1password", .password),
    ("com.apple.SecurityAgent", .password), ("com.apple.LocalAuthentication.UIAgent", .password),
    ("com.itsmarsss.kos-device", .kos), ("com.itsmarsss.kos-device.test", .kos), ("com.apple.ScreenContinuity", .kos), ("com.apple.notificationcenterui", .kos),
  ]

  private func app(_ bundle: String?, _ name: String? = nil, shell: Bool = false, system: Bool = false) -> ReachedApp {
    ReachedApp(pid: 1, bundle: bundle, name: name, shell: shell, system: system)
  }

  @Test("every refused app, in any case, whatever the owner's hidden list says; and only while the mode is on")
  func each() {
    for (bundle, kind) in Self.refused {
      #expect(RefusedApps.kind(of: bundle) == kind, "\(bundle)")
      #expect(RefusedApps.kind(of: bundle.uppercased()) == kind)
      // Every way of reaching an app asks this one rule: a click, a drag, keys, a pick, opening it, a session in it.
      #expect(AppReach(hidden: [], whole: true).refusal(app(bundle, "It"))?.code == .refused)
      #expect(AppReach(hidden: [], whole: false).refusal(app(bundle, "It")) == nil)
    }
    for bundle in ["com.apple.finder", "com.apple.Safari", "com.apple.TerminalX", "com.apple.TextEdit"] {
      #expect(RefusedApps.kind(of: bundle) == nil)
      #expect(AppReach(hidden: [], whole: true).refusal(app(bundle)) == nil)
    }
  }

  @Test("an app nobody can name is refused, part of macOS itself aside; and so is one this Mac cannot tell")
  func unnamed() {
    let whole = AppReach(hidden: [], whole: true)
    for bundle in ["", nil] {
      #expect(whole.refusal(app(bundle, "alacritty"))?.code == .refused)
      #expect(whole.refusal(app(bundle, system: true)) == nil)
      #expect(AppReach(hidden: [], whole: false).refusal(app(bundle)) == nil)
    }
    #expect(whole.refusal(nil)?.code == .refused)
    #expect(AppReach(hidden: [], whole: false).refusal(nil) == nil)
    let server = "/System/Library/PrivateFrameworks/SkyLight.framework/Versions/A/Resources/WindowServer"
    #expect(ReachedApp.isSystem(path: server) && ReachedApp.isSystem(path: "/usr/libexec/tool"))
    for path in ["/System/Volumes/Data/Users/me/term", "/usr/local/bin/term", "/Users/me/System/term", "", nil] { #expect(!ReachedApp.isSystem(path: path)) }
  }

  @Test("an app that says it runs shells is refused whatever its bundle id; one that only borrows the word is not")
  func declares() {
    func info(role: String? = nil, types: [String] = [], schemes: [String] = []) -> [String: Any] {
      var info: [String: Any] = ["CFBundleURLTypes": [["CFBundleURLSchemes": schemes]]]
      if let role { info["CFBundleDocumentTypes"] = [["CFBundleTypeRole": role, "LSItemContentTypes": types]] }
      return info
    }
    #expect(RefusedApps.declaresShell(info(role: "Shell", types: ["public.unix-executable"])))
    for scheme in ["ssh", "SSH", "telnet", "vnc", "x-man-page"] { #expect(RefusedApps.declaresShell(info(schemes: [scheme]))) }
    // An editor opens scripts to edit them; one well-known chat app claims Shell for a type of its own; a player reads sftp.
    #expect(!RefusedApps.declaresShell(info(role: "Editor", types: ["public.shell-script"])))
    #expect(!RefusedApps.declaresShell(info(role: "Shell", types: ["com.example.token"])))
    #expect(!RefusedApps.declaresShell(info(schemes: ["sftp", "https"])))
    #expect(!RefusedApps.declaresShell([:]))
    // A script saved as an app keeps the program that runs it, whatever id it is given.
    for program in ["applet", "droplet", "Application Stub", "Automator Application Stub"] { #expect(RefusedApps.declaresShell(["CFBundleExecutable": program])) }
    #expect(!RefusedApps.declaresShell(["CFBundleExecutable": "Safari"]))
    #expect(AppReach(hidden: [], whole: true).refusal(app("dev.unlisted.term", shell: true))?.code == .refused)
  }

  @Test("a password app is not seen either; a terminal is seen and not touched; a hidden app is both, mode or not")
  func seen() {
    let whole = AppReach(hidden: ["com.apple.mail"], whole: true)
    #expect(whole.unseen("com.apple.Passwords") && !whole.unseen("com.apple.Terminal") && !whole.unseen("com.apple.finder"))
    #expect(AppReach(hidden: [], whole: false).unseen("com.apple.Passwords") == false)
    for reach in [whole, AppReach(hidden: ["com.apple.mail"], whole: false)] {
      #expect(reach.unseen("com.apple.Mail"))
      #expect(reach.refusal(app("com.apple.mail", "Mail")) == DeviceError(.hiddenApp, "Mail is hidden from KOS on this Mac.", app: "Mail"))
    }
  }

  @Test("the keys that log out, lock or force quit; not the ones that quit an app")
  func keys() throws {
    for keys in ["cmd+shift+q", "cmd+shift+option+q", "ctrl+cmd+q", "cmd+option+escape"] {
      #expect(RefusedApps.refusal(try KeyCombo.parse(keys))?.code == .refused, "\(keys)")
    }
    for keys in ["cmd+q", "cmd+w", "escape", "shift+q", "cmd+shift+w"] { #expect(RefusedApps.refusal(try KeyCombo.parse(keys)) == nil, "\(keys)") }
  }

  /// A menu bar with the Apple menu and File, and a field below them.
  private func menuBar() -> FakeTree {
    let tree = FakeTree()
    tree.named[0] = ["AXMenuBar": 90]
    tree.facts[90] = ElementFacts(role: "AXMenuBar", frame: Rect(x: 0, y: 0, width: 800, height: 24))
    tree.kids[0] = [90, 93]
    tree.kids[90] = [91, 92]
    tree.facts[91] = ElementFacts(role: "AXMenuBarItem", title: "Apple", frame: Rect(x: 10, y: 0, width: 34, height: 24))
    tree.facts[92] = ElementFacts(role: "AXMenuBarItem", title: "File", frame: Rect(x: 44, y: 0, width: 40, height: 24))
    tree.facts[93] = ElementFacts(role: "AXTextField", frame: Rect(x: 0, y: 200, width: 800, height: 200))
    return tree
  }

  @Test("a press on the Apple menu's own title, whatever is in front; not on the app's menus beside it")
  func appleMenu() {
    let tree = menuBar()
    #expect(MenuPath.appleMenu(at: Point(x: 20, y: 10), in: 0, tree))
    #expect(!MenuPath.appleMenu(at: Point(x: 60, y: 10), in: 0, tree))
    #expect(!MenuPath.appleMenu(at: Point(x: 20, y: 300), in: 0, tree))
  }

  @Test("with the Apple menu open, however it was opened, nothing is pressed anywhere")
  func appleMenuOpen() {
    let tree = menuBar()
    #expect(!MenuPath.appleMenuOpen(in: 0, tree))
    #expect(MenuPath.refusal(at: Point(x: 20, y: 300), in: 0, menus: nil, tree) == nil)
    tree.facts[91] = ElementFacts(role: "AXMenuBarItem", title: "Apple", frame: Rect(x: 10, y: 0, width: 34, height: 24), selected: true)
    #expect(MenuPath.appleMenuOpen(in: 0, tree))
    #expect(MenuPath.refusal(at: Point(x: 20, y: 300), in: 0, menus: nil, tree)?.code == .target)
  }

  @Test("with a password field in focus no menu is used, nor what does not say it is none; the field itself still is")
  func menusOverAPassword() {
    let tree = menuBar()
    #expect(AppReach(hidden: [], whole: false).menuRefusal(secure: true) == nil)
    #expect(AppReach(hidden: [], whole: true).menuRefusal(secure: false) == nil)
    let menus = AppReach(hidden: [], whole: true).menuRefusal(secure: true)
    #expect(menus?.code == .secureInput)
    #expect(MenuPath.refusal(at: Point(x: 60, y: 10), in: 0, menus: menus, tree)?.code == .secureInput)
    #expect(MenuPath.refusal(at: Point(x: 60, y: 10), in: 0, menus: nil, tree) == nil)
    #expect(MenuPath.refusal(at: Point(x: 20, y: 300), in: 0, menus: menus, tree) == nil)
    #expect(MenuPath.refusal(at: Point(x: 20, y: 900), in: 0, menus: menus, tree)?.code == .secureInput)
  }
}
