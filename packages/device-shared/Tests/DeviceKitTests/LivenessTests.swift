import Foundation
import SwiftUI
import Testing

#if os(macOS)
import AppKit
#endif

@testable import DeviceKit

/// Nothing live draws unseen, and KOS's face draws every frame only while something on it moves: each entry a
/// schedule gives is one redraw, so counting them counts the redraws.
@Suite("Liveness")
@MainActor
struct LivenessTests {
  /// Now, as the face's driver starts its motion from the clock.
  private let start = Date()

  /// The redraws a schedule asks for in the `seconds` after `start`, the first, drawn on appearing, not counted.
  private func redraws<S: TimelineSchedule>(_ schedule: S, seconds: Double) -> Int {
    var count = 0
    for date in schedule.entries(from: start, mode: .normal) {
      guard date.timeIntervalSince(start) < seconds else { break }
      if date > start { count += 1 }
    }
    return count
  }

  /// The face as the kit draws it, run on its own schedule for `seconds`: each entry is a frame drawn, which decides
  /// the gap to the next, as `TimelineView` asks for the next date once a frame is drawn.
  private func faceRedraws(mood: BlobMood, seconds: Double, open: Bool = true) -> Int {
    let driver = BlobDriver()
    var count = 0
    let schedule = GatedSchedule(FaceSchedule(pace: driver.pace), open: open)
    for date in schedule.entries(from: start, mode: .normal) {
      guard date.timeIntervalSince(start) < seconds else { break }
      _ = driver.frame(at: date.timeIntervalSinceReferenceDate, mood: mood, look: .kos, still: false)
      if date > start { count += 1 }
    }
    return count
  }

  @Test func aShutScheduleDrawsOnceAndWaits() {
    #expect(redraws(GatedSchedule(.periodic(from: start, by: 1), open: false), seconds: 60) == 0)
    #expect(redraws(GatedSchedule(.animation, open: false), seconds: 60) == 0)
    #expect(redraws(GatedSchedule(.periodic(from: start, by: 1), open: true), seconds: 10) == 9)
  }

  @Test func theFaceDoesNotDrawWhileUnseen() {
    #expect(faceRedraws(mood: .idle, seconds: 60, open: false) == 0)
    #expect(faceRedraws(mood: .working, seconds: 60, open: false) == 0)
  }

  @Test func theFaceRestsAtFifteenFramesASecondAndRunsAtSixtyWhenBusy() {
    let pace = FacePace()
    pace.busy = false
    #expect((149...150).contains(redraws(FaceSchedule(pace: pace), seconds: 10)))
    pace.busy = true
    #expect((599...600).contains(redraws(FaceSchedule(pace: pace), seconds: 10)))
  }

  @Test func anIdleFaceMostlyRests() {
    // A minute of an idle face: blinks, fidgets and glances go to 60, breathing alone stays at 15. Before, every
    // frame of the display: 3600 at 60 Hz, 7200 at 120.
    let idle = faceRedraws(mood: .idle, seconds: 60)
    #expect(idle >= 15 * 60)
    #expect(idle < 30 * 60)
    let asleep = faceRedraws(mood: .asleep, seconds: 60)
    #expect(asleep < 17 * 60)
  }

  @Test func aFaceAtWorkOrNeedingYouRunsEveryFrame() {
    #expect(faceRedraws(mood: .working, seconds: 10) > 590)
    #expect(faceRedraws(mood: .needsYou, seconds: 10) > 590)
  }

  @Test func aHoverOrAPokeQuickensARestingFace() {
    var blob = BlobMotion(now: 0)
    var now = 0.0
    // Settled: long enough for its start to ring out, stopped between a blink and a fidget.
    while (now < 30 || blob.lively(now: now)) && now < 120 {
      _ = blob.step(now: now, dt: 1.0 / 15, pointer: nil)
      now += 1.0 / 15
    }
    #expect(!blob.lively(now: now))
    blob.hover = true
    #expect(blob.lively(now: now))
    blob.hover = false
    blob.poke(now: now)
    #expect(blob.lively(now: now))
  }

  @Test func aSpringRingsTheSameDrawnAtFifteenAsAtSixty() {
    var fast = BlobMotion(now: 0)
    var slow = BlobMotion(now: 0)
    fast.poke(now: 0)
    slow.poke(now: 0)
    var a = fast.step(now: 0, dt: 1.0 / 60, pointer: nil)
    var b = slow.step(now: 0, dt: 1.0 / 60, pointer: nil)
    for frame in 1...30 {
      a = fast.step(now: Double(frame) / 60, dt: 1.0 / 60, pointer: nil)
      if frame % 4 == 0 { b = slow.step(now: Double(frame) / 60, dt: 4.0 / 60, pointer: nil) }
    }
    #expect(abs(a.scaleX - b.scaleX) < 0.02)
    #expect(abs(a.skew - b.skew) < 0.3)
  }

  @Test func aPulseSwingsEasedAndBack() {
    #expect(Pulsing<EmptyView>.swing(at: 0, period: 2) == 0)
    #expect(abs(Pulsing<EmptyView>.swing(at: 1, period: 2) - 0.5) < 1e-9)
    #expect(Pulsing<EmptyView>.swing(at: 2, period: 2) == 1)
    #expect(abs(Pulsing<EmptyView>.swing(at: 3, period: 2) - 0.5) < 1e-9)
    #expect(abs(Pulsing<EmptyView>.swing(at: 4, period: 2)) < 1e-9)
  }

  #if os(macOS)
  @Test func aWindowNotOnScreenCannotBeSeen() {
    let window = NSWindow(contentRect: CGRect(x: 0, y: 0, width: 80, height: 80), styleMask: [.titled], backing: .buffered, defer: false)
    window.isReleasedWhenClosed = false
    #expect(!windowCanBeSeen(window))
    #expect(!windowCanBeSeen(nil))
  }
  #endif
}
