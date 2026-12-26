import Testing

@testable import DeviceCore

/// The words of an ask, folded so none of them can hide the rest.
@Suite("Ask text")
struct AskTextTests {
  @Test func plainWordsStayAsWritten() {
    for words in ["Export the cover frame", "Step 1: open it.\nStep 2: save it.", "\u{645}\u{631}\u{62D}\u{628}\u{627} (1)", "\u{5199}\u{771F}\u{3092}\u{958B}\u{304F}", "cafe\u{301}", "\u{645}\u{6CC}\u{200C}\u{62E}\u{648}\u{627}\u{647}\u{645}", "\u{1F469}\u{200D}\u{1F4BB} \u{2764}\u{FE0F} \u{1F3F3}\u{FE0F}\u{200D}\u{1F308}"] {
      #expect(AskText.lines(words) == words)
    }
  }

  @Test func everyBreakIsOneAndNoLineIsBlank() {
    for gap in ["\n\n\n", "\r\n\r\n", "\u{2028}\u{2029}", "\u{85}\u{0B}\u{0C}", "\n \t\u{A0}\n", "\n\u{200B}\n\u{3164}\n\u{2800}\n", "\n\u{FEFF}\u{202E}\n\u{115F}\n"] {
      #expect(AskText.lines("One" + gap + "two") == "One\ntwo", "\(gap.unicodeScalars.map(\.value))")
      #expect(AskText.line("One" + gap + "two") == "One two")
      #expect(AskText.lines(gap + "One" + gap) == "One")
    }
  }

  @Test func whatHasNoShapeIsGone() {
    #expect(AskText.lines("One   \t\u{3000}\u{2003}two") == "One two")
    #expect(AskText.lines("sa\u{200B}fe \u{202E}txt.exe\u{202C} \u{2066}x\u{2069}\u{AD}y") == "safe txt.exe xy")
    #expect(AskText.lines("a\u{200D}\u{200D}\u{200D}\u{200C}b") == "a\u{200D}b")
    #expect(AskText.lines("a" + String(repeating: "\u{301}", count: 40)).unicodeScalars.count == 5)
    #expect(AskText.lines("\u{200B}\n\u{3164}\u{2800}").isEmpty)
  }
}
