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

  private func settle() async throws {
    try await Task.sleep(for: .milliseconds(400))
  }

  @Test func theMenuOpensAndEveryLineIsThere() async throws {
    let model = HomeModel()
    model.kos = [entry()]
    let drawn = window(model)
    let more = try #require(drawn.element("\(Self.host)'s actions"))
    #expect(more.press())
    try await settle()
    for words in ["As Test Mac", "Ask before each session", "Dashboard", "Change address", "Disconnect", "Unpair"] {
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
    try await settle()
    #expect(try #require(asking.element("Ask before each session")).press())
    try await settle()
    #expect(set.isEmpty && asking.element(ConfirmWords.stopAsking.words) != nil)
    #expect(try #require(asking.element("Keep asking")).press())
    try await settle()
    #expect(set.isEmpty && asking.element(ConfirmWords.stopAsking.words) == nil)

    let off = window(model, open: ["d1": .stopAsking])
    try await settle()
    #expect(try #require(off.element("Stop asking")).press())
    #expect(set == [false])

    model.kos = [entry(askFirst: false)]
    let on = window(model, menu: "d1")
    try await settle()
    #expect(try #require(on.element("Ask before each session")).press())
    #expect(set == [false, true])
  }

  @Test func unpairIsAskedInTheCard() async throws {
    let model = HomeModel()
    model.kos = [entry()]
    var unpaired: [String] = []
    model.actions.unpair = { unpaired.append($0) }
    let drawn = window(model, menu: "d1")
    try await settle()
    #expect(try #require(drawn.element("Unpair")).press())
    try await settle()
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
    try await settle()
    let line = try #require(drawn.element("Disconnect"))
    model.kos = [entry(.disconnected)]
    _ = line.press()
    #expect(!did.contains("connect d1"))
    try await settle()
    model.kos = [entry(id: "d2")]
    try await settle()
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
    try await settle()
    #expect(try #require(drawn.element("Change")).press())
    try await settle()
    #expect(ended != nil)
    #expect(try #require(drawn.element("\(Self.host)'s actions")).press())
    try await settle()
    #expect(try #require(drawn.element("Unpair")).press())
    try await settle()
    #expect(drawn.element(ConfirmWords.unpair(Self.host).words) != nil && drawn.element("KOS address") != nil)
    // The question's own Cancel is the first of the two.
    #expect(try #require(drawn.elements.first { $0.words == "Cancel" }).press())
    try await settle()
    #expect(drawn.element(ConfirmWords.unpair(Self.host).words) == nil && !cancelled)
    ended?.resume()
    try await settle()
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
      try await settle()
      #expect(drawn.element(try #require(LinkWords(link, host: Self.host).why)) != nil, "\(link)")
      #expect(try #require(drawn.element(button), "\(link)").press())
      #expect(did == (call.map { [$0] } ?? []), "\(link)")
      try await settle()
      switch button {
      case "Change address": #expect(drawn.element("Change") != nil && drawn.element("Change address") == nil)
      case "Pair again": #expect(drawn.element("Pair again with \(Self.host)") != nil && drawn.element("Pair again") == nil)
      default: break
      }
    }
    model.endPairing()
    model.kos = [entry(.outdated)]
    let update = window(model)
    try await settle()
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
