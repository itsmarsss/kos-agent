import Testing

@testable import DeviceCore

@Suite("A step held to what it began on")
struct StepWatchTests {
  private let mail = ReachedApp(pid: 10, bundle: "com.apple.mail", name: "Mail")
  private let notes = ReachedApp(pid: 11, bundle: "com.apple.Notes", name: "Notes")
  private let terminal = ReachedApp(pid: 12, bundle: "com.googlecode.iterm2", name: "iTerm2")
  private let page = ReachedApp(pid: 13, bundle: nil, name: nil, system: true)
  private let whole = AppReach(hidden: [], whole: true)

  /// What each scene after the other is answered with, as one step meets them.
  private func keys(_ scenes: [KeyScene]) -> [ErrorCode?] {
    var watch = StepWatch(whole)
    return scenes.map { scene in
      do { try watch.keys(scene) } catch { return (error as? DeviceError)?.code }
      return nil
    }
  }

  @Test("goes on within its app, a page's own process included, and stops when another takes the keyboard")
  func stays() {
    let there = KeyScene(front: mail, keyboard: mail, element: mail)
    let inPage = KeyScene(front: mail, keyboard: mail, element: page)
    #expect(keys([there, inPage, there, KeyScene(front: notes, keyboard: notes)]) == [nil, nil, nil, .stale])
  }

  @Test("judges what has the keyboard, not only what is in front, and refuses when it cannot be told")
  func whoHasIt() {
    #expect(keys([KeyScene(front: mail, keyboard: terminal)]) == [.refused])
    #expect(keys([KeyScene(front: mail, keyboard: mail, element: terminal)]) == [.refused])
    #expect(keys([KeyScene(front: terminal, keyboard: mail)]) == [.refused])
    #expect(keys([KeyScene(front: mail, keyboard: nil)]) == [.refused])
    #expect(keys([KeyScene(front: nil, keyboard: mail)]) == [.refused])
  }

  @Test("a shell's or a password app's window over the others is reason enough; the Mac's own notices are not")
  func over() {
    let notices = ReachedApp(pid: 14, bundle: "com.apple.notificationcenterui", name: nil)
    #expect(keys([KeyScene(front: mail, keyboard: mail, floating: [notices, notes])]) == [nil])
    for over in [terminal, ReachedApp(pid: 15, bundle: "com.1password.1password", name: nil), ReachedApp(pid: 16, bundle: nil, name: nil)] {
      #expect(keys([KeyScene(front: mail, keyboard: mail, floating: [over])]) == [.refused])
    }
    #expect(KeyScene.floats(layer: 3, height: 400, alpha: 1) && KeyScene.floats(layer: 25, height: 400, alpha: 1))
    #expect(!KeyScene.floats(layer: 0, height: 400, alpha: 1) && !KeyScene.floats(layer: 25, height: 24, alpha: 1) && !KeyScene.floats(layer: 3, height: 400, alpha: 0))
  }

  @Test("a password field that takes the focus part way stops it, unless the key moves on from one; only Escape goes to an open Apple menu")
  func fields() throws {
    let secure = KeyScene(front: mail, keyboard: mail, secure: true)
    #expect(keys([KeyScene(front: mail, keyboard: mail), secure]) == [nil, .secureInput])
    var watch = StepWatch(whole)
    try watch.keys(secure, secureAllowed: true)
    let open = KeyScene(front: mail, keyboard: mail, appleMenu: true)
    #expect(keys([open]) == [.target])
    try watch.keys(open, closes: true)
  }

  @Test("the pointer stops when another app, or KOS's own window, comes under where it presses")
  func pointer() throws {
    func after(_ next: PointerScene) -> ErrorCode? {
      var watch = StepWatch(whole)
      do {
        try watch.pointer(PointerScene(under: [.app(mail), .app(notes)]))
        try watch.pointer(next)
      } catch { return (error as? DeviceError)?.code }
      return nil
    }
    // A window dragged along is under both ends by the time it is let go.
    #expect(after(PointerScene(under: [.app(mail), .app(mail)])) == nil)
    #expect(after(PointerScene(under: [.app(mail), .app(page)])) == .stale)
    #expect(after(PointerScene(under: [.app(mail), .desktop])) == .stale)
    #expect(after(PointerScene(under: [.app(terminal), .app(notes)])) == .refused)
    #expect(after(PointerScene(under: [.own, .app(notes)])) == .target)
    #expect(after(PointerScene(under: [.app(mail), .app(notes)], appleMenu: true)) == .target)
    // A click in one app and a drag after it are two aims of one step.
    var watch = StepWatch(whole)
    try watch.pointer(PointerScene(under: [.app(mail)]))
    watch.aimed()
    try watch.pointer(PointerScene(under: [.app(notes)]))
  }
}
