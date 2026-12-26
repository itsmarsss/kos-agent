import Foundation
import Testing

@testable import DeviceCore

/// The box's controls against the table the web's are held to as well (packages/shared/fixtures/composer.json).
@Suite("Composer box")
struct ComposerBoxTests {
  private typealias B = ComposerBox

  struct Table: Decodable {
    struct Line: Decodable {
      let width: ComposerBox.Width
      let mic: ComposerBox.Mic
      let words: ComposerBox.Words
      let working: Bool
      let auto: Bool
      let lines: Int
      let left: [ComposerBox.Control]
      let right: [ComposerBox.Control]
      let mark: Bool

      var state: ComposerBox.State { .init(words: words, working: working, mic: mic, auto: auto, width: width) }
    }

    let settleMs: Int
    let rows: [Line]
  }

  static func table() throws -> Table {
    let url = URL(fileURLWithPath: #filePath).deletingLastPathComponent().appendingPathComponent("../../../shared/fixtures/composer.json").standardized
    return try JSONDecoder().decode(Table.self, from: Data(contentsOf: url))
  }

  /// Every state a box can be in: words are being heard only by an open microphone.
  private static let states: [ComposerBox.State] = B.Width.allCases.flatMap { width in
    B.Mic.allCases.flatMap { mic in
      B.Words.allCases.filter { $0 != .hearing || mic == .dictating || mic == .handsfree }.flatMap { words in
        [false, true].flatMap { working in [false, true].map { .init(words: words, working: working, mic: mic, auto: $0, width: width) } }
      }
    }
  }

  @Test("every state is the table's, and the table has every state")
  func theTable() throws {
    let rows = try Self.table().rows
    for line in rows { #expect(B.row(line.state) == B.Row(lines: line.lines, left: line.left, right: line.right, mark: line.mark), "\(line.state)") }
    #expect(Set(rows.map(\.state)) == Set(Self.states) && rows.count == Self.states.count)
  }

  @Test("Stop is there while there is something to stop, straight left of the main button")
  func stop() {
    for state in Self.states {
      let right = B.row(state).right
      #expect(right.contains(.stop) == state.working)
      if state.working { #expect(right.dropLast().last == .stop) }
    }
  }

  @Test("Auto is never on without a sign")
  func auto() {
    for state in Self.states where state.auto { #expect(!B.row(state).left.filter { [.chip, .mode, .time, .bolt].contains($0) }.isEmpty) }
  }

  @Test("a control in another's place is a newcomer; one in an empty place is not")
  func newcomers() {
    func came(_ was: B.State, _ now: B.State) -> [B.Control] { B.row(now).newcomers(since: B.row(was)) }
    #expect(came(.init(words: .typed), .init(working: true)) == [.mic])
    #expect(came(.init(mic: .dictating), .init(working: true, mic: .dictating)) == [.stop])
    #expect(came(.init(), .init(working: true)) == [])
    #expect(came(.init(mic: .dictating), .init()) == [.plus, .mic])
    #expect(came(.init(mic: .handsfree, auto: true), .init(auto: true)) == [.plus, .mic])
    // The chip on a phone's line, just emptied, is the one that stood in the row.
    #expect(came(.init(words: .typed, auto: true), .init(auto: true, width: .phone)) == [.mic])
    #expect(came(.init(mic: .handsfree), .init(mic: .muted)) == [.unmute])
    #expect(came(.init(), .init()) == [])
  }
}
