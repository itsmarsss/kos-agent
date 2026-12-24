import Foundation

/// What is done to an element through Accessibility, and what its answer means: the rules, apart from the pointer
/// and the keys that take over where an app does not answer to Accessibility.
public struct ElementHands<Access: TreeAccess> {
  private let access: Access

  /// How far up from what has the keyboard the element asked to take it is looked for.
  static var within: Int { 8 }

  /// How many times the keyboard is looked for in an element before it is said not to be there: an app (a web
  /// page, an Electron window) may move it a moment after it says it will.
  static var looks: Int { 6 }
  /// How many times an element is read after an act before it is said to read the same: a tenth of a second in all,
  /// so every act by ref costs that at most.
  static var effectLooks: Int { 3 }
  /// What passes between two looks.
  private let pause: () -> Void

  /// `pause`: the wait between two looks for the keyboard; a twentieth of a second, off the main thread.
  public init(_ access: Access, pause: @escaping () -> Void = { Thread.sleep(forTimeInterval: 0.05) }) {
    self.access = access
    self.pause = pause
  }

  /// How a press, a scroll into view or a pick ended.
  public enum Done: Equatable, Sendable {
    case done
    /// Asked, and the app had not answered: it may have acted or may yet, so it is never done again another way.
    case unconfirmed
    /// The app does not take it by Accessibility: the pointer or the keys do it, where they can.
    case byHand
  }

  /// The element's own press, where it has one.
  public func press(_ target: IndexTarget<Access.Element>) -> Done {
    guard access.canPress(target.element) else { return .byHand }
    return Self.done(access.press(target.element))
  }

  public func show(_ target: IndexTarget<Access.Element>) -> Done {
    Self.done(access.show(target.element))
  }

  /// A menu item picked by its own press. One the app does not take is a failure, not a click: a menu that is not
  /// open has nowhere to click.
  public func pick(_ item: Access.Element) throws -> Done {
    let done = Self.done(access.press(item))
    if done == .byHand { throw DeviceError(.badRequest, "The app did not take the pick.") }
    return done
  }

  private static func done(_ outcome: ActOutcome) -> Done {
    switch outcome {
    case .taken: return .done
    case .unanswered: return .unconfirmed
    case .refused: return .byHand
    }
  }

  /// The keyboard asked into the element; true only when the app says it took it and the element then has it.
  public func focus(_ target: IndexTarget<Access.Element>, pid: Int32) -> Bool {
    access.focus(target.element) && takesFocus(target, pid: pid)
  }

  /// Whether a control that did not take the keyboard by Accessibility may be clicked to give it: only a field,
  /// where a click puts the caret and does nothing else. A click on any other control is a press of it.
  public static func clicksForFocus(_ role: IndexRole) -> Bool {
    role.isField
  }

  /// Whether the element has the keyboard now or within a few short looks.
  public func takesFocus(_ target: IndexTarget<Access.Element>, pid: Int32) -> Bool {
    for look in 0..<Self.looks {
      if look > 0 { pause() }
      if holdsFocus(target, pid: pid) { return true }
    }
    return false
  }

  /// Whether the element has the keyboard: it, or something inside it (a field's own text), is what the app says
  /// has focus. Checked before anything is typed, since an app may say yes to a focus it did not move.
  public func holdsFocus(_ target: IndexTarget<Access.Element>, pid: Int32) -> Bool {
    var at = access.element("AXFocusedUIElement", of: access.application(pid))
    for _ in 0..<Self.within {
      guard let e = at else { return false }
      if e == target.element { return true }
      at = access.element("AXParent", of: e)
    }
    return false
  }

  /// Refused as stale unless the element has the keyboard, or takes it within a few looks: what is typed next
  /// would land somewhere else.
  public func requireFocus(_ target: IndexTarget<Access.Element>, pid: Int32) throws {
    guard takesFocus(target, pid: pid) else {
      throw DeviceError(.stale, "\(target.said) did not take the keyboard, so nothing was typed.")
    }
  }

  /// A field's value replaced from outside; true when the app says it took it. Whether the field then holds it is
  /// read apart and said (`ElementReading.holds`), never assumed.
  public func set(_ text: String, in target: IndexTarget<Access.Element>) -> Bool {
    access.setValue(text, of: target.element)
  }

  /// What an act changed around its element, read a few short looks apart, since a sheet takes a moment to go or
  /// come: the first difference seen, or none.
  public func changes<E: Equatable>(since before: SceneReading<E>, _ read: () -> SceneReading<E>) -> [SceneChange] {
    for look in 0..<Self.effectLooks {
      if look > 0 { pause() }
      let now = read().changes(since: before)
      if !now.isEmpty { return now }
    }
    return []
  }

  /// What an act did to the element it was done to, as far as the element says: read a few short looks apart, since
  /// an app may show a change a moment late. None when it could not be read before the act.
  public func effect(since before: ElementReading?, _ read: () -> ElementReading?) -> ActEffect? {
    guard let before else { return nil }
    for look in 0..<Self.effectLooks {
      if look > 0 { pause() }
      guard let now = read() else { return .gone }
      if now != before { return .changed }
    }
    return .same
  }
}
