import DeviceCore
import Foundation
import Testing

@testable import DeviceLink

@MainActor
@Suite("A KOS at another address")
struct AddressMoveTests {
  /// A line whose trial ends as it is told, after what happens meanwhile.
  private final class Trial: ProvingLine {
    var onStatus: ((Connection.Status) -> Void)? = { _ in }
    var ends: Connection.Status = .connected(name: "Studio")
    var meanwhile: () -> Void = {}
    private(set) var tried: [String] = []
    private(set) var stopped = false
    func start(proving pairing: Pairing) async -> Connection.Status {
      tried.append(pairing.address)
      meanwhile()
      return ends
    }
    func stop() { stopped = true }
  }

  private nonisolated static func pairing(_ id: String, _ address: String) -> Pairing {
    Pairing(deviceId: id, address: address, hostKey: "k", deviceKey: Data(), name: "Studio")
  }

  private final class Kept {
    var list = [AddressMoveTests.pairing("d1", "https://one.example"), AddressMoveTests.pairing("d2", "https://two.example")]
    var refuses = false
  }

  private func move(_ kept: Kept, to text: String = "https://new.example", inUse: Bool = false, on trial: Trial) async -> String? {
    await AddressMove.refused("d1", to: text, inUse: inUse, on: trial, in: { kept.list }) { next in
      if kept.refuses { throw DeviceError(.internal, "The Keychain said no.") }
      kept.list = next
    }
  }

  @Test func isKeptOnceProved() async {
    let (kept, trial) = (Kept(), Trial())
    #expect(await move(kept, on: trial) == nil)
    #expect(kept.list.map(\.address) == ["https://new.example", "https://two.example"])
    #expect(trial.tried == ["https://new.example"] && !trial.stopped && trial.onStatus != nil)
  }

  @Test func staysWhereItWasWithTheReasonElse() async {
    let cases: [(String, Bool, (Kept, Trial) -> Void)] = [
      ("new.example answers, but KOS is not there.", false, { $1.ends = .notThere }),
      ("KOS is using this device. Stop it first.", true, { _, _ in }),
      // Lost to another change of the same pairing, or to its unpairing.
      ("Your pairings changed meanwhile. Try again.", false, { kept, trial in trial.meanwhile = { kept.list[0] = Self.pairing("d1", "https://other.example") } }),
      ("Your pairings changed meanwhile. Try again.", false, { kept, trial in trial.meanwhile = { kept.list.removeFirst() } }),
      ("The Keychain said no.", false, { kept, _ in kept.refuses = true }),
    ]
    for (why, inUse, given) in cases {
      let (kept, trial) = (Kept(), Trial())
      given(kept, trial)
      #expect(await move(kept, inUse: inUse, on: trial) == why)
      #expect(!kept.list.contains { $0.address == "https://new.example" })
      #expect(trial.stopped && trial.onStatus == nil)
      if inUse { #expect(trial.tried.isEmpty) }
    }
  }
}
