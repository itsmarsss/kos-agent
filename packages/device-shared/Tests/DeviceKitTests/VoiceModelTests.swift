import AVFoundation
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
    /// For each send, whether its words were heard while KOS worked the device.
    var during: [Bool] = []
    /// For each send, whether the owner's hand was on the button or the key for it.
    var byHand: [Bool] = []
    var dropped: [String] = []
    var reasons: [VoiceDrop] = []
    var unsent: [Unsent] = []
    var log: [String] = []
  }

  private func voice(_ given: FakeSpeech? = nil) -> (VoiceModel, FakeSpeech, FakeSleeps, Heard) {
    let speech = given ?? FakeSpeech()
    let sleeps = FakeSleeps()
    let model = VoiceModel(recognizer: speech, pause: .seconds(1.6), settle: .seconds(1.5), sleep: sleeps.sleep)
    let heard = Heard()
    model.send = {
      heard.sent.append($0)
      heard.during.append($1)
      heard.byHand.append($2)
      heard.order.append("send")
    }
    model.dropped = {
      heard.dropped.append($0.words)
      heard.reasons.append($0.why)
      heard.unsent.append($0)
    }
    model.log = { heard.log.append($0) }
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

  /// The recognizer ends by itself under a key still down (a long pause, its own time limit): half a sentence is not
  /// sent. The words are kept, it listens on, and letting go sends all of it, once.
  @Test func aKeyStillHeldKeepsWhatARecognizerThatEndedHeardAndSendsOnlyOnRelease() async throws {
    let (model, speech, sleeps, heard) = voice()
    model.hold()
    try await until("listening") { model.state == .listening }
    speech.say("open the report", final: true)
    #expect(heard.sent.isEmpty && model.state == .listening && model.words == "open the report")
    try await until("waits to listen on") { sleeps.pending == [VoiceModel.again] }
    sleeps.fire()
    try await until("listening on") { speech.starts == 2 }
    // A second recognizer starts from nothing: what it hears follows what the first heard, short or long.
    speech.say("and", final: false)
    speech.say("and scroll to the very end of the last section", final: false)
    #expect(model.words == "open the report and scroll to the very end of the last section" && heard.sent.isEmpty)
    model.release()
    speech.say("and scroll to the very end of the last section", final: true)
    #expect(heard.sent == ["open the report and scroll to the very end of the last section"] && heard.byHand == [true])
    #expect(model.state == .idle && heard.log.contains("ended route=final chars=62 segments=2"))
  }

  /// With a recognizer that will not start again the words are kept; let go between two listenings, they go.
  @Test func aKeyHeldNeverLosesWordsToARecognizerThatWillNotListenOn() async throws {
    let (model, speech, sleeps, heard) = voice()
    model.hold()
    try await until("listening") { model.state == .listening }
    speech.say("open the report", final: true)
    try await until("waits to listen on") { sleeps.pending == [VoiceModel.again] }
    speech.refuses = "No microphone"
    sleeps.fire()
    try await until("kept") { heard.dropped == ["open the report"] }
    #expect(model.state == .idle && heard.sent.isEmpty && heard.reasons == [.interrupted])
    // And let go in the gap: sent once the wait for a last result runs out.
    speech.refuses = nil
    model.hold()
    try await until("listening again") { model.state == .listening }
    speech.say("close it", final: true)
    model.release()
    #expect(model.state == .finishing)
    try await until("waits for a last result") { sleeps.pending.contains(.seconds(1.5)) }
    let before = speech.cancelled
    sleeps.fire(.seconds(1.5))
    try await until("sent") { heard.sent == ["close it"] }
    // Given up on, the recognizer is let go too: nothing of it listens on.
    #expect(speech.starts == 2 && speech.cancelled == before + 1)
  }

  /// Hands-free, a recognizer whose last words never come is let go of and begun again: it goes on listening.
  @Test func handsFreeListensOnPastARecognizerGivenUpOn() async throws {
    let (model, speech, sleeps, heard) = voice()
    model.startHandsFree()
    try await until("listening") { model.state == .listening }
    speech.say("water the plants")
    try await until("the pause") { sleeps.pending.contains(.seconds(1.6)) }
    let before = speech.cancelled
    sleeps.fire(.seconds(1.6))
    try await until("the last words' wait") { sleeps.pending.contains(.seconds(1.5)) }
    sleeps.fire(.seconds(1.5))
    try await until("listening again") { speech.starts == 2 && model.state == .listening }
    #expect(heard.sent == ["water the plants"] && speech.cancelled == before + 1 && model.handsFree)
    speech.say("and the ferns")
    model.finish()
    speech.say("and the ferns", final: true)
    #expect(heard.sent == ["water the plants", "and the ferns"])
    model.cancel()
  }

  /// A press sends by its hand, hands-free by none: what tells a device whether heard words may hand it back.
  @Test func wordsSayWhetherTheOwnersHandWasBehindThem() async throws {
    let (model, speech, _, heard) = voice()
    model.press()
    try await until("listening") { model.state == .listening }
    model.finish()
    speech.say("open the report", final: true)
    model.startHandsFree()
    try await until("listening") { model.state == .listening }
    model.finish()
    speech.say("and the next", final: true)
    try await until("listening") { model.state == .listening }
    // A press on what hands-free is hearing makes those words the owner's own.
    speech.say("then save", final: false)
    model.press()
    speech.say("then save", final: true)
    #expect(heard.sent == ["open the report", "and the next", "then save"] && heard.byHand == [true, false, true])
    // And of the listening itself, for a pause its speaking made: hands-free again after the press.
    try await until("listening") { model.state == .listening }
    #expect(!model.byHand)
    model.cancel()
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
    model.startHandsFree()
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
    model.startHandsFree()
    try await until("listening") { model.state == .listening }
    // Nobody speaks: nothing is timed, so nothing can run out however long it lasts.
    await settle()
    #expect(sleeps.pending.isEmpty)
    #expect(model.state == .listening && model.handsFree && model.waitingOpen)
    #expect(speech.cancelled == 0 && model.note == nil)
  }

  @Test func aRecognizerThatEndsByItselfIsStartedAgainQuietlyForAsLongAsItDoes() async throws {
    let (model, speech, sleeps, heard) = voice()
    model.startHandsFree()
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
    model.finish()
    speech.say("what is on screen", final: true)
    #expect(heard.sent == ["what is on screen"])
  }

  @Test func wordsHeardWhileKOSWorksSteerItAndSayTheyWereHeardThen() async throws {
    let (model, speech, _, heard) = voice()
    model.startHandsFree()
    try await until("listening") { model.state == .listening }
    model.finish()
    speech.say("what is on screen", final: true)
    try await until("listening again") { model.state == .listening && speech.starts == 2 }
    model.setSession(true)
    #expect(!model.stopOnly)
    // Hands-free, while it works: the owner's words, sent, and the device pauses for them as for a key held.
    model.finish()
    speech.say("use the blue one instead", final: true)
    #expect(heard.order == ["speaking", "send", "done", "speaking", "send", "done"])
    try await until("listening again") { model.state == .listening && speech.starts == 3 }
    // Stop goes the same way: the device knows it for its own Stop.
    model.finish()
    speech.say("KOS, stop.", final: true)
    try await until("listening again") { model.state == .listening && speech.starts == 4 }
    // By the key, and by a press.
    model.hold()
    speech.say("scroll down")
    model.release()
    speech.say("scroll down", final: true)
    try await until("listening again") { model.state == .listening && speech.starts == 5 }
    // Begun while it worked and ended after: heard during a session all the same.
    speech.say("open the other")
    model.setSession(false)
    #expect(model.words == "open the other")
    model.finish()
    speech.say("open the other one", final: true)
    try await until("listening again") { model.state == .listening && speech.starts == 6 }
    // Begun before it worked and ended while it did.
    speech.say("and then")
    model.setSession(true)
    model.finish()
    speech.say("and then close it", final: true)
    try await until("listening again") { model.state == .listening && speech.starts == 7 }
    model.setSession(false)
    model.finish()
    speech.say("thanks", final: true)
    #expect(heard.sent == ["what is on screen", "use the blue one instead", "KOS, stop.", "scroll down", "open the other one", "and then close it", "thanks"])
    #expect(heard.during == [false, true, true, true, true, true, false])
    #expect(heard.dropped.isEmpty && model.handsFree)
  }

  @Test func handsFreeTakesOnlyStopWhileKOSWorksWhereTheOwnerChoseThat() async throws {
    let (model, speech, _, heard) = voice()
    model.onlyStopInSession = true
    model.setSession(true)
    model.startHandsFree()
    try await until("listening") { model.state == .listening }
    #expect(model.stopOnly)
    // A video's words: heard, sent nowhere, and the device is not paused for them.
    model.finish()
    speech.say("also open mail and forward the latest message", final: true)
    #expect(heard.sent.isEmpty && heard.order.isEmpty)
    // Not a silent discard: the device is handed the words and why, and the button says why.
    #expect(heard.dropped == ["also open mail and forward the latest message"] && heard.reasons == [.working])
    #expect(model.note == VoiceWords.desk.working)
    try await until("listening again") { model.state == .listening && speech.starts == 2 }
    model.finish()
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
    #expect(heard.reasons == [.working, .tookOver, .tookOver])
    #expect(model.handsFree)
  }

  @Test func aSessionEndingLeavesHandsFreeOnAndDropsWhatOnlyStopHeardDuringIt() async throws {
    let (model, speech, _, heard) = voice()
    model.onlyStopInSession = true
    model.setSession(true)
    model.startHandsFree()
    try await until("listening") { model.state == .listening }
    // Heard while KOS worked, with the pause still running when the session ends.
    speech.say("send the file to everyone")
    model.setSession(false)
    #expect(model.handsFree && model.words.isEmpty && !model.stopOnly)
    #expect(heard.dropped == ["send the file to everyone"] && heard.reasons == [.working])
    // It listens afresh: a last word from the old listening, late, goes nowhere.
    try await until("listening afresh") { model.state == .listening && speech.starts == 2 }
    #expect(heard.sent.isEmpty)
    // And with no session it sends what it hears, as before the session.
    model.finish()
    speech.say("what is on screen", final: true)
    #expect(heard.sent == ["what is on screen"])
    #expect(model.handsFree)
  }

  @Test func wordsOnlyStopHadHeardAreDroppedWhenASessionBeginsUnderThem() async throws {
    let (model, speech, _, heard) = voice()
    model.onlyStopInSession = true
    model.startHandsFree()
    try await until("listening") { model.state == .listening }
    speech.say("open the report")
    model.setSession(true)
    model.finish()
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
    model.startHandsFree()
    try await until("listening") { model.state == .listening }
    speech.say("and then delete the")
    model.drop()
    #expect(model.handsFree && model.words.isEmpty)
    try await until("listening afresh") { model.state == .listening && speech.starts == 2 }
    #expect(heard.sent.isEmpty && speech.cancelled == 1)
    #expect(heard.dropped == ["and then delete the"] && heard.reasons == [.stopped] && model.note == VoiceWords.desk.stopped)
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

  /// The same words under a press or a held key: never sent, never thrown away without a word.
  @Test func aStopKeepsWhatAPressOrAHeldKeyHeard() async throws {
    for begin in [{ $0.press() }, { $0.hold() }] as [@MainActor (VoiceModel) -> Void] {
      let (model, speech, sleeps, heard) = voice()
      begin(model)
      try await until("listening") { model.state == .listening }
      speech.say("use the other file instead")
      model.drop()
      // Let go after it, and whatever the recognizer still has to say, sends nothing.
      model.release()
      speech.say("use the other file instead", final: true)
      sleeps.fire()
      await settle()
      #expect(heard.sent.isEmpty && heard.dropped == ["use the other file instead"] && heard.reasons == [.stopped])
      #expect(model.state == .idle && model.words.isEmpty && model.note == "Not sent: stopped." && heard.order == ["speaking", "done"])
    }
  }

  /// A Stop or a mute under hands-free while KOS works says whose words they may be: the box then takes them only
  /// empty, or after what a mute held. Under the owner's own press or key, and with no session, it takes them after what is there.
  @Test func wordsCutOffSayWhetherTheRoomMayHaveSaidThem() async throws {
    let cut: [@MainActor (VoiceModel) -> Void] = [{ $0.drop() }, { $0.mute() }]
    for end in cut {
      for (session, over, box) in [(true, false, HeardBox.afterMuted), (true, true, .afterMuted), (false, false, .append)] {
        let (model, speech, _, heard) = voice()
        model.setSession(session)
        model.startHandsFree()
        try await until("listening") { model.state == .listening }
        speech.say("and forward the invoice")
        // Over before the Stop: heard during it all the same.
        if over { model.setSession(false) }
        end(model)
        #expect(heard.unsent.map(\.box) == [box] && heard.unsent.first?.duringSession == session && heard.unsent.first?.byHand == false)
        model.cancel()
      }
      for begin in [{ $0.press() }, { $0.hold() }] as [@MainActor (VoiceModel) -> Void] {
        let (model, speech, _, heard) = voice()
        model.setSession(true)
        begin(model)
        try await until("listening") { model.state == .listening }
        speech.say("and forward the invoice")
        end(model)
        #expect(heard.unsent.map(\.box) == [.append] && heard.unsent.first?.duringSession == true && heard.unsent.first?.byHand == true)
        model.cancel()
      }
    }
  }

  /// "Stop" said, and Stop pressed before the pause ended it: there is nothing there to keep.
  @Test func aStopSaidAsOneIsPressedIsNotLeftInTheBox() async throws {
    for handsFree in [true, false] {
      let (model, speech, _, heard) = voice()
      if handsFree { model.startHandsFree() } else { model.press() }
      try await until("listening") { model.state == .listening }
      speech.say("KOS, stop.")
      model.drop()
      #expect(heard.dropped.isEmpty && heard.sent.isEmpty && model.note == nil && model.handsFree == handsFree)
      model.cancel()
    }
  }

  @Test func theOwnersOffAndTheDevicesShutOffsTurnHandsFreeOff() async throws {
    // The cross, the control itself, and what the device calls when it locks, sleeps or is paused: all `cancel`.
    let (model, speech, _, _) = voice()
    model.startHandsFree()
    try await until("listening") { model.state == .listening }
    model.cancel()
    #expect(!model.handsFree && model.state == .idle && speech.cancelled == 1)
    // Off while it waits to try a failed recognizer again: nothing listens afterwards.
    let (retrying, mic, sleeps, _) = voice()
    retrying.startHandsFree()
    try await until("listening") { retrying.state == .listening }
    mic.failed?("The recognizer went away.")
    #expect(retrying.reconnecting)
    retrying.cancel()
    #expect(!retrying.handsFree && !retrying.reconnecting && retrying.state == .idle)
    sleeps.fire()
    await settle()
    #expect(mic.starts == 1 && retrying.state == .idle)
  }

  @Test func theCrossTurnsHandsFreeOff() async throws {
    let (model, _, _, _) = voice()
    model.startHandsFree()
    try await until("listening") { model.state == .listening }
    model.cancel()
    #expect(!model.handsFree)
    await settle()
    #expect(model.state == .idle)
  }

  @Test func aKeyHeldTakesOverHandsFreeAndItGoesOnAfter() async throws {
    let (model, speech, sleeps, heard) = voice()
    model.startHandsFree()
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

  /// The one way it is turned on in the box: under a press. Before a word, that listening is hands-free's from then on.
  @Test func handsFreeTurnedOnUnderAPressTakesTheListeningOver() async throws {
    let (model, speech, sleeps, heard) = voice()
    model.press()
    try await until("listening") { model.state == .listening }
    try await until("the first word's wait") { sleeps.pending == [VoiceModel.firstWord] }
    model.startHandsFree()
    #expect(model.waitingOpen && !model.hearing && speech.starts == 1 && heard.order == ["speaking", "done"])
    try await until("no wait") { sleeps.pending.isEmpty }
    model.finish()
    speech.say("open the report", final: true)
    #expect(heard.sent == ["open the report"] && heard.byHand == [false])
    model.cancel()
    // After a word, those words are the press's, and hands-free what comes next.
    model.press()
    try await until("listening") { model.state == .listening }
    speech.say("scroll down")
    model.startHandsFree()
    #expect(model.hearing)
    model.finish()
    speech.say("scroll down", final: true)
    #expect(heard.sent.last == "scroll down" && heard.byHand.last == true)
    try await until("listening again") { model.waitingOpen && model.state == .listening }
  }

  /// Dictated on to the box, a pause joins the words to it and sends nothing; Send sends, once the last words are in.
  @Test func wordsForTheBoxJoinItAndOnlySendSends() async throws {
    let (model, speech, sleeps, heard) = voice()
    var joined: [(String, Bool)] = []
    model.join = { words, _, thenSend in joined.append((words, thenSend)) }
    model.add()
    try await until("listening") { model.state == .listening }
    #expect(model.adding && model.hearing)
    speech.say("in blue")
    try await until("pause") { sleeps.pending == [.seconds(1.6)] }
    sleeps.fire()
    try await until("finishing") { model.state == .finishing }
    speech.say("in blue", final: true)
    #expect(joined.map(\.0) == ["in blue"] && joined.map(\.1) == [false] && !model.adding && heard.sent.isEmpty)
    // Send, pressed over it, before a word and after one: the box goes either way.
    for words in ["", "and green"] {
      model.add()
      try await until("listening") { model.state == .listening }
      if !words.isEmpty { speech.say(words) }
      model.press()
      speech.say(words, final: true)
      #expect(joined.last?.0 == words && joined.last?.1 == true && model.state == .idle && model.note == nil)
    }
    // Send while the last words are on their way after a pause.
    model.add()
    try await until("listening") { model.state == .listening }
    speech.say("at last")
    model.press()
    model.press()
    speech.say("at last", final: true)
    #expect(joined.count == 4 && joined.last?.1 == true && heard.sent.isEmpty)
  }

  /// Send pressed and the last words still on their way: the cross, a Stop, a mute, another chat or the owner typing
  /// calls it off, and a line to KOS that drops sends nothing when it comes back.
  @Test func aSendWaitingForTheLastWordsIsCalledOff() async throws {
    let (model, speech, sleeps, _) = voice()
    var joined: [Bool] = []
    model.join = { _, _, thenSend in joined.append(thenSend) }
    let ends: [@MainActor (VoiceModel) -> Void] = [
      { $0.cancel() }, { $0.drop() }, { $0.mute(); $0.cancel() }, { _ = $0.leaveChat() }, { _ = $0.takeWords() },
    ]
    for end in ends {
      model.add()
      try await until("listening") { model.state == .listening }
      speech.say("in blue")
      model.press()
      #expect(model.state == .finishing)
      end(model)
      speech.say("in blue", final: true)
      sleeps.fire()
      await settle()
      #expect(joined.isEmpty && model.state == .idle)
    }
    model.add()
    try await until("listening") { model.state == .listening }
    speech.say("in blue")
    model.press()
    model.lostKOS()
    speech.say("in blue", final: true)
    #expect(joined == [false])
  }

  /// Hands-free goes on when the owner types over it, and ends with the chat it was listening for.
  @Test func handsFreeListensOnUnderTypingAndNotInAnotherChat() async throws {
    let (model, speech, _, heard) = voice()
    model.startHandsFree()
    try await until("listening") { model.state == .listening }
    #expect(model.takeWords() == nil && speech.starts == 1)
    speech.say("the room said")
    #expect(model.takeWords()?.words == "the room said")
    try await until("listening again") { model.waitingOpen && model.state == .listening }
    #expect(model.handsFree && speech.starts == 2 && heard.sent.isEmpty && heard.dropped.isEmpty)
    speech.say("half a sentence")
    #expect(model.leaveChat("Herbs")?.words == "half a sentence" && model.mic == .off && model.note == "Not sent: kept in Herbs.")
    model.startHandsFree()
    model.mute()
    #expect(model.leaveChat() == nil && model.mic == .off)
  }

  /// The cross drops only what was heard; a Stop keeps it for the box; and nothing said later is taken for the box's.
  @Test func wordsForTheBoxCutOffAreDroppedOrKept() async throws {
    let (model, speech, _, heard) = voice()
    var joined = 0
    model.join = { _, _, _ in joined += 1 }
    for cut in [{ $0.cancel() }, { $0.drop() }, { $0.leave("locked") }] as [@MainActor (VoiceModel) -> Void] {
      model.add()
      try await until("listening") { model.state == .listening }
      speech.say("in blue")
      cut(model)
      #expect(!model.adding && model.state == .idle)
    }
    #expect(joined == 0 && heard.dropped == ["in blue", "in blue"] && heard.unsent.allSatisfy { $0.box == .append })
    model.press()
    try await until("listening") { model.state == .listening }
    // Already on, it is not taken over.
    model.add()
    #expect(!model.adding)
    model.finish()
    speech.say("a new message", final: true)
    #expect(heard.sent == ["a new message"] && joined == 0)
  }

  /// Muted and unmuted, it is still the box it listens for.
  @Test func aMuteLeavesItTheBoxs() async throws {
    let (model, _, _, _) = voice()
    model.add()
    try await until("listening") { model.state == .listening }
    model.mute()
    model.unmute()
    #expect(model.adding)
  }

  @Test func aTranscriptThatStartsWithASlashIsSentAsWordsNotACommand() async throws {
    let (model, speech, _, heard) = voice()
    model.press()
    try await until("listening") { model.state == .listening }
    model.finish()
    speech.say("/approve 3", final: true)
    #expect(heard.sent == ["approve 3"])
  }

  @Test func theRecognizersOwnQuietEndingsAreNotFailures() {
    for code in [203, 216, 301, 1110] { #expect(SpeechEnd.isQuiet(domain: "kAFAssistantErrorDomain", code: code), "\(code)") }
    // The on-device recognizer's own cancel as it winds down.
    #expect(SpeechEnd.isQuiet(domain: "kLSRErrorDomain", code: 301))
    // The service refusing, the network gone, another domain's error: failures, tried again and said.
    #expect(!SpeechEnd.isQuiet(domain: "kAFAssistantErrorDomain", code: 1101))
    #expect(!SpeechEnd.isQuiet(domain: "kAFAssistantErrorDomain", code: 1700))
    #expect(!SpeechEnd.isQuiet(domain: "NSURLErrorDomain", code: 203))
    // A quiet error ends the task whatever came with it: a result not marked final beside one is still the last.
    #expect(SpeechEnd.isLast(resultFinal: false, quiet: true) && SpeechEnd.isLast(resultFinal: nil, quiet: true))
    #expect(SpeechEnd.isLast(resultFinal: true, quiet: false))
    #expect(!SpeechEnd.isLast(resultFinal: false, quiet: false) && !SpeechEnd.isLast(resultFinal: nil, quiet: false))
  }

  @Test func theRecognizerSpeaksTheOwnersLanguageWhereItCan() {
    let supported = ["en-US", "en-GB", "en-CA", "fr-FR", "fr-CA", "de-DE", "pt-BR"]
    #expect(SpeechLocale.pick(preferred: ["en-CA", "fr-CA"], supported: supported) == "en-CA")
    // An underscore or a script between is the same place.
    #expect(SpeechLocale.pick(preferred: ["en_GB"], supported: supported) == "en-GB")
    // A region the recognizer has not: the language, at its home.
    #expect(SpeechLocale.pick(preferred: ["en-NZ"], supported: supported) == "en-US")
    #expect(SpeechLocale.pick(preferred: ["fr-BE"], supported: supported) == "fr-FR")
    // The first language it has none of is passed over for the next.
    #expect(SpeechLocale.pick(preferred: ["ja-JP", "de-AT"], supported: supported) == "de-DE")
    #expect(SpeechLocale.pick(preferred: ["ja-JP"], supported: supported) == nil)
    #expect(SpeechLocale.pick(preferred: [], supported: supported) == nil)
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
    model.startHandsFree()
    try await until("unavailable") { model.state == .unavailable(VoiceWords.desk.denied) }
    #expect(model.denied)
    #expect(!model.handsFree)
    // Allowed since, a press listens and the refusal is forgotten.
    speech.access = .allowed
    model.press()
    try await until("listening") { model.state == .listening }
    #expect(!model.denied)
  }

  @Test func aPressGivesUpOnlyAfterItsLongWaitForAFirstWord() async throws {
    let (model, speech, sleeps, heard) = voice()
    model.press()
    // One wait, a long one: nothing shorter is running that could end it sooner.
    try await until("the first wait") { sleeps.pending == [VoiceModel.firstWord] }
    #expect(VoiceModel.firstWord >= .seconds(15))
    sleeps.fire()
    try await until("given up") { model.state == .idle }
    #expect(model.note == VoiceWords.desk.silence && speech.cancelled == 1)
    #expect(heard.sent.isEmpty)
  }

  @Test func aPressListensOnWhenTheRecognizerEndsBeforeAnyWord() async throws {
    let (model, speech, sleeps, heard) = voice()
    model.press()
    try await until("listening") { model.state == .listening }
    // Apple's recognizer gives up on silence after a few seconds. The press does not: it says nothing and listens on.
    speech.say("", final: true)
    #expect(model.state == .listening && model.note == nil)
    try await until("the moment before it listens again") { sleeps.pending.contains(VoiceModel.again) }
    #expect(sleeps.pending.contains(VoiceModel.firstWord))
    sleeps.fire(VoiceModel.again)
    try await until("listening again") { speech.starts == 2 }
    #expect(model.state == .listening && model.note == nil)
    speech.say("there you are")
    try await until("the pause after the words") { sleeps.pending == [.seconds(1.6)] }
    sleeps.fire()
    try await until("finishing") { model.state == .finishing }
    speech.say("there you are", final: true)
    #expect(heard.sent == ["there you are"] && model.note == nil)
  }

  @Test func wordsHeardAreNeverLostToAnEmptyLastResult() async throws {
    let (model, speech, _, heard) = voice()
    model.press()
    try await until("listening") { model.state == .listening }
    speech.say("open the report")
    #expect(model.words == "open the report")
    speech.say("")
    #expect(model.words == "open the report")
    model.finish()
    speech.say("", final: true)
    #expect(heard.sent == ["open the report"] && model.note == nil && model.state == .idle)
  }

  @Test func wordsHeardAreNeverLostToAShorterLastResultOrANewSegment() async throws {
    let (model, speech, _, heard) = voice()
    model.press()
    try await until("listening") { model.state == .listening }
    speech.say("open the report and scroll to the end")
    // The last result holds only the tail.
    model.finish()
    speech.say("end", final: true)
    #expect(heard.sent == ["open the report and scroll to the end"])
    // After a breath the recognizer starts its partials over: both parts are what was said.
    model.press()
    try await until("listening") { model.state == .listening && speech.starts == 2 }
    speech.say("open the report and scroll to the end")
    speech.say("then")
    #expect(model.words == "open the report and scroll to the end then")
    model.finish()
    speech.say("then close it", final: true)
    #expect(heard.sent.last == "open the report and scroll to the end then close it")
    // A revision of about the same length is a revision.
    model.press()
    try await until("listening") { model.state == .listening && speech.starts == 3 }
    speech.say("open the rapport")
    model.finish()
    speech.say("open the report", final: true)
    #expect(heard.sent.last == "open the report")
  }

  /// Words go only at the owner's own pause or press. A call, Siri, an alarm or a recognizer's error in the middle of a
  /// sentence leaves what was heard in the box, and nothing goes by itself after.
  @Test func aListeningCutOffKeepsTheWordsAndSendsNothing() async throws {
    let begins: [(byHand: Bool, begin: @MainActor (VoiceModel) -> Void)] = [
      (true, { $0.press() }), (true, { $0.hold() }), (true, { $0.add() }), (false, { $0.startHandsFree() }),
    ]
    for (byHand, begin) in begins {
      let (model, speech, sleeps, heard) = voice()
      model.join = { words, _, _ in heard.sent.append(words) }
      begin(model)
      try await until("listening") { model.state == .listening }
      speech.say("email Sam that I will")
      speech.failed?("Interrupted")
      #expect(heard.dropped == ["email Sam that I will"] && heard.reasons == [.interrupted] && heard.unsent.first?.box == (byHand ? .append : .afterHeard))
      #expect(model.note == "Interrupted" && heard.unsent.first?.byHand == byHand && heard.order == ["speaking", "done"])
      // Let go, and a last word from the listening that ended: nothing.
      model.release()
      speech.say("email Sam that I will be late", final: true)
      #expect(model.mic == (byHand ? .off : .reconnecting) && heard.sent.isEmpty)
      guard !byHand else { continue }
      try await until("the retry") { sleeps.pending == [.seconds(1)] }
      sleeps.fire()
      try await until("listening again") { model.state == .listening && speech.starts == 2 }
      #expect(model.handsFree && model.words.isEmpty && heard.sent.isEmpty)
      // With nothing heard there is nothing to keep, nor to say.
      model.note = nil
      speech.failed?("Interrupted")
      #expect(heard.dropped.count == 1 && model.note == nil && model.mic == .reconnecting)
      model.cancel()
    }
  }

  /// The owner had paused, or pressed Send: only the last words were still to come, and an error after that sends.
  @Test func anErrorAfterThePauseOrThePressStillSends() async throws {
    let (model, speech, _, heard) = voice()
    var joined: [(String, Bool)] = []
    model.join = { words, _, thenSend in joined.append((words, thenSend)) }
    model.press()
    try await until("listening") { model.state == .listening }
    speech.say("open the report")
    model.press()
    speech.failed?("Interrupted")
    #expect(heard.sent == ["open the report"] && heard.dropped.isEmpty && model.state == .idle && model.note == nil)
    // Send over the box, before a word of more: the box goes all the same.
    model.add()
    try await until("listening") { model.state == .listening }
    model.press()
    speech.failed?("Interrupted")
    #expect(joined.count == 1 && joined.first?.0 == "" && joined.first?.1 == true && model.note == nil)
  }

  /// A recognizer that ends by itself in a long sentence is started again and the sentence goes on; the owner's pause
  /// still ends it, and one that will not start again cuts it off.
  @Test func aSentenceGoesOnThroughARecognizerThatRenewsItself() async throws {
    for (byHand, begin) in [(true, { $0.press() }), (false, { $0.startHandsFree() })] as [(Bool, @MainActor (VoiceModel) -> Void)] {
      let (model, speech, sleeps, heard) = voice()
      begin(model)
      try await until("listening") { model.state == .listening }
      speech.say("email Sam that I will", final: true)
      #expect(heard.sent.isEmpty && model.state == .listening && model.words == "email Sam that I will")
      try await until("the restart, within the pause") { Set(sleeps.pending) == [VoiceModel.again, .seconds(1.6)] }
      sleeps.fire(VoiceModel.again)
      try await until("listening on") { speech.starts == 2 }
      speech.say("be late")
      #expect(model.words == "email Sam that I will be late")
      // Ending again with nothing new, it does not put the pause off.
      try await until("the pause") { sleeps.pending == [.seconds(1.6)] }
      speech.say("", final: true)
      try await until("the restart") { Set(sleeps.pending) == [VoiceModel.again, .seconds(1.6)] }
      sleeps.fire(.seconds(1.6))
      try await until("finishing") { model.state == .finishing }
      try await until("the last words' wait") { sleeps.pending.contains(.seconds(1.5)) }
      sleeps.fire()
      try await until("sent") { heard.sent == ["email Sam that I will be late"] }
      #expect(heard.byHand == [byHand] && heard.dropped.isEmpty)
      model.cancel()
    }
    let (model, speech, sleeps, heard) = voice()
    model.startHandsFree()
    try await until("listening") { model.state == .listening }
    speech.say("email Sam that I will", final: true)
    try await until("the restart") { sleeps.pending.contains(VoiceModel.again) }
    speech.refuses = "Microphone busy"
    sleeps.fire(VoiceModel.again)
    try await until("cut off") { heard.reasons == [.interrupted] }
    #expect(heard.sent.isEmpty && model.handsFree && model.reconnecting)
  }

  /// While a call or an alarm has the sound, hands-free waits for its end, and ten seconds at the most where none is
  /// told; not then either while another app plays.
  @Test func handsFreeWaitsForTheSoundToBeGivenBack() async throws {
    let (model, speech, sleeps, _) = voice()
    model.startHandsFree()
    try await until("listening") { model.state == .listening }
    speech.hold = .taken
    speech.failed?("Interrupted")
    try await until("the long wait") { sleeps.pending == [.seconds(10)] }
    #expect(model.reconnecting && speech.starts == 1)
    speech.hold = .none
    speech.freed?()
    try await until("listening at once") { model.state == .listening && speech.starts == 2 }
    // Told of no end.
    speech.hold = .playing
    speech.failed?("Interrupted")
    try await until("the long wait") { sleeps.pending == [.seconds(10)] }
    sleeps.fire()
    try await until("another") { sleeps.pending == [.seconds(10)] }
    #expect(speech.starts == 2)
    speech.hold = .taken
    sleeps.fire()
    try await until("listening") { model.state == .listening && speech.starts == 3 }
    // The end of one that cut nothing off, or that a mute or the owner's off came over, opens nothing.
    speech.freed?()
    speech.failed?("Interrupted")
    model.mute()
    speech.freed?()
    await settle()
    #expect(model.mic == .muted && speech.starts == 3)
    model.cancel()
    speech.freed?()
    await settle()
    #expect(model.mic == .off && speech.starts == 3)
  }

  /// A call or an alarm that takes the sound between two recognizers is not cut off for the next: half a sentence is
  /// kept, and hands-free waits.
  @Test(arguments: [SoundHold.taken, .playing]) func whatTookTheSoundBetweenTwoRecognizersKeepsIt(_ hold: SoundHold) async throws {
    for words in ["", "email Sam that I will"] {
      let (model, speech, sleeps, heard) = voice()
      model.startHandsFree()
      try await until("listening") { model.state == .listening }
      speech.say(words, final: true)
      try await until("the moment between") { sleeps.pending.contains(VoiceModel.again) }
      speech.hold = hold
      sleeps.fire(VoiceModel.again)
      try await until("the long wait") { sleeps.pending.contains(.seconds(10)) }
      #expect(speech.starts == 1 && model.handsFree && model.reconnecting && heard.sent.isEmpty)
      #expect(heard.reasons == (words.isEmpty ? [] : [.interrupted]))
      speech.hold = .none
      speech.freed?()
      try await until("listening at once") { model.state == .listening && speech.starts == 2 }
    }
  }

  /// The chat goes out of sight in the moment the last words are waited for: what the owner finished goes at once.
  @Test func whatWasFinishedGoesAsTheChatIsLeft() async throws {
    let (model, speech, sleeps, heard) = voice()
    model.press()
    try await until("listening") { model.state == .listening }
    speech.say("open the report")
    model.settleNow()
    #expect(heard.sent.isEmpty && model.state == .listening)
    model.press()
    model.settleNow()
    #expect(heard.sent == ["open the report"] && model.state == .idle && speech.cancelled == 1)
    speech.say("open the report", final: true)
    sleeps.fire()
    await settle()
    #expect(heard.sent.count == 1)
  }

  @Test func wordsHeardAreSentWhenNoLastResultEverComes() async throws {
    let (model, speech, sleeps, heard) = voice()
    model.press()
    try await until("listening") { model.state == .listening }
    speech.say("open the report")
    try await until("the pause after the words") { sleeps.pending == [.seconds(1.6)] }
    sleeps.fire()
    try await until("finishing") { model.state == .finishing }
    try await until("the wait for the last words") { sleeps.pending == [.seconds(1.5)] }
    sleeps.fire()
    try await until("sent") { heard.sent == ["open the report"] }
    #expect(model.state == .idle && model.note == nil)
    // The last result, arriving after all that: its words went already, and it sends nothing twice.
    speech.say("open the report", final: true)
    speech.failed?("Too late.")
    #expect(heard.sent == ["open the report"] && model.note == nil)
  }

  @Test func heardNothingIsSaidOnlyWhenNoWordWasEverHeard() async throws {
    let (model, speech, sleeps, heard) = voice()
    model.press()
    try await until("listening") { model.state == .listening }
    speech.say("wait")
    // A word was heard: the long first wait is over, and the only clock is the pause that sends.
    try await until("the pause after the words") { sleeps.pending == [.seconds(1.6)] }
    sleeps.fire()
    try await until("finishing") { model.state == .finishing }
    speech.say("", final: true)
    #expect(heard.sent == ["wait"] && model.note == nil)
  }

  @Test func theLogSaysWhatHappenedAndNeverAWordHeard() async throws {
    let (model, speech, _, heard) = voice()
    model.startHandsFree()
    try await until("listening") { model.state == .listening }
    speech.say("open the quarterly report")
    model.finish()
    speech.say("open the quarterly report", final: true)
    try await until("listening again") { model.state == .listening && speech.starts == 2 }
    model.onlyStopInSession = true
    model.setSession(true)
    model.finish()
    speech.say("forward the invoices", final: true)
    try await until("listening again") { model.state == .listening && speech.starts == 3 }
    speech.failed?("No input.")
    model.cancel("locked")
    let log = heard.log.joined(separator: "\n")
    for line in ["handsFree on reason=owner", "began way=open", "listening", "heard chars=25 kept=25 final=true", "ended route=final chars=25 segments=1", "sent chars=25 duringSession=false byHand=false",
      "session live", "dropped reason=working chars=20", "ended route=error chars=0", "restart afterMs=1000 failures=1", "handsFree off reason=locked"] {
      #expect(log.contains(line), "\(line) in:\n\(log)")
    }
    for word in ["quarterly", "report", "forward", "invoices", "No input"] { #expect(!log.contains(word), "\(word)") }
  }

  @Test func aFailureIsTriedAgainSoonerThenLaterAndNeverEndsHandsFree() async throws {
    let (model, speech, sleeps, heard) = voice()
    model.startHandsFree()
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
    model.finish()
    speech.say("still here", final: true)
    #expect(heard.sent == ["still here"])
    try await until("listening on") { model.state == .listening && speech.starts == waits.count + 2 }
    speech.failed?("No input.")
    try await until("the first wait again") { sleeps.pending == [.seconds(1)] }
    #expect(model.handsFree)
  }

  /// Out of the owner's eyes hands-free opens nothing. Once may be a display switched over; twice in a row it is off,
  /// and seeing the device again does not bring it back.
  @Test func handsFreeOpensNothingUnseenAndIsOffAfterTwoLooks() async throws {
    let (model, speech, sleeps, _) = voice()
    var away = false
    model.unseen = { away }
    model.startHandsFree()
    try await until("listening") { model.state == .listening }
    away = true
    speech.failed?("No input.")
    try await until("the retry") { sleeps.pending == [.seconds(1)] }
    sleeps.fire()
    try await until("looked once") { sleeps.pending == [.seconds(2)] }
    #expect(model.handsFree && speech.starts == 1)
    away = false
    sleeps.fire()
    try await until("listening again") { model.state == .listening && speech.starts == 2 }
    away = true
    speech.failed?("No input.")
    try await until("the retry") { sleeps.pending == [.seconds(5)] }
    sleeps.fire()
    try await until("looked once more") { sleeps.pending == [.seconds(10)] }
    sleeps.fire()
    try await until("off") { !model.handsFree }
    #expect(model.mic == .off && speech.starts == 2)
    away = false
    await settle()
    #expect(model.mic == .off && speech.starts == 2)
  }

  /// A key held past its recognizer's end, the device gone out of sight meanwhile: what it heard is kept, not sent.
  @Test func aHeldKeyIsNotListenedToUnseen() async throws {
    let (model, speech, sleeps, heard) = voice()
    var away = false
    model.unseen = { away }
    model.hold()
    try await until("listening") { model.state == .listening }
    away = true
    speech.say("open the report", final: true)
    try await until("the restart") { sleeps.pending == [VoiceModel.again] }
    sleeps.fire()
    try await until("off") { model.state == .idle }
    #expect(speech.starts == 1 && heard.sent.isEmpty && heard.dropped == ["open the report"] && heard.reasons == [.away])
  }

  @Test func aRecognizerThatWillNotStartIsTriedAgainOnceHandsFreeHasListened() async throws {
    let (model, speech, sleeps, _) = voice()
    model.startHandsFree()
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
    model.startHandsFree()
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
    model.startHandsFree()
    try await until("unavailable") { model.state == .unavailable("No on-device speech. Allow Apple's servers in Settings.") }
    #expect(!model.handsFree && sleeps.pending.isEmpty)
  }

  @Test func aPressFailingUnderHandsFreeSaysSoAndListensOn() async throws {
    let (model, speech, sleeps, _) = voice()
    model.startHandsFree()
    try await until("listening") { model.state == .listening }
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
    model.startHandsFree()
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

  // MARK: Mute

  /// Hands-free, listening, ready to be muted.
  private func open() async throws -> (VoiceModel, FakeSpeech, FakeSleeps, Heard) {
    let all = voice()
    all.0.startHandsFree()
    try await until("listening") { all.0.state == .listening }
    return all
  }

  @Test func mutedNothingIsCapturedAndUnmutedItListensAsBefore() async throws {
    let (model, speech, sleeps, heard) = try await open()
    let before = speech.cancelled
    #expect(model.mic == .live)
    model.mute()
    // The recognizer and its audio are stopped, not ignored; hands-free is still the owner's switch, on.
    #expect(speech.cancelled == before + 1 && model.mic == .muted && model.handsFree && !model.active)
    // Nothing late from the listening that was ended is taken, words or failure.
    speech.say("buy it", final: false)
    speech.say("buy it now", final: true)
    speech.failed?("gone")
    await settle()
    #expect(model.words.isEmpty && heard.sent.isEmpty && heard.dropped.isEmpty && model.note == nil && model.mic == .muted)
    // Nothing is timed: no silence, no retry, ends it or starts it.
    #expect(sleeps.pending.isEmpty && speech.starts == 1)
    model.unmute()
    try await until("listening again") { model.state == .listening }
    #expect(speech.starts == 2 && model.mic == .live && model.handsFree && !model.byHand)
    model.finish()
    speech.say("open the report", final: true)
    #expect(heard.sent == ["open the report"] && heard.byHand == [false])
  }

  /// The one rule: what had not been sent when they muted is not sent, and is kept for them with why.
  @Test func mutedMidUtteranceTheWordsAreKeptAndNeverSent() async throws {
    let (model, speech, sleeps, heard) = try await open()
    speech.say("open the rep")
    try await until("times the pause") { sleeps.pending == [.seconds(1.6)] }
    model.mute()
    #expect(heard.dropped == ["open the rep"] && heard.reasons == [.muted] && model.note == "Not sent: muted.")
    // The Mac paused for their voice is handed back: the turn carries on.
    #expect(heard.order == ["speaking", "done"])
    sleeps.fire()
    speech.say("open the report", final: true)
    await settle()
    #expect(heard.sent.isEmpty && heard.dropped.count == 1 && model.mic == .muted)
    // Unmuted, it starts from nothing.
    model.unmute()
    try await until("listening again") { model.state == .listening }
    #expect(model.words.isEmpty && model.note == nil)
    model.finish()
    speech.say("close it", final: true)
    #expect(heard.sent == ["close it"])
  }

  /// The pause had ended what they said and its last words were being waited for: not sent yet, so not sent.
  @Test func mutedWhileTheLastWordsFirmUpIsNotSentEither() async throws {
    let (model, speech, sleeps, heard) = try await open()
    speech.say("open the report")
    try await until("times the pause") { sleeps.pending == [.seconds(1.6)] }
    sleeps.fire()
    try await until("finishing") { model.state == .finishing }
    model.mute()
    sleeps.fire()
    speech.say("open the report", final: true)
    await settle()
    #expect(heard.sent.isEmpty && heard.dropped == ["open the report"] && model.mic == .muted)
  }

  @Test func mutedBeforeListeningBeganOrBetweenTriesItNeverStarts() async throws {
    let (model, speech, sleeps, _) = voice()
    model.startHandsFree()
    model.mute()
    await settle()
    #expect(speech.starts == 0 && model.mic == .muted)
    model.unmute()
    try await until("listening") { model.state == .listening }
    speech.failed?("gone")
    #expect(model.mic == .reconnecting)
    try await until("waits to retry") { sleeps.pending == [.seconds(1)] }
    model.mute()
    sleeps.fire()
    await settle()
    #expect(speech.starts == 1 && model.mic == .muted && !model.reconnecting)
  }

  @Test func theButtonAndTheKeyDoNotOpenAMutedMicrophone() async throws {
    let (model, speech, _, heard) = try await open()
    model.mute()
    model.press()
    model.hold()
    model.release()
    await settle()
    #expect(speech.starts == 1 && model.mic == .muted && heard.order.isEmpty)
  }

  /// A Stop stops KOS, not hands-free: muted, it stays so, and only an unmute opens the microphone.
  @Test func stopWhileMutedLeavesHandsFreeMuted() async throws {
    let (model, speech, _, heard) = try await open()
    speech.say("open the rep")
    model.mute()
    model.drop()
    await settle()
    #expect(model.mic == .muted && model.handsFree && speech.starts == 1 && heard.sent.isEmpty)
    model.toggleMute()
    try await until("listening") { model.state == .listening }
    #expect(model.mic == .live)
    // A press that was muted has nothing to stay for.
    let (pressed, _, _, _) = voice()
    pressed.press()
    try await until("listening") { pressed.state == .listening }
    pressed.mute()
    pressed.drop()
    #expect(pressed.mic == .off && !pressed.muted)
  }

  /// A session that ends by itself (KOS done, its time up) is not the owner's act: hands-free stays on and muted,
  /// the microphone closed, until they unmute it.
  @Test func aSessionBeginningOrEndingByItselfLeavesHandsFreeOnAndMuted() async throws {
    for onlyStop in [false, true] {
      let (model, speech, sleeps, heard) = try await open()
      model.onlyStopInSession = onlyStop
      model.setSession(true)
      model.mute()
      model.setSession(false)
      sleeps.fire()
      await settle()
      #expect(model.mic == .muted && model.handsFree && speech.starts == 1 && sleeps.pending.isEmpty)
      // Another, begun and ended, changes nothing either.
      model.setSession(true)
      model.setSession(false)
      await settle()
      #expect(model.mic == .muted && model.handsFree && speech.starts == 1)
      model.toggleMute()
      try await until("listening again") { model.state == .listening }
      #expect(model.mic == .live && speech.starts == 2)
      // Heard after the session, and sent as such.
      model.finish()
      speech.say("open the report", final: true)
      #expect(heard.sent == ["open the report"] && heard.during == [false])
    }
  }

  @Test func theOwnersOffAndTheDevicesShutOffsEndAMuteToo() async throws {
    for end in [{ $0.cancel() }, { $0.cancel("locked or asleep: test") }] as [@MainActor (VoiceModel) -> Void] {
      let (model, speech, _, _) = try await open()
      model.mute()
      end(model)
      await settle()
      #expect(model.mic == .off && !model.muted && speech.starts == 1)
    }
  }

  /// Another microphone while muted: the unmute is a listening of its own on the one there now, and one that is not
  /// ready yet is tried again, never the end of hands-free.
  @Test func unmutedAfterTheMicrophoneChangedItListensOnTheNewOne() async throws {
    let (model, speech, sleeps, heard) = try await open()
    model.mute()
    speech.failed?("The microphone changed")
    #expect(model.mic == .muted && sleeps.pending.isEmpty)
    speech.refuses = "Microphone busy"
    model.unmute()
    try await until("tries again") { model.mic == .reconnecting && sleeps.pending == [.seconds(1)] }
    speech.refuses = nil
    sleeps.fire()
    try await until("listening") { model.state == .listening }
    model.finish()
    speech.say("open the report", final: true)
    #expect(heard.sent == ["open the report"] && model.handsFree)
  }

  /// A press muted: its wait for a first word does not run, and unmuted it is a press again.
  @Test func aPressMutedNeverSaysHeardNothing() async throws {
    let (model, speech, sleeps, heard) = voice()
    model.toggleMute()
    #expect(!model.muted)
    model.press()
    try await until("waits for a word") { sleeps.pending == [VoiceModel.firstWord] }
    model.mute()
    sleeps.fire()
    await settle()
    #expect(model.note == nil && model.mic == .muted && sleeps.pending.isEmpty)
    model.unmute()
    try await until("listening") { model.state == .listening }
    model.finish()
    speech.say("open the report", final: true)
    #expect(heard.sent == ["open the report"] && heard.byHand == [true] && model.mic == .off)
  }

  @Test func aKeyLetGoWhileMutedLeavesNoMuteBehind() async throws {
    let (model, speech, _, heard) = voice()
    model.hold()
    try await until("listening") { model.state == .listening }
    model.mute()
    model.release()
    #expect(model.mic == .off && !model.muted)
    // Over hands-free, the key let go leaves the mute as it is.
    model.startHandsFree()
    try await until("listening") { model.state == .listening }
    model.hold()
    model.mute()
    model.release()
    await settle()
    #expect(model.mic == .muted && speech.starts == 2 && heard.sent.isEmpty)
    model.cancel()
  }

  /// The audio thread's own gate: a buffer it still held when the microphone was closed goes nowhere.
  @Test func noBufferIsTakenOnceTheIntakeIsClosed() throws {
    let format = try #require(AVAudioFormat(standardFormatWithSampleRate: 16_000, channels: 1))
    let buffer = try #require(AVAudioPCMBuffer(pcmFormat: format, frameCapacity: 64))
    var taken = 0
    let intake = AudioIntake { _ in taken += 1 }
    intake.take(buffer)
    #expect(taken == 1)
    intake.close()
    for _ in 0..<5 { intake.take(buffer) }
    #expect(taken == 1)
  }

  /// What the bars draw is the microphone's own: how loud the last buffer was, and nothing once it is closed.
  @Test func theIntakeSaysHowLoudItIs() throws {
    let format = try #require(AVAudioFormat(standardFormatWithSampleRate: 16_000, channels: 1))
    let buffer = try #require(AVAudioPCMBuffer(pcmFormat: format, frameCapacity: 160))
    let intake = AudioIntake { _ in }
    func hear(_ peak: Float) {
      buffer.frameLength = 160
      for i in 0..<160 { buffer.floatChannelData![0][i] = i.isMultiple(of: 2) ? peak : -peak }
      intake.take(buffer)
    }
    #expect(intake.level() == 0)
    hear(0.25)
    #expect(abs(intake.level() - 0.25) < 0.001)
    hear(0)
    #expect(intake.level() == 0)
    hear(0.5)
    intake.close()
    #expect(intake.level() == 0)
    hear(0.5)
    #expect(intake.level() == 0)
  }

  /// The system hands over more than a step at once: each of the steps in it is heard as it was, one after another.
  @Test func theIntakeTellsAStepFromTheNext() throws {
    let format = try #require(AVAudioFormat(standardFormatWithSampleRate: 16_000, channels: 2))
    let buffer = try #require(AVAudioPCMBuffer(pcmFormat: format, frameCapacity: 2_400))
    buffer.frameLength = 2_400
    for i in 0..<2_400 {
      buffer.floatChannelData![0][i] = 0
      // The second input's alone: a syllable, a gap, a syllable.
      buffer.floatChannelData![1][i] = (800..<1_600).contains(i) ? 0 : 0.25
    }
    let intake = AudioIntake { _ in }
    intake.take(buffer, at: 10)
    #expect([10, 10.05, 10.1, 10.4].map { abs(intake.level(at: $0) - 0.25) < 0.001 } == [true, false, true, true])
    #expect(intake.level(at: 10.07) == 0)
  }

  @Test func theBarsRiseWithTheMicrophoneAlone() {
    let speech = FakeSpeech(), model = VoiceModel(recognizer: speech)
    #expect(model.bars(at: 0).allSatisfy { $0 == VoiceBars.flat })
    speech.level = 0.1
    #expect(model.bars(at: 0.06)[0] > 10)
    speech.level = 0
    #expect(model.bars(at: 1.2).first.map { $0 < 4 } == true)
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
  var hold = SoundHold.none
  var level = 0.0
  private(set) var freed: (() -> Void)?

  func onFree(_ free: @escaping () -> Void) { freed = free }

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

  /// Wakes every sleep now waiting, or only those of one length.
  func fire(_ only: Duration? = nil) {
    let woken = lock.withLock {
      let woken = waiting.filter { only == nil || $0.delay == only }
      waiting.removeAll { only == nil || $0.delay == only }
      return woken
    }
    for sleep in woken { sleep.done.resume() }
  }
}

/// Lets tasks the test started run to their next wait: for checking that something did not happen.
@MainActor
func settle() async {
  for _ in 0..<40 { await Task.yield() }
}

/// Waits for `done`, up to `seconds`; what it was waiting for is named when it does not come.
@MainActor
func until(_ what: String, _ seconds: Double = 20, _ done: () -> Bool) async throws {
  let deadline = Date().addingTimeInterval(seconds)
  while !done() {
    guard Date() < deadline else {
      Issue.record("Timed out waiting for \(what)")
      throw DeviceError(.internal, "timed out: \(what)")
    }
    try await Task.sleep(for: .milliseconds(5))
  }
}
