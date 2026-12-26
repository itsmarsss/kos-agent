import CoreGraphics
import DeviceCore
import Foundation

/// KOS's hands: mouse and keyboard events posted the way hardware posts them.
///
/// Every event carries `stamp`, so the owner-input monitor knows KOS's hand
/// from the owner's. Pointer moves glide rather than jump, so the owner can
/// follow them. Before every step the controller is asked whether to go on;
/// an action stopped half way lets go of any button or key it was holding,
/// so the owner never takes over with a stuck shift or a held drag. In Whole screen each beat is also held to what
/// the step began on (`hold`), right before it is posted.
@MainActor
public final class InputInjector: SecretKeyboard {
  /// Where the events go, to one app alone when a pid is given, and where the pointer is. Tests give their own.
  public struct Outlet {
    var post: (CGEvent, pid_t?) -> Void
    var cursor: () -> CGPoint

    public static let system = Outlet(
      post: { event, pid in if let pid { event.postToPid(pid) } else { event.post(tap: .cghidEventTap) } },
      cursor: { CGEvent(source: nil)?.location ?? .zero })
  }

  static let stamp: Int64 = 0x4B4F_5344

  private let outlet: Outlet
  private let source = CGEventSource(stateID: .hidSystemState)
  /// Where and when the pointer was last sent, for telling KOS's motion apart even if the stamp is lost.
  private var lastPointer: (point: CGPoint, at: Date)?
  /// A drag has the left button down.
  private var holdsLeft = false
  /// Each point the pointer passes, so KOS's cursor follows it.
  public var onPointer: ((CGPoint) -> Void)?
  /// Each burst of typing, so the cursor's tag can say KOS is typing.
  public var onKeys: (() -> Void)?
  /// Why to stop now, asked before each step; nothing to go on.
  public var interruption: () -> DeviceError? = { nil }
  /// The owner would rather KOS's pointer got there than be watched getting there.
  public var quick: () -> Bool = { false }
  /// Whether what the next beat lands on is still what the step may touch.
  public var hold: (StepBeat) throws -> Void = { _ in }
  /// Asked once the pointer is there and before it presses, for what is read away from the main thread.
  public var arrived: @MainActor () async throws -> Void = {}

  public init(outlet: Outlet = .system) {
    self.outlet = outlet
  }

  public func move(to target: CGPoint, holding button: MouseButton? = nil) async throws {
    let start = outlet.cursor()
    let glide = Glide(from: Point(x: start.x, y: start.y), to: Point(x: target.x, y: target.y), quick: quick())
    for point in glide.points {
      try check(.passing)
      let type = button.map(Self.dragType) ?? .mouseMoved
      let at = CGPoint(x: point.x, y: point.y)
      post(CGEvent(mouseEventSource: source, mouseType: type, mouseCursorPosition: at, mouseButton: Self.cgButton(button ?? .left)))
      onPointer?(at)
      try await wait(glide.interval)
    }
  }

  public func click(at point: CGPoint, button: MouseButton, count: Int, modifiers: Modifiers) async throws {
    try await move(to: point)
    try await arrived()
    let flags = CGEventFlags(rawValue: modifiers.rawValue)
    for n in 1...count {
      try check(.pressing)
      for down in [true, false] {
        let event = CGEvent(
          mouseEventSource: source, mouseType: down ? Self.downType(button) : Self.upType(button),
          mouseCursorPosition: point, mouseButton: Self.cgButton(button))
        event?.setIntegerValueField(.mouseEventClickState, value: Int64(n))
        event?.flags = flags
        post(event)
      }
      // Quick enough to read as one double click, slow enough for apps to see two.
      if n < count { try await wait(0.06) }
    }
  }

  public func drag(from start: CGPoint, to end: CGPoint) async throws {
    try await move(to: start)
    try await arrived()
    try check(.pressing)
    post(CGEvent(mouseEventSource: source, mouseType: .leftMouseDown, mouseCursorPosition: start, mouseButton: .left))
    holdsLeft = true
    defer { letGo() }
    try await wait(0.05)
    try await move(to: end, holding: .left)
    try await wait(0.05)
    // Asked once more before it drops: past here what it carries is where the step meant it to be.
    try check(.pressing)
    release()
  }

  /// Lets go of a drag cut short, at once: a session that ends as the Mac sleeps cannot wait for the drag's next step
  /// to notice. Escape goes first, which puts back what a drag carries, so it is not dropped on whatever the pointer
  /// happens to be over. The one thing held from one step to the next; keys go down and up in one.
  public func letGo() {
    guard holdsLeft else { return }
    postKey(Self.escape, down: true, flags: [])
    postKey(Self.escape, down: false, flags: [])
    release()
  }

  private static let escape: UInt16 = 53

  private func release() {
    guard holdsLeft else { return }
    holdsLeft = false
    post(CGEvent(mouseEventSource: source, mouseType: .leftMouseUp, mouseCursorPosition: outlet.cursor(), mouseButton: .left))
  }

  /// Lines, positive down and right, one notch at a time so it scrolls rather than leaps.
  public func scroll(at point: CGPoint, dx: Int, dy: Int) async throws {
    try await move(to: point)
    try await arrived()
    for step in 0..<max(abs(dx), abs(dy)) {
      try check(.passing)
      let vertical = step < abs(dy) ? Int32(-dy.signum()) : 0
      let horizontal = step < abs(dx) ? Int32(-dx.signum()) : 0
      post(CGEvent(scrollWheelEvent2Source: source, units: .line, wheelCount: 2, wheel1: vertical, wheel2: horizontal, wheel3: 0))
      try await wait(0.012)
    }
  }

  public func type(_ steps: [TypingStep]) async throws {
    for step in steps {
      switch step {
      case .text(let run):
        try check(.keys(nil))
        onKeys?()
        postText(run)
      case .key(let combo): try await press(combo, times: 1)
      }
      try await wait(0.012)
    }
  }

  public func press(_ combo: KeyCombo, times: Int) async throws {
    let held = Modifiers.pressable.filter { combo.modifiers.contains($0.0) }
    for n in 0..<times {
      try check(.keys(combo))
      onKeys?()
      var flags: Modifiers = []
      var down: [(Modifiers, UInt16)] = []
      defer {
        for (modifier, code) in down.reversed() {
          flags.remove(modifier)
          postKey(code, down: false, flags: flags)
        }
      }
      for (modifier, code) in held {
        flags.insert(modifier)
        postKey(code, down: true, flags: flags)
        down.append((modifier, code))
      }
      postKey(combo.code, down: true, flags: flags.union(combo.implied))
      postKey(combo.code, down: false, flags: flags.union(combo.implied))
      if n < times - 1 { try await wait(0.03) }
    }
  }

  /// Whether an event seen system-wide is one this app posted: it carries the
  /// stamp, or it is the pointer arriving where KOS just sent it.
  public func posted(_ event: CGEvent) -> Bool {
    if event.getIntegerValueField(.eventSourceUserData) == Self.stamp { return true }
    guard let last = lastPointer, Date().timeIntervalSince(last.at) < 0.25 else { return false }
    return hypot(event.location.x - last.point.x, event.location.y - last.point.y) < 1
  }

  // MARK: Posting

  private func post(_ event: CGEvent?) {
    guard let event else { return }
    event.setIntegerValueField(.eventSourceUserData, value: Self.stamp)
    if event.type != .keyDown, event.type != .keyUp, event.type != .scrollWheel {
      lastPointer = (event.location, Date())
    }
    outlet.post(event, nil)
  }

  private func postKey(_ code: UInt16, down: Bool, flags: Modifiers) {
    let event = CGEvent(keyboardEventSource: source, virtualKey: code, keyDown: down)
    event?.flags = CGEventFlags(rawValue: flags.rawValue)
    post(event)
  }

  /// A run of characters as one key event carrying them, whatever the keyboard layout.
  private func postText(_ run: String) {
    Array(run.utf16).withUnsafeBufferPointer { postUnits($0) }
  }

  /// UTF-16 units as one key event carrying them, posted straight from the caller's buffer, to `pid` alone when it is
  /// given: a secret's chunk goes from its SecretBuffer into the event, to the approved app, and is kept nowhere here.
  func postUnits(_ units: UnsafeBufferPointer<UInt16>, to pid: pid_t? = nil) {
    guard let base = units.baseAddress else { return }
    for down in [true, false] {
      guard let event = CGEvent(keyboardEventSource: source, virtualKey: 0, keyDown: down) else { continue }
      event.flags = []
      event.keyboardSetUnicodeString(stringLength: units.count, unicodeString: base)
      if let pid {
        event.setIntegerValueField(.eventSourceUserData, value: Self.stamp)
        outlet.post(event, pid)
      } else {
        post(event)
      }
    }
  }

  // MARK: SecretKeyboard

  public var canPost: Bool { CGPreflightPostEventAccess() }

  public func post(_ units: UnsafeBufferPointer<UInt16>, to pid: Int32) throws {
    postUnits(units, to: pid)
  }

  /// After each character of a secret: the owner's hand or Stop halts it, and the characters are paced as typing is.
  public func between() async throws {
    onKeys?()
    if let reason = interruption() { throw reason }
    try await wait(0.012)
  }

  private func check(_ beat: StepBeat) throws {
    if let reason = interruption() { throw reason }
    try hold(beat)
  }

  private func wait(_ seconds: Double) async throws {
    try await Task.sleep(nanoseconds: UInt64(seconds * 1_000_000_000))
  }

  // MARK: Buttons

  private static func cgButton(_ button: MouseButton) -> CGMouseButton {
    switch button {
    case .left: return .left
    case .right: return .right
    case .middle: return .center
    }
  }

  private static func downType(_ button: MouseButton) -> CGEventType {
    switch button {
    case .left: return .leftMouseDown
    case .right: return .rightMouseDown
    case .middle: return .otherMouseDown
    }
  }

  private static func upType(_ button: MouseButton) -> CGEventType {
    switch button {
    case .left: return .leftMouseUp
    case .right: return .rightMouseUp
    case .middle: return .otherMouseUp
    }
  }

  private static func dragType(_ button: MouseButton) -> CGEventType {
    switch button {
    case .left: return .leftMouseDragged
    case .right: return .rightMouseDragged
    case .middle: return .otherMouseDragged
    }
  }
}
