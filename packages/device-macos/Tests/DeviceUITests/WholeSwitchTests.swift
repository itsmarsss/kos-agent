import DeviceCore
import Foundation
import Testing

@testable import DeviceUI

/// Whole screen's switch, over a Mac made of closures: nobody is asked for a finger here.
@MainActor
@Suite("Whole screen's switch")
struct WholeSwitchTests {
  @MainActor
  private final class Mac {
    let whole: WholeSwitch
    var connected = [WholeState.Choice(id: "home", name: "home.local")]
    var lacks: WholeScreen.End?
    var taken: StopKey?
    var refusal: WholeScreen.Refusal?
    var phase = WholeScreen.Phase.off
    var did: [String] = []

    init(offered: Bool = true) {
      whole = WholeSwitch(offered: offered)
      whole.connected = { [unowned self] in connected }
      whole.lacks = { [unowned self] _ in lacks }
      whole.stopKeyTaken = { [unowned self] in taken }
      whole.turnOn = { [unowned self] kos in
        did.append("ask \(kos)")
        if let refusal { throw refusal }
        phase = .on
      }
      whole.turnOff = { [unowned self] in did.append("off") }
      whole.stands = { [unowned self] in (phase, phase == .off ? nil : Date(timeIntervalSince1970: 28 * 60 - 10)) }
    }

    var state: WholeState? { whole.state(now: Date(timeIntervalSince1970: 0)) }
    func settle() async { for _ in 0..<20 where whole.asking { await Task.yield() } }
  }

  @Test("not offered, no window has it and a press does nothing")
  func notOffered() async {
    let mac = Mac(offered: false)
    #expect(mac.state == nil)
    mac.whole.press(on: true)
    mac.whole.choose("home")
    mac.whole.press(on: false)
    await mac.settle()
    #expect(mac.did.isEmpty && !mac.whole.asking)
  }

  @Test("one KOS connected: a press asks for the owner's hand, once, and then says the time left")
  func one() async {
    let mac = Mac()
    mac.whole.press(on: true)
    #expect(mac.whole.asking)
    mac.whole.press(on: true)
    await mac.settle()
    #expect(mac.did == ["ask home"] && mac.state == WholeState(phase: .on, left: "28 min"))
    mac.whole.press(on: false)
    #expect(mac.did == ["ask home", "off"])
  }

  @Test("several connected: the owner picks one first, and a second press puts the choice away")
  func several() async {
    let mac = Mac()
    mac.connected.append(.init(id: "work", name: "work.local"))
    mac.whole.press(on: true)
    #expect(mac.state?.choices.map(\.id) == ["home", "work"] && mac.did.isEmpty)
    mac.whole.press(on: true)
    #expect(mac.state?.choices.isEmpty == true)
    mac.whole.press(on: true)
    mac.whole.choose("gone")
    #expect(mac.did.isEmpty)
    mac.whole.choose("work")
    await mac.settle()
    #expect(mac.did == ["ask work"] && mac.state?.choices.isEmpty == true)
  }

  @Test("what it lacks is said before anyone is asked for a hand")
  func lacks() async {
    let mac = Mac()
    for lacks in [WholeScreen.End.permission, .shutOff, .away, .line] {
      mac.lacks = lacks
      mac.whole.press(on: true)
      #expect(!mac.whole.asking && mac.state?.problem != nil, "\(lacks)")
    }
    mac.connected = []
    mac.lacks = nil
    mac.whole.press(on: true)
    #expect(mac.state?.problem == "KOS is not connected" && mac.did.isEmpty)
    mac.whole.putAway()
    #expect(mac.state?.problem == nil)
  }

  @Test("a stop key another app holds is said first, and the mode stays off until there is one that works")
  func stopKey() async {
    let mac = Mac()
    mac.taken = .period
    mac.whole.press(on: true)
    #expect(!mac.whole.asking && mac.did.isEmpty)
    #expect(mac.state?.problem == "⌃⌥⌘. is taken: pick another stop key")
    mac.taken = nil
    mac.whole.press(on: true)
    await mac.settle()
    #expect(mac.did == ["ask home"])
  }

  @Test("a refusal after the hand was given is said too")
  func refused() async {
    let mac = Mac()
    mac.refusal = .oldProof
    mac.whole.press(on: true)
    await mac.settle()
    #expect(mac.state == WholeState(problem: "That took too long. Try again."))
  }
}
