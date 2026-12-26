import Carbon
import DeviceCore

/// One key combination that works whichever app is in front: the chat
/// window's, ⌥⌘K, the microphone's mute, ⌃⌥⌘M, the owner's stop key and the
/// one held to talk. Carbon's hot key, which macOS
/// gives without a permission, where watching every key would need Input
/// Monitoring; it says when the key comes up too, which is what holding one needs.
@MainActor
final class HotKey {
  /// ⌥⌘K, the key DeviceCore's OwnKeys refuses KOS's own presses of.
  static let chat = (code: UInt32(OwnKeys.chat.code), modifiers: UInt32(cmdKey | optionKey))

  /// Each key's own number: every handler hears every hot key of the app, and answers its own.
  private static var made: UInt32 = 0

  private let id: UInt32
  private var ref: EventHotKeyRef?
  private var handler: EventHandlerRef?
  private let pressed: () -> Void
  private let released: () -> Void

  /// Nothing when macOS will not give the combination, such as one another app holds.
  init?(code: UInt32, modifiers: UInt32, pressed: @escaping () -> Void, released: @escaping () -> Void = {}) {
    Self.made += 1
    id = Self.made
    self.pressed = pressed
    self.released = released
    var kinds = [kEventHotKeyPressed, kEventHotKeyReleased].map { EventTypeSpec(eventClass: OSType(kEventClassKeyboard), eventKind: UInt32($0)) }
    let me = Unmanaged.passUnretained(self).toOpaque()
    let installed = InstallEventHandler(
      GetApplicationEventTarget(),
      { _, event, data in
        guard let event, let data else { return OSStatus(eventNotHandledErr) }
        var hot = EventHotKeyID()
        let read = GetEventParameter(
          event, EventParamName(kEventParamDirectObject), EventParamType(typeEventHotKeyID), nil, MemoryLayout<EventHotKeyID>.size, nil, &hot)
        guard read == noErr else { return OSStatus(eventNotHandledErr) }
        let down = GetEventKind(event) == UInt32(kEventHotKeyPressed)
        let key = Unmanaged<HotKey>.fromOpaque(data).takeUnretainedValue()
        // Carbon calls on the main thread.
        let mine = MainActor.assumeIsolated { key.took(hot.id, down: down) }
        return mine ? noErr : OSStatus(eventNotHandledErr)
      },
      kinds.count, &kinds, me, &handler)
    guard installed == noErr else { return nil }
    let name = EventHotKeyID(signature: OSType(0x4B4F_5344), id: id)
    guard RegisterEventHotKey(code, modifiers, name, GetApplicationEventTarget(), 0, &ref) == noErr else {
      release()
      return nil
    }
  }

  /// The combination as DeviceCore names one.
  convenience init?(_ combo: KeyCombo, pressed: @escaping () -> Void, released: @escaping () -> Void) {
    self.init(code: UInt32(combo.code), modifiers: Self.carbon(combo.modifiers), pressed: pressed, released: released)
  }

  /// Gives the combination back, before another takes this key's place.
  func release() {
    if let ref { UnregisterEventHotKey(ref) }
    if let handler { RemoveEventHandler(handler) }
    ref = nil
    handler = nil
  }

  private func took(_ pressedId: UInt32, down: Bool) -> Bool {
    guard pressedId == id else { return false }
    if down { pressed() } else { released() }
    return true
  }

  private static func carbon(_ modifiers: Modifiers) -> UInt32 {
    var out = 0
    if modifiers.contains(.command) { out |= cmdKey }
    if modifiers.contains(.option) { out |= optionKey }
    if modifiers.contains(.control) { out |= controlKey }
    if modifiers.contains(.shift) { out |= shiftKey }
    return UInt32(out)
  }

  /// Whether macOS has the combination for a shortcut of its own that is on, as Spotlight or the input sources may
  /// have ⌃Space: it would take the key first, and registering here would still succeed.
  static func takenBySystem(_ combo: KeyCombo) -> Bool {
    var list: Unmanaged<CFArray>?
    guard CopySymbolicHotKeys(&list) == noErr, let keys = list?.takeRetainedValue() as? [[String: Any]] else { return false }
    let modifiers = Int(carbon(combo.modifiers))
    return keys.contains { key in
      key[kHISymbolicHotKeyEnabled as String] as? Bool == true
        && key[kHISymbolicHotKeyCode as String] as? Int == Int(combo.code)
        && key[kHISymbolicHotKeyModifiers as String] as? Int == modifiers
    }
  }

  deinit {
    if let ref { UnregisterEventHotKey(ref) }
    if let handler { RemoveEventHandler(handler) }
  }

  /// The owner's key to stop KOS, as Carbon takes it.
  static func stop(_ key: StopKey, pressed: @escaping () -> Void) -> HotKey? {
    guard let combo = key.combo else { return nil }
    return HotKey(code: UInt32(combo.code), modifiers: UInt32(controlKey | optionKey | cmdKey), pressed: pressed)
  }
}
