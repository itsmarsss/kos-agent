import DeviceCore
@testable import DeviceKit
import Foundation
import Testing

@testable import PhoneCore

/// Ask KOS from outside the app: the intent starts listening, once, in the chat, and no link does.
@MainActor
@Suite("Hands-free")
struct HandsFreeTests {
  @Test func listensAtOnceWhenKOSIsThere() async throws {
    let rig = try await Rig.online()
    rig.phone.listen()
    try await until("listening") { rig.phone.voice.state == .listening }
    #expect(rig.speech.starts == 1)
    // Asked again while listening, it does not start over.
    rig.phone.listen()
    await settle()
    #expect(rig.speech.starts == 1)
  }

  @Test func askedTwiceBeforeListeningItStartsOnce() async throws {
    let rig = try await Rig.online()
    rig.phone.listen()
    rig.phone.listen()
    try await until("listening") { rig.phone.voice.state == .listening }
    await settle()
    #expect(rig.speech.starts == 1)
  }

  @Test func waitsForTheChatBeforeListeningOnAColdStart() async throws {
    let rig = Rig(paired: Rig.pairing)
    rig.phone.start()
    rig.phone.listen()
    await settle()
    #expect(rig.phone.voice.state == .idle)
    rig.line.onStatus?(.connected(name: "iPhone"))
    await settle()
    #expect(rig.phone.voice.state == .idle)
    _ = try await rig.line.call("chat.show", #"{"chat":"phone:owner","title":"iPhone","messages":[]}"#)
    try await until("listening") { rig.phone.voice.state == .listening }
  }

  /// Another app over it, or the screen locked: listening ends, and what was heard waits in the box, marked. So does a
  /// Send still waiting for the last words.
  @Test func leavingTheScreenKeepsTheWords() async throws {
    for sent in [false, true] {
      let rig = try await Rig.online()
      rig.phone.listen()
      try await until("listening") { rig.phone.voice.state == .listening }
      rig.speech.say("move the service")
      if sent { rig.phone.voice.press() }
      rig.phone.background()
      #expect(rig.phone.voice.mic == .off && rig.phone.chat.draft == "move the service" && rig.phone.chat.draftHeard)
      #expect(rig.phone.chat.error == VoiceWords.phone.reason(.away) && !rig.line.events.contains("chat.send"))
    }
  }

  /// Nothing opens the microphone behind another app, asked for before the screen went or while it was away.
  @Test func nothingListensOffScreen() async throws {
    let rig = try await Rig.online()
    rig.phone.background()
    rig.phone.voice.startHandsFree()
    await settle()
    #expect(rig.speech.starts == 0)
    rig.phone.voice.cancel()
    rig.phone.listen()
    await settle()
    #expect(rig.speech.starts == 0)
    rig.phone.foreground()
    try await until("listening") { rig.phone.voice.state == .listening }

    let cold = Rig(paired: Rig.pairing)
    cold.phone.start()
    cold.phone.listen()
    cold.phone.background()
    cold.phone.foreground()
    cold.line.onStatus?(.connected(name: "iPhone"))
    _ = try await cold.line.call("chat.show", #"{"chat":"phone:owner","title":"iPhone","messages":[]}"#)
    await settle()
    #expect(cold.speech.starts == 0)
  }

  /// Another tab is another place: hands-free ends, and what was heard is the chat's draft.
  @Test func anotherTabLeavesTheChat() async throws {
    let rig = try await Rig.online()
    rig.phone.voice.startHandsFree()
    try await until("listening") { rig.phone.voice.state == .listening }
    rig.speech.say("move the service")
    rig.phone.leaveChat()
    #expect(!rig.phone.voice.handsFree && rig.phone.voice.mic == .off)
    #expect(rig.phone.chat.draft == "move the service" && rig.phone.chat.draftHeard && !rig.line.events.contains("chat.send"))
  }

  /// Send pressed, then another tab or an artifact before the last words are in: it goes at once. With no line it is
  /// kept, and says it was not sent.
  @Test func whatWasSentGoesAsTheTabChanges() async throws {
    for (typed, online) in [("", true), ("", false), ("Tomorrow,", true), ("Tomorrow,", false)] {
      let rig = try await Rig.online()
      let voice = rig.phone.voice, chat = rig.phone.chat
      chat.draft = typed
      if typed.isEmpty { voice.press() } else { voice.add() }
      try await until("listening") { voice.state == .listening }
      rig.speech.say("move the service")
      voice.press()
      if !online { rig.line.onStatus?(.offline("KOS is not answering.")) }
      rig.phone.leaveChat()
      let all = typed.isEmpty ? "move the service" : "Tomorrow, move the service"
      #expect(voice.mic == .off)
      if online {
        #expect(rig.line.last("chat.send")?["text"] as? String == all && chat.draft.isEmpty && chat.error == nil)
      } else {
        #expect(!rig.line.events.contains("chat.send") && chat.draft == all && chat.draftHeard && chat.error == VoiceCommand.offlineWords)
      }
      rig.speech.say("move the service", final: true)
      #expect(rig.line.events.filter { $0 == "chat.send" }.count == (online ? 1 : 0))
    }
  }

  /// A call in the middle of a sentence: half of it is not sent.
  @Test func aCallKeepsTheWords() async throws {
    for handsFree in [true, false] {
      let rig = try await Rig.online()
      let voice = rig.phone.voice, chat = rig.phone.chat
      if handsFree { voice.startHandsFree() } else { voice.press() }
      try await until("listening") { voice.state == .listening }
      rig.speech.say("email Sam that I will")
      rig.speech.failed?("Interrupted")
      #expect(chat.draft == "email Sam that I will" && chat.draftHeard && chat.error == "Interrupted" && !chat.carries)
      #expect(!rig.line.events.contains("chat.send") && voice.mic == (handsFree ? .reconnecting : .off))
    }
  }

  /// What a mute cut off goes on after it; what a Stop kept, or what has a file beside it, waits for a press of Send.
  @Test func onlyAMutesWordsGoOn() async throws {
    for way in ["mute", "stop", "file", "file gone"] {
      let rig = try await Rig.online()
      let voice = rig.phone.voice, chat = rig.phone.chat
      voice.startHandsFree()
      try await until("listening") { voice.state == .listening }
      rig.speech.say("move the service")
      if way == "stop" {
        voice.drop()
      } else {
        voice.mute()
        voice.unmute()
      }
      if way.hasPrefix("file") { rig.phone.tray.addFile(Data("hi".utf8), name: "note.txt") }
      if way == "file gone" { rig.phone.tray.files.map(\.id).forEach(rig.phone.tray.remove) }
      try await until("listening again") { voice.state == .listening && voice.words.isEmpty }
      voice.finish()
      rig.speech.say("to nine", final: true)
      let sent = try #require(rig.line.last("chat.send")?["text"] as? String)
      #expect(sent == (way == "mute" ? "move the service to nine" : "to nine"), "\(way)")
      #expect(chat.draft == (way == "mute" ? "" : "move the service"), "\(way)")
    }
  }

  @Test func listensToNothingUnpaired() async {
    let rig = Rig()
    rig.phone.start()
    rig.phone.listen()
    await settle()
    #expect(rig.phone.voice.state == .idle && rig.speech.starts == 0)
  }

  @Test func eachAskIsTakenOnce() {
    let handsFree = HandsFree()
    #expect(!handsFree.take())
    handsFree.ask()
    handsFree.ask()
    #expect(handsFree.asked == 2)
    #expect(handsFree.take())
    // A scene that comes back later hears nothing more.
    #expect(!handsFree.take())
  }

  @Test func listeningClosesAnOpenArtifact() async throws {
    let rig = try await Rig.online()
    rig.phone.artifacts.open("plan", dark: false)
    #expect(rig.phone.artifacts.shown != nil)
    rig.phone.listen()
    #expect(rig.phone.artifacts.shown == nil)
    try await until("listening") { rig.phone.voice.state == .listening }
  }
}
