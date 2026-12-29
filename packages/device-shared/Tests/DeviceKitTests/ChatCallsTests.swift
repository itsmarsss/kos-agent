import DeviceCore
import Foundation
import Testing

@testable import DeviceKit

/// The chat calls a KOS makes, drawn into the model one way for every device: what the Mac's window drew, the phone draws.
@MainActor
@Suite("Chat calls drawn")
struct ChatCallsTests {
  private func call(_ method: String, _ params: String) throws -> (Call, ChatMethod) {
    let json = #"{"t":"call","id":3,"method":""# + method + #"","params":"# + params + "}"
    guard case .call(let call) = try Inbound.decode(Data(json.utf8)), let known = ChatMethod(rawValue: method) else {
      throw DeviceError.badRequest("not a chat call")
    }
    return (call, known)
  }

  private func draw(_ model: ChatModel, _ method: String, _ params: String) throws -> ChatCalls.Heard {
    let (c, m) = try call(method, params)
    return try ChatCalls.draw(c, as: m, into: model)
  }

  @Test func eachLineKeepsWhenItWasSaidAndTheThreadMarksTheDaysAndPauses() throws {
    let model = ChatModel()
    let t = 1_795_000_000_000.0
    let params = """
      {"chat":"c","title":"T","messages":[{"role":"you","text":"then"},{"role":"kos","text":"ok"},\
      {"role":"you","text":"now","at":\(t)},{"role":"steps","steps":[{"summary":"Look"}]},{"role":"kos","text":"done","at":\(t + 60_000)},\
      {"role":"note","text":"Approved #4","at":\(t + 20 * 60_000)}]}
      """
    try draw(model, "chat.show", params)
    let at = { (ms: Double) in Date(timeIntervalSince1970: ms / 1000) }
    #expect(model.times == [nil, nil, at(t), nil, at(t + 60_000), at(t + 20 * 60_000)])
    // The old lines carry no time and no line over them; the first with a time is under its day, the note after a pause.
    #expect(model.items.map(\.id) == ["l0", "l1", "m2", "l2", "l3", "l4", "m5", "l5"])
    #expect(model.items.contains(.line(2, .you("now", files: []), at(t), named: nil)))
    model.reset()
    #expect(model.times.isEmpty)
  }

  @Test func theChatShownIsDrawnAndSaysSo() throws {
    let model = ChatModel()
    model.silent = true
    let heard = try draw(model, "chat.show", #"{"chat":"phone:owner","title":"Groceries","messages":[{"role":"you","text":"milk?"},{"role":"steps","steps":[{"summary":"Read the list","failed":true}]},{"role":"kos","text":"Yes, **two**."},{"role":"later","text":"?"}],"pictures":{"4":"QUJD"}}"#)
    #expect(heard == .shown)
    #expect(!model.silent)
    #expect(model.conversation == "phone:owner")
    #expect(model.title == "Groceries")
    #expect(model.lines == [.you("milk?", files: []), .steps([.init(summary: "Read the list", end: .failed)]), .kos("Yes, **two**.")])
    #expect(model.pictures[4] == Data("ABC".utf8))
  }

  /// A chat shown as running is not idle before a word of its turn is told, and is again once the turn says it is done.
  @Test func aChatShownAsRunningIsWorkingUntilItsTurnEnds() throws {
    let model = ChatModel()
    try draw(model, "chat.show", #"{"chat":"c1","title":"New chat","messages":[],"running":true}"#)
    #expect(model.working && !model.blank)
    // A command answered meanwhile ends nothing.
    try draw(model, "chat.show", #"{"chat":"c1","title":"New chat","messages":[],"running":true,"notice":{"text":"On the large model.","said":"/model large"}}"#)
    #expect(model.working)
    try draw(model, "chat.status", #"{"chat":"c1","story":null}"#)
    #expect(!model.working)
    // Left out: not known to run.
    try draw(model, "chat.show", #"{"chat":"c2","title":"New chat","messages":[]}"#)
    #expect(!model.working && model.blank)
  }

  @Test func picturesWhoseKeysReadAsOneNumberKeepOneRatherThanTrap() throws {
    let model = ChatModel()
    try draw(model, "chat.show", #"{"chat":"c1","title":"Chat","messages":[],"pictures":{"4":"QUJD","04":"QUJD","x":"QUJD"}}"#)
    #expect(Array(model.pictures.keys) == [4])
  }

  @Test func aStatusTellsTheTurnAndAStepsPictureAlone() throws {
    let model = ChatModel()
    try draw(model, "chat.show", #"{"chat":"c1","title":"Chat","messages":[]}"#)
    model.say("plan my week")
    #expect(try draw(model, "chat.status", #"{"chat":"c1","said":"plan my week","taken":true}"#) == .status)
    #expect(model.working)
    try draw(model, "chat.status", #"{"chat":"c1","said":"plan my week","story":"› Read the calendar","waiting":"approval","held":false}"#)
    #expect(model.story == "› Read the calendar")
    #expect(model.waiting == .approval)
    #expect(try draw(model, "chat.status", #"{"chat":"c1","said":"plan my week","frame":{"id":9,"image":"QUJD"}}"#) == .status)
    #expect(model.liveFrames == [9])
    // Done: the story closes; the chat shown next has the answer.
    try draw(model, "chat.status", #"{"chat":"c1","said":"plan my week","story":null}"#)
    #expect(model.stories.isEmpty)
  }

  @Test func anAskAndItsSettlingComeAndGo() throws {
    let model = ChatModel()
    try draw(model, "chat.show", #"{"chat":"c1","title":"Chat","messages":[]}"#)
    try draw(model, "chat.ask", #"{"chat":"c1","approval":{"id":"12","tool":"shell.run","args":"{\"cmd\":\"ls\"}","mechanics":"run ls","why":"to list the files","always":"Always for ls","expiresAt":1800000000000}}"#)
    let ask = try #require(model.asks.first)
    #expect(ask.tool == "shell.run")
    #expect(ask.mechanics == "run ls")
    #expect(ask.why == "to list the files")
    #expect(ask.always == "Always for ls")
    #expect(ask.expires == Date(timeIntervalSince1970: 1_800_000_000))
    // An ask made in another chat than the one shown is not this one's.
    try draw(model, "chat.ask", #"{"chat":"c2","approval":{"id":"13","tool":"fs.write"}}"#)
    #expect(model.asks.map(\.id) == ["12"])
    try draw(model, "chat.settled", #"{"approval":"12","outcome":"approved"}"#)
    #expect(model.asks.isEmpty)
  }

  @Test func anAskComesLaidOutAsTheCardDrawsIt() throws {
    let model = ChatModel()
    try draw(model, "chat.show", #"{"chat":"c1","title":"Chat","messages":[]}"#)
    try draw(
      model, "chat.ask",
      #"{"chat":"c1","approval":{"id":"14","tool":"browser.act","title":"Act on the page","said":"Zoom out to see the table","steps":[[{"text":"Press "},{"key":"⌘−"},{"text":" 4 times, then "},{"key":"⌘Home"}]],"place":"In your Chrome on docs.google.com","risk":"Clicks, types or fills on the page","always":"Always allow on docs.google.com","alwaysTip":"Undo it in Settings, Permissions.","alwaysNote":"Secrets always ask","asker":"Docs"}}"#)
    let ask = try #require(model.asks.first)
    #expect(ask.heading == "Act on the page" && ask.said == "Zoom out to see the table")
    #expect(ask.stepLines == [[.text("Press "), .key("⌘−"), .text(" 4 times, then "), .key("⌘Home")]])
    #expect(ask.place == "In your Chrome on docs.google.com" && !ask.tooLong)
    #expect(ask.risk == "Clicks, types or fills on the page" && ask.asker == "Docs")
    #expect(ask.alwaysTip == "Undo it in Settings, Permissions." && ask.alwaysNote == "Secrets always ask")
  }

  @Test func anAskSaysWhyInASentenceAndKeepsTheReasonForDetails() throws {
    let model = ChatModel()
    try draw(model, "chat.show", #"{"chat":"c1","title":"Chat","messages":[]}"#)
    try draw(
      model, "chat.ask",
      #"{"chat":"c1","approval":{"id":"16","tool":"browser.act","title":"Click the button “Create key”","place":"In your Chrome on platform.claude.com","risk":"Clicks, types or fills on the page","notice":"KOS read this page's text, so it asks before clicking, even in Auto.","warns":true,"detail":"Clicks, types or fills on the page, in your Chrome. After reading: a page on platform.claude.com","asker":"test"}}"#)
    let ask = try #require(model.asks.first)
    #expect(ask.notice == "KOS read this page's text, so it asks before clicking, even in Auto." && ask.warns)
    #expect(ask.detail == "Clicks, types or fills on the page, in your Chrome. After reading: a page on platform.claude.com")
    #expect(ask.warning == ask.notice && ask.always == nil && ask.stepLines.isEmpty)
  }

  @Test func anOlderHostsAskWarnsInItsRiskOrReason() throws {
    let risk = ChatModel.Ask(id: "1", tool: "browser.act", risk: "Clicks, types or fills on the page", reason: "on shop.example")
    #expect(risk.warning == "Clicks, types or fills on the page" && risk.notice == nil && risk.detail == nil && !risk.warns)
    let reason = ChatModel.Ask(id: "2", tool: "browser.act", reason: "clicks, types or fills on the page, in your Chrome")
    #expect(reason.warning == "Clicks, types or fills on the page")
    #expect(ChatModel.Ask(id: "3", tool: "browser.act", reason: "risky tool").warning == nil)
  }

  @Test func anAskTooLongToSendComesWithNothingToApprove() throws {
    let model = ChatModel()
    try draw(model, "chat.show", #"{"chat":"c1","title":"Chat","messages":[]}"#)
    try draw(model, "chat.ask", #"{"chat":"c1","approval":{"id":"15","tool":"computer.act","title":"Use your Mac","said":"Paste it","tooLong":true}}"#)
    let ask = try #require(model.asks.first)
    #expect(ask.tooLong && ask.args == nil && ask.stepLines.isEmpty && ask.said == "Paste it")
  }

  @Test func aKeyApprovesOnlyAnAskKOSSaysItMay() throws {
    let model = ChatModel()
    model.show(conversation: "c1", title: "", lines: [])
    for (id, barred) in [("1", #","barred":null"#), ("2", #","barred":{"reason":"deletes a file","category":"deletes"}"#), ("3", "")] {
      try draw(model, "chat.ask", #"{"chat":"c1","approval":{"id":"\#(id)","tool":"files.write"\#(barred)}}"#)
    }
    #expect(model.asks.map(\.keyApproves) == [true, false, false])
  }

  /// KOS judges a key's yes again and may refuse it: the ask comes back with why, for its button.
  @Test func anAskWhoseKeysYesWasRefusedComesBack() throws {
    let model = ChatModel()
    var decided: [Bool] = []
    model.decide = { _, _, _, _, keyed, _ in decided.append(keyed) }
    model.show(conversation: "c1", title: "", lines: [])
    try draw(model, "chat.ask", #"{"chat":"c1","approval":{"id":"9","tool":"files.write","barred":null}}"#)
    model.answer("9", approved: true, keyed: true, from: .card)
    #expect(model.asks.isEmpty)
    try draw(model, "chat.show", #"{"conversation":"c1","title":"","messages":[],"notice":{"text":"It was not approved from a key: it replaces a file that is there."}}"#)
    try draw(model, "chat.ask", #"{"chat":"c1","approval":{"id":"9","tool":"files.write","barred":{"reason":"replaces a file that is there","category":"deletes"}}}"#)
    #expect(model.asks.map(\.id) == ["9"] && !model.asks[0].keyApproves)
    #expect(model.notices.contains { $0.text.contains("not approved from a key") })
    model.answer("9", approved: true, keyed: true, from: .card)
    #expect(decided == [true] && model.asks.count == 1)
    model.answer("9", approved: true, from: .card)
    #expect(decided == [true, false])
  }

  @Test func anAskIsOpenedBeforeAYesUnlessKOSSaysTheWholeOfIt() throws {
    let model = ChatModel()
    try draw(model, "chat.show", #"{"chat":"c1","title":"Chat","messages":[]}"#)
    try draw(model, "chat.ask", #"{"chat":"c1","approval":{"id":"17","tool":"shell.run","title":"Run outside the sandbox: docker ps","openFirst":true}}"#)
    try draw(model, "chat.ask", #"{"chat":"c1","approval":{"id":"18","tool":"shell.run","title":"Run: git status","whole":["Run: git status","In projects/kos"],"openFirst":true}}"#)
    try draw(model, "chat.ask", #"{"chat":"c1","approval":{"id":"20","tool":"shell.run","title":"Run: make"}}"#)
    #expect(model.asks.map(\.opensToApprove) == [true, false, true])
    #expect(model.asks[1].whole == ["Run: git status", "In projects/kos"])
    let code = ChatModel.Ask(id: "19", tool: "secrets.fill", secret: .init(handle: "code", label: "One-time code", fields: [], code: true))
    #expect(code.opensToApprove)
  }

  @Test func theChatsComeWithWhereEachLives() throws {
    let model = ChatModel()
    try draw(model, "chat.chats", #"{"current":"c1","chats":[{"id":"c1","title":"KOS","updatedAt":1800000000000,"place":{"kind":"kos"}},{"id":"c2","title":"Beds","updatedAt":1700000000000,"place":{"kind":"project","name":"Garden"}},{"id":"c3","title":"Scout","updatedAt":1600000000000,"place":{"kind":"blob","name":"scout"}},{"id":"c4","title":"Old","updatedAt":1500000000000}]}"#)
    #expect(model.chats.map(\.place) == [.kos, .project("Garden"), .blob("scout"), nil])
    #expect(model.chats.first?.updated == Date(timeIntervalSince1970: 1_800_000_000))
  }

  @Test func theModelsAndMentionsAreKept() throws {
    let model = ChatModel()
    try draw(model, "chat.models", #"{"current":"gpt-5.5","choices":["gpt-5.5","gpt-5.4-mini"]}"#)
    #expect(model.models == .init(current: "gpt-5.5", choices: ["gpt-5.5", "gpt-5.4-mini"]))
    #expect(model.models?.label("gpt-5.5") == "gpt-5.5")
    // On the chat engine: "" is the default, and each choice has the engine's name.
    try draw(model, "chat.models", #"{"current":"","choices":["","large"],"labels":{"":"Default: Large","large":"Large"}}"#)
    #expect(model.models?.label(model.models?.current ?? "-") == "Default: Large")
    #expect(model.models?.offered == true)
    try draw(model, "chat.mentions", #"{"q":"gar","mentions":[{"kind":"project","id":"garden","label":"Garden"}]}"#)
    #expect(model.mentions == [.init(kind: "project", id: "garden", label: "Garden")])
  }

  @Test func paramsThatDoNotReadAreABadRequest() throws {
    let model = ChatModel()
    #expect(throws: DeviceError.self) { try draw(model, "chat.show", #"{"title":4}"#) }
  }

  /// A reply as it arrives, in the pieces KOS sends: what the window keeps of it, counted in code points, and what follows.
  @Test func aReplyGrowsByThePiecesKOSSends() throws {
    let model = ChatModel()
    try draw(model, "chat.show", #"{"chat":"c","title":"T","messages":[]}"#)
    model.say("a story")
    try draw(model, "chat.status", #"{"chat":"c","held":false,"said":"a story","taken":true,"command":false}"#)
    #expect(model.foot == "Thinking")
    try draw(model, "chat.status", #"{"chat":"c","held":false,"said":"a story","story":"Once \ud83d\udc68\u200d\ud83d\udc67"}"#)
    #expect(model.foot == "Working")
    try draw(model, "chat.status", #"{"chat":"c","held":false,"said":"a story","keep":8,"more":" upon"}"#)
    #expect(model.stories.map(\.text) == ["Once \u{1F468}\u{200D}\u{1F467} upon"])
    try draw(model, "chat.status", #"{"chat":"c","held":false,"said":"a story","keep":4,"more":" a time"}"#)
    #expect(model.stories.map(\.text) == ["Once a time"])
    // A piece of a story this window does not have, or of another chat's, draws nothing.
    try draw(model, "chat.status", #"{"chat":"c","held":false,"said":"a story","keep":90,"more":"?"}"#)
    try draw(model, "chat.status", #"{"chat":"other","held":false,"said":"a story","keep":4,"more":"?"}"#)
    #expect(model.stories.map(\.text) == ["Once a time"])
    // The finished chat takes its place: the words are there once.
    try draw(model, "chat.show", #"{"chat":"c","title":"T","messages":[{"role":"you","text":"a story"},{"role":"kos","text":"Once a time."}]}"#)
    #expect(model.stories.isEmpty && !model.working && model.foot == nil)
    #expect(model.items.map(\.id) == ["l0", "l1"])
  }

  /// Answered with more words waiting behind: the live reply still goes as the finished one comes, and what waits stays.
  @Test func aBlobAskedByNameIsDrawnUnderItAndOnlyOnce() throws {
    let model = ChatModel()
    try draw(model, "chat.show", #"{"chat":"c","title":"T","messages":[{"role":"you","text":"hi"},{"role":"kos","text":"Hello."}]}"#)
    model.say("@scout what is new")
    try draw(model, "chat.status", #"{"chat":"c","said":"@scout what is new","taken":true,"command":false}"#)
    try draw(model, "chat.status", #"{"chat":"c","said":"@scout what is new","from":"Scout","story":"Two things"}"#)
    try draw(model, "chat.status", #"{"chat":"c","said":"@scout what is new","from":"Scout","keep":10,"more":" are."}"#)
    #expect(model.stories.map(\.from) == ["Scout"])
    #expect(model.stories.map(\.text) == ["Two things are."])
    try draw(model, "chat.show", #"{"chat":"c","title":"T","messages":[{"role":"you","text":"hi"},{"role":"kos","text":"Hello."}],"notice":{"text":"Two things are new.","from":"Scout","said":"@scout what is new"}}"#)
    #expect(model.stories.isEmpty)
    #expect(model.notices.map(\.from) == ["Scout"])
    // Its words never come to this chat, and nothing is owed on them.
    #expect(!model.working)
    try draw(model, "chat.show", #"{"chat":"c","title":"T","messages":[{"role":"you","text":"hi"},{"role":"kos","text":"Hello."}]}"#)
    #expect(!model.working)
  }

  @Test func wordsStillWaitingKeepTheFootWhenTheTurnAheadEnds() throws {
    let model = ChatModel()
    try draw(model, "chat.show", #"{"chat":"c","title":"T","messages":[]}"#)
    try draw(model, "chat.status", #"{"chat":"c","said":"one","taken":true}"#)
    try draw(model, "chat.status", #"{"chat":"c","said":"two","taken":true}"#)
    try draw(model, "chat.show", #"{"chat":"c","title":"T","messages":[{"role":"you","text":"one"},{"role":"kos","text":"Done."}]}"#)
    try draw(model, "chat.status", #"{"chat":"c","said":"one","story":null}"#)
    #expect(model.working)
  }

  @Test func aFinishedReplyIsDrawnOnceWithWordsWaitingBehindIt() throws {
    let model = ChatModel()
    try draw(model, "chat.show", #"{"chat":"c","title":"T","messages":[]}"#)
    model.say("a story")
    try draw(model, "chat.status", #"{"chat":"c","held":false,"said":"a story","story":"Once"}"#)
    model.say("and another")
    try draw(model, "chat.status", #"{"chat":"c","held":false,"said":"and another","story":"Waiting."}"#)
    try draw(model, "chat.show", #"{"chat":"c","title":"T","messages":[{"role":"you","text":"a story"},{"role":"kos","text":"Once."}]}"#)
    #expect(model.stories.map(\.said) == ["and another"])
    #expect(model.working)
    // Another chat: nothing of this one's turn goes with it.
    try draw(model, "chat.show", #"{"chat":"d","title":"D","messages":[{"role":"you","text":"hm"}]}"#)
    #expect(model.stories.isEmpty && !model.working)
  }

  // MARK: The chat words are for

  private func show(_ model: ChatModel, _ chat: String?, _ more: String = "") throws {
    let id = chat.map { "\"\($0)\"" } ?? "null"
    try draw(model, "chat.show", #"{"chat":\#(id),"title":"T","messages":[],"takesChat":true\#(more)}"#)
  }

  @Test func wordsNameTheChatTheyWereSaidIn() throws {
    let model = ChatModel()
    var sent: [String] = []
    model.send = { [weak model] words, _, _, _ in sent.append("\(words): \(model?.target.map { "\($0)" } ?? "unsaid")") }
    model.say("before any chat is shown")
    try draw(model, "chat.show", #"{"chat":"c","title":"T","messages":[]}"#)
    model.say("to an older KOS")
    try show(model, nil)
    model.say("the first")
    try show(model, "c")
    model.say("hello")
    model.say("/new")
    model.say("plan the trip")
    #expect(sent == [
      "before any chat is shown: unsaid", "to an older KOS: unsaid", "the first: new", #"hello: chat("c")"#, #"/new: chat("c")"#, "plan the trip: new",
    ])
    // The chat left is drawn again before the new one is: still for the new one, and on their way to it once it is shown.
    try show(model, "c")
    #expect(model.target == .new)
    try show(model, "d", #","notice":{"text":"Started","said":"/new"}"#)
    #expect(model.target == .chat("d") && model.sending == ["plan the trip"] && model.working)
    // A /new that made none: the chat shown again.
    model.say("/new")
    #expect(model.target == .new)
    try draw(model, "chat.status", #"{"chat":"d","said":"/new","story":null,"error":"KOS is paused."}"#)
    #expect(model.target == .chat("d"))
    model.reset()
    #expect(model.target == nil)
  }

  /// Words KOS gives back once their chat was left wait in its box, marked as they were.
  @Test func wordsForAChatSinceLeftComeBackToIt() throws {
    let model = ChatModel()
    try show(model, "c")
    model.say("typed")
    model.sayHeard("heard", byHand: true)
    try show(model, "d")
    model.draft = "Mine"
    #expect(model.unsettled == ["typed", "heard"] && model.sending.isEmpty)
    try draw(model, "chat.status", #"{"chat":"c","said":"heard","error":"That file did not arrive whole."}"#)
    #expect(model.error == "That file did not arrive whole. Kept in T." && model.draft == "Mine" && !model.draftHeard)
    #expect(model.unsettled == ["typed"])
    try show(model, "c")
    #expect(model.draft == "heard" && model.draftHeard && !model.draftTyped)
  }

  /// Their chat deleted, KOS shows another and then gives them back: in sight, taken or not, with what waited in the
  /// box of the one gone.
  @Test func wordsForAChatThatIsGoneComeBackInSight() throws {
    for taken in [false, true] {
      let model = ChatModel()
      try show(model, "c")
      model.say("typed")
      model.draft = "half a thought"
      if taken { try draw(model, "chat.status", #"{"chat":"c","said":"typed","taken":true}"#) }
      try show(model, taken ? "d" : nil)
      try draw(model, "chat.status", #"{"chat":"c","said":"typed","error":"Not here.","gone":true}"#)
      #expect(model.error == "Not here." && model.draft == "typed\nhalf a thought" && model.unsettled.isEmpty && !model.working && !model.draftHeard)
      try show(model, "c")
      #expect(model.draft == (taken ? "" : "typed\nhalf a thought"))
    }
    // Deleted with only a draft in it: the chat shown in its place says so.
    let left = ChatModel()
    try show(left, "c")
    left.draft = "half a thought"
    try show(left, "d", #","gone":"c""#)
    #expect(left.draft == "half a thought" && !left.draftHeard)
    try show(left, "c")
    #expect(left.draft.isEmpty)
    // One never made: a New chat that failed. A command is not given back, and Stop's words are their chat's.
    let model = ChatModel()
    try show(model, "c")
    model.say("/new")
    model.sayHeard("plan the trip")
    try draw(model, "chat.status", #"{"chat":null,"said":"plan the trip","error":"Not here.","gone":true}"#)
    #expect(model.draft == "plan the trip" && model.draftHeard && model.target == .chat("c"))
    try draw(model, "chat.status", #"{"chat":"x","said":"/rename Herbs","error":"Not here.","gone":true}"#)
    #expect(model.draft == "plan the trip")
  }

  /// Taken, they are the chat's: a failure there gives nothing back twice, and a Stop before they were read does.
  @Test func wordsTakenInAChatSinceLeftAreItsOwn() throws {
    let model = ChatModel()
    try show(model, "c")
    model.say("one")
    model.say("two")
    try draw(model, "chat.status", #"{"chat":"c","said":"one","taken":true}"#)
    try show(model, "d")
    try draw(model, "chat.status", #"{"chat":"c","said":"two","taken":true}"#)
    #expect(model.unsettled.isEmpty)
    try draw(model, "chat.status", #"{"chat":"c","said":"one","story":null,"error":"KOS hit an error."}"#)
    #expect(model.error == nil && model.draft.isEmpty)
    try draw(model, "chat.status", #"{"chat":"c","said":"two","error":"Stopped before KOS read it.","unread":"two"}"#)
    try show(model, "c")
    #expect(model.draft == "two" && !model.draftHeard)
  }

  /// KOS says words given back again until it hears that they are: they come once, known here or not.
  @Test func wordsGivenBackTwiceComeOnce() throws {
    let model = ChatModel()
    try show(model, "c")
    model.say("one")
    for status in [
      #"{"chat":"c","said":"one","error":"why","unread":"one","back":"1"}"#,
      #"{"chat":"c","said":"two","error":"why","unread":"two","back":"2"}"#,
      #"{"chat":"z","said":"three","error":"why","gone":true,"back":"3"}"#,
      #"{"chat":"c","said":"four","error":"why","back":"4"}"#,
    ] {
      for _ in 0..<2 { try draw(model, "chat.status", status) }
    }
    #expect(model.draft == "one\ntwo\nthree\nfour")
  }

  /// A KOS the window does not show keeps what it gives back; the rest of what it says is let go.
  @Test func aKOSNotShownKeepsTheWordsItGivesBack() throws {
    let (back, status) = try call("chat.status", #"{"chat":"c","said":"one","error":"why","unread":"one","back":"b"}"#)
    #expect(throws: DeviceError(.noPanel, "No window here shows this KOS.")) { try ChatCalls.unshown(back, as: status) }
    for (method, params) in [("chat.status", #"{"chat":"c","said":"one","error":"why"}"#), ("chat.status", #"{"chat":"c","story":"› Look"}"#), ("chat.settled", #"{"approval":"4"}"#)] {
      let (other, known) = try call(method, params)
      try ChatCalls.unshown(other, as: known)
    }
  }

  @Test func whyThenWhereReadsAsTwoSentences() {
    for (why, said) in [("Stopped", "Stopped."), ("Stopped.", "Stopped."), ("Is that KOS?", "Is that KOS?")] {
      #expect(VoiceWords.moved("Herbs", why: why) == "\(said) Kept in Herbs.")
    }
  }

  /// The line drops with words for a chat since left still on their way: they wait in its box.
  @Test func wordsNeverTakenWaitInTheirOwnChat() throws {
    let model = ChatModel()
    try show(model, "c")
    model.say("one")
    try show(model, "d")
    model.giveBack()
    #expect(model.draft.isEmpty && model.unsettled.isEmpty)
    try show(model, "c")
    #expect(model.draft == "one")
  }

  @Test func outsideTextIsTheShownChatsAsKOSLastSaidIt() throws {
    let model = ChatModel()
    try draw(model, "chat.show", #"{"chat":"c","title":"T","messages":[],"outside":true}"#)
    #expect(model.outside)
    try draw(model, "chat.status", #"{"chat":"another","held":false}"#)
    #expect(model.outside)
    // Trusted again.
    try draw(model, "chat.status", #"{"chat":"c","held":false}"#)
    #expect(!model.outside)
    try draw(model, "chat.status", #"{"chat":"c","held":false,"outside":true}"#)
    #expect(model.outside)
    try draw(model, "chat.show", #"{"chat":"d","title":"T","messages":[]}"#)
    #expect(!model.outside)
  }
}
