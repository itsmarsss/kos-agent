import AppKit
import DeviceCore
import SwiftUI
import Testing

@testable import DeviceKit
@testable import DeviceUI

/// The chat window's box, pressed and typed in: what a second press lands on, whose Return is whose, and dictating on.
@MainActor
@Suite("Composer")
struct ComposerTests {
  @MainActor
  private final class Box {
    let chat = ChatModel()
    let speech = RenderSpeech()
    let voice: VoiceModel
    let drawn: Drawn
    var sent: [String] = [], modes: [ChatMode] = []

    init(mode: ChatMode = .ask, draft: String = "", opened: ChatView.Opened? = nil, paired: Bool = true, first: (ChatModel) -> Void = { _ in }) {
      voice = VoiceModel(recognizer: speech, sleep: { _ in try? await Task.sleep(nanoseconds: 3_600_000_000_000) })
      chat.paired = paired
      chat.link = .connected
      chat.models(.init(current: "opus", choices: ["opus", "sonnet"], labels: ["opus": "Opus 5.5", "sonnet": "Sonnet 5"]))
      chat.show(conversation: "mac:owner", title: "Q3 review", lines: [.kos("Done.")], mode: mode)
      chat.draft = draft
      first(chat)
      drawn = Drawn(ChatView(model: chat, voice: voice, opened: opened), size: ChatView.size)
      drawn.window.orderFront(nil)
      chat.send = { [unowned self] words, _, _, _ in sent.append(words) }
      chat.setMode = { [unowned self] in modes.append($0) }
      voice.join = { [unowned self] words, duringSession, thenSend in
        chat.join(words, duringSession: duringSession)
        if thenSend { chat.sendDraft() }
      }
      wait()
    }

    func wait(_ time: TimeInterval = 0.1) {
      RunLoop.main.run(until: Date().addingTimeInterval(time))
      drawn.window.contentView?.layoutSubtreeIfNeeded()
    }

    func click(_ point: CGPoint) {
      drawn.click(point)
      wait(0.05)
    }

    /// The middle of what `words` names.
    func middle(_ words: String) throws -> CGPoint {
      let frame = try #require(drawn.element(words)?.frame, "no \(words)")
      return CGPoint(x: frame.midX, y: frame.midY)
    }

    /// Lets the window draw and the main actor's tasks run by turns, until `done`. Turns, not seconds: every other
    /// test of the package is at the same main actor. `done` may press something: once it holds it is not asked again.
    func until(turns: Int = 500, _ done: () -> Bool) async {
      for _ in 0..<turns {
        if done() { return }
        wait(0.02)
        try? await Task.sleep(for: .milliseconds(20))
      }
    }

    func heard(_ words: String) async throws {
      await until { voice.state == .listening }
      try #require(voice.state == .listening)
      speech.heard?(words, false)
      wait()
    }

    /// The keys put in the field, and what reaches it from them: a window that is not the front one's is told no key.
    func keys() throws -> NSTextView {
      if let editor = drawn.window.firstResponder as? NSTextView { return editor }
      drawn.window.makeFirstResponder(try #require(drawn.fields.first { $0.isEditable }, "no field"))
      return try #require(drawn.window.firstResponder as? NSTextView)
    }

    /// Whether the keys are in the box; in a code's masked field.
    var writes: Bool { drawn.fields.contains { $0.isEditable && !($0 is NSSecureTextField) && holds($0) } }
    var typesCode: Bool { drawn.fields.contains { $0 is NSSecureTextField && holds($0) } }
    private func holds(_ field: NSTextField) -> Bool { field.currentEditor().map { $0 === drawn.window.firstResponder } ?? false }

    /// Words selected in the window, with the keys, as the thread's are: SwiftUI has a text view hold a selection. One
    /// put there, as a drag over the thread needs the app's own event loop, which a test does not have.
    func select() -> NSTextView {
      let text = NSTextView(frame: CGRect(x: 0, y: 300, width: 100, height: 40))
      text.string = "Done."
      drawn.window.contentView?.addSubview(text)
      drawn.window.makeFirstResponder(text)
      text.selectAll(nil)
      return text
    }

    /// Whether the box has the keys, by `bring`: done again on each try, as the boxes of tests at the same main actor
    /// share one editor, and another's can take it before this one is looked at.
    func hasKeys(after bring: () -> Void) async -> Bool {
      for _ in 0..<20 {
        drawn.window.makeFirstResponder(nil)
        bring()
        wait()
        if writes { return true }
        try? await Task.sleep(for: .milliseconds(20))
      }
      return false
    }

    func write(_ text: String) throws {
      let keys = try keys()
      keys.insertText(text, replacementRange: keys.selectedRange())
      wait()
    }

    func pressReturn() throws {
      try keys().doCommand(by: #selector(NSResponder.insertNewline(_:)))
      wait()
    }

    func type(_ code: UInt16, _ characters: String, _ flags: NSEvent.ModifierFlags = []) {
      let event = NSEvent.keyEvent(
        with: .keyDown, location: .zero, modifierFlags: flags, timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: drawn.window.windowNumber, context: nil,
        characters: characters, charactersIgnoringModifiers: characters, isARepeat: false, keyCode: code)
      if let event, !drawn.window.performKeyEquivalent(with: event) { drawn.window.sendEvent(event) }
      wait()
    }
  }

  /// The second press of two on the cross, Auto on and nothing running: the plus has come there, and takes it for no
  /// press of its own. Once it has stood a while it does.
  @Test func aSecondPressOnTheCrossDoesNothing() async throws {
    let box = Box(mode: ChatMode(.auto, until: .at(Date().addingTimeInterval(27_600))))
    box.voice.press()
    try await box.heard("make the chart")
    let cross = try box.middle("Stop listening")
    // It came into the plus's place itself, and is pressed once it has stood there.
    await box.until {
      box.click(cross)
      return box.voice.mic == .off
    }
    #expect(box.voice.mic == .off && box.drawn.element("Add") != nil)
    box.click(cross)
    #expect(box.drawn.element("Send clipboard") == nil && box.modes.isEmpty && box.chat.mode.mode == .auto)
    for _ in 0..<10 where box.drawn.element("Send clipboard") == nil {
      box.click(cross)
      await box.until(turns: 50) { box.drawn.element("Send clipboard") != nil }
    }
    #expect(box.drawn.element("Send clipboard") != nil && box.chat.mode.mode == .auto)
  }

  /// The chip only opens the menu: no press on it changes the mode.
  @Test func theChipOpensTheMenu() throws {
    let box = Box(mode: ChatMode(.auto))
    box.click(try box.middle("Model: Opus 5.5, Mode: Auto"))
    #expect(box.modes.isEmpty && box.drawn.element("Sonnet 5") != nil && box.drawn.element("Until off") != nil)
  }

  /// Return with the box's menu open over a "/": the commands are not showing, so none of them is taken.
  @Test func returnTakesNoLineThatIsNotShowing() throws {
    let box = Box(draft: "/", opened: .menu)
    #expect(box.chat.menu != nil && box.drawn.element("new") == nil)
    try box.pressReturn()
    #expect(box.chat.draft == "/" && box.sent.isEmpty)
    // Showing, the line picked is taken.
    let shown = Box(draft: "/")
    try shown.pressReturn()
    #expect(shown.chat.draft != "/" && shown.sent.isEmpty)
  }

  /// The wave, as holding Send, listens for more: it joins what is in the box, and only Send sends it, all of it.
  @Test func dictatingOnJoinsTheBox() async throws {
    let box = Box()
    box.chat.join("Make the chart a bar chart", duringSession: false)
    box.wait()
    #expect(box.drawn.element("Heard, not typed")?.press() == true)
    try await box.heard("and match its colours")
    #expect(box.voice.adding && box.drawn.element("Heard: and match its colours") != nil && box.sent.isEmpty)
    box.voice.finish()
    box.speech.heard?("and match its colours", true)
    box.wait()
    #expect(box.chat.draft == "Make the chart a bar chart and match its colours" && box.chat.draftHeard && box.sent.isEmpty)
    #expect(box.drawn.element("Send")?.press() == true)
    #expect(box.sent == ["Make the chart a bar chart and match its colours"] && box.chat.draft.isEmpty)
  }

  /// A press held on Send is the longer one: it listens, and letting go sends nothing.
  @Test func holdingSendListensAndLettingGoSendsNothing() async throws {
    let box = Box(draft: "Make the chart a bar chart")
    let at = try box.middle("Send"), window = box.drawn.window
    func mouse(_ type: NSEvent.EventType, off: CGFloat = 0) {
      NSEvent.mouseEvent(
        with: type, location: NSPoint(x: at.x - off, y: box.drawn.size.height - at.y), modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime,
        windowNumber: window.windowNumber, context: nil, eventNumber: 1, clickCount: 1, pressure: 1
      ).map(window.sendEvent)
    }
    mouse(.leftMouseDown)
    await box.until { box.voice.adding }
    #expect(box.voice.adding)
    // Held on while the microphone opens, with Send off and on again under the finger: one press all the same.
    try await box.heard("in")
    await box.until(turns: 50) { false }
    // Nor does sliding off it and back make a second.
    mouse(.leftMouseDragged, off: 90)
    await box.until(turns: 5) { false }
    mouse(.leftMouseDragged)
    await box.until(turns: 5) { false }
    mouse(.leftMouseUp)
    await box.until(turns: 10) { false }
    #expect(box.voice.state == .listening)
    try await box.heard("in blue")
    #expect(box.voice.adding && box.sent.isEmpty && box.chat.draft == "Make the chart a bar chart")
    // Send then sends both, once the last words are in.
    #expect(box.drawn.element("Send what I said")?.press() == true)
    box.speech.heard?("in blue", true)
    #expect(box.sent == ["Make the chart a bar chart in blue"])
  }

  /// Keys while words are heard: they are in the box, with what is typed after them, and the box is the owner's.
  @Test func typingTakesWhatIsHeard() async throws {
    let box = Box()
    _ = try box.keys()
    box.voice.press()
    try await box.heard("make the chart")
    #expect(box.drawn.element("Heard: make the chart") != nil)
    for key in ["s", " ", "i"] { try box.write(key) }
    #expect(box.chat.draft == "make the charts i" && box.chat.draftHeard && box.voice.mic == .off && box.sent.isEmpty)
    #expect(box.drawn.element("Heard: make the chart") == nil)
  }

  /// Return held down: the words go once, and the microphone that comes to Send's place is not opened. Dictating, it
  /// is Send's.
  @Test func returnHeldSendsOnceAndOpensNoMicrophone() async throws {
    let box = Box(draft: "Tidy the slide")
    for _ in 0..<6 { try box.pressReturn() }
    #expect(box.sent == ["Tidy the slide"] && box.voice.mic == .off && box.chat.draft.isEmpty)
    box.voice.press()
    try await box.heard("and the notes")
    try box.pressReturn()
    #expect(box.voice.state == .finishing)
  }

  /// Two quick clicks on Auto: the menu grows by Auto's own part, and the second is none of it. Later it is.
  @Test func aDoubleClickOnAutoChoosesNothingElse() async throws {
    // A machine at other work may take longer than a double click does: that try says nothing.
    for _ in 0..<8 {
      let box = Box(opened: .menu)
      let auto = try box.middle("Auto"), first = Date()
      box.click(auto)
      box.click(auto)
      guard Date().timeIntervalSince(first) < 0.4 else { continue }
      #expect(box.chat.mode == ChatMode(.auto))
      await box.until(turns: 40) { false }
      box.click(try box.middle("This task"))
      #expect(box.chat.mode.until == .task)
      return
    }
  }

  /// Two quick clicks on the chip with more models than the window holds: the menu comes over the chip, and the second
  /// click picks none of them. Later one does.
  @Test func aDoubleClickOnTheChipPicksNothing() async throws {
    for _ in 0..<8 {
      let box = Box()
      let names = (1...30).map { "model-\($0)" }
      var picked: [String] = []
      box.chat.chooseModel = { picked.append($0) }
      box.chat.models(.init(current: names[0], choices: names))
      box.wait()
      let chip = try #require(box.drawn.elements.first { $0.words.contains("model-1") }?.frame), at = CGPoint(x: chip.midX, y: chip.midY), first = Date()
      box.click(at)
      box.click(at)
      guard Date().timeIntervalSince(first) < 0.4 else { continue }
      #expect(box.drawn.element("model-2") != nil && picked.isEmpty)
      await box.until(turns: 40) { false }
      box.click(at)
      #expect(picked.count == 1)
      return
    }
  }

  /// Beside a mode of this chat's own, a pick that is for all of them says so.
  @Test func theMenuSaysWhenAPickIsForEveryChat() {
    let box = Box(opened: .menu)
    #expect(box.drawn.element("The model for every chat") == nil && box.drawn.element("This chat's model") != nil)
    box.chat.models(.init(current: "opus", choices: ["opus", "sonnet"]))
    box.wait()
    #expect(box.drawn.element("The model for every chat") != nil)
  }

  /// The keys come back to a box with words in it: the caret is at their end, and the next key writes over none.
  @Test func theCaretComesBackToTheEnd() async throws {
    let box = Box(draft: "Make the chart")
    // The boxes of tests at the same main actor share one editor: a try it was taken from says nothing.
    for _ in 0..<20 {
      box.drawn.window.makeFirstResponder(nil)
      box.wait()
      let keys = try box.keys()
      #expect(keys.string != "Make the chart" || keys.selectedRange().length == 14)
      box.wait()
      guard keys.string == "Make the chart" else { continue }
      #expect(keys.selectedRange() == NSRange(location: 14, length: 0))
      return
    }
  }

  /// Two quick clicks on Stop: the second, where it stood, presses nothing that comes there.
  @Test func aDoubleClickOnStopOnlyStops() async throws {
    let box = Box(draft: "Tidy the slide")
    var stops = 0
    box.chat.stop = { stops += 1 }
    box.chat.say("Restyle the chart")
    box.chat.status(taken: false, story: .some("Working"), error: nil, said: "Restyle the chart", conversation: "mac:owner")
    // Stop has faded in where it stays.
    await box.until(turns: 40) { false }
    let stop = try box.middle("Stop KOS")
    box.click(stop)
    #expect(stops == 1)
    box.chat.show(conversation: "mac:owner", title: "Q3 review", lines: [.kos("Done."), .you("Restyle the chart", files: []), .kos("Stopped.")])
    box.click(stop)
    #expect(stops == 1 && !box.chat.stoppable)
    #expect(box.sent == ["Restyle the chart"] && box.voice.mic == .off && box.chat.draft == "Tidy the slide")
  }

  /// What a mute cut off is shown with what is heard after it, and goes with it. What a Stop kept stays in the box.
  @Test func onlyAMutesWordsGoOn() async throws {
    for muted in [true, false] {
      let box = Box()
      box.chat.hears(by: box.voice)
      box.voice.dropped = { box.chat.keep($0.words, duringSession: $0.duringSession, box: $0.box, why: "Not sent.", byMute: $0.why == .muted && box.voice.mutesToGoOn) }
      box.voice.send = { words, during, byHand in box.chat.sayHeard(words, duringSession: during, byHand: byHand) }
      box.voice.startHandsFree()
      try await box.heard("make the chart")
      if muted {
        box.voice.mute()
        box.voice.unmute()
      } else {
        box.voice.drop()
      }
      await box.until { box.voice.state == .listening && box.voice.words.isEmpty }
      #expect(box.chat.draft == "make the chart" && box.voice.follows == muted)
      box.voice.finish()
      box.speech.heard?("blue", true)
      #expect(box.sent == [muted ? "make the chart blue" : "blue"] && box.chat.draft == (muted ? "" : "make the chart"))
    }
  }

  /// Hands-free's words stand over the owner's own: Return sends nothing they do not see.
  @Test func returnSendsNothingHidden() async throws {
    let box = Box(draft: "Tidy the slide")
    box.voice.startHandsFree()
    try await box.heard("what the room says")
    try box.pressReturn()
    #expect(box.sent.isEmpty && box.chat.draft == "Tidy the slide")
  }

  /// The cross gives the keys back to the box; what stands over the field is there, and can be taken off.
  @Test func theCrossGivesTheKeysBackAndTheQuoteComesOff() async throws {
    let box = Box()
    box.voice.press()
    try await box.heard("make the chart")
    box.drawn.window.makeFirstResponder(nil)
    #expect(box.drawn.element("Stop listening")?.press() == true)
    await box.until { box.drawn.window.firstResponder is NSText }
    #expect(box.drawn.window.firstResponder is NSText)
    box.chat.selected(.init(text: "Revenue by quarter", from: "Keynote"))
    box.wait()
    #expect(box.drawn.element("Leave the selection out")?.press() == true)
    #expect(box.chat.quote == nil)
  }

  /// The box comes in after the window does, this Mac paired only then, or paired again: it has the keys all the same.
  @Test(arguments: [false, true]) func theBoxHasTheKeysOnceThisMacIsPaired(before: Bool) async {
    let box = Box(paired: before)
    #expect(box.drawn.fields.contains { $0.isEditable } == before)
    #expect(await box.hasKeys {
      box.chat.paired = false
      box.wait()
      box.chat.paired = true
    }, "the keys are with \(box.drawn.keysWith)")
  }

  /// KOS slow to show the chat takes the box away, and its answer brings the box back with the keys.
  @Test func theBoxHasTheKeysOnceKOSAnswers() async {
    let box = Box()
    #expect(await box.hasKeys {
      box.chat.silent = true
      box.wait()
      box.chat.silent = false
    }, "the keys are with \(box.drawn.keysWith)")
  }

  /// Closed with the keys in the thread, the window has them in the box when the owner opens it again. Only then: made
  /// key by a press on it, it leaves them where they are, and what is selected stays selected.
  @Test func theBoxHasTheKeysWhenTheWindowIsOpenedAgain() async {
    let box = Box(), window = box.drawn.window
    let text = box.select()
    window.orderOut(nil)
    window.orderFront(nil)
    window.becomeKey()
    box.wait()
    #expect(window.firstResponder === text && text.selectedRange().length > 0, "the keys are with \(box.drawn.keysWith)")
    #expect(await box.hasKeys { box.chat.summon() }, "the keys are with \(box.drawn.keysWith)")
  }

  /// The window opened for a one-time code: the code's own field has the keys, never the box, where the code would be
  /// sent in the clear. As the window is first made, and in one already open with the keys in the box.
  @Test(arguments: [false, true]) func theCodesFieldHasTheKeys(open: Bool) async {
    let box = Box { chat in
      guard !open else { return }
      chat.ask(Self.code)
      chat.summon(to: Self.code.id)
    }
    if open {
      #expect(await box.hasKeys { box.chat.summon() })
      box.chat.ask(Self.code)
      box.wait()
      #expect(!box.typesCode, "it takes the keys from the owner's words")
      box.chat.summon(to: Self.code.id)
    }
    await box.until(turns: 20) { box.typesCode }
    #expect(box.typesCode, "the keys are with \(box.drawn.keysWith)")
    // Half typed, the box coming back or the window opened again takes nothing from it.
    (box.drawn.window.firstResponder as? NSTextView)?.insertText("12", replacementRange: NSRange(location: 0, length: 0))
    box.wait()
    box.chat.silent = true
    box.wait()
    box.chat.silent = false
    box.wait()
    box.chat.summon()
    box.wait()
    #expect(box.typesCode && box.drawn.window.firstResponder.flatMap { ($0 as? NSTextView)?.string.count } == 2, "the keys are with \(box.drawn.keysWith)")
  }

  /// Opened to read an ask before its yes, the card has the keys, and what is typed goes nowhere.
  @Test func anAskToReadHasTheKeys() async {
    let box = Box()
    box.chat.ask(.init(id: "8", tool: "shell.run", openFirst: true))
    #expect(await box.hasKeys { box.chat.summon() })
    box.chat.summon(to: "8")
    box.wait()
    #expect(!(box.drawn.window.firstResponder is NSText), "the keys are with \(box.drawn.keysWith)")
  }

  /// The window opened as to write, a code asked for: Return approves with nothing typed there, words that read as a
  /// code among it, until the owner presses into the field. The button approves at any time.
  @Test(arguments: ["button", "press", "menu bar"]) func wordsForTheChatAreNoCode(by way: String) async throws {
    let box = Box { $0.ask(Self.code) }
    var codes: [String?] = []
    box.chat.decide = { _, _, _, code in codes.append(code) }
    box.chat.summon()
    await box.until(turns: 20) { box.typesCode }
    try #require(box.typesCode, "the keys are with \(box.drawn.keysWith)")
    try box.write("yes please do")
    try box.pressReturn()
    #expect(codes.isEmpty && box.chat.asks.count == 1)
    switch way {
    case "button": #expect(box.drawn.element("Approve")?.press() == true)
    case "press":
      let field = try #require(box.drawn.fields.first { $0 is NSSecureTextField })
      let press = try #require(NSEvent.mouseEvent(
        with: .leftMouseDown, location: field.convert(NSPoint(x: field.bounds.midX, y: field.bounds.midY), to: nil), modifierFlags: [],
        timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: box.drawn.window.windowNumber, context: nil, eventNumber: 1, clickCount: 1, pressure: 1))
      try #require(box.drawn.views(PressWatch.self).first).see(press)
      try box.pressReturn()
    default:
      box.chat.summon(to: Self.code.id)
      box.wait()
      try box.pressReturn()
    }
    box.wait()
    #expect(codes == ["yespleasedo"])
  }

  /// The owner's own answer gives the box the keys. A code's ask that goes by itself gives them to nothing: the rest of
  /// the code would be typed there.
  @Test(arguments: [true, false]) func theKeysAfterAnAsk(answered: Bool) async throws {
    let box = Box { chat in
      chat.ask(Self.code)
      chat.summon(to: Self.code.id)
    }
    await box.until(turns: 20) { box.typesCode }
    try #require(box.typesCode, "the keys are with \(box.drawn.keysWith)")
    try box.write(answered ? "123456" : "123")
    if answered { try box.pressReturn() } else { box.chat.settled(Self.code.id) }
    await box.until(turns: 20) { answered && box.writes }
    #expect(box.chat.asks.isEmpty && box.writes == answered && (answered || !(box.drawn.window.firstResponder is NSText)), "the keys are with \(box.drawn.keysWith)")
  }

  /// The owner in the box, what the window was opened for is over: the box comes back with the keys.
  @Test func theOwnerInTheBoxEndsTheOpening() async throws {
    let box = Box { $0.ask(.init(id: "8", tool: "shell.run", openFirst: true)) }
    box.chat.summon(to: "8")
    box.wait()
    try #require(!box.writes)
    #expect(await box.hasKeys { box.drawn.window.makeFirstResponder(box.drawn.fields.first { $0.isEditable }) })
    #expect(box.chat.keys == .box)
  }

  /// A menu open and the box never have the keys at once: the box come in waits for the menu, and dictating more, which
  /// is the box's, closes it.
  @Test func theBoxAndAMenuNeverBothHaveTheKeys() async {
    let coming = Box(opened: .kos) { chat in
      chat.kosChoices = [.init(id: "a", name: "Home"), .init(id: "b", name: "Work")]
      chat.kosName = "Home"
      chat.silent = true
    }
    #expect(coming.drawn.element("Work") != nil)
    coming.chat.silent = false
    coming.wait()
    #expect(coming.drawn.element("Work") != nil && !coming.writes, "the keys are with \(coming.drawn.keysWith)")
    let dictating = Box(draft: "Make the chart", opened: .plus)
    #expect(dictating.drawn.element("Mention") != nil)
    dictating.voice.add()
    await dictating.until(turns: 40) { dictating.drawn.element("Mention") == nil }
    #expect(dictating.voice.adding && dictating.drawn.element("Mention") == nil)
  }

  /// Opened again over a menu, the menu goes and the box has the keys.
  @Test func openingTheWindowShutsAMenu() async {
    let box = Box(opened: .plus)
    #expect(box.drawn.element("Send clipboard") != nil)
    box.chat.summon()
    await box.until(turns: 40) { box.drawn.element("Send clipboard") == nil }
    #expect(box.drawn.element("Send clipboard") == nil)
  }

  /// KOS answering brings the box back, and words selected in the thread stay selected.
  @Test func theBoxComesBackWithoutTheKeysOfASelection() {
    let box = Box()
    let text = box.select()
    box.chat.silent = true
    box.wait()
    box.chat.silent = false
    box.wait()
    #expect(box.drawn.window.firstResponder === text && text.selectedRange().length > 0, "the keys are with \(box.drawn.keysWith)")
  }

  private static let code = ChatModel.Ask(id: "9", tool: "secrets.fill", secret: .init(handle: "code", label: "One-time code", fields: [], code: true))

  @Test func theKeyDictatesOnAndNeverIntoAnEmptyBox() {
    let box = Box(draft: "Make the chart a bar chart")
    box.type(2, "d", .command)
    #expect(box.voice.adding)
    let empty = Box()
    empty.type(2, "d", .command)
    #expect(empty.voice.mic == .off)
  }
}
