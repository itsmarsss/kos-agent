import Foundation
import Testing
@testable import DeviceCore

private func pairing(_ id: String, _ address: String) -> Pairing {
  Pairing(deviceId: id, address: address, hostKey: "k", deviceKey: Data(), name: "Studio")
}

@Suite("Pairings")
struct PairingTests {
  @Test func anotherKOSIsAddedAfterTheRest() {
    let home = pairing("d1", "http://127.0.0.1:4317")
    let work = pairing("d2", "https://kos.work.ts.net")
    #expect(Pairings.adding(work, to: [home]) == [home, work])
    #expect(Pairings.replaced(by: work, in: [home]).isEmpty)
  }

  @Test func pairingAgainWithAKOSReplacesItInPlace() {
    let home = pairing("d1", "http://127.0.0.1:4317")
    let work = pairing("d2", "https://kos.work.ts.net")
    // The same KOS however its address was typed: a new device id, the old line's place.
    let again = pairing("d3", "http://127.0.0.1:4317/")
    #expect(Pairings.adding(again, to: [home, work]) == [again, work])
    #expect(Pairings.replaced(by: again, in: [home, work]) == [home])
  }

  /// What answers at an address may be another KOS, or no KOS of the owner's: it does not take up their trust.
  @Test func onlyTheSameKeyKeepsSessionsUnasked() {
    func kos(_ id: String, _ key: String) -> Pairing {
      Pairing(deviceId: id, address: "http://127.0.0.1:4317", hostKey: key, deviceKey: Data(), name: "Studio")
    }
    #expect(Pairings.asksFirst(kos("d3", "k"), replacing: [], asks: { _ in false }))
    #expect(!Pairings.asksFirst(kos("d3", "k"), replacing: [kos("d1", "k")], asks: { _ in false }))
    #expect(Pairings.asksFirst(kos("d3", "k"), replacing: [kos("d1", "k")], asks: { _ in true }))
    #expect(Pairings.asksFirst(kos("d3", "other"), replacing: [kos("d1", "k")], asks: { _ in false }))
    // The same device id is no proof either, nor is a key that is not known.
    #expect(Pairings.asksFirst(kos("d1", "other"), replacing: [kos("d1", "k")], asks: { _ in false }))
    #expect(Pairings.asksFirst(kos("d3", ""), replacing: [kos("d1", "")], asks: { _ in false }))
    // Two in one: any that asks, asks.
    #expect(Pairings.asksFirst(kos("d3", "k"), replacing: [kos("d1", "k"), kos("d2", "k")], asks: { $0 == "d1" }))
  }

  @Test func onePairingMatchingTwoLeavesOneLine() {
    let home = pairing("d1", "http://127.0.0.1:4317")
    let work = pairing("d2", "https://kos.work.ts.net")
    let moved = pairing("d2", "http://127.0.0.1:4317")
    #expect(Pairings.adding(moved, to: [home, work]) == [moved])
  }

  @Test func unpairingRemovesOnlyThatKOS() {
    let home = pairing("d1", "http://127.0.0.1:4317")
    let work = pairing("d2", "https://kos.work.ts.net")
    #expect(Pairings.removing("d1", from: [home, work]) == [work])
  }

  @Test func aKOSAtAnotherAddressIsTheSamePairing() throws {
    let home = pairing("d1", "https://kos.example.ts.net")
    let work = pairing("d2", "https://kos.work.ts.net")
    let moved = try Pairings.moving("d1", to: "kos.example.ts.net:4317", in: [home, work])
    #expect((moved.deviceId, moved.hostKey, moved.deviceKey, moved.name) == (home.deviceId, home.hostKey, home.deviceKey, home.name))
    #expect(moved.address == "http://kos.example.ts.net:4317")
    #expect(Pairings.replacing(moved, in: [home, work]) == [moved, work])
  }

  @Test func whatIsNoMoveIsRefused() {
    let home = pairing("d1", "https://kos.example.ts.net")
    let work = pairing("d2", "https://kos.work.ts.net")
    for text in ["https://KOS.example.ts.net/", "https://kos.work.ts.net", "http://example.com", "", "kos-device://pair?url=https://a.example&code=K7QX-M2PA"] {
      #expect(throws: DeviceError.self, "\(text)") { try Pairings.moving("d1", to: text, in: [home, work]) }
    }
    #expect(throws: DeviceError.self) { try Pairings.moving("d9", to: "https://a.example", in: [home, work]) }
  }

  @Test func theLocalNetworksCertificateIsHeldToThereAlone() throws {
    let lan = Pairing(deviceId: "d1", address: "https://192.168.1.20:4319", hostKey: "k", deviceKey: Data(), name: "iPhone", pin: "p")
    #expect(try Pairings.moving("d1", to: "https://192.168.1.31:4319", in: [lan]).pin == "p")
    let away = try Pairings.moving("d1", to: "https://kos.example.ts.net", in: [lan])
    #expect(away.pin == nil)
    // Held to again on the way back, after a relaunch too.
    let kept = try JSONDecoder().decode(Pairing.self, from: JSONEncoder().encode(away))
    #expect(try Pairings.moving("d1", to: "https://192.168.1.20:4319", in: [kept]) == lan)
  }
}
