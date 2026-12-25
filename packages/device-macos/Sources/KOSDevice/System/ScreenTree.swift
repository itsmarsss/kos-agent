import ApplicationServices
import DeviceCore

/// TreeAccess over the system's Accessibility API: what the element index reads a window through and acts on it by.
/// Only the calls; what is listed, what is never read and when a ref is stale are ScreenIndexer's, in DeviceCore.
final class ScreenTree: TreeAccess, @unchecked Sendable {
  /// How long an app is given to answer each question, and to take an action. A walk asks hundreds of questions,
  /// so one that hangs must not spend the look; an action may open a sheet before it answers.
  private static let timeout: Float = 0.15
  private static let actionTimeout: Float = 1
  private static let system = AXUIElementCreateSystemWide()

  /// What `facts` reads of an element, in one message to its app. Never its value.
  private static let read: [String] = [
    kAXRoleAttribute, kAXSubroleAttribute, kAXTitleAttribute, kAXDescriptionAttribute, kAXPlaceholderValueAttribute, kAXPositionAttribute,
    kAXSizeAttribute, kAXEnabledAttribute, kAXFocusedAttribute, kAXSelectedAttribute, kAXExpandedAttribute, kAXTitleUIElementAttribute,
  ]
  /// Lists that say which of their children are on the screen: those are walked, not the thousands scrolled away.
  private static let visibleChildren: [String: String] = ["AXTable": kAXVisibleRowsAttribute, "AXOutline": kAXVisibleRowsAttribute, "AXList": kAXVisibleChildrenAttribute]

  func application(_ pid: Int32) -> AXUIElement {
    timed(AXUIElementCreateApplication(pid))
  }

  func element(_ attribute: String, of element: AXUIElement) -> AXUIElement? {
    guard let value = copy(attribute, of: element), CFGetTypeID(value) == AXUIElementGetTypeID() else { return nil }
    return timed(value as! AXUIElement)
  }

  func elements(_ attribute: String, of element: AXUIElement) -> [AXUIElement] {
    (copy(attribute, of: element) as? [AXUIElement] ?? []).map(timed)
  }

  func children(of element: AXUIElement) -> [AXUIElement] {
    elements(kAXChildrenAttribute, of: element)
  }

  func shown(in element: AXUIElement, role: String) -> [AXUIElement] {
    if let visible = Self.visibleChildren[role], let shown = copy(visible, of: element) as? [AXUIElement] { return shown.map(timed) }
    return children(of: element)
  }

  func facts(of element: AXUIElement) -> ElementFacts? {
    var values: CFArray?
    guard AXUIElementCopyMultipleAttributeValues(element, Self.read as CFArray, [], &values) == .success,
          let got = values as? [Any], got.count == Self.read.count, let role = got[0] as? String else { return nil }
    var frame: Rect?
    if let origin = Self.point(got[5]), let size = Self.size(got[6]) {
      frame = Rect(x: origin.x, y: origin.y, width: size.width, height: size.height)
    }
    let description = got[3] as? String
    return ElementFacts(
      role: role, subrole: got[1] as? String, title: got[2] as? String,
      label: description?.isEmpty == false ? description : labelled(by: got[11]),
      placeholder: got[4] as? String, frame: frame, enabled: got[7] as? Bool ?? true, focused: got[8] as? Bool ?? false,
      selected: got[9] as? Bool ?? false, expanded: got[10] as? Bool)
  }

  func value(of element: AXUIElement) -> String? {
    switch copy(kAXValueAttribute, of: element) {
    case let text as String: return text
    case let number as NSNumber: return number.stringValue
    default: return nil
    }
  }

  func canPress(_ element: AXUIElement) -> Bool {
    var names: CFArray?
    guard AXUIElementCopyActionNames(element, &names) == .success else { return false }
    return (names as? [String])?.contains(kAXPressAction) == true
  }

  func element(at point: Point) -> AXUIElement? {
    var found: AXUIElement?
    guard AXUIElementCopyElementAtPosition(Self.system, Float(point.x), Float(point.y), &found) == .success else { return nil }
    return found.map(timed)
  }

  func pid(of element: AXUIElement) -> Int32? {
    var pid: pid_t = 0
    return AXUIElementGetPid(element, &pid) == .success ? pid : nil
  }

  /// Who macOS says has the keyboard: the app, and the process of its focused element. Neither, when it does not say.
  func keyboard() -> (app: Int32?, element: Int32?) {
    guard let app = element(kAXFocusedApplicationAttribute, of: Self.system) else { return (nil, nil) }
    return (pid(of: app), element(kAXFocusedUIElementAttribute, of: app).flatMap(pid))
  }

  func press(_ element: AXUIElement) -> ActOutcome {
    perform(kAXPressAction, on: element)
  }

  func focus(_ element: AXUIElement) -> Bool {
    AXUIElementSetAttributeValue(element, kAXFocusedAttribute as CFString, kCFBooleanTrue) == .success
  }

  func setValue(_ text: String, of element: AXUIElement) -> Bool {
    var settable: DarwinBoolean = false
    guard AXUIElementIsAttributeSettable(element, kAXValueAttribute as CFString, &settable) == .success, settable.boolValue else { return false }
    return AXUIElementSetAttributeValue(element, kAXValueAttribute as CFString, text as CFString) == .success
  }

  func show(_ element: AXUIElement) -> ActOutcome {
    perform("AXScrollToVisible", on: element)
  }

  /// An app that does not answer in time is said so, not counted as done or as refused: a press that opens a sheet
  /// or a menu is not answered until that closes, and an app that is hung may still do it later.
  private func perform(_ action: String, on element: AXUIElement) -> ActOutcome {
    AXUIElementSetMessagingTimeout(element, Self.actionTimeout)
    defer { AXUIElementSetMessagingTimeout(element, Self.timeout) }
    switch AXUIElementPerformAction(element, action as CFString) {
    case .success: return .taken
    case .cannotComplete: return .unanswered
    default: return .refused
    }
  }

  /// The words of the element that labels another, when it is a line of text.
  private func labelled(by value: Any) -> String? {
    guard CFGetTypeID(value as CFTypeRef) == AXUIElementGetTypeID() else { return nil }
    let label = timed(value as! AXUIElement)
    guard copy(kAXRoleAttribute, of: label) as? String == kAXStaticTextRole else { return nil }
    return copy(kAXValueAttribute, of: label) as? String ?? copy(kAXTitleAttribute, of: label) as? String
  }

  private func copy(_ attribute: String, of element: AXUIElement) -> CFTypeRef? {
    var value: CFTypeRef?
    return AXUIElementCopyAttributeValue(element, attribute as CFString, &value) == .success ? value : nil
  }

  private func timed(_ element: AXUIElement) -> AXUIElement {
    AXUIElementSetMessagingTimeout(element, Self.timeout)
    return element
  }

  private static func point(_ value: Any) -> CGPoint? {
    guard CFGetTypeID(value as CFTypeRef) == AXValueGetTypeID() else { return nil }
    var point = CGPoint.zero
    return AXValueGetValue(value as! AXValue, .cgPoint, &point) ? point : nil
  }

  private static func size(_ value: Any) -> CGSize? {
    guard CFGetTypeID(value as CFTypeRef) == AXValueGetTypeID() else { return nil }
    var size = CGSize.zero
    return AXValueGetValue(value as! AXValue, .cgSize, &size) ? size : nil
  }
}
