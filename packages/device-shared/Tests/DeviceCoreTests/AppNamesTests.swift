import Testing

@testable import DeviceCore

@Suite("Which app a name means")
struct AppNamesTests {
  let apps = [
    AppCandidate(name: "TextEdit", bundle: "com.apple.TextEdit"),
    AppCandidate(name: "Preview", bundle: "com.apple.Preview"),
    AppCandidate(name: "Notes", bundle: "com.apple.Notes"),
    AppCandidate(name: "Notes", bundle: "com.example.notes"),
  ]

  @Test("is the app with that name as the Mac shows it, or that bundle id, case aside")
  func exact() {
    #expect(AppNames.pick("textedit", from: apps) == .one(apps[0]))
    #expect(AppNames.pick(" TextEdit.app ", from: apps) == .one(apps[0]))
    #expect(AppNames.pick("com.apple.preview", from: apps) == .one(apps[1]))
    #expect(AppNames.pick("com.example.notes", from: apps) == .one(apps[3]))
  }

  @Test("is never a guess: no part of a name, no name two apps share")
  func neverGuessed() {
    #expect(AppNames.pick("Text", from: apps) == .none)
    #expect(AppNames.pick("Edit", from: apps) == .none)
    #expect(AppNames.pick("", from: apps) == .none)
    #expect(AppNames.pick(String(repeating: "a", count: 201), from: apps) == .none)
    #expect(AppNames.pick("Notes", from: apps) == .several)
  }

  @Test("counts one app found running and installed as one")
  func once() {
    #expect(AppNames.pick("Preview", from: apps + [AppCandidate(name: "Preview", bundle: "com.apple.Preview")]) == .one(apps[1]))
  }
}
