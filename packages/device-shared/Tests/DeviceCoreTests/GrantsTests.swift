import Foundation
import Testing

@testable import DeviceCore

@Suite("Standing grants")
struct GrantsTests {
  let now = Date(timeIntervalSince1970: 1_700_000_000)
  let hidden: (String) -> Bool = { $0 == "com.1password.1password" }
  let textEdit = GrantTarget.app(bundle: "com.apple.TextEdit", team: "APPLE")

  @Test("cover exactly the target the owner allowed")
  func exact() {
    var table = GrantTable()
    #expect(!table.covers(textEdit, hidden: hidden))
    let did1 = table.allow(textEdit, name: "TextEdit", now: now, hidden: hidden)
    #expect(did1)
    #expect(table.covers(textEdit, hidden: hidden))
    // One app's grant is not the screen's, nor another app's.
    #expect(!table.covers(.screen, hidden: hidden))
    #expect(!table.covers(.app(bundle: "com.apple.Preview", team: "APPLE"), hidden: hidden))
    // The whole screen is a grant of its own, and covers no app's one-window session by itself.
    let did2 = table.allow(.screen, name: "", now: now, hidden: hidden)
    #expect(did2)
    #expect(table.covers(.screen, hidden: hidden))
    #expect(!table.covers(.app(bundle: "com.apple.Preview", team: "APPLE"), hidden: hidden))
  }

  @Test("are not inherited by an app that takes the name, or the bundle id under another signer")
  func identity() {
    var table = GrantTable()
    table.allow(textEdit, name: "TextEdit", now: now, hidden: hidden)
    // The name is only what the list shows.
    #expect(!table.covers(.app(bundle: "com.evil.TextEdit", team: "EVIL"), hidden: hidden))
    // The same bundle id, signed by someone else, or by no one.
    #expect(!table.covers(.app(bundle: "com.apple.TextEdit", team: "EVIL"), hidden: hidden))
    #expect(!table.covers(.app(bundle: "com.apple.TextEdit", team: nil), hidden: hidden))
    // And one allowed unsigned does not cover a signed app of that id, or the other way.
    var unsigned = GrantTable()
    unsigned.allow(.app(bundle: "dev.local.tool", team: nil), name: "Tool", now: now, hidden: hidden)
    #expect(unsigned.covers(.app(bundle: "dev.local.tool", team: nil), hidden: hidden))
    #expect(!unsigned.covers(.app(bundle: "dev.local.tool", team: "X"), hidden: hidden))
  }

  @Test("can never be made for an app on the hidden list, and one made before it was hidden is dead while it is")
  func hiddenApps() {
    var table = GrantTable()
    let vault = GrantTarget.app(bundle: "com.1password.1password", team: "AGILE")
    let did3 = table.allow(vault, name: "1Password", now: now, hidden: hidden)
    #expect(!did3)
    #expect(table.grants.isEmpty)
    let did4 = table.allow(vault, name: "1Password", now: now, hidden: { _ in false })
    #expect(did4)
    #expect(!table.covers(vault, hidden: hidden))
    #expect(SessionGate.decide(paused: false, askFirst: true, target: vault, grants: table, hidden: hidden) == .ask)
    // An app with no bundle id is no target.
    let did5 = table.allow(.app(bundle: "", team: nil), name: "?", now: now, hidden: hidden)
    #expect(!did5)
  }

  @Test("are removed one at a time or all at once")
  func removed() {
    var table = GrantTable()
    table.allow(textEdit, name: "TextEdit", now: now, hidden: hidden)
    table.allow(.screen, name: "", now: now, hidden: hidden)
    table.allow(textEdit, name: "TextEdit", now: now.addingTimeInterval(5), hidden: hidden)
    #expect(table.grants.count == 2)
    let did6 = table.remove(textEdit)
    #expect(did6)
    let did7 = table.remove(textEdit)
    #expect(!did7)
    #expect(!table.covers(textEdit, hidden: hidden))
    table.removeAll()
    #expect(table.grants.isEmpty)
  }

  @Test("removing a grant ends the session that started on it, at once; pausing ends any")
  func shutOff() {
    #expect(ShutOff.ends(sessionOn: textEdit, removed: textEdit))
    #expect(ShutOff.ends(sessionOn: textEdit, removed: nil))
    #expect(ShutOff.ends(sessionOn: .screen, removed: nil))
    // Another grant's removal, and a session the owner allowed only this time, are not it.
    #expect(!ShutOff.ends(sessionOn: textEdit, removed: .screen))
    #expect(!ShutOff.ends(sessionOn: nil, removed: textEdit))
    #expect(!ShutOff.ends(sessionOn: nil, removed: nil))
    #expect(ShutOff.ends(pausing: true))
    #expect(!ShutOff.ends(pausing: false))
  }

  @Test("survive being stored, and nothing else is read as one")
  func stored() throws {
    var table = GrantTable()
    table.allow(textEdit, name: "TextEdit", now: now, hidden: hidden)
    table.allow(.screen, name: "", now: now, hidden: hidden)
    let back = try JSONDecoder().decode(GrantTable.self, from: JSONEncoder().encode(table))
    #expect(back == table)
  }

  @Test("decide how a session begins: paused refuses, the KOS's own approvals pass it on, a grant starts it, else the owner is asked")
  func gate() {
    var table = GrantTable()
    #expect(SessionGate.decide(paused: false, askFirst: true, target: textEdit, grants: table, hidden: hidden) == .ask)
    #expect(SessionGate.decide(paused: false, askFirst: false, target: textEdit, grants: table, hidden: hidden) == .byKOS)
    table.allow(textEdit, name: "TextEdit", now: now, hidden: hidden)
    #expect(SessionGate.decide(paused: false, askFirst: true, target: textEdit, grants: table, hidden: hidden) == .granted(by: textEdit))
    // An app's grant is never the screen's; the screen's covers a window on it, and never a hidden app's.
    #expect(SessionGate.decide(paused: false, askFirst: true, target: .screen, grants: table, hidden: hidden) == .ask)
    var whole = GrantTable()
    whole.allow(.screen, name: "", now: now, hidden: hidden)
    #expect(SessionGate.decide(paused: false, askFirst: true, target: textEdit, grants: whole, hidden: hidden) == .granted(by: .screen))
    #expect(SessionGate.decide(paused: false, askFirst: true, target: .app(bundle: "com.1password.1password", team: "AGILE"), grants: whole, hidden: hidden) == .ask)
    // Paused, nothing starts: not by a grant, not by the KOS's approvals.
    #expect(SessionGate.decide(paused: true, askFirst: true, target: textEdit, grants: table, hidden: hidden) == .refused)
    #expect(SessionGate.decide(paused: true, askFirst: false, target: textEdit, grants: table, hidden: hidden) == .refused)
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
    let app = try JSONSerialization.jsonObject(with: JSONEncoder().encode(SessionAuto(textEdit))) as? [String: Any]
    #expect(app?["app"] as? String == "com.apple.TextEdit")
    #expect(app?["team"] == nil)
  }
}
