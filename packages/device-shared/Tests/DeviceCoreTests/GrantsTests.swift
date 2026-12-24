import Foundation
import Testing

@testable import DeviceCore

@Suite("Standing grants")
struct GrantsTests {
  let now = Date(timeIntervalSince1970: 1_700_000_000)
  let hidden: (String) -> Bool = { $0 == "com.1password.1password" }
  let figma = GrantTarget.app(bundle: "com.figma.Desktop", team: "T8RA8NE3B7")
  let safari = GrantTarget.app(bundle: "com.apple.Safari", team: GrantTarget.appleSigner)
  let home = "dev_home"
  let work = "dev_work"

  func table(_ targets: GrantTarget..., for kos: String = "dev_home") -> GrantTable {
    var table = GrantTable()
    for target in targets { table.allow(target, for: kos, name: "", now: now, hidden: hidden) }
    return table
  }

  @Test("cover exactly the target the owner allowed")
  func exact() {
    let one = table(figma)
    #expect(one.covers(figma, for: home, hidden: hidden))
    #expect(!one.covers(.screen, for: home, hidden: hidden))
    #expect(!one.covers(safari, for: home, hidden: hidden))
    let whole = table(.screen)
    #expect(whole.covers(.screen, for: home, hidden: hidden))
    #expect(!whole.covers(figma, for: home, hidden: hidden))
    #expect(!GrantTable().covers(figma, for: home, hidden: hidden))
  }

  @Test("belong to the KOS they were given to, and go when it is unpaired")
  func perKOS() {
    var both = table(figma, .screen)
    // Another KOS paired with this Mac starts nothing on them.
    #expect(!both.covers(figma, for: work, hidden: hidden))
    #expect(!both.covers(.screen, for: work, hidden: hidden))
    #expect(SessionGate.decide(paused: false, askFirst: true, target: figma, kos: work, grants: both, hidden: hidden) == .ask)
    #expect(SessionGate.decide(paused: false, askFirst: true, target: .screen, kos: work, grants: both, hidden: hidden) == .ask)
    both.allow(safari, for: work, name: "Safari", now: now, hidden: hidden)
    #expect(!both.covers(safari, for: home, hidden: hidden))
    // Removing one KOS's grant leaves the other's of the same target.
    both.allow(figma, for: work, name: "Figma", now: now, hidden: hidden)
    let removed = both.remove(figma, for: home)
    #expect(removed)
    #expect(both.covers(figma, for: work, hidden: hidden))
    both.forget(kos: work)
    #expect(!both.covers(figma, for: work, hidden: hidden))
    #expect(!both.covers(safari, for: work, hidden: hidden))
    #expect(both.covers(.screen, for: home, hidden: hidden))
    // No KOS, no grant.
    let nobody = both.allow(figma, for: "", name: "Figma", now: now, hidden: hidden)
    #expect(!nobody)
  }

  @Test("are not inherited by an app that takes the name, the bundle id under another signer, or Apple's id unsigned")
  func identity() {
    let granted = table(figma, safari)
    // The name is only what the list shows.
    #expect(!granted.covers(.app(bundle: "com.evil.Figma", team: "EVIL000000"), for: home, hidden: hidden))
    // The same bundle id, signed by someone else, or by no one.
    #expect(!granted.covers(.app(bundle: "com.figma.Desktop", team: "EVIL000000"), for: home, hidden: hidden))
    #expect(!granted.covers(.app(bundle: "com.figma.Desktop", team: nil), for: home, hidden: hidden))
    // Apple's own apps name no team: Apple's anchor stands for it, so a local build claiming Safari's id is not Safari.
    #expect(granted.covers(safari, for: home, hidden: hidden))
    #expect(!granted.covers(.app(bundle: "com.apple.Safari", team: nil), for: home, hidden: hidden))
    #expect(!granted.covers(.app(bundle: "com.apple.Safari", team: "EVIL000000"), for: home, hidden: hidden))
  }

  @Test("can never be made for an app nobody signed: this time only")
  func unsigned() {
    var table = GrantTable()
    let tool = GrantTarget.app(bundle: "dev.local.tool", team: nil)
    #expect(!tool.keepable)
    #expect(!GrantTarget.app(bundle: "dev.local.tool", team: "").keepable)
    #expect(GrantTarget.screen.keepable)
    let kept = table.allow(tool, for: home, name: "Tool", now: now, hidden: hidden)
    #expect(!kept)
    #expect(table.grants.isEmpty)
    // One written there some other way covers nothing either.
    let forged = #"{"grants":[{"kos":"dev_home","target":{"app":{"bundle":"dev.local.tool"}},"name":"Tool","since":0}]}"#
    if let read = try? JSONDecoder().decode(GrantTable.self, from: Data(forged.utf8)) {
      #expect(!read.covers(tool, for: home, hidden: hidden))
    }
    // This time, it is still said as what was allowed.
    #expect(SessionAuto.of(tool) == SessionAuto(tool))
    #expect(SessionAuto.of(.app(bundle: "", team: nil)) == nil)
    #expect(SessionAuto.of(nil) == nil)
  }

  @Test("can never be made for an app on the hidden list, and one made before it was hidden is dead while it is")
  func hiddenApps() {
    var table = GrantTable()
    let vault = GrantTarget.app(bundle: "com.1password.1password", team: "2BUA8C4S2C")
    let kept = table.allow(vault, for: home, name: "1Password", now: now, hidden: hidden)
    #expect(!kept)
    #expect(table.grants.isEmpty)
    table.allow(vault, for: home, name: "1Password", now: now, hidden: { _ in false })
    #expect(!table.covers(vault, for: home, hidden: hidden))
    #expect(SessionGate.decide(paused: false, askFirst: true, target: vault, kos: home, grants: table, hidden: hidden) == .ask)
  }

  @Test("removing a grant ends the session that started on it, at once; pausing ends any")
  func shutOff() {
    #expect(ShutOff.ends(sessionOn: figma, of: home, removed: figma, from: home))
    #expect(ShutOff.ends(sessionOn: figma, of: home, removed: nil, from: home))
    #expect(ShutOff.ends(sessionOn: .screen, of: home, removed: nil, from: nil))
    // Another grant's removal, another KOS's, and a session the owner allowed only this time, are not it.
    #expect(!ShutOff.ends(sessionOn: figma, of: home, removed: .screen, from: home))
    #expect(!ShutOff.ends(sessionOn: figma, of: home, removed: figma, from: work))
    #expect(!ShutOff.ends(sessionOn: figma, of: home, removed: nil, from: work))
    #expect(!ShutOff.ends(sessionOn: nil, of: home, removed: figma, from: home))
    #expect(!ShutOff.ends(sessionOn: nil, of: nil, removed: nil, from: nil))
    #expect(ShutOff.ends(pausing: true))
    #expect(!ShutOff.ends(pausing: false))
  }

  @Test("decide how a session begins: paused refuses, the KOS's own approvals pass it on, a grant starts it, else the owner is asked")
  func gate() {
    #expect(SessionGate.decide(paused: false, askFirst: true, target: figma, kos: home, grants: GrantTable(), hidden: hidden) == .ask)
    #expect(SessionGate.decide(paused: false, askFirst: false, target: figma, kos: home, grants: GrantTable(), hidden: hidden) == .byKOS)
    let one = table(figma)
    #expect(SessionGate.decide(paused: false, askFirst: true, target: figma, kos: home, grants: one, hidden: hidden) == .granted(by: figma))
    // An app's grant is never the screen's; the screen's covers a window on it, and never a hidden app's.
    #expect(SessionGate.decide(paused: false, askFirst: true, target: .screen, kos: home, grants: one, hidden: hidden) == .ask)
    let whole = table(.screen)
    #expect(SessionGate.decide(paused: false, askFirst: true, target: figma, kos: home, grants: whole, hidden: hidden) == .granted(by: .screen))
    #expect(SessionGate.decide(paused: false, askFirst: true, target: .app(bundle: "com.1password.1password", team: "2BUA8C4S2C"), kos: home, grants: whole, hidden: hidden) == .ask)
  }

  @Test("paused always wins: over a grant, over the KOS's approvals, and when it comes as a granted start is on its way")
  func pausedWins() {
    let one = table(figma, .screen)
    // Decided when the start arrives: a grant would start it.
    #expect(SessionGate.decide(paused: false, askFirst: true, target: figma, kos: home, grants: one, hidden: hidden) == .granted(by: figma))
    // The owner pauses while the windows are being read; decided again as the session is about to be given.
    #expect(SessionGate.decide(paused: true, askFirst: true, target: figma, kos: home, grants: one, hidden: hidden) == .refused)
    #expect(SessionGate.decide(paused: true, askFirst: false, target: figma, kos: home, grants: one, hidden: hidden) == .refused)
    #expect(SessionGate.decide(paused: true, askFirst: true, afterStop: true, target: .screen, kos: home, grants: one, hidden: hidden) == .refused)
  }

  @Test("after the owner's Stop the next start asks once, unless they typed to that KOS here since")
  func afterStop() {
    let one = table(figma)
    #expect(SessionGate.decide(paused: false, askFirst: true, afterStop: true, target: figma, kos: home, grants: one, hidden: hidden) == .ask)
    // Starts left to the KOS's own approvals are gated there, as they were.
    #expect(SessionGate.decide(paused: false, askFirst: false, afterStop: true, target: figma, kos: home, grants: one, hidden: hidden) == .byKOS)
    var stops = Stops()
    let none = stops.asks(home, ownMessageAt: nil)
    #expect(!none)
    stops.stopped(home, now: now)
    // Another KOS's start is not this Stop's.
    let other = stops.asks(work, ownMessageAt: nil)
    #expect(!other)
    // Asked, and the owner says No or lets it lapse: the Stop stands, and the next start asks again.
    let first = stops.asks(home, ownMessageAt: nil)
    let second = stops.asks(home, ownMessageAt: nil)
    #expect(first && second)
    // Allowed: that ends it.
    stops.allowed(home)
    let after = stops.asks(home, ownMessageAt: nil)
    #expect(!after)
    // Words typed before the Stop, or at its moment, do not lift it; words after do, for good.
    stops.stopped(home, now: now)
    let before = stops.asks(home, ownMessageAt: now.addingTimeInterval(-3))
    let same = stops.asks(home, ownMessageAt: now)
    #expect(before && same)
    let said = stops.asks(home, ownMessageAt: now.addingTimeInterval(2))
    let again = stops.asks(home, ownMessageAt: nil)
    #expect(!said && !again)
    stops.stopped(home, now: now)
    stops.forget(kos: home)
    let forgotten = stops.asks(home, ownMessageAt: nil)
    #expect(!forgotten)
  }

  @Test("Stop from the menu or the key ends whatever is live, an idle session of the window's own chat too")
  func stopReach() {
    // Between turns, the window's own chat's session still live: it ends.
    #expect(ShutOff.stop(sessionLive: true, sessionIsChats: true, chatBusy: false) == (true, false))
    // Its turn running: ending the session tells the turn; no second word needed.
    #expect(ShutOff.stop(sessionLive: true, sessionIsChats: true, chatBusy: true) == (true, false))
    // Another chat's session, with a turn of the window's chat running: both stop.
    #expect(ShutOff.stop(sessionLive: true, sessionIsChats: false, chatBusy: true) == (true, true))
    #expect(ShutOff.stop(sessionLive: false, sessionIsChats: false, chatBusy: true) == (false, true))
    #expect(ShutOff.stop(sessionLive: false, sessionIsChats: false, chatBusy: false) == (false, false))
  }

  @Test("an app that is not running is started unasked only on its own grant, never the screen's")
  func starting() {
    let whole = table(.screen)
    #expect(!SessionGate.mayStart(figma, for: home, approved: false, grants: whole, hidden: hidden))
    #expect(SessionGate.mayStart(figma, for: home, approved: true, grants: whole, hidden: hidden))
    #expect(SessionGate.mayStart(figma, for: home, approved: false, grants: table(figma), hidden: hidden))
    #expect(!SessionGate.mayStart(figma, for: work, approved: false, grants: table(figma), hidden: hidden))
    // A hidden app is never started, approved or not; nor is something that is no app.
    #expect(!SessionGate.mayStart(.app(bundle: "com.1password.1password", team: "2BUA8C4S2C"), for: home, approved: true, grants: whole, hidden: hidden))
    #expect(!SessionGate.mayStart(.screen, for: home, approved: true, grants: whole, hidden: hidden))
    // An unsigned app has no grant to start on: it is started only when the owner approved the step.
    #expect(!SessionGate.mayStart(.app(bundle: "dev.local.tool", team: nil), for: home, approved: false, grants: whole, hidden: hidden))
    #expect(SessionGate.mayStart(.app(bundle: "dev.local.tool", team: nil), for: home, approved: true, grants: whole, hidden: hidden))
  }

  @Test("are kept with the pause and the stop key where only KOS for Mac writes; what cannot be read is no grant, and paused")
  func kept() throws {
    var rules = OwnerRules()
    rules.grants = table(figma, .screen)
    rules.stopKey = .period
    let back = OwnerRules.read(rules.kept())
    #expect(back == rules)
    // Never kept, on a Mac paired with nothing: the start.
    #expect(OwnerRules.read(nil) == OwnerRules())
    // Missing on a paired Mac: it was kept from the first pairing, so it was taken away. Paused, nothing granted.
    let missing = OwnerRules.read(nil, paired: true)
    #expect(missing.paused)
    #expect(missing.grants.grants.isEmpty)
    #expect(OwnerRules.read(rules.kept(), paired: true) == rules)
    // Kept and unreadable, or not what KOS for Mac writes: nothing granted, and paused until the owner says.
    for junk in ["", "{", #"{"grants":"all","paused":false}"#, #"[1,2]"#] {
      let read = OwnerRules.read(Data(junk.utf8))
      #expect(read.grants.grants.isEmpty)
      #expect(read.paused)
    }
  }

  @Test("no call KOS can make carries a grant: a session's request names no answer to its own ask")
  func nothingFromKOS() throws {
    // Whatever KOS adds to session.begin, the request decodes to the same fields: nothing in it grants, and no method does.
    let sent = #"{"session":"s1","task":"t","requester":"r","minutes":15,"grant":"always","auto":{"screen":true},"always":true,"target":{"app":"TextEdit","grant":true}}"#
    let params = try JSONDecoder().decode(SessionBeginParams.self, from: Data(sent.utf8))
    #expect(params.target?.app == "TextEdit")
    #expect(!CallMethod.allCases.contains { $0.rawValue.contains("grant") })
  }

  @Test("say what was allowed as KOS hears it")
  func said() throws {
    let screen = try JSONSerialization.jsonObject(with: JSONEncoder().encode(SessionAuto(.screen))) as? [String: Any]
    #expect(screen?["screen"] as? Bool == true)
    #expect(screen?["app"] == nil)
    let app = try JSONSerialization.jsonObject(with: JSONEncoder().encode(SessionAuto(figma))) as? [String: Any]
    #expect(app?["app"] as? String == "com.figma.Desktop")
    #expect(app?["team"] == nil)
  }
}

@Suite("What a session is asked for")
struct AskedScopeTests {
  let textEdit = AppCandidate(name: "TextEdit", bundle: "com.apple.TextEdit")

  @Test("an app named is that app, whether or not it is open, and never the screen")
  func scoped() {
    // Open: its window.
    #expect(AskedScope.of(asked: "TextEdit", open: .one(textEdit), known: { .none }) == .window(textEdit))
    // Not running, or running with no window: still the app, brought up, never the whole Mac.
    #expect(AskedScope.of(asked: "TextEdit", open: .none, known: { .one(textEdit) }) == .app(textEdit))
    #expect(AskedScope.of(asked: "com.apple.TextEdit", open: .none, known: { .one(textEdit) }) == .app(textEdit))
    // A name nothing answers to, or two apps share, shares nothing: not the screen in its place.
    for scope in [AskedScope.of(asked: "Txt", open: .none, known: { .none }), AskedScope.of(asked: "Notes", open: .several, known: { .none }), AskedScope.of(asked: "Notes", open: .none, known: { .several })] {
      guard case .refused(let error) = scope else {
        Issue.record("widened or guessed: \(scope)")
        continue
      }
      #expect(error.code == .badRequest)
    }
    // An app that brought up no window is said so.
    #expect(AskedScope.noWindow.code == .target)
  }

  @Test("a picked window that has gone is not the screen: the screen is given only when the screen was picked")
  func given() {
    #expect(AskedScope.given(picked: "42", screenChoice: "screen", windowThere: true) == .window)
    #expect(AskedScope.given(picked: "screen", screenChoice: "screen", windowThere: false) == .screen)
    for gone in ["42", AskedScope.appChoice, ""] {
      guard case .refused(let error) = AskedScope.given(picked: gone, screenChoice: "screen", windowThere: false) else {
        Issue.record("widened to the screen for \(gone)")
        continue
      }
      #expect(error.code == .target)
    }
  }

  @Test("the whole screen is what is asked for only when no app is named")
  func screen() {
    #expect(AskedScope.of(asked: nil, open: .none, known: { .one(textEdit) }) == .screen)
    #expect(AskedScope.of(asked: "  ", open: .none, known: { .one(textEdit) }) == .screen)
  }

  @Test("an app that is not running starts on its own grant, never on the screen's")
  func starting() {
    let hidden: (String) -> Bool = { _ in false }
    let app = GrantTarget.app(bundle: "com.apple.TextEdit", team: GrantTarget.appleSigner)
    var whole = GrantTable()
    whole.allow(.screen, for: "k", name: "", now: Date(timeIntervalSince1970: 0), hidden: hidden)
    // Running with a window, the screen's grant covers it; to be started, the owner is asked for the app.
    #expect(SessionGate.decide(paused: false, askFirst: true, target: app, kos: "k", grants: whole, hidden: hidden) == .granted(by: .screen))
    #expect(SessionGate.decide(paused: false, askFirst: true, startsApp: true, target: app, kos: "k", grants: whole, hidden: hidden) == .ask)
    var own = GrantTable()
    own.allow(app, for: "k", name: "TextEdit", now: Date(timeIntervalSince1970: 0), hidden: hidden)
    #expect(SessionGate.decide(paused: false, askFirst: true, startsApp: true, target: app, kos: "k", grants: own, hidden: hidden) == .granted(by: app))
  }
}

@Suite("The owner typing")
struct OwnerTypingTests {
  let now = Date(timeIntervalSince1970: 1_700_000_000)

  @Test("holds KOS's keys until their hands have been off the keyboard a second")
  func waits() {
    #expect(OwnerTyping.wait(lastKey: nil, now: now) == 0)
    #expect(OwnerTyping.wait(lastKey: now, now: now) == OwnerTyping.quiet)
    #expect(OwnerTyping.wait(lastKey: now.addingTimeInterval(-0.4), now: now) > 0.5)
    #expect(OwnerTyping.wait(lastKey: now.addingTimeInterval(-1), now: now) == 0)
    #expect(OwnerTyping.wait(lastKey: now.addingTimeInterval(-30), now: now) == 0)
  }
}
