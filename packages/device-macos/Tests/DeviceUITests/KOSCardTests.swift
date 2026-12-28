import AppKit
import DeviceCore
import SwiftUI
import Testing

@testable import DeviceUI

/// A KOS's card as the owner presses it.
@MainActor
@Suite("A KOS's card", .serialized)
struct KOSCardTests {
  private static let host = "kos.example.ts.net"

  private func entry(_ link: LinkState = .connected, id: String = "d1", askFirst: Bool = true) -> KOSEntry {
    KOSEntry(id: id, host: Self.host, dashboard: URL(string: "https://\(Self.host)"), deviceName: "Test Mac", link: link, askFirst: askFirst)
  }

  private func window(_ model: HomeModel, open: [String: CardOpen] = [:], menu: String? = nil) -> Drawn {
    model.screenGranted = true
    model.inputGranted = true
    return Drawn(HomeView(model: model, open: open, menu: menu), size: CGSize(width: HomeView.width, height: HomeView.height))
  }

  /// Presses what `words` names, once it is there.
  private func press(_ words: String, in drawn: Drawn) async throws {
    await drawn.until { drawn.element(words) != nil }
    #expect(try #require(drawn.element(words), "no \(words)").press(), "\(words)")
  }

  @Test func theMenuOpensAndEveryLineIsThere() async throws {
    let model = HomeModel()
    model.kos = [entry()]
    let drawn = window(model)
    let more = try #require(drawn.element("\(Self.host)'s actions"))
    #expect(more.press())
    let lines = ["As Test Mac", "Ask before each session", "Dashboard", "Change address", "Disconnect", "Unpair"]
    await drawn.until { lines.allSatisfy { drawn.element($0) != nil } }
    await drawn.turns()
    for words in lines {
      let line = try #require(drawn.frames[words], "\(words) is not in the menu")
      #expect(line.minY > more.frame.maxY && line.maxX <= HomeView.width - 12, "\(words)")
    }
    #expect(drawn.element("Connect") == nil)
  }

  /// Off, it is asked first, and Keep asking leaves it as it was; on, it is on at once.
  @Test func askingIsTurnedOffOnlyOnceAnswered() async throws {
    let model = HomeModel()
    model.kos = [entry()]
    var set: [Bool] = []
    model.actions.setAskFirst = { set.append($1) }
    let asking = window(model, menu: "d1")
    try await press("Ask before each session", in: asking)
    await asking.until { asking.element(ConfirmWords.stopAsking.words) != nil }
    await asking.turns()
    #expect(set.isEmpty && asking.element(ConfirmWords.stopAsking.words) != nil)
    try await press("Keep asking", in: asking)
    await asking.until { asking.element(ConfirmWords.stopAsking.words) == nil }
    await asking.turns()
    #expect(set.isEmpty && asking.element(ConfirmWords.stopAsking.words) == nil)

    let off = window(model, open: ["d1": .stopAsking])
    try await press("Stop asking", in: off)
    #expect(set == [false])

    model.kos = [entry(askFirst: false)]
    let on = window(model, menu: "d1")
    try await press("Ask before each session", in: on)
    #expect(set == [false, true])
  }

  @Test func unpairIsAskedInTheCard() async throws {
    let model = HomeModel()
    model.kos = [entry()]
    var unpaired: [String] = []
    model.actions.unpair = { unpaired.append($0) }
    let drawn = window(model, menu: "d1")
    try await press("Unpair", in: drawn)
    await drawn.until { drawn.element(ConfirmWords.unpair(Self.host).words) != nil }
    await drawn.turns()
    #expect(unpaired.isEmpty && drawn.element(ConfirmWords.unpair(Self.host).words) != nil)
    #expect(try #require(drawn.element("Unpair")).press())
    #expect(unpaired == ["d1"])
  }

  /// A menu left open while its KOS changed: Disconnect is never read as Connect, and one gone takes its menu with it.
  @Test func aMenuDoesWhatItSaid() async throws {
    let model = HomeModel()
    model.kos = [entry()]
    var did: [String] = []
    model.actions.connect = { did.append("connect \($0)") }
    model.actions.disconnect = { did.append("disconnect \($0)") }
    let drawn = window(model, menu: "d1")
    await drawn.until { drawn.element("Disconnect") != nil }
    let line = try #require(drawn.element("Disconnect"))
    model.kos = [entry(.disconnected)]
    _ = line.press()
    #expect(!did.contains("connect d1"))
    // Drawn again as it is now, and still nothing dialled.
    await drawn.until { drawn.element("Connect") != nil }
    await drawn.turns()
    #expect(!did.contains("connect d1") && drawn.element("Connect") != nil)
    model.kos = [entry(id: "d2")]
    await drawn.until { drawn.element("As Test Mac") == nil }
    #expect(drawn.element("As Test Mac") == nil)
  }

  /// An address being tried is not given up for a question asked meanwhile, whatever is answered.
  @Test func aQuestionLeavesTheAddressBeingTried() async throws {
    let model = HomeModel()
    model.kos = [entry(.notThere)]
    var cancelled = false
    var ended: CheckedContinuation<Void, Never>?
    model.actions.changeAddress = { _, _ in
      await withTaskCancellationHandler { await withCheckedContinuation { ended = $0 } } onCancel: { Task { @MainActor in cancelled = true } }
      return "No answer."
    }
    let drawn = window(model, open: ["d1": .address])
    try await press("Change", in: drawn)
    await drawn.until { ended != nil }
    #expect(ended != nil)
    try await press("\(Self.host)'s actions", in: drawn)
    try await press("Unpair", in: drawn)
    await drawn.until { drawn.element(ConfirmWords.unpair(Self.host).words) != nil }
    await drawn.turns()
    #expect(drawn.element(ConfirmWords.unpair(Self.host).words) != nil && drawn.element("KOS address") != nil)
    // The question's own Cancel is the first of the two.
    #expect(try #require(drawn.elements.first { $0.words == "Cancel" }).press())
    await drawn.until { drawn.element(ConfirmWords.unpair(Self.host).words) == nil }
    await drawn.turns()
    #expect(drawn.element(ConfirmWords.unpair(Self.host).words) == nil && !cancelled)
    ended?.resume()
    await drawn.until { drawn.element("No answer.") != nil }
    #expect(drawn.element("No answer.") != nil)
  }

  /// Down: its reason, the one button, and nothing else to press for it.
  @Test func eachReasonHasItsOneButton() async throws {
    let model = HomeModel()
    var did: [String] = []
    model.actions.connect = { did.append("connect \($0)") }
    model.actions.reconnect = { did.append("reconnect \($0)") }
    let cases: [(LinkState, String, String?)] = [
      (.offline("Down."), "Try now", "reconnect d1"), (.replaced, "Try now", "reconnect d1"), (.disconnected, "Connect", "connect d1"),
      (.notThere, "Change address", nil), (.removed, "Pair again", nil), (.untrusted, "Pair again", nil), (.addressRefused, "Pair again", nil),
    ]
    for (link, button, call) in cases {
      did = []
      model.endPairing()
      model.kos = [entry(link)]
      let drawn = window(model)
      let why = try #require(LinkWords(link, host: Self.host).why)
      await drawn.until { drawn.element(why) != nil }
      #expect(drawn.element(why) != nil, "\(link)")
      try await press(button, in: drawn)
      #expect(did == (call.map { [$0] } ?? []), "\(link)")
      switch button {
      case "Change address":
        await drawn.until { drawn.element("Change") != nil && drawn.element("Change address") == nil }
        #expect(drawn.element("Change") != nil && drawn.element("Change address") == nil)
      case "Pair again":
        await drawn.until { drawn.element("Pair again with \(Self.host)") != nil && drawn.element("Pair again") == nil }
        #expect(drawn.element("Pair again with \(Self.host)") != nil && drawn.element("Pair again") == nil)
      default: await drawn.turns()
      }
    }
    model.endPairing()
    model.kos = [entry(.outdated)]
    let update = window(model)
    await update.until { update.element("KOS speaks a newer protocol. Update KOS for Mac.") != nil }
    await update.turns()
    #expect(update.element("KOS speaks a newer protocol. Update KOS for Mac.") != nil)
    #expect(Cure.allCases.allSatisfy { update.element($0.rawValue) == nil })
  }

  /// Paused here, the head says it and ends it, whatever the lines are.
  @Test func thePauseIsInTheHeadAndTheCard() async throws {
    let model = HomeModel()
    model.kos = [entry(), entry(id: "d2")]
    #expect(window(model).element("2 KOS") != nil)
    var paused: [Bool] = []
    model.actions.setPausedHere = { paused.append($0) }
    model.pausedHere = true
    let drawn = window(model)
    #expect(drawn.element("Paused") != nil && drawn.element("2 KOS") == nil && drawn.element("Nothing starts here. Chat still works.") != nil)
    #expect(try #require(drawn.element("End pause")).press())
    #expect(paused == [false])
  }
}
