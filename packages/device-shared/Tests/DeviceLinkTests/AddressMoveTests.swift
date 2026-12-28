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
    /// How long it takes; cancelled, it hangs up.
    var takes: Duration?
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
    private(set) var dialled: [String] = []
    func start(_ pairing: Pairing) {
      dialled.append(pairing.address)
      status = .connecting
    }
    func start(proving pairing: Pairing) async -> Connection.Status {
      tried.append(pairing.address)
      meanwhile()
      if let takes { try? await Task.sleep(for: takes) }
      if Task.isCancelled { status = .disconnected; return status }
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

  /// The lines of a device whose first KOS's address is changed while `meanwhile` is pressed, and what KOS had here.
  private func moved(from status: Connection.Status, proves: Connection.Status = .connected(name: "Studio"), _ meanwhile: @escaping (OwnLines<Trial>, Kept) -> Void) async
    -> (lines: OwnLines<Trial>, old: Trial, trial: Trial, kept: Kept, ended: [String])
  {
    let (lines, old, trial, kept) = (OwnLines<Trial>(), Trial(), Trial(), Kept())
    var ended: [String] = []
    lines.ends = { ended.append("\($0) \(old.held.count)") }
    lines.add(old, for: "d1")
    (old.status, trial.ends) = (status, proves)
    trial.meanwhile = { meanwhile(lines, kept) }
    _ = await lines.move(
      "d1", to: "https://new.example", on: trial, inUse: { kept.inUse }, in: { kept.list }, keep: { kept.list = $0 },
      taken: { #expect(!trial.adopted && lines["d1"] === trial) })
    return (lines, old, trial, kept, ended)
  }

  /// The last press in the wait counts: off, the proved address is kept and its line held; on, it is that KOS's line.
  @Test func theOwnersLastPressInTheWaitCounts() async {
    let presses: [(Connection.Status, String, Bool)] = [
      (.offline("KOS is not answering."), "", false), (.offline("KOS is not answering."), "d", true),
      (.offline("KOS is not answering."), "dc", false), (.offline("KOS is not answering."), "dcd", true),
      // One that was off before its address was typed is connected at the new one, unless put off again.
      (.disconnected, "", false), (.disconnected, "c", false), (.disconnected, "cd", true),
    ]
    for (status, pressed, off) in presses {
      let it = await moved(from: status) { lines, kept in
        for press in pressed { if press == "d" { lines.disconnect(kept.list[0]) } else { lines.connect(kept.list[0]) } }
      }
      #expect(it.kept.list[0].address == "https://new.example" && it.lines["d1"] === it.trial, "\(pressed)")
      #expect(it.trial.held == (off ? ["https://new.example"] : []) && it.trial.adopted && !it.trial.stopped && it.old.stopped, "\(pressed)")
    }
    // Not proved, the old line stays off as it was put, or is dialled again.
    let stays = await moved(from: .connected(name: "Studio"), proves: .notThere) { $0.disconnect($1.list[0]) }
    #expect(stays.old.redialled == 0 && stays.old.guarded == 0 && stays.trial.stopped && stays.lines["d1"] === stays.old)
    #expect(!stays.trial.adopted && stays.kept.list[0].address == "https://one.example")
    // What it had here ended before its line was hung up.
    #expect(stays.ended == ["d1 0"] && stays.old.held.count == 1)
  }

  /// Disconnect ends what that KOS has here with its line down too; Connect dials only one that is off.
  @Test func disconnectConnectAndUnpairAreTheirKOSsAlone() {
    let (lines, one, two, kept) = (OwnLines<Trial>(), Trial(), Trial(), Kept())
    var ended: [String] = []
    lines.ends = { ended.append($0) }
    lines.add(one, for: "d1")
    lines.add(two, for: "d2")
    one.status = .offline("KOS is not answering.")
    lines.connect(kept.list[0])
    #expect(one.dialled.isEmpty)
    lines.disconnect(kept.list[0])
    #expect(ended == ["d1"] && one.status == .disconnected && two.held.isEmpty)
    lines.connect(kept.list[0])
    #expect(one.dialled == ["https://one.example"])
    lines.unpair("d1")
    #expect(ended == ["d1", "d1"] && one.unpaired && lines["d1"] == nil && lines["d2"] === two && !two.unpaired)
  }

  /// The form goes with the card of a KOS unpaired from it: the trial goes on, so that KOS hears it. Cancel ends it.
  @Test func unpairingFromTheCardIsNoCancel() async {
    for unpairs in [true, false] {
      let (kept, trial) = (Kept(), Trial())
      trial.takes = .milliseconds(300)
      let form = Task { await move(kept, on: trial) }
      while trial.tried.isEmpty { await Task.yield() }
      if unpairs { kept.list.removeFirst() }
      form.cancel()
      #expect(await form.value != nil)
      #expect(trial.unpaired == unpairs && trial.stopped != unpairs)
      #expect(!kept.list.contains { $0.address == "https://new.example" })
    }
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
