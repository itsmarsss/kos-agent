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

    func show(_ chat: String?, answering: String? = nil, said: [String] = []) {
      model.show(conversation: chat, title: "T", lines: said.map { .you($0, files: []) }, notice: answering.map { _ in ("Started", nil, false) }, answering: answering, takesChat: true)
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

    func taken(_ chat: String? = nil, _ words: String = OnePlaceTests.words) {
      model.status(taken: true, story: nil, error: nil, said: words, conversation: chat ?? model.conversation)
    }

    func refuse(_ chat: String?, _ words: String = OnePlaceTests.words, unread: Bool = false, gone: Bool = false) {
      model.status(taken: false, story: nil, error: "why", said: words, conversation: chat, unread: unread ? words : nil, gone: gone)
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
      ("line dropped, taken late", { $0.send(); $0.model.giveBack("why"); $0.taken() }, "way", "a"),
      ("line dropped, taken late and failed", { $0.send(); $0.model.giveBack("why"); $0.taken(); $0.refuse("a") }, "a", "a"),
      ("line dropped, refused late", { $0.send(); $0.model.giveBack("why"); $0.refuse("a") }, "a", "a"),
      ("line dropped, chat left, taken late", { $0.send(); $0.model.giveBack("why"); $0.show("b"); $0.taken("a") }, "way", "a"),
      ("line dropped, gone late", { $0.send(); $0.model.giveBack("why"); $0.show("b"); $0.refuse("a", gone: true) }, "b", "b"),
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
      ("New chat, another shown before it", { bench in
        bench.model.say("/new")
        try await bench.hear()
        bench.show("b")
        #expect(bench.voice.mic == .off)
      }, "b", "b"),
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

  private static let three = ["one", "two", "three"]
  private static let orders = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]]

  /// Three messages, and a fourth begun, whatever comes back first and however long after.
  @Test(arguments: orders) func wordsComeBackInTheOrderTheyWereSent(_ order: [Int]) {
    let given = Self.three.joined(separator: "\n")
    let ways: [(name: String, walk: (Bench) -> Void, box: String)] = [
      ("refused", { bench in for at in order { bench.refuse("a", Self.three[at]) } }, "\(given)\nMine"),
      ("the last on its way as the line drops", { bench in
        bench.taken("a", Self.three[order[0]])
        bench.taken("a", Self.three[order[1]])
        bench.model.giveBack("why")
        bench.refuse("a", Self.three[order[0]])
        bench.refuse("a", Self.three[order[1]], unread: true)
      }, "\(given)\nMine"),
      ("chat left", { bench in
        bench.show("b")
        for at in order { bench.refuse("a", Self.three[at]) }
        #expect(bench.model.draft.isEmpty)
        bench.show("a")
      }, "\(given)\nMine"),
      ("chat gone", { bench in
        bench.show("b")
        bench.model.draft = "Typed here"
        for at in order { bench.refuse("a", Self.three[at], gone: true) }
      }, "\(given)\nMine\nTyped here"),
      ("chat gone, one back before that", { bench in
        bench.refuse("a", Self.three[order[0]])
        bench.show("b")
        for at in order.dropFirst() { bench.refuse("a", Self.three[at], gone: true) }
      }, "\(given)\nMine"),
      ("two back, a third typed on", { bench in
        bench.refuse("a", Self.three[order[0]])
        bench.model.draft += " too"
        for at in order.dropFirst() { bench.refuse("a", Self.three[at]) }
      }, "\(given)\nMine too"),
    ]
    for way in ways {
      let bench = Bench()
      Self.three.forEach { bench.model.say($0) }
      bench.model.draft = "Mine"
      way.walk(bench)
      #expect(bench.model.draft == way.box && bench.model.unsettled.isEmpty, "\(way.name)")
    }
  }

  /// Given back as KOS did not answer in time, or the line dropped, and it had them after all.
  @Test func wordsKOSHadAfterAllLeaveABoxNobodyTouched() {
    let after = "KOS took that after all."
    let ways: [(name: String, walk: (Bench) -> Void, box: String, way: [String], error: String?)] = [
      ("the first", { $0.taken("a", "one") }, "two\nMine", ["one"], nil),
      ("the second", { $0.taken("a", "two") }, "one\nMine", ["two"], nil),
      ("both", { $0.taken("a", "two"); $0.taken("a", "one") }, "Mine", ["two", "one"], nil),
      ("one, and failed then", { $0.taken("a", "one"); $0.refuse("a", "one") }, "one\ntwo\nMine", [], "why"),
      ("one the chat shows by now", { $0.show("a", said: ["one"]) }, "two\nMine", [], nil),
      ("a box touched since", { $0.model.draft += " too"; $0.taken("a", "one") }, "one\ntwo\nMine too", ["one"], after),
      ("out of a box left", { $0.show("b"); $0.taken("a", "one"); $0.show("a") }, "two\nMine", ["one"], nil),
      ("from a box emptied", { $0.model.draft = ""; $0.taken("a", "one") }, "", ["one"], nil),
      ("sent again", { $0.model.sendDraft(); $0.model.draft = "one"; $0.taken("a", "one") }, "one", ["one\ntwo\nMine", "one"], nil),
    ]
    for way in ways {
      let bench = Bench()
      bench.model.say("one")
      bench.model.say("two")
      bench.model.draft = "Mine"
      bench.model.giveBack("late")
      #expect(bench.model.draft == "one\ntwo\nMine")
      way.walk(bench)
      #expect(bench.model.draft == way.box && bench.model.sending + bench.model.sentElsewhere == way.way, "\(way.name)")
      #expect(bench.model.error == way.error, "\(way.name)")
    }
    // Heard words that leave take their mark with them.
    let bench = Bench()
    bench.model.sayHeard("one")
    bench.model.giveBack("late")
    #expect(bench.model.draftHeard && bench.model.draft == "one")
    bench.taken("a", "one")
    #expect(bench.model.draft.isEmpty && !bench.model.draftHeard && !bench.model.draftTyped)
  }

  /// "yes" twice is two messages: a line the chat had before is never taken for one sent since.
  @Test func theSameWordsAgainAreAnotherMessage() {
    let ways: [(name: String, walk: (Bench) -> Void, box: String, way: [String])] = [
      ("the chat drawn again", { $0.model.say("yes"); $0.show("a", said: ["yes"]) }, "", ["yes"]),
      ("and the line dropped", { $0.model.say("yes"); $0.show("a", said: ["yes"]); $0.model.giveBack("why") }, "yes", []),
      ("and refused once taken", { $0.model.say("yes"); $0.taken("a", "yes"); $0.show("a", said: ["yes"]); $0.refuse("a", "yes") }, "yes", []),
      ("there", { $0.model.say("yes"); $0.show("a", said: ["yes", "yes"]); $0.model.giveBack("why") }, "", []),
      ("two, one of them there", { $0.model.say("yes"); $0.model.say("yes"); $0.show("a", said: ["yes", "yes"]); $0.model.giveBack("why") }, "yes", []),
      ("two, and drawn again with one there", { bench in
        for _ in 0..<2 { bench.model.say("yes") }
        for _ in 0..<2 { bench.show("a", said: ["yes", "yes"]) }
      }, "", ["yes"]),
      ("two, both taken", { bench in
        for _ in 0..<2 { bench.model.say("yes") }
        for _ in 0..<2 { bench.taken("a", "yes") }
        bench.model.giveBack("why")
      }, "", ["yes", "yes"]),
      ("the chat left and back", { $0.model.say("yes"); $0.show("b", said: ["yes"]); $0.show("a", said: ["yes"]); $0.model.giveBack("why") }, "yes", []),
      ("the chat left and back, refused once taken", { bench in
        bench.model.say("yes")
        bench.taken("a", "yes")
        bench.show("b")
        bench.show("a", said: ["yes"])
        bench.refuse("a", "yes")
      }, "yes", []),
      ("there once the chat was left", { $0.model.say("yes"); $0.show("b"); $0.show("a", said: ["yes", "yes"]); $0.model.giveBack("why") }, "", []),
      ("given back, the chat drawn again", { $0.model.say("yes"); $0.model.giveBack("why"); $0.show("a", said: ["yes"]) }, "yes", []),
      ("given back, and there after all", { $0.model.say("yes"); $0.model.giveBack("why"); $0.show("a", said: ["yes", "yes"]) }, "", []),
      ("the older line gone from sight since", { bench in
        bench.model.say("yes")
        bench.show("a")
        bench.show("a", said: ["yes"])
        bench.model.giveBack("why")
      }, "", []),
    ]
    for way in ways {
      let bench = Bench()
      bench.show("a", said: ["yes"])
      way.walk(bench)
      #expect(bench.model.draft == way.box && bench.model.sending + bench.model.sentElsewhere == way.way, "\(way.name)")
    }
    // Said elsewhere, and told again with their line here already: gone from the way with the next drawing.
    let bench = Bench()
    bench.show("a", said: ["yes", "and tea"])
    bench.taken("a", "yes")
    bench.show("a", said: ["yes", "and tea"])
    #expect(bench.model.sending.isEmpty)
    // Sent before any chat was shown: what this one had is not known, so its line is no arrival, but KOS's word is.
    for taken in [false, true] {
      let model = ChatModel()
      model.say("yes")
      if taken { model.status(taken: true, story: nil, error: nil, said: "yes", conversation: "a") }
      model.show(conversation: "a", title: "T", lines: [.you("yes", files: [])], takesChat: true)
      model.giveBack("why")
      #expect(model.draft == (taken ? "" : "yes") && model.sending.isEmpty)
    }
  }

  /// A chat drops an older line with the same words as the new one lands: a long one trimmed, or one compacted.
  @Test func aNewLineIsKnownByItsTimeAsAnOlderOneGoes() {
    let trimmed: [(String, Double)] = [("and tea", 2), ("yes", 9)], compacted: [(String, Double)] = [("yes", 9)]
    for (way, now) in ["trimmed": trimmed, "compacted": compacted] {
      let model = ChatModel()
      let before: [(String, Double)] = [("yes", 1), ("and tea", 2)]
      show(model, before)
      model.say("yes")
      model.status(taken: true, story: nil, error: nil, said: "yes", conversation: "a")
      show(model, before)
      #expect(model.sending == ["yes"] && model.working, "\(way)")
      show(model, now)
      #expect(model.sending.isEmpty && !model.working, "\(way)")
      // Older ones back in sight, the latest gone, are no arrival.
      model.say("yes")
      show(model, [("yes", 0.5)] + before)
      #expect(model.sending == ["yes"], "\(way)")
    }
  }

  /// The line back, KOS tells the running turn's words again: they are not the same words lost with the line.
  @Test func theRunningTurnsWordsToldAgainSettleNoOther() throws {
    for givenBack in [true, false] {
      let model = ChatModel()
      show(model, [("yes", 5)], answered: false)
      model.say("yes")
      if givenBack { model.giveBack("why") }
      show(model, [("yes", 5)], answered: false)
      try tell(model, since: 4000)
      #expect(model.working)
      if !givenBack { model.giveBack("why") }
      #expect(model.draft == "yes" && model.sending.isEmpty)
      // A turn begun after that line is on another, which may be this one.
      try tell(model, since: 6000)
      #expect(model.draft.isEmpty && model.sending == ["yes"])
    }
  }

  /// The end of the turn on the first "yes" is no word of the second, which came back to the box.
  @Test func aTurnsEndTakesNoOtherOutOfTheBox() {
    let model = ChatModel()
    show(model, [("yes", 5)], answered: false)
    model.say("yes")
    model.giveBack("why")
    model.status(taken: false, story: .some(nil), error: nil, said: "yes", conversation: "a")
    #expect(model.draft == "yes" && model.sending.isEmpty)
    show(model, [("yes", 5)])
    #expect(model.draft == "yes" && !model.working)
  }

  /// The turn on words the chat has already fails: one said meanwhile is KOS's to run still.
  @Test func aFailedTurnGivesBackNoOtherOnItsWay() {
    let model = ChatModel()
    show(model, [("yes", 5)], answered: false)
    model.say("and the lawn")
    model.status(taken: true, story: nil, error: nil, said: "and the lawn", conversation: "a")
    model.status(taken: false, story: .some(nil), error: "The model failed.", said: "yes", conversation: "a")
    #expect(model.draft.isEmpty && model.sending == ["and the lawn"] && model.working && model.error == "The model failed.")
    // One that names no words gives back all that was on its way.
    model.status(taken: false, story: .some(nil), error: "why", conversation: "a")
    #expect(model.draft == "and the lawn" && model.sending.isEmpty && !model.working)
  }

  /// Off the wire, as KOS says it.
  private func tell(_ model: ChatModel, since: Int) throws {
    let params = #"{"chat":"a","conversation":"a","said":"yes","taken":true,"command":false,"held":false,"since":\#(since)}"#
    guard case .call(let call) = try Inbound.decode(Data(#"{"t":"call","id":1,"method":"chat.status","params":\#(params)}"#.utf8)) else {
      throw DeviceError.badRequest("not a call")
    }
    try ChatCalls.draw(call, as: .status, into: model)
  }

  private func show(_ model: ChatModel, _ said: [(String, Double)], answered: Bool = true) {
    model.show(
      conversation: "a", title: "T", lines: said.map { ChatModel.Line.you($0.0, files: []) } + (answered ? [.kos("Done.")] : []),
      times: said.map { Date(timeIntervalSince1970: $0.1) }, takesChat: true)
  }
}
