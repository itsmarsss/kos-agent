import DeviceCore
@testable import DeviceKit
import DeviceLink
import Foundation
import Testing

@testable import PhoneCore

/// The phone on its line: pairing kept, the chat drawn as KOS shows it, the owner's words, Stop and the asks.
@MainActor
@Suite("The phone")
struct PhoneTests {
  @Test func unpairedItShowsThePairingAndDialsNothing() {
    let rig = Rig()
    rig.phone.start()
    #expect(rig.phone.paired == nil)
    #expect(!rig.phone.chat.paired)
    #expect(rig.lines.made.isEmpty)
  }

  @Test func aPairingIsKeptAndDialledAsAPhoneThatOffersNoScreen() async throws {
    let rig = Rig()
    rig.phone.start()
    rig.phone.pairing.address = "kos-device://pair?url=https://192.168.1.20:4319&code=K7QX-M2PA&pin=\(Pins.kos)"
    await rig.phone.pairing.next()
    await rig.phone.pairing.confirm()
    #expect(try rig.vault.load().count == 1)
    #expect(rig.line.started?.pin == Pins.kos)
    #expect(rig.line.state() == .phone)
    #expect(rig.line.state().permissions == Permissions(screen: false, input: false))
    #expect(rig.haptics.felt == ["done"])
    #expect(rig.phone.chat.link == .connecting)
  }

  @Test func aKOSAtAnotherAddressIsTheSamePairingOnceItProvesItself() async throws {
    let rig = Rig(paired: Rig.pairing)
    rig.phone.start()
    let old = rig.line
    old.onStatus?(.notThere)
    #expect(rig.phone.chat.link == .notThere)
    #expect(await rig.phone.changeAddress("https://192.168.1.31:4319") == nil)
    let kept = try #require(try rig.vault.load().first)
    #expect((kept.address, kept.deviceId, kept.hostKey, kept.deviceKey, kept.pin) == ("https://192.168.1.31:4319", Rig.pairing.deviceId, Rig.pairing.hostKey, Rig.pairing.deviceKey, Rig.pairing.pin))
    #expect(rig.phone.paired == kept)
    #expect(rig.line !== old && old.stopped && !old.unpaired)
    #expect(rig.line.adopted)
    #expect(rig.phone.chat.online)
    #expect(rig.line.events.contains("chat.open"))
  }

  @Test func anAddressWithoutThatKOSLeavesTheOldOne() async throws {
    let rig = Rig(paired: Rig.pairing)
    rig.phone.start()
    let old = rig.line
    old.onStatus?(.notThere)
    for (end, said) in [(Connection.Status.untrusted, "a.example is not the KOS you paired with."), (.notThere, "a.example answers, but KOS is not there."), (.offline("KOS is not answering."), "a.example: KOS is not answering.")] {
      rig.lines.proves = end
      #expect(await rig.phone.changeAddress("https://a.example") == said)
      #expect(rig.line.stopped && !old.stopped)
    }
    #expect(await rig.phone.changeAddress("kos-device://pair?url=https://a.example&code=K7QX-M2PA") != nil)
    #expect(rig.phone.paired == Rig.pairing)
    #expect(try rig.vault.load() == [Rig.pairing])
  }

  @Test func theOldLineIsLeftAloneWhileAnAddressIsTried() async throws {
    let rig = Rig(paired: Rig.pairing)
    rig.phone.start()
    let old = rig.line
    old.onStatus?(.offline("KOS is not answering."))
    rig.lines.meanwhile = { rig.phone.background(); rig.phone.foreground() }
    #expect(await rig.phone.changeAddress("https://192.168.1.31:4319") == nil)
    #expect(old.redialled == 0)
    #expect(rig.phone.paired?.address == "https://192.168.1.31:4319")
  }

  /// A decision from a notification hangs the old line up while a new address is tried: shown again, the phone dials.
  @Test func aLineHeldOffWhileAnAddressIsTriedIsDialledOnceShown() async throws {
    let rig = Rig(paired: Rig.pairing)
    rig.phone.start()
    let old = rig.line
    rig.lines.proves = .notThere
    rig.lines.meanwhile = { old.hold(Rig.pairing) }
    #expect(await rig.phone.changeAddress("https://192.168.1.31:4319") != nil)
    #expect(rig.line !== old && rig.line.stopped && old.redialled == 1)
    #expect(rig.phone.paired == Rig.pairing)
  }

  @Test func aTrialLostToTheUnpairingSaysSo() async throws {
    let rig = Rig(paired: Rig.pairing)
    rig.phone.start()
    rig.lines.meanwhile = { rig.phone.unpair() }
    #expect(await rig.phone.changeAddress("https://192.168.1.31:4319") == "Your pairings changed meanwhile. Try again.")
    #expect(rig.phone.paired == nil && rig.line.unpaired)
    #expect(try rig.vault.load().isEmpty)
  }

  @Test func onTheLineItAsksForTheChatTheChatsAndTheGlance() {
    let rig = Rig(paired: Rig.pairing)
    rig.phone.start()
    #expect(rig.line.started == Rig.pairing)
    rig.line.onStatus?(.connected(name: "iPhone"))
    #expect(rig.phone.chat.online)
    #expect(rig.line.events == ["chat.open", "chat.list", "chat.glance"])
    #expect(rig.phone.glance.asking)
  }

  @Test func aKOSThatNeverShowsTheChatIsSaidToBeOneThatCannotTalkHere() async throws {
    let rig = Rig(paired: Rig.pairing)
    rig.phone.start()
    rig.line.onStatus?(.connected(name: "iPhone"))
    try await until("the wait for the chat") { rig.sleeps.pending == [.seconds(6)] }
    rig.sleeps.fire()
    try await until("the KOS said to be silent") { rig.phone.chat.silent }
  }

  @Test func aKOSThatShowsChatsAndHasNotYetIsStillStarting() async throws {
    let rig = Rig(paired: Rig.pairing)
    rig.phone.start()
    rig.line.chats = true
    rig.line.onStatus?(.connected(name: "iPhone"))
    try await until("the wait for the chat") { rig.sleeps.pending == [.seconds(6)] }
    rig.sleeps.fire()
    try await until("the KOS said to be starting") { rig.phone.chat.starting }
    #expect(!rig.phone.chat.silent && rig.phone.chat.headState.link == .connecting)
    _ = try await rig.line.call("chat.show", #"{"chat":"phone:owner","title":"Groceries","messages":[]}"#)
    #expect(rig.phone.chat.headState.link == .on)
  }

  @Test func theChatIsDrawnAsKOSShowsIt() async throws {
    let rig = try await Rig.online()
    let reply = try await rig.line.call("chat.show", #"{"chat":"phone:owner","title":"Groceries","messages":[{"role":"you","text":"do we need milk?"},{"role":"kos","text":"Yes."}]}"#)
    #expect(reply["ok"] as? Bool == true)
    #expect(rig.phone.chat.title == "Groceries")
    #expect(rig.phone.chat.lines.count == 2)
    #expect(!rig.phone.chat.silent)
  }

  @Test func anythingButTheChatIsRefusedForAPhoneHasNoScreen() async throws {
    let rig = try await Rig.online()
    let reply = try await rig.line.call("session.begin", #"{"session":"s1","task":"look","requester":"KOS","minutes":5}"#)
    #expect(reply["ok"] as? Bool == false)
    #expect((reply["error"] as? [String: Any])?["code"] as? String == "bad_request")
    let shot = try await rig.line.call("screen.capture", #"{"session":"s1"}"#)
    #expect(shot["ok"] as? Bool == false)
  }

  @Test func theOwnersWordsGoAsThePhonesBesideNothing() async throws {
    let rig = try await Rig.online()
    rig.phone.chat.say("what's on today?")
    let send = try #require(rig.line.last("chat.send"))
    #expect(send["text"] as? String == "what's on today?")
    #expect((send["beside"] as? [String: Any])?["kind"] as? String == "none")
    #expect(send["quote"] == nil)
    #expect(rig.phone.chat.working)
    #expect(rig.phone.chat.sending == ["what's on today?"])
  }

  @Test func aMessageSaidAgainGoesAndIsAskedAboutLikeAny() async throws {
    let rig = try await Rig.online()
    let chat = rig.phone.chat
    _ = try await rig.line.call("chat.show", #"{"chat":"phone:owner","title":"T","messages":[{"role":"you","text":"water the basil","line":3,"at":1795000000000},{"role":"kos","text":"Done."}],"ids":true,"takesChat":true,"rewind":true}"#)
    rig.phone.tray.addFile(Data("milk".utf8), name: "list.txt")
    chat.edit(chat.items[1])
    #expect(chat.draft == "water the basil" && rig.phone.tray.files.isEmpty)
    chat.draft = "water the mint"
    chat.sendDraft()
    let sent = try #require(rig.line.last("chat.rewind")), mid = try #require(sent["mid"] as? String)
    #expect(sent["line"] as? Int == 3 && sent["at"] as? Double == 1_795_000_000_000 && sent["text"] as? String == "water the mint" && sent["chat"] as? String == "phone:owner")
    // The draft's own files are back with it, and went nowhere.
    #expect(rig.phone.tray.files.map(\.name) == ["list.txt"] && !rig.line.events.contains("chat.attach"))
    try await until("the wait for KOS to take the words") { rig.sleeps.pending == [.seconds(12)] }
    rig.sleeps.fire()
    try await until("KOS asked") { rig.line.last("chat.standing")?["mids"] as? [String] == [mid] }
  }

  @Test func wordsKOSNeverTakesComeBackToTheBox() async throws {
    let rig = try await Rig.online()
    rig.phone.chat.say("hello?")
    try await until("the wait for KOS to take the words") { rig.sleeps.pending == [.seconds(12)] }
    rig.sleeps.fire()
    try await until("the words given back") { rig.phone.chat.draft == "hello?" }
    #expect(rig.phone.chat.error == MessageSaid.Words.unsent)
  }

  /// A KOS that knows messages by their ids is asked what became of one, again until it says, and never sent it twice.
  @Test func aMessageKOSDoesNotAnswerForIsAskedAbout() async throws {
    let rig = try await Rig.online()
    _ = try await rig.line.call("chat.show", #"{"chat":"phone:owner","title":"T","messages":[],"ids":true}"#)
    rig.phone.tray.addFile(Data("milk".utf8), name: "list.txt")
    rig.phone.chat.say("", files: ["list.txt"])
    let id = try #require(rig.line.last("chat.send")?["mid"] as? String)
    for ask in 1...2 {
      try await until("the wait for KOS to take the words") { rig.sleeps.pending == [.seconds(12)] }
      rig.sleeps.fire()
      try await until("KOS asked") { rig.line.events.filter { $0 == "chat.standing" }.count == ask }
      #expect(rig.line.last("chat.standing")?["mids"] as? [String] == [id])
    }
    #expect(rig.phone.chat.error == nil && rig.phone.tray.files.isEmpty)
    // The line cut and back: no verdict while it is out, then asked once what was on its way has had time to arrive.
    let line = rig.line
    line.onStatus?(.offline("KOS is not answering."))
    #expect(rig.phone.chat.sending == [""] && rig.phone.chat.error == nil && rig.phone.tray.files.isEmpty)
    line.onStatus?(.connected(name: "iPhone"))
    try await until("the wait before it is asked") { rig.sleeps.pending.contains(ChatModel.askAfter) }
    rig.sleeps.fire()
    try await until("KOS asked") { rig.line.events.filter { $0 == "chat.standing" }.count >= 3 }
    _ = try await line.call("chat.standing", #"{"asked":["\#(id)"],"standings":{}}"#)
    #expect(rig.phone.chat.error == MessageSaid.Words.unsent && rig.phone.chat.sending.isEmpty)
    #expect(rig.phone.tray.files.map(\.name) == ["list.txt"])
    #expect(rig.line.events.filter { $0 == "chat.send" }.count == 1)
  }

  /// Closed with words KOS may not have, the app asks after them when it is back, and their owner has them if it did not.
  @Test func wordsOutliveTheApp() async throws {
    let kept = WordStore.memory()
    let rig = Rig(paired: Rig.pairing, words: kept)
    rig.phone.start()
    rig.phone.chat.show(conversation: "phone:owner", title: "T", lines: [], ids: true)
    rig.phone.chat.say("water the basil")
    let next = Rig(paired: Rig.pairing, words: kept)
    let id = try #require(next.phone.chat.toAsk.first)
    next.phone.chat.show(conversation: "phone:owner", title: "T", lines: [], ids: true)
    #expect(next.phone.chat.sending == ["water the basil"])
    #expect(id == rig.line.last("chat.send")?["mid"] as? String)
    // Opened with no KOS paired any more, it has none of them, nor does a later one.
    let none = Rig(words: kept)
    none.phone.start()
    #expect(none.phone.chat.toAsk.isEmpty)
    #expect(Rig(paired: Rig.pairing, words: kept).phone.chat.toAsk.isEmpty)
  }

  @Test func wordsKOSTakesStayAndTheTurnStreamsToItsAnswer() async throws {
    let rig = try await Rig.online()
    rig.phone.chat.say("plan my week")
    _ = try await rig.line.call("chat.status", #"{"chat":"phone:owner","said":"plan my week","taken":true}"#)
    _ = try await rig.line.call("chat.status", #"{"chat":"phone:owner","said":"plan my week","story":"› Read the calendar\nYou have three"}"#)
    #expect(rig.phone.chat.stories.last?.steps.map(\.summary) == ["Read the calendar"])
    #expect(rig.phone.chat.stories.last?.words == "You have three")
    rig.sleeps.fire()
    await settle()
    // Taken, so not given back.
    #expect(rig.phone.chat.draft.isEmpty)
    _ = try await rig.line.call("chat.status", #"{"chat":"phone:owner","said":"plan my week","story":null}"#)
    _ = try await rig.line.call("chat.show", #"{"chat":"phone:owner","title":"Week","messages":[{"role":"you","text":"plan my week"},{"role":"steps","steps":[{"summary":"Read the calendar"}]},{"role":"kos","text":"You have three meetings."}]}"#)
    #expect(!rig.phone.chat.working)
    #expect(rig.phone.chat.sending.isEmpty)
  }

  @Test func stopStopsTheTurnAndTheVoiceReadingIt() async throws {
    let rig = try await Rig.online()
    rig.phone.chat.say("summarise my inbox")
    rig.phone.chat.stop()
    // Said under the thread in the press, before KOS answers.
    #expect(rig.phone.chat.foot == "Stopping")
    #expect(rig.phone.chat.footLine == .words)
    #expect(rig.line.events.last == "chat.stop")
    #expect(rig.speaker.stops >= 1)
  }

  @Test func stopEndsADictationAndKeepsItsWordsMarked() async throws {
    let rig = try await Rig.online()
    let chat = rig.phone.chat, voice = rig.phone.voice
    chat.say("plan my week")
    _ = try await rig.line.call("chat.status", #"{"chat":"phone:owner","said":"plan my week","taken":true}"#)
    voice.press()
    try await until("listening") { voice.state == .listening }
    rig.speech.say("and book the dentist")
    chat.stop()
    #expect(voice.state == .idle && rig.line.events.last == "chat.stop")
    #expect(chat.draft == "and book the dentist" && chat.draftHeard)
    #expect(chat.error == VoiceWords.phone.reason(.stopped) && voice.note == nil)
    // The pause that would have sent them passes, and nothing starts KOS again.
    let told = rig.line.events.count
    rig.sleeps.fire()
    await settle()
    #expect(rig.line.events.count == told && chat.draft == "and book the dentist")
  }

  /// Dictated on to the box: they wait there after what was typed, marked, and Send sends all of it with its files.
  @Test func wordsDictatedOnToTheBoxGoWithItWhenSendIsPressed() async throws {
    let rig = try await Rig.online()
    let chat = rig.phone.chat, voice = rig.phone.voice
    chat.draft = "Book a table"
    voice.add()
    try await until("listening") { voice.state == .listening }
    voice.finish()
    rig.speech.say("for four", final: true)
    #expect(chat.draft == "Book a table for four" && chat.draftHeard && rig.line.events.last != "chat.send")
    voice.add()
    try await until("listening") { voice.state == .listening }
    voice.press()
    rig.speech.say("on Friday", final: true)
    let sent = try #require(rig.line.last("chat.send"))
    #expect(sent["text"] as? String == "Book a table for four on Friday" && sent["voice"] as? Bool == true && chat.draft.isEmpty)
  }

  @Test func theModelIsChosenFromThePhone() async throws {
    let rig = try await Rig.online()
    _ = try await rig.line.call("chat.models", #"{"current":"opus","choices":["opus","sonnet"]}"#)
    #expect(rig.phone.chat.models?.offered == true)
    rig.phone.chat.chooseModel("sonnet")
    #expect(rig.line.last("chat.model")?["model"] as? String == "sonnet")
  }

  /// Hands-free, the open microphone would hear a reply read aloud and send it back as the owner's.
  @Test func noReplyIsReadAloudIntoAnOpenMicrophone() async throws {
    let rig = try await Rig.online()
    rig.phone.reader.on = true
    _ = try await rig.line.call("chat.show", #"{"chat":"phone:owner","title":"KOS","messages":[{"role":"kos","text":"Hello."}]}"#)
    rig.phone.voice.startHandsFree()
    try await until("listening") { rig.phone.voice.state == .listening }
    _ = try await rig.line.call("chat.show", #"{"chat":"phone:owner","title":"KOS","messages":[{"role":"kos","text":"Hello."},{"role":"kos","text":"Sunny."}]}"#)
    #expect(rig.speaker.said.isEmpty)
    rig.phone.voice.mute()
    _ = try await rig.line.call("chat.show", #"{"chat":"phone:owner","title":"KOS","messages":[{"role":"kos","text":"Hello."},{"role":"kos","text":"Sunny."},{"role":"kos","text":"And warm."}]}"#)
    #expect(rig.speaker.said == ["And warm."])
  }

  @Test func theHalfAReplyStopLeftIsNotReadAloud() async throws {
    let rig = try await Rig.online()
    rig.phone.reader.on = true
    _ = try await rig.line.call("chat.show", #"{"chat":"phone:owner","title":"KOS","messages":[{"role":"kos","text":"Hello."}]}"#)
    rig.phone.chat.say("a story")
    _ = try await rig.line.call("chat.status", #"{"chat":"phone:owner","said":"a story","story":"Once upon"}"#)
    rig.phone.chat.stop()
    _ = try await rig.line.call("chat.show", #"{"chat":"phone:owner","title":"KOS","messages":[{"role":"kos","text":"Hello."},{"role":"you","text":"a story"},{"role":"kos","text":"Once upon"}]}"#)
    #expect(rig.speaker.said.isEmpty)
    // The next reply is read, and only it.
    rig.phone.chat.say("another")
    _ = try await rig.line.call("chat.show", #"{"chat":"phone:owner","title":"KOS","messages":[{"role":"kos","text":"Hello."},{"role":"you","text":"a story"},{"role":"kos","text":"Once upon"},{"role":"you","text":"another"},{"role":"kos","text":"Brief."}]}"#)
    #expect(rig.speaker.said == ["Brief."])
  }

  @Test func theReplyToWordsWaitingBehindAStoppedTurnIsReadAloud() async throws {
    let rig = try await Rig.online()
    rig.phone.reader.on = true
    _ = try await rig.line.call("chat.show", #"{"chat":"phone:owner","title":"KOS","messages":[{"role":"kos","text":"Hello."}]}"#)
    rig.phone.chat.say("a story")
    rig.phone.chat.say("and the weather")
    rig.phone.chat.stop()
    _ = try await rig.line.call("chat.show", #"{"chat":"phone:owner","title":"KOS","messages":[{"role":"kos","text":"Hello."},{"role":"you","text":"a story"},{"role":"kos","text":"Once upon"}]}"#)
    #expect(rig.speaker.said.isEmpty)
    #expect(rig.phone.chat.stopPressed != nil)
    _ = try await rig.line.call("chat.show", #"{"chat":"phone:owner","title":"KOS","messages":[{"role":"kos","text":"Hello."},{"role":"you","text":"a story"},{"role":"kos","text":"Once upon"},{"role":"you","text":"and the weather"},{"role":"kos","text":"Sunny."}]}"#)
    #expect(rig.speaker.said == ["Sunny."])
  }

  @Test func anAskIsFeltAndDecidedInOneTap() async throws {
    let rig = try await Rig.online()
    _ = try await rig.line.call("chat.ask", #"{"chat":"phone:owner","approval":{"id":"41","tool":"shell.run","mechanics":"run: touch notes.txt","why":"to make the file you asked for"}}"#)
    #expect(rig.phone.chat.asks.map(\.id) == ["41"])
    #expect(rig.haptics.felt.contains("attention"))
    rig.phone.chat.answer("41", approved: true, from: .card)
    let decide = try #require(rig.line.last("chat.decide"))
    #expect(decide["approval"] as? String == "41")
    #expect(decide["approved"] as? Bool == true)
    #expect(rig.phone.chat.asks.isEmpty)
    _ = try await rig.line.call("chat.ask", #"{"chat":"phone:owner","approval":{"id":"42","tool":"fs.delete"}}"#)
    rig.phone.chat.answer("42", approved: false, from: .card)
    #expect(rig.line.last("chat.decide")?["approved"] as? Bool == false)
  }

  @Test func theGlanceIsKeptAsKOSAnswersIt() async throws {
    let rig = try await Rig.online()
    _ = try await rig.line.call("chat.glance", #"{"halted":false,"running":[{"id":"c1","title":"Garden orchestrator"}],"waiting":1,"failing":[{"label":"Nightly backup","streak":3,"error":"disk full","since":1761800000000}],"next":[{"name":"kos.backup","at":1761800000000}]}"#)
    let report = try #require(rig.phone.glance.report)
    #expect(report.running.first?.title == "Garden orchestrator")
    #expect(rig.phone.glance.alarming)
    #expect(rig.phone.glance.summary == "1 running, 1 failing, 1 waiting on you")
    #expect(!rig.phone.glance.asking)
  }

  @Test func aTurnEndingAsksForAFreshGlance() async throws {
    let rig = try await Rig.online()
    rig.phone.chat.say("tidy the inbox")
    await settle()
    _ = try await rig.line.call("chat.status", #"{"chat":"phone:owner","said":"tidy the inbox","taken":true}"#)
    rig.line.forget()
    _ = try await rig.line.call("chat.status", #"{"chat":"phone:owner","said":"tidy the inbox","error":"stopped"}"#)
    try await until("the glance asked for") { rig.line.events.contains("chat.glance") }
  }

  @Test func theDashboardsThemeIsFollowedAndKeptForNextTime() async throws {
    let preferences = MemoryPreferences()
    let rig = try await Rig.online(preferences)
    #expect(rig.phone.mode == .system)
    rig.line.onTheme?(DashboardTheme(mode: .system, drawn: .dark))
    #expect(rig.phone.mode == .dark)
    rig.line.onTheme?(DashboardTheme(mode: .light, drawn: .light))
    #expect(rig.phone.mode == .light)
    // The next launch opens in it, before KOS says.
    let again = Rig(paired: Rig.pairing, preferences: preferences)
    #expect(again.phone.mode == .light)
  }

  @Test func theFaceKOSSendsIsDrawnAndKept() async throws {
    let preferences = MemoryPreferences()
    let rig = try await Rig.online(preferences)
    let face = try JSONDecoder().decode(FaceDrawing.self, from: Data(##"{"fill":"#8b5cf6","ink":"#1a1429","eyes":"sparkle","gait":1,"shape":{"aspect":1,"squat":0.1,"spread":0.97,"lobes":[]}}"##.utf8))
    rig.line.onFace?(face)
    #expect(rig.phone.chat.face.fill == 0x8B5CF6)
    #expect(Rig(paired: Rig.pairing, preferences: preferences).phone.chat.face.fill == 0x8B5CF6)
  }

  @Test func aNewerBuildIsReadyWhenKOSSaysThisOneIsBehindAndForgottenWithThePairing() async throws {
    let rig = try await Rig.online()
    #expect(!rig.phone.updateReady)
    let build = Build(id: "0123456789ab", commit: String(repeating: "b", count: 40))
    rig.line.onUpdate?(UpdateNotice(state: .behind, build: build, reason: .xcode))
    #expect(rig.phone.updateReady)
    #expect(rig.phone.update?.build == build)
    rig.line.onUpdate?(UpdateNotice(state: .current, build: build))
    #expect(!rig.phone.updateReady)
    rig.line.onUpdate?(UpdateNotice(state: .behind, build: build, reason: .xcode))
    rig.phone.unpair()
    #expect(rig.phone.update == nil)
  }

  @Test func unpairingTellsKOSAndForgetsItHere() async throws {
    let rig = try await Rig.online()
    let line = rig.line
    rig.phone.unpair()
    #expect(line.unpaired)
    #expect(try rig.vault.load().isEmpty)
    #expect(rig.phone.paired == nil)
    #expect(!rig.phone.chat.paired)
    #expect(rig.phone.chat.lines.isEmpty)
  }

  @Test func aLinkOpenedWhilePairedReplacesThePairingOnlyOnceTheOwnerSaysSo() async throws {
    let rig = try await Rig.online()
    let old = rig.line
    await rig.phone.pairing.open(URL(string: "kos-device://pair?url=https://192.168.1.31:4319&code=K7QX-M2PA&pin=\(Pins.kos)")!)
    // Asked, nothing sent, the pairing as it was.
    guard case .replace = rig.phone.pairing.step else { Issue.record("not asking to replace"); return }
    #expect(rig.pairer.pairs.isEmpty)
    #expect(rig.phone.paired == Rig.pairing)
    await rig.phone.pairing.replace()
    await rig.phone.pairing.confirm()
    // The KOS it replaced is told to forget this phone, and is heard no more.
    #expect(old.unpaired)
    #expect(rig.phone.paired?.address == "https://192.168.1.31:4319")
    #expect(try rig.vault.load().map(\.address) == ["https://192.168.1.31:4319"])
    #expect(rig.lines.made.count == 2)
    #expect(rig.line.started?.address == "https://192.168.1.31:4319")
  }

  @Test func aGlancesAskIsDecidedFromThePhoneAndGoesFromBothPlaces() async throws {
    let rig = try await Rig.online()
    let glance = #"{"waiting":2,"asks":[{"chat":{"id":"c2","title":"Inbox sweep"},"approval":{"id":"41","tool":"files.write","why":"Saving the list."}},{"approval":{"id":"42","tool":"shell.run"}}]}"#
    _ = try await rig.line.call("chat.glance", glance)
    #expect(rig.phone.glance.asks.map(\.id) == ["41", "42"])
    #expect(rig.phone.glance.asks.first?.chat == "Inbox sweep")
    rig.phone.glance.answer("41", approved: true, from: .card)
    #expect(rig.line.last("chat.decide")?["approval"] as? String == "41")
    #expect(rig.line.last("chat.decide")?["approved"] as? Bool == true)
    #expect(rig.phone.glance.asks.map(\.id) == ["42"])
    #expect(rig.phone.glance.waiting == 1)
    // Decided elsewhere, it goes from the glance as from the chat.
    _ = try await rig.line.call("chat.settled", #"{"approval":"42","outcome":"approved"}"#)
    #expect(rig.phone.glance.asks.isEmpty)
    #expect(rig.phone.glance.waiting == 0)
  }

  /// Whoever answers at KOS's address can say so: the pairing and its key are the owner's to give up.
  @Test func aPhoneRemovedKeepsItsPairingUntilTheOwnerPairsAgainOrUnpairs() async throws {
    let rig = try await Rig.online()
    rig.line.onStatus?(.removed)
    #expect(rig.phone.chat.link == .removed)
    #expect(rig.phone.chat.headState.link == .refused)
    #expect(rig.phone.paired == Rig.pairing)
    #expect(try rig.vault.load() == [Rig.pairing])
    // Taken back at once by the KOS it is still paired with.
    rig.phone.foreground()
    #expect(rig.line.redialled == 1)
    rig.phone.unpair()
    #expect(try rig.vault.load().isEmpty)
  }

  @Test func backOnScreenADroppedLineIsDialledAndAnOpenOneAsksAfresh() async throws {
    let rig = try await Rig.online()
    rig.phone.foreground()
    #expect(rig.line.events == ["chat.open", "chat.list", "chat.glance"])
    rig.line.onStatus?(.offline("KOS is not answering."))
    #expect(rig.phone.chat.link == .offline("KOS is not answering."))
    rig.phone.foreground()
    #expect(rig.line.redialled == 1)
  }

  /// What the owner says, sets and stops names the chat it is for, one asked for with New chat too.
  @Test func namesTheChatItIsFor() async throws {
    let rig = try await Rig.online()
    let shows = #"{"chat":"phone:owner","title":"iPhone","messages":[],"takesChat":true}"#
    _ = try await rig.line.call("chat.show", shows)
    rig.phone.chat.say("water the basil")
    rig.phone.chat.choose(ChatMode(.auto))
    rig.phone.chat.stop()
    for event in ["chat.send", "chat.mode", "chat.stop"] { #expect(rig.line.last(event)?["chat"] as? String == "phone:owner", "\(event)") }
    // Said, then another chat at once: the words go first, for the one they were said in.
    rig.phone.voice.press()
    try await until("listening") { rig.phone.voice.state == .listening }
    rig.speech.say("and the mint")
    rig.phone.voice.press()
    rig.phone.chat.switchTo("phone:2")
    #expect(rig.line.events.suffix(2) == ["chat.send", "chat.switch"])
    #expect(rig.line.last("chat.send")?["text"] as? String == "and the mint" && rig.line.last("chat.send")?["chat"] as? String == "phone:owner")
    rig.phone.chat.say("/new")
    rig.phone.chat.say("plan the trip")
    #expect(rig.line.last("chat.send")?["chat"] is NSNull)
  }

  @Test func wordsOnTheirWayWhenTheLineDropsComeBack() async throws {
    let rig = try await Rig.online()
    rig.phone.chat.say("are you there?")
    rig.line.onStatus?(.offline("KOS is not answering."))
    #expect(rig.phone.chat.draft == "are you there?")
  }

  /// Heard on the Mac and shown here on their way: the Mac's to give back, not typed into this phone's box.
  @Test func anotherDevicesWordsDoNotComeBackHereWhenTheLineDrops() async throws {
    let rig = try await Rig.online()
    _ = try await rig.line.call("chat.status", #"{"chat":"phone:owner","said":"forward the invoice","taken":true}"#)
    #expect(rig.phone.chat.sending == ["forward the invoice"])
    rig.line.onStatus?(.offline("KOS is not answering."))
    #expect(rig.phone.chat.draft.isEmpty && rig.phone.chat.sending.isEmpty)
    #expect(rig.phone.chat.error == nil)
  }

  /// The pairing read once it can be, and the words kept for it: neither is taken for gone while it cannot.
  @Test func aStoreThatRefusesIsSaidAndReadAgain() {
    let kept = WordStore.memory()
    let last = Rig(paired: Rig.pairing, words: kept)
    last.phone.start()
    last.phone.chat.show(conversation: "phone:owner", title: "T", lines: [], ids: true)
    last.phone.chat.say("water the basil")
    let rig = Rig(paired: Rig.pairing, words: kept)
    rig.vault.refuses = true
    rig.phone.start()
    #expect(rig.phone.problem == "The store refused." && rig.phone.paired == nil)
    #expect(rig.phone.chat.toAsk.count == 1)
    rig.vault.refuses = false
    rig.vault.misses = 1
    rig.phone.foreground()
    #expect(rig.phone.problem == nil && rig.phone.paired == Rig.pairing && rig.phone.chat.toAsk.count == 1)
  }

  @Test func voiceGoesToKOSAsTheOwnersWords() async throws {
    let rig = try await Rig.online()
    rig.phone.voice.press()
    try await until("listening") { rig.phone.voice.state == .listening }
    rig.phone.voice.press()
    rig.speech.say("remind me to call mum", final: true)
    #expect(rig.line.last("chat.send")?["text"] as? String == "remind me to call mum")
  }
}
