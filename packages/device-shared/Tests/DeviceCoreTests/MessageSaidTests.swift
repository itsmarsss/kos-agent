import Foundation
import Testing

@testable import DeviceCore

/// What became of a message, and how a running turn's line stands, against the table the web is held to as well (packages/shared/fixtures/chatpieces.json).
@Suite("What became of a message")
struct MessageSaidTests {
  struct Table: Decodable {
    struct Message: Decodable {
      let words: [String: String]
      let look: Look
      let queuedStory: String
      let rows: [Line]
    }
    struct Look: Decodable { let size, height, gap, tap, dim: Double }
    struct Line: Decodable {
      let state: MessageSaid.State
      let word: String?
      let dim, again: Bool
    }
    struct Working: Decodable {
      struct Row: Decodable {
        let link: ChatHead.Link
        let waiting, stopping: Bool
        let line: WorkingLine.State
      }
      let rows: [Row]
    }
    let message: Message
    let working: Working
  }

  static func table() throws -> Table {
    let url = URL(fileURLWithPath: #filePath).deletingLastPathComponent().appendingPathComponent("../../../shared/fixtures/chatpieces.json").standardized
    return try JSONDecoder().decode(Table.self, from: Data(contentsOf: url))
  }

  @Test("every state says what the table says")
  func theTable() throws {
    let rows = try Self.table().message.rows
    for r in rows { #expect(MessageSaid.row(r.state) == .init(word: r.word, dim: r.dim, again: r.again), "\(r.state)") }
    #expect(rows.map(\.state) == MessageSaid.State.allCases)
  }

  @Test("a running turn's line runs, stands still or is its words alone as the table says, in every link")
  func workingLine() throws {
    let rows = try Self.table().working.rows
    for r in rows { #expect(WorkingLine.state(link: r.link, waiting: r.waiting, stopping: r.stopping) == r.line, "\(r)") }
    #expect(Set(rows.map(\.link)) == Set(ChatHead.Link.allCases))
  }

  @Test("its words, sizes and the queued story are the table's")
  func wordsAndLook() throws {
    typealias W = MessageSaid.Words
    typealias L = MessageSaid.Look
    let table = try Self.table().message
    #expect(table.words == ["queued": W.queued, "unsent": W.unsent, "edit": W.edit, "retry": W.retry, "took": W.took, "started": W.started, "files": W.files])
    let look = table.look
    #expect([look.size, look.height, look.gap, look.tap, look.dim] == [L.size, L.height, L.gap, L.tap, L.dim])
    #expect(table.queuedStory == MessageSaid.queuedStory)
  }
}
