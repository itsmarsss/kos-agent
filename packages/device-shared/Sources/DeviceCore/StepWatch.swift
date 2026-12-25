import Foundation

/// What has the keyboard at one moment, read afresh for each check.
public struct KeyScene: Equatable, Sendable {
  public var front: ReachedApp?
  /// The app macOS says the keyboard goes to: a floating panel (a hotkey terminal, a password manager's quick access)
  /// takes it and is never the app in front.
  public var keyboard: ReachedApp?
  /// The process of the element with focus, which may be another's: a page's own in a browser.
  public var element: ReachedApp?
  /// Apps with a window held over the others, which may have the keyboard whatever Accessibility says.
  public var floating: [ReachedApp]
  /// A password field has focus.
  public var secure: Bool
  /// The Apple menu is open: keys pick from it.
  public var appleMenu: Bool

  public init(front: ReachedApp?, keyboard: ReachedApp?, element: ReachedApp? = nil, floating: [ReachedApp] = [], secure: Bool = false, appleMenu: Bool = false) {
    self.front = front
    self.keyboard = keyboard
    self.element = element
    self.floating = floating
    self.secure = secure
    self.appleMenu = appleMenu
  }
}

extension KeyScene {
  /// Whether a window is over the others and may have the keyboard: above the normal layer, seen, and more than an
  /// app's item in the menu bar, which password managers keep there all day.
  public static func floats(layer: Int, height: Double, alpha: Double) -> Bool {
    layer > 0 && alpha > 0 && height > 50
  }
}

/// What the pointer's step lands on at one moment.
public struct PointerScene: Equatable, Sendable {
  public enum Under: Equatable, Sendable {
    case app(ReachedApp)
    /// One of KOS for Mac's own windows.
    case own
    case desktop
  }

  /// Under each point the step presses or lets go at, in order.
  public var under: [Under]
  /// The Apple menu is open, so a click may pick from it.
  public var appleMenu: Bool

  public init(under: [Under], appleMenu: Bool = false) {
    self.under = under
    self.appleMenu = appleMenu
  }
}

/// Holds one step of KOS's in Whole screen to what it began on, from its first check to its last: with no ask before
/// it and no hold behind it, a panel that opens part way must not take the rest of a line of text, or the click at the
/// end of a glide. Asked before each run of characters, each repeat of a key, along the pointer's way and at each
/// press; the first thing that is refused, cannot be told or is not what it was ends the step.
///
/// Within one app the keyboard may move on, as Tab and Return do; only a password field stops it there.
public struct StepWatch: Sendable {
  private let reach: AppReach
  /// The app its keys began in, and the ones its pointer began over.
  private var typing: [Int32]?
  private var pointing: [Int32]?

  public init(_ reach: AppReach) {
    self.reach = reach
  }

  /// The pointer sets out on an act of its own; one step may click a field and then type in it.
  public mutating func aimed() {
    pointing = nil
  }

  /// `closes`: the key is Escape, which only ever puts a menu away. `secureAllowed`: it moves on from a field KOS
  /// typed a secret into.
  public mutating func keys(_ scene: KeyScene, closes: Bool = false, secureAllowed: Bool = false) throws {
    if scene.secure, !secureAllowed { throw DeviceError(.secureInput, "A password field has focus. KOS does not type there.") }
    if scene.appleMenu, !closes { throw Self.appleMenuOpen }
    guard let keyboard = scene.keyboard else {
      throw DeviceError(.refused, "This Mac does not say which app has the keyboard, and in Whole screen KOS does not guess. Nothing more was typed.")
    }
    for app in [keyboard, scene.element ?? keyboard, scene.front] { if let refusal = reach.refusal(app) { throw refusal } }
    if let over = scene.floating.first(where: { reach.mayTakeKeys($0) }) {
      throw DeviceError(.refused, "\(over.said) has a window over the others that may have the keyboard, and it is refused while Whole screen is on.")
    }
    try Self.stay([keyboard.pid], began: &typing)
  }

  public mutating func pointer(_ scene: PointerScene) throws {
    if scene.appleMenu { throw Self.appleMenuOpen }
    var pids: [Int32] = []
    for under in scene.under {
      switch under {
      case .own: throw Landing.ownRefusal
      case .desktop: pids.append(0)
      case .app(let app):
        if let refusal = reach.refusal(app) { throw refusal }
        pids.append(app.pid)
      }
    }
    try Self.stay(pids, began: &pointing)
  }

  /// A window being dragged comes along under the pointer, so an app the drag began on is expected at its end.
  private static func stay(_ now: [Int32], began: inout [Int32]?) throws {
    guard let first = began else { return began = now }
    guard Set(now).isSubset(of: first) else {
      throw DeviceError(.stale, "Another app came in the way part way through, so KOS stopped there. Some of it may have gone in: look again.")
    }
  }

  private static let appleMenuOpen = DeviceError(.target, "The Apple menu is this Mac's own, and KOS does nothing in it. If it is open, press Escape first.")
}
