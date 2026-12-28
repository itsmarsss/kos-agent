import Foundation
import Testing

@testable import DeviceCore

@Suite("Voice rules")
struct VoiceRulesTests {
  @Test func whatWasHeardIsNeverLessThanWasHeard() {
    var said = Utterance()
    said.hear("open the", final: false)
    said.hear("open the report", final: false)
    #expect(said.text == "open the report")
    // Empty, or only white space: nothing changes.
    said.hear("", final: false)
    said.hear("  ", final: true)
    #expect(said.text == "open the report")
    // A last result with only the tail is a truncation.
    said.hear("report", final: true)
    #expect(said.text == "open the report")
    // A partial that starts over is a new segment, revised as it grows.
    said.hear("and", final: false)
    said.hear("and close it", final: false)
    #expect(said.text == "open the report and close it")
    said.hear("and close it.", final: true)
    #expect(said.text == "open the report and close it.")
    #expect(Utterance().text.isEmpty)
    #expect(said.segments == 2 && Utterance().segments == 0)
  }

  /// A recognizer started again for the same thing said (a key still held): what the next one hears follows what
  /// the last heard, however short the first was and however long the next.
  @Test func wordsHeardByARecognizerThatEndedStandUnderTheNext() {
    var said = Utterance()
    said.hear("ok", final: true)
    said.close()
    #expect(said.text == "ok" && said.segments == 1)
    said.hear("and open the mail from this morning", final: false)
    #expect(said.text == "ok and open the mail from this morning" && said.segments == 2)
    // Closed with nothing new heard, nothing changes.
    var empty = Utterance()
    empty.close()
    #expect(empty.text.isEmpty && empty.segments == 0)
  }

  @Test func heardWordsSayHowTheyCame() {
    #expect(!Said.typed.spoken && !Said.typed.duringSession)
    #expect(Said.heard(duringSession: false, byHand: true).spoken && !Said.heard(duringSession: false, byHand: true).duringSession)
    #expect(Said.heard(duringSession: true, byHand: false).spoken && Said.heard(duringSession: true, byHand: false).duringSession)
    // Typed words hand a paused device back; heard ones only when a hand was behind them or the pause was the voice's.
    #expect(Said.typed.handsBack && Said.heard(duringSession: true, byHand: true).handsBack)
    #expect(Said.heard(duringSession: true, byHand: false, ownPause: true).handsBack)
    #expect(!Said.heard(duringSession: true, byHand: false).handsBack && !Said.heard(duringSession: false, byHand: false).handsBack)
    // Only what hands-free heard hands back by voice alone: a press of the microphone is a press, with a pointer leaving it.
    #expect(!Said.typed.byVoice && !Said.heard(duringSession: true, byHand: true).byVoice)
    #expect(Said.heard(duringSession: true, byHand: false, ownPause: true).byVoice)
    for drop in [VoiceDrop.working, .stopped, .muted, .away, .tookOver] { #expect(VoiceWords.desk.reason(drop).isEmpty == false) }
  }

  @Test func stopSaidWholeIsTheDevicesStop() {
    for said in ["Stop", "stop.", "Stop it!", "KOS, stop", "hey KOS stop that", "Okay, cancel that please", "halt", "Abort"] {
      #expect(VoiceCommand.isStop(said), "\(said)")
    }
  }

  @Test func wordsThatOnlyHoldAStopAreForKOS() {
    for said in ["", "stop scrolling and open the other one", "do not stop", "cancel my two o'clock", "the bus stop", "kos", "please"] {
      #expect(!VoiceCommand.isStop(said), "\(said)")
    }
  }

  @Test func whatIsHeardIsNeverACommandOfTheChats() {
    #expect(VoiceCommand.plain("/approve") == "approve")
    #expect(VoiceCommand.plain("  // mode auto ") == "mode auto")
    #expect(VoiceCommand.plain("open /etc/hosts") == "open /etc/hosts")
    #expect(VoiceCommand.plain(" / ") == "")
    // Everything KOS trims before it looks for a command goes too: a byte order mark, a no-break space.
    #expect(VoiceCommand.plain("\u{FEFF}/approve") == "approve")
    #expect(VoiceCommand.plain("\u{00A0}\u{FEFF} /halt\u{FEFF} ") == "halt")
  }

  @Test func speakingPausesASessionAtWorkAndHandsItBack() {
    var hold = VoiceHold()
    let paused = hold.began(working: true)
    #expect(paused && hold.holding)
    let handedBack = hold.ended()
    // Handed back once: nothing more to give.
    let again = hold.ended()
    #expect(handedBack && !again)
  }

  @Test func speakingWithNothingAtWorkPausesNothing() {
    var hold = VoiceHold()
    let paused = hold.began(working: false)
    let handedBack = hold.ended()
    #expect(!paused && !handedBack)
  }

  @Test func theOwnersHandMeanwhileKeepsThePause() {
    var hold = VoiceHold()
    _ = hold.began(working: true)
    hold.ownerTookOver()
    let handedBack = hold.ended()
    #expect(!handedBack)
  }

  /// Each key, as (escape, seconds after the first), and whether it was the second of a pair.
  private func pairs(_ keys: [(Bool, TimeInterval)]) -> [Bool] {
    let t = Date(timeIntervalSince1970: 1_800_000_000)
    var escape = DoubleEscape()
    return keys.map { escape.pressed(escape: $0.0, at: t.addingTimeInterval($0.1)) }
  }

  @Test func escapeTwiceWithinASecondStops() {
    // The pair is spent: a third is a first.
    #expect(pairs([(true, 0), (true, 0.6), (true, 0.8)]) == [false, true, false])
  }

  @Test func escapeTwiceSlowlyOrAroundAnotherKeyDoesNot() {
    #expect(pairs([(true, 0), (true, 1.4)]) == [false, false])
    #expect(pairs([(true, 0), (false, 0.2), (true, 0.4)]) == [false, false, false])
  }

  @Test func theTalkKeyIsTheStandardUntilTheOwnerChoosesOrClears() throws {
    #expect(TalkKey.resolve(kept: nil, standardFree: true) == TalkKey.standard)
    // Something else has Control+Space: no key, rather than one that does nothing.
    #expect(TalkKey.resolve(kept: nil, standardFree: false) == nil)
    #expect(TalkKey.resolve(kept: "", standardFree: true) == nil)
    #expect(TalkKey.resolve(kept: "alt+cmd+j", standardFree: false) == KeyCombo(code: 38, modifiers: [.option, .command]))
    #expect(TalkKey.resolve(kept: "not a key", standardFree: true) == nil)
  }

  @Test func aShortcutIsKeptAsItReadsBackAndShownAsAMacWritesIt() throws {
    for combo in [TalkKey.standard, KeyCombo(code: 38, modifiers: [.option, .command]), KeyCombo(code: 96), KeyCombo(code: 123, modifiers: [.control, .shift])] {
      let text = try #require(combo.text)
      let read = try KeyCombo.parse(text)
      #expect(read.code == combo.code && read.modifiers == combo.modifiers, "\(text)")
    }
    #expect(TalkKey.standard.text == "ctrl+space")
    #expect(TalkKey.standard.label == "⌃ Space")
    #expect(KeyCombo(code: 49, modifiers: [.option, .shift]).label == "⌥⇧ Space" && KeyCombo(code: 49).label == "Space")
    #expect(KeyCombo(code: 96, modifiers: .control).label == "⌃F5" && KeyCombo(code: 36, modifiers: .command).label == "⌘↩")
    #expect(KeyCombo(code: 40, modifiers: [.option, .command]).label == "⌥⌘K")
    #expect(KeyCombo(code: 96).label == "F5")
  }

  @Test func aShortcutEveryAppUsesIsNeverTheTalkKey() throws {
    for keys in ["cmd+c", "cmd+v", "cmd+q", "cmd+tab", "cmd+space", "cmd+shift+4", "cmd+opt+escape", "ctrl+cmd+q", "cmd+opt+k"] {
      let combo = try KeyCombo.parse(keys)
      #expect(TalkKey.isCommon(combo), "\(keys)")
      #expect(TalkKey.recorded(code: combo.code, modifiers: combo.modifiers) == .ignore, "\(keys)")
      // One kept by an older build is dropped, not registered.
      #expect(TalkKey.resolve(kept: keys, standardFree: true) == nil, "\(keys)")
    }
    for keys in ["ctrl+space", "alt+cmd+j", "f5", "ctrl+shift+left"] {
      #expect(!TalkKey.isCommon(try KeyCombo.parse(keys)), "\(keys)")
    }
  }

  @Test func aKeyThatStopsKOSIsNeverTheKeyThatListens() throws {
    // Each stop key the owner can set, set now or not: not recorded, not kept, and KOS presses neither.
    for stop in StopKey.allCases {
      guard let combo = stop.combo else { continue }
      #expect(TalkKey.isCommon(combo), "\(stop.label)")
      #expect(TalkKey.recorded(code: combo.code, modifiers: combo.modifiers) == .ignore, "\(stop.label)")
      let kept = try #require(combo.text)
      #expect(TalkKey.resolve(kept: kept, standardFree: true) == nil, "\(stop.label)")
      #expect(OwnKeys.refusal(combo, talk: TalkKey.standard) != nil, "\(stop.label)")
    }
    // The same key with other modifiers is an ordinary choice.
    #expect(!TalkKey.isCommon(KeyCombo(code: 47, modifiers: [.control, .option])))
  }

  /// The chat window's key is ⌥⌘K until the owner chooses, theirs after, and never one that talks, mutes or stops.
  @Test func theChatKeyIsTheOwnersToChoose() throws {
    let free: (String?) -> TalkKey.Binding = { ChatKey.bind(kept: $0, systemHas: { _ in false }, register: { _ in true }) }
    #expect(free(nil) == .init(combo: OwnKeys.chat, held: true))
    #expect(free("alt+cmd+k") == .init(combo: OwnKeys.chat, held: true))
    #expect(free("ctrl+shift+j").combo?.label == "⌃⇧J")
    #expect(free("") == .none && free("not a key") == .none && free("cmd+c") == .none)
    // Taken, it is said, the standard too: the window opens from the menu then.
    let taken = ChatKey.bind(kept: nil, systemHas: { _ in false }, register: { _ in false })
    #expect(taken.combo == OwnKeys.chat && taken.problem == "macOS or another app has it. Pick another.")

    let j = try KeyCombo.parse("alt+cmd+j")
    #expect(ChatKey.recorded(code: 40, modifiers: [.option, .command], talk: TalkKey.standard) == .keep(OwnKeys.chat))
    #expect(ChatKey.recorded(code: 49, modifiers: .control, talk: TalkKey.standard) == .ignore)
    #expect(ChatKey.recorded(code: OwnKeys.mute.code, modifiers: OwnKeys.mute.modifiers, talk: nil) == .ignore)
    #expect(ChatKey.recorded(code: 47, modifiers: [.control, .option, .command], talk: nil) == .ignore)
    #expect(ChatKey.recorded(code: 53, modifiers: [], talk: nil) == .cancel)
    #expect(TalkKey.recorded(code: j.code, modifiers: j.modifiers, chat: j) == .ignore)
    #expect(TalkKey.recorded(code: j.code, modifiers: j.modifiers, chat: OwnKeys.chat) == .keep(j))

    // KOS never presses the one the owner has; the one they gave up is an ordinary key.
    #expect(OwnKeys.refusal(j, chat: j) != nil && OwnKeys.refusal(OwnKeys.chat, chat: j) == nil)
    #expect(OwnKeys.refusal(OwnKeys.chat) != nil && OwnKeys.refusal(OwnKeys.chat, chat: nil) == nil)
  }

  /// The key that mutes also unmutes: KOS never presses it, and it cannot be the one held to talk, or one that stops.
  @Test func theMuteKeyIsTheOwnersAlone() throws {
    #expect(OwnKeys.mute.label == "⌃⌥⌘M")
    #expect(OwnKeys.refusal(OwnKeys.mute) != nil)
    #expect(TalkKey.isCommon(OwnKeys.mute))
    #expect(TalkKey.resolve(kept: try #require(OwnKeys.mute.text), standardFree: true) == nil)
    #expect(!StopKey.allCases.contains { $0.combo == OwnKeys.mute } && OwnKeys.mute != OwnKeys.chat)
    #expect(OwnKeys.refusal(try KeyCombo.parse("cmd+m")) == nil)
  }

  /// Shown, and let past the watch for the owner's hand, only while KOS for Mac really has it.
  @Test func theMuteKeyIsKOSsOnlyWhileItHoldsIt() {
    var asked: [KeyCombo] = []
    let register: (Bool) -> (KeyCombo) -> Bool = { gives in { asked.append($0); return gives } }
    #expect(OwnKeys.bindMute(systemHas: { _ in false }, register: register(true)) == OwnKeys.mute && asked == [OwnKeys.mute])
    #expect(OwnKeys.bindMute(systemHas: { _ in false }, register: register(false)) == nil)
    // A macOS shortcut has it: registering would succeed and never fire, so it is not asked for.
    asked = []
    #expect(OwnKeys.bindMute(systemHas: { $0 == OwnKeys.mute }, register: register(true)) == nil && asked.isEmpty)
  }

  /// One kept from before it was the mute key is not registered, and is not dropped without a word.
  @Test func aTalkKeyKeptAsTheMuteKeySaysSo() throws {
    var asked = 0
    let bound = TalkKey.bind(kept: try #require(OwnKeys.mute.text), systemHas: { _ in false }, register: { _ in asked += 1; return true })
    #expect(bound.combo == OwnKeys.mute && bound.taken && bound.exempt == nil && asked == 0)
    #expect(bound.problem == "It mutes the microphone. Pick another.")
    let other = TalkKey.bind(kept: "alt+cmd+j", systemHas: { _ in false }, register: { _ in false })
    #expect(other.problem == "macOS or another app has it. Pick another.")
    #expect(TalkKey.Binding(combo: TalkKey.standard, held: true).problem == nil && TalkKey.Binding.none.problem == nil)
  }

  /// The owner's own go after what is in the box; what may be the room's a line of its own, ahead of theirs.
  @Test func wordsKeptNeverReplaceWhatIsInTheBox() {
    #expect(HeardBox.append.draft("", adding: "open the rep") == "open the rep")
    #expect(HeardBox.append.draft("open the rep", adding: "and then") == "open the rep and then")
    #expect(HeardBox.append.draft("Notes:\n", adding: "and then") == "Notes:\nand then")
    #expect(HeardBox.ifEmpty.draft(" ", adding: "the room") == "the room")
    #expect(HeardBox.ifEmpty.draft("mine", adding: "the room") == "mine")
    #expect(HeardBox.afterMuted.draft("mine", adding: "the room") == "the room\nmine")
    #expect(HeardBox.afterMuted.draft("the room\nmine", adding: "again", under: "the room") == "the room\nagain\nmine")
    #expect(HeardBox.afterMuted.draft("the room", adding: "again", under: "the room") == "the room\nagain")
    #expect(HeardBox.leave.draft("", adding: "earlier") == "")
    func box(_ why: VoiceDrop, during: Bool, byHand: Bool) -> HeardBox { Unsent(words: "w", why: why, duringSession: during, byHand: byHand).box }
    for why in [VoiceDrop.stopped, .muted, .away] {
      #expect(box(why, during: true, byHand: false) == .afterMuted, "\(why)")
      #expect(box(why, during: true, byHand: true) == .append && box(why, during: false, byHand: false) == .append, "\(why)")
    }
    #expect([true, false].map { box(.interrupted, during: $0, byHand: false) } == [.afterMuted, .afterHeard] && box(.interrupted, during: true, byHand: true) == .append)
    #expect(box(.working, during: true, byHand: false) == .ifEmpty && box(.tookOver, during: true, byHand: false) == .leave)
  }

  /// Where hands-free takes only Stop, whatever cut it off, the room's words mark no draft of the owner's.
  @Test func whatOnlyStopHandsFreeHeardTakesAnEmptyBoxAlone() {
    for why in [VoiceDrop.stopped, .muted, .away, .interrupted, .working] {
      #expect(Unsent(words: "w", why: why, duringSession: true, byHand: false, onlyStop: true).box == .ifEmpty, "\(why)")
    }
    #expect(Unsent(words: "w", why: .tookOver, duringSession: true, byHand: false, onlyStop: true).box == .leave)
  }

  private let during = HeardMark(duringSession: true, at: [Date(timeIntervalSince1970: 100)])

  /// Marked from the moment heard words enter it until it is empty, whatever is done to them meanwhile.
  @Test func aBoxWithHeardWordsIsMarkedUntilItIsEmpty() {
    for (heard, edited) in [("invoice Alex", "invoice to Alex"), ("it's ready", "tidy the slide"), ("把发票转给他", "请把发票寄给他")] {
      var box = HeardInBox()
      box.changed(from: "", to: heard)
      #expect(box.mark == nil)
      box.add(heard, during)
      box.changed(from: heard, to: edited)
      #expect(box.mark == during, "\(edited)")
      for blank in ["", " \n"] {
        var emptied = box
        emptied.changed(from: edited, to: blank)
        #expect(emptied.mark == nil)
      }
    }
  }

  /// Emptied, the same words typed are the owner's own, and so are others that share some of them. An undo or a
  /// paste brings the heard ones back whole, and the mark with them.
  @Test func anEmptiedBoxIsMarkedAgainOnlyByTheHeardWordsComingBackWhole() {
    var box = HeardInBox()
    box.add("we will send it in the morning, it's late", during)
    box.changed(from: "we will send it in the morning, it's late", to: "")
    for pasted in ["Put the chart in the second slide", "it's fine"] {
      box.changed(from: "", to: pasted)
      #expect(box.mark == nil, "\(pasted)")
    }
    let words = "we will send it in the morning, it's late"
    for end in words.indices { box.changed(from: String(words[..<end]), to: String(words[...end])) }
    #expect(box.mark == nil)
    box.changed(from: "", to: words)
    #expect(box.mark == during)
    box.changed(from: words, to: "")
    box.changed(from: "say: ", to: "say: \(words)")
    #expect(box.mark == during)
    // Over a longer draft of the owner's, too.
    box.changed(from: words, to: "")
    let longer = String(repeating: "my own words ", count: 9)
    box.changed(from: longer, to: words)
    #expect(box.mark == during)
  }

  /// One heard word is in too much of what the owner writes: emptied, the box is not marked by it again.
  @Test func oneHeardWordNeverMarksAnEmptiedBoxAgain() {
    for word in ["I", "Continue"] {
      var box = HeardInBox()
      box.add(word, during)
      #expect(box.mark == during)
      box.changed(from: word, to: "")
      for pasted in [word, "\(word) wrote this, and If you Continue it stays mine"] {
        box.changed(from: "", to: pasted)
        #expect(box.mark == nil, "\(pasted)")
      }
    }
  }

  @Test func severalHeardThingsInTheBoxShareOneMark() {
    var box = HeardInBox()
    let alone = HeardMark(duringSession: false, at: [Date(timeIntervalSince1970: 50)])
    box.add("Continue", alone)
    #expect(box.mark == alone)
    box.add("open it", during)
    #expect(box.mark?.duringSession == true && Set(box.mark?.at ?? []) == Set(alone.at + during.at))
    let kept = Said.kept(during)
    #expect(kept.spoken && kept.duringSession && kept.handsBack && !kept.byVoice && !kept.aloud && !VoiceCommand.liftsStop(spoken: kept.spoken, words: "go on"))
    #expect(!Said.typed.aloud && Said.heard(duringSession: false, byHand: true).aloud)
  }

  /// A bare "stop" an error or an interruption cut off is obeyed while anything goes; else it waits as any words do.
  @Test func aStopCutOffIsStillAStop() {
    func cut(_ words: String, _ why: VoiceDrop, going: Bool = true) -> Bool {
      Unsent(words: words, why: why, duringSession: false, byHand: false).stops(going: going)
    }
    #expect(cut("KOS, stop.", .interrupted) && cut("stop", .working))
    #expect(!cut("stop", .interrupted, going: false) && !cut("stop the music and", .interrupted))
    for why in [VoiceDrop.muted, .away, .tookOver] { #expect(!cut("stop", why)) }
  }

  @Test func heardWordsStopFirstThenMeetThePauseAndTheLine() {
    // Stop, said whole, is Stop whenever something is going: paused or offline, it still only stops.
    #expect(VoiceCommand.take("KOS, stop.", going: true, pausedHere: false, connected: true) == .stop)
    #expect(VoiceCommand.take("stop", going: true, pausedHere: true, connected: false) == .stop)
    // With nothing going the word is words, and goes as any do.
    #expect(VoiceCommand.take("stop", going: false, pausedHere: false, connected: true) == .send)
    #expect(VoiceCommand.take("open the report", going: true, pausedHere: false, connected: true) == .send)
    // "Pause KOS on this Mac" refuses what is heard, as it refuses a session.
    #expect(VoiceCommand.take("open the report", going: false, pausedHere: true, connected: true) == .refused(VoiceCommand.pausedWords))
    #expect(VoiceCommand.take("stop", going: false, pausedHere: true, connected: true) == .refused(VoiceCommand.pausedWords))
    #expect(VoiceCommand.take("open the report", going: false, pausedHere: false, connected: false) == .refused(VoiceCommand.offlineWords))
  }

  @Test func onlyTypedWordsLiftAStop() {
    #expect(VoiceCommand.liftsStop(spoken: false, words: "go on"))
    #expect(!VoiceCommand.liftsStop(spoken: true, words: "go on"))
    // A chat trusted again loosens that alone.
    for words in ["/trust", "/TRUST", "/Trust now", " /trust", "/trust\nnow"] {
      #expect(!VoiceCommand.liftsStop(spoken: false, words: words), "\(words)")
    }
    #expect(VoiceCommand.liftsStop(spoken: false, words: "/trusty"))
  }

  @Test func theTalkKeyIsKOSsOnlyWhileItHoldsIt() {
    let j = KeyCombo(code: 38, modifiers: [.option, .command])
    var asked: [KeyCombo] = []
    let register: (Bool) -> (KeyCombo) -> Bool = { gives in { asked.append($0); return gives } }
    // The standard, free: held, and not the owner's hand.
    let standard = TalkKey.bind(kept: nil, systemHas: { _ in false }, register: register(true))
    #expect(standard == TalkKey.Binding(combo: TalkKey.standard, held: true))
    #expect(standard.exempt == TalkKey.standard && !standard.taken)
    // The standard, macOS's or another app's: quietly none.
    #expect(TalkKey.bind(kept: nil, systemHas: { $0 == TalkKey.standard }, register: register(true)) == .none)
    #expect(TalkKey.bind(kept: nil, systemHas: { _ in false }, register: register(false)) == .none)
    // Chosen, and another app has it: said as taken, and pressed it is the owner's hand like any key.
    let lost = TalkKey.bind(kept: "alt+cmd+j", systemHas: { _ in false }, register: register(false))
    #expect(lost.combo == j && lost.taken && lost.exempt == nil)
    // Chosen, and a macOS shortcut has it: registering would succeed and never fire, so it is not asked for.
    asked = []
    let system = TalkKey.bind(kept: "alt+cmd+j", systemHas: { $0 == j }, register: register(true))
    #expect(system.taken && system.exempt == nil && asked.isEmpty)
    // Chosen and had.
    let mine = TalkKey.bind(kept: "alt+cmd+j", systemHas: { _ in false }, register: register(true))
    #expect(mine.exempt == j && !mine.taken)
    // Cleared: none, and nothing asked of macOS.
    asked = []
    #expect(TalkKey.bind(kept: "", systemHas: { _ in false }, register: register(true)) == .none)
    #expect(asked.isEmpty)
  }

  @Test func kosNeverPressesTheKeyTheOwnerHoldsToTalk() throws {
    let j = KeyCombo(code: 38, modifiers: [.option, .command])
    #expect(OwnKeys.refusal(try KeyCombo.parse("ctrl+space"), talk: TalkKey.standard) != nil)
    #expect(OwnKeys.refusal(try KeyCombo.parse("alt+cmd+j"), talk: j) != nil)
    // Held by KOS for Mac or not, it is refused: the binding's combination is what is given.
    #expect(OwnKeys.refusal(try KeyCombo.parse("alt+cmd+j"), talk: TalkKey.Binding(combo: j, held: false).combo) != nil)
    #expect(OwnKeys.refusal(try KeyCombo.parse("ctrl+space"), talk: j) == nil)
    #expect(OwnKeys.refusal(try KeyCombo.parse("ctrl+space"), talk: nil) == nil)
    #expect(OwnKeys.refusal(try KeyCombo.parse("space"), talk: TalkKey.standard) == nil)
  }

  @Test func recordingTakesOnlyAShortcutThatWorksEverywhere() {
    #expect(TalkKey.recorded(code: 53, modifiers: []) == .cancel)
    // A bare letter, or one with Shift alone, would be taken from everything typed.
    #expect(TalkKey.recorded(code: 0, modifiers: []) == .ignore)
    #expect(TalkKey.recorded(code: 0, modifiers: .shift) == .ignore)
    #expect(TalkKey.recorded(code: 49, modifiers: [.control, .numericPad]) == .keep(TalkKey.standard))
    #expect(TalkKey.recorded(code: 96, modifiers: []) == .keep(KeyCombo(code: 96)))
    #expect(TalkKey.recorded(code: 53, modifiers: .command) == .keep(KeyCombo(code: 53, modifiers: .command)))
  }
}
