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
    #expect(voice.mic == .off && chat.draft == "Mine" && !chat.draftHeard)
    show("a")
    #expect(chat.draft == "Mine half a sentence" && chat.draftHeard)
    // Once.
    show("b")
    show("a")
    #expect(chat.draft == "Mine half a sentence")
  }

  @Test func dictatedOnToTheBoxAllOfItWaits() async throws {
    chat.draft = "Make the chart"
    try await hear("in blue") { $0.add() }
    show("b")
    #expect(chat.draft.isEmpty && !chat.draftHeard)
    chat.draft = "Another"
    show("a")
    #expect(chat.draft == "Another Make the chart in blue" && chat.draftHeard)
  }

  /// New chat and another KOS leave this one too, before a word of it could go anywhere else.
  @Test func newChatAndAnotherKOSLeaveIt() async throws {
    try await hear("half a sentence") { $0.setHandsFree(true) }
    chat.say("/new")
    #expect(voice.mic == .off)
    try await hear("and more") { $0.press() }
    chat.reset()
    #expect(voice.mic == .off)
    chat.source = "other"
    show("a")
    #expect(chat.draft.isEmpty)
    chat.reset()
    chat.source = ""
    show("a")
    #expect(chat.draft == "half a sentence and more")
    chat.draft = ""
    try await hear("gone") { $0.press() }
    show("b")
    chat.forgetSetAside()
    show("a")
    #expect(chat.draft.isEmpty)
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
