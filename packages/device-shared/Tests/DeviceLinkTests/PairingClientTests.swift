import DeviceCore
import Foundation
import Testing

@testable import DeviceLink

@Suite("A pairing refused")
struct PairingClientTests {
  /// Whoever answers writes the reason: it could be the code sent to it, or lines made to look like the app's own.
  @Test func theServersWordsAreTheOwnersAndNotTheLogs() {
    let refused = PairingClient.refusal(500, Data(#"{"error":"K7QX-M2PA\n12:00:00 [pairing] paired"}"#.utf8))
    #expect(refused.message == "KOS did not pair: K7QX-M2PA\n12:00:00 [pairing] paired.")
    #expect(refused.logged == "KOS did not pair: status 500.")
  }

  @Test func theAppsOwnReasonIsLoggedAsItIsSaid() {
    #expect(PairingClient.refusal(502, Data("<html>".utf8)).message == "KOS did not pair: status 502.")
    for status in [403, 429, 502] {
      let refused = PairingClient.refusal(status, Data())
      #expect(refused.logged == refused.message)
    }
  }
}
