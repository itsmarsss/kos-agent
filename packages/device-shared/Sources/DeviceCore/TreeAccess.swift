import Foundation

/// What Accessibility says an element is, in one read. Never its value: that is asked for apart, and only of an
/// element the rules allow it of.
public struct ElementFacts: Equatable, Sendable {
  /// Accessibility's own role and subrole (AXButton, AXSecureTextField).
  public var role: String
  public var subrole: String?
  public var title: String?
  /// Its description, else the words of the element that labels it.
  public var label: String?
  public var placeholder: String?
  /// Where it is, in global points, top-left origin; nil for one with no place on the screen.
  public var frame: Rect?
  public var enabled: Bool
  public var focused: Bool
  public var selected: Bool
  /// Whether it is open, for one that opens (a disclosure, a pop-up); nil for one that does not.
  public var expanded: Bool?

  public init(
    role: String, subrole: String? = nil, title: String? = nil, label: String? = nil, placeholder: String? = nil, frame: Rect? = nil,
    enabled: Bool = true, focused: Bool = false, selected: Bool = false, expanded: Bool? = nil
  ) {
    self.role = role
    self.subrole = subrole
    self.title = title
    self.label = label
    self.placeholder = placeholder
    self.frame = frame
    self.enabled = enabled
    self.focused = focused
    self.selected = selected
    self.expanded = expanded
  }
}

/// How an app took an action asked of it through Accessibility.
public enum ActOutcome: Equatable, Sendable {
  /// The app said it did it.
  case taken
  /// The app did not answer in time. It may have done it (a press that opens a sheet is not answered until the
  /// sheet closes) or be hung and do it later: never done again by other means, and said as not confirmed.
  case unanswered
  /// The app does not take the action on this element.
  case refused
}

/// What the element index reads a window through and acts on it by: Accessibility, behind a seam so the rules
/// (what is listed, what is never read, when a ref is stale) are tested against a tree made up for the test.
///
/// Attribute names are Accessibility's own. Not tied to an actor: the calls are safe on any thread, and a walk is
/// made away from the main one so a slow app does not hold the Mac's windows.
public protocol TreeAccess: AnyObject {
  associatedtype Element: Equatable
  func application(_ pid: Int32) -> Element
  /// An element another names by an attribute (AXFocusedWindow, AXMenuBar, AXDefaultButton, AXFocusedUIElement).
  func element(_ attribute: String, of element: Element) -> Element?
  /// The elements another lists under an attribute (AXWindows).
  func elements(_ attribute: String, of element: Element) -> [Element]
  func children(of element: Element) -> [Element]
  /// The children of an element of this role that are on the screen, where it says which are (a table's visible
  /// rows, not the thousands scrolled away), else all of them.
  func shown(in element: Element, role: String) -> [Element]
  func facts(of element: Element) -> ElementFacts?
  /// The element's value as text. The index never asks it of a password field or of one a secret was typed into.
  func value(of element: Element) -> String?
  /// Whether the element takes a press as an action of its own.
  func canPress(_ element: Element) -> Bool
  /// What is under a point of the screen (global points), whichever app's it is.
  func element(at point: Point) -> Element?
  /// The app an element belongs to.
  func pid(of element: Element) -> Int32?
  func press(_ element: Element) -> ActOutcome
  /// Each true when the app took it.
  func focus(_ element: Element) -> Bool
  func setValue(_ text: String, of element: Element) -> Bool
  /// The element scrolled into view by the app.
  func show(_ element: Element) -> ActOutcome
}
