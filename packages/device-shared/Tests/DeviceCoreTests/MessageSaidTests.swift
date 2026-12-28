import Foundation
import Testing

@testable import DeviceCore

/// What became of a message, against the table the web is held to as well (packages/shared/fixtures/chatpieces.json).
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
    let message: Message
  }

  static func table() throws -> Table.Message {
    let url = URL(fileURLWithPath: #filePath).deletingLastPathComponent().appendingPathComponent("../../../shared/fixtures/chatpieces.json").standardized
    return try JSONDecoder().decode(Table.self, from: Data(contentsOf: url)).message
  }

  @Test("every state says what the table says")
  func theTable() throws {
    let rows = try Self.table().rows
    for r in rows { #expect(MessageSaid.row(r.state) == .init(word: r.word, dim: r.dim, again: r.again), "\(r.state)") }
    #expect(rows.map(\.state) == MessageSaid.State.allCases)
  }

  @Test("its words, sizes and the queued story are the table's")
  func wordsAndLook() throws {
    typealias W = MessageSaid.Words
    typealias L = MessageSaid.Look
    let table = try Self.table()
    #expect(table.words == ["queued": W.queued, "unsent": W.unsent, "edit": W.edit, "retry": W.retry])
    let look = table.look
    #expect([look.size, look.height, look.gap, look.tap, look.dim] == [L.size, L.height, L.gap, L.tap, L.dim])
    #expect(table.queuedStory == MessageSaid.queuedStory)
  }
}
