import Foundation

/// What pairing with one KOS left this device with: who it is to that KOS,
/// where the KOS is, and the KOS's pinned key.
public struct Pairing: Codable, Equatable, Sendable {
  /// This device's id in that KOS, and the pairing's own.
  public let deviceId: String
  public let address: String
  public let hostKey: String
  /// The device's Ed25519 private key for this KOS, raw.
  public let deviceKey: Data
  /// What this device is called in that KOS.
  public let name: String
  /// The pin of the certificate KOS serves on the local network (CertificatePin), when it is reached there:
  /// every connection must show that certificate. Nil for a KOS reached over https a certificate authority
  /// vouches for, over a tailnet or on this computer, which is every pairing KOS for Mac makes.
  public let pin: String?
  /// That pin while the KOS is at an address off the local network, where nothing shows its certificate: for the way back.
  public let pinAtHome: String?

  public init(
    deviceId: String, address: String, hostKey: String, deviceKey: Data, name: String, pin: String? = nil, pinAtHome: String? = nil
  ) {
    self.deviceId = deviceId
    self.address = address
    self.hostKey = hostKey
    self.deviceKey = deviceKey
    self.name = name
    self.pin = pin
    self.pinAtHome = pinAtHome
  }

  public func kosAddress() throws -> KOSAddress { try KOSAddress(address) }
  public func signingKey() throws -> DeviceKey { try DeviceKey(raw: deviceKey) }
  public func pinnedHostKey() throws -> HostKey { try HostKey(base64: hostKey) }

  /// The same pairing with its KOS at another address. The certificate pinned is the local network's alone: anywhere
  /// else the system's own checks decide, the KOS there still proves its key, and the pin waits for the way back.
  public func moved(to address: KOSAddress) -> Pairing {
    let known = pin ?? pinAtHome
    let home = address.isLocalNetwork
    return Pairing(
      deviceId: deviceId, address: address.base.absoluteString, hostKey: hostKey, deviceKey: deviceKey, name: name,
      pin: home ? known : nil, pinAtHome: home ? nil : known)
  }

  /// Its KOS's address as the owner reads it.
  public var shownAddress: String { (try? kosAddress().display) ?? address }

  /// The KOS this pairs with, as one address however it was typed.
  public var kos: String { (try? kosAddress().base.absoluteString) ?? address }
}

/// The KOS this device is paired with, in the order they were paired.
///
/// A device may be paired with several, say one at home and one at work;
/// each is its own line, its own keys and its own trust. Pairing again with
/// a KOS already here replaces that pairing rather than adding a second line
/// to the same KOS.
public enum Pairings {
  public static func adding(_ new: Pairing, to list: [Pairing]) -> [Pairing] {
    let old = replaced(by: new, in: list).map(\.deviceId)
    guard let at = list.firstIndex(where: { old.contains($0.deviceId) }) else { return list + [new] }
    var next = list
    next[at] = new
    // Two old pairings matching it, one by address and one by id, leave one line, not two.
    return next.enumerated().filter { $0.offset == at || !old.contains($0.element.deviceId) }.map(\.element)
  }

  /// The pairings `new` takes the place of: the same KOS, or the same device id.
  public static func replaced(by new: Pairing, in list: [Pairing]) -> [Pairing] {
    list.filter { $0.kos == new.kos || $0.deviceId == new.deviceId }
  }

  /// Those that are the same KOS as `new`, by its host key: another key, at the same address too, is another KOS.
  public static func sameKOS(as new: Pairing, in list: [Pairing]) -> [Pairing] {
    list.filter { !$0.hostKey.isEmpty && $0.hostKey == new.hostKey }
  }

  /// Whether sessions through `new` ask here first, by what the owner chose (`asks`, by device id) for the pairings it
  /// replaces: only for one with the same host key. Another key, at the same address too, is another KOS, or whatever
  /// answers there, and is asked about as any new one is.
  public static func asksFirst(_ new: Pairing, replacing old: [Pairing], asks: (String) -> Bool) -> Bool {
    let same = sameKOS(as: new, in: old)
    return same.isEmpty || same.contains { asks($0.deviceId) }
  }

  /// The pairing `deviceId` as it would be at an address the owner typed; refused where it would be no move.
  public static func moving(_ deviceId: String, to text: String, in list: [Pairing]) throws -> Pairing {
    guard let old = list.first(where: { $0.deviceId == deviceId }) else { throw DeviceError.badRequest("That KOS is not paired here any more.") }
    let moved = old.moved(to: try KOSAddress(text))
    if moved.kos == old.kos { throw DeviceError.badRequest("That is its address now.") }
    if list.contains(where: { $0.kos == moved.kos }) { throw DeviceError.badRequest("Another pairing here has that address.") }
    return moved
  }

  /// `list` with a pairing in place of the one of the same device id.
  public static func replacing(_ moved: Pairing, in list: [Pairing]) -> [Pairing] {
    list.map { $0.deviceId == moved.deviceId ? moved : $0 }
  }

  public static func removing(_ deviceId: String, from list: [Pairing]) -> [Pairing] {
    list.filter { $0.deviceId != deviceId }
  }
}
