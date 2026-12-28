import Foundation

/// What in the owner's words looks like a secret, as the web reads them (`mayKeep` and `mayBeginSecret` in
/// shared/src/secretshapes.ts, held to one table with it): words that only may hold one are not written to disk here,
/// and live in memory alone.
public enum SecretWords {
  /// Whether words may be written on this device.
  public static func mayKeep(_ text: String) -> Bool {
    !values.contains { text.range(of: $0, options: .regularExpression) != nil }
      && text.range(of: named, options: [.regularExpression, .caseInsensitive]) == nil && !cardIn(text)
  }

  /// Whether words being typed end in what may be the start of a secret: they are not written until it is known.
  public static func mayBegin(_ text: String) -> Bool { text.range(of: begun, options: .regularExpression) != nil }

  private static let keys = [
    "sk_live_[A-Za-z0-9]{8,}", "sk_test_[A-Za-z0-9]{8,}", "sk-[A-Za-z0-9_-]{16,}", "ghp_[A-Za-z0-9]{20,}", "gho_[A-Za-z0-9]{20,}",
    "github_pat_[A-Za-z0-9_]{20,}", "xox[a-z]-[A-Za-z0-9-]{10,}", "AKIA[0-9A-Z]{16}", "AIza[0-9A-Za-z_-]{35}", "glpat-[A-Za-z0-9_-]{20,}",
  ]
  private static let values = keys.map { "(?<![A-Za-z0-9_-])\($0)" } + [
    #"(?i)(?<![A-Za-z0-9_])Bearer\s+[A-Za-z0-9_.~+/=-]{16,}"#,
    #"(?<![A-Za-z0-9_])[A-Z][A-Z0-9]*_[A-Z0-9_]+=\S"#,
    #"(?<![A-Za-z0-9_])(?:sk|pk|rk)-[A-Za-z0-9_-]{8,}"#,
    #"(?<![A-Za-z0-9_])gh[pousr]_[A-Za-z0-9]{16,}"#,
    #"(?<![A-Za-z0-9_])xox[abprs]-[A-Za-z0-9_-]{8,}"#,
    #"(?<![A-Za-z0-9_])AIza[A-Za-z0-9_-]{30,}"#,
    #"(?<![A-Za-z0-9_])eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+"#,
    // A long run of letters and digits mixed is a key or a token, not a word.
    #"(?<![A-Za-z0-9_])(?=[A-Za-z0-9_+/=-]*[0-9])(?=[A-Za-z0-9_+/=-]*[A-Za-z])[A-Za-z0-9_+/=-]{24,}"#,
    "-----BEGIN [A-Z ]*PRIVATE KEY",
  ]
  private static let named =
    #"(?<![A-Za-z0-9])(?:pass(?:word|wd|code|phrase)|pwd|pw|pin|cvc|cvv|secret|token|api[_ -]?key)["'`]?(?:\s+(?:is|was)\s+|\s*[:=]\s*|\s+[-\x{2013}\x{2014}]\s+)["'`]?[^\s"'`]"#
  private static let begun =
    #"(?:[0-9][^0-9A-Za-z]{0,3}){5,}\z|(?<![A-Za-z0-9_-])(?:[spr]k[-_]|gh[pousr]_|github_|xox[a-z]-|AKIA|AIza|glpat-|eyJ)\S*\z|-----BEGIN[A-Z ]*\z"#
  /// Digits with up to three of anything between them but letters: spaces, dashes, dots, a new line.
  private static let digits = "[0-9](?:[^0-9A-Za-z]{0,3}[0-9])+"
  /// How a card's number begins, by its issuer.
  private static let issued = "^(?:4|5[1-5]|2[2-7]|3[04-9]|6)"

  private static func cardIn(_ text: String) -> Bool {
    let text = text.replacingOccurrences(of: "(?i)%20|%c2%a0", with: " ", options: .regularExpression)
    var from = text.startIndex
    while let run = text.range(of: digits, options: .regularExpression, range: from..<text.endIndex) {
      if cardAmong(text[run].split { !("0"..."9").contains($0) }.map(String.init)) { return true }
      from = run.upperBound
    }
    return false
  }

  /// Whether some whole groups of a row of digits pass as a card, wherever in it, or a card stands at an end of one long group.
  private static func cardAmong(_ groups: [String]) -> Bool {
    groups.indices.contains { from in
      let group = groups[from]
      if group.count > 16, [14, 15, 16].contains(where: { size in [group.prefix(size), group.suffix(size)].contains { $0.range(of: issued, options: .regularExpression) != nil && luhn($0) } }) { return true }
      var digits = ""
      for next in groups[from...] {
        digits += next
        if digits.count > 19 { return false }
        if digits.count >= 13, luhn(digits[...]) { return true }
      }
      return false
    }
  }

  /// Whether digits pass the check every card number does.
  private static func luhn(_ digits: Substring) -> Bool {
    digits.compactMap(\.wholeNumberValue).reversed().enumerated().reduce(0) { sum, next in
      let d = next.offset % 2 == 1 ? next.element * 2 : next.element
      return sum + (d > 9 ? d - 9 : d)
    } % 10 == 0
  }
}
