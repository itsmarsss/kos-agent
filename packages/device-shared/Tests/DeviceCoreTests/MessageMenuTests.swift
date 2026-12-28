import Foundation
import Testing

@testable import DeviceCore

/// What a message's menu holds, against the table the web is held to as well (packages/shared/fixtures/chatpieces.json).
@Suite("A message's menu")
struct MessageMenuTests {
  struct Table: Decodable {
    struct Menu: Decodable {
      let words: [String: String]
      let look: Look
      let rows: [Row]
      let lines: [Line]
    }
    struct Look: Decodable {
      struct Mark: Decodable { let size, gap, time: Double }
      struct Under: Decodable { let height, inset: Double }
      let hold, after, replaced: Double
      let mark: Mark
      let under: Under
    }
    struct Row: Decodable {
      let state: MessageMenu.State
      let own, changed: Bool
      let pointer, finger: [String]
      /// Of one the owner may not edit, only the dashboard's: a device has none of another's.
      let drops: Bool?
      let wordless: Bool?
    }
    struct Line: Decodable {
      let when: String
      let later, busy: Bool
      let state: MessageMenu.State
    }
    let menu: Menu
  }

  static func table() throws -> Table.Menu {
    let url = URL(fileURLWithPath: #filePath).deletingLastPathComponent().appendingPathComponent("../../../shared/fixtures/chatpieces.json").standardized
    return try JSONDecoder().decode(Table.self, from: Data(contentsOf: url)).menu
  }

  @Test("every state offers what the table does, to a pointer and to a finger")
  func theTable() throws {
    let rows = try Self.table().rows.filter { $0.own || $0.drops != true }
    for r in rows {
      #expect(MessageMenu.entries(r.state, finger: false, own: r.own, changed: r.changed, wordless: r.wordless ?? false).map(\.rawValue) == r.pointer, "\(r)")
      #expect(MessageMenu.entries(r.state, finger: true, own: r.own, changed: r.changed, wordless: r.wordless ?? false).map(\.rawValue) == r.finger, "\(r)")
    }
    #expect(Set(rows.map(\.state)) == Set(MessageMenu.State.allCases))
  }

  @Test("each of the owner's lines stands as the table says")
  func theLines() throws {
    for line in try Self.table().lines { #expect(MessageMenu.state(later: line.later, busy: line.busy) == line.state, "\(line.when)") }
  }

  @Test("its words and sizes are the table's")
  func wordsAndLook() throws {
    typealias W = MessageMenu.Words
    typealias L = MessageMenu.Look
    let table = try Self.table()
    #expect(
      // Only a browser may refuse to copy.
      table.words.filter { $0.key != "uncopied" } == [
        "copy": W.copy, "select": W.select, "edit": W.edit, "editNew": W.editNew, "retry": W.retry, "undo": W.undo, "drop": W.drop, "editing": W.editing, "editingNew": W.editingNew, "cancel": W.cancel,
        "more": W.more, "copied": W.copied,
      ])
    let look = table.look
    #expect([look.hold, look.after, look.replaced] == [L.hold, L.after, L.replaced])
    #expect([look.mark.size, look.mark.gap, look.mark.time, look.under.height, look.under.inset] == [L.Mark.size, L.Mark.gap, L.Mark.time, L.Under.height, L.Under.inset])
  }
}
