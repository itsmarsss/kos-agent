import CoreGraphics
import DeviceCore
import Testing

@testable import DeviceUI

/// The Mac as a step meets it, made up: what is there from the nth look on.
@MainActor
private final class FakeEyes: StepEyes {
  static let mail = ReachedApp(pid: 10, bundle: "com.apple.mail", name: "Mail")
  static let terminal = ReachedApp(pid: 12, bundle: "com.apple.Terminal", name: "Terminal")

  var turnsAt = Int.max
  private(set) var looks = 0

  private func now() -> ReachedApp {
    looks += 1
    return looks < turnsAt ? Self.mail : Self.terminal
  }

  func keys() -> KeyScene {
    let app = now()
    // A panel takes the keyboard and Mail stays in front.
    return KeyScene(front: Self.mail, keyboard: app)
  }

  func pointer(at points: [Point], pressing: Bool) -> PointerScene {
    let app = now()
    return PointerScene(under: points.map { _ in .app(app) })
  }
}

/// KOS's hands posting to nowhere, so nothing reaches the Mac the tests run on.
@MainActor
@Suite("The hands stop part way")
struct StepGuardTests {
  private final class Posted {
    var events: [CGEventType] = []
    func count(_ type: CGEventType) -> Int { events.filter { $0 == type }.count }
  }

  private func hands(_ eyes: FakeEyes) -> (InputInjector, Posted) {
    let posted = Posted()
    let injector = InputInjector(outlet: .init(post: { event, _ in posted.events.append(event.type) }, cursor: { .zero }))
    injector.quick = { true }
    let hold = StepGuard(AppReach(hidden: [], whole: true), eyes: eyes)
    hold.aim([Point(x: 300, y: 300)])
    injector.hold = { try hold.hold($0) }
    return (injector, posted)
  }

  private func code(_ work: () async throws -> Void) async -> ErrorCode? {
    do { try await work() } catch { return (error as? DeviceError)?.code }
    return nil
  }

  @Test("a panel that takes the keyboard part way through a line gets none of the rest")
  func typing() async {
    let eyes = FakeEyes()
    eyes.turnsAt = 3
    let (injector, posted) = hands(eyes)
    let steps = Typing.steps(for: String(repeating: "abcdefgh", count: 10))
    #expect(steps.count > 3)
    #expect(await code { try await injector.type(steps) } == .refused)
    #expect(posted.count(.keyDown) == 2)
  }

  @Test("each repeat of a key is asked for")
  func repeats() async {
    let eyes = FakeEyes()
    eyes.turnsAt = 4
    let (injector, posted) = hands(eyes)
    #expect(await code { try await injector.press(KeyCombo(code: 36, modifiers: []), times: 9) } == .refused)
    #expect(posted.count(.keyDown) == 3)
  }

  @Test("a window that comes under the pointer during its glide is not clicked")
  func gliding() async {
    let eyes = FakeEyes()
    eyes.turnsAt = 2
    let (injector, posted) = hands(eyes)
    #expect(await code { try await injector.click(at: CGPoint(x: 300, y: 300), button: .left, count: 1, modifiers: []) } == .refused)
    #expect(posted.count(.leftMouseDown) == 0)
  }

  @Test("what is read away from the main thread is asked again on arrival, before the press and before a drag takes hold")
  func arriving() async {
    for drag in [false, true] {
      let (injector, posted) = hands(FakeEyes())
      injector.arrived = { throw DeviceError(.stale, "moved") }
      let at = CGPoint(x: 300, y: 300)
      let said = await code {
        if drag { try await injector.drag(from: at, to: .zero) } else { try await injector.click(at: at, button: .left, count: 1, modifiers: []) }
      }
      #expect(said == .stale && posted.count(.leftMouseDown) == 0)
    }
  }

  @Test("a drag stopped part way is put back with Escape, then let go of; one that finishes only drops")
  func dragging() async {
    let eyes = FakeEyes()
    let (injector, posted) = hands(eyes)
    injector.arrived = { eyes.turnsAt = eyes.looks + 3 }
    #expect(await code { try await injector.drag(from: .zero, to: CGPoint(x: 300, y: 300)) } == .refused)
    #expect(posted.count(.leftMouseDown) == 1 && posted.count(.leftMouseUp) == 1)
    #expect(posted.events.suffix(3) == [.keyDown, .keyUp, .leftMouseUp])

    let (whole, dropped) = hands(FakeEyes())
    #expect(await code { try await whole.drag(from: .zero, to: CGPoint(x: 300, y: 300)) } == nil)
    #expect(dropped.count(.leftMouseUp) == 1 && dropped.count(.keyDown) == 0)
  }

  @Test("with nothing changed a click goes through")
  func through() async {
    let (injector, posted) = hands(FakeEyes())
    #expect(await code { try await injector.click(at: CGPoint(x: 300, y: 300), button: .left, count: 2, modifiers: []) } == nil)
    #expect(posted.count(.leftMouseDown) == 2)
  }
}
