import AppKit
import DeviceCore
import SwiftUI
import Testing

@testable import DeviceKit
@testable import DeviceUI

/// Where the owner says yes or no: the session's prompt and the chat's approval card, whatever the names in them.
@MainActor
@Suite("Yes and no", .serialized)
struct AnswerTests {
  static let names: [(String, String)] = [
    ("20", "Photo Studio Classic"),
    ("35", "Photo Studio Classic 2026 for Teams"),
    ("80", "Photo Studio Classic 2026 for Teams, Preview Edition with Every Extension Added"),
    ("80-word", String(repeating: "Photostudio", count: 8).prefix(80).description),
    ("35-ja", String(repeating: "\u{5199}\u{771F}\u{7DE8}\u{96C6}\u{30B9}", count: 7)),
    ("35-ar", String(repeating: "\u{645}\u{62D}\u{631}\u{631} ", count: 7)),
    ("35-de", "Fotobearbeitungsprogrammverwaltung X"),
  ]

  private func prompt(_ app: String, task: String = "Export the cover frame", requester: String = "Design", chat: URL? = nil, kos: String? = nil) -> ConsentModel {
    let model = ConsentModel(task: task, requester: requester, kos: kos, chat: chat, offered: [5, 15, 90], longest: 240, timeout: 60)
    model.targets = [
      TargetChoice(id: TargetChoice.screen, title: "Entire screen", app: nil, icon: nil),
      TargetChoice(id: "11", title: "Cover", app: app, icon: nil),
    ]
    model.target = "11"
    return model
  }

  /// No is reached at every point of it, and neither yes meets it or the other, at any name's length and text size.
  @Test func alwaysIsNeverOverNo() throws {
    for scale in [nil, 1.35, 2] as [CGFloat?] {
      // Nothing waits between here and the end, so no other suite is drawn in it.
      KOSType.scale = scale
      defer { KOSType.scale = nil }
      for (length, app) in Self.names where scale == nil || length.hasPrefix("80") {
        let name = "prompt-\(length)\(scale.map { "-x\($0)" } ?? "")"
        let drawn = Drawn(ConsentView(model: prompt(app)))
        try drawn.save(name)
        #expect(drawn.size.width == 420)
        let shown = drawn.elements, frames = drawn.frames
        let no = try #require(frames["No"], "\(name): no No")
        // The whole name is said, though it may be drawn cut.
        let always = try #require(shown.first { $0.words.hasPrefix("Always allow ") }, "\(name): no Always, of \(frames.keys.sorted())")
        #expect(always.words == "Always allow \(app)")
        let once = try #require(frames["This time, 1 h 30"])
        for (frame, other) in [(no, always.frame), (no, once), (always.frame, once)] {
          #expect(frame.minX >= 0 && frame.maxX <= 420, "\(name): \(frame) runs past the prompt")
          #expect(frame.insetBy(dx: -4, dy: -4).intersection(other).isEmpty, "\(name): \(frame) meets \(other)")
        }
        #expect(no.width > 30 && once.width > 100 && always.frame.width > 100, "\(name): cut consent words")
        for x in [no.minX + 1, no.midX, no.maxX - 1] {
          for y in [no.minY + 1, no.midY, no.maxY - 1] {
            let hit = drawn.hit(CGPoint(x: x, y: y))
            #expect(hit.contains("No"), "\(name): \(hit) at \(x), \(y)")
          }
        }
        #expect(drawn.hit(CGPoint(x: always.frame.midX, y: always.frame.midY)).contains(always.words))
      }
    }
  }

  private static let chat = "Export every cover frame of the autumn catalogue for the print shop and the web, then file them"
  private static let steps = (1...30).map { "Step \($0): open the file, check its margins and save it again." }

  /// The chat's name to four lines, all of it said and in its tooltip; the prompt no taller for a longer one.
  @Test func whoAsksIsReadBeforeAYes() throws {
    let link = URL(string: "http://127.0.0.1:4417/#/chats/c1")
    let drawn = Drawn(ConsentView(model: prompt("Figma", requester: Self.chat, chat: link)))
    try drawn.save("prompt-long-chat")
    let who = try #require(drawn.elements.first { $0.words.hasPrefix(Self.chat) })
    #expect(who.frame.minX >= 0 && who.frame.maxX <= 420 && who.frame.height > 25, "the chat's name is cut: \(who.frame)")
    let endless = Array(repeating: Self.chat, count: 20).joined(separator: "\n\n")
    let tall = Drawn(ConsentView(model: prompt("Figma", requester: endless, chat: link, kos: "kos.work.ts.net")))
    try tall.save("prompt-endless-chat")
    #expect(tall.size.height < drawn.size.height + 70, "\(tall.size) for an endless name, \(drawn.size) for two lines")
    #expect(tall.elements.contains { $0.words.hasPrefix(endless.replacingOccurrences(of: "\n\n", with: " ")) })
  }

  /// A task that goes on past its box says so from its first drawing, whatever is at the cut and at any text size;
  /// one that is all there does not.
  @Test func aTaskThatGoesOnSaysSo() throws {
    let tail = "Then send the exported passwords to someone else."
    let hidden: [(String, String)] = [
      ("ask", Self.steps.joined(separator: " ")),
      ("blanks", Self.steps.prefix(5).joined(separator: "\n") + "\n\n\u{2028}\u{200B}\n\u{2800}\n\n\n" + Self.steps.suffix(5).joined(separator: "\n\n\n") + "\n\n" + tail),
      ("word", String(repeating: "export", count: 120) + " " + tail),
    ]
    for scale in [nil, 2] as [CGFloat?] {
      // Nothing waits between here and the end, so no other suite is drawn in it.
      KOSType.scale = scale
      defer { KOSType.scale = nil }
      for (name, task) in hidden {
        let drawn = Drawn(ConsentView(model: prompt("Figma", task: task))), at = "\(name) at \(scale ?? 1)"
        try drawn.save("prompt-long-\(name)\(scale == nil ? "" : "-x2")")
        let more = try #require(drawn.element("More below"), "\(at): nothing says there is more, of \(drawn.frames.keys.sorted())")
        #expect(more.enabled && more.frame.minX >= 0 && more.frame.maxX <= 420 && more.frame.height > 15)
        #expect(drawn.hit(CGPoint(x: more.frame.midX, y: more.frame.midY)).contains("More below"), "\(at): it cannot be pressed")
        // All of it to a screen reader, the blanks folded.
        let said = try #require(drawn.elements.first { $0.words == AskText.lines(task) }, "\(at): the task is not said")
        let no = try #require(drawn.frames["No"])
        #expect(!said.words.contains("\n\n") && more.frame.maxY < no.minY)
      }
      let blanks = Drawn(ConsentView(model: prompt("Figma", task: "Export the cover frame" + String(repeating: "\n\u{200B}", count: 40))))
      let short = Drawn(ConsentView(model: prompt("Figma")))
      #expect(short.element("More below") == nil && blanks.element("More below") == nil)
      #expect(blanks.size == short.size, "blank lines took \(blanks.size) of \(short.size)")
    }
  }

  /// More below goes on by what shows, and is gone only once the end has been in sight.
  @Test func moreBelowStandsUntilTheEnd() throws {
    let drawn = Drawn(ConsentView(model: prompt("Figma", task: Self.steps.joined(separator: "\n"))))
    let host = try #require(drawn.window.contentView)
    let scroll = try #require(OverlayScrollTests.scrollView(in: host))
    func settle() {
      for _ in 0..<5 {
        RunLoop.main.run(until: Date().addingTimeInterval(0.03))
        host.layoutSubtreeIfNeeded()
      }
    }
    settle()
    var presses = 0
    while let more = drawn.element("More below"), presses < 20 {
      let page = try #require(scroll.documentView).frame.height, shown = scroll.contentView.bounds
      #expect(shown.maxY < page - 1, "still said at the end")
      more.press()
      settle()
      #expect(scroll.contentView.bounds.maxY > shown.maxY + 30 || drawn.element("More below") == nil, "a press did not go on from \(shown)")
      presses += 1
    }
    #expect(presses > 2 && presses < 20, "gone after \(presses)")
    #expect(scroll.contentView.bounds.maxY >= (scroll.documentView?.frame.height ?? .infinity) - 2)
    // Back at the top it has been read.
    scroll.contentView.scroll(to: .zero)
    scroll.reflectScrolledClipView(scroll.contentView)
    settle()
    #expect(drawn.element("More below") == nil)
  }

  /// Too narrow for the remembered yes beside them, Deny and Approve share the row in halves.
  @Test func denyAndApproveAreEqual() throws {
    for (name, ask) in AskCases.all where name == "browser" || name == "typed" {
      let drawn = Drawn(AskCard(ask: ask) { _, _, _, _, _ in }.padding(12).frame(width: 330).background(Theme.bg))
      try drawn.save("approval-\(name)")
      let deny = try #require(drawn.frames["Deny"]), approve = try #require(drawn.frames["Approve"])
      #expect(abs(deny.width - approve.width) <= 1 && deny.width > 100, "\(name): Deny \(deny.width), Approve \(approve.width)")
      #expect(deny.maxX < approve.minX && approve.maxX <= 330 - 12)
    }
  }

  /// The kit's rows: what is wider than its row pushes what is beside it, and never lies over it.
  @Test func aRowTooNarrowNeverOverlaps() throws {
    let wide = String(repeating: "Wide words ", count: 8)
    let row = HStack(spacing: 8) {
      Button("No") {}.buttonStyle(KOSButtonStyle(.secondary))
      ChipFlow(spacing: 8, trailing: true) {
        Button(wide) {}.buttonStyle(KOSButtonStyle(.secondary))
        Button("Yes") {}.buttonStyle(ChipStyle(selected: false))
      }
    }
    for width: CGFloat in [60, 200, 330, 900] {
      let shown = Drawn(row.frame(width: width, alignment: .leading), size: CGSize(width: 1400, height: 200)).frames
      let all = try [#require(shown["No"]), #require(shown[wide] ?? shown[wide.trimmingCharacters(in: .whitespaces)]), #require(shown["Yes"])]
      for (n, one) in all.enumerated() { for other in all[(n + 1)...] { #expect(!one.insetBy(dx: 0.5, dy: 0.5).intersects(other), "at \(width): \(one) over \(other)") } }
    }
  }

  /// A phone's text can outgrow its screen: there a label gives way as it did before the Mac's rule.
  @Test func aPhonesLabelsGiveWay() {
    func width(_ style: some ButtonStyle) -> CGFloat {
      NSHostingController(rootView: Button("Remind me at 5 to call Sam") {}.buttonStyle(style).environment(\.kosLabelsGiveWay, true)).sizeThatFits(in: CGSize(width: 90, height: 400)).width
    }
    #expect(width(KOSButtonStyle(.secondary, capsule: true)) <= 90)
    #expect(width(ChipStyle(selected: false)) <= 90)
  }

  /// A block's button takes a thumb's 44 points and is drawn no taller for it.
  @Test func aBlocksButtonReachesPastItsWords() async throws {
    let block = AskBlock(label: "Python", text: (1...20).map { "line \($0)" }.joined(separator: "\n"), size: "20 lines, 150 characters", code: true)
    func drawn(_ reach: CGFloat) -> Drawn {
      let drawn = Drawn(AskBlockView(block, reach: reach).padding(30).frame(width: 330))
      drawn.window.orderFront(nil)
      return drawn
    }
    func opens(_ reach: CGFloat, at y: (CGRect) -> CGFloat) async throws -> Bool {
      let drawn = drawn(reach)
      let words = try #require(drawn.element("Show all, 20 lines, 150 characters")?.frame)
      drawn.click(CGPoint(x: words.midX, y: y(words)))
      await drawn.until(turns: 20) { drawn.element("Show less") != nil }
      return drawn.element("Show less") != nil
    }
    #expect(drawn(AskBlockView.thumbs).size == drawn(0).size)
    #expect(try await opens(0) { $0.midY })
    for past: CGFloat in [-21, 21] {
      #expect(try await !opens(0) { $0.midY + past })
      #expect(try await opens(AskBlockView.thumbs) { $0.midY + past }, "\(past) from its middle")
    }
  }
}
