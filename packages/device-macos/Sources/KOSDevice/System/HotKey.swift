import Carbon
import DeviceCore

/// One key combination that works whichever app is in front: the chat
/// window's, ⌥⌘K. Carbon's hot key, which macOS gives without a permission,
/// where watching every key would need Input Monitoring.
@MainActor
final class HotKey {
  /// ⌥⌘K, the key DeviceCore's OwnKeys refuses KOS's own presses of.
  static let chat = (code: UInt32(OwnKeys.chat.code), modifiers: UInt32(cmdKey | optionKey))

  private var ref: EventHotKeyRef?
  private var handler: EventHandlerRef?
  private let pressed: () -> Void
  private let id: UInt32

  /// Nothing when macOS will not give the combination, such as one another app holds.
  /// `id` tells this app's hot keys apart: each its own.
  init?(code: UInt32, modifiers: UInt32, id: UInt32 = 1, pressed: @escaping () -> Void) {
    self.pressed = pressed
    self.id = id
    var kind = EventTypeSpec(eventClass: OSType(kEventClassKeyboard), eventKind: UInt32(kEventHotKeyPressed))
    let me = Unmanaged.passUnretained(self).toOpaque()
    let installed = InstallEventHandler(
      GetApplicationEventTarget(),
      { _, event, data in
        guard let data else { return noErr }
        let key = Unmanaged<HotKey>.fromOpaque(data).takeUnretainedValue()
        // Every handler hears every hot key of this app: only its own is this one's.
        var which = EventHotKeyID()
        GetEventParameter(event, EventParamName(kEventParamDirectObject), EventParamType(typeEventHotKeyID), nil, MemoryLayout<EventHotKeyID>.size, nil, &which)
        // Carbon calls on the main thread.
        let mine = MainActor.assumeIsolated { key.id == which.id }
        guard mine else { return OSStatus(eventNotHandledErr) }
        MainActor.assumeIsolated { key.pressed() }
        return noErr
      },
      1, &kind, me, &handler)
    guard installed == noErr else { return nil }
    let key = EventHotKeyID(signature: OSType(0x4B4F_5344), id: id)
    guard RegisterEventHotKey(code, modifiers, key, GetApplicationEventTarget(), 0, &ref) == noErr else { return nil }
  }

  deinit {
    if let ref { UnregisterEventHotKey(ref) }
    if let handler { RemoveEventHandler(handler) }
  }

  /// The owner's key to stop KOS, as Carbon takes it.
  static func stop(_ key: StopKey, pressed: @escaping () -> Void) -> HotKey? {
    guard let combo = key.combo else { return nil }
    return HotKey(code: UInt32(combo.code), modifiers: UInt32(controlKey | optionKey | cmdKey), id: 2, pressed: pressed)
  }
}
