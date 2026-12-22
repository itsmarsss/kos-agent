import Foundation

/// Which copy of the app this is. A plain build is KOS for Mac. One built with KOS_DEVICE_VARIANT
/// (scripts/bundle.sh) has a name, a bundle identifier and a Keychain service of its own, so it runs
/// beside the installed app and never reads or replaces that app's pairings, vault key or settings.
enum Variant {
  /// The Keychain service the pairings and the vault key are kept under. It keeps the app's first name.
  static let keychainService = Bundle.main.object(forInfoDictionaryKey: "KOSKeychainService") as? String ?? "KOS Device"
  /// The app's name as the bundle gives it, for the window and the menu.
  static let appName = Bundle.main.object(forInfoDictionaryKey: "CFBundleName") as? String ?? "KOS for Mac"
}
