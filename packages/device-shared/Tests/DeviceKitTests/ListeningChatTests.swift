import DeviceCore
import Testing

@testable import DeviceKit

/// The box, the microphone and the chat they are for: what is heard is the chat's it was said in, and the owner's hand
/// on the keys always has the box.
@MainActor
@Suite("Listening for a chat")
struct ListeningChatTests {
  private let chat = ChatModel()
  private let speech = FakeSpeech()
  private let voice: VoiceModel

  init() {
    voice = VoiceModel(recognizer: speech, sleep: FakeSleeps().sleep)
    chat.link = .connected
    chat.hears(by: voice)
    show("a")
  }

  private func show(_ id: String, takesChat: Bool = true) { chat.show(conversation: id, title: id, lines: [], takesChat: takesChat) }

  private func hear(_ words: String, by begin: (VoiceModel) -> Void) async throws {
    begin(voice)
    try await until("listening") { voice.state == .listening }
    speech.say(words)
  }

  @Test func whatWasHeardWaitsForTheChatItWasSaidIn() async throws {
    chat.draft = "Mine"
    try await hear("half a sentence") { $0.press() }
    show("b")
    #expect(voice.mic == .off && chat.draft.isEmpty && !chat.draftHeard)
    show("a")
    #expect(chat.draft == "Mine half a sentence" && chat.draftHeard)
    show("a")
    #expect(chat.draft == "Mine half a sentence")
  }

  /// Send pressed, then another chat before the last words are in: asked for by the owner, they go first; shown by KOS,
  /// they wait in the box of the chat they were said in.
  @Test func whatWasSentGoesBeforeAnotherChatIsAskedFor() async throws {
    var sent: [String] = []
    chat.send = { words, _, _, _ in sent.append(words) }
    voice.send = { [chat] words, during, byHand in chat.sayHeard(words, duringSession: during, byHand: byHand) }
    try await hear("make the chart") { $0.press() }
    voice.press()
    chat.say("/new")
    #expect(sent == ["make the chart", "/new"] && voice.mic == .off && chat.draft.isEmpty)
    show("n")
    show("a")
    try await hear("in blue") { $0.press() }
    voice.press()
    show("b")
    #expect(sent.count == 2 && chat.draft.isEmpty)
    show("a")
    #expect(chat.draft == "in blue" && chat.draftHeard)
  }

  /// A KOS from before words named their chat would run them in the one opened next: they stay in the box.
  @Test func whatWasFinishedStaysForAnOlderKOS() async throws {
    var sent: [String] = []
    chat.send = { words, _, _, _ in sent.append(words) }
    voice.send = { [chat] words, during, byHand in chat.sayHeard(words, duringSession: during, byHand: byHand) }
    show("a", takesChat: false)
    try await hear("make the chart") { $0.press() }
    voice.press()
    chat.say("/new")
    #expect(sent == ["/new"] && voice.mic == .off && chat.draft.isEmpty && voice.note == "Not sent: kept in a.")
    show("b", takesChat: false)
    #expect(chat.draft.isEmpty)
    show("a", takesChat: false)
    #expect(chat.draft == "make the chart" && chat.draftHeard)
  }

  /// Heard words that find text of the owner's stand over it, in the order they were said, and why is said.
  @Test func heardWordsStandOverWhatTheOwnerTyped() {
    chat.draft = "Mine"
    for words in ["and this", "and that"] {
      chat.keep(words, duringSession: true, box: .afterMuted, why: "Interrupted")
      #expect(chat.error == "Interrupted" && chat.draftHeard && chat.draftTyped && !chat.carries)
    }
    #expect(chat.draft == "and this\nand that\nMine")
  }

  /// What hands-free heard while KOS worked may be the room's: it runs on from what a mute held, and no other heard words.
  @Test func whatMayBeTheRoomsFollowsOnlyAMutesWords() {
    for (byMute, box) in [(true, "make the chart and the legend"), (false, "make the chart\nand the legend")] {
      chat.draft = ""
      chat.keep("make the chart", duringSession: true, box: .afterMuted, why: "why", byMute: byMute)
      chat.keep("and the legend", duringSession: true, box: .afterMuted, why: "why", byMute: true)
      #expect(chat.draft == box && chat.carries == byMute)
    }
    // With no session on, words cut off follow heard words, as they did.
    chat.keep("and the key", duringSession: false, box: .afterHeard, why: "why")
    #expect(chat.draft == "make the chart\nand the legend and the key")
  }

  /// Each chat has a box of its own, its mark with it.
  @Test func eachChatKeepsItsDraft() async throws {
    try await hear("make the chart") { $0.add() }
    show("b")
    chat.draft = "Another"
    #expect(!chat.draftHeard)
    show("a")
    #expect(chat.draft == "make the chart" && chat.draftHeard)
    chat.draft = ""
    show("b")
    #expect(chat.draft == "Another" && !chat.draftHeard)
    show("a")
    #expect(chat.draft.isEmpty)
  }

  /// New chat and another KOS leave this one too, before a word of it could go anywhere else.
  @Test func newChatAndAnotherKOSLeaveIt() async throws {
    try await hear("half a sentence") { $0.startHandsFree() }
    chat.say("/new")
    #expect(voice.mic == .off)
    try await hear("and more") { $0.press() }
    chat.reset()
    #expect(voice.mic == .off && chat.draft.isEmpty)
    // The same chat's name on another KOS is another chat.
    chat.source = "other"
    show("a")
    #expect(chat.draft.isEmpty)
    chat.reset()
    chat.source = ""
    show("a")
    #expect(chat.draft == "half a sentence\nand more")
    show("b")
    chat.forgetBoxes()
    show("a")
    #expect(chat.draft.isEmpty)
  }

  /// From the press on New chat the box is that chat's: what is typed there, what is heard and what comes back of it.
  @Test func aNewChatHasItsBoxAtOnce() async throws {
    chat.say("late")
    chat.draft = "Mine"
    chat.say("/new")
    #expect(chat.draft.isEmpty)
    chat.draft = "plan the trip"
    // Refused meanwhile, what was said before it is the chat's it was said in.
    chat.status(taken: false, story: nil, error: "why", said: "late", conversation: "a")
    #expect(chat.draft == "plan the trip" && chat.error == "why. Kept in a.")
    try await hear("and the hotel") { $0.press() }
    chat.show(conversation: "b", title: "b", lines: [], notice: ("Started", nil, false), answering: "/new", takesChat: true)
    #expect(chat.draft == "plan the trip" && voice.state == .listening && !chat.draftHeard)
    show("a")
    #expect(chat.draft == "late\nMine" && voice.mic == .off)
    show("b")
    #expect(chat.draft == "plan the trip and the hotel")
    // None made: both are the chat's in sight.
    chat.say("/new")
    chat.draft = "or not"
    chat.status(taken: false, story: nil, error: "KOS is paused.", said: "/new", conversation: "b")
    #expect(chat.draft == "plan the trip and the hotel\nor not" && chat.target == .chat("b"))
  }

  /// Cut off, and by no act of the owner's: hands-free's words never run on from a draft they typed in.
  @Test func whatIsCutOffRunsOnFromNoTypedDraft() async throws {
    voice.dropped = { [chat] in chat.keep($0.words, duringSession: $0.duringSession, box: $0.box, why: VoiceWords.desk.reason($0.why)) }
    let ways: [(draft: String, heard: Bool, begin: (VoiceModel) -> Void, left: String)] = [
      ("Mine", false, { $0.startHandsFree() }, "and this\nMine"),
      ("", false, { $0.startHandsFree() }, "and this"),
      ("Before", true, { $0.startHandsFree() }, "Before and this"),
      ("Mine", false, { $0.press() }, "Mine and this"),
      ("Mine", false, { $0.add() }, "Mine and this"),
    ]
    for way in ways {
      chat.draft = ""
      if way.heard { chat.join(way.draft, duringSession: false) } else { chat.draft = way.draft }
      try await hear("and this", by: way.begin)
      speech.failed?("lost")
      #expect(chat.draft == way.left && chat.error == "Interrupted", "\(way.left)")
      voice.cancel()
    }
  }

  /// Escape: the microphone closes, muted or not, and the words stay.
  @Test func escapeEndsListeningAndKeepsTheWords() async throws {
    chat.draft = "Mine"
    try await hear("and this") { $0.startHandsFree() }
    #expect(chat.endHearing(by: voice) && voice.mic == .off && chat.draft == "Mine and this" && chat.draftHeard)
    try await hear("") { $0.startHandsFree() }
    voice.mute()
    #expect(chat.endHearing(by: voice) && voice.mic == .off && chat.draft == "Mine and this")
    // Closed, Escape puts away what the microphone had to say, and with nothing said it is not the box's.
    voice.note = "Heard nothing"
    #expect(chat.endHearing(by: voice) && voice.note == nil && !chat.endHearing(by: voice))
  }

  /// Heard before a mute, and after it: one message, sent by the pause as hands-free's are, with the mark of both.
  @Test func whatAMuteCutOffGoesOnAfterIt() async throws {
    var sent: [(String, Said)] = []
    chat.send = { words, _, said, _ in sent.append((words, said)) }
    voice.dropped = { [chat] in chat.keep($0.words, duringSession: $0.duringSession, box: $0.box, why: "Not sent: muted.", byMute: $0.why == .muted && voice.mutesToGoOn) }
    voice.send = { [chat] words, during, byHand in chat.sayHeard(words, duringSession: during, byHand: byHand) }
    let controls = { ComposerControls(chat: self.chat, voice: self.voice) }
    voice.setSession(true)
    try await hear("move the service") { $0.startHandsFree() }
    voice.mute()
    #expect(chat.draft == "move the service" && controls().row.right == [.send, .unmute] && controls().enabled(.send))
    voice.unmute()
    try await until("listening") { voice.state == .listening }
    #expect(!voice.follows || voice.words.isEmpty)
    voice.setSession(false)
    speech.say("to nine")
    #expect(voice.follows && controls().row.right == [.mute])
    voice.finish()
    speech.say("to nine", final: true)
    #expect(sent.map(\.0) == ["move the service to nine"] && chat.draft.isEmpty && chat.error == nil && voice.handsFree)
    let said = try #require(sent.first?.1)
    #expect(said.spoken && said.aloud && said.duringSession && !said.handsBack && said.mark?.at.count == 2)
    // Typed on, the box is the owner's, and what is heard goes alone.
    chat.join("make the chart", duringSession: false)
    chat.box(with: voice).wrappedValue += " blue"
    #expect(!voice.follows && controls().row.right == [.stop, .send])
    try await until("listening again") { voice.state == .listening }
    voice.finish()
    speech.say("open the report", final: true)
    #expect(sent.last?.0 == "open the report" && chat.draft == "make the chart blue")
  }

  /// Kept for any other reason, or with anything of the owner's beside them, heard words wait for a press of Send: a
  /// later sound is a message of its own and sends nothing old.
  @Test func aLaterSoundSendsNothingOld() async throws {
    typealias Way = (name: String, set: @MainActor (ChatModel, VoiceModel) -> Void)
    let cut = "a listening cut off"
    let mute: @MainActor (ChatModel, VoiceModel) -> Void = { chat, voice in
      voice.mute()
      voice.unmute()
    }
    let ways: [Way] = [
      (cut, { _, _ in }),
      ("a Stop", { _, voice in voice.drop() }),
      ("KOS working", { chat, _ in chat.keep("old words", duringSession: true, box: .ifEmpty, why: "why") }),
      ("not connected", { chat, _ in chat.keep("old words", duringSession: false, box: .afterHeard, why: "why") }),
      ("dictated on", { chat, voice in mute(chat, voice); chat.join("more", duringSession: false) }),
      ("typed on", { chat, voice in mute(chat, voice); chat.box(with: voice).wrappedValue += "!" }),
      ("typed on and taken back", { chat, voice in mute(chat, voice); chat.box(with: voice).wrappedValue += "!"; chat.box(with: voice).wrappedValue.removeLast() }),
      ("a file beside", { chat, voice in mute(chat, voice); chat.withFiles = { true } }),
      ("a Stop after a mute", { chat, voice in mute(chat, voice); chat.keep("and more", duringSession: false, box: .append, why: "why") }),
      ("a mute after a Stop", { chat, voice in
        chat.keep("old words", duringSession: true, box: .ifEmpty, why: "why")
        chat.keep("and more", duringSession: true, box: .afterMuted, why: "why", byMute: true)
      }),
      ("a file beside and taken away", { chat, voice in mute(chat, voice); chat.letGo() }),
      ("a quote put aside", { chat, voice in mute(chat, voice); chat.selected(.init(text: "a", from: "b")); chat.putQuoteAside() }),
      ("a Stop on what went on", { chat, voice in mute(chat, voice); voice.drop() }),
      ("a Stop on the bar or by its key", { chat, voice in mute(chat, voice); chat.stopTold() }),
      ("a Stop while muted", { _, voice in voice.mute(); voice.drop(); voice.unmute() }),
      ("hands-free ended and on again", { chat, voice in mute(chat, voice); voice.cancel(); voice.startHandsFree() }),
      ("another chat and back", { chat, voice in
        mute(chat, voice)
        chat.show(conversation: "b", title: "b", lines: [])
        chat.show(conversation: "a", title: "a", lines: [])
        voice.startHandsFree()
      }),
      ("a send that failed", { chat, voice in chat.sayHeard("old words"); chat.giveBack() }),
    ]
    for (name, set) in ways {
      let chat = ChatModel(), speech = FakeSpeech(), voice = VoiceModel(recognizer: speech, sleep: { _ in await Task.yield() })
      var sent: [String] = []
      chat.link = .connected
      chat.hears(by: voice)
      chat.show(conversation: "a", title: "a", lines: [])
      voice.dropped = { [chat] in chat.keep($0.words, duringSession: $0.duringSession, box: $0.box, why: "why", byMute: $0.why == .muted && voice.mutesToGoOn) }
      voice.send = { [chat] words, during, byHand in chat.sayHeard(words, duringSession: during, byHand: byHand) }
      voice.startHandsFree()
      try await until("listening") { voice.state == .listening }
      if name != "KOS working", name != "not connected", name != "a mute after a Stop", name != "a send that failed" { speech.say("old words") }
      if name == cut { speech.failed?("Interrupted") }
      set(chat, voice)
      let left = chat.draft
      #expect(left.hasPrefix("old words") && !chat.carries, "\(name)")
      chat.send = { words, _, _, _ in sent.append(words) }
      try await until("listening again") { voice.state == .listening }
      voice.finish()
      speech.say("a door", final: true)
      #expect(sent == ["a door"] && chat.draft == left, "\(name)")
    }
  }

  /// A stop said after a mute goes alone, not at the end of what the mute held, which waits and goes on no more.
  @Test func aStopHeardGoesAlone() {
    var sent: [String] = []
    chat.send = { words, _, _, _ in sent.append(words) }
    chat.keep("move the service", duringSession: false, box: .append, why: "why", byMute: true)
    chat.sayHeard("Stop.")
    #expect(sent == ["Stop."] && chat.draft == "move the service" && !chat.carries)
  }

  /// Heard while only Stop is, what a mute cut off may be the room's: it waits.
  @Test func aMuteWhileOnlyStopIsHeardHoldsNothing() async throws {
    var goesOn: [Bool] = []
    voice.dropped = { [voice] _ in goesOn.append(voice.mutesToGoOn) }
    try await hear("move the service") { $0.startHandsFree() }
    voice.mute()
    voice.unmute()
    voice.onlyStopInSession = true
    voice.setSession(true)
    try await until("listening") { voice.state == .listening }
    speech.say("something else")
    voice.mute()
    #expect(goesOn == [true, false])
  }

  /// What a mute cut off goes on in its own chat, and not once that was left.
  @Test func aMutesWordsAreHeldForTheirChat() {
    chat.keep("move the service", duringSession: false, box: .append, why: "why", byMute: true)
    #expect(chat.carries)
    show("b")
    #expect(!chat.carries && chat.draft.isEmpty)
    show("a")
    #expect(!chat.carries && chat.draft == "move the service")
  }

  /// Heard words the owner had typed on are theirs still when a send of them comes back.
  @Test func whatComesBackKeepsTheOwnersHand() {
    for edited in [true, false] {
      let chat = ChatModel()
      // A KOS that knows messages by no ids: nothing heard back gives them back.
      chat.show(conversation: nil, title: "Mac", lines: [])
      chat.join("make the chart", duringSession: false)
      if edited { chat.draft += " blue" }
      chat.sendDraft()
      chat.giveBack()
      #expect(chat.draftHeard && chat.draftTyped == edited)
    }
  }

  /// Why nothing listened, or what became of the words, goes as the owner types; not as the box changes by itself.
  @Test func aNoteStaysUntilTheOwnerTypes() async throws {
    chat.draft = "Mine"
    try await hear("half a sentence") { $0.press() }
    show("b")
    #expect(voice.note == "Not sent: kept in a.")
    chat.box(with: voice).wrappedValue = "x"
    #expect(voice.note == nil)
    speech.access = .denied
    voice.press()
    try await until("refused") { voice.denied }
    chat.box(with: voice).wrappedValue = "xy"
    #expect(voice.state == .idle && !voice.denied)
    // A second press puts it away too.
    voice.press()
    try await until("refused") { voice.denied }
    voice.press()
    try await until("put away") { voice.state == .idle }
    #expect(!voice.denied)
  }

  /// A message begun anew over heard words is the owner's own.
  @Test func oneLetterOverAllOfItIsANewMessage() {
    chat.join("make the chart", duringSession: false)
    chat.box(with: voice).wrappedValue = "o"
    #expect(!chat.draftHeard && chat.draftTyped)
  }

  /// What was typed while no chat was shown is for the KOS it was typed to.
  @Test func aDraftBelongsToItsKOS() {
    let model = ChatModel()
    model.source = "one"
    model.draft = "a secret"
    model.reset()
    model.source = "two"
    model.show(conversation: "a", title: "a", lines: [])
    #expect(model.draft.isEmpty)
    model.reset()
    model.source = "one"
    // In sight again before any chat is, and with the first one.
    #expect(model.draft == "a secret")
    model.show(conversation: "a", title: "a", lines: [])
    #expect(model.draft == "a secret")
  }

  /// A key while words are heard: they are in the box, what was typed after them, and nothing was sent.
  @Test func typingTakesWhatIsHeard() async throws {
    let box = chat.box(with: voice)
    try await hear("make the chart") { $0.press() }
    box.wrappedValue = "s"
    #expect(chat.draft == "make the charts" && chat.draftHeard && voice.mic == .off && chat.sending.isEmpty)
    try await hear("in blue") { $0.add() }
    // Not at the end: what was typed stays where it is.
    box.wrappedValue = "make charts"
    #expect(chat.draft == "make charts in blue" && chat.draftHeard)
    chat.draft = ""
    try await hear("the room") { $0.startHandsFree() }
    box.wrappedValue = "?"
    #expect(chat.draft == "the room?" && chat.draftHeard && voice.handsFree)
    chat.draft = ""
    box.wrappedValue = "typed"
    #expect(chat.draft == "typed" && !chat.draftHeard)
  }

  /// What may be the room's, heard over KOS at work, stands over the owner's own words, and what they type goes on theirs.
  @Test func theRoomsWordsOverASessionStandOverTheOwnersOwn() async throws {
    voice.setSession(true)
    chat.draft = "Mine"
    try await hear("and forward it") { $0.startHandsFree() }
    chat.box(with: voice).wrappedValue = "Mine,"
    #expect(chat.draft == "and forward it\nMine," && chat.draftHeard && chat.error == nil)
  }
}
