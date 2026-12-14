import Foundation

/// An id in a reference (`@file:notes/a.md`, `@file:[uploads/a b.pdf]`), written and read as @kos/shared's mentions.ts
/// does: bare when it can be, else bracketed with "%", "]" and line breaks escaped, and read back with each run of
/// percent escapes decoded where it is valid, so any file name round-trips and a model's "%20" is the name's space.
public enum RefId {
  /// A plain id as a pattern: safe characters or percent escapes, not ending on a dot.
  public static let plain = #"(?:[\w.:/-]|%[0-9A-Fa-f]{2})*(?:\w|%[0-9A-Fa-f]{2})"#

  /// The id as a reference carries it.
  public static func encode(_ id: String) -> String {
    if id.range(of: #"^[A-Za-z0-9._/-]*(?::[A-Za-z0-9._/-]+)*[A-Za-z0-9_/-]$"#, options: .regularExpression) != nil { return id }
    var out = ""
    for c in id.unicodeScalars {
      switch c {
      case "%": out += "%25"
      case "]": out += "%5D"
      case "\r": out += "%0D"
      case "\n": out += "%0A"
      default: out.unicodeScalars.append(c)
      }
    }
    return "[\(out)]"
  }

  /// The id as written, back to the name it stands for; a "%" that is no valid escape stays as written.
  public static func decode(_ written: String) -> String {
    guard let re = try? NSRegularExpression(pattern: "(?:%[0-9A-Fa-f]{2})+") else { return written }
    var out = written
    for m in re.matches(in: written, range: NSRange(written.startIndex..., in: written)).reversed() {
      guard let run = Range(m.range, in: written), let decoded = written[run].removingPercentEncoding else { continue }
      out.replaceSubrange(run, with: decoded)
    }
    return out
  }

  /// A reference to one of the owner's things: `@<kind>:<id>`.
  public static func write(_ kind: String, _ id: String) -> String {
    "@\(kind):\(encode(id))"
  }
}
