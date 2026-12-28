import DeviceCore

/// A line that can be tried at an address before it is anybody's: Connection, or a stand-in a test drives by hand.
@MainActor
public protocol ProvingLine: AnyObject {
  var onStatus: ((Connection.Status) -> Void)? { get set }
  func start(_ pairing: Pairing)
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
  /// line for the caller to adopt. `heldOff`, their last press meanwhile a Disconnect: it is held off at the new
  /// address. Unpaired meanwhile, it goes on, though cancelled, until that KOS can be told so on it. `inUse`: a session of that KOS's runs or is asked for, which a change of line would end.
  public static func refused(
    _ id: String, to text: String, on trial: any ProvingLine, old: () -> (any ProvingLine)?, inUse: @escaping () -> Bool = { false },
    heldOff: () -> Bool = { false }, in paired: @escaping () -> [Pairing], keep: ([Pairing]) throws -> Void
  ) async -> String? {
    let why = await tried(id, to: text, on: trial, inUse: inUse, in: paired, keep: keep)
    trial.mayGreet = nil
    if why == nil {
      if heldOff(), let moved = paired().first(where: { $0.deviceId == id }) { trial.hold(moved) }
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
    _ id: String, to text: String, on trial: any ProvingLine, inUse: @escaping () -> Bool, in paired: @escaping () -> [Pairing],
    keep: ([Pairing]) throws -> Void
  ) async -> String? {
    let using = "KOS is using this device. Stop it first."
    if inUse() { return using }
    do {
      let list = paired()
      let moved = try Pairings.moving(id, to: text, in: list)
      let address = try moved.kosAddress()
      trial.mayGreet = { !inUse() }
      let there = { paired().contains { $0.deviceId == id } }
      let proving = Task { await trial.start(proving: moved) }
      let end = await withTaskCancellationHandler {
        await proving.value
      } onCancel: {
        // The form it was typed in goes with an unpaired KOS's card: that is no Cancel.
        Task { @MainActor in if there() { proving.cancel() } }
      }
      if Task.isCancelled, there() { return "Cancelled." }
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

/// The line to each KOS this device is paired with, and what their owner does with it: Disconnect, Connect, Unpair and
/// another address.
@MainActor
public final class OwnLines<Line: ProvingLine> {
  public private(set) var all: [String: Line] = [:]
  /// Ends what that KOS has under way or asks for here, before its line is let go.
  private let ends: (String) -> Void
  /// The KOS whose new address is being tried, and whether the owner's last press on it since was Disconnect.
  private var tried: [String: Bool] = [:]

  public init(ends: @escaping (String) -> Void) { self.ends = ends }

  public subscript(_ id: String) -> Line? { all[id] }

  public func add(_ line: Line, for id: String) { all[id] = line }

  /// That KOS sees this device offline until Connect; its session or its ask ends first, the line up or not.
  public func disconnect(_ paired: Pairing) {
    let id = paired.deviceId
    ends(id)
    if tried[id] != nil { tried[id] = true }
    all[id]?.hold(paired)
  }

  /// Only one held off: a line that is on is not hung up to be dialled again.
  public func connect(_ paired: Pairing) {
    let id = paired.deviceId
    guard let line = all[id], line.status == .disconnected else { return }
    if tried[id] != nil { tried[id] = false }
    line.start(paired)
  }

  /// That KOS hears it on its line, and forgets this device.
  public func unpair(_ id: String) {
    ends(id)
    all.removeValue(forKey: id)?.unpair {}
  }

  /// AddressMove.refused, the trial then that KOS's line in place of the old one; `taken` as it becomes so, before
  /// anything it called for is answered.
  public func move(
    _ id: String, to text: String, on trial: Line, inUse: @escaping () -> Bool, in paired: @escaping () -> [Pairing],
    keep: ([Pairing]) throws -> Void, taken: () -> Void
  ) async -> String? {
    if tried[id] != nil { return "Another address is being tried." }
    tried[id] = false
    defer { tried[id] = nil }
    if let why = await AddressMove.refused(
      id, to: text, on: trial, old: { all[id] }, inUse: inUse, heldOff: { tried[id] == true }, in: paired, keep: keep) { return why }
    all[id]?.stop()
    all[id] = trial
    taken()
    trial.adopt()
    return nil
  }
}
