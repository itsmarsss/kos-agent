import Testing

@testable import DeviceCore

@Suite("KOS for Mac's Keychain items")
struct AppKeychainTests {
  @Test("have one service for the plain app and another for each variant")
  func variants() {
    let plain = AppKeychain.service(for: nil)
    #expect(plain == "KOS Device")
    // A variant built to run beside the app keeps its pairings, vault key and grants under its own service.
    #expect(AppKeychain.service(for: "Test") == "KOS Device Test")
    #expect(AppKeychain.service(for: "Test") != plain)
    #expect(AppKeychain.service(for: "Test") != AppKeychain.service(for: "Test2"))
    // What bundle.sh would not take as a variant's name is no variant.
    for junk in ["", " ", "a b", "2x", "x/y", "tést"] { #expect(AppKeychain.service(for: junk) == plain, "\(junk)") }
    // The tests run as no variant.
    #expect(AppKeychain.service == plain)
  }

  @Test("each have an account of their own")
  func accounts() {
    #expect(Set(AppKeychain.Item.allCases.map(\.rawValue)).count == AppKeychain.Item.allCases.count)
    #expect(AppKeychain.Item.ownerRules.rawValue == "owner-rules")
    #expect(AppKeychain.Item.pairings.rawValue == "pairings")
  }
}
