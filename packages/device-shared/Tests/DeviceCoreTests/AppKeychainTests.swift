import Testing

@testable import DeviceCore

@Suite("KOS for Mac's Keychain items")
struct AppKeychainTests {
  @Test("are all under the one service, each with an account of its own")
  func oneService() {
    let queries = AppKeychain.Item.allCases.map(AppKeychain.query)
    // The pairings and the owner's rules are found under the same service: there is no second one to drift to.
    #expect(Set(queries.compactMap { $0["svce"] }) == [AppKeychain.service])
    #expect(AppKeychain.query(.pairings)["svce"] == AppKeychain.query(.ownerRules)["svce"])
    #expect(Set(queries.compactMap { $0["acct"] }).count == AppKeychain.Item.allCases.count)
    #expect(AppKeychain.query(.ownerRules)["acct"] == "owner-rules")
    #expect(AppKeychain.query(.pairings)["acct"] == "pairings")
  }
}
