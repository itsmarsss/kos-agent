import Foundation
import Testing

@testable import DeviceCore

/// The chat's header against the table the web's is held to as well (packages/shared/fixtures/chatpieces.json).
@Suite("Chat header")
struct ChatHeadTests {
  struct Table: Decodable {
    struct Head: Decodable {
      let words: [String: String]
      let look: Look
      let rows: [Line]
    }
    struct Look: Decodable {
      struct Menu: Decodable { let row, pad, inset, head, corner: Double }
      let height, face, gap, mark, chevron, tap: Double
      let menu: Menu
    }
    struct Line: Decodable {
      let link: ChatHead.Link
      let working: Bool
      let waiting: Int
      let held, outside: Bool
      let line: String
      let tone: ChatHead.Tone
      let face: ChatHead.Face
      let hand: Int
      let globe: Bool
      let under: String?
    }
    let head: Head
  }

  static func table() throws -> Table.Head {
    let url = URL(fileURLWithPath: #filePath).deletingLastPathComponent().appendingPathComponent("../../../shared/fixtures/chatpieces.json").standardized
    return try JSONDecoder().decode(Table.self, from: Data(contentsOf: url)).head
  }

  @Test("every state is the table's, and the table has every line to KOS")
  func theTable() throws {
    let rows = try Self.table().rows
    for r in rows {
      let state = ChatHead.State(link: r.link, working: r.working, waiting: r.waiting, held: r.held, outside: r.outside)
      #expect(ChatHead.row(state) == .init(line: r.line, tone: r.tone, face: r.face, hand: r.hand, globe: r.globe, under: r.under), "\(state)")
    }
    #expect(Set(rows.map(\.link)) == Set(ChatHead.Link.allCases))
  }

  @Test("a Mac whose owner paused KOS says so, unless KOS is out of reach")
  func pausedHere() {
    let row = ChatHead.row(.init(waiting: 1, pausedHere: true))
    #expect(row.line == "Paused on this Mac" && row.tone == .warn && row.hand == 1)
    #expect(ChatHead.row(.init(link: .away, pausedHere: true)).line == ChatHead.Words.away)
  }

  @Test("its words and sizes are the table's")
  func wordsAndLook() throws {
    typealias W = ChatHead.Words
    typealias L = ChatHead.Look
    let head = try Self.table()
    #expect(head.words == [
      "kos": W.kos, "away": W.away, "connecting": W.connecting, "elsewhere": W.elsewhere, "off": W.off, "refused": W.refused, "unpaired": W.unpaired, "silent": W.silent,
      "newChat": W.newChat, "outside": W.outside, "waiting": W.waiting, "trust": W.trust, "noChats": W.noChats, "loadingChats": W.loadingChats,
    ])
    #expect([head.look.height, head.look.face, head.look.gap, head.look.mark, head.look.chevron, head.look.tap] == [L.height, L.face, L.gap, L.mark, L.chevron, L.tap])
    let menu = head.look.menu
    #expect([menu.row, menu.pad, menu.inset, menu.head, menu.corner] == [L.Menu.row, L.Menu.pad, L.Menu.inset, L.Menu.head, L.Menu.corner])
  }
}
