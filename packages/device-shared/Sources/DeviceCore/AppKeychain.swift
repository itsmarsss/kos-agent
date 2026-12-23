import Foundation

/// Where KOS for Mac keeps what it keeps in the Keychain: one service, said once, and each item's account under it.
///
/// Every store takes both from here, so no store can name a service of its own and drift from the others. That is
/// all this does: it is naming, not a wall. A copy built as a variant (scripts/bundle.sh, `KOS_DEVICE_VARIANT`) has
/// a service of its own, so it keeps its pairings, vault key and grants apart from the plain app's; what keeps one
/// app out of another's items is the Keychain's own access control, not this.
public enum AppKeychain {
  /// The Info.plist key a variant build carries its name under.
  public static let variantKey = "KOSVariant"

  /// The service every item of this copy of the app is kept under.
  public static let service = service(for: Bundle.main.object(forInfoDictionaryKey: variantKey) as? String)

  /// The plain app's service is its first name, so items made under it are found. A variant's adds its name: one
  /// word of letters and digits, as bundle.sh takes it; anything else is no variant.
  public static func service(for variant: String?) -> String {
    let plain = "KOS Device"
    guard let variant, let first = variant.unicodeScalars.first, CharacterSet.letters.contains(first), first.isASCII,
          variant.unicodeScalars.allSatisfy({ $0.isASCII && CharacterSet.alphanumerics.contains($0) }) else { return plain }
    return "\(plain) \(variant)"
  }

  public enum Item: String, CaseIterable, Sendable {
    case pairings
    /// Where the one pairing lived before a device could pair with several KOS.
    case legacyPairing = "pairing"
    /// The owner's grants, pause and stop key (OwnerRules).
    case ownerRules = "owner-rules"
    case vaultKey = "vault-key"
  }
}
