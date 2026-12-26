import DeviceCore
import LocalAuthentication

/// The owner's hand by Touch ID, or the Mac's password where there is none: macOS's own sheet, asked afresh each time.
struct TouchID: OwnerHandProving {
  func prove(_ reason: String) async -> Bool {
    (try? await LAContext().evaluatePolicy(.deviceOwnerAuthentication, localizedReason: reason)) ?? false
  }
}
