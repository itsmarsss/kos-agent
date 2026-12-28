import Foundation

/// What in the owner's words looks like a secret, as the web reads them (shared/src/secretwords.ts, held to one table
/// with it): a card number, a key by its prefix, or a "password: ..." line. Such words are never written to disk here.
public enum SecretWords {
  public static func any(in text: String) -> Bool {
    keys.contains { text.range(of: $0, options: .regularExpression) != nil }
      || text.range(of: password, options: [.regularExpression, .caseInsensitive]) != nil
      || cardIn(text)
  }

  private static let keys = [#"\bsk-[A-Za-z0-9_-]{16,}"#, #"\bghp_[A-Za-z0-9]{20,}"#, #"\bxox[a-z]-[A-Za-z0-9-]{10,}"#, #"\bAKIA[0-9A-Z]{16}\b"#]
  private static let password = #"\bpass(?:word|wd)\s*[:=]\s*\S"#
  private static let card = #"(?<![\d-])\d(?:[ -]?\d){12,18}(?![\d-])"#

  private static func cardIn(_ text: String) -> Bool {
    var from = text.startIndex
    while let at = text.range(of: card, options: .regularExpression, range: from..<text.endIndex) {
      if luhn(text[at].compactMap(\.wholeNumberValue)) { return true }
      from = at.upperBound
    }
    return false
  }

  /// Whether digits pass the check every card number does.
  private static func luhn(_ digits: [Int]) -> Bool {
    digits.reversed().enumerated().reduce(0) { sum, next in
      let d = next.offset % 2 == 1 ? next.element * 2 : next.element
      return sum + (d > 9 ? d - 9 : d)
    } % 10 == 0
  }
}
