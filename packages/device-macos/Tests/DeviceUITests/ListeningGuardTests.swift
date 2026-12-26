import CoreGraphics
import DeviceCore
import DeviceKit
import Foundation
import Testing

@testable import DeviceUI

/// Hands-free is the owner's switch. What turns it off without them is the Mac leaving their eyes, and nothing
/// KOS for Mac's own windows do.
@MainActor
@Suite("Nothing listens unseen")
struct ListeningGuardTests {
  private func handsFree() async -> VoiceModel {
    let voice = VoiceModel(recognizer: RenderSpeech())
    voice.setHandsFree(true)
    for _ in 0..<40 { await Task.yield() }
    return voice
  }

  @Test func sleepLockAndAnotherUserEachEndListening() async {
    let workspace = NotificationCenter()
    let distributed = NotificationCenter()
    let ends = OwnerAway.workspaceNotices.map { (workspace, $0) } + OwnerAway.distributedNotices.map { (distributed, $0) }
    // The display asleep, the Mac asleep, the session resigned, the lock and the saver.
    #expect(ends.count == 5)
    var voices: [VoiceModel] = []
    for _ in ends { voices.append(await handsFree()) }
    check(ends, voices, centers: .init(workspace: workspace, distributed: distributed))
  }

  /// Muted, the same: hands-free and its mute both end, and nothing after it opens the microphone.
  @Test func sleepLockAndAnotherUserEachEndAMutedListeningToo() async {
    let center = NotificationCenter()
    for name in OwnerAway.workspaceNotices + OwnerAway.distributedNotices {
      let voice = await handsFree()
      let away = OwnerAway(centers: .init(workspace: center, distributed: center))
      _ = ListeningGuard(voice: voice, away: away)
      voice.mute()
      center.post(name: name, object: nil)
      #expect(voice.mic == .off && !voice.handsFree && !voice.muted, "\(name.rawValue)")
      voice.toggleMute()
      for _ in 0..<40 { await Task.yield() }
      #expect(voice.mic == .off, "\(name.rawValue)")
      withExtendedLifetime(away) {}
    }
  }

  /// A Mac whose reading the test sets, with nobody away to begin with.
  @MainActor
  private final class Seen {
    var away = false
    let center = NotificationCenter()
    lazy var watch = OwnerAway(centers: .init(workspace: center, distributed: center)) { [unowned self] in
      .init(session: [kCGSessionOnConsoleKey as String: true], displaysAsleep: [self.away])
    }
  }

  private func settle() async { for _ in 0..<40 { await Task.yield() } }

  /// A session's end has hands-free that took only Stop listen afresh: with the lock behind it, in either order, the
  /// microphone is not opened again.
  @Test func aLockThatEndsTheSessionLeavesTheMicrophoneClosed() async {
    for sessionFirst in [true, false] {
      let mac = Seen()
      let voice = await handsFree()
      voice.onlyStopInSession = true
      voice.setSession(true)
      if sessionFirst { mac.watch.whenAway { _ in voice.setSession(false) } }
      _ = ListeningGuard(voice: voice, away: mac.watch)
      if !sessionFirst { mac.watch.whenAway { _ in voice.setSession(false) } }
      mac.away = true
      mac.center.post(name: Notification.Name("com.apple.screenIsLocked"), object: nil)
      await settle()
      #expect(voice.mic == .off && !voice.handsFree, "session first: \(sessionFirst)")
      // Unlocked, it is the owner's to turn on.
      mac.away = false
      await settle()
      #expect(voice.mic == .off)
    }
  }

  /// No notice came: whatever would open the microphone finds the Mac out of sight, and does not.
  @Test func nothingOpensTheMicrophoneOutOfTheOwnersEyes() async {
    let opens: [(VoiceModel) -> Void] = [{ $0.press() }, { $0.hold() }, { $0.setHandsFree(true) }]
    for (index, open) in opens.enumerated() {
      let mac = Seen()
      let speech = RenderSpeech()
      let voice = VoiceModel(recognizer: speech)
      _ = ListeningGuard(voice: voice, away: mac.watch)
      mac.away = true
      open(voice)
      await settle()
      #expect(voice.mic == .off && speech.heard == nil, "\(index)")
      mac.away = false
      open(voice)
      await settle()
      #expect(voice.mic == .live && speech.heard != nil, "\(index)")
    }
  }

  /// The session's own look finds what no notice told of, and ends the listening too.
  @Test func aLookThatFindsTheOwnerAwayEndsListening() async {
    let mac = Seen()
    let voice = await handsFree()
    _ = ListeningGuard(voice: voice, away: mac.watch)
    mac.watch.leftUnsaid()
    #expect(voice.mic == .off && !voice.handsFree)
  }

  /// Words half said as the Mac locks are kept, unsent, as after a Stop or a mute; muted before it, they were already.
  @Test func wordsALockCutsOffAreKept() async {
    for muted in [false, true] {
      let mac = Seen()
      let speech = RenderSpeech()
      let voice = VoiceModel(recognizer: speech)
      var kept: [Unsent] = []
      voice.dropped = { kept.append($0) }
      var sent = 0
      voice.send = { _, _, _ in sent += 1 }
      _ = ListeningGuard(voice: voice, away: mac.watch)
      voice.setHandsFree(true)
      await settle()
      speech.heard?("open the rep", false)
      if muted { voice.mute() }
      mac.center.post(name: Notification.Name("com.apple.screenIsLocked"), object: nil)
      #expect(kept.map(\.words) == ["open the rep"] && kept.first?.why == (muted ? .muted : .away) && sent == 0)
      #expect(voice.words.isEmpty && voice.mic == .off)
    }
  }

  /// Each notice, posted where macOS posts it, ends its own voice's listening at once.
  private func check(_ ends: [(NotificationCenter, Notification.Name)], _ voices: [VoiceModel], centers: OwnerAway.Centers) {
    for ((center, name), voice) in zip(ends, voices) {
      #expect(voice.state == .listening && voice.handsFree)
      let away = OwnerAway(centers: centers)
      _ = ListeningGuard(voice: voice, away: away)
      center.post(name: name, object: nil)
      #expect(voice.state == .idle && !voice.handsFree, "\(name.rawValue)")
      withExtendedLifetime(away) {}
    }
  }

  @Test func theAppHiddenOrANoticeOnAnotherCenterEndsNothing() async {
    let voice = await handsFree()
    let workspace = NotificationCenter()
    let distributed = NotificationCenter()
    let away = OwnerAway(centers: .init(workspace: workspace, distributed: distributed))
    _ = ListeningGuard(voice: voice, away: away)
    // KOS for Mac hidden, or its windows gone: the menu bar still says the microphone is open, so it stays open.
    for center in [workspace, distributed] {
      center.post(name: Notification.Name("NSApplicationDidHideNotification"), object: nil)
      center.post(name: Notification.Name("NSWindowDidMiniaturizeNotification"), object: nil)
    }
    // A lock notice that did not come from where macOS posts it is not one.
    workspace.post(name: Notification.Name("com.apple.screenIsLocked"), object: nil)
    #expect(voice.state == .listening && voice.handsFree)
    withExtendedLifetime(away) {}
  }
}
