import Foundation
import Testing

@testable import DeviceKit

/// Stop is said in the window the moment it is pressed, not when KOS answers: the foot says Stopping with no dots and
/// no clock, the button is down, and it stays so until the turn's end arrives; a press KOS has not answered says so.
@MainActor
@Suite("Chat window: Stop")
struct ChatStopTests {
  @Test func aPressIsSaidAtOnceAndUntilTheTurnEnds() {
    let model = ChatModel()
    model.paired = true
    model.link = .connected
    model.show(conversation: "mac:owner", title: "Mac", lines: [])
    model.say("go", files: [])
    #expect(model.foot == "Thinking")
    #expect(model.footLine == .runs)
    // As the window does when it tells KOS: before anything comes back.
    model.stopTold()
    #expect(model.stopping)
    #expect(model.stopDown)
    #expect(model.foot == "Stopping")
    #expect(model.footLine == .words)
    // A step told meanwhile does not take the word back.
    model.status(taken: false, story: .some("› Look at the screen"), error: nil)
    #expect(model.foot == "Stopping")
    // The turn's end, as KOS pushes it.
    model.show(conversation: "mac:owner", title: "Mac", lines: [.you("go", files: []), .kos("Stopped.")])
    #expect(!model.working)
    #expect(!model.stopping)
    #expect(model.foot == nil)
  }

  @Test func aPressKOSHasNotAnsweredSaysSoAndCanBePressedAgain() async throws {
    let model = ChatModel()
    model.stopLateAfter = 0.05
    model.say("go", files: [])
    model.stopTold()
    #expect(!model.stopLate)
    try await Task.sleep(nanoseconds: 400_000_000)
    #expect(model.stopLate)
    #expect(model.foot == "Stopping, no answer from KOS yet")
    #expect(!model.stopDown)
    model.stopTold()
    #expect(model.stopDown)
    #expect(model.foot == "Stopping")
  }

  @Test func theNextTurnStartsWithNoPressLeftOver() {
    let model = ChatModel()
    model.say("go", files: [])
    model.stopTold()
    model.status(taken: false, story: .some(nil), error: nil)
    #expect(!model.working)
    model.say("and now this", files: [])
    #expect(model.working)
    #expect(!model.stopping)
    #expect(model.foot == "Thinking")
    // Nothing going: nothing is said to be stopping.
    let idle = ChatModel()
    idle.stopTold()
    #expect(!idle.stopping)
    #expect(idle.foot == nil)
  }

  @Test func aFailureGivesBackTheWordsItNamesIntoTheBoxAsItStands() {
    let model = ChatModel()
    model.show(conversation: "mac:owner", title: "Mac", lines: [])
    model.say("book the flight", files: [])
    model.status(taken: true, story: nil, error: nil, said: "book the flight", conversation: "mac:owner")
    model.say("use the Visa", files: [])
    model.status(taken: true, story: nil, error: nil, said: "use the Visa", conversation: "mac:owner")
    // Half-typed when the words come back.
    model.draft = "and a window"
    model.status(taken: false, story: nil, error: "Not sent", said: "use the Visa", conversation: "mac:owner")
    // Only the words named, ahead of what is typed: never the running turn's own, never over the box.
    #expect(model.draft == "use the Visa\nand a window")
    #expect(model.sending == ["book the flight"])
  }

  @Test func wordsAStopTookComeBackAloneAndTheStoppedTurnStaysAsItIs() {
    let model = ChatModel()
    model.show(conversation: "mac:owner", title: "Mac", lines: [])
    model.say("book the flight", files: [])
    model.status(taken: true, story: nil, error: nil, said: "book the flight", conversation: "mac:owner")
    model.status(taken: false, story: .some("› Open the airline"), error: nil, said: "book the flight", conversation: "mac:owner")
    model.say("use the Visa", files: [])
    model.status(taken: true, story: nil, error: nil, said: "use the Visa", conversation: "mac:owner")
    model.stopTold()
    model.draft = "and a window"
    // KOS hands the waiting words back, as edited on the dashboard while they waited, before the stopped turn ends.
    model.status(
      taken: false, story: nil, error: "Not sent: Stop was pressed before KOS read this.", said: "use the Visa", conversation: "mac:owner",
      unread: "use the Visa on file")
    #expect(model.draft == "use the Visa on file\nand a window")
    // The stopped turn's own words are not given back: sent again, they would run the stopped task again.
    #expect(model.sending == ["book the flight"])
    #expect(model.working)
    #expect(model.foot == "Stopping")
    #expect(model.error == "Not sent: Stop was pressed before KOS read this.")
    // Its end, as KOS pushes it.
    model.show(conversation: "mac:owner", title: "Mac", lines: [.you("book the flight", files: []), .kos("Stopped.")])
    #expect(!model.working)
    #expect(!model.stopping)
    #expect(model.draft == "use the Visa on file\nand a window")
  }

  @Test func wordsAStopTookAfterTheTurnIsOverLeaveNothingWorking() {
    let model = ChatModel()
    model.show(conversation: "mac:owner", title: "Mac", lines: [])
    for words in ["book the flight", "use the Visa", "take the train"] {
      model.say(words, files: [])
      model.status(taken: true, story: nil, error: nil, said: words, conversation: "mac:owner")
    }
    model.stopTold()
    model.show(conversation: "mac:owner", title: "Mac", lines: [.you("book the flight", files: []), .kos("Looking")])
    model.status(taken: false, story: .some(nil), error: nil, said: "book the flight", conversation: "mac:owner")
    model.draft = "and a window"
    model.status(taken: false, story: nil, error: "Not sent", said: "use the Visa", conversation: "mac:owner", unread: "use the Visa")
    #expect(model.working)
    model.status(taken: false, story: nil, error: "Not sent", said: "take the train", conversation: "mac:owner", unread: "take the train")
    #expect(!model.working)
    #expect(model.draft == "use the Visa\ntake the train\nand a window")
  }

  @Test func aStopOfASessionWithNoTurnIsOverWhenTheSessionIs() async throws {
    let model = ChatModel()
    model.stopLateAfter = 0.05
    model.session = .working
    model.stopTold()
    #expect(model.stopping)
    model.session = nil
    #expect(model.stopPressed == nil)
    try await Task.sleep(nanoseconds: 300_000_000)
    // The next ask is not drawn as a Stop nobody answered.
    #expect(!model.stopLate)
  }
}
