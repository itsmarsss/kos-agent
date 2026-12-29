import AppKit
import SwiftUI
import Testing

/// A view in a window never put on screen, read as a screen reader finds it: each control by its words, with its
/// frame from the view's top left.
@MainActor
struct Drawn {
  struct Element: CustomReflectable {
    let words: String
    let frame: CGRect
    let node: NSObject

    var enabled: Bool { (node.value(forKey: "accessibilityEnabled") as? Bool) ?? true }

    /// What a failed check says of it. Its node holds all of the window, which would be said without end.
    var customMirror: Mirror { Mirror(self, children: ["words": words, "frame": "\(frame)"]) }

    /// Pressed as VoiceOver presses it.
    @discardableResult
    func press() -> Bool {
      let press = NSSelectorFromString("accessibilityPerformPress")
      guard node.responds(to: press) else { return false }
      return node.perform(press) != nil
    }
  }

  let window: NSWindow

  init(_ window: NSWindow) {
    // SwiftUI makes its accessibility tree only for an app something reads, as a screen reader says it does.
    NSApplication.shared.accessibilitySetValue(true, forAttribute: NSAccessibility.Attribute(rawValue: "AXEnhancedUserInterface"))
    self.window = window
    window.contentView?.layoutSubtreeIfNeeded()
  }

  init(_ view: some View, size: CGSize? = nil) {
    let host = NSHostingView(rootView: view)
    let window = NSWindow(contentRect: CGRect(origin: .zero, size: size ?? host.fittingSize), styleMask: .borderless, backing: .buffered, defer: false)
    window.isReleasedWhenClosed = false
    window.appearance = NSAppearance(named: .darkAqua)
    host.sizingOptions = []
    window.contentView = host
    self.init(window)
  }

  var size: CGSize { window.contentView?.bounds.size ?? .zero }

  /// SwiftUI's nodes answer the accessibility getters without declaring the protocol.
  private static func read(_ node: NSObject, _ key: String) -> Any? {
    node.responds(to: Selector((key))) ? node.value(forKey: key) : nil
  }

  private static func words(_ node: NSObject) -> [String] {
    ["accessibilityLabel", "accessibilityTitle", "accessibilityValue"].compactMap { read(node, $0) as? String }.filter { !$0.isEmpty }
  }

  var elements: [Element] {
    guard let host = window.contentView else { return [] }
    let all = window.convertToScreen(host.frame)
    var found: [Element] = []
    func walk(_ node: Any) {
      guard let node = node as? NSObject else { return }
      if let frame = (Self.read(node, "accessibilityFrame") as? NSValue)?.rectValue {
        let here = CGRect(x: frame.minX - all.minX, y: all.maxY - frame.maxY, width: frame.width, height: frame.height)
        found += Self.words(node).map { Element(words: $0, frame: here, node: node) }
      }
      (Self.read(node, "accessibilityChildren") as? [Any])?.forEach(walk)
    }
    host.accessibilityChildren()?.forEach(walk)
    return found
  }

  var frames: [String: CGRect] { Dictionary(elements.map { ($0.words, $0.frame) }) { first, _ in first } }

  func element(_ words: String) -> Element? { elements.first { $0.words == words } }

  /// The words of what a press at `point` reaches, the view's top left at zero.
  func hit(_ point: CGPoint) -> [String] {
    guard let host = window.contentView else { return [] }
    let all = window.convertToScreen(host.frame)
    return (host.accessibilityHitTest(CGPoint(x: all.minX + point.x, y: all.maxY - point.y)) as? NSObject).map(Self.words) ?? []
  }

  /// The mouse pressed and let go at `point`.
  func click(_ point: CGPoint) {
    let at = NSPoint(x: point.x, y: size.height - point.y)
    for type in [NSEvent.EventType.leftMouseDown, .leftMouseUp] {
      let event = NSEvent.mouseEvent(
        with: type, location: at, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: window.windowNumber, context: nil, eventNumber: 1,
        clickCount: 1, pressure: 1)
      event.map(window.sendEvent)
      RunLoop.main.run(until: Date().addingTimeInterval(0.02))
    }
  }

  /// Lets the window draw and the main actor's tasks run by turns, until `done`. Turns, not seconds: every other test
  /// of the package is at the same main actor. `done` may press something: once it holds it is not asked again.
  func until(turns: Int = 500, _ done: () -> Bool) async {
    for _ in 0..<turns {
      if done() { return }
      draw()
      try? await Task.sleep(for: .milliseconds(20))
    }
  }

  /// Turns for what must not come, once a sign says that what could have brought it was done.
  func turns() async { await until(turns: 20) { false } }

  private func draw() {
    RunLoop.main.run(until: Date().addingTimeInterval(0.02))
    window.contentView?.layoutSubtreeIfNeeded()
  }

  /// Every text field, for typing in one.
  var fields: [NSTextField] { views(NSTextField.self) }

  func views<Kind: NSView>(_ kind: Kind.Type) -> [Kind] {
    func all(_ view: NSView) -> [Kind] { ((view as? Kind).map { [$0] } ?? []) + view.subviews.flatMap(all) }
    return window.contentView.map(all) ?? []
  }

  /// What the keys go to, for a failure to say.
  var keysWith: String { window.firstResponder.map { "\(type(of: $0))" } ?? "nothing" }

  /// Written to KOS_SNAPSHOT_DIR, when there is one.
  func save(_ name: String) throws {
    guard let dir = ProcessInfo.processInfo.environment["KOS_SNAPSHOT_DIR"], let host = window.contentView else { return }
    let rep = try #require(host.bitmapImageRepForCachingDisplay(in: host.bounds))
    host.cacheDisplay(in: host.bounds, to: rep)
    try #require(rep.representation(using: .png, properties: [:])).write(to: URL(fileURLWithPath: dir).appendingPathComponent("\(name).png"))
  }
}
