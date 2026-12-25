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
    model.say("go", files: [])
    #expect(model.foot == "Thinking")
    #expect(model.footLive)
    // As the window does when it tells KOS: before anything comes back.
    model.stopTold()
    #expect(model.stopping)
    #expect(model.stopDown)
    #expect(model.foot == "Stopping")
    #expect(!model.footLive)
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
}
