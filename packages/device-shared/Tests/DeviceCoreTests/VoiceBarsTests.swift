import Foundation
import Testing

@testable import DeviceCore

/// The listening bars against the table the web's are held to as well (packages/shared/fixtures/composer.json, bars).
@Suite("Listening bars")
struct VoiceBarsTests {
  private struct Table: Decodable {
    struct Bars: Decodable {
      struct Run: Decodable {
        let name: String
        let rms: [Double]
        let heights: [Double]
      }

      let count: Int
      let stepMs, flat, tall, quietDb, loudDb, up, down: Double
      let levels: [[Double]]
      let runs: [Run]
    }

    let bars: Bars
  }

  private func bars() throws -> Table.Bars {
    let url = URL(fileURLWithPath: #filePath).deletingLastPathComponent().appendingPathComponent("../../../shared/fixtures/composer.json").standardized
    return try JSONDecoder().decode(Table.self, from: Data(contentsOf: url)).bars
  }

  @Test func theNumbersAreTheTables() throws {
    let table = try bars()
    #expect(table.count == VoiceBars.count)
    #expect(table.stepMs == VoiceBars.step * 1000)
    #expect([table.flat, table.tall] == [VoiceBars.flat, VoiceBars.tall])
    #expect([table.quietDb, table.loudDb, table.up, table.down] == [VoiceBars.quietDb, VoiceBars.loudDb, VoiceBars.up, VoiceBars.down])
    for pair in table.levels { #expect(abs(VoiceBars.level(rms: pair[0]) - pair[1]) < 0.001) }
  }

  @Test func theyFollowTheMicrophone() throws {
    for run in try bars().runs {
      var drawn = VoiceBars()
      for (i, rms) in run.rms.enumerated() { drawn.move(to: 1 + Double(i) * VoiceBars.step, rms: rms) }
      for (height, wanted) in zip(drawn.heights, run.heights) { #expect(abs(height - wanted) < 0.01, "\(run.name)") }
    }
  }

  @Test func theyMoveByTheTimeThatPassed() {
    var drawn = VoiceBars()
    drawn.move(to: 0, rms: 0.1)
    let first = drawn.heights
    drawn.move(to: 0.02, rms: 0.5)
    #expect(drawn.heights == first)
    drawn.move(to: 3 * VoiceBars.step, rms: 0)
    #expect(drawn.heights[3] == first[0])
    // Out of sight for longer than they hold: nothing old is drawn as new.
    drawn.move(to: 60, rms: 0)
    #expect(drawn.heights.allSatisfy { $0 == VoiceBars.flat })
  }
}
