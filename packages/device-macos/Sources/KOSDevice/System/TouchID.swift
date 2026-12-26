import DeviceCore
import LocalAuthentication

/// The owner's hand, by macOS's own sheet, asked afresh each time: Touch ID, or what the sheet takes in its place, the
/// Mac's password and, where they set it to unlock the Mac, an Apple Watch. None of them is anything KOS can press:
/// the sheet is refused to it, and the mode is not on yet.
struct TouchID: OwnerHandProving {
  func prove(_ reason: String) async -> Bool {
    (try? await LAContext().evaluatePolicy(.deviceOwnerAuthentication, localizedReason: reason)) ?? false
  }
}
