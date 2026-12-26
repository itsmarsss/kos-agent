import DeviceCore
import Foundation
import Testing

@testable import DeviceKit

/// Every way out of the box, walked: what the owner said is always in one place. On its way, in the box of its own
/// chat, or, that chat gone, in the box in sight.
@MainActor
@Suite("The owner's words are in one place")
struct OnePlaceTests {
  private static let words = "water the basil"

  /// The chat window and its microphone, with KOS played by the test.
  @MainActor
  private final class Bench {
    let model = ChatModel()
    let speech = FakeSpeech()
    let voice: VoiceModel

    init() {
      voice = VoiceModel(recognizer: speech, sleep: FakeSleeps().sleep)
      model.source = "one"
      model.link = .connected
      model.hears(by: voice)
      voice.dropped = { [model] in model.keep($0.words, duringSession: $0.duringSession, box: $0.box, why: "why") }
      show("a")
    }

    func show(_ chat: String?, answering: String? = nil) {
      model.show(conversation: chat, title: "T", lines: [], notice: answering.map { _ in ("Started", nil, false) }, answering: answering, takesChat: true)
    }

    /// Sent from the box, and another begun there.
    func send() {
      model.draft = OnePlaceTests.words
      model.sendDraft()
      model.draft = "Mine"
    }

    /// Asked for, and something typed for it before it is shown.
    func newChat() {
      model.say("/new")
      model.draft = "Mine"
    }

    func hear() async throws {
      model.draft = "Mine"
      voice.press()
      try await until("listening") { self.voice.state == .listening }
      speech.say(OnePlaceTests.words)
    }

    func taken() { model.status(taken: true, story: nil, error: nil, said: OnePlaceTests.words, conversation: model.conversation) }

    func refuse(_ chat: String?, unread: Bool = false, gone: Bool = false) {
      model.status(taken: false, story: nil, error: "why", said: OnePlaceTests.words, conversation: chat, unread: unread ? OnePlaceTests.words : nil, gone: gone)
    }

    func turnTo(_ kos: String) {
      model.reset()
      model.source = kos
    }

    /// Where `texts` are, each chat's box looked into, the one in sight first.
    func places(_ texts: [String]) -> [[String]] {
      let way = model.sending + model.sentElsewhere
      var found = texts.map { text in way.filter { $0 == text }.map { _ in "way" } }
      let seen = model.conversation
      let others = seen == nil ? [] : ["a", "b", "c"].filter { $0 != seen }
      for chat in [seen] + others {
        if chat != seen { show(chat) }
        for (at, text) in texts.enumerated() {
          found[at] += Array(repeating: chat ?? "none", count: model.draft.components(separatedBy: text).count - 1)
        }
      }
      return found
    }
  }

  @Test func everyWayOutOfTheBox() async throws {
    let ways: [(name: String, walk: (Bench) async throws -> Void, words: String, own: String)] = [
      ("sent", { $0.send() }, "way", "a"),
      ("taken", { $0.send(); $0.taken() }, "way", "a"),
      ("refused", { $0.send(); $0.refuse("a") }, "a", "a"),
      ("refused, unnamed", { $0.send(); $0.model.status(taken: false, story: nil, error: "why") }, "a", "a"),
      ("failed", { $0.send(); $0.taken(); $0.refuse("a") }, "a", "a"),
      ("stopped unread", { $0.send(); $0.taken(); $0.refuse("a", unread: true) }, "a", "a"),
      ("line dropped", { $0.send(); $0.model.giveBack("why") }, "a", "a"),
      ("line dropped once taken", { $0.send(); $0.taken(); $0.model.giveBack("why") }, "way", "a"),
      ("chat left", { $0.send(); $0.show("b") }, "way", "a"),
      ("chat left, refused", { $0.send(); $0.show("b"); $0.refuse("a") }, "a", "a"),
      ("chat left, stopped unread", { $0.send(); $0.taken(); $0.show("b"); $0.refuse("a", unread: true) }, "a", "a"),
      ("chat left, line dropped", { $0.send(); $0.show("b"); $0.model.giveBack("why") }, "a", "a"),
      ("chat gone", { $0.send(); $0.show("b"); $0.refuse("a", gone: true) }, "b", "b"),
      ("chat gone once taken", { $0.send(); $0.taken(); $0.show("b"); $0.refuse("a", gone: true) }, "b", "b"),
      ("chat gone, none shown", { $0.send(); $0.show(nil); $0.refuse("a", gone: true) }, "none", "none"),
      ("New chat", { $0.model.say("/new"); $0.send(); $0.show("c", answering: "/new") }, "way", "c"),
      ("New chat, typed there and in the one left", { bench in
        bench.model.draft = Self.words
        bench.newChat()
        bench.show("c", answering: "/new")
      }, "a", "c"),
      ("New chat, refused in the one left", { bench in
        bench.model.say(Self.words)
        bench.newChat()
        bench.refuse("a")
        bench.show("c", answering: "/new")
      }, "a", "c"),
      ("New chat, line dropped", { bench in
        bench.model.draft = Self.words
        bench.newChat()
        bench.model.giveBack("why")
      }, "a", "a"),
      ("New chat, another KOS", { bench in
        bench.model.draft = Self.words
        bench.newChat()
        bench.turnTo("two")
        bench.turnTo("one")
        bench.show("a")
      }, "a", "a"),
      ("the first of two New chats", { bench in
        bench.model.say("/new One")
        bench.model.draft = Self.words
        bench.newChat()
        bench.show("b", answering: "/new One")
        #expect(bench.model.draft == "Mine")
        bench.show("c", answering: "/new")
      }, "b", "c"),
      ("New chat that was not made", { $0.model.say("/new"); $0.send(); $0.refuse(nil, gone: true) }, "a", "a"),
      ("the second of two New chats", { bench in
        bench.model.say("/new One")
        bench.model.say("/new Two")
        bench.send()
        bench.show("b", answering: "/new One")
        #expect(bench.model.target == .new)
        bench.show("c", answering: "/new Two")
        #expect(bench.model.target == .chat("c"))
        bench.refuse("c")
      }, "c", "c"),
      ("interrupted", { try await $0.hear(); $0.speech.failed?("lost") }, "a", "a"),
      ("heard as the chat is left", { try await $0.hear(); $0.show("b") }, "a", "a"),
      ("another KOS", { bench in
        bench.send()
        bench.turnTo("two")
        bench.show("a")
        #expect(bench.model.draft.isEmpty)
        bench.turnTo("one")
        bench.show("b")
      }, "a", "a"),
      ("another KOS, heard", { bench in
        try await bench.hear()
        bench.turnTo("two")
        bench.show("a")
        #expect(bench.model.draft.isEmpty)
        bench.turnTo("one")
        bench.show("b")
      }, "a", "a"),
    ]
    for way in ways {
      let bench = Bench()
      try await way.walk(bench)
      #expect(bench.places([Self.words, "Mine"]) == [[way.words], [way.own]], "\(way.name)")
    }
  }
}
