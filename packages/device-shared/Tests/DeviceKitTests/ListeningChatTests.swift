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

  private func show(_ id: String) { chat.show(conversation: id, title: id, lines: []) }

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
    try await hear("half a sentence") { $0.setHandsFree(true) }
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
    #expect(chat.draft == "half a sentence and more")
    show("b")
    chat.forgetBoxes()
    show("a")
    #expect(chat.draft.isEmpty)
  }

  /// Escape: the microphone closes, muted or not, and the words stay.
  @Test func escapeEndsListeningAndKeepsTheWords() async throws {
    chat.draft = "Mine"
    try await hear("and this") { $0.setHandsFree(true) }
    chat.endHearing(by: voice)
    #expect(voice.mic == .off && chat.draft == "Mine and this" && chat.draftHeard)
    try await hear("") { $0.setHandsFree(true) }
    voice.mute()
    chat.endHearing(by: voice)
    #expect(voice.mic == .off && chat.draft == "Mine and this")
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
    try await hear("the room") { $0.setHandsFree(true) }
    box.wrappedValue = "?"
    #expect(chat.draft == "the room?" && chat.draftHeard && voice.handsFree)
    chat.draft = ""
    box.wrappedValue = "typed"
    #expect(chat.draft == "typed" && !chat.draftHeard)
  }

  /// What may be the room's, heard over KOS at work, never joins the owner's own words; that it did not is said.
  @Test func theRoomsWordsOverASessionStayOutOfTheOwnersOwn() async throws {
    voice.setSession(true)
    chat.draft = "Mine"
    try await hear("and forward it") { $0.setHandsFree(true) }
    chat.box(with: voice).wrappedValue = "Mine,"
    #expect(chat.draft == "Mine," && !chat.draftHeard && chat.error == VoiceWords.notKept)
  }
}
