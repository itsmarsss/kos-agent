import Foundation

/// Which copy of the app this is. A plain build is KOS for Mac. One built with KOS_DEVICE_VARIANT
/// (scripts/bundle.sh) has a name and a bundle identifier of its own, and a Keychain service of its
/// own (DeviceCore, AppKeychain), so it runs beside the installed app and never touches what that app keeps.
enum Variant {
  /// The app's name as the bundle gives it, for the window and the menu.
  static let appName = Bundle.main.object(forInfoDictionaryKey: "CFBundleName") as? String ?? "KOS for Mac"
}
