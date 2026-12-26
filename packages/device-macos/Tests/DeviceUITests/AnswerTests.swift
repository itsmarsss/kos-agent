import AppKit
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

  /// The chat's whole name, and a task of any length in a prompt no taller for it, all of it there to read.
  @Test func whoAsksAndForWhatCanBeReadWhole() throws {
    let chat = "Export every cover frame of the autumn catalogue for the print shop and the web, then file them"
    let long = (1...30).map { "Step \($0): open the file, check its margins and save it again." }.joined(separator: " ")
    let six = Drawn(ConsentView(model: prompt("Figma", task: (1...6).map { "Step \($0): open the file, check its margins and save it." }.joined(separator: " "))))
    let drawn = Drawn(ConsentView(model: prompt("Figma", task: long, requester: chat, chat: URL(string: "http://127.0.0.1:4417/#/chats/c1"), kos: "kos.work.ts.net")))
    try drawn.save("prompt-long-ask")
    try Drawn(ConsentView(model: prompt("Figma", requester: chat, chat: URL(string: "http://127.0.0.1:4417/#/chats/c1")))).save("prompt-long-chat")
    #expect(drawn.element(long) != nil)
    // A short one's box is its own height.
    let short = Drawn(ConsentView(model: prompt("Figma")))
    #expect(short.size.height < six.size.height - 50, "\(short.size) for one line, \(six.size) for six")
    let who = try #require(drawn.elements.first { $0.words.hasPrefix(chat) })
    #expect(who.frame.minX >= 0 && who.frame.maxX <= 420 && who.frame.height > 25, "the chat's name is cut: \(who.frame)")
    #expect(drawn.size.height < six.size.height + 60, "\(drawn.size) for a long task, \(six.size) for a short one")
  }

  /// Too narrow for the remembered yes beside them, Deny and Approve share the row in halves.
  @Test func denyAndApproveAreEqual() throws {
    for (name, ask) in AskCases.all where name == "browser" || name == "typed" {
      let drawn = Drawn(AskCard(ask: ask) { _, _, _, _ in }.padding(12).frame(width: 330).background(Theme.bg))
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
}
