import Foundation
import Testing

@testable import DeviceCore

/// What looks like a secret, against the table the web is held to as well (packages/shared/fixtures/secretwords.json).
@Suite("Words that look like a secret")
struct SecretWordsTests {
  private struct Table: Decodable { let secret, never, kept, begun, ended: [String] }

  @Test func theTable() throws {
    let url = URL(fileURLWithPath: #filePath).deletingLastPathComponent().appendingPathComponent("../../../shared/fixtures/secretwords.json").standardized
    let table = try JSONDecoder().decode(Table.self, from: Data(contentsOf: url))
    for text in table.secret + table.never { #expect(!SecretWords.mayKeep(text), "\(text)") }
    for text in table.kept { #expect(SecretWords.mayKeep(text), "\(text)") }
    for text in table.begun { #expect(SecretWords.mayBegin(text), "\(text)") }
    for text in table.ended { #expect(!SecretWords.mayBegin(text), "\(text)") }
  }
}
