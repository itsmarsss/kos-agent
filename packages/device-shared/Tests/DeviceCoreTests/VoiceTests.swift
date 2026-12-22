import Foundation
import Testing

@testable import DeviceCore

@Suite("Voice rules")
struct VoiceRulesTests {
  @Test func stopSaidWholeIsTheDevicesStop() {
    for said in ["Stop", "stop.", "Stop it!", "KOS, stop", "hey KOS stop that", "Okay, cancel that please", "halt", "Abort"] {
      #expect(VoiceCommand.isStop(said), "\(said)")
    }
  }

  @Test func wordsThatOnlyHoldAStopAreForKOS() {
    for said in ["", "stop scrolling and open the other one", "do not stop", "cancel my two o'clock", "the bus stop", "kos", "please"] {
      #expect(!VoiceCommand.isStop(said), "\(said)")
    }
  }

  @Test func whatIsHeardIsNeverACommandOfTheChats() {
    #expect(VoiceCommand.plain("/approve") == "approve")
    #expect(VoiceCommand.plain("  // mode auto ") == "mode auto")
    #expect(VoiceCommand.plain("open /etc/hosts") == "open /etc/hosts")
    #expect(VoiceCommand.plain(" / ") == "")
  }

  @Test func speakingPausesASessionAtWorkAndHandsItBack() {
    var hold = VoiceHold()
    let paused = hold.began(working: true)
    #expect(paused && hold.holding)
    let handedBack = hold.ended()
    // Handed back once: nothing more to give.
    let again = hold.ended()
    #expect(handedBack && !again)
  }

  @Test func speakingWithNothingAtWorkPausesNothing() {
    var hold = VoiceHold()
    let paused = hold.began(working: false)
    let handedBack = hold.ended()
    #expect(!paused && !handedBack)
  }

  @Test func theOwnersHandMeanwhileKeepsThePause() {
    var hold = VoiceHold()
    _ = hold.began(working: true)
    hold.ownerTookOver()
    let handedBack = hold.ended()
    #expect(!handedBack)
  }

  /// Each key, as (escape, seconds after the first), and whether it was the second of a pair.
  private func pairs(_ keys: [(Bool, TimeInterval)]) -> [Bool] {
    let t = Date(timeIntervalSince1970: 1_800_000_000)
    var escape = DoubleEscape()
    return keys.map { escape.pressed(escape: $0.0, at: t.addingTimeInterval($0.1)) }
  }

  @Test func escapeTwiceWithinASecondStops() {
    // The pair is spent: a third is a first.
    #expect(pairs([(true, 0), (true, 0.6), (true, 0.8)]) == [false, true, false])
  }

  @Test func escapeTwiceSlowlyOrAroundAnotherKeyDoesNot() {
    #expect(pairs([(true, 0), (true, 1.4)]) == [false, false])
    #expect(pairs([(true, 0), (false, 0.2), (true, 0.4)]) == [false, false, false])
  }

  @Test func theTalkKeyIsTheStandardUntilTheOwnerChoosesOrClears() throws {
    #expect(TalkKey.resolve(kept: nil, standardFree: true) == TalkKey.standard)
    // Something else has Control+Space: no key, rather than one that does nothing.
    #expect(TalkKey.resolve(kept: nil, standardFree: false) == nil)
    #expect(TalkKey.resolve(kept: "", standardFree: true) == nil)
    #expect(TalkKey.resolve(kept: "alt+cmd+j", standardFree: false) == KeyCombo(code: 38, modifiers: [.option, .command]))
    #expect(TalkKey.resolve(kept: "not a key", standardFree: true) == nil)
  }

  @Test func aShortcutIsKeptAsItReadsBackAndShownAsAMacWritesIt() throws {
    for combo in [TalkKey.standard, KeyCombo(code: 38, modifiers: [.option, .command]), KeyCombo(code: 96), KeyCombo(code: 123, modifiers: [.control, .shift])] {
      let text = try #require(combo.text)
      let read = try KeyCombo.parse(text)
      #expect(read.code == combo.code && read.modifiers == combo.modifiers, "\(text)")
    }
    #expect(TalkKey.standard.text == "ctrl+space")
    #expect(TalkKey.standard.label == "⌃Space")
    #expect(KeyCombo(code: 40, modifiers: [.option, .command]).label == "⌥⌘K")
    #expect(KeyCombo(code: 96).label == "F5")
  }

  @Test func recordingTakesOnlyAShortcutThatWorksEverywhere() {
    #expect(TalkKey.recorded(code: 53, modifiers: []) == .cancel)
    // A bare letter, or one with Shift alone, would be taken from everything typed.
    #expect(TalkKey.recorded(code: 0, modifiers: []) == .ignore)
    #expect(TalkKey.recorded(code: 0, modifiers: .shift) == .ignore)
    #expect(TalkKey.recorded(code: 49, modifiers: [.control, .numericPad]) == .keep(TalkKey.standard))
    #expect(TalkKey.recorded(code: 96, modifiers: []) == .keep(KeyCombo(code: 96)))
    #expect(TalkKey.recorded(code: 53, modifiers: .command) == .keep(KeyCombo(code: 53, modifiers: .command)))
  }
}
