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
  private let now = Date(timeIntervalSince1970: 1_700_000_000)
  private let home = "dev_home"
  private let ready = WholeScreen.Ready(unlocked: true, permitted: true, pausedHere: false, lineUp: true)

  private func proof(at: Date? = nil) async -> HandProof {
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
    #expect(whole.phase == .on && whole.kos == home && whole.until == now.addingTimeInterval(30 * 60))
    #expect(whole.start(for: home, turn: .owner) == .allowed(until: whole.until!))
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
    #expect(refusal(home, ready, proof: await proof(at: now.addingTimeInterval(-6))) == .oldProof)
    #expect(refusal(home, ready, proof: await proof(at: now.addingTimeInterval(1))) == .oldProof)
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
    guard case .refused(let error) = whole.start(for: home, turn: .owner) else { return #expect(Bool(false), "started while paused") }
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
      let end = now.addingTimeInterval(30 * 60)
      #expect(whole.over(end.addingTimeInterval(-1), ready: ready) == nil)
      #expect(whole.over(end, ready: ready) == .limit)
      let more = whole.extend(now: now)
      #expect(more == end.addingTimeInterval(15 * 60))
      #expect(whole.over(end, ready: ready) == nil)
      // Never further than a session may run.
      for _ in 0..<60 { _ = whole.extend(now: now) }
      #expect(whole.until == now.addingTimeInterval(Sessions.furthest))
    }
    var off = WholeScreen()
    let none = off.extend(now: now)
    #expect(none == nil)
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
      #expect(whole.over(.distantFuture, ready: ready) == nil)
      #expect(whole.start(for: home, turn: .owner) == .asEver && !whole.covers(home, turn: .owner))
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
    // Another KOS, and one from before the mode, start as they always did.
    #expect(whole.start(for: "dev_work", turn: .owner) == .asEver)
    #expect(whole.start(for: home, turn: nil) == .asEver)
    guard case .refused(let error) = whole.start(for: home, turn: .other) else { return #expect(Bool(false), "a schedule started in the mode") }
    #expect(error.code == .refused)
  }

  @Test("starts a session unasked over the ask, a Stop and KOS's own approvals; never over the pause")
  func gate() async throws {
    let whole = try await on()
    let start = whole.start(for: home, turn: .owner)
    let app = GrantTarget.app(bundle: "dev.local.tool", team: nil)
    for askFirst in [true, false] {
      #expect(SessionGate.decide(paused: false, whole: start, askFirst: askFirst, afterStop: true, startsApp: true, target: app, kos: home, grants: GrantTable(), hidden: { _ in false }) == .whole(until: whole.until!))
      #expect(SessionGate.decide(paused: true, whole: start, askFirst: askFirst, target: .screen, kos: home, grants: GrantTable(), hidden: { _ in false }) == .refused)
    }
    guard case .notInWhole = SessionGate.decide(paused: false, whole: whole.start(for: home, turn: .other), askFirst: true, target: .screen, kos: home, grants: GrantTable(), hidden: { _ in false }) else {
      return #expect(Bool(false), "work that is not the owner's turn was let through")
    }
    var grants = GrantTable()
    grants.allow(.screen, for: home, name: "", now: now, hidden: { _ in false })
    #expect(SessionGate.decide(paused: false, whole: whole.start(for: home, turn: nil), askFirst: true, target: .screen, kos: home, grants: grants, hidden: { _ in false }) == .granted(by: .screen))
  }

  // MARK: The wire

  @Test("no message turns it on: no call is about it, and what a call carries of it is not read")
  func nothingFromKOS() throws {
    #expect(!CallMethod.allCases.contains { $0.rawValue.lowercased().contains("whole") })
    let begin = #"{"session":"s1","task":"t","requester":"r","minutes":15,"turn":"owner","whole":true,"auto":{"screen":true,"whole":true},"proof":"yes"}"#
    let params = try JSONDecoder().decode(SessionBeginParams.self, from: Data(begin.utf8))
    // Whose turn asks is all it says; with the mode off that starts nothing.
    #expect(params.turn == .owner)
    #expect(WholeScreen().start(for: home, turn: params.turn) == .asEver)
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
    let auto = try JSONSerialization.jsonObject(with: JSONEncoder().encode(SessionAuto.wholeScreen)) as? [String: Any]
    #expect(auto?["screen"] as? Bool == true && auto?["whole"] as? Bool == true)
    let plain = try JSONSerialization.jsonObject(with: JSONEncoder().encode(SessionAuto(.screen))) as? [String: Any]
    #expect(plain?["whole"] == nil)
    #expect(GrantVersion.current == 2)
    let event = try JSONSerialization.jsonObject(with: Outbound.event(.sessionWhole, data: SessionWholeEvent(session: "s1", on: true))) as? [String: Any]
    #expect(event?["name"] as? String == "session.whole")
    #expect((event?["data"] as? [String: Any])?["on"] as? Bool == true)
  }
}

@Suite("What Whole screen refuses")
struct RefusedAppsTests {
  /// One app of each kind the owner knows by name, and some that only begin like one.
  static let refused: [(String, RefusedApps.Kind)] = [
    ("com.apple.Terminal", .shell), ("com.googlecode.iterm2", .shell), ("dev.warp.Warp-Stable", .shell), ("com.apple.ScriptEditor2", .shell),
    ("com.apple.Automator", .shell), ("com.apple.shortcuts", .shell), ("com.apple.systempreferences", .system), ("com.apple.loginwindow", .system),
    ("com.apple.keychainaccess", .password), ("com.apple.Passwords", .password), ("com.1password.1password", .password),
    ("com.apple.SecurityAgent", .password), ("com.apple.LocalAuthentication.UIAgent", .password),
    ("com.itsmarsss.kos-device", .kos), ("com.itsmarsss.kos-device.test", .kos), ("com.apple.ScreenContinuity", .kos), ("com.apple.notificationcenterui", .kos),
  ]

  @Test("every refused app, in any case, whatever the owner's hidden list says; and only while the mode is on")
  func each() {
    for (bundle, kind) in Self.refused {
      #expect(RefusedApps.kind(of: bundle) == kind, "\(bundle)")
      #expect(RefusedApps.kind(of: bundle.uppercased()) == kind)
      // Every way of reaching an app asks this one rule: a click, a drag, keys, a pick, opening it, a session in it.
      #expect(AppReach(hidden: [], whole: true).refusal(bundle, name: "It")?.code == .refused)
      #expect(AppReach(hidden: [], whole: false).refusal(bundle, name: "It") == nil)
    }
    for bundle in ["com.apple.finder", "com.apple.Safari", "com.apple.TerminalX", "com.apple.TextEdit", "", nil] {
      #expect(RefusedApps.kind(of: bundle) == nil)
      #expect(AppReach(hidden: [], whole: true).refusal(bundle, name: nil) == nil)
    }
  }

  @Test("a password app is not seen either; a terminal is seen and not touched; a hidden app is both, mode or not")
  func seen() {
    let whole = AppReach(hidden: ["com.apple.mail"], whole: true)
    #expect(whole.unseen("com.apple.Passwords") && !whole.unseen("com.apple.Terminal") && !whole.unseen("com.apple.finder"))
    #expect(AppReach(hidden: [], whole: false).unseen("com.apple.Passwords") == false)
    for reach in [whole, AppReach(hidden: ["com.apple.mail"], whole: false)] {
      #expect(reach.unseen("com.apple.Mail"))
      #expect(reach.refusal("com.apple.mail", name: "Mail") == DeviceError(.hiddenApp, "Mail is hidden from KOS on this Mac."))
    }
  }

  @Test("the keys that log out, lock or force quit; not the ones that quit an app")
  func keys() throws {
    for keys in ["cmd+shift+q", "cmd+shift+option+q", "ctrl+cmd+q", "cmd+option+escape", "ctrl+f2", "ctrl+f8"] {
      #expect(RefusedApps.refusal(try KeyCombo.parse(keys))?.code == .refused, "\(keys)")
    }
    for keys in ["cmd+q", "cmd+w", "escape", "shift+q", "cmd+shift+w"] { #expect(RefusedApps.refusal(try KeyCombo.parse(keys)) == nil, "\(keys)") }
  }

  @Test("a press on the Apple menu's own title, whatever is in front; not on the app's menus beside it")
  func appleMenu() {
    let tree = FakeTree()
    tree.named[0] = ["AXMenuBar": 90]
    tree.facts[90] = ElementFacts(role: "AXMenuBar", frame: Rect(x: 0, y: 0, width: 800, height: 24))
    tree.kids[90] = [91, 92]
    tree.facts[91] = ElementFacts(role: "AXMenuBarItem", title: "Apple", frame: Rect(x: 10, y: 0, width: 34, height: 24))
    tree.facts[92] = ElementFacts(role: "AXMenuBarItem", title: "File", frame: Rect(x: 44, y: 0, width: 40, height: 24))
    #expect(MenuPath.appleMenu(at: Point(x: 20, y: 10), in: 0, tree))
    #expect(!MenuPath.appleMenu(at: Point(x: 60, y: 10), in: 0, tree))
    #expect(!MenuPath.appleMenu(at: Point(x: 20, y: 300), in: 0, tree))
  }
}
