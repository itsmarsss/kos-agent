#if os(macOS)
import AppKit
import DeviceCore
import SwiftUI
import Testing

@testable import DeviceKit

/// The warning an ask's card gives before any yes when no turn waits on it (`detached`), drawn by `AskSummary`, which
/// both KOS for Mac's card and KOS for iPhone's sheet lay out: there for a detached ask, never for a secret's.
@MainActor
@Suite("An ask's detached warning")
struct AskWarningTests {
  /// The host's words for a schedule's ask (DETACHED_WORDS.unwaited in @kos/shared).
  static let unwaited = "Nothing is waiting on this; approving runs it now and the result goes to its chat."

  /// How tall the card's summary is drawn at a card's width: offscreen, the drawn views offer no accessibility tree to
  /// read, so the warning is seen by the room it takes.
  private func height(_ ask: ChatModel.Ask) -> CGFloat {
    NSHostingView(rootView: AskSummary(ask).frame(width: 420)).fittingSize.height
  }

  /// The same ask, with or without the host's warning.
  private func notify(detached: String? = nil) -> ChatModel.Ask {
    .init(id: "1", tool: "notify", title: "Message you: \u{201C}Rent is due tomorrow\u{201D}", risk: "Sends a message", detached: detached)
  }

  @Test func aDetachedAskIsWarnedOfBeforeAnyYes() {
    // A line of the warning's words and its padding, under the risk.
    #expect(height(notify(detached: Self.unwaited)) >= height(notify()) + 24)
  }

  @Test func anAskAfterOutsideTextSaysWhatWasRead() throws {
    // The host's line for an ask a tainted turn raised (taintLine in @kos/shared), decoded and drawn above the yes.
    let line = "After reading: an email from x@example.com"
    let json = #"{"id":"7","tool":"notify","title":"Message #general","risk":"Posts where others read","after":"After reading: an email from x@example.com"}"#
    let ask = ChatCalls.ask(try JSONDecoder().decode(ChatApproval.self, from: Data(json.utf8)), chat: nil)
    #expect(ask.after == line)
    let plain = ChatModel.Ask(id: ask.id, tool: ask.tool, title: ask.title, risk: ask.risk)
    #expect(height(ask) >= height(plain) + 24)
  }

  @Test func aSecretsAskAsTheHostSendsItIsNotWarned() throws {
    // The host never sends `detached` for a secret's ask: one whose turn has gone lapses, it never runs for nobody.
    let json = #"{"id":"9","tool":"secrets.fill","title":"Fill Visa on shop.example","risk":"Puts a card into a page","alwaysNote":"Secrets always ask","secret":{"handle":"visa","label":"Visa","fields":["number"],"origin":"https://shop.example"}}"#
    let ask = ChatCalls.ask(try JSONDecoder().decode(ChatApproval.self, from: Data(json.utf8)), chat: nil)
    #expect(ask.detached == nil)
    let warned = ChatModel.Ask(id: ask.id, tool: ask.tool, title: ask.title, risk: ask.risk, alwaysNote: ask.alwaysNote, secret: ask.secret, detached: Self.unwaited)
    #expect(height(ask) + 24 <= height(warned))
  }

  @Test func aCommandsLineLeadsItsCardAndIsItsOneReason() throws {
    let bar = #"{"id":"bar","role":"weigh","tone":"warn","text":"May write over files in “sub”."}"#
    let json = #"{"id":"8","tool":"shell.run","title":"Run: cp x/*.txt sub","notice":"A command that may write.","refused":"Not approved yet: may write over files in “sub”.","must":[\#(bar)]}"#
    let ask = ChatCalls.ask(try JSONDecoder().decode(ChatApproval.self, from: Data(json.utf8)), chat: nil)
    #expect(ask.lines.map(\.text) == ["May write over files in “sub”."] && ask.lines.allSatisfy(\.leads))
    #expect(ask.refusal == "Not approved yet.")
    #expect(height(ask) > height(.init(id: "8", tool: "shell.run", title: ask.title, must: [])) + 30)
  }

  @Test func onlyAWarningLeads() {
    let quiet = ChatModel.Ask(
      id: "8", tool: "shell.run",
      must: [.init(id: "bar", role: "weigh", tone: "quiet", text: "Adds to “old.md”."), .init(id: "scope", role: "scope", tone: "quiet", text: "Kept for this project.")],
      refused: "Not approved yet: adds to a file.")
    #expect(quiet.lines.map(\.text) == ["Adds to “old.md”."] && !quiet.lines[0].leads)
    #expect(quiet.refusal == "Not approved yet: adds to a file.")
  }

  @Test func anOlderHostsCardIsDrawnFromItsFields() {
    let ask = ChatModel.Ask(id: "8", tool: "notify", risk: "Sends a message", detached: Self.unwaited, after: "After reading: a page")
    #expect(ask.lines.map(\.text) == ["Sends a message", "After reading: a page", Self.unwaited])
    #expect(ask.lines.map(\.warns) == [false, true, true] && !ask.lines.contains(where: \.leads))
  }

  @Test func theHostsWordsReachTheCard() throws {
    let json = #"{"id":"7","tool":"cron.schedule","title":"Schedule “Water the plants”","detached":"\#(Self.unwaited)"}"#
    let ask = ChatCalls.ask(try JSONDecoder().decode(ChatApproval.self, from: Data(json.utf8)), chat: "c1")
    #expect(ask.detached == Self.unwaited)
  }
}
#endif
