import Testing

@testable import DeviceCore

@Suite("A session's keys go to what the session works in")
struct KeyboardHandOverTests {
  @Test("KOS for Mac having the keyboard is handed over, never refused")
  func handsOver() {
    #expect(KeyboardHandOver.before(OwnKeyboard(alert: false, held: false)) == .type)
    #expect(KeyboardHandOver.before(OwnKeyboard(alert: false, held: true)) == .handOver)
    #expect(KeyboardHandOver.after(OwnKeyboard(alert: false, held: false)) == nil)
  }

  @Test("only an alert of its own refuses the keys, before and after")
  func alert() {
    for held in [false, true] {
      guard case .refuse(let error) = KeyboardHandOver.before(OwnKeyboard(alert: true, held: held)) else {
        Issue.record("typed with an alert open")
        continue
      }
      #expect(error.code == .target)
    }
    #expect(KeyboardHandOver.after(OwnKeyboard(alert: true, held: false))?.code == .target)
  }

  @Test("a keyboard that could not be given back is said, and nothing typed")
  func stuck() {
    let error = KeyboardHandOver.after(OwnKeyboard(alert: false, held: true))
    #expect(error?.code == .target)
    #expect(error?.message.contains("nothing was typed") == true)
  }
}
