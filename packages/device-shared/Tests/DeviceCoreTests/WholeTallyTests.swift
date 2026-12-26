import Foundation
import Testing

@testable import DeviceCore

@Suite("What Whole screen did")
struct WholeTallyTests {
  @Test("counts steps, refusals and what would have asked; a look and a miss are none of them")
  func counts() {
    var tally = WholeTally()
    #expect(tally.words == "No steps")
    tally.did(.pointerClick)
    #expect(tally.words == "1 step")
    for method in [CallMethod.screenCapture, .elementAt, .keysFocus] { tally.did(method) }
    tally.failed(.pointerClick, DeviceError(.stale, "Moved."))
    #expect(tally.words == "1 step")
    for _ in 0..<40 { tally.did(.keysType) }
    tally.wouldHaveAsked(6)
    tally.failed(.appOpen, DeviceError(.refused, "Terminal is refused.", app: "Terminal"))
    #expect(tally.words == "41 steps · 6 would have asked · 1 refused")
  }

  @Test("a step on KOS's own window or the Apple menu, and a start in a refused app, are refusals too")
  func refusals() {
    var tally = WholeTally()
    tally.failed(.pointerClick, Landing.ownRefusal)
    tally.failed(.elementAct, MenuPath.appleMenuRefusal)
    tally.failed(.keysPress, StepWatch.appleMenuOpen)
    #expect(tally.refused == 3)
    tally.failed(.sessionBegin, DeviceError(.refused, "Terminal is refused.", app: "Terminal"))
    #expect(tally.refused == 4 && tally.refusal == "Refused: Terminal")
    // Not refused, only not now.
    tally.failed(.sessionBegin, DeviceError(.refused, "The owner has control of this Mac."))
    tally.failed(.keysType, DeviceError(.target, "The owner is typing on this Mac."))
    #expect(tally.refused == 4)
  }

  @Test("a number KOS sends cannot run it away or back")
  func bounded() {
    var tally = WholeTally()
    tally.wouldHaveAsked(-5)
    #expect(tally.skipped == 0)
    for _ in 0..<3 { tally.wouldHaveAsked(.max) }
    #expect(tally.skipped == 300)
  }

  @Test("names the app a step was refused until one goes through")
  func refusal() {
    var tally = WholeTally()
    let terminal = ReachedApp(pid: 1, bundle: "com.apple.Terminal", name: "Terminal")
    tally.failed(.pointerClick, AppReach(hidden: [], whole: true).refusal(terminal)!)
    #expect(tally.refusal == "Refused: Terminal")
    tally.did(.screenCapture)
    #expect(tally.refusal == "Refused: Terminal")
    tally.did(.pointerClick)
    #expect(tally.refusal == nil)
    tally.failed(.keysType, DeviceError(.secureInput, "A password field has focus."))
    #expect(tally.refusal == "Refused a step")
  }
}

@Suite("The owner's own rules for Whole screen")
struct WholeRulesTests {
  @Test("an app they add is refused with the built-in ones, in the mode alone, and a helper of it with it")
  func neverTouch() {
    let reach = AppReach(hidden: [], whole: true, never: ["com.example.Bank"])
    for bundle in ["com.example.Bank", "com.example.bank", "com.example.bank.helper"] {
      let app = ReachedApp(pid: 1, bundle: bundle, name: "Bank")
      let refusal = reach.refusal(app)
      #expect(refusal?.code == .refused && refusal?.app == "Bank")
      #expect(reach.mayTakeKeys(app))
      #expect(AppReach(hidden: [], whole: false, never: ["com.example.Bank"]).refusal(app) == nil)
    }
    #expect(reach.refusal(ReachedApp(pid: 1, bundle: "com.example.Banking", name: "Other")) == nil)
    #expect(reach.refusal(ReachedApp(pid: 1, bundle: "com.apple.Terminal", name: "Terminal")) != nil)
  }

  @Test("are kept with the rest of their rules, each app once")
  func kept() {
    var rules = OwnerRules()
    rules.wholeMinutes = 60
    rules.paymentsAsk = true
    rules.refuse("com.example.Bank")
    rules.refuse("com.example.bank")
    #expect(rules.neverTouch == ["com.example.Bank"])
    #expect(OwnerRules.read(rules.kept()) == rules)
    #expect(OwnerRules().paymentsAsk == nil)
    rules.unrefuse("COM.EXAMPLE.BANK")
    #expect(rules.neverTouch == [])
  }

  @Test("there is a stop key while the mode is on, and theirs when they set one")
  func stopKey() {
    #expect(StopKey.none.held(wholeOn: true) == .period && StopKey.none.held(wholeOn: false) == .none)
    #expect(StopKey.escape.held(wholeOn: true) == .escape)
  }

  @Test("the switch waits for KOS to refuse its own yeses")
  func notOffered() {
    // Turned on with step 5 of the design, and not before it (docs/security.md, Whole screen).
    #expect(!WholeScreen.offered)
  }
}
