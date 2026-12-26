import CoreGraphics
import Testing

@testable import DeviceKit

/// The thread follows a reply as it arrives until the owner scrolls up to read, and again once they are back at its end.
@MainActor
@Suite("The thread's end")
struct ThreadEndTests {
  /// What shows, 500 tall, `top` down a page of a height.
  private func at(_ content: CGFloat, top: CGFloat) -> ThreadEnd.Place { .init(top: top, content: content, visible: 500) }

  @Test func wordsArrivingAreFollowedAndTheOwnersReadingIsNotMoved() {
    let end = ThreadEnd()
    end.measure(at(500, top: 0))
    // Taller by a long paragraph: the end is out of sight, and the thread goes to it.
    end.measure(at(800, top: 0))
    #expect(end.following)
    // On its way there, and taller again meanwhile.
    end.measure(at(800, top: 150))
    end.measure(at(900, top: 150))
    #expect(end.following)
    end.measure(at(900, top: 400))
    // The owner scrolls up to read, a little at first.
    end.measure(at(900, top: 390))
    #expect(end.following)
    end.measure(at(900, top: 300))
    #expect(!end.following)
    end.measure(at(1200, top: 300))
    #expect(!end.following)
    // Back at the end.
    end.measure(at(1200, top: 690))
    #expect(end.following)
  }

  /// What SwiftUI says as a page grows past the window: past its end, then where it was.
  @Test func aPlacePastTheEndIsNotOneTheOwnerLeft() {
    let end = ThreadEnd()
    end.measure(at(300, top: 0))
    end.measure(at(560, top: 260))
    end.measure(at(560, top: 0))
    #expect(end.following)
  }

  @Test func aShorterPageIsNotTheOwnerScrolling() {
    let end = ThreadEnd()
    end.measure(at(1200, top: 700))
    end.measure(at(1100, top: 500))
    #expect(end.following)
  }

  @Test func theOwnersOwnWordsBringTheEndBack() {
    let end = ThreadEnd()
    end.measure(at(1200, top: 700))
    end.measure(at(1200, top: 100))
    #expect(!end.following)
    end.follow()
    #expect(end.following)
  }
}
