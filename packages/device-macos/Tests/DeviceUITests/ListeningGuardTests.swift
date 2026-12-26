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
    let ends = ListeningGuard.workspaceEnds.map { (workspace, $0) } + ListeningGuard.distributedEnds.map { (distributed, $0) }
    // The display asleep, the Mac asleep, the session resigned, the lock and the saver.
    #expect(ends.count == 5)
    var voices: [VoiceModel] = []
    for _ in ends { voices.append(await handsFree()) }
    check(ends, voices, centers: .init(workspace: workspace, distributed: distributed))
  }

  /// Muted, the same: hands-free and its mute both end, and nothing after it opens the microphone.
  @Test func sleepLockAndAnotherUserEachEndAMutedListeningToo() async {
    let center = NotificationCenter()
    for name in ListeningGuard.workspaceEnds + ListeningGuard.distributedEnds {
      let voice = await handsFree()
      let watch = ListeningGuard(voice: voice, centers: .init(workspace: center, distributed: center))
      voice.mute()
      center.post(name: name, object: nil)
      #expect(voice.mic == .off && !voice.handsFree && !voice.muted, "\(name.rawValue)")
      voice.toggleMute()
      for _ in 0..<40 { await Task.yield() }
      #expect(voice.mic == .off, "\(name.rawValue)")
      withExtendedLifetime(watch) {}
    }
  }

  /// Each notice, posted where macOS posts it, ends its own voice's listening at once.
  private func check(_ ends: [(NotificationCenter, Notification.Name)], _ voices: [VoiceModel], centers: ListeningGuard.Centers) {
    for ((center, name), voice) in zip(ends, voices) {
      #expect(voice.state == .listening && voice.handsFree)
      let watch = ListeningGuard(voice: voice, centers: centers)
      center.post(name: name, object: nil)
      #expect(voice.state == .idle && !voice.handsFree, "\(name.rawValue)")
      withExtendedLifetime(watch) {}
    }
  }

  @Test func theAppHiddenOrANoticeOnAnotherCenterEndsNothing() async {
    let voice = await handsFree()
    let workspace = NotificationCenter()
    let distributed = NotificationCenter()
    let watch = ListeningGuard(voice: voice, centers: .init(workspace: workspace, distributed: distributed))
    // KOS for Mac hidden, or its windows gone: the menu bar still says the microphone is open, so it stays open.
    for center in [workspace, distributed] {
      center.post(name: Notification.Name("NSApplicationDidHideNotification"), object: nil)
      center.post(name: Notification.Name("NSWindowDidMiniaturizeNotification"), object: nil)
    }
    // A lock notice that did not come from where macOS posts it is not one.
    workspace.post(name: Notification.Name("com.apple.screenIsLocked"), object: nil)
    #expect(voice.state == .listening && voice.handsFree)
    withExtendedLifetime(watch) {}
  }
}
