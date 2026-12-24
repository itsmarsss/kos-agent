import Foundation

/// What one look is taken of.
public struct IndexScene<Element> {
  /// The app whose window is read: the one in front, or the one whose window the session was given.
  public var pid: Int32
  /// The session's one window, in global points, for a session given one; nil for the screen, where the app's
  /// focused window is read.
  public var window: Rect?
  /// The session's coordinates: what is listed is on it, and each frame is said in it.
  public var space: Space
  /// What a picture blacks out (SecretDesk.masks), in global points: nothing under one is listed.
  public var masks: [Rect]
  /// The fields KOS typed a secret into: listed as password fields are, never read.
  public var withheld: [Element]

  public init(pid: Int32, window: Rect? = nil, space: Space, masks: [Rect] = [], withheld: [Element] = []) {
    self.pid = pid
    self.window = window
    self.space = space
    self.masks = masks
    self.withheld = withheld
  }
}

/// The element a ref names, as it is now: checked to be what KOS judged it to be before anything is done to it.
public struct IndexTarget<Element> {
  public let ref: String
  public let element: Element
  public let role: IndexRole
  public let name: String
  /// A password field, or one KOS typed a secret into: never read, never typed into but by keys.secret.
  public let secure: Bool
  public let enabled: Bool
  /// The part of it on the session's screen, in global points; nil when none of it is.
  public let frame: Rect?
  /// A control whose press shows a menu or a list of choices, by what Accessibility says it is (`MenuPath.opens`):
  /// the only kind `pick` presses open.
  public let opensMenu: Bool

  /// Where a click on it lands.
  public var centre: Point? { frame.map { Point(x: $0.x + $0.width / 2, y: $0.y + $0.height / 2) } }
  /// How a refusal names it: by its ref alone. Its name is the screen's words, which KOS reads only inside the
  /// index's fence, never in a refusal.
  public var said: String { "@\(ref)" }

  /// The text an action sets in it or types into it: only into a field, never a secure one (keys.secret is the only
  /// way into those), and no longer than keys.type takes.
  public func taking(_ text: String?) throws -> String {
    if secure {
      throw DeviceError(.secureInput, "\(said) is a password field, or holds a secret KOS typed. KOS does not type there.")
    }
    guard role.isField else { throw DeviceError.badRequest("\(said) takes no text.") }
    guard let text, text.count <= Limits.typedCharacters else {
      throw DeviceError.badRequest("text is needed, at most \(Limits.typedCharacters) characters.")
    }
    return text
  }
}

/// An element keeps its ref while it is listed, look after look, and a ref is never given to another: a plan made
/// from one look still points at the same things after the next, and a ref whose element has gone points at nothing.
struct RefTable<Element: Equatable> {
  private var listed: [(ref: String, element: Element)] = []
  private var next = 1

  /// The refs of a new look's elements, in order; only these hold from now on.
  mutating func assign(_ elements: [Element]) -> [String] {
    let before = listed
    listed = elements.map { element in
      if let kept = before.first(where: { $0.element == element }) { return kept }
      defer { next += 1 }
      return ("e\(next)", element)
    }
    return listed.map(\.ref)
  }

  func element(_ ref: String) -> Element? {
    listed.first { $0.ref == ref }?.element
  }

  mutating func clear() {
    listed = []
    next = 1
  }
}

/// A window as KOS reads it: its controls and its words, trimmed and capped, each control with a ref.
///
/// Read through Accessibility: the app's focused window (or the session's one window), a sheet's or a popover's
/// elements marked as a dialog's, an open menu's as that menu's. Left out: what is off the session's screen, what
/// says nothing (an unnamed button, a decoration), and words a control already said as its name. Never read: a
/// password field's value or anything under it, a field KOS typed a secret into, the value of a field named for a
/// secret, and anything a picture would black out. The walk is cut at a budget of elements, depth and time, and the
/// list at a budget of controls and characters, so one look costs what a step can afford.
///
/// Not tied to an actor: a look is made away from the main thread while the session may end on it, so the refs are
/// kept under a lock.
public final class ScreenIndexer<Access: TreeAccess>: @unchecked Sendable {
  public let budget: IndexBudget
  private let access: Access
  private let clock: () -> TimeInterval
  private var refs = RefTable<Access.Element>()
  private let lock = NSLock()

  /// Roles that open over a window and wait on the owner: their elements come under their name.
  static var dialogRoles: Set<String> { ["AXSheet", "AXPopover"] }
  /// Roles that are a control only when they are named and take a press (a clickable group on a page, an image).
  static var pressedIfNamed: Set<String> { ["AXGroup", "AXImage", "AXCell", "AXUnknown", "AXGenericElement", "AXLayoutItem"] }
  /// The least share of the window a leaf the tree does not describe must draw to count as opaque.
  static var opaqueLeaf: Double { 0.05 }
  /// How far a window's frame may be from the session's window, in points, and still be it.
  static var windowSlack: Double { 2 }
  /// How deep the words of an unnamed control are looked for.
  static var gatherDepth: Int { 3 }

  public init(_ access: Access, budget: IndexBudget = IndexBudget(), clock: @escaping () -> TimeInterval = { ProcessInfo.processInfo.systemUptime }) {
    self.access = access
    self.budget = budget
    self.clock = clock
  }

  /// The session is over: its refs name nothing, and the next session's start from one.
  public func forget() {
    lock.withLock { refs.clear() }
  }

  // MARK: A look

  public func look(_ scene: IndexScene<Access.Element>) -> ScreenIndex {
    let app = access.application(scene.pid)
    var draft = Draft(deadline: clock() + budget.seconds, masks: scene.masks, withheld: scene.withheld)
    // An open menu first: the screen is waiting on it, and it may hang outside its window.
    let menus = menuBar(of: app)
    draft.clip = scene.space.display
    for menu in menus.open + contextMenus(of: app) {
      for child in access.children(of: menu.element) { walk(child, depth: 1, group: .menu(menu.name), &draft) }
    }
    let window = window(of: app, at: scene.window)
    var title: String?
    var area = 0.0
    if let window, let facts = access.facts(of: window), let clip = (scene.window ?? facts.frame)?.intersection(scene.space.display) {
      title = IndexWords.line(facts.title, max: budget.name)
      draft.clip = clip
      area = clip.width * clip.height
      if let standing = access.element("AXDefaultButton", of: window) { draft.defaults.append(standing) }
      for child in access.children(of: window) { walk(child, depth: 1, group: .window, &draft) }
    }
    let controls = draft.items.compactMap(\.element)
    let assigned = lock.withLock { refs.assign(controls) }
    guard window != nil || !draft.items.isEmpty else { return .nothing }
    let standing = standing(in: scene)
    var ref = assigned.makeIterator()
    let elements = draft.items.map { item in
      IndexedElement(
        ref: item.element == nil ? nil : ref.next(), role: item.role.rawValue, name: item.name.isEmpty ? nil : item.name,
        value: item.value.isEmpty ? nil : item.value, states: item.states.isEmpty ? nil : item.states,
        frame: item.frame.map { scene.space.fromGlobal($0) }, dialog: item.group.dialog, menu: item.group.menu)
    }
    let thin = draft.controls < budget.thinControls || (area > 0 && draft.opaque >= budget.opaqueShare * area)
    return ScreenIndex(
      elements: elements, total: draft.total, window: title.flatMap { $0.isEmpty ? nil : $0 }, menus: menus.titles.isEmpty ? nil : menus.titles,
      cut: draft.cut ? true : nil, thin: thin ? true : nil, keys: standing)
  }

  /// Where an element sits, as the index says it.
  private enum Group: Equatable {
    case window
    case dialog(String)
    case menu(String)

    var dialog: String? { if case .dialog(let name) = self { return name } else { return nil } }
    var menu: String? { if case .menu(let name) = self { return name } else { return nil } }
  }

  private struct Item {
    /// The element, for a control; nil for words.
    let element: Access.Element?
    let role: IndexRole
    let name: String
    var value = ""
    var states: [String] = []
    /// The part of it on the screen, in global points; a control's only.
    var frame: Rect?
    let group: Group
  }

  private struct Draft {
    let deadline: TimeInterval
    let masks: [Rect]
    let withheld: [Access.Element]
    /// What the elements being walked must be on to be listed, in global points.
    var clip = Rect(x: 0, y: 0, width: 0, height: 0)
    var items: [Item] = []
    var controls = 0
    var total = 0
    var characters = 0
    var nodes = 0
    var cut = false
    /// Points of the window drawn by leaves the tree says nothing of.
    var opaque = 0.0
    /// Words already said, as a control's name or on their own.
    var said: Set<String> = []
    /// The buttons Return presses: the window's, and each open dialog's.
    var defaults: [Access.Element] = []
  }

  private func walk(_ element: Access.Element, depth: Int, group: Group, _ draft: inout Draft) {
    guard draft.nodes < budget.nodes, depth <= budget.depth, clock() < draft.deadline else {
      draft.cut = true
      return
    }
    draft.nodes += 1
    guard let facts = access.facts(of: element) else { return }
    let seen = facts.frame.flatMap { visible($0, in: draft.clip) }
    // Off the screen, and so is what is in it. An element with no place of its own may still hold ones that have.
    if facts.frame != nil, seen == nil { return }
    if isSecure(element, facts, draft.withheld) {
      // Listed, so KOS knows it is there; nothing of it or under it is read.
      if let seen { add(Item(element: element, role: .textbox, name: ownName(facts, .textbox), states: states(element, facts, .textbox, tick: nil, secure: true, draft), frame: seen, group: group), &draft) }
      return
    }
    var group = group
    if Self.dialogRoles.contains(facts.role) {
      group = .dialog(dialogName(element, facts))
      if let standing = access.element("AXDefaultButton", of: element) { draft.defaults.append(standing) }
    }
    guard let role = IndexRole.of(role: facts.role, subrole: facts.subrole) else {
      let children = access.shown(in: element, role: facts.role)
      if let seen, !masked(seen, draft.masks), Self.pressedIfNamed.contains(facts.role), !ownName(facts, .button).isEmpty, access.canPress(element) {
        add(Item(element: element, role: .button, name: ownName(facts, .button), states: states(element, facts, .button, tick: nil, secure: false, draft), frame: seen, group: group), &draft)
      } else if children.isEmpty, let seen, seen.width * seen.height >= Self.opaqueLeaf * draft.clip.width * draft.clip.height {
        draft.opaque += seen.width * seen.height
      }
      for child in children { walk(child, depth: depth + 1, group: group, &draft) }
      return
    }
    // What a picture would black out is not said in words either.
    if let seen, masked(seen, draft.masks) { return }
    if role.isWords {
      guard seen != nil else { return }
      let words = role == .text ? IndexWords.line(access.value(of: element) ?? facts.title, max: budget.text) : named(element, facts, role).name
      addWords(IndexWords.line(words, max: budget.text), role, group, &draft)
      return
    }
    guard let seen else { return walkInside(element, role, depth: depth, group: group, &draft) }
    draft.total += 1
    // Past the cap a control is counted and nothing more is asked of it.
    guard draft.controls < budget.controls, !draft.cut else { return walkInside(element, role, depth: depth, group: group, &draft) }
    let (name, pieces) = named(element, facts, role)
    if name.isEmpty, role.needsName {
      draft.total -= 1
      return walkInside(element, role, depth: depth, group: group, &draft)
    }
    var item = Item(element: element, role: role, name: name, frame: seen, group: group)
    // A field named for a secret (a card, a token) keeps its value to itself, as a page's index hides it.
    if role.isValued, !SecretName.matches(name) {
      item.value = IndexWords.line(access.value(of: element), max: facts.role == "AXTextArea" ? budget.longValue : budget.value)
    }
    item.states = states(element, facts, role, tick: role.isTicked ? access.value(of: element) : nil, secure: false, draft)
    add(item, &draft)
    if role.isContainer { draft.said.formUnion(pieces) }
    walkInside(element, role, depth: depth, group: group, &draft)
  }

  /// A row holds controls of its own, each listed in its own right; any other control is a leaf of the index.
  private func walkInside(_ element: Access.Element, _ role: IndexRole, depth: Int, group: Group, _ draft: inout Draft) {
    guard role.isContainer else { return }
    for child in access.children(of: element) { walk(child, depth: depth + 1, group: group, &draft) }
  }

  private func add(_ item: Item, _ draft: inout Draft) {
    guard spend(item.name.count + item.value.count, &draft) else { return }
    draft.items.append(item)
    draft.controls += 1
    if !item.name.isEmpty { draft.said.insert(item.name) }
  }

  private func addWords(_ words: String, _ role: IndexRole, _ group: Group, _ draft: inout Draft) {
    guard !words.isEmpty, !draft.said.contains(words), spend(words.count, &draft) else { return }
    draft.items.append(Item(element: nil, role: role, name: words, group: group))
    draft.said.insert(words)
  }

  /// Whether there is room for this many characters more; once there is not, the index is cut there.
  private func spend(_ characters: Int, _ draft: inout Draft) -> Bool {
    guard !draft.cut, draft.characters + characters <= budget.characters else {
      draft.cut = true
      return false
    }
    draft.characters += characters
    return true
  }

  // MARK: What an element is

  private func isSecure(_ element: Access.Element, _ facts: ElementFacts, _ withheld: [Access.Element]) -> Bool {
    facts.subrole == SecureField.subrole || withheld.contains(element)
  }

  /// The name an element gives itself: its title, its label, and for a field its placeholder.
  private func ownName(_ facts: ElementFacts, _ role: IndexRole) -> String {
    for own in [facts.title, facts.label, role.isField ? facts.placeholder : nil] {
      let line = IndexWords.line(own, max: budget.name)
      if !line.isEmpty { return line }
    }
    return ""
  }

  /// An element's name: its own, else the words inside it (a row's cells, a button drawn from a label), each also
  /// given apart so they are not said again under it.
  private func named(_ element: Access.Element, _ facts: ElementFacts, _ role: IndexRole) -> (name: String, pieces: [String]) {
    let own = ownName(facts, role)
    if !own.isEmpty || role.isField || role == .slider || role == .spinbutton { return (own, []) }
    var pieces: [String] = []
    // In the order they are read on the screen: what is inside an element comes before what follows it.
    var queue = access.children(of: element).map { ($0, 1) }
    var asked = 0
    while !queue.isEmpty, asked < budget.gathered {
      let (child, depth) = queue.removeFirst()
      asked += 1
      guard let inner = access.facts(of: child), inner.subrole != SecureField.subrole else { continue }
      switch IndexRole.of(role: inner.role, subrole: inner.subrole) {
      case .text?:
        pieces.append(IndexWords.line(access.value(of: child) ?? inner.title, max: budget.text))
      case .some:
        // A control inside is listed in its own right, under its own name.
        continue
      case nil:
        let said = IndexWords.line(inner.title ?? inner.label, max: budget.text)
        if !said.isEmpty { pieces.append(said) } else if depth < Self.gatherDepth { queue.insert(contentsOf: access.children(of: child).map { ($0, depth + 1) }, at: 0) }
      }
    }
    pieces.removeAll(where: \.isEmpty)
    return (IndexWords.line(pieces.joined(separator: " "), max: budget.name), pieces)
  }

  private func dialogName(_ element: Access.Element, _ facts: ElementFacts) -> String {
    let own = ownName(facts, .button)
    if !own.isEmpty { return own }
    let words = named(element, ElementFacts(role: facts.role), .button).pieces.first ?? ""
    return words.isEmpty ? "dialog" : IndexWords.line(words, max: budget.name)
  }

  private func states(_ element: Access.Element, _ facts: ElementFacts, _ role: IndexRole, tick: String?, secure: Bool, _ draft: Draft) -> [String] {
    var out: [String] = []
    if !facts.enabled { out.append("disabled") }
    if facts.focused { out.append("focused") }
    switch (role, tick) {
    case (.tab, "1"): out.append("selected")
    case (.tab, _): break
    case (_, "1"): out.append("checked")
    case (_, "0"): out.append("unchecked")
    case (_, "2"): out.append("mixed")
    default: break
    }
    if facts.selected, !out.contains("selected") { out.append("selected") }
    if let expanded = facts.expanded { out.append(expanded ? "expanded" : "collapsed") }
    if secure { out.append("secure") }
    if draft.defaults.contains(element) { out.append("default") }
    return out
  }

  /// The part of a frame that is on the clip, when enough of it is to press.
  private func visible(_ frame: Rect, in clip: Rect) -> Rect? {
    guard let part = frame.intersection(clip), part.width >= budget.minSide, part.height >= budget.minSide else { return nil }
    return part
  }

  private func masked(_ frame: Rect, _ masks: [Rect]) -> Bool {
    let centre = Point(x: frame.x + frame.width / 2, y: frame.y + frame.height / 2)
    return masks.contains { $0.insetBy(-SecretMask.pad).contains(centre) }
  }

  // MARK: The roots

  /// The window read: the session's own by its frame, else the one with focus, else the app's main or first.
  private func window(of app: Access.Element, at frame: Rect?) -> Access.Element? {
    guard let frame else {
      return access.element("AXFocusedWindow", of: app) ?? access.element("AXMainWindow", of: app) ?? access.elements("AXWindows", of: app).first
    }
    return access.elements("AXWindows", of: app).first { window in
      guard let at = access.facts(of: window)?.frame else { return false }
      return abs(at.x - frame.x) <= Self.windowSlack && abs(at.y - frame.y) <= Self.windowSlack
        && abs(at.width - frame.width) <= Self.windowSlack && abs(at.height - frame.height) <= Self.windowSlack
    }
  }

  /// The app's menus by name, and each one open now. The Apple menu is the system's, not the app's, and is left out.
  private func menuBar(of app: Access.Element) -> (titles: [String], open: [(name: String, element: Access.Element)]) {
    guard let bar = access.element("AXMenuBar", of: app) else { return ([], []) }
    var titles: [String] = []
    var open: [(String, Access.Element)] = []
    for item in access.children(of: bar).prefix(30) {
      guard let facts = access.facts(of: item) else { continue }
      let title = IndexWords.line(facts.title, max: 40)
      guard !title.isEmpty, title != "Apple" else { continue }
      titles.append(title)
      if facts.selected { open.append(contentsOf: MenuPath.menus(under: item, access).map { (title, $0) }) }
    }
    return (titles, open)
  }

  /// A menu opened on its own (a context menu, a pop-up's): the app holds it beside its windows.
  private func contextMenus(of app: Access.Element) -> [(name: String, element: Access.Element)] {
    MenuPath.menus(under: app, access).map { ("menu", $0) }
  }

  // MARK: What an element is, by itself

  /// How far up from an element the control it belongs to is looked for.
  static var climb: Int { 12 }

  /// A control as the index names it, wherever it was found.
  private struct Described {
    let element: Access.Element
    let role: IndexRole
    let name: String
    let secure: Bool
    let facts: ElementFacts

    var expected: ExpectedElement { ExpectedElement(role: role.rawValue, name: name) }
  }

  /// The control an element is, by the walk's own rules: a role the index lists, a password field, or a group that
  /// takes a press. Named or not; nil for words, containers and decorations.
  private func described(_ element: Access.Element, _ facts: ElementFacts, _ withheld: [Access.Element]) -> Described? {
    if isSecure(element, facts, withheld) { return Described(element: element, role: .textbox, name: ownName(facts, .textbox), secure: true, facts: facts) }
    if let role = IndexRole.of(role: facts.role, subrole: facts.subrole) {
      return role.isWords ? nil : Described(element: element, role: role, name: named(element, facts, role).name, secure: false, facts: facts)
    }
    guard Self.pressedIfNamed.contains(facts.role), access.canPress(element) else { return nil }
    return Described(element: element, role: .button, name: ownName(facts, .button), secure: false, facts: facts)
  }

  /// The control an element is or sits in: itself, else the nearest above it, short of its window.
  private func control(around element: Access.Element?, _ withheld: [Access.Element]) -> Described? {
    var at = element
    for _ in 0..<Self.climb {
      guard let e = at, let facts = access.facts(of: e), facts.role != "AXWindow", facts.role != "AXApplication" else { return nil }
      if let found = described(e, facts, withheld) { return found }
      at = access.element("AXParent", of: e)
    }
    return nil
  }

  /// What a control reads as now, for an act's effect to be told from: nil once it is gone or is no control.
  public func reading(of target: IndexTarget<Access.Element>, in scene: IndexScene<Access.Element>) -> ElementReading? {
    guard let facts = access.facts(of: target.element), let found = described(target.element, facts, scene.withheld) else { return nil }
    return ElementReading(
      role: found.role.rawValue, name: found.name, value: found.secure ? nil : access.value(of: target.element),
      enabled: facts.enabled, focused: facts.focused, selected: facts.selected, expanded: facts.expanded)
  }

  /// How the app stands around any one element now, for what an act changed there to be told from.
  public func surroundings(in scene: IndexScene<Access.Element>) -> SceneReading<Access.Element> {
    let app = access.application(scene.pid)
    let dialogs = window(of: app, at: scene.window).map { window in
      access.children(of: window).filter { access.facts(of: $0).map { Self.dialogRoles.contains($0.role) } ?? false }.count
    } ?? 0
    return SceneReading(windows: access.elements("AXWindows", of: app).count, dialogs: dialogs, focus: access.element("AXFocusedUIElement", of: app))
  }

  // MARK: What a key or a click at a point would act on

  /// What has the keyboard in the app, and the button Return presses: the front sheet's default, else the window's.
  /// A look says them, and a key KOS judged by them is pressed only while they are still so.
  public func standing(in scene: IndexScene<Access.Element>) -> ExpectedKeys {
    let app = access.application(scene.pid)
    let focused = control(around: access.element("AXFocusedUIElement", of: app), scene.withheld)
    var standing: Access.Element?
    if let window = window(of: app, at: scene.window) {
      let sheets = access.children(of: window).filter { access.facts(of: $0).map { Self.dialogRoles.contains($0.role) } ?? false }
      standing = sheets.lazy.compactMap { self.access.element("AXDefaultButton", of: $0) }.first ?? access.element("AXDefaultButton", of: window)
    }
    let pressed = standing.flatMap { element in access.facts(of: element).flatMap { described(element, $0, scene.withheld) } }
    return ExpectedKeys(focused: focused?.expected, default: pressed?.expected)
  }

  /// Refused as stale unless what has the keyboard and what Return presses are what KOS judged them to be.
  public func check(keys expect: ExpectedKeys?, in scene: IndexScene<Access.Element>) throws {
    guard let expect else { return }
    if standing(in: scene) != expect {
      throw DeviceError(.stale, "The keyboard is not where it was when you looked, or Return now presses something else.")
    }
  }

  /// The control at a point of the screen (global points), as the index would name it; nil when the point is on
  /// another app, or on nothing the index lists.
  /// How far up an element's window is looked for, where it does not name it itself.
  static var reach: Int { 60 }

  /// Whether an element is the checked app's. Its own process says so for most; a web page's content and an open or
  /// save panel are served by another process and sit in the app's window, so the window it names, or the first
  /// ancestor of the app's own process, says so for those. Another app's element has neither: its windows and
  /// every ancestor are its own, so a hidden app's stays out of reach.
  func belongs(_ element: Access.Element, to scene: IndexScene<Access.Element>) -> Bool {
    if access.pid(of: element) == scene.pid { return true }
    if let window = access.element("AXWindow", of: element), access.pid(of: window) == scene.pid { return true }
    var at = access.element("AXParent", of: element)
    for _ in 0..<Self.reach {
      guard let e = at else { return false }
      if access.pid(of: e) == scene.pid { return true }
      at = access.element("AXParent", of: e)
    }
    return false
  }

  public func at(_ point: Point, in scene: IndexScene<Access.Element>) -> ExpectedElement? {
    guard let hit = access.element(at: point), belongs(hit, to: scene) else { return nil }
    return control(around: hit, scene.withheld)?.expected
  }

  /// Refused as stale unless what is at the point is what KOS judged to be there.
  public func check(point: Point, expect: ExpectedElement?, in scene: IndexScene<Access.Element>) throws {
    guard let expect else { return }
    if (at(point, in: scene) ?? .nothingListed) != expect {
      throw DeviceError(.stale, "What is at that point is not what it was when you looked.")
    }
  }

  // MARK: A ref, acted on

  /// The element a ref names, as it is now. Stale when the last look did not list it, when it has gone, when it is
  /// not in the app the scene was checked for (the app in front changed), or when it is no longer what KOS judged
  /// it to be (`expect`): what was approved is what is acted on, or nothing is.
  public func target(_ ref: String, expect: ExpectedElement?, in scene: IndexScene<Access.Element>) throws -> IndexTarget<Access.Element> {
    guard let element = lock.withLock({ refs.element(ref) }), let facts = access.facts(of: element) else {
      throw DeviceError(.stale, "@\(ref) is no longer on the screen.")
    }
    guard belongs(element, to: scene) else {
      throw DeviceError(.stale, "@\(ref) is in an app that is no longer the one in front.")
    }
    let found = described(element, facts, scene.withheld)
    let role = found?.role ?? .button
    let name = found?.name ?? ""
    if let expect, expect != ExpectedElement(role: role.rawValue, name: name) {
      throw DeviceError(.stale, "@\(ref) is not what it was when you looked.")
    }
    let clip = scene.window.flatMap { $0.intersection(scene.space.display) } ?? scene.space.display
    return IndexTarget(
      ref: ref, element: element, role: role, name: name, secure: found?.secure ?? false, enabled: facts.enabled,
      frame: facts.frame.flatMap { visible($0, in: clip) }, opensMenu: MenuPath.opens(role: facts.role, subrole: facts.subrole))
  }

  /// Whether a click at the target's middle would land on it: what is there is the element or something inside it,
  /// not a sheet or another window over it.
  public func uncovered(_ target: IndexTarget<Access.Element>) -> Bool {
    guard let centre = target.centre else { return false }
    var at = access.element(at: centre)
    for _ in 0..<Self.climb {
      guard let e = at else { return false }
      if e == target.element { return true }
      at = access.element("AXParent", of: e)
    }
    return false
  }
}

/// A field's name that says it holds a secret: its value is not said, as a page's index does not say it.
public enum SecretName {
  private static let pattern = try? NSRegularExpression(
    pattern: "password|passcode|passphrase|card|cvc|cvv|csc|security.?code|social.?security|token|api.?key|secret|(^|[^a-z])(pin|otp|ssn)([^a-z]|$)",
    options: [.caseInsensitive])

  public static func matches(_ name: String) -> Bool {
    pattern?.firstMatch(in: name, range: NSRange(name.startIndex..., in: name)) != nil
  }
}
