import DeviceCore
import Foundation
import Security

/// Where the owner's grants, their pause, their stop key and the apps hidden from KOS are kept: KOS for Mac's own
/// Keychain item, beside the pairings. A preference file any program running as the owner can write would let one of
/// them (a KOS host on this Mac, driven by a steered model) make a grant, lift the pause or unhide a password app; the
/// Keychain gives this item to this app alone.
enum OwnerRulesStore {
  // The service is AppKeychain's, the one the pairings are kept under: never named here.
  private static func item(_ item: AppKeychain.Item) -> [String: Any] {
    [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: AppKeychain.service, kSecAttrAccount as String: item.rawValue]
  }

  private static var query: [String: Any] { item(.ownerRules) }

  /// Whether this Mac is paired with any KOS, by the pairings' own item being there: asked without reading it.
  private static var paired: Bool {
    var lookup = item(.pairings)
    lookup[kSecMatchLimit as String] = kSecMatchLimitOne
    return SecItemCopyMatching(lookup as CFDictionary, nil) != errSecItemNotFound
  }

  /// The rules as kept. None kept on a Mac paired with nothing is the start; none on a paired Mac, a Keychain that
  /// will not give them up, or data that does not read, is no grant and paused (OwnerRules.read).
  static func load() -> RulesKeeper.Loaded {
    var lookup = query
    lookup[kSecReturnData as String] = true
    lookup[kSecMatchLimit as String] = kSecMatchLimitOne
    var found: CFTypeRef?
    let status = SecItemCopyMatching(lookup as CFDictionary, &found)
    if status == errSecItemNotFound {
      let isPaired = paired
      if isPaired { Log.app.error("this Mac is paired and the owner's rules are missing from the Keychain; KOS is paused here until the owner turns it back on") }
      return .init(nil, paired: isPaired)
    }
    guard status == errSecSuccess, let data = found as? Data else {
      Log.app.error("the Keychain would not give up the owner's rules: \(status, privacy: .public); nothing is granted and KOS is paused here")
      return .init(Data())
    }
    return .init(data)
  }

  /// False when the Keychain refused: the caller keeps what it had.
  static func save(_ rules: OwnerRules) -> Bool {
    guard let data = rules.kept() else { return false }
    var status = SecItemUpdate(query as CFDictionary, [kSecValueData as String: data] as CFDictionary)
    if status == errSecItemNotFound {
      var item = query
      item[kSecValueData as String] = data
      item[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
      item[kSecAttrLabel as String] = "KOS Device owner rules"
      status = SecItemAdd(item as CFDictionary, nil)
    }
    if status != errSecSuccess { Log.app.error("the Keychain would not keep the owner's rules: \(status, privacy: .public)") }
    return status == errSecSuccess
  }
}
