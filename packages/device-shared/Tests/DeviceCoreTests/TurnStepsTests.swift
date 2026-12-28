import Foundation
import Testing

@testable import DeviceCore

/// A turn's steps against the table the web is held to as well (packages/shared/fixtures/chatpieces.json).
@Suite("A turn's steps")
struct TurnStepsTests {
  struct Table: Decodable {
    struct Look: Decodable {
      struct Row: Decodable { let read: Double }
      let tap, gap: Double
      let row: Row
    }
    struct Chip: Decodable {
      struct Step: Decodable {
        let what: String
        let end: String?
        let running, held: Bool?
      }
      struct Part: Decodable { let text, tone: String }
      let steps: [Step]
      let runs, open, lit: Bool
      let parts: [Part]?
    }
    struct Time: Decodable {
      let ms: Double?
      let time: String?
    }
    struct Kept: Decodable {
      let end: String?
      let failed: Bool?
      let `is`: String?
    }
    struct Line: Decodable {
      let line, what: String
      let end, time: String?
      let running, held: Bool
    }
    struct Undone: Decodable {
      let story: [String]
      let asked, `as`: String
      let ends: [String?]
    }
    struct Foot: Decodable {
      let step, words, waiting, card: Bool
      let says: String?
    }
    let words, tones: [String: String]
    let look: Look
    let chip: [Chip]
    let times: [Time]
    let kept: [Kept]
    let lines: [Line]
    let undone: [Undone]
    let foot: [Foot]
  }

  static func table() throws -> Table {
    struct All: Decodable { let steps: Table }
    let url = URL(fileURLWithPath: #filePath).deletingLastPathComponent().appendingPathComponent("../../../shared/fixtures/chatpieces.json").standardized
    return try JSONDecoder().decode(All.self, from: Data(contentsOf: url)).steps
  }

  @Test("its words and sizes are the table's")
  func wordsAndLook() throws {
    let table = try Self.table()
    #expect(table.words == Dictionary(uniqueKeysWithValues: TurnStep.End.allCases.map { ($0.rawValue, $0.word) }))
    #expect(table.tones == Dictionary(uniqueKeysWithValues: TurnStep.End.allCases.map { ($0.rawValue, $0.tone.rawValue) }))
    #expect([table.look.tap, table.look.gap, table.look.row.read] == [TurnSteps.Look.tap, TurnSteps.Look.gap, TurnSteps.Look.row])
  }

  @Test("the chip says what the table says, shut and open, on the go and over")
  func chip() throws {
    for row in try Self.table().chip {
      let steps = try row.steps.map { step in
        let end = try step.end.map { try #require(TurnStep.End(rawValue: $0)) }
        return TurnStep(summary: step.what, end: end, state: step.held == true ? .held : step.running == true ? .running : .over)
      }
      let chip = TurnSteps.chip(steps, runs: row.runs, open: row.open)
      #expect(chip?.parts.map(\.text) == row.parts?.map(\.text), "\(row)")
      #expect(chip?.parts.map(\.tone.rawValue) == row.parts?.map(\.tone), "\(row)")
      #expect((chip?.lit ?? false) == row.lit, "\(row)")
    }
  }

  @Test("a kept step's time and end are read as the table says, from an older KOS and a newer one")
  func kept() throws {
    let table = try Self.table()
    for row in table.times { #expect(TurnStep(kept: ChatStep(summary: "a", ms: row.ms)).time == row.time, "\(row)") }
    for row in table.kept { #expect(TurnStep(kept: ChatStep(summary: "a", end: row.end, failed: row.failed)).end?.rawValue == row.is, "\(row)") }
  }

  @Test("every line of a story is read as the table says, and none that did not run as one that did")
  func lines() throws {
    let now = Date()
    for row in try Self.table().lines {
      var step = TurnSteps.read(line: row.line)
      #expect(step.summary == row.what && step.end?.rawValue == row.end, "\(row)")
      #expect(step.state == (row.held ? .held : row.running ? .running : .over), "\(row)")
      // At work it counts on from what its line had counted.
      step.since = now.addingTimeInterval(-step.soFar)
      #expect((step.state == .running ? step.running(at: now) : step.time) == row.time, "\(row)")
    }
  }

  @Test("an ask gone with no yes ends the step the table says, and no other")
  func undone() throws {
    for row in try Self.table().undone {
      var steps = row.story.map(TurnSteps.read(line:))
      let how = try #require(TurnStep.End(rawValue: row.as))
      if let at = TurnSteps.undone(steps, asked: row.asked, as: how) { steps[at].undone = how }
      #expect(steps.map { $0.end?.rawValue } == row.ends, "\(row)")
    }
  }

  @Test("a step's own words are never read as KOS's")
  func ownWords() {
    for line in ["› denied (done)", "› 41s (done)", "› waiting on you"] {
      let step = TurnSteps.read(line: line)
      #expect(step.end == nil && step.time == nil && step.state != .held && !step.summary.isEmpty, "\(line)")
    }
    for tail in ["1m 4s", "1.s", "٣s", "1m 04", "1.5m 04s", "4s ago"] { #expect(TurnSteps.read(line: "› Wait · \(tail) (done)").summary == "Wait · \(tail)", "\(tail)") }
    // A sign that joins the one before it hides no mark.
    for words in ["\u{301}a", "a\u{301}", "\u{200D}a"] {
      let line = "› \(words) · denied (done)"
      #expect(TurnSteps.isStep(line) && TurnSteps.read(line: line).end == .denied && TurnSteps.read(line: line).summary.unicodeScalars.elementsEqual(words.unicodeScalars))
    }
    #expect(TurnSteps.read(line: "› Wait · 1h 04m (done)").time == "1h 04m")
  }

  @Test("the foot says what the table says")
  func foot() throws {
    for row in try Self.table().foot { #expect(TurnSteps.foot(step: row.step, words: row.words, waiting: row.waiting, card: row.card) == row.says, "\(row)") }
  }
}
