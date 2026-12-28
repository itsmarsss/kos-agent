import Foundation
import Testing

@testable import DeviceCore

/// A chat's row and the empty chat against the table the web's are held to as well (packages/shared/fixtures/chatpieces.json).
@Suite("Chat pieces")
struct ChatPiecesTests {
  private struct Table: Decodable {
    struct Row: Decodable {
      struct Look: Decodable {
        struct Line: Decodable { let height, name: Double }
        struct Age: Decodable { let size, finger: Double }
        let drop, finger: Line
        let age: Age
      }
      struct Age: Decodable { let ms: Double; let age: String }
      let look: Look
      let ages: [Age]
    }
    struct Empty: Decodable {
      struct Look: Decodable {
        struct Ask: Decodable { let size, finger, height, pad, gap, tap: Double }
        let face, gap: Double
        let ask: Ask
      }
      struct Line: Decodable {
        let link: ChatHead.Link
        let face: ChatHead.Face
        let said: Bool
        let line: String?
        let asks: Bool
      }
      struct Start: Decodable { let words: String; let starts: Bool }
      let look: Look
      let asks: [String: [String]]
      let rows: [Line]
      let starts: [Start]
    }
    let row: Row
    let empty: Empty
  }

  private static func table() throws -> Table {
    let url = URL(fileURLWithPath: #filePath).deletingLastPathComponent().appendingPathComponent("../../../shared/fixtures/chatpieces.json").standardized
    return try JSONDecoder().decode(Table.self, from: Data(contentsOf: url))
  }

  @Test("a chat's age is the table's")
  func ages() throws {
    let now = Date(timeIntervalSince1970: 1_800_000_000)
    for each in try Self.table().row.ages {
      #expect(ChatListRow.age(now.addingTimeInterval(-each.ms / 1000), now: now) == each.age, "\(each.ms) ms")
    }
  }

  @Test("an age is heard as it is drawn, in full words")
  func spoken() {
    let now = Date(timeIntervalSince1970: 1_800_000_000)
    let ages: [(Double, String)] = [(-300, "just now"), (59, "just now"), (60, "1 minute ago"), (300, "5 minutes ago"), (5400, "1 hour ago"), (172_800, "2 days ago"), (604_800, "1 week ago"), (69_120_000, "2 years ago")]
    for (gone, words) in ages { #expect(ChatListRow.spoken(now.addingTimeInterval(-gone), now: now) == words) }
  }

  @Test("the empty chat on every line to KOS is the table's, its header saying why")
  func empty() throws {
    let rows = try Self.table().empty.rows.filter(\.said)
    for r in rows { #expect(ChatEmpty.row(r.link) == .init(face: r.face, asks: r.asks) && r.line == nil, "\(r.link)") }
    #expect(Set(rows.map(\.link)) == Set(ChatHead.Link.allCases))
  }

  @Test("what may be asked, and what starts a chat, are the table's")
  func asksAndStarts() throws {
    let empty = try Self.table().empty
    #expect(empty.asks["mac"] == ChatEmpty.Asks.mac && empty.asks["iphone"] == ChatEmpty.Asks.iphone)
    for each in empty.starts { #expect(ChatEmpty.starts(each.words) == each.starts, "\(each.words)") }
  }

  @Test("their sizes are the table's")
  func looks() throws {
    let table = try Self.table()
    typealias E = ChatEmpty.Look
    let row = table.row.look, empty = table.empty.look
    #expect([row.drop.height, row.finger.height] == [ChatListRow.Look.drop, ChatListRow.Look.finger])
    #expect([empty.face, empty.gap] == [E.face, E.gap])
    #expect([empty.ask.height, empty.ask.pad, empty.ask.gap, empty.ask.tap] == [E.Ask.height, E.Ask.pad, E.Ask.gap, E.Ask.tap])
    // The types they are drawn in, as DeviceKit names them (KOSType): held to its sizes by EmptyChatTests.
    #expect([row.drop.name, row.finger.name, row.age.size, row.age.finger] == [14, 16, 12, 13])
    #expect([empty.ask.size, empty.ask.finger] == [14, 15])
  }
}
