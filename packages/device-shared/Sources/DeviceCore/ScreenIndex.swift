import Foundation

/// The element index a look may answer with (docs/computer.md, The element index): the window in front in words,
/// each control with a ref KOS acts on it by. Everything here is the wire and the rules for what goes on it; the
/// tree is walked in ScreenIndexer.
public enum IndexVersion {
  /// The version this app speaks, said in its hello. A KOS that does not know it asks for pictures alone.
  public static let current = 1
}

/// One thing on the screen: a control with its ref and frame, or words (no ref) that are read and never acted on.
public struct IndexedElement: Encodable, Equatable, Sendable {
  public let ref: String?
  public let role: String
  public let name: String?
  /// What a field holds; never a secure field's, nor one a secret was typed into.
  public let value: String?
  public let states: [String]?
  /// Where it is, in the session's space; a control's only.
  public let frame: Rect?
  /// The dialog or sheet it sits in, by name.
  public let dialog: String?
  /// The open menu it sits in, by name.
  public let menu: String?
}

public struct ScreenIndex: Encodable, Equatable, Sendable {
  public let elements: [IndexedElement]
  /// How many controls there were before the cap.
  public let total: Int
  /// The window indexed, by its title.
  public let window: String?
  /// The app's menus, by name, for a pick by path.
  public let menus: [String]?
  /// The words were cut at the budget.
  public let cut: Bool?
  /// The index says little of what the screen shows: the picture carries it.
  public let thin: Bool?
  /// The app in front is hidden from KOS: nothing of it is listed.
  public let hidden: Bool?
  /// What has the keyboard, and the button Return presses, as a key is checked against them (`keys.press` `expect`):
  /// said apart from the list, since either may be something the list left out. None where no window was read.
  public let keys: ExpectedKeys?

  public init(
    elements: [IndexedElement], total: Int, window: String? = nil, menus: [String]? = nil, cut: Bool? = nil, thin: Bool? = nil, hidden: Bool? = nil,
    keys: ExpectedKeys? = nil
  ) {
    self.elements = elements
    self.total = total
    self.window = window
    self.menus = menus
    self.cut = cut
    self.thin = thin
    self.hidden = hidden
    self.keys = keys
  }

  /// Nothing listed, and the picture to go with it: KOS for Mac itself in front, or an app that could not be read.
  public static let nothing = ScreenIndex(elements: [], total: 0, thin: true)
  /// An app on the hidden list in front: blanked from the index as from the picture.
  public static let hiddenApp = ScreenIndex(elements: [], total: 0, thin: true, hidden: true)
}

/// How much of a window one index holds. A look is read by a model at every step, so it is kept to what a step needs.
public struct IndexBudget: Equatable, Sendable {
  /// Controls listed, at most; the rest are counted.
  public var controls = 80
  /// A name's, a value's and a run of words' longest, in characters; a text area's value may run longer than a field's.
  public var name = 100
  public var value = 60
  public var longValue = 400
  public var text = 200
  /// Characters in all.
  public var characters = 6_000
  /// Elements asked about, how deep, and for how long, before the walk is cut: an app's tree can be without end.
  public var nodes = 2_500
  public var depth = 60
  public var seconds: TimeInterval = 0.6
  /// Elements looked through for the words of a control that has no name of its own.
  public var gathered = 12
  /// Fewer controls than this, or this share of the window drawn by something the tree does not describe, and the
  /// index is thin.
  public var thinControls = 3
  public var opaqueShare = 0.4
  /// The least of an element that must be on the screen, in points, for it to be listed.
  public var minSide = 4.0

  public init() {}
}

/// What an element is, in the words every surface uses (a page's index says the same): a control's take a ref.
public enum IndexRole: String, Sendable {
  case button, link, textbox, searchbox, combobox, checkbox, radio, `switch`, slider, spinbutton, menuitem, tab, option, treeitem, row
  case text, heading

  /// Accessibility's role and subrole as the index's role; nil for what is only a container or a decoration.
  public static func of(role: String, subrole: String?) -> IndexRole? {
    switch role {
    case "AXButton", "AXMenuButton", "AXDisclosureTriangle", "AXColorWell", "AXDockItem": return .button
    case "AXLink": return .link
    case "AXTextField": return subrole == "AXSearchField" ? .searchbox : .textbox
    case "AXSearchField": return .searchbox
    case "AXTextArea": return .textbox
    case "AXPopUpButton", "AXComboBox": return .combobox
    case "AXCheckBox": return subrole == "AXSwitch" || subrole == "AXToggle" ? .switch : .checkbox
    case "AXRadioButton": return subrole == "AXTabButton" ? .tab : .radio
    case "AXSlider": return .slider
    case "AXIncrementor", "AXStepper": return .spinbutton
    case "AXMenuItem", "AXMenuBarItem": return .menuitem
    case "AXRow": return subrole == "AXOutlineRow" ? .treeitem : .row
    case "AXStaticText": return .text
    case "AXHeading": return .heading
    default: return nil
    }
  }

  /// Words on the screen, read and never acted on.
  public var isWords: Bool { self == .text || self == .heading }
  /// Holds a value worth saying.
  var isValued: Bool { [.textbox, .searchbox, .combobox, .slider, .spinbutton].contains(self) }
  /// Its value is whether it is on.
  var isTicked: Bool { [.checkbox, .radio, .switch, .tab].contains(self) }
  /// A control that holds others, each listed in its own right.
  var isContainer: Bool { self == .row || self == .treeitem }
  /// Takes text: named by a placeholder when it has no label, and the only kind a value is set on or typed into.
  public var isField: Bool { [.textbox, .searchbox, .combobox].contains(self) }
  /// A press of it with no name says nothing to press, so it is left out; a field with none is still a field.
  var needsName: Bool { !isField && self != .slider && self != .spinbutton && !isTicked }
}

/// A subrole that marks a password field: listed, never read, never typed into but by keys.secret.
public enum SecureField {
  public static let subrole = "AXSecureTextField"
}

/// What KOS judged a ref or a point to name when it asked: the device acts only while what is there still is that.
/// Also how the device says what is at a point or has the keyboard. A name that is empty is none.
public struct ExpectedElement: Codable, Equatable, Sendable {
  public let role: String
  public let name: String?

  public init(role: String, name: String?) {
    self.role = role
    self.name = name?.isEmpty == false ? name : nil
  }

  public init(from decoder: Decoder) throws {
    let values = try decoder.container(keyedBy: CodingKeys.self)
    self.init(role: try values.decode(String.self, forKey: .role), name: try values.decodeIfPresent(String.self, forKey: .name))
  }

  /// For a point: KOS judged that nothing the index lists is there.
  public static let nothingListed = ExpectedElement(role: "none", name: nil)
}

/// What KOS judged a key to act on when it asked: what had the keyboard, and the button Return presses. The device
/// presses the key only while both still are that; a member left out means there was none.
public struct ExpectedKeys: Codable, Equatable, Sendable {
  public let focused: ExpectedElement?
  public let `default`: ExpectedElement?

  public init(focused: ExpectedElement?, default standing: ExpectedElement?) {
    self.focused = focused
    self.default = standing
  }
}

/// What `element.act` does to the element its ref names.
public enum ElementDo: String, Decodable, Sendable {
  /// Its own press action, else a click at its centre.
  case press
  /// The keyboard put in it.
  case focus
  /// Its value replaced with `text`.
  case set
  /// The keyboard put in it, then `text` typed.
  case type
  /// Scrolled into view.
  case show
  /// A menu item picked by `item`, a path of names: from the app's menu bar, or from the menu this element opens.
  case pick
}

/// `element.at`: what the index would list at a point, asked before a click there is judged.
public struct ElementAtParams: Decodable, Sendable {
  public let session: String
  public let x: Double
  public let y: Double
}

public struct ElementAtResult: Encodable, Equatable, Sendable {
  /// The control at the point, named or not; none when nothing the index lists is there.
  public let element: ExpectedElement?

  public init(element: ExpectedElement?) {
    self.element = element
  }
}

/// What the device used to act on an element: Accessibility's own action on it, or the pointer at its middle.
public enum ActMeans: String, Encodable, Sendable {
  case accessibility, pointer
}

/// What the element read as after an act, against what it read as before: its role, name, value and states.
public enum ActEffect: String, Encodable, Sendable {
  case changed, same
  /// No longer there to read.
  case gone
}

/// What an act changed around the element it was done to: the things a press is usually for. Facts read from the
/// app before and after, never a judgment of whether the act did what was meant.
public enum SceneChange: String, Encodable, Equatable, Sendable {
  case windowOpened = "window_opened"
  case windowClosed = "window_closed"
  /// A sheet or a popover on the window in front.
  case dialogOpened = "dialog_opened"
  case dialogClosed = "dialog_closed"
  case focusMoved = "focus_moved"
}

/// How an app stands around any one element: how many windows it has, how many sheets or popovers are on the one in
/// front, and what has the keyboard.
public struct SceneReading<Element: Equatable>: Equatable {
  public let windows: Int
  public let dialogs: Int
  public let focus: Element?

  public init(windows: Int, dialogs: Int, focus: Element?) {
    self.windows = windows
    self.dialogs = dialogs
    self.focus = focus
  }

  /// What is different now, in the order it is said.
  public func changes(since before: SceneReading) -> [SceneChange] {
    var out: [SceneChange] = []
    if windows > before.windows { out.append(.windowOpened) }
    if windows < before.windows { out.append(.windowClosed) }
    if dialogs > before.dialogs { out.append(.dialogOpened) }
    if dialogs < before.dialogs { out.append(.dialogClosed) }
    if focus != before.focus { out.append(.focusMoved) }
    return out
  }
}

/// `element.act`'s answer: what was done, by what means, and what the element read as afterwards. Said of every
/// act alike; nothing here is a judgment of whether the act did what was meant.
public struct ElementActResult: Encodable, Sendable {
  public let cursor: Point
  /// True when the app was asked and had not answered: it may have acted, or may yet. KOS looks before repeating.
  public let unconfirmed: Bool?
  /// How the element was acted on; none for a pick from the menu bar, which names no element.
  public let by: ActMeans?
  /// Whether the element reads differently now; none when it could not be read before, or the app had not answered.
  public let effect: ActEffect?
  /// For `set`: whether the field now reads as the text set. None where its value cannot be read.
  public let holds: Bool?
  /// What changed around the element (`SceneChange`); left out when nothing did.
  public let around: [SceneChange]?

  public init(cursor: Point, unconfirmed: Bool, by: ActMeans? = nil, effect: ActEffect? = nil, holds: Bool? = nil, around: [SceneChange] = []) {
    self.cursor = cursor
    self.unconfirmed = unconfirmed ? true : nil
    self.by = by
    self.effect = effect
    self.holds = holds
    self.around = around.isEmpty ? nil : around
  }
}

/// What a control reads as at one moment, by the index's own rules: what an act's effect is told from.
public struct ElementReading: Equatable, Sendable {
  public let role: String
  public let name: String
  /// Never a password field's, nor a field's KOS typed a secret into. Kept on the device: only whether it changed,
  /// or reads as what was set, is ever said.
  public let value: String?
  public let enabled: Bool
  public let focused: Bool
  public let selected: Bool
  public let expanded: Bool?

  /// Whether the value reads as `text`: line ends, and the space around the whole, are the field's own.
  public func holds(_ text: String) -> Bool? {
    value.map { Self.plain($0) == Self.plain(text) }
  }

  private static func plain(_ text: String) -> String {
    text.replacingOccurrences(of: "\r\n", with: "\n").trimmingCharacters(in: .whitespacesAndNewlines)
  }
}

public struct ElementActParams: Decodable, Sendable {
  public let session: String
  public let ref: String?
  public let `do`: ElementDo
  public let text: String?
  public let item: String?
  public let expect: ExpectedElement?
}

/// Words from the screen as one line of the index: control characters and runs of white space are one space, and it
/// is cut to `max` with an ellipsis. KOS reads an element's name back by the same rule (`oneLine`, protocol.ts), so
/// the name it judged and sends back as `expect` is the name found here: what is blank and how length is counted
/// (UTF-16 units, as KOS counts) are kept the same on both sides.
public enum IndexWords {
  public static func line(_ text: String?, max: Int) -> String {
    guard let text else { return "" }
    var out = ""
    var gap = false
    for scalar in text.unicodeScalars {
      let blank = scalar.properties.isWhitespace || scalar.value < 0x20 || scalar.value == 0x7F || scalar.value == 0xFEFF
      if blank {
        gap = !out.isEmpty
      } else {
        if gap { out.unicodeScalars.append(" ") }
        gap = false
        out.unicodeScalars.append(scalar)
      }
    }
    guard out.utf16.count > max else { return out }
    var cut = ""
    var units = 0
    for character in out {
      units += character.utf16.count
      if units > max - 1 { break }
      cut.append(character)
    }
    return cut + "…"
  }
}
