import AppKit
import SwiftUI
import Testing

@testable import DeviceKit
@testable import DeviceUI

/// The box is as tall as the lines it draws, whatever the last of them comes to.
@MainActor
@Suite("Field lines")
struct FieldLinesTests {
  private struct Box: View {
    let words: String
    let width: CGFloat
    let counted: Bool

    var body: some View {
      let field = TextField("", text: .constant(words), axis: .vertical).textFieldStyle(.plain).lineLimit(1...12).font(.kos(.body)).foregroundStyle(.black)
      Group { if counted { FieldLines { field } } else { field } }.frame(width: width)
    }
  }

  private func height(_ words: String, _ width: CGFloat, counted: Bool = true) -> CGFloat {
    NSHostingView(rootView: Box(words: words, width: width, counted: counted)).fittingSize.height
  }

  /// How many lines have ink, in a box with room for more.
  private func inked(_ words: String, _ width: CGFloat, line: CGFloat) throws -> Int {
    let view = NSHostingView(rootView: Box(words: words, width: width, counted: true).frame(height: line * 4, alignment: .top).background(.white))
    view.frame = CGRect(x: 0, y: 0, width: width, height: line * 4)
    view.layoutSubtreeIfNeeded()
    let image = try #require(view.bitmapImageRepForCachingDisplay(in: view.bounds))
    view.cacheDisplay(in: view.bounds, to: image)
    let scale = CGFloat(image.pixelsHigh) / view.bounds.height
    return (0..<4).filter { row in
      let from = Int((CGFloat(row) * line + 2) * scale), to = Int((CGFloat(row + 1) * line - 2) * scale)
      return (from..<to).contains { y in
        (0..<image.pixelsWide).contains { x in (image.colorAt(x: x, y: y)?.usingColorSpace(.deviceRGB)?.redComponent ?? 1) < 0.5 }
      }
    }.count
  }

  @Test func aLineThatJustFitsLeavesNoBlankOne() throws {
    let line = height("One", 280)
    for words in ["Make the chart on slide three a bar chart", "Tidy the title slide and then the one after it now"] {
      let own = NSAttributedString(string: words, attributes: [.font: NSFont.systemFont(ofSize: KOSType.body.scaled)]).size().width
      for width in stride(from: own.rounded(.up) - 6, through: own.rounded(.up) + 12, by: 1) {
        let lines = Int((height(words, width) / line).rounded()), drawn = try inked(words, width, line: line)
        #expect(lines == drawn, "\(words.prefix(12)) at \(width)")
      }
    }
  }

  @Test func theBoxStillStopsGrowingAtTwelve() {
    let lines = (1...20).map { "Line \($0)" }.joined(separator: "\n")
    let twelve = (1...12).map { "Line \($0)" }.joined(separator: "\n")
    #expect(height(lines, 280) == height(twelve, 280))
  }

  /// A form's field is as tall as its font's line, whatever the field in it says: now and then, on a busy Mac, one said
  /// two points more for as long as its window stood.
  @Test func aFormsFieldKeepsItsHeight() {
    func height<V: View>(_ view: V) -> CGFloat { NSHostingView(rootView: view.frame(width: 280)).fittingSize.height }
    let line = height(Text(verbatim: "Ag").font(.kos(.dense)))
    for said in [line - 4, line, line + 2, line + 20] {
      let field = Color.clear.frame(height: said)
      #expect(height(field) == said)
      #expect(height(field.modifier(OneLine(font: .kos(.dense), on: true))) == line)
      #expect(height(field.modifier(OneLine(font: .kos(.dense), on: false))) == said)
    }
    // What AppKit's own field says of itself, at rest or two points more on a busy Mac: holding it at the line changes no form.
    let bare = height(TextField("", text: .constant("")).textFieldStyle(.plain).font(.kos(.dense)))
    #expect(bare == line || bare == line + 2, "\(bare), a line \(line)")
  }
}
