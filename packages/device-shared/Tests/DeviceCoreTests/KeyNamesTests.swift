import Foundation
import Testing

@testable import DeviceCore

/// KOS judges a key step by the keys it reads in it (packages/computer, keynames.ts), so every name taken here for a
/// modifier or a key must be one KOS knows too. Both sides read one list; a name added here and not there fails.
@Suite("Key names shared with KOS")
struct KeyNamesTests {
  struct Names: Decodable {
    struct Combo: Decodable {
      let text: String
      let `is`: [String]
    }

    let modifiers: [String: [String]]
    let keys: [String: [String]]
    let combos: [Combo]
    let unknown: [String]
  }

  static func names() throws -> Names {
    let url = URL(fileURLWithPath: #filePath).deletingLastPathComponent().appendingPathComponent("../../../shared/fixtures/keynames.json").standardized
    return try JSONDecoder().decode(Names.self, from: Data(contentsOf: url))
  }

  @Test("every name in the list for a modifier is that modifier here")
  func modifiers() throws {
    for (name, aliases) in try Self.names().modifiers {
      let wanted = try KeyCombo.modifiers(named: [name])
      for alias in aliases { #expect(try KeyCombo.modifiers(named: [alias]) == wanted, "\(alias)") }
    }
  }

  @Test("every name in the list for a key is that key here")
  func keys() throws {
    for (_, aliases) in try Self.names().keys {
      let wanted = try KeyCombo.parse(aliases[0]).code
      for alias in aliases { #expect(try KeyCombo.parse(alias).code == wanted, "\(alias)") }
    }
  }

  @Test("a combination is the parts the list says")
  func combos() throws {
    let names = try Self.names()
    for combo in names.combos {
      let parsed = try KeyCombo.parse(combo.text)
      guard let last = combo.is.last, let key = names.keys[last]?.first else { continue }
      let wanted = try KeyCombo.parse(key)
      #expect(parsed.code == wanted.code, "\(combo.text)")
      #expect(parsed.modifiers == wanted.modifiers.union(try KeyCombo.modifiers(named: Array(combo.is.dropLast()))), "\(combo.text)")
    }
  }

  @Test("what the list calls unknown is refused here")
  func unknown() throws {
    for text in try Self.names().unknown {
      #expect(throws: DeviceError.self, "\(text)") { try KeyCombo.parse(text) }
    }
  }

  @Test("no name is taken here that the list does not have")
  func complete() throws {
    let names = try Self.names()
    let listed = { (groups: [String: [String]]) in Set(groups.values.joined().map { $0.lowercased().replacingOccurrences(of: "_", with: "") }) }
    #expect(Set(KeyCombo.modifierNames.keys).subtracting(listed(names.modifiers)).isEmpty)
    #expect(Set(KeyCombo.namedCodes.keys).subtracting(listed(names.keys)).isEmpty)
  }
}
