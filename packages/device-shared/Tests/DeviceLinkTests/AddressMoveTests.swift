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
    var status: Connection.Status = .connecting
    private(set) var greeted = false
    var reached: Bool { greeted && ends.isConnected }
    private(set) var redialled = 0
    var mayGreet: (() -> Bool)?
    func backOn() { redialled += 1 }
    private(set) var guarded = 0
    func onGuard() { guarded += 1 }
    private(set) var adopted = false
    func adopt() { adopted = true }
    private(set) var held: [String] = []
    func hold(_ pairing: Pairing) {
      held.append(pairing.address)
      status = .disconnected
    }
    private(set) var unpaired = false
    func unpair(then done: @escaping () -> Void) {
      unpaired = true
      done()
    }
    private(set) var tried: [String] = []
    private(set) var stopped = false
    func start(proving pairing: Pairing) async -> Connection.Status {
      tried.append(pairing.address)
      meanwhile()
      greeted = mayGreet?() != false
      status = greeted ? ends : .disconnected
      return status
    }
    func stop() { stopped = true }
  }

  private nonisolated static func pairing(_ id: String, _ address: String) -> Pairing {
    Pairing(deviceId: id, address: address, hostKey: "k", deviceKey: Data(), name: "Studio")
  }

  private final class Kept {
    var list = [AddressMoveTests.pairing("d1", "https://one.example"), AddressMoveTests.pairing("d2", "https://two.example")]
    var refuses = false
    /// A session of that KOS's runs.
    var inUse = false
  }

  private func move(_ kept: Kept, to text: String = "https://new.example", on trial: Trial, old: Trial? = nil) async -> String? {
    await AddressMove.refused("d1", to: text, on: trial, old: { old }, inUse: { kept.inUse }, in: { kept.list }) { next in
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
    let cases: [(String, (Kept, Trial) -> Void)] = [
      ("new.example answers, but KOS is not there.", { $1.ends = .notThere }),
      ("KOS is using this device. Stop it first.", { kept, _ in kept.inUse = true }),
      // One begun while it was tried: stopped before its hello, which would have ended the session.
      ("KOS is using this device. Stop it first.", { kept, trial in trial.meanwhile = { kept.inUse = true } }),
      // Lost to another change of the same pairing, or to its unpairing.
      ("Your pairings changed meanwhile. Try again.", { kept, trial in trial.meanwhile = { kept.list[0] = Self.pairing("d1", "https://other.example") } }),
      ("Your pairings changed meanwhile. Try again.", { kept, trial in trial.meanwhile = { kept.list.removeFirst() } }),
      ("The Keychain said no.", { kept, _ in kept.refuses = true }),
    ]
    for (why, given) in cases {
      let (kept, trial) = (Kept(), Trial())
      given(kept, trial)
      #expect(await move(kept, on: trial) == why)
      #expect(!kept.list.contains { $0.address == "https://new.example" })
      #expect((trial.stopped || trial.unpaired) && trial.onStatus == nil)
    }
  }

  @Test func aSessionBegunMeanwhileKeepsTheOldLineAsItWas() async {
    let (kept, trial, old) = (Kept(), Trial(), Trial())
    trial.meanwhile = { kept.inUse = true }
    old.status = .connected(name: "Studio")
    #expect(await move(kept, on: trial, old: old) == "KOS is using this device. Stop it first.")
    #expect(!trial.reached)
    #expect(old.redialled == 0 && !old.stopped)
  }

  /// Disconnect in the wait wins: the address is kept, proved as it is, and the line stays off until Connect.
  @Test func disconnectedMeanwhileTheNewAddressIsKeptAndHeld() async {
    let (kept, trial, old) = (Kept(), Trial(), Trial())
    old.status = .offline("KOS is not answering.")
    trial.meanwhile = { old.hold(kept.list[0]) }
    #expect(await move(kept, on: trial, old: old) == nil)
    #expect(kept.list[0].address == "https://new.example" && trial.held == ["https://new.example"] && !trial.stopped)
    // Not proved, the old line stays off too.
    let (stays, refused, off) = (Kept(), Trial(), Trial())
    (refused.ends, off.status) = (.notThere, .connected(name: "Studio"))
    refused.meanwhile = { off.hold(stays.list[0]) }
    #expect(await move(stays, on: refused, old: off) != nil)
    #expect(off.redialled == 0 && off.guarded == 0 && refused.stopped)
    // One that was off before the owner typed its address is connected at the new one, as it always was.
    let (again, wakes, asleep) = (Kept(), Trial(), Trial())
    asleep.status = .disconnected
    #expect(await move(again, on: wakes, old: asleep) == nil)
    #expect(wakes.held.isEmpty)
  }

  /// Unpaired in the wait, it stays so, and the KOS that let the trial in hears it on the trial's own line.
  @Test func unpairedMeanwhileKOSIsToldOnTheTrial() async {
    let (kept, trial) = (Kept(), Trial())
    trial.meanwhile = { kept.list.removeFirst() }
    #expect(await move(kept, on: trial) != nil)
    #expect(trial.unpaired && kept.list.map(\.deviceId) == ["d2"])
    let (stays, moved) = (Kept(), Trial())
    moved.meanwhile = { stays.list[0] = Self.pairing("d1", "https://other.example") }
    #expect(await move(stays, on: moved) != nil)
    #expect(!moved.unpaired && moved.stopped)
  }

  @Test func theOldLineIsBackOnOnceATrialGotAsFarAsKOS() async {
    // The old line still says connected: KOS tells it that it was put out only later.
    let cases: [(Connection.Status, Connection.Status, Int)] = [
      (.connected(name: "Studio"), .connected(name: "Studio"), 1), (.connected(name: "Studio"), .replaced, 1),
      (.untrusted, .connected(name: "Studio"), 0), (.untrusted, .offline("KOS is not answering."), 1),
      (.connected(name: "Studio"), .disconnected, 0),
    ]
    for (ends, stands, times) in cases {
      let (kept, trial, old) = (Kept(), Trial(), Trial())
      (kept.refuses, trial.ends, old.status) = (true, ends, stands)
      #expect(await move(kept, on: trial, old: old) != nil)
      #expect(old.redialled == times, "\(ends) \(stands)")
      // Not dialled, it may still be put out by a hello that was passed on: it is ready to come back.
      #expect(old.guarded == (times == 0 && stands != .disconnected ? 1 : 0), "\(ends) \(stands)")
      #expect(!old.stopped)
    }
  }
}
