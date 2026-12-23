import Foundation

/// Where KOS for Mac keeps what it keeps in the Keychain: one service, said once, and each item's account under it.
///
/// Every store takes both from here. A store that names a service of its own could write into another build's
/// items (a test copy beside the installed app), so there is no second place to name one.
public enum AppKeychain {
  /// The service every item of this app is kept under. The app's first name, so items made under it are found.
  /// A copy built to run beside the installed app (KOS_DEVICE_VARIANT, scripts/bundle.sh) names its own in its
  /// Info.plist, so it never reads or replaces the installed app's items.
  public static let service = Bundle.main.object(forInfoDictionaryKey: "KOSKeychainService") as? String ?? "KOS Device"

  public enum Item: String, CaseIterable, Sendable {
    case pairings
    /// Where the one pairing lived before a device could pair with several KOS.
    case legacyPairing = "pairing"
    /// The owner's grants, pause and stop key (OwnerRules).
    case ownerRules = "owner-rules"
    case vaultKey = "vault-key"
  }

  /// What finds one item: its class, the app's service and the item's account.
  public static func query(_ item: Item) -> [String: String] {
    ["svce": service, "acct": item.rawValue]
  }
}
