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
  func redialNow()
  func stop()
}

extension Connection: ProvingLine {}

/// A KOS at another address, as its owner typed it: the same pairing, kept once the KOS there proves the key kept at
/// pairing, else the old address stays.
@MainActor
public enum AddressMove {
  /// Tries `text` for the pairing `id` on `trial`, a line of its own, and keeps the moved pairing with `keep`. Why it
  /// was not taken, the trial stopped and `old`, the line there is, back on; nil once it is, the trial then that KOS's
  /// line. `inUse`: a session of that KOS's runs, which a change of line would end.
  public static func refused(
    _ id: String, to text: String, on trial: any ProvingLine, old: () -> (any ProvingLine)?, inUse: () -> Bool = { false },
    in paired: () -> [Pairing], keep: ([Pairing]) throws -> Void
  ) async -> String? {
    let why = await tried(id, to: text, on: trial, inUse: inUse, in: paired, keep: keep)
    if why != nil {
      trial.onStatus = nil
      trial.stop()
      // KOS lets one line of a device's go for another, and may say so to the old one only later. One the owner
      // disconnected stays so.
      if let old = old(), old.status != .disconnected, trial.reached || !old.status.isConnected { old.redialNow() }
    }
    return why
  }

  private static func tried(
    _ id: String, to text: String, on trial: any ProvingLine, inUse: () -> Bool, in paired: () -> [Pairing],
    keep: ([Pairing]) throws -> Void
  ) async -> String? {
    let using = "KOS is using this device. Stop it first."
    if inUse() { return using }
    do {
      let list = paired()
      let moved = try Pairings.moving(id, to: text, in: list)
      if let why = await trial.start(proving: moved).refuses(try moved.kosAddress()) { return why }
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
