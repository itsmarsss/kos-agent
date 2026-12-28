import DeviceCore
import DeviceKit
import Foundation
import Testing

@testable import DeviceUI

/// A KOS's card and the settings against the table KOS for Chrome's are held to as well
/// (packages/shared/fixtures/devicecard.json).
@MainActor
@Suite("The card's words and the settings")
struct CardWordsTests {
  struct Table: Decodable {
    struct State: Decodable {
      let word, tone: String
      let why, button, only: String?
    }
    struct Menu: Decodable {
      let head: String
      let up, held, ruled: [String]
    }
    struct Confirm: Decodable { let words, keep, go: String }
    struct Pair: Decodable { let title, hint: String }
    struct Section: Decodable {
      struct Row: Decodable {
        let name: String
        let detail, only: String?
        let choices: [String]?
      }
      let section: String
      let rows: [Row]
    }
    let here: [String: [String: String]]
    let asks: [String: String]
    let states: [String: State]
    let menu: Menu
    let confirm: [String: Confirm]
    let pair: [String: Pair]
    let settings: [Section]

    /// Its words as this app says them.
    func said(_ text: String) -> String {
      here["mac", default: [:]].merging(["host": "kos.example.ts.net", "name": "Test Mac"]) { $1 }
        .reduce(text) { $0.replacingOccurrences(of: "{\($1.key)}", with: $1.value) }
    }
  }

  static func table() throws -> Table {
    let url = URL(fileURLWithPath: #filePath).deletingLastPathComponent().appendingPathComponent("../../../shared/fixtures/devicecard.json").standardized
    return try JSONDecoder().decode(Table.self, from: Data(contentsOf: url))
  }

  private static let host = "kos.example.ts.net"
  private static let links: [String: LinkState] = [
    "connected": .connected, "connecting": .connecting, "offline": .offline("The network is down."), "notThere": .notThere, "untrusted": .untrusted,
    "addressRefused": .addressRefused, "removed": .removed, "replaced": .replaced, "outdated": .outdated, "disconnected": .disconnected,
  ]

  private func entry(_ link: LinkState = .connected, askFirst: Bool = true) -> KOSEntry {
    KOSEntry(id: "d1", host: Self.host, dashboard: URL(string: "https://\(Self.host)"), deviceName: "Test Mac", link: link, askFirst: askFirst)
  }

  @Test func everyLineSaysWhatTheTableDoes() throws {
    let table = try Self.table()
    #expect(Set(table.states.filter { $0.value.only != "chrome" }.keys) == Set(Self.links.keys))
    for (name, link) in Self.links {
      let state = try #require(table.states[name]), words = LinkWords(link, host: Self.host)
      #expect(words.word == state.word && words.tone.rawValue == state.tone, "\(name)")
      #expect(words.why == state.why.map(table.said) && words.cure?.rawValue == state.button, "\(name)")
    }
    // What the line itself said is there for the pointer.
    #expect(LinkWords(.offline("The network is down."), host: Self.host).help == "The network is down.")
    #expect(entry().asks == table.asks["first"] && entry(askFirst: false).asks == table.asks["kos"])
  }

  @Test func theMenuTheQuestionsAndTheFormsAreTheTables() throws {
    let table = try Self.table()
    for (link, labels) in [(LinkState.connected, table.menu.up), (.removed, table.menu.up), (.disconnected, table.menu.held)] {
      let menu = CardAction.menu(entry(link))
      #expect(menu.map(\.label) == labels)
      #expect(menu.filter(\.divided).map(\.label) == table.menu.ruled)
      #expect(menu.filter(\.danger).map(\.label) == labels.suffix(1))
    }
    for (name, words) in [("stopAsking", ConfirmWords.stopAsking), ("unpair", .unpair(Self.host))] {
      let asked = try #require(table.confirm[name])
      #expect(words == ConfirmWords(words: table.said(asked.words), keep: asked.keep, go: asked.go))
    }
    for (name, words) in [("first", PairWords.first), ("another", .another), ("again", .again(Self.host))] {
      let form = try #require(table.pair[name])
      #expect(words == PairWords(title: table.said(form.title), hint: form.hint))
    }
  }

  /// The page as drawn: every section and row the table has, down the page in its order, with its details and choices.
  @Test func theSettingsAreTheTablesInItsOrder() throws {
    let table = try Self.table()
    let model = HomeModel()
    model.page = .settings
    model.talkKey = .init(combo: TalkKey.standard, held: true)
    model.chatKey = .init(combo: OwnKeys.chat, held: true)
    model.grants = [GrantEntry(kos: "d1", kosName: nil, target: .app(bundle: "com.example.sheets", team: "T"), name: "Sheets", icon: nil)]
    let drawn = Drawn(HomeView(model: model), size: CGSize(width: HomeView.width, height: 1500))
    let elements = drawn.elements
    var last: CGFloat = 0
    func next(_ words: String) {
      let at = elements.first { $0.words == words && $0.frame.minY > last - 1 }
      #expect(at != nil, "\(words) is not where the table has it")
      last = at?.frame.minY ?? last
    }
    for section in table.settings {
      next(table.said(section.section).uppercased())
      for row in section.rows where row.only != "chrome" {
        next(row.name)
        if let detail = row.detail { next(table.said(detail)) }
        for choice in row.choices ?? [] { next(choice) }
      }
    }
    #expect(elements.contains { $0.words == "⌃ Space" || $0.words.hasSuffix(", ⌃ Space") })
    // Nothing always allowed: the section is not there.
    model.grants = []
    let none = Drawn(HomeView(model: model), size: CGSize(width: HomeView.width, height: 1500))
    #expect(!none.elements.contains { $0.words == "ALWAYS ALLOWED" })
  }
}
