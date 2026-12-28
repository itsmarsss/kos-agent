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

/// What holds a device's standing grants, told by a line to drop its KOS's.
@MainActor
public protocol GrantKeeping: AnyObject {
  func dropGrants(of kos: String)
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
    /// The store has rules, or may, and would not give them up: nothing is written over them.
    let refused: Bool

    /// `kept`: the item's data; nil for no item (OwnerRules.read).
    public init(_ kept: Data?, paired: Bool = false) {
      self.init(rules: OwnerRules.read(kept, paired: paired), stored: kept.flatMap(OwnerRules.decoded) != nil, refused: false)
    }

    /// The Keychain said no: no grant and paused, as for rules that do not read.
    public static let refused = Loaded(rules: OwnerRules.read(Data()), stored: false, refused: true)

    private init(rules: OwnerRules, stored: Bool, refused: Bool) {
      (self.rules, self.stored, self.refused) = (rules, stored, refused)
    }
  }

  public private(set) var rules: OwnerRules
  private var stored: Bool
  /// The store would not give the rules up: what is in hand stands in for them, and no change is kept until it does.
  public private(set) var refused: Bool
  /// The owner's last change was read right and not taken.
  private var unkept: String?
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
    (rules, stored, refused) = (OwnerRules(), false, false)
    take(load())
  }

  /// Never fewer than the standard ones for want of a list.
  public var hiddenApps: [String] { rules.hiddenApps ?? HiddenApps.standard }

  private mutating func take(_ loaded: Loaded) {
    (rules, stored, refused) = (loaded.rules, loaded.stored, loaded.refused)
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
    refused = loaded.refused
    if loaded.stored { take(loaded) }
  }

  /// What the owner is told while the store will not give their rules up: true beside the pause as beside the rules.
  public static let refusal = "The Keychain would not give up your rules. KOS is paused, and changes to your hidden apps, grants, pause and stop key are not kept. Allow KOS for Mac its Keychain item, then turn the pause off."

  /// The same, or that their last change was not kept: said where the rules are changed.
  public var problem: String? {
    refused ? Self.refusal : unkept
  }

  /// The owner has read it: a change that was not kept is not said again.
  public mutating func read() {
    unkept = nil
  }

  /// The owner's change, kept or not made: true when the rules in hand are others now, by the change or by the store
  /// giving up at last what it had refused. `edit` says what to do to the rules it is given, never what they were when
  /// a window drew them: those may have been standing in for the kept ones.
  public mutating func change(_ edit: (inout OwnerRules) -> Void) -> Bool {
    let before = rules
    askAgain()
    var next = rules
    edit(&next)
    unkept = next == rules || write(next) ? nil : "The Keychain would not keep your last change. Allow KOS for Mac its Keychain item, then try again."
    return rules != before
  }

  /// A KOS that removed this device, or was unpaired here: its grants go. False when the store would not let go of them.
  public mutating func dropGrants(of kos: String) -> Bool {
    _ = change { $0.grants.forget(kos: kos) }
    if unkept != nil { unkept = "The Keychain would not drop a removed KOS's grants. Allow KOS for Mac its Keychain item, then remove them." }
    return !refused && unkept == nil
  }

  /// The rules written to the store as they stand.
  public mutating func keep() {
    askAgain()
    write(rules)
  }

  @discardableResult
  private mutating func write(_ next: OwnerRules) -> Bool {
    guard !refused, save(next) else { return false }
    (rules, stored) = (next, true)
    moved()
    return true
  }
}
