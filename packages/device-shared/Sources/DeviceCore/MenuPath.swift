import Foundation

/// A menu item named by a path of names, "File > Save As…": found under the app's menu bar, or under a menu a
/// control opened, through the menus between. A name matches whatever its case and whether or not it ends in an
/// ellipsis, since that is how a person would say it.
public enum MenuPath {
  /// The most names a path holds, and menu items looked through at each.
  static var depth: Int { 6 }
  static var items: Int { 200 }

  /// Whether a control is one whose press shows a menu or a list of choices, by Accessibility's own role for it: a
  /// pop-up button, a menu button, a combo box, an item of the menu bar or of a menu (which may hold a submenu).
  /// Anything else does what it does when pressed, so `pick` never presses it.
  public static func opens(role: String, subrole: String?) -> Bool {
    ["AXPopUpButton", "AXMenuButton", "AXComboBox", "AXMenuBarItem", "AXMenuItem"].contains(role) || subrole == "AXMenuButton"
  }

  /// Whether a press at a point opens the Apple menu: on its own title in the menu bar, or where the front app's menu
  /// bar has its first one, whatever the title reads.
  public static func appleMenu<Access: TreeAccess>(at point: Point, in app: Access.Element, _ access: Access) -> Bool {
    if let there = access.element(at: point), let facts = access.facts(of: there), facts.role == "AXMenuBarItem", isSystem([facts.title ?? ""]) { return true }
    guard let bar = access.element("AXMenuBar", of: app), let first = access.children(of: bar).first, let frame = access.facts(of: first)?.frame else { return false }
    return frame.contains(point)
  }

  /// Whether the front app's Apple menu is open, however it came to be: a click, or an arrow key from the menu beside it.
  /// Its rows are then the next keys' and the next click's.
  public static func appleMenuOpen<Access: TreeAccess>(in app: Access.Element, _ access: Access) -> Bool {
    guard let bar = access.element("AXMenuBar", of: app), let first = access.children(of: bar).first else { return false }
    return access.facts(of: first)?.selected == true
  }

  /// Why nothing is pressed at a point in Whole screen, for the menus there: the Apple menu is open or under it, or a
  /// password field has focus and a menu is under it, or something that does not say what it is.
  public static func refusal<Access: TreeAccess>(at point: Point, in app: Access.Element, menus: DeviceError?, _ access: Access) -> DeviceError? {
    if appleMenuOpen(in: app, access) || appleMenu(at: point, in: app, access) { return appleMenuRefusal }
    guard let menus else { return nil }
    guard let role = access.element(at: point).flatMap({ access.facts(of: $0) })?.role else { return menus }
    return ["AXMenu", "AXMenuItem", "AXMenuBar", "AXMenuBarItem"].contains(role) ? menus : nil
  }

  /// The refusal for it.
  public static var appleMenuRefusal: DeviceError {
    DeviceError(.target, "The Apple menu is this Mac's own; KOS picks nothing from it.")
  }

  /// What a pick aimed at any other control is told: nothing was pressed, and what it is.
  public static func notAMenu(_ said: String, role: IndexRole) -> DeviceError {
    DeviceError(.badRequest, "\(said) is a \(role.rawValue), not a menu: nothing was pressed. Click it instead, if a click is what is meant.")
  }

  /// A path's names, in order; none for one that names nothing.
  public static func names(_ path: String) -> [String] {
    let names = path.split(separator: ">", omittingEmptySubsequences: false).map { $0.trimmingCharacters(in: .whitespaces) }
    return names.contains(where: \.isEmpty) || names.count > depth ? [] : names
  }

  /// Whether the names start in the Apple menu, which is the Mac's own (Restart, Shut Down, Log Out, Force Quit,
  /// System Settings) and not the app's: nothing is picked from it by name.
  public static func isSystem(_ names: [String]) -> Bool {
    names.first.map { matches("Apple", $0) || $0 == "\u{F8FF}" } ?? false
  }

  /// The menus open under an element: a pop-up's own, or the ones an app holds beside its windows (a context menu).
  public static func menus<Access: TreeAccess>(under element: Access.Element, _ access: Access) -> [Access.Element] {
    access.children(of: element).prefix(items).filter { access.facts(of: $0)?.role == "AXMenu" }
  }

  static func matches(_ title: String?, _ name: String) -> Bool {
    guard let title else { return false }
    return fold(title) == fold(name)
  }

  private static func fold(_ text: String) -> String {
    var folded = text.trimmingCharacters(in: .whitespaces).lowercased()
    for ending in ["…", "..."] where folded.hasSuffix(ending) { folded.removeLast(ending.count) }
    return folded.trimmingCharacters(in: .whitespaces)
  }

  /// The item the names lead to under `root`, with what it is; nil when a name is not found on the way.
  public static func find<Access: TreeAccess>(_ names: [String], under root: Access.Element, _ access: Access) -> (element: Access.Element, facts: ElementFacts)? {
    guard !names.isEmpty else { return nil }
    var at = root
    var found: (Access.Element, ElementFacts)?
    for name in names {
      guard let next = items(under: at, access).first(where: { matches($0.1.title, name) }) else { return nil }
      found = next
      at = next.0
    }
    return found
  }

  /// The items an element offers: its children, and those of a menu among them (an item holds its submenu so).
  private static func items<Access: TreeAccess>(under element: Access.Element, _ access: Access) -> [(Access.Element, ElementFacts)] {
    var out: [(Access.Element, ElementFacts)] = []
    for child in access.children(of: element).prefix(items) {
      guard let facts = access.facts(of: child) else { continue }
      if facts.role == "AXMenu" {
        for item in access.children(of: child).prefix(items) {
          if let inner = access.facts(of: item) { out.append((item, inner)) }
        }
      } else {
        out.append((child, facts))
      }
    }
    return out
  }
}
