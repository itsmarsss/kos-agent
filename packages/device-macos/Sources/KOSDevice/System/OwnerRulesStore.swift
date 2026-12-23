import DeviceCore
import Foundation
import Security

/// Where the owner's grants, their pause and their stop key are kept: KOS for Mac's own Keychain item, beside the
/// pairings. A preference file any program running as the owner can write would let one of them (a KOS host on this
/// Mac, driven by a steered model) make a grant or lift the pause; the Keychain gives this item to this app alone.
enum OwnerRulesStore {
  private static let service = Variant.keychainService
  private static let account = "owner-rules"

  private static var query: [String: Any] {
    [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccount as String: account]
  }

  /// The rules as kept. None kept is the start; a Keychain that will not give them up, or data that does not read,
  /// is no grant and paused (OwnerRules.read).
  static func load() -> OwnerRules {
    var lookup = query
    lookup[kSecReturnData as String] = true
    lookup[kSecMatchLimit as String] = kSecMatchLimitOne
    var found: CFTypeRef?
    let status = SecItemCopyMatching(lookup as CFDictionary, &found)
    if status == errSecItemNotFound { return OwnerRules() }
    guard status == errSecSuccess, let data = found as? Data else {
      Log.app.error("the Keychain would not give up the owner's rules: \(status, privacy: .public); nothing is granted and KOS is paused here")
      return OwnerRules.read(Data())
    }
    return OwnerRules.read(data)
  }

  /// False when the Keychain refused: the caller keeps what it had.
  static func save(_ rules: OwnerRules) -> Bool {
    guard let data = rules.kept() else { return false }
    var status = SecItemUpdate(query as CFDictionary, [kSecValueData as String: data] as CFDictionary)
    if status == errSecItemNotFound {
      var item = query
      item[kSecValueData as String] = data
      item[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
      item[kSecAttrLabel as String] = "\(service) owner rules"
      status = SecItemAdd(item as CFDictionary, nil)
    }
    if status != errSecSuccess { Log.app.error("the Keychain would not keep the owner's rules: \(status, privacy: .public)") }
    return status == errSecSuccess
  }
}
