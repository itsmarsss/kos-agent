import DeviceKit
import Foundation
import Testing

@testable import DeviceUI

/// Whatever takes the chat's microphone out of the owner's sight ends the listening, hands-free included.
@MainActor
@Suite("Nothing listens unseen")
struct ListeningGuardTests {
  private func handsFree() async -> VoiceModel {
    let voice = VoiceModel(recognizer: RenderSpeech())
    voice.setHandsFree(true)
    for _ in 0..<40 { await Task.yield() }
    return voice
  }

  @Test func theWindowLeavingTheScreenEndsListening() async {
    let voice = await handsFree()
    #expect(voice.state == .listening && voice.handsFree)
    let watch = ListeningGuard(voice: voice, centers: .init(app: .init(), workspace: .init(), distributed: .init()))
    watch.windowLeft()
    #expect(voice.state == .idle && !voice.handsFree)
  }

  @Test func sleepLockAndAnotherUserEachEndListening() async {
    let app = NotificationCenter()
    let workspace = NotificationCenter()
    let distributed = NotificationCenter()
    let ends = ListeningGuard.appEnds.map { (app, $0) } + ListeningGuard.workspaceEnds.map { (workspace, $0) }
      + ListeningGuard.distributedEnds.map { (distributed, $0) }
    // KOS for Mac hidden, the display asleep, the Mac asleep, the session resigned, the lock and the saver.
    #expect(ends.count == 6)
    var voices: [VoiceModel] = []
    for _ in ends { voices.append(await handsFree()) }
    check(ends, voices, centers: .init(app: app, workspace: workspace, distributed: distributed))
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

  @Test func aNoticeOnAnotherCenterEndsNothing() async {
    let voice = await handsFree()
    let app = NotificationCenter()
    let watch = ListeningGuard(voice: voice, centers: .init(app: app, workspace: NotificationCenter(), distributed: NotificationCenter()))
    app.post(name: Notification.Name("com.apple.screenIsLocked"), object: nil)
    #expect(voice.state == .listening && voice.handsFree)
    withExtendedLifetime(watch) {}
  }
}
