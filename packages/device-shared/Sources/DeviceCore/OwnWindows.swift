import Foundation

/// One on-screen window under a point, topmost first, as the window server lists them.
public struct WindowHit: Equatable, Sendable {
  public let pid: Int32
  public let number: Int
  /// Fully transparent: the window server passes clicks through it.
  public let clear: Bool

  public init(pid: Int32, number: Int, clear: Bool = false) {
    self.pid = pid
    self.number = number
    self.clear = clear
  }
}

/// Where a pointer action at a point lands, KOS for Mac's own windows counted.
public enum Landing: Equatable, Sendable {
  /// On another app's window, by its pid.
  case app(Int32)
  /// On one of KOS for Mac's own windows that takes the click: its menu bar item, its menu, the Home window, a
  /// panel or an alert. KOS never acts there, since a picture leaves them out and an approval can be decided there.
  case own
  /// On no window at all: the desktop.
  case nothing

  /// The first window under the point that takes the click. KOS for Mac's own windows are skipped only where they
  /// let KOS's pointer through (`passes`: the overlay, the bar and the chat window while it acts); any other of its
  /// windows is where the click lands, the menu bar's status item included.
  public static func of(_ hits: [WindowHit], me: Int32, passes: (Int) -> Bool) -> Landing {
    for hit in hits {
      if hit.pid == me {
        if passes(hit.number) { continue }
        return .own
      }
      if hit.clear { continue }
      return .app(hit.pid)
    }
    return .nothing
  }

  /// The refusal for an action landing on KOS for Mac's own window.
  public static var ownRefusal: DeviceError {
    DeviceError(.target, "That is KOS for Mac's own menu or window, where approvals and settings are decided; KOS never acts there.")
  }
}

/// Key combinations that reach KOS for Mac's own menu or windows from any app, refused whatever is in front: moving
/// the keyboard into the menu bar or its status menus, the chat window's own ⌥⌘K, and the microphone's ⌃⌥⌘M.
public enum OwnKeys {
  /// Control-F2 and Control-F8, macOS's keys into the menu bar and its status menus.
  static let menuBar: UInt16 = 120
  static let statusMenus: UInt16 = 100
  /// The chat window's own key, ⌥⌘K, which KOS for Mac registers as its hot key.
  public static let chat = KeyCombo(code: 40, modifiers: [.option, .command])
  /// The owner's key to mute the microphone and unmute it, ⌃⌥⌘M, a hot key too.
  public static let mute = KeyCombo(code: 46, modifiers: [.control, .option, .command])

  /// Asks for the mute key, and says whether KOS for Mac holds it. One a macOS shortcut has registers and never
  /// fires (`systemHas`), so it is not asked for: pressed, it is the owner's hand like any other key.
  public static func bindMute(systemHas: (KeyCombo) -> Bool, register: (KeyCombo) -> Bool) -> KeyCombo? {
    !systemHas(mute) && register(mute) ? mute : nil
  }

  /// `talk` is the key the owner holds to talk, held by KOS for Mac or not: pressed by KOS it would open the
  /// microphone, or ask macOS for it, with no hand of the owner's on a key.
  public static func refusal(_ combo: KeyCombo, talk: KeyCombo? = nil) -> DeviceError? {
    let mods = combo.modifiers.subtracting([.function, .numericPad])
    if let talk, mods == talk.modifiers.subtracting([.function, .numericPad]), combo.code == talk.code {
      return DeviceError(.target, "That is the key the owner holds to talk to KOS; KOS never presses it.")
    }
    if mods.contains(.control), combo.code == menuBar || combo.code == statusMenus {
      return DeviceError(.target, "That moves the keyboard into the menu bar, where KOS for Mac's own menu is; KOS never presses it.")
    }
    if mods == chat.modifiers, combo.code == chat.code {
      return DeviceError(.target, "That opens KOS for Mac's own window; KOS never presses it.")
    }
    if mods == mute.modifiers, combo.code == mute.code {
      return DeviceError(.target, "That is the owner's key to mute the microphone; KOS never presses it.")
    }
    // The owner's key to stop KOS, whichever they set or might: never KOS's to press.
    if StopKey.allCases.contains(where: { $0.combo.map { $0.code == combo.code && $0.modifiers == mods } ?? false }) {
      return DeviceError(.target, "That is the owner's key to stop KOS on this Mac; KOS never presses it.")
    }
    return nil
  }
}

/// Where the keyboard is, as far as KOS for Mac's own windows go, when KOS is about to type.
public struct OwnKeyboard: Equatable, Sendable {
  /// An alert of KOS for Mac's is open, or its menu: something the owner is to answer, which no key of KOS's may.
  public var alert: Bool
  /// One of its windows has the keyboard, or it is the app in front: the owner was typing to KOS a moment ago.
  public var held: Bool

  public init(alert: Bool, held: Bool) {
    self.alert = alert
    self.held = held
  }
}

/// One rule for a session's keys: they go to what the session works in. KOS for Mac having the keyboard is no
/// reason to refuse them, since it is KOS for Mac's to give the keyboard back; only an alert of its own, which a
/// key could answer, is. What could not be given back is said, and nothing typed.
public enum KeyboardHandOver {
  public enum Step: Equatable, Sendable {
    /// The keyboard is the app's already.
    case type
    /// KOS for Mac has it: the session's app is brought to the front first.
    case handOver
    case refuse(DeviceError)
  }

  public static func before(_ own: OwnKeyboard) -> Step {
    if own.alert { return .refuse(alertOpen) }
    return own.held ? .handOver : .type
  }

  /// After the hand-over: nil when the keyboard went, else why nothing is typed.
  public static func after(_ own: OwnKeyboard) -> DeviceError? {
    if own.alert { return alertOpen }
    return own.held ? DeviceError(.target, "KOS for Mac could not bring the app this session works in to the front, so nothing was typed.") : nil
  }

  static var alertOpen: DeviceError {
    DeviceError(.target, "An alert or menu of KOS for Mac's own is open on this Mac. KOS types nothing until the owner has closed it.")
  }
}

/// The owner's own hand on the Mac while KOS has it, and whether it takes the session over.
public enum OwnerHand {
  public enum Kind: Equatable, Sendable {
    case move, click, scroll, key
  }

  /// One rule: input inside KOS for Mac's own windows is never the owner taking over. The pointer over the session
  /// bar, the chat, an approval card or the menu is them talking to KOS, and keys typed to KOS are its own windows'.
  public static func takesOver(_ kind: Kind, overOwnWindow: Bool, ownHasKeyboard: Bool) -> Bool {
    switch kind {
    case .move, .click, .scroll: return !overOwnWindow
    case .key: return !ownHasKeyboard
    }
  }
}

/// The key that stops KOS from whichever app is in front, when the owner set one: a few combinations nothing else
/// on a Mac uses, so none needs recording and none is another app's.
public enum StopKey: String, CaseIterable, Codable, Sendable {
  case none
  /// Control-Option-Command-Period.
  case period
  /// Control-Option-Command-Escape.
  case escape

  public var combo: KeyCombo? {
    switch self {
    case .none: return nil
    case .period: return KeyCombo(code: 47, modifiers: [.control, .option, .command])
    case .escape: return KeyCombo(code: 53, modifiers: [.control, .option, .command])
    }
  }

  /// The key to hold now: the owner's own, and Period while Whole screen is on when they set none.
  public func held(wholeOn: Bool) -> StopKey {
    self == .none && wholeOn ? .period : self
  }

  public var label: String {
    switch self {
    case .none: return "None"
    case .period: return "⌃⌥⌘."
    case .escape: return "⌃⌥⌘⎋"
    }
  }
}
