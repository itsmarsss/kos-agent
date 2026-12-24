import Foundation
import Testing

@testable import DeviceCore

/// An app's Accessibility tree made up for a test, by element id: 0 is the app, 1 its focused window.
final class FakeTree: TreeAccess {
  var facts: [Int: ElementFacts] = [0: ElementFacts(role: "AXApplication")]
  var kids: [Int: [Int]] = [:]
  var values: [Int: String] = [:]
  var named: [Int: [String: Int]] = [:]
  var pressable: Set<Int> = []
  /// What the app refuses when asked.
  var refuses: Set<String> = []
  private(set) var valuesAsked: [Int] = []
  private(set) var factsAsked = 0
  private(set) var did: [String] = []
  var clock: TimeInterval = 0
  /// What each question costs of the clock.
  var cost: TimeInterval = 0

  func application(_ pid: Int32) -> Int { 0 }
  func element(_ attribute: String, of element: Int) -> Int? { named[element]?[attribute] }
  func elements(_ attribute: String, of element: Int) -> [Int] { attribute == "AXWindows" ? (kids[element] ?? []).filter { facts[$0]?.role == "AXWindow" } : [] }
  func children(of element: Int) -> [Int] { kids[element] ?? [] }
  /// A table shows only the rows named in `visible`, when it names any.
  var visible: [Int: [Int]] = [:]
  func shown(in element: Int, role: String) -> [Int] { visible[element] ?? kids[element] ?? [] }
  func facts(of element: Int) -> ElementFacts? {
    factsAsked += 1
    clock += cost
    return facts[element]
  }
  func value(of element: Int) -> String? {
    valuesAsked.append(element)
    return values[element]
  }
  func canPress(_ element: Int) -> Bool { pressable.contains(element) }
  /// Elements of another app than the one asked about.
  var foreign: Set<Int> = []
  /// What lies over the rest, hit first whatever else is under the point.
  var over: [Int] = []
  /// The app says yes to a focus it does not move.
  var ignoresFocus = false
  /// What the app does not answer in time.
  var unanswered: Set<String> = []

  /// The deepest element drawn at the point, as a hit-test answers.
  func element(at point: Point) -> Int? {
    if let top = over.first(where: { facts[$0]?.frame?.contains(point) == true }) { return top }
    func deepest(_ id: Int) -> Int? {
      for child in (kids[id] ?? []).reversed() { if let found = deepest(child) { return found } }
      return id != 0 && facts[id]?.frame?.contains(point) == true ? id : nil
    }
    return deepest(0)
  }
  func pid(of element: Int) -> Int32? { foreign.contains(element) ? 99 : remote.contains(element) ? 55 : 7 }
  /// Elements another process serves inside the app's own window: a web page's content, an open or save panel.
  var remote: Set<Int> = []
  /// How many more times the keyboard is asked after before a focus the app took shows.
  var focusLag = 0
  private var pendingFocus: Int?
  /// One wait between two looks for the keyboard.
  func beat() {
    guard let pending = pendingFocus else { return }
    focusLag -= 1
    if focusLag <= 0 {
      named[0, default: [:]]["AXFocusedUIElement"] = pending
      pendingFocus = nil
    }
  }
  func press(_ element: Int) -> ActOutcome { outcome("press", element) }
  func focus(_ element: Int) -> Bool {
    guard act("focus", element) else { return false }
    if focusLag > 0 { pendingFocus = element } else if !ignoresFocus { named[0, default: [:]]["AXFocusedUIElement"] = element }
    return true
  }
  /// Fields that say yes to a value set from outside and keep what they held.
  var ignoresSet: Set<Int> = []
  func setValue(_ text: String, of element: Int) -> Bool {
    guard act("set", element, text) else { return false }
    if !ignoresSet.contains(element) { values[element] = text }
    return true
  }
  func show(_ element: Int) -> ActOutcome { outcome("show", element) }

  private func outcome(_ what: String, _ element: Int) -> ActOutcome {
    if unanswered.contains(what) { return .unanswered }
    return act(what, element) ? .taken : .refused
  }

  private func act(_ what: String, _ element: Int, _ text: String = "") -> Bool {
    guard !refuses.contains(what) else { return false }
    did.append("\(what) \(element)\(text.isEmpty ? "" : " \(text)")")
    return true
  }

  /// Adds an element under a parent.
  @discardableResult
  func add(_ id: Int, under parent: Int, _ facts: ElementFacts, value: String? = nil) -> Int {
    self.facts[id] = facts
    kids[parent, default: []].append(id)
    named[id, default: [:]]["AXParent"] = parent
    if let value { values[id] = value }
    return id
  }

  /// A window 800 by 600 at 100, 100, in focus.
  func window(title: String = "Compose") {
    add(1, under: 0, ElementFacts(role: "AXWindow", title: title, frame: Rect(x: 100, y: 100, width: 800, height: 600)))
    named[0] = ["AXFocusedWindow": 1]
  }
}

private func at(_ x: Double, _ y: Double, _ width: Double = 80, _ height: Double = 24) -> Rect {
  Rect(x: x, y: y, width: width, height: height)
}

@Suite("The element index")
struct ScreenIndexTests {
  let space = Space(display: Rect(x: 0, y: 0, width: 1000, height: 800))

  func scene(masks: [Rect] = [], withheld: [Int] = [], window: Rect? = nil) -> IndexScene<Int> {
    IndexScene(pid: 7, window: window, space: space, masks: masks, withheld: withheld)
  }

  /// A mail window: a field, a text area, a checkbox, two buttons and a line of words.
  func compose() -> FakeTree {
    let tree = FakeTree()
    tree.window()
    tree.add(10, under: 1, ElementFacts(role: "AXTextField", label: "To", frame: at(120, 140, 400)), value: "ada@example.com")
    tree.add(11, under: 1, ElementFacts(role: "AXTextArea", label: "Message", frame: at(120, 180, 600, 300), focused: true), value: "Hello\nthere")
    tree.add(12, under: 1, ElementFacts(role: "AXCheckBox", title: "Sign", frame: at(120, 500)), value: "1")
    tree.add(13, under: 1, ElementFacts(role: "AXButton", title: "Send", frame: at(120, 540)))
    tree.add(14, under: 1, ElementFacts(role: "AXButton", title: "Discard", frame: at(220, 540), enabled: false))
    tree.add(15, under: 1, ElementFacts(role: "AXStaticText", frame: at(120, 600, 300)), value: "Draft saved")
    tree.named[1] = ["AXDefaultButton": 13]
    return tree
  }

  @Test("lists a window's controls with refs, roles, names, values, states and frames, and its words without refs")
  func lists() {
    let index = ScreenIndexer(compose()).look(scene())
    #expect(index.window == "Compose")
    #expect(index.total == 5)
    #expect(index.thin == nil)
    #expect(index.elements.map(\.ref) == ["e1", "e2", "e3", "e4", "e5", nil])
    #expect(index.elements.map(\.role) == ["textbox", "textbox", "checkbox", "button", "button", "text"])
    #expect(index.elements[0].name == "To")
    #expect(index.elements[0].value == "ada@example.com")
    #expect(index.elements[1].value == "Hello there")
    #expect(index.elements[1].states == ["focused"])
    #expect(index.elements[2].states == ["checked"])
    #expect(index.elements[3].states == ["default"])
    #expect(index.elements[4].states == ["disabled"])
    #expect(index.elements[3].frame == at(120, 540))
    #expect(index.elements[5].name == "Draft saved")
    #expect(index.elements[5].frame == nil)
  }

  @Test("says a frame in the session's space, not the Mac's")
  func framesInSpace() {
    let tree = compose()
    let big = Space(display: Rect(x: 0, y: 0, width: 2000, height: 1600), maxEdge: 1000)
    let index = ScreenIndexer(tree).look(IndexScene(pid: 7, space: big))
    #expect(index.elements[3].frame == Rect(x: 60, y: 270, width: 40, height: 12))
  }

  @Test("keeps an element's ref from look to look, and never gives a ref to another")
  func stableRefs() {
    let tree = compose()
    let indexer = ScreenIndexer(tree)
    _ = indexer.look(scene())
    tree.kids[1] = [13, 10, 11, 12, 14, 15]
    #expect(indexer.look(scene()).elements.first?.ref == "e4")
    tree.kids[1] = [10]
    _ = indexer.look(scene())
    tree.add(20, under: 1, ElementFacts(role: "AXButton", title: "Reply", frame: at(300, 300)))
    tree.kids[1] = [10, 20, 13]
    #expect(indexer.look(scene()).elements.map(\.ref) == ["e1", "e6", "e7"])
    indexer.forget()
    #expect(indexer.look(scene()).elements.map(\.ref) == ["e1", "e2", "e3"])
  }

  @Test("drops what is off the screen, what says nothing, and words a control already said")
  func trims() {
    let tree = FakeTree()
    tree.window()
    tree.add(10, under: 1, ElementFacts(role: "AXButton", title: "Below", frame: at(120, 900)))
    tree.add(11, under: 1, ElementFacts(role: "AXButton", frame: at(120, 140)))
    tree.add(12, under: 1, ElementFacts(role: "AXImage", frame: at(120, 180, 20, 20)))
    tree.add(13, under: 1, ElementFacts(role: "AXButton", title: "Save", frame: at(120, 220)))
    tree.add(14, under: 1, ElementFacts(role: "AXStaticText", frame: at(120, 220)), value: "Save")
    tree.add(15, under: 1, ElementFacts(role: "AXScrollArea", frame: at(120, 2000, 300, 300)))
    tree.add(16, under: 15, ElementFacts(role: "AXButton", title: "In a hidden pane", frame: at(120, 2010)))
    tree.add(17, under: 1, ElementFacts(role: "AXButton", title: "Sliver", frame: at(120, 698, 80, 24)))
    tree.add(18, under: 1, ElementFacts(role: "AXTextField", frame: at(120, 260)))
    let index = ScreenIndexer(tree).look(scene())
    #expect(index.elements.map(\.name) == ["Save", nil])
    #expect(index.elements.map(\.role) == ["button", "textbox"])
    #expect(index.total == 2)
  }

  @Test("walks only the rows a table says are on the screen")
  func visibleRows() {
    let tree = FakeTree()
    tree.window()
    tree.add(10, under: 1, ElementFacts(role: "AXTable", frame: at(120, 140, 600, 400)))
    for i in 0..<50 {
      tree.add(100 + i, under: 10, ElementFacts(role: "AXRow", title: "Row \(i)", frame: at(120, 140 + Double(i % 10) * 30, 600, 30)))
    }
    tree.visible[10] = [103, 104]
    let index = ScreenIndexer(tree).look(scene())
    #expect(index.elements.map(\.name) == ["Row 3", "Row 4"])
    #expect(tree.factsAsked < 10)
  }

  @Test("clips a frame to the part of it on the window")
  func clips() {
    let tree = FakeTree()
    tree.window()
    tree.add(10, under: 1, ElementFacts(role: "AXButton", title: "Wide", frame: at(850, 140, 200, 24)))
    #expect(ScreenIndexer(tree).look(scene()).elements[0].frame == at(850, 140, 50, 24))
  }

  @Test("names a control with no name of its own by the words inside it, said once")
  func namesFromInside() {
    let tree = FakeTree()
    tree.window()
    tree.add(10, under: 1, ElementFacts(role: "AXRow", frame: at(120, 140, 600, 30)))
    tree.add(11, under: 10, ElementFacts(role: "AXCell", frame: at(120, 140, 300, 30)))
    tree.add(12, under: 11, ElementFacts(role: "AXStaticText", frame: at(120, 140, 300, 30)), value: "report.pdf")
    tree.add(13, under: 10, ElementFacts(role: "AXStaticText", frame: at(420, 140, 100, 30)), value: "2 MB")
    tree.add(14, under: 10, ElementFacts(role: "AXButton", title: "Share", frame: at(600, 140)))
    let index = ScreenIndexer(tree).look(scene())
    #expect(index.elements.map(\.role) == ["row", "button"])
    #expect(index.elements[0].name == "report.pdf 2 MB")
    #expect(index.elements[1].name == "Share")
  }

  @Test("lists a named group or image that takes a press as a button, and no other")
  func pressedGroups() {
    let tree = FakeTree()
    tree.window()
    tree.add(10, under: 1, ElementFacts(role: "AXGroup", label: "Open profile", frame: at(120, 140)))
    tree.add(11, under: 1, ElementFacts(role: "AXGroup", label: "Sidebar", frame: at(120, 180)))
    tree.pressable = [10]
    let index = ScreenIndexer(tree).look(scene())
    #expect(index.elements.map(\.name) == ["Open profile"])
    #expect(index.elements[0].role == "button")
  }

  @Test("never reads a password field, nor anything under it, and marks it secure")
  func securityOfPasswordFields() {
    let tree = FakeTree()
    tree.window()
    tree.add(10, under: 1, ElementFacts(role: "AXTextField", subrole: "AXSecureTextField", label: "Password", frame: at(120, 140)), value: "hunter2")
    tree.add(11, under: 10, ElementFacts(role: "AXStaticText", frame: at(120, 140)), value: "hunter2")
    tree.add(12, under: 1, ElementFacts(role: "AXButton", title: "Sign in", frame: at(120, 180)))
    let index = ScreenIndexer(tree).look(scene())
    #expect(index.elements.map(\.name) == ["Password", "Sign in"])
    #expect(index.elements[0].value == nil)
    #expect(index.elements[0].states == ["secure"])
    #expect(tree.valuesAsked.isEmpty)
    #expect(!String(describing: index).contains("hunter2"))
  }

  @Test("never reads a field KOS typed a secret into, whatever kind of field it is")
  func securityOfTypedFields() {
    let tree = compose()
    let index = ScreenIndexer(tree).look(scene(withheld: [10]))
    #expect(index.elements[0].value == nil)
    #expect(index.elements[0].states == ["secure"])
    #expect(!tree.valuesAsked.contains(10))
  }

  @Test("keeps the value of a field named for a secret to itself")
  func securityOfSecretNames() {
    let tree = FakeTree()
    tree.window()
    tree.add(10, under: 1, ElementFacts(role: "AXTextField", label: "Card number", frame: at(120, 140)), value: "4111 1111 1111 1111")
    tree.add(11, under: 1, ElementFacts(role: "AXTextField", label: "API token", frame: at(120, 180)), value: "sk-abc")
    tree.add(12, under: 1, ElementFacts(role: "AXTextField", label: "Shipping", frame: at(120, 220)), value: "1 Main St")
    let index = ScreenIndexer(tree).look(scene())
    #expect(index.elements.map(\.value) == [nil, nil, "1 Main St"])
    #expect(tree.valuesAsked == [12])
    #expect(SecretName.matches("PIN"))
    #expect(!SecretName.matches("Shipping"))
    #expect(!SecretName.matches("Opinion"))
  }

  @Test("lists nothing a picture would black out")
  func securityOfMasks() {
    let tree = compose()
    let index = ScreenIndexer(tree).look(scene(masks: [at(100, 170, 700, 320)]))
    #expect(!index.elements.contains { $0.name == "Message" })
    #expect(!tree.valuesAsked.contains(11))
  }

  @Test("clips long words, folds line breaks and control characters, and stops at its budget")
  func budgets() {
    #expect(IndexWords.line("a\n\tb\u{0}c  d ", max: 20) == "a b c d")
    #expect(IndexWords.line(String(repeating: "x", count: 30), max: 10) == String(repeating: "x", count: 9) + "…")
    // As KOS reads a name back: a byte-order mark is blank, and length is counted in UTF-16 units, never splitting a character.
    #expect(IndexWords.line("a\u{FEFF}b", max: 20) == "a b")
    #expect(IndexWords.line(String(repeating: "👍", count: 6), max: 10) == "👍👍👍👍…")
    #expect(IndexWords.line(String(repeating: "👍", count: 5), max: 10) == "👍👍👍👍👍")
    let tree = FakeTree()
    tree.window()
    for i in 0..<120 {
      tree.add(100 + i, under: 1, ElementFacts(role: "AXButton", title: "Button \(i)", frame: at(120, 140 + Double(i % 20) * 25)))
    }
    let index = ScreenIndexer(tree).look(scene())
    #expect(index.elements.count == 80)
    #expect(index.total == 120)
    var small = IndexBudget()
    small.characters = 40
    let cut = ScreenIndexer(tree, budget: small).look(scene())
    #expect(cut.cut == true)
    #expect(cut.elements.count == 5)
  }

  @Test("cuts the walk at its budget of elements and of time, and says so")
  func walkBudget() {
    let tree = compose()
    var few = IndexBudget()
    few.nodes = 3
    let index = ScreenIndexer(tree, budget: few).look(scene())
    #expect(index.cut == true)
    #expect(index.elements.count == 3)
    let slow = compose()
    slow.cost = 0.25
    let timed = ScreenIndexer(slow, clock: { slow.clock }).look(scene())
    #expect(timed.cut == true)
    #expect(timed.elements.count < 6)
  }

  @Test("is thin when it has few controls, or when much of the window is drawn by something it cannot describe")
  func thin() {
    let game = FakeTree()
    game.window()
    game.add(10, under: 1, ElementFacts(role: "AXButton", title: "Pause", frame: at(120, 140)))
    #expect(ScreenIndexer(game).look(scene()).thin == true)
    let canvas = compose()
    canvas.add(30, under: 1, ElementFacts(role: "AXGroup", frame: at(100, 100, 800, 400)))
    #expect(ScreenIndexer(canvas).look(scene()).thin == true)
    let empty = FakeTree()
    #expect(ScreenIndexer(empty).look(scene()) == .nothing)
  }

  @Test("lists a sheet's elements under its name, with its own default button")
  func dialogs() {
    let tree = compose()
    tree.add(40, under: 1, ElementFacts(role: "AXSheet", frame: at(300, 200, 400, 200)))
    tree.add(41, under: 40, ElementFacts(role: "AXStaticText", frame: at(320, 220, 300)), value: "Delete this draft?")
    tree.add(42, under: 40, ElementFacts(role: "AXButton", title: "Delete", frame: at(320, 340)))
    tree.named[40] = ["AXDefaultButton": 42]
    let index = ScreenIndexer(tree).look(scene())
    let delete = index.elements.first { $0.name == "Delete" }
    #expect(delete?.dialog == "Delete this draft?")
    #expect(delete?.states == ["default"])
    #expect(index.elements.first { $0.name == "Send" }?.dialog == nil)
  }

  @Test("lists the app's menus by name, and an open menu's items under it")
  func menus() {
    let tree = compose()
    tree.named[0]?["AXMenuBar"] = 50
    tree.facts[50] = ElementFacts(role: "AXMenuBar")
    tree.add(51, under: 50, ElementFacts(role: "AXMenuBarItem", title: "Apple"))
    tree.add(52, under: 50, ElementFacts(role: "AXMenuBarItem", title: "File", selected: true))
    tree.add(53, under: 50, ElementFacts(role: "AXMenuBarItem", title: "Edit"))
    tree.add(54, under: 52, ElementFacts(role: "AXMenu", frame: at(40, 24, 200, 300)))
    tree.add(55, under: 54, ElementFacts(role: "AXMenuItem", title: "Save As…", frame: at(40, 30, 200, 22)))
    let index = ScreenIndexer(tree).look(scene())
    #expect(index.menus == ["File", "Edit"])
    #expect(index.elements[0].name == "Save As…")
    #expect(index.elements[0].role == "menuitem")
    #expect(index.elements[0].menu == "File")
    #expect(index.elements[0].ref == "e1")
  }

  @Test("reads the session's own window for a session given one, wherever the app's focus is")
  func sessionWindow() {
    let tree = compose()
    tree.add(2, under: 0, ElementFacts(role: "AXWindow", title: "Other", frame: at(0, 0, 300, 300)))
    tree.add(60, under: 2, ElementFacts(role: "AXButton", title: "Elsewhere", frame: at(10, 10)))
    let index = ScreenIndexer(tree).look(scene(window: at(0, 0, 300, 300)))
    #expect(index.window == "Other")
    #expect(index.elements.map(\.name) == ["Elsewhere"])
    #expect(ScreenIndexer(tree).look(scene(window: at(500, 500, 10, 10))) == .nothing)
  }

  // MARK: Refs

  @Test("finds a ref's element as it is now")
  func target() throws {
    let tree = compose()
    let indexer = ScreenIndexer(tree)
    _ = indexer.look(scene())
    let send = try indexer.target("e4", expect: ExpectedElement(role: "button", name: "Send"), in: scene())
    #expect(send.element == 13)
    #expect(send.centre == Point(x: 160, y: 552))
    #expect(!send.secure)
  }

  @Test("a ref is stale when the last look did not list it, when its element is gone, or when it is not what was judged")
  func stale() throws {
    let tree = compose()
    let indexer = ScreenIndexer(tree)
    #expect(throws: DeviceError.self) { try indexer.target("e4", expect: nil, in: scene()) }
    _ = indexer.look(scene())
    // The button became another: what was approved is not what would be pressed.
    tree.facts[13]?.title = "Delete all"
    do {
      _ = try indexer.target("e4", expect: ExpectedElement(role: "button", name: "Send"), in: scene())
      Issue.record("acted on a button that changed")
    } catch {
      #expect((error as? DeviceError)?.code == .stale)
    }
    tree.facts[13] = nil
    #expect(throws: DeviceError.self) { try indexer.target("e4", expect: nil, in: scene()) }
    // A look that no longer lists it retires the ref.
    tree.kids[1] = [10]
    _ = indexer.look(scene())
    #expect(throws: DeviceError.self) { try indexer.target("e2", expect: nil, in: scene()) }
    #expect(throws: DeviceError.self) { try indexer.target("e99", expect: nil, in: scene()) }
  }

  @Test("a ref's target says a password field and a field typed into are secure, without reading them")
  func secureTarget() throws {
    let tree = compose()
    tree.add(70, under: 1, ElementFacts(role: "AXTextField", subrole: "AXSecureTextField", label: "Password", frame: at(120, 620)), value: "hunter2")
    let indexer = ScreenIndexer(tree)
    _ = indexer.look(scene(withheld: [10]))
    #expect(try indexer.target("e6", expect: ExpectedElement(role: "textbox", name: "Password"), in: scene(withheld: [10])).secure)
    #expect(try indexer.target("e1", expect: nil, in: scene(withheld: [10])).secure)
    #expect(!tree.valuesAsked.contains(70))
    #expect(!tree.valuesAsked.contains(10))
  }

  @Test("text goes only into a field, and never into a password field or one KOS typed a secret into")
  func securityOfText() throws {
    let tree = compose()
    tree.add(70, under: 1, ElementFacts(role: "AXTextField", subrole: "AXSecureTextField", label: "Password", frame: at(120, 620)))
    let indexer = ScreenIndexer(tree)
    _ = indexer.look(scene(withheld: [10]))
    let within = scene(withheld: [10])
    #expect(try indexer.target("e2", expect: nil, in: within).taking("Hi") == "Hi")
    for ref in ["e6", "e1"] {
      do {
        _ = try indexer.target(ref, expect: nil, in: within).taking("Hi")
        Issue.record("typed into a secure field")
      } catch {
        #expect((error as? DeviceError)?.code == .secureInput)
      }
    }
    #expect(throws: DeviceError.self) { try indexer.target("e4", expect: nil, in: within).taking("Hi") }
    #expect(throws: DeviceError.self) { try indexer.target("e2", expect: nil, in: within).taking(nil) }
    #expect(throws: DeviceError.self) { try indexer.target("e2", expect: nil, in: within).taking(String(repeating: "x", count: Limits.typedCharacters + 1)) }
  }

  @Test("a target scrolled off the screen has no place to click")
  func offscreenTarget() throws {
    let tree = compose()
    let indexer = ScreenIndexer(tree)
    _ = indexer.look(scene())
    tree.facts[13]?.frame = at(120, 3000)
    #expect(try indexer.target("e4", expect: nil, in: scene()).centre == nil)
  }

  @Test("a ref is stale once its app is no longer the one the scene was checked for")
  func securityOfForeignRefs() throws {
    let tree = compose()
    let indexer = ScreenIndexer(tree)
    _ = indexer.look(scene())
    // The element is another app's now: its process, and nothing above it, is the app that was checked.
    tree.foreign = [13]
    tree.named[13]?["AXParent"] = nil
    do {
      _ = try indexer.target("e4", expect: nil, in: scene())
      Issue.record("acted on another app's element")
    } catch {
      #expect((error as? DeviceError)?.code == .stale)
    }
  }

  @Test("a refusal names an element by its ref, never by the screen's words for it")
  func securityOfRefusals() throws {
    let tree = compose()
    let indexer = ScreenIndexer(tree)
    _ = indexer.look(scene())
    let send = try indexer.target("e4", expect: nil, in: scene())
    #expect(send.said == "@e4")
    do {
      _ = try send.taking("Hi")
      Issue.record("typed into a button")
    } catch {
      #expect((error as? DeviceError)?.message.contains("Send") == false)
    }
  }

  @Test("knows when a click at a target's middle would land on something over it")
  func covered() throws {
    let tree = compose()
    let indexer = ScreenIndexer(tree)
    _ = indexer.look(scene())
    let send = try indexer.target("e4", expect: nil, in: scene())
    #expect(indexer.uncovered(send))
    tree.add(80, under: 1, ElementFacts(role: "AXSheet", frame: at(100, 500, 400, 100)))
    tree.over = [80]
    #expect(!indexer.uncovered(send))
    // Something inside the target is the target still.
    tree.over = []
    tree.kids[1]?.removeAll { $0 == 80 }
    tree.add(81, under: 13, ElementFacts(role: "AXStaticText", frame: at(130, 545, 40, 14)), value: "Send")
    #expect(indexer.uncovered(send))
  }

  // MARK: What a key or a point acts on

  @Test("says what has the keyboard and what Return presses, a sheet's default before the window's")
  func standing() {
    let tree = compose()
    tree.named[0]?["AXFocusedUIElement"] = 11
    let indexer = ScreenIndexer(tree)
    let index = indexer.look(scene())
    #expect(index.keys == ExpectedKeys(focused: ExpectedElement(role: "textbox", name: "Message"), default: ExpectedElement(role: "button", name: "Send")))
    #expect(indexer.standing(in: scene()) == index.keys)
    tree.add(40, under: 1, ElementFacts(role: "AXSheet", frame: at(300, 200, 400, 200)))
    tree.add(42, under: 40, ElementFacts(role: "AXButton", title: "Delete", frame: at(320, 340)))
    tree.named[40]?["AXDefaultButton"] = 42
    #expect(indexer.standing(in: scene()).default == ExpectedElement(role: "button", name: "Delete"))
    // Focus inside a control is that control's; in nothing the index lists, no one's.
    tree.add(43, under: 13, ElementFacts(role: "AXStaticText", frame: at(130, 545, 40, 14)), value: "Send")
    tree.named[0]?["AXFocusedUIElement"] = 43
    #expect(indexer.standing(in: scene()).focused == ExpectedElement(role: "button", name: "Send"))
    tree.named[0]?["AXFocusedUIElement"] = 1
    #expect(indexer.standing(in: scene()).focused == nil)
  }

  @Test("a key KOS judged is refused once the keyboard or the default button is not what it judged")
  func staleKeys() throws {
    let tree = compose()
    tree.named[0]?["AXFocusedUIElement"] = 11
    let indexer = ScreenIndexer(tree)
    let judged = indexer.standing(in: scene())
    try indexer.check(keys: judged, in: scene())
    try indexer.check(keys: nil, in: scene())
    // A sheet came up meanwhile: Return would now press its Delete.
    tree.add(40, under: 1, ElementFacts(role: "AXSheet", frame: at(300, 200, 400, 200)))
    tree.add(42, under: 40, ElementFacts(role: "AXButton", title: "Delete", frame: at(320, 340)))
    tree.named[40]?["AXDefaultButton"] = 42
    #expect(throws: DeviceError.self) { try indexer.check(keys: judged, in: scene()) }
    // Judged with nothing in focus and no default: stale once there is either.
    #expect(throws: DeviceError.self) { try indexer.check(keys: ExpectedKeys(focused: nil, default: nil), in: scene()) }
    // Focus moved from a field to a file's row: Command-Delete would now trash it.
    tree.kids[1]?.removeAll { $0 == 40 }
    tree.add(90, under: 1, ElementFacts(role: "AXRow", title: "report.pdf", frame: at(120, 640, 300, 20)))
    tree.named[0]?["AXFocusedUIElement"] = 90
    #expect(throws: DeviceError.self) { try indexer.check(keys: judged, in: scene()) }
  }

  @Test("says what is at a point as the index would name it, named or not")
  func atPoint() {
    let tree = compose()
    tree.add(90, under: 1, ElementFacts(role: "AXRow", title: "report.pdf", frame: at(120, 640, 300, 20)))
    tree.add(91, under: 90, ElementFacts(role: "AXButton", frame: at(400, 640, 20, 20)))
    tree.add(92, under: 1, ElementFacts(role: "AXTextField", subrole: "AXSecureTextField", label: "Password", frame: at(520, 640, 100, 20)), value: "hunter2")
    tree.add(93, under: 1, ElementFacts(role: "AXGroup", frame: at(700, 300, 100, 100)))
    let indexer = ScreenIndexer(tree)
    #expect(indexer.at(Point(x: 160, y: 552), in: scene()) == ExpectedElement(role: "button", name: "Send"))
    #expect(indexer.at(Point(x: 200, y: 650), in: scene()) == ExpectedElement(role: "row", name: "report.pdf"))
    // An unnamed button inside a row is itself, not the row: a click there presses it.
    #expect(indexer.at(Point(x: 410, y: 650), in: scene()) == ExpectedElement(role: "button", name: nil))
    #expect(indexer.at(Point(x: 550, y: 650), in: scene()) == ExpectedElement(role: "textbox", name: "Password"))
    #expect(indexer.at(Point(x: 750, y: 350), in: scene()) == nil)
    #expect(indexer.at(Point(x: 5, y: 5), in: scene()) == nil)
    #expect(!tree.valuesAsked.contains(92))
    // Another app's window over the point is not this app's control.
    tree.foreign = [13]
    tree.named[13]?["AXParent"] = nil
    #expect(indexer.at(Point(x: 160, y: 552), in: scene()) == nil)
  }

  @Test("content another process serves in the app's window is the app's; another app's is not")
  func outOfProcess() throws {
    let tree = compose()
    // A web page's content: every element in it answers with the content process's pid, and sits under the window.
    tree.add(70, under: 1, ElementFacts(role: "AXWebArea", frame: at(120, 300, 400, 200)))
    tree.add(71, under: 70, ElementFacts(role: "AXButton", title: "Search", frame: at(130, 310, 80)))
    tree.pressable.insert(71)
    tree.remote = [70, 71]
    let indexer = ScreenIndexer(tree)
    let index = indexer.look(scene())
    let ref = try #require(index.elements.first { $0.name == "Search" }?.ref)
    #expect(try indexer.target(ref, expect: ExpectedElement(role: "button", name: "Search"), in: scene()).element == 71)
    #expect(indexer.at(Point(x: 140, y: 320), in: scene()) == ExpectedElement(role: "button", name: "Search"))
    // One that names its window but not its parent (a panel bridged in) is the app's by the window.
    tree.named[71]?["AXParent"] = nil
    tree.named[71]?["AXWindow"] = 1
    #expect(indexer.at(Point(x: 140, y: 320), in: scene()) == ExpectedElement(role: "button", name: "Search"))
    // Another app's element has no ancestor and no window of this app, whatever it is drawn over: never reached.
    tree.named[71]?["AXWindow"] = nil
    tree.remote = []
    tree.foreign = [71]
    #expect(indexer.at(Point(x: 140, y: 320), in: scene()) == nil)
    #expect(throws: DeviceError.self) { try indexer.target(ref, expect: nil, in: scene()) }
  }

  @Test("every act says what the element read as afterwards: changed, the same, or gone")
  func actEffects() throws {
    let tree = compose()
    let indexer = ScreenIndexer(tree)
    _ = indexer.look(scene())
    let hands = ElementHands(tree, pause: {})
    let to = try indexer.target("e1", expect: nil, in: scene())
    let read = { indexer.reading(of: to, in: scene()) }
    // A set the field takes: it reads differently, and as what was set.
    var before = read()
    #expect(hands.set("grace@example.com", in: to))
    #expect(hands.effect(since: before, read) == .changed)
    #expect(read()?.holds("grace@example.com\n") == true)
    // A field that says yes and keeps what it held: said as it is, the same and not holding the text.
    tree.ignoresSet = [10]
    before = read()
    #expect(hands.set("ada", in: to))
    #expect(hands.effect(since: before, read) == .same)
    #expect(read()?.holds("ada") == false)
    // A press that ticks a box changes it; one that changes nothing of the control says so; one that removes it, that.
    let tick = try indexer.target("e3", expect: nil, in: scene())
    let ticked = { indexer.reading(of: tick, in: scene()) }
    before = ticked()
    tree.values[12] = "0"
    #expect(hands.effect(since: before, ticked) == .changed)
    #expect(hands.effect(since: ticked(), ticked) == .same)
    before = ticked()
    tree.facts[12] = nil
    #expect(hands.effect(since: before, ticked) == .gone)
    #expect(hands.effect(since: nil, ticked) == nil)
    // A change that shows a moment late is still seen.
    let late = ElementHands(tree, pause: { tree.facts[13]?.title = "Sending" })
    let send = try indexer.target("e4", expect: nil, in: scene())
    #expect(late.effect(since: indexer.reading(of: send, in: scene())) { indexer.reading(of: send, in: scene()) } == .changed)
  }

  @Test("an act says what changed around its element: a sheet or window that came or went, where the keyboard is")
  func actSurroundings() {
    let tree = compose()
    tree.named[0]?["AXFocusedUIElement"] = 11
    let indexer = ScreenIndexer(tree)
    let hands = ElementHands(tree, pause: {})
    let read = { indexer.surroundings(in: scene()) }
    var before = read()
    // Nothing moved: nothing is said, whatever the pressed control reads as.
    #expect(hands.changes(since: before, read) == [])
    // A press that opens a sheet, which takes the keyboard.
    tree.add(80, under: 1, ElementFacts(role: "AXSheet", frame: at(300, 200, 300, 200)))
    tree.add(81, under: 80, ElementFacts(role: "AXButton", title: "Cancel", frame: at(320, 340)))
    tree.named[0]?["AXFocusedUIElement"] = 81
    #expect(hands.changes(since: before, read) == [.dialogOpened, .focusMoved])
    // Cancel closes it: the dialog went, though Cancel itself never read differently.
    before = read()
    tree.kids[1]?.removeAll { $0 == 80 }
    tree.named[0]?["AXFocusedUIElement"] = 11
    #expect(hands.changes(since: before, read) == [.dialogClosed, .focusMoved])
    // A window opened, and one closed.
    before = read()
    tree.add(2, under: 0, ElementFacts(role: "AXWindow", title: "Untitled", frame: Rect(x: 50, y: 50, width: 400, height: 300)))
    #expect(hands.changes(since: before, read) == [.windowOpened])
    before = read()
    tree.kids[0]?.removeAll { $0 == 2 }
    #expect(hands.changes(since: before, read) == [.windowClosed])
    // One that shows a moment late is still seen.
    before = read()
    let late = ElementHands(tree, pause: { tree.named[0]?["AXFocusedUIElement"] = 10 })
    #expect(late.changes(since: before, read) == [.focusMoved])
  }

  @Test("a password field's value is never read to tell an act's effect")
  func actEffectsNeverReadSecrets() throws {
    let tree = compose()
    tree.add(90, under: 1, ElementFacts(role: "AXTextField", subrole: "AXSecureTextField", label: "Password", frame: at(500, 640, 200)), value: "hunter2")
    let indexer = ScreenIndexer(tree)
    let index = indexer.look(scene())
    let ref = try #require(index.elements.first { $0.name == "Password" }?.ref)
    let field = try indexer.target(ref, expect: nil, in: scene())
    #expect(indexer.reading(of: field, in: scene())?.value == nil)
    #expect(!tree.valuesAsked.contains(90))
  }

  @Test("an app shows web pages when something under it is a web area, whichever app it is")
  func webContent() {
    let tree = compose()
    #expect(!WebContent.shows(under: 0, tree))
    tree.add(70, under: 1, ElementFacts(role: "AXGroup", frame: at(120, 300, 400, 200)))
    tree.add(71, under: 70, ElementFacts(role: "AXWebArea", frame: at(120, 300, 400, 200)))
    #expect(WebContent.shows(under: 0, tree))
    #expect(!WebContent.shows(under: 10, tree))
  }

  @Test("pick presses open only a control that shows a menu or a list: any other is told what it is, and nothing is pressed")
  func pickOnlyOpensMenus() throws {
    let tree = compose()
    tree.add(60, under: 1, ElementFacts(role: "AXPopUpButton", title: "Size", frame: at(320, 500)), value: "Medium")
    tree.add(61, under: 1, ElementFacts(role: "AXMenuButton", title: "Actions", frame: at(420, 500)))
    tree.add(62, under: 1, ElementFacts(role: "AXComboBox", label: "Font", frame: at(520, 500)), value: "Helvetica")
    tree.add(63, under: 1, ElementFacts(role: "AXButton", subrole: "AXMenuButton", title: "More", frame: at(620, 500)))
    tree.add(64, under: 1, ElementFacts(role: "AXLink", title: "Place order", frame: at(320, 540)))
    tree.pressable = [13, 60, 61, 62, 63, 64]
    let indexer = ScreenIndexer(tree)
    let index = indexer.look(scene())
    func target(_ name: String) throws -> IndexTarget<Int> {
      try indexer.target(try #require(index.elements.first { $0.name == name }?.ref), expect: nil, in: scene())
    }
    for menu in ["Size", "Actions", "Font", "More"] { #expect(try target(menu).opensMenu, "\(menu)") }
    // A button that sends, a link that places an order, a tick, a field: never pressed open by a pick.
    for other in ["Send", "Place order", "Sign", "To"] { #expect(try !target(other).opensMenu, "\(other)") }
    let send = try target("Send")
    let refusal = MenuPath.notAMenu(send.said, role: send.role)
    #expect(refusal.code == .badRequest)
    #expect(refusal.message == "@\(send.ref) is a button, not a menu: nothing was pressed. Click it instead, if a click is what is meant.")
    #expect(tree.did.isEmpty)
    // By Accessibility's own roles, not by what an app is.
    #expect(MenuPath.opens(role: "AXMenuBarItem", subrole: nil))
    #expect(MenuPath.opens(role: "AXMenuItem", subrole: nil))
    #expect(!MenuPath.opens(role: "AXButton", subrole: nil))
    #expect(!MenuPath.opens(role: "AXButton", subrole: "AXCloseButton"))
    #expect(!MenuPath.opens(role: "AXCheckBox", subrole: nil))
  }

  @Test("a control that did not take the keyboard is clicked for it only when it is a field")
  func focusClicksOnlyFields() {
    for field in [IndexRole.textbox, .searchbox, .combobox] { #expect(ElementHands<FakeTree>.clicksForFocus(field)) }
    for other in [IndexRole.button, .link, .menuitem, .checkbox, .radio, .switch, .tab, .row, .treeitem, .slider] {
      #expect(!ElementHands<FakeTree>.clicksForFocus(other), "\(other.rawValue)")
    }
  }

  @Test("the keyboard is looked for a few times before a field is said not to have taken it")
  func focusSettles() throws {
    let tree = compose()
    tree.named[0]?["AXFocusedUIElement"] = 11
    let indexer = ScreenIndexer(tree)
    _ = indexer.look(scene())
    let hands = ElementHands(tree, pause: tree.beat)
    let to = try indexer.target("e1", expect: nil, in: scene())
    // An app that moves the keyboard a moment after it says it will.
    tree.focusLag = 3
    #expect(hands.focus(to, pid: 7))
    // One that never does is still refused, after the same few looks.
    tree.named[0]?["AXFocusedUIElement"] = 11
    tree.focusLag = 50
    #expect(!hands.focus(to, pid: 7))
    #expect(throws: DeviceError.self) { try hands.requireFocus(to, pid: 7) }
  }

  @Test("a click at a point KOS judged is refused once something else is there")
  func stalePoint() throws {
    let tree = compose()
    let indexer = ScreenIndexer(tree)
    let send = Point(x: 160, y: 552)
    try indexer.check(point: send, expect: ExpectedElement(role: "button", name: "Send"), in: scene())
    try indexer.check(point: send, expect: nil, in: scene())
    try indexer.check(point: Point(x: 5, y: 5), expect: .nothingListed, in: scene())
    #expect(throws: DeviceError.self) { try indexer.check(point: send, expect: .nothingListed, in: scene()) }
    #expect(throws: DeviceError.self) { try indexer.check(point: send, expect: ExpectedElement(role: "button", name: "Compose"), in: scene()) }
    // A Send button that appeared where nothing was judged to be.
    tree.add(95, under: 1, ElementFacts(role: "AXButton", title: "Send", frame: at(700, 500)))
    #expect(throws: DeviceError.self) { try indexer.check(point: Point(x: 720, y: 510), expect: .nothingListed, in: scene()) }
    #expect(try JSONDecoder().decode(ExpectedElement.self, from: Data(#"{"role":"none"}"#.utf8)) == .nothingListed)
    #expect(try JSONDecoder().decode(ExpectedElement.self, from: Data(#"{"role":"button","name":""}"#.utf8)) == ExpectedElement(role: "button", name: nil))
  }

  // MARK: Hands

  @Test("a press the app does not answer is not confirmed, and never one for the pointer to do again")
  func pressOutcomes() throws {
    let tree = compose()
    tree.pressable = [13]
    let indexer = ScreenIndexer(tree)
    _ = indexer.look(scene())
    let hands = ElementHands(tree)
    let send = try indexer.target("e4", expect: nil, in: scene())
    #expect(hands.press(send) == .done)
    tree.unanswered = ["press"]
    #expect(hands.press(send) == .unconfirmed)
    tree.unanswered = []
    tree.refuses = ["press"]
    #expect(hands.press(send) == .byHand)
    // A field has no press of its own: the pointer clicks it.
    #expect(hands.press(try indexer.target("e1", expect: nil, in: scene())) == .byHand)
    tree.refuses = []
    tree.unanswered = ["show"]
    #expect(hands.show(send) == .unconfirmed)
  }

  @Test("a pick the app does not take fails, and one it does not answer is not confirmed")
  func pickOutcomes() throws {
    let tree = compose()
    let hands = ElementHands(tree)
    #expect(try hands.pick(13) == .done)
    tree.unanswered = ["press"]
    #expect(try hands.pick(13) == .unconfirmed)
    tree.unanswered = []
    tree.refuses = ["press"]
    #expect(throws: DeviceError.self) { try hands.pick(13) }
  }

  @Test("nothing is typed unless the field asked to take the keyboard has it")
  func focusConfirmed() throws {
    let tree = compose()
    tree.named[0]?["AXFocusedUIElement"] = 11
    let indexer = ScreenIndexer(tree)
    _ = indexer.look(scene())
    let hands = ElementHands(tree, pause: {})
    let to = try indexer.target("e1", expect: nil, in: scene())
    #expect(hands.focus(to, pid: 7))
    try hands.requireFocus(to, pid: 7)
    // An app that says yes and moves nothing: typing would replace what the other field holds.
    tree.named[0]?["AXFocusedUIElement"] = 11
    tree.ignoresFocus = true
    #expect(!hands.focus(to, pid: 7))
    do {
      try hands.requireFocus(to, pid: 7)
      Issue.record("typed without the keyboard")
    } catch {
      #expect((error as? DeviceError)?.code == .stale)
    }
    // The keyboard in the field's own text is the field's.
    tree.add(96, under: 10, ElementFacts(role: "AXStaticText", frame: at(120, 140, 50)), value: "ada")
    tree.named[0]?["AXFocusedUIElement"] = 96
    #expect(hands.holdsFocus(to, pid: 7))
  }

  // MARK: Roles

  @Test("says Accessibility's roles in the words a page's index uses")
  func roles() {
    #expect(IndexRole.of(role: "AXButton", subrole: nil) == .button)
    #expect(IndexRole.of(role: "AXPopUpButton", subrole: nil) == .combobox)
    #expect(IndexRole.of(role: "AXTextField", subrole: "AXSearchField") == .searchbox)
    #expect(IndexRole.of(role: "AXCheckBox", subrole: "AXSwitch") == .switch)
    #expect(IndexRole.of(role: "AXRadioButton", subrole: "AXTabButton") == .tab)
    #expect(IndexRole.of(role: "AXRow", subrole: "AXOutlineRow") == .treeitem)
    #expect(IndexRole.of(role: "AXStaticText", subrole: nil) == .text)
    #expect(IndexRole.of(role: "AXGroup", subrole: nil) == nil)
    #expect(IndexRole.of(role: "AXScrollArea", subrole: nil) == nil)
  }

  // MARK: Menus by path

  @Test("finds a menu item by a path of names, whatever its case or ellipsis")
  func menuPath() {
    let tree = FakeTree()
    tree.facts[50] = ElementFacts(role: "AXMenuBar")
    tree.add(52, under: 50, ElementFacts(role: "AXMenuBarItem", title: "File"))
    tree.add(54, under: 52, ElementFacts(role: "AXMenu"))
    tree.add(55, under: 54, ElementFacts(role: "AXMenuItem", title: "Save As…"))
    tree.add(56, under: 54, ElementFacts(role: "AXMenuItem", title: "Export"))
    tree.add(57, under: 56, ElementFacts(role: "AXMenu"))
    tree.add(58, under: 57, ElementFacts(role: "AXMenuItem", title: "PDF", enabled: false))
    #expect(MenuPath.names("File > Save As") == ["File", "Save As"])
    #expect(MenuPath.names("File >  > x").isEmpty)
    #expect(MenuPath.names("").isEmpty)
    #expect(MenuPath.find(["file", "save as..."], under: 50, tree)?.element == 55)
    #expect(MenuPath.find(["File", "Export", "PDF"], under: 50, tree)?.facts.enabled == false)
    #expect(MenuPath.find(["File", "Print"], under: 50, tree) == nil)
    #expect(MenuPath.find(["Save As…"], under: 50, tree) == nil)
    #expect(MenuPath.menus(under: 52, tree) == [54])
  }

  @Test("picks nothing from the Apple menu, which is the Mac's own")
  func securityOfTheAppleMenu() {
    #expect(MenuPath.isSystem(["Apple", "Shut Down…"]))
    #expect(MenuPath.isSystem(["apple", "Restart…"]))
    #expect(!MenuPath.isSystem(["File", "Save"]))
    #expect(!MenuPath.isSystem([]))
  }

  // MARK: The look

  @Test("sends the picture with the words only when asked every time, or when the index is thin")
  func pictureWish() {
    let shot = CaptureResult(image: "anVzdA==", mediaType: "image/jpeg", width: 10, height: 10, cursor: Point(x: 0, y: 0), app: nil)
    let full = ScreenIndexer(compose()).look(scene())
    #expect(shot.indexed(full, picture: .always).image == "anVzdA==")
    #expect(shot.indexed(full, picture: .thin).image == nil)
    #expect(shot.indexed(.nothing, picture: .thin).image == "anVzdA==")
    #expect(shot.indexed(.hiddenApp, picture: .thin).image == "anVzdA==")
    // One fingerprint for one screen, another once its words change though the picture has not.
    #expect(shot.indexed(full, picture: .thin).digest == shot.indexed(full, picture: .always).digest)
    #expect(shot.indexed(full, picture: .thin).digest != shot.indexed(.nothing, picture: .thin).digest)
    #expect(shot.indexed(full, picture: .thin).digest?.count == 32)
  }

  // MARK: The wire

  @Test("goes on the wire as docs/computer.md says, leaving out what is not there")
  func wire() throws {
    let index = ScreenIndexer(compose()).look(scene())
    let json = try JSONSerialization.jsonObject(with: JSONEncoder().encode(index)) as? [String: Any]
    let elements = json?["elements"] as? [[String: Any]]
    #expect(json?["total"] as? Int == 5)
    #expect(json?["window"] as? String == "Compose")
    #expect(json?["thin"] == nil)
    #expect(Set(elements?[3].keys.map { $0 } ?? []) == ["ref", "role", "name", "states", "frame"])
    #expect(Set(elements?[5].keys.map { $0 } ?? []) == ["role", "name"])
    // What Return presses is said apart from the list, even when it is nothing.
    #expect((json?["keys"] as? [String: Any])?["default"] as? [String: String] == ["role": "button", "name": "Send"])
    #expect((json?["keys"] as? [String: Any])?["focused"] == nil)
    let call = try JSONDecoder().decode(ElementActParams.self, from: Data(#"{"session":"s","ref":"e4","do":"press","expect":{"role":"button","name":"Send"}}"#.utf8))
    #expect(call.do == .press)
    #expect(call.expect == ExpectedElement(role: "button", name: "Send"))
  }
}
