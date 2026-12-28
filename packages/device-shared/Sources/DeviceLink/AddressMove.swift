import DeviceCore

/// A line that can be tried at an address before it is anybody's: Connection, or a stand-in a test drives by hand.
@MainActor
public protocol ProvingLine: AnyObject {
  var onStatus: ((Connection.Status) -> Void)? { get set }
  /// Dials a pairing whose address may be wrong, and how that ended.
  func start(proving pairing: Pairing) async -> Connection.Status
  var status: Connection.Status { get }
  /// It got as far as KOS, which may then have put it in place of this device's other line.
  var reached: Bool { get }
  /// Its hello went, whoever answered: one that passed it on to KOS and turned the trial away says nothing of that.
  var greeted: Bool { get }
  /// Asked as the hello is about to go, after which KOS puts the device's other line out: no, and nothing is said.
  var mayGreet: (() -> Bool)? { get set }
  /// Dials again after another line of this device's may have taken its place, and once more should that one's hello
  /// have reached KOS after this one's.
  func backOn()
  /// Stays as it is, and dials once more should a given up trial's hello put it out yet.
  func onGuard()
  /// Its trial over and the line that KOS's now: it is told what changed since the hello, and answered what it called for.
  func adopt()
  /// Off until the owner connects it, its pairing kept.
  func hold(_ pairing: Pairing)
  /// Tells KOS this device is unpaired, then stops.
  func unpair(then done: @escaping () -> Void)
  func stop()
}

extension Connection: ProvingLine {}

/// A KOS at another address, as its owner typed it: the same pairing, kept once the KOS there proves the key kept at
/// pairing, else the old address stays.
@MainActor
public enum AddressMove {
  /// Tries `text` for the pairing `id` on `trial`, a line of its own, and keeps the moved pairing with `keep`. Why it
  /// was not taken, the trial stopped and `old`, the line there is, back on; nil once it is, the trial then that KOS's
  /// line for the caller to adopt. Disconnected meanwhile, it is held off at the new address; unpaired meanwhile, that
  /// KOS is told so on it. `inUse`: a session of that KOS's runs or is asked for, which a change of line would end.
  public static func refused(
    _ id: String, to text: String, on trial: any ProvingLine, old: () -> (any ProvingLine)?, inUse: @escaping () -> Bool = { false },
    in paired: () -> [Pairing], keep: ([Pairing]) throws -> Void
  ) async -> String? {
    let wasOff = old()?.status == .disconnected
    let why = await tried(id, to: text, on: trial, inUse: inUse, in: paired, keep: keep)
    trial.mayGreet = nil
    if why == nil {
      if !wasOff, old()?.status == .disconnected, let moved = paired().first(where: { $0.deviceId == id }) { trial.hold(moved) }
    } else {
      trial.onStatus = nil
      if trial.status.isConnected, !paired().contains(where: { $0.deviceId == id }) { trial.unpair {} } else { trial.stop() }
      // KOS lets one line of a device's go for another, and may say so to the old one only later. One the owner
      // disconnected stays so.
      if let old = old(), old.status != .disconnected {
        if trial.reached || !old.status.isConnected { old.backOn() } else if trial.greeted { old.onGuard() }
      }
    }
    return why
  }

  private static func tried(
    _ id: String, to text: String, on trial: any ProvingLine, inUse: @escaping () -> Bool, in paired: () -> [Pairing],
    keep: ([Pairing]) throws -> Void
  ) async -> String? {
    let using = "KOS is using this device. Stop it first."
    if inUse() { return using }
    do {
      let list = paired()
      let moved = try Pairings.moving(id, to: text, in: list)
      let address = try moved.kosAddress()
      trial.mayGreet = { !inUse() }
      let end = await trial.start(proving: moved)
      if end == .disconnected, inUse() { return using }
      if let why = end.refuses(address) { return why }
      // Paired again, moved or unpaired while this was tried: that stands.
      guard paired() == list else { return "Your pairings changed meanwhile. Try again." }
      // Nor one begun meanwhile.
      if inUse() { return using }
      try keep(Pairings.replacing(moved, in: list))
      return nil
    } catch {
      return (error as? DeviceError)?.message ?? error.localizedDescription
    }
  }
}
