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

      struct Speech: Decodable {
        let perSecond, sizes: [Double]
        let loud: [String: Double]
      }

      let count: Int
      let stepMs, flat, tall, up, down: Double
      let floorDb, roomDb, roomUp, roomDown, gateDb, nearDb, rangeDb, headDb, voiceUp, voiceDown: Double
      let speech: Speech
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
    #expect([table.flat, table.tall, table.up, table.down] == [VoiceBars.flat, VoiceBars.tall, VoiceBars.up, VoiceBars.down])
    #expect([table.floorDb, table.roomDb, table.roomUp, table.roomDown] == [VoiceBars.floorDb, VoiceBars.roomDb, VoiceBars.roomUp, VoiceBars.roomDown])
    #expect([table.gateDb, table.nearDb, table.rangeDb, table.headDb] == [VoiceBars.gateDb, VoiceBars.nearDb, VoiceBars.rangeDb, VoiceBars.headDb])
    #expect([table.voiceUp, table.voiceDown] == [VoiceBars.voiceUp, VoiceBars.voiceDown])
  }

  @Test func theyFollowTheMicrophone() throws {
    for run in try bars().runs {
      var drawn = VoiceBars()
      for (i, rms) in run.rms.enumerated() { drawn.move(to: 1 + Double(i) * VoiceBars.step, rms: rms) }
      for (height, wanted) in zip(drawn.heights, run.heights) { #expect(abs(height - wanted) < 0.01, "\(run.name)") }
    }
  }

  /// Steady speech shows its syllables, however quiet or loud the speaker: never a block, never all of them tall.
  @Test func theyShowTheSyllables() throws {
    let speech = try bars().speech
    for rate in speech.perSecond {
      for (name, loud) in speech.loud {
        var drawn = VoiceBars(), all: [Double] = []
        for i in 0..<200 {
          let at = Double(i) * VoiceBars.step * rate
          let size = speech.sizes[Int(at) % speech.sizes.count]
          drawn.move(to: 1 + Double(i) * VoiceBars.step, rms: loud * size * pow(sin(.pi * at.truncatingRemainder(dividingBy: 1)), 1.5))
          guard i >= VoiceBars.count else { continue }
          let row = drawn.heights.map { ($0 - VoiceBars.flat) / (VoiceBars.tall - VoiceBars.flat) }
          #expect(row.filter { $0 > 0.8 }.count <= VoiceBars.count / 2, "\(name) \(rate)")
          #expect((0...VoiceBars.count - 5).allSatisfy { row[$0..<$0 + 5].min()! < 0.6 }, "\(name) \(rate)")
          #expect(zip(row, row.dropFirst()).filter { abs($0 - $1) > 0.05 }.count >= VoiceBars.count * 2 / 5, "\(name) \(rate)")
          all += row
        }
        let mean = all.reduce(0, +) / Double(all.count)
        #expect(mean > 0.3 && mean < 0.65, "\(name) \(rate)")
        #expect(all.max()! > 0.8, "\(name) \(rate)")
      }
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
    // The clock set back: they go on from there.
    drawn.move(to: 10, rms: 0.1)
    drawn.move(to: 10 + VoiceBars.step, rms: 0.1)
    #expect(drawn.heights[0] > VoiceBars.flat)
  }
}
