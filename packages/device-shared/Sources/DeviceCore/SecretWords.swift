import Foundation

/// What in the owner's words looks like a secret, as the web reads them (`mayKeep` and `mayBeginSecret` in
/// shared/src/secretshapes.ts, held to one table with it): words that only may hold one are not written to disk here,
/// and live in memory alone.
public enum SecretWords {
  /// The longest words that are kept, in UTF-16 units as the web counts.
  public static let mostKept = 20_000

  /// Whether words may be written on this device, a link in them included.
  public static func mayKeep(_ text: String) -> Bool {
    guard text.utf16.count <= mostKept else { return false }
    var rest = "", from = text.startIndex
    while let all = text.range(of: link, options: .regularExpression, range: from..<text.endIndex) {
      let end = text.range(of: afterLink, options: .regularExpression, range: all)?.lowerBound ?? all.upperBound
      guard isPlain(link: String(text[all.lowerBound..<end])) else { return false }
      rest += "\(text[from..<all.lowerBound])link\(text[end..<all.upperBound])"
      from = all.upperBound
    }
    return holdsNone(rest + text[from...])
  }

  private static let link = #"[A-Za-z][A-Za-z0-9+.-]*://[^\s<>"'`]+"#
  /// What stands after a link and is not of it.
  private static let afterLink = #"[.,;:!?)\]}]+\z"#
  /// Parts of a path that whoever has the link gets in by.
  private static let waysIn: Set = [
    "reset", "password-reset", "reset-password", "verify", "confirm", "activate", "magic", "invite", "join", "login", "signin", "auth", "oauth", "callback", "token", "tokens", "hook", "hooks",
    "webhook", "webhooks", "share", "unsubscribe",
  ]
  private static let secretName = "(?i)pass|pwd|token|key|sig|secret|auth|code|otp|session|jwt|cred|invite|hash|ticket"

  /// Whether a link only says where something is: no name and password in it, no key, and none to a place that lets in
  /// whoever has it.
  private static func isPlain(link: String) -> Bool {
    func has(_ text: some StringProtocol, _ pattern: String) -> Bool { text.range(of: pattern, options: .regularExpression) != nil }
    guard let scheme = link.range(of: "^(?i)https?://", options: .regularExpression), !link.contains("%") else { return false }
    let whole = link[scheme.upperBound...].split(separator: "#", maxSplits: 1, omittingEmptySubsequences: false)
    guard whole.count == 1 || has(whole[1], #"\A[A-Za-z_-]{0,40}\z"#) else { return false }
    let asked = whole[0].split(separator: "?", maxSplits: 1, omittingEmptySubsequences: false)
    let parts = asked[0].split(separator: "/", omittingEmptySubsequences: false)
    guard !asked[0].contains(";"), has(parts[0], #"\A[^:@]+(?::[0-9]{1,5})?\z"#), !parts.dropFirst().contains(where: { waysIn.contains($0.lowercased()) }) else { return false }
    let pairs = asked.dropFirst().flatMap { $0.split { "&;".contains($0) } }
    let names = pairs.compactMap { $0.split(separator: "=", omittingEmptySubsequences: false).first }
    guard !pairs.contains(where: { $0.split { "=/".contains($0) }.contains { waysIn.contains($0.lowercased()) } }) else { return false }
    guard !names.contains(where: { has($0, secretName) }), !keys.contains(where: { has(link, "(?<![A-Za-z0-9_-])\($0)") }), !cardIn(link, spaced: true) else { return false }
    return whole[0].split { !($0.isASCII && ($0.isLetter || $0.isNumber)) }.allSatisfy { piece in
      let letters = piece.contains(where: \.isLetter), digits = piece.contains(where: \.isNumber)
      return letters && digits ? piece.count <= 11 : letters ? piece.count <= 24 : !(13...16).contains(piece.count)
    }
  }

  private static func holdsNone(_ text: String) -> Bool {
    !values.contains { text.range(of: $0, options: .regularExpression) != nil }
      && text.range(of: named, options: [.regularExpression, .caseInsensitive]) == nil && !cardIn(text)
  }

  /// Whether words being typed end in what may be the start of a secret: they are not written until it is known.
  public static func mayBegin(_ text: String) -> Bool { text.suffix(200).range(of: begun, options: .regularExpression) != nil }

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
    // A name and password before a host, with no scheme.
    #"[^\s:@/]:\S{1,128}@[A-Za-z0-9]"#,
  ]
  private static let named =
    #"(?<![A-Za-z0-9])(?:pass(?:word|wd|code|phrase)|pwd|pw|pin|cvc|cvv|secret|token|api[_ -]?key)["'`]?(?:\s+(?:is|was)\s+|\s*[:=]\s*|\s+[-\x{2013}\x{2014}]\s+)["'`]?[^\s"'`]"#
  private static let begun =
    #"(?:[0-9][^0-9A-Za-z]{0,3}){5,}\z|(?<![A-Za-z0-9_-])(?:[spr]k[-_]|gh[pousr]_|github_|xox[a-z]-|AKIA|AIza|glpat-|eyJ)\S*\z|-----BEGIN[A-Z ]*\z"#
  /// Digits with up to three of anything between them but letters: spaces, dashes, dots, a new line.
  private static let digits = "[0-9](?:[^0-9A-Za-z]{0,3}[0-9])+"
  /// How a card's number begins, by its issuer.
  private static let issued = "^(?:4|5[1-5]|2[2-7]|3[04-9]|6)"

  /// `spaced`: only one in several groups.
  private static func cardIn(_ text: String, spaced: Bool = false) -> Bool {
    let text = text.replacingOccurrences(of: "(?i)%20|%c2%a0", with: " ", options: .regularExpression)
    var from = text.startIndex
    while let run = text.range(of: digits, options: .regularExpression, range: from..<text.endIndex) {
      let groups = text[run].split { !("0"..."9").contains($0) }.map(String.init)
      if !spaced || groups.count > 1, cardAmong(groups) { return true }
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
