/// Words the owner reads before a yes, written by a model something may be steering, as they are drawn: every line
/// break is one break, no line is blank, a run of spaces is one, and what has no shape of its own (zero-width marks,
/// fillers, the marks that turn text around) is gone, so nothing in them can push the rest out of sight or make it
/// look finished. The letters are otherwise as written.
public enum AskText {
  /// More marks than this on one letter climb over the lines around it.
  private static let marksMost = 4

  public static func lines(_ text: String) -> String {
    var out = String.UnicodeScalarView()
    // What is owed before the next letter: a space, or a break, which wins.
    var gap: Unicode.Scalar?
    var marks = 0
    for scalar in text.unicodeScalars {
      if breaks(scalar) {
        gap = "\n"
      } else if blank(scalar) {
        if gap == nil { gap = " " }
      } else if scalar.properties.isDefaultIgnorableCodePoint {
        // Joiners and emoji selectors shape the letter they follow: one is kept there, never a row of them.
        if gap == nil, let last = out.last, joins(scalar) || selects(scalar), !joins(last), !(selects(last) && selects(scalar)) { out.append(scalar) }
      } else {
        marks = [.nonspacingMark, .enclosingMark].contains(scalar.properties.generalCategory) ? marks + 1 : 0
        if marks > marksMost { continue }
        if let gap, !out.isEmpty { out.append(gap) }
        gap = nil
        out.append(scalar)
      }
    }
    return String(out)
  }

  /// The same on one line, for a name.
  public static func line(_ text: String) -> String {
    String(lines(text).map { $0 == "\n" ? " " : $0 })
  }

  private static func breaks(_ scalar: Unicode.Scalar) -> Bool {
    switch scalar.value {
    case 0x0A...0x0D, 0x85, 0x2028, 0x2029: true
    default: false
    }
  }

  /// A space of any width, a control, and the braille cell with no dots, which is drawn as one.
  private static func blank(_ scalar: Unicode.Scalar) -> Bool {
    scalar.properties.isWhitespace || scalar.properties.generalCategory == .control || scalar.value == 0x2800
  }

  private static func joins(_ scalar: Unicode.Scalar) -> Bool { scalar.value == 0x200C || scalar.value == 0x200D }
  private static func selects(_ scalar: Unicode.Scalar) -> Bool { scalar.value == 0xFE0E || scalar.value == 0xFE0F }
}
