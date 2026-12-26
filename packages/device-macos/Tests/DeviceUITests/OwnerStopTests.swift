import DeviceCore
import DeviceKit
import Testing

@testable import DeviceUI

/// The owner's Stop, from each place there is one, with the microphone open, half a sentence in, or muted.
@MainActor
@Suite("The owner's Stop")
struct OwnerStopTests {
  /// An app of closures: what each Stop did, in order, over a real microphone machine.
  @MainActor
  private final class App {
    let stop = OwnerStop()
    let speech = RenderSpeech()
    let voice: VoiceModel
    var did: [String] = []
    var kept: [String] = []
    /// The session live or asked for: the window's own chat's, another's, or none.
    var session: Bool?

    init(session: Bool?, busy: Bool) {
      voice = VoiceModel(recognizer: speech, sleep: { _ in try? await Task.sleep(nanoseconds: 3_600_000_000_000) })
      self.session = session
      voice.dropped = { [unowned self] in kept.append($0.words) }
      voice.send = { [unowned self] words, _, _ in did.append("sent \(words)") }
      stop.session = { [unowned self] in self.session }
      stop.chatBusy = { busy }
      stop.endSession = { [unowned self] in end(.pressed) }
      stop.tellChat = { [unowned self] in did.append("tell") }
      stop.dropHeard = { [unowned self] in
        did.append("drop")
        voice.drop()
      }
    }

    /// As DeviceController ends one: told first, then gone.
    func end(_ reason: OwnerStop.Reason) {
      if let mine = session { stop.ended(mine: mine, reason) }
      did.append("end")
      session = nil
    }

    func listen(saying words: String? = nil) async {
      voice.setHandsFree(true)
      for _ in 0..<40 { await Task.yield() }
      if let words { speech.heard?(words, false) }
    }
  }

  /// Stop said aloud is the Mac's own while anything of KOS's is on, Whole screen with no session and no turn included.
  @Test func aSpokenStopHasSomethingToStop() {
    for (session, busy, going) in [(nil, false, false), (nil, true, true), (false, false, true)] as [(Bool?, Bool, Bool)] {
      let app = App(session: session, busy: busy)
      #expect(app.stop.going == going)
    }
    let whole = App(session: nil, busy: false)
    whole.stop.wholeOn = { true }
    #expect(VoiceCommand.take("stop", going: whole.stop.going, pausedHere: false, connected: true) == .stop)
    whole.stop.everything()
    #expect(whole.did.contains("end") && !whole.did.contains("tell"))
  }

  /// Each Stop drops what was heard once, ends the session there is, and tells the chat at most once.
  @Test func eachStopDropsOnceAndTellsTheChatOnce() {
    let cases: [(session: Bool?, busy: Bool, everything: [String], chat: [String])] = [
      (nil, false, ["drop"], ["drop", "tell"]),
      (nil, true, ["drop", "tell"], ["drop", "tell"]),
      (true, false, ["drop", "tell", "end"], ["drop", "tell", "end"]),
      (true, true, ["drop", "tell", "end"], ["drop", "tell", "end"]),
      // Another chat's session: the menu's Stop ends it, the chat's leaves it.
      (false, false, ["drop", "end"], ["drop", "tell"]),
      (false, true, ["drop", "end", "tell"], ["drop", "tell"]),
    ]
    for (index, given) in cases.enumerated() {
      let everything = App(session: given.session, busy: given.busy)
      everything.stop.everything()
      #expect(everything.did == given.everything, "everything \(index)")
      let chat = App(session: given.session, busy: given.busy)
      chat.stop.chat()
      #expect(chat.did == given.chat, "chat \(index)")
    }
  }

  /// Whole screen on: every Stop ends it, with a session or none, and still drops and tells once.
  @Test func eachStopEndsWholeScreenWithASessionOrNone() {
    let cases: [(session: Bool?, busy: Bool, everything: [String], chat: [String])] = [
      (nil, false, ["end", "drop"], ["end", "drop", "tell"]),
      (nil, true, ["end", "drop", "tell"], ["end", "drop", "tell"]),
      (true, true, ["drop", "tell", "end"], ["drop", "tell", "end"]),
      (false, true, ["drop", "end", "tell"], ["drop", "end", "tell"]),
    ]
    for (index, given) in cases.enumerated() {
      let everything = App(session: given.session, busy: given.busy)
      everything.stop.wholeOn = { true }
      everything.stop.everything()
      #expect(everything.did == given.everything, "everything \(index)")
      let chat = App(session: given.session, busy: given.busy)
      chat.stop.wholeOn = { true }
      chat.stop.chat()
      #expect(chat.did == given.chat, "chat \(index)")
    }
  }

  @Test func everyStopClosesAMutedMicrophoneAndNoneOpensIt() async {
    let presses: [@MainActor (App) -> Void] = [{ $0.stop.everything() }, { $0.stop.chat() }, { $0.end(.pressed) }]
    for (index, press) in presses.enumerated() {
      let app = App(session: true, busy: true)
      await app.listen(saying: "open the rep")
      app.voice.mute()
      press(app)
      for _ in 0..<40 { await Task.yield() }
      #expect(app.voice.mic == .off && !app.voice.handsFree && app.kept == ["open the rep"], "\(index)")
      // Not muted, the words are kept and hands-free listens on.
      let live = App(session: true, busy: true)
      await live.listen(saying: "open the rep")
      press(live)
      for _ in 0..<40 { await Task.yield() }
      #expect(live.voice.mic == .live && live.voice.handsFree && live.voice.words.isEmpty && live.kept == ["open the rep"], "\(index)")
      #expect(!live.did.contains { $0.hasPrefix("sent") }, "\(index)")
    }
  }

  /// The grant a session runs on removed: the session goes, the microphone stays as the owner left it.
  @Test func aGrantRemovedLeavesTheMicrophoneAlone() async {
    let muted = App(session: true, busy: true)
    await muted.listen()
    muted.voice.mute()
    muted.end(.grantRemoved)
    #expect(muted.did == ["tell", "end"] && muted.voice.mic == .muted && muted.voice.handsFree)
    let live = App(session: true, busy: true)
    await live.listen(saying: "open the rep")
    live.end(.grantRemoved)
    #expect(live.voice.words == "open the rep" && live.voice.state == .listening && live.kept.isEmpty)
  }
}
