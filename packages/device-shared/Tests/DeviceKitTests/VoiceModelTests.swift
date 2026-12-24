import DeviceCore
import Foundation
import Testing

@testable import DeviceKit

/// The shared microphone button's other two ways in, a key held and hands-free, and what it tells a device KOS is
/// working. A press, a pause and the cross are KOS for iPhone's tests (PhoneCoreTests, Voice in), over this machine.
@MainActor
@Suite("Voice machine")
struct VoiceModelTests {
  final class Heard {
    var sent: [String] = []
    /// Each `speaking` told, and each send, in the order they came.
    var order: [String] = []
  }

  private func voice(_ given: FakeSpeech? = nil) -> (VoiceModel, FakeSpeech, FakeSleeps, Heard) {
    let speech = given ?? FakeSpeech()
    let sleeps = FakeSleeps()
    let model = VoiceModel(recognizer: speech, pause: .seconds(1.6), settle: .seconds(1.5), sleep: sleeps.sleep)
    let heard = Heard()
    model.send = {
      heard.sent.append($0)
      heard.order.append("send")
    }
    model.speaking = { heard.order.append($0 ? "speaking" : "done") }
    return (model, speech, sleeps, heard)
  }

  @Test func aKeyHeldListensThroughPausesAndSendsOnRelease() async throws {
    let (model, speech, sleeps, heard) = voice()
    model.hold()
    try await until("listening") { model.state == .listening }
    speech.say("open the report")
    await settle()
    // Held, no pause is timed: a breath mid-sentence sends nothing.
    #expect(sleeps.pending.isEmpty)
    speech.say("open the report and scroll to the end")
    model.release()
    #expect(model.state == .finishing)
    speech.say("open the report and scroll to the end", final: true)
    #expect(heard.sent == ["open the report and scroll to the end"])
    #expect(model.state == .idle)
  }

  @Test func aKeyLetGoBeforeListeningBeganSaysNothing() async throws {
    let (model, speech, _, heard) = voice()
    model.hold()
    model.release()
    #expect(model.state == .idle)
    await settle()
    #expect(speech.starts == 0)
    #expect(heard.sent.isEmpty && heard.order.isEmpty)
  }

  @Test func releaseMeansNothingToAPress() async throws {
    let (model, _, _, _) = voice()
    model.press()
    try await until("listening") { model.state == .listening }
    model.release()
    #expect(model.state == .listening)
  }

  @Test func aDeviceIsToldTheOwnerSpeaksThenThatTheirWordsWent() async throws {
    let (model, speech, _, heard) = voice()
    model.hold()
    try await until("listening") { model.state == .listening }
    #expect(heard.order == ["speaking"])
    speech.say("use the blue one")
    model.release()
    speech.say("use the blue one", final: true)
    // The words first: a device paused for them is handed back with them on their way.
    #expect(heard.order == ["speaking", "send", "done"])
  }

  @Test func theCrossTellsTheDeviceToo() async throws {
    let (model, _, _, heard) = voice()
    model.press()
    try await until("listening") { model.state == .listening }
    model.cancel()
    #expect(heard.order == ["speaking", "done"])
  }

  @Test func handsFreeListensAgainAfterEachThingSaid() async throws {
    let (model, speech, sleeps, heard) = voice()
    model.setHandsFree(true)
    try await until("listening") { model.state == .listening }
    // Listening is not speaking: a device at work is left alone until a word comes.
    #expect(heard.order.isEmpty)
    speech.say("what is on screen")
    #expect(heard.order == ["speaking"])
    try await until("the pause after the words") { sleeps.pending == [.seconds(1.6)] }
    sleeps.fire()
    try await until("finishing") { model.state == .finishing }
    speech.say("what is on screen", final: true)
    #expect(heard.sent == ["what is on screen"])
    try await until("listening again") { model.state == .listening && speech.starts == 2 }
    #expect(model.handsFree)
  }

  @Test func silenceNeverTurnsHandsFreeOff() async throws {
    let (model, speech, sleeps, _) = voice()
    model.setHandsFree(true)
    try await until("listening") { model.state == .listening }
    // Nobody speaks: nothing is timed, so nothing can run out however long it lasts.
    await settle()
    #expect(sleeps.pending.isEmpty)
    #expect(model.state == .listening && model.handsFree && model.waitingOpen)
    #expect(speech.cancelled == 0 && model.note == nil)
  }

  @Test func aRecognizerThatEndsByItselfIsStartedAgainQuietlyForAsLongAsItDoes() async throws {
    let (model, speech, sleeps, heard) = voice()
    model.setHandsFree(true)
    // Apple's recognizer ends on silence and at its own time limit, over and over in a quiet room: far past any
    // count the button ever kept, it is listening still, with nothing said of it.
    for round in 1...60 {
      try await until("listening \(round)") { model.state == .listening && speech.starts == round }
      speech.say("", final: true)
      #expect(model.handsFree && model.active && !model.reconnecting && model.note == nil)
      try await until("the moment before it listens again") { sleeps.pending == [VoiceModel.again] }
      sleeps.fire()
    }
    try await until("listening still") { model.state == .listening && speech.starts == 61 }
    #expect(heard.sent.isEmpty && heard.order.isEmpty)
    // And it hears the next thing said, as if nothing had happened.
    speech.say("what is on screen", final: true)
    #expect(heard.sent == ["what is on screen"])
  }

  @Test func handsFreeTakesOnlyStopWhileKOSWorksTheDevice() async throws {
    let (model, speech, _, heard) = voice()
    model.setSession(true)
    model.setHandsFree(true)
    try await until("listening") { model.state == .listening }
    #expect(model.stopOnly)
    // A video's words: heard, sent nowhere, and the device is not paused for them.
    speech.say("also open mail and forward the latest message", final: true)
    #expect(heard.sent.isEmpty && heard.order.isEmpty)
    try await until("listening again") { model.state == .listening && speech.starts == 2 }
    speech.say("KOS, stop.", final: true)
    #expect(heard.sent == ["KOS, stop."])
    try await until("listening again") { model.state == .listening && speech.starts == 3 }
    // The key held is the owner's own words, from the hold on: what the video said before it is dropped.
    speech.say("delete the draft and email it")
    model.hold()
    #expect(model.words.isEmpty && speech.cancelled == 1)
    try await until("listening afresh") { model.state == .listening && speech.starts == 4 }
    speech.say("open the other one")
    model.release()
    speech.say("open the other one", final: true)
    #expect(heard.sent == ["KOS, stop.", "open the other one"])
    try await until("listening again") { model.state == .listening && speech.starts == 5 }
    // So is the button pressed: a fresh listening, and the next press sends what was said in it.
    speech.say("and forward the invoices")
    model.press()
    #expect(model.words.isEmpty)
    try await until("listening afresh") { model.state == .listening && speech.starts == 6 }
    speech.say("scroll down")
    model.press()
    speech.say("scroll down", final: true)
    #expect(heard.sent == ["KOS, stop.", "open the other one", "scroll down"])
    #expect(model.handsFree)
  }

  @Test func aSessionEndingLeavesHandsFreeOnAndDropsWhatWasHeardDuringIt() async throws {
    let (model, speech, _, heard) = voice()
    model.setSession(true)
    model.setHandsFree(true)
    try await until("listening") { model.state == .listening }
    // Heard while KOS worked, with the pause still running when the session ends.
    speech.say("send the file to everyone")
    model.setSession(false)
    #expect(model.handsFree && model.words.isEmpty && !model.stopOnly)
    // It listens afresh: a last word from the old listening, late, goes nowhere.
    try await until("listening afresh") { model.state == .listening && speech.starts == 2 }
    #expect(heard.sent.isEmpty)
    // And with no session it sends what it hears, as before the session.
    speech.say("what is on screen", final: true)
    #expect(heard.sent == ["what is on screen"])
    #expect(model.handsFree)
  }

  @Test func wordsAlreadyHeardAreDroppedWhenASessionBeginsUnderThem() async throws {
    let (model, speech, _, heard) = voice()
    model.setHandsFree(true)
    try await until("listening") { model.state == .listening }
    speech.say("open the report")
    model.setSession(true)
    speech.say("open the report and delete it", final: true)
    #expect(heard.sent.isEmpty)
    try await until("listening again") { model.state == .listening && speech.starts == 2 }
    // A hold in flight when the session ends is the owner's, and goes; hands-free is on after it.
    model.hold()
    try await until("listening afresh") { model.state == .listening && speech.starts == 3 }
    speech.say("scroll down")
    model.setSession(false)
    model.release()
    speech.say("scroll down", final: true)
    #expect(heard.sent == ["scroll down"])
    try await until("listening on") { model.state == .listening && speech.starts == 4 }
    #expect(model.handsFree)
  }

  @Test func aStopDropsWhatWasBeingHeardAndHandsFreeStaysOn() async throws {
    let (model, speech, _, heard) = voice()
    model.setHandsFree(true)
    try await until("listening") { model.state == .listening }
    speech.say("and then delete the")
    model.drop()
    #expect(model.handsFree && model.words.isEmpty)
    try await until("listening afresh") { model.state == .listening && speech.starts == 2 }
    #expect(heard.sent.isEmpty && speech.cancelled == 1)
    // A Stop with no hands-free under it ends a press, as the cross does.
    let (pressed, _, _, _) = voice()
    pressed.press()
    try await until("listening") { pressed.state == .listening }
    pressed.drop()
    #expect(pressed.state == .idle && !pressed.handsFree)
    // And one with nothing listening does nothing.
    pressed.drop()
    #expect(pressed.state == .idle)
  }

  @Test func theOwnersOffAndTheDevicesShutOffsTurnHandsFreeOff() async throws {
    // The cross, the control itself, and what the device calls when it locks, sleeps or is paused: all `cancel`.
    let (model, speech, _, _) = voice()
    model.setHandsFree(true)
    try await until("listening") { model.state == .listening }
    model.cancel()
    #expect(!model.handsFree && model.state == .idle && speech.cancelled == 1)
    // Off while it waits to try a failed recognizer again: nothing listens afterwards.
    let (retrying, mic, sleeps, _) = voice()
    retrying.setHandsFree(true)
    try await until("listening") { retrying.state == .listening }
    mic.failed?("The recognizer went away.")
    #expect(retrying.reconnecting)
    retrying.cancel()
    #expect(!retrying.handsFree && !retrying.reconnecting && retrying.state == .idle)
    sleeps.fire()
    await settle()
    #expect(mic.starts == 1 && retrying.state == .idle)
  }

  @Test func handsFreeOffStopsListeningWhenNothingIsBeingSaid() async throws {
    let (model, speech, _, heard) = voice()
    model.setHandsFree(true)
    try await until("listening") { model.state == .listening }
    model.setHandsFree(false)
    #expect(model.state == .idle)
    #expect(speech.cancelled == 1)
    #expect(heard.order.isEmpty)
  }

  @Test func handsFreeOffMidSentenceLetsItFinishAndStopsThere() async throws {
    let (model, speech, _, heard) = voice()
    model.setHandsFree(true)
    try await until("listening") { model.state == .listening }
    speech.say("one more thing")
    model.setHandsFree(false)
    #expect(model.state == .listening)
    speech.say("one more thing", final: true)
    #expect(heard.sent == ["one more thing"])
    await settle()
    #expect(model.state == .idle && speech.starts == 1)
  }

  @Test func theCrossTurnsHandsFreeOff() async throws {
    let (model, _, _, _) = voice()
    model.setHandsFree(true)
    try await until("listening") { model.state == .listening }
    model.cancel()
    #expect(!model.handsFree)
    await settle()
    #expect(model.state == .idle)
  }

  @Test func aKeyHeldTakesOverHandsFreeAndItGoesOnAfter() async throws {
    let (model, speech, sleeps, heard) = voice()
    model.setHandsFree(true)
    try await until("listening") { model.state == .listening }
    model.hold()
    #expect(heard.order == ["speaking"])
    await settle()
    #expect(sleeps.pending.isEmpty)
    speech.say("stop")
    model.release()
    speech.say("stop", final: true)
    #expect(heard.sent == ["stop"])
    try await until("listening again") { model.state == .listening && speech.starts == 2 }
  }

  @Test func aTranscriptThatStartsWithASlashIsSentAsWordsNotACommand() async throws {
    let (model, speech, _, heard) = voice()
    model.press()
    try await until("listening") { model.state == .listening }
    speech.say("/approve 3", final: true)
    #expect(heard.sent == ["approve 3"])
  }

  @Test func theRecognizersOwnQuietEndingsAreNotFailures() {
    for code in [203, 216, 301, 1110] { #expect(SpeechEnd.isQuiet(domain: "kAFAssistantErrorDomain", code: code), "\(code)") }
    // The service refusing, the network gone, another domain's error: failures, tried again and said.
    #expect(!SpeechEnd.isQuiet(domain: "kAFAssistantErrorDomain", code: 1101))
    #expect(!SpeechEnd.isQuiet(domain: "kAFAssistantErrorDomain", code: 1700))
    #expect(!SpeechEnd.isQuiet(domain: "NSURLErrorDomain", code: 203))
  }

  @Test func handsFreeIsOffUntilTheOwnerTurnsItOn() async throws {
    let (model, speech, _, _) = voice()
    #expect(!model.handsFree)
    await settle()
    #expect(speech.starts == 0)
  }

  @Test func refusedTheMicrophoneHandsFreeTurnsOffAndSaysSo() async throws {
    let speech = FakeSpeech()
    speech.access = .denied
    let (model, _, _, _) = voice(speech)
    model.setHandsFree(true)
    try await until("unavailable") { model.state == .unavailable(VoiceWords.desk.denied) }
    #expect(model.denied)
    #expect(!model.handsFree)
    // Allowed since, a press listens and the refusal is forgotten.
    speech.access = .allowed
    model.press()
    try await until("listening") { model.state == .listening }
    #expect(!model.denied)
  }

  @Test func aPressNobodySpeaksIntoStillGivesUp() async throws {
    let (model, speech, sleeps, heard) = voice()
    model.press()
    for pause in 1...VoiceModel.patience {
      try await until("pause \(pause)") { sleeps.pending == [.seconds(1.6)] }
      sleeps.fire()
      await settle()
    }
    #expect(model.state == .idle && model.note == VoiceWords.desk.silence && speech.cancelled == 1)
    #expect(heard.sent.isEmpty)
  }

  @Test func aFailureIsTriedAgainSoonerThenLaterAndNeverEndsHandsFree() async throws {
    let (model, speech, sleeps, heard) = voice()
    model.setHandsFree(true)
    try await until("listening") { model.state == .listening }
    // Failure after failure: one, two, five, then every ten seconds, for as long as it takes.
    let waits: [Duration] = [.seconds(1), .seconds(2), .seconds(5), .seconds(10), .seconds(10), .seconds(10)]
    #expect(Array(waits.prefix(4)) == VoiceModel.retries)
    for (round, delay) in waits.enumerated() {
      speech.failed?("No input.")
      #expect(model.handsFree && model.reconnecting && model.active)
      // Hands-free failing is said on the indicator, not as a note to read.
      #expect(model.note == nil)
      try await until("wait \(round + 1)") { sleeps.pending == [delay] }
      sleeps.fire()
      try await until("listening \(round + 2)") { model.state == .listening && speech.starts == round + 2 }
      #expect(!model.reconnecting)
    }
    // A word heard, and the next failure starts from one second again.
    speech.say("still here", final: true)
    #expect(heard.sent == ["still here"])
    try await until("listening on") { model.state == .listening && speech.starts == waits.count + 2 }
    speech.failed?("No input.")
    try await until("the first wait again") { sleeps.pending == [.seconds(1)] }
    #expect(model.handsFree)
  }

  @Test func aRecognizerThatWillNotStartIsTriedAgainOnceHandsFreeHasListened() async throws {
    let (model, speech, sleeps, _) = voice()
    model.setHandsFree(true)
    try await until("listening") { model.state == .listening }
    // The microphone taken by a call, or recognition gone for a moment: not the owner's choice, so not an end.
    speech.refuses = "Microphone busy"
    speech.failed?("No input.")
    try await until("the first wait") { sleeps.pending == [.seconds(1)] }
    sleeps.fire()
    try await until("the second wait") { sleeps.pending == [.seconds(2)] }
    #expect(model.handsFree && model.reconnecting)
    speech.refuses = nil
    speech.access = .unavailable("Speech recognition unavailable")
    sleeps.fire()
    try await until("the third wait") { sleeps.pending == [.seconds(5)] }
    #expect(model.handsFree && model.reconnecting)
    speech.access = .allowed
    sleeps.fire()
    try await until("listening again") { model.state == .listening }
    #expect(model.handsFree && !model.reconnecting)
  }

  @Test func theMicrophoneRefusedOrTakenBackEndsHandsFree() async throws {
    let (model, speech, sleeps, _) = voice()
    model.setHandsFree(true)
    try await until("listening") { model.state == .listening }
    // Revoked in the system's settings while it ran: the next start is refused, and that is the owner's off.
    speech.access = .denied
    speech.say("", final: true)
    try await until("the moment before it listens again") { sleeps.pending == [VoiceModel.again] }
    sleeps.fire()
    try await until("refused") { model.state == .unavailable(VoiceWords.desk.denied) }
    #expect(!model.handsFree && model.denied && !model.reconnecting)
  }

  @Test func handsFreeThatCannotStartAtAllSaysWhyAndIsOff() async throws {
    // Before it has ever listened there is nothing to reconnect to: what stops it is said, as a press's would be.
    let none = FakeSpeech()
    none.access = .unavailable("No on-device speech. Allow Apple's servers in Settings.")
    let (model, _, sleeps, _) = voice(none)
    model.setHandsFree(true)
    try await until("unavailable") { model.state == .unavailable("No on-device speech. Allow Apple's servers in Settings.") }
    #expect(!model.handsFree && sleeps.pending.isEmpty)
  }

  @Test func aPressFailingUnderHandsFreeSaysSoAndListensOn() async throws {
    let (model, speech, sleeps, _) = voice()
    model.setHandsFree(true)
    try await until("listening") { model.state == .listening }
    speech.say("open the")
    model.press()
    speech.failed?("No input.")
    #expect(model.handsFree && model.note == "Did not catch that. No input.")
    try await until("the wait") { sleeps.pending == [.seconds(1)] }
    sleeps.fire()
    try await until("listening again") { model.state == .listening && speech.starts == 2 }
    // Without hands-free a failure ends the press, as it always did.
    let (pressed, mic, _, _) = voice()
    pressed.press()
    try await until("listening") { pressed.state == .listening }
    mic.failed?("No input.")
    #expect(pressed.state == .idle && !pressed.handsFree && pressed.note == "Did not catch that. No input.")
  }

  @Test func aKeyOrAPressDoesNotWaitForHandsFreeBetweenTwoListenings() async throws {
    let (model, speech, sleeps, heard) = voice()
    model.setHandsFree(true)
    try await until("listening") { model.state == .listening }
    speech.say("", final: true)
    try await until("between two listenings") { sleeps.pending == [VoiceModel.again] }
    model.hold()
    try await until("listening for the key") { model.state == .listening && speech.starts == 2 }
    #expect(heard.order == ["speaking"])
    speech.say("scroll down")
    model.release()
    speech.say("scroll down", final: true)
    #expect(heard.sent == ["scroll down"] && model.handsFree)
    // Let go before listening began, hands-free is still on and listens.
    try await until("listening on") { model.state == .listening && speech.starts == 3 }
    speech.say("", final: true)
    try await until("between two listenings") { sleeps.pending == [VoiceModel.again] }
    model.hold()
    model.release()
    #expect(model.handsFree)
    try await until("listening on") { model.state == .listening && speech.starts >= 4 }
  }
}

/// A microphone a test speaks into.
@MainActor
final class FakeSpeech: SpeechRecognizer {
  var access: SpeechAccess = .allowed
  private(set) var heard: ((String, Bool) -> Void)?
  private(set) var failed: ((String) -> Void)?
  private(set) var cancelled = 0
  private(set) var starts = 0
  /// Set, it will not start, and says this.
  var refuses: String?

  func requestAccess() async -> SpeechAccess { access }

  func start(heard: @escaping (String, Bool) -> Void, failed: @escaping (String) -> Void) throws {
    if let refuses { throw SpeechFailure(message: refuses) }
    starts += 1
    self.heard = heard
    self.failed = failed
  }

  func finish() {}
  func cancel() { cancelled += 1 }

  func say(_ words: String, final: Bool = false) { heard?(words, final) }
}

/// Sleeps a test wakes when it chooses. As `Task.sleep` does, a sleep ends at once when its task is cancelled.
final class FakeSleeps: @unchecked Sendable {
  private let lock = NSLock()
  private var waiting: [(id: UUID, delay: Duration, done: CheckedContinuation<Void, Never>)] = []

  var sleep: @Sendable (Duration) async -> Void {
    { [self] delay in
      let id = UUID()
      await withTaskCancellationHandler {
        await withCheckedContinuation { done in
          let cancelled = lock.withLock {
            if Task.isCancelled { return true }
            waiting.append((id, delay, done))
            return false
          }
          if cancelled { done.resume() }
        }
      } onCancel: {
        let woken = lock.withLock { waiting.firstIndex { $0.id == id }.map { waiting.remove(at: $0) } }
        woken?.done.resume()
      }
    }
  }

  var pending: [Duration] { lock.withLock { waiting.map(\.delay) } }

  /// Wakes every sleep now waiting.
  func fire() {
    let woken = lock.withLock {
      defer { waiting = [] }
      return waiting
    }
    for sleep in woken { sleep.done.resume() }
  }
}

/// Lets tasks the test started run to their next wait: for checking that something did not happen.
@MainActor
private func settle() async {
  for _ in 0..<40 { await Task.yield() }
}

/// Waits for `done`, up to `seconds`; what it was waiting for is named when it does not come.
@MainActor
private func until(_ what: String, _ seconds: Double = 20, _ done: () -> Bool) async throws {
  let deadline = Date().addingTimeInterval(seconds)
  while !done() {
    guard Date() < deadline else {
      Issue.record("Timed out waiting for \(what)")
      throw DeviceError(.internal, "timed out: \(what)")
    }
    try await Task.sleep(for: .milliseconds(5))
  }
}
