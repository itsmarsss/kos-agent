import Foundation

/// The apps KOS never sees and never acts on, by bundle id.
public enum HiddenApps {
  /// Hidden until the owner says otherwise, and whenever their own list cannot be read: the password apps.
  public static let standard = [
    "com.1password.1password",
    "com.agilebits.onepassword7",
    "com.bitwarden.desktop",
    "com.apple.keychainaccess",
    "com.apple.Passwords",
    "com.dashlane.Dashlane",
    "com.lastpass.LastPass",
  ]

  /// Each app once, first come first, as bundle ids compare: whatever their case.
  public static func once(_ apps: [String]) -> [String] {
    var seen = Set<String>()
    return apps.filter { seen.insert($0.lowercased()).inserted }
  }

  public static func contains(_ bundle: String?, in apps: [String]) -> Bool {
    guard let bundle else { return false }
    return apps.contains { $0.caseInsensitiveCompare(bundle) == .orderedSame }
  }
}

/// The owner's rules in hand, over the store they are kept in: read once, and changed only when the store keeps the
/// change. Moves the hidden list out of preferences, where it was kept once, the first time it reads rules without one.
public struct RulesKeeper {
  /// Rules as a store gave them up.
  public struct Loaded {
    let rules: OwnerRules
    /// Whether the store held rules that read. What stands in for missing or unreadable ones is never written back
    /// by itself: the store may only have refused this once.
    let stored: Bool

    /// `kept`: the item's data; nil for no item, and empty for one that would not be given up (OwnerRules.read).
    public init(_ kept: Data?, paired: Bool = false) {
      rules = OwnerRules.read(kept, paired: paired)
      stored = kept.flatMap(OwnerRules.decoded) != nil
    }
  }

  public private(set) var rules: OwnerRules
  private var stored: Bool
  private let load: () -> Loaded
  private let save: (OwnerRules) -> Bool
  private let oldHidden: () -> [String]
  private let moved: () -> Void

  /// `oldHidden`: the hidden list as preferences have it, none once it has moved. `moved`: it is kept in the store now.
  public init(load: @escaping () -> Loaded, save: @escaping (OwnerRules) -> Bool, oldHidden: @escaping () -> [String], moved: @escaping () -> Void) {
    self.load = load
    self.save = save
    self.oldHidden = oldHidden
    self.moved = moved
    (rules, stored) = (OwnerRules(), false)
    take(load())
  }

  /// Never fewer than the standard ones for want of a list.
  public var hiddenApps: [String] { rules.hiddenApps ?? HiddenApps.standard }

  private mutating func take(_ loaded: Loaded) {
    (rules, stored) = (loaded.rules, loaded.stored)
    guard rules.hiddenApps == nil else { return }
    // Preferences can only add here: any program could have taken an app off the list there, and the owner can again.
    rules.hiddenApps = HiddenApps.once(HiddenApps.standard + oldHidden())
    if stored { write(rules) }
  }

  /// Rules the store did not give up when they were read are asked for once more, so nothing is written over ones
  /// only out of reach until now.
  private mutating func askAgain() {
    guard !stored else { return }
    let loaded = load()
    if loaded.stored { take(loaded) }
  }

  /// The owner's change, kept or not made: true when the rules are another now.
  public mutating func change(_ edit: (inout OwnerRules) -> Void) -> Bool {
    askAgain()
    var next = rules
    edit(&next)
    return next != rules && write(next)
  }

  /// The rules written to the store as they stand.
  public mutating func keep() {
    askAgain()
    write(rules)
  }

  @discardableResult
  private mutating func write(_ next: OwnerRules) -> Bool {
    guard save(next) else { return false }
    (rules, stored) = (next, true)
    moved()
    return true
  }
}
