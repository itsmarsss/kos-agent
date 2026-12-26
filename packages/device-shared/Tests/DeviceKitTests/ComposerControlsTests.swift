import AppKit
import DeviceCore
import Foundation
import SwiftUI
import Testing

@testable import DeviceKit

/// How a chat and its microphone become the box's row, and what the row does with the room it has. The rows themselves
/// are `ComposerBox`'s, held to the shared table in DeviceCoreTests.
@MainActor
@Suite("Composer controls")
struct ComposerControlsTests {
  private let chat = ChatModel()
  private let speech = FakeSpeech()
  private let voice: VoiceModel

  init() {
    let sleeps = FakeSleeps()
    voice = VoiceModel(recognizer: speech, sleep: sleeps.sleep)
    chat.paired = true
    chat.link = .connected
    chat.show(conversation: "mac:owner", title: "Tidy", lines: [.kos("Done.")])
  }

  private var now: ComposerControls { ComposerControls(chat: chat, voice: voice) }

  private func listening() async throws {
    let deadline = Date().addingTimeInterval(20)
    while voice.state != .listening {
      try #require(Date() < deadline, "timed out")
      try await Task.sleep(for: .milliseconds(5))
    }
  }

  @Test func whatIsTypedHeardOrHearingIsTold() async throws {
    #expect(now.state == .init() && !now.sends && !now.adds)
    chat.draft = " \n"
    #expect(now.state.words == .none && !now.sends)
    #expect(ComposerControls(chat: chat, voice: voice, files: true).state.words == .typed)
    chat.draft = "Tidy the slide"
    #expect(now.state.words == .typed && now.sends && now.adds)
    voice.press()
    try await listening()
    // Nothing heard yet, there is nothing to send.
    #expect(now.state.mic == .dictating && now.speaks && !now.sends && !now.adds)
    speech.say("and the chart")
    #expect(now.state.words == .hearing && now.sends)
    // Hands-free takes it over: the main button is the mute, not Send.
    voice.startHandsFree()
    #expect(now.state.mic == .handsfree && now.row.right == [.mute])
    voice.mute()
    #expect(now.state.mic == .muted && now.row.right == [.send], "words typed by hand are there to send")
    voice.cancel()
    chat.draft = ""
    chat.join("and the chart", duringSession: false)
    #expect(now.state.words == .heard && now.row.mark)
    // Hands-free, they have a Send beside the microphone; the owner's own typing takes its place.
    voice.startHandsFree()
    #expect(now.row.right == [.send, .mute])
    chat.box(with: voice).wrappedValue += "s"
    #expect(now.state.words == .edited && now.row.right == [.send] && now.row.mark)
  }

  @Test func aModeWhoseTimeRanOutIsNoAuto() {
    chat.show(conversation: "mac:owner", title: "Tidy", lines: [], mode: ChatMode(.auto, until: .at(Date().addingTimeInterval(-1))))
    #expect(!now.state.auto)
    chat.show(conversation: "mac:owner", title: "Tidy", lines: [], mode: ChatMode(.auto))
    #expect(now.state.auto)
  }

  /// A model one KOS answers every chat with goes by its display name too, where KOS says it, else by its id.
  @Test func aModelGoesByItsName() {
    chat.models(.init(current: "local-9", choices: ["local-9", "small-2"], names: ["local-9": "Local 9"]))
    #expect(chat.models?.name == "Local 9" && chat.models?.label("small-2") == "small-2" && chat.models?.offered == true)
  }

  /// Off the line only the microphone can still be shut; a Stop pressed is down until the turn ends.
  @Test func whatIsOff() {
    chat.draft = "Tidy"
    chat.say("go")
    #expect(now.row.right == [.stop, .send] && now.enabled(.stop))
    chat.stopTold()
    #expect(!now.enabled(.stop) && now.enabled(.send))
    chat.link = .offline("KOS is not answering.")
    for control in [ComposerBox.Control.chip, .mode, .time, .mic, .send, .stop] { #expect(!now.enabled(control), "\(control)") }
    let here = ChatModel()
    here.link = chat.link
    here.session = .working
    #expect(ComposerControls(chat: here, voice: voice).enabled(.stop), "it ends the session here at once")
    for control in [ComposerBox.Control.plus, .cross, .repeat, .mute, .unmute] { #expect(now.enabled(control), "\(control)") }
  }

  /// The owner has the Mac and no turn runs: there is still a session to stop, and the press is said.
  @Test func aSessionTheOwnerHoldsCanBeStopped() {
    chat.status(taken: false, story: nil, error: nil, said: nil, conversation: "mac:owner", held: true)
    #expect(chat.heldByOwner && !chat.busy && now.row.right == [.stop, .mic])
    chat.stopTold()
    #expect(chat.stopDown)
    chat.status(taken: false, story: nil, error: nil, said: nil, conversation: "mac:owner", held: false)
    #expect(!chat.stoppable && chat.stopPressed == nil)
  }

  @Test func aPressCountsOnlyOnceTheControlHasStood() throws {
    let now = Date()
    #expect(!Settle.counts(since: nil, now: now))
    #expect(!Settle.counts(since: now.addingTimeInterval(-0.3), now: now))
    #expect(Settle.counts(since: now.addingTimeInterval(-0.5), now: now))
    // The same half second on every surface.
    let table = URL(fileURLWithPath: #filePath).deletingLastPathComponent().appendingPathComponent("../../../shared/fixtures/composer.json").standardized
    struct Shared: Decodable { let settleMs: Double }
    #expect(try JSONDecoder().decode(Shared.self, from: Data(contentsOf: table)).settleMs == Settle.time * 1000)
  }

  /// The sizes the web's box is drawn to as well.
  @Test func itIsDrawnToTheSharedSizes() throws {
    struct Shared: Decodable {
      struct Look: Decodable {
        struct Desk: Decodable { let round, chip, gap: CGFloat }
        let stop, menuChip: CGFloat
        let desk: Desk
      }
      let look: Look
    }
    let table = URL(fileURLWithPath: #filePath).deletingLastPathComponent().appendingPathComponent("../../../shared/fixtures/composer.json").standardized
    let look = try JSONDecoder().decode(Shared.self, from: Data(contentsOf: table)).look
    #expect(ChipSize.box.round == look.desk.round && ChipSize.box.height == look.desk.chip && ChipSize.box.gap == look.desk.gap)
    #expect(ChipSize.thumb.height == look.menuChip && RoundFace.square == look.stop)
  }

  /// Under a thumb the menu's chips, switch and link answer to 44, drawn compact.
  @Test func theMenuAnswersToAThumb() {
    func height<V: View>(_ view: V) -> CGFloat { NSHostingView(rootView: view).fittingSize.height }
    let pick = [("a", "Ask")]
    #expect(height(KOSChoices(pick, selected: "a", size: .thumb) { _ in }) == RoundFace.reach)
    #expect(height(KOSChoices(pick, selected: "a", size: .box) { _ in }) == ChipSize.box.height)
    #expect(height(KOSSwitch(isOn: false, reach: RoundFace.reach) { _ in }) == RoundFace.reach)
    #expect(height(KOSLink("Never", to: ChatMode.neverDoc, quiet: true, reach: RoundFace.reach)) == RoundFace.reach)
  }

  @Test func newcomersAreKnownByWhenTheyCame() {
    var came = Newcomers()
    let first = Date(timeIntervalSince1970: 1), second = Date(timeIntervalSince1970: 2)
    came.stand(ComposerBox.row(.init(words: .typed)), at: first)
    #expect(came.since.isEmpty, "the first row stood in nobody's place")
    came.stand(ComposerBox.row(.init()), at: first)
    #expect(came.since == [.mic: first])
    // Stop came into an empty place: a press on it is never lost. The microphone has stood since.
    came.stand(ComposerBox.row(.init(working: true)), at: second)
    #expect(came.since == [.mic: first])
    came.stand(ComposerBox.row(.init(words: .typed, working: true)), at: second)
    #expect(came.since == [.send: second])
  }

  @Test func theChipSaysWhatFitsAndCutsNoName() {
    let now = Date()
    func forms(_ model: String?, _ mode: ChatMode, brief: Bool = false) -> [String] { ComposerChip.forms(model: model, mode: mode, brief: brief, now: now) }
    let timed = ChatMode(.auto, until: .at(now.addingTimeInterval(27_600)))
    #expect(forms("Opus 5.5 with 1M context", .ask) == ["Opus 5.5 with 1M context · Ask", "Opus 5.5 · Ask", "Ask"])
    #expect(forms("Opus 5.5", timed) == ["Auto 7h 40m · Opus 5.5", "Auto 7h 40m", "7h 40m", ""])
    #expect(forms("Opus 5.5", ChatMode(.auto)) == ["Auto · Opus 5.5", "Auto", ""])
    #expect(forms("Opus 5.5", ChatMode(.auto, until: .task)) == ["Auto this task · Opus 5.5", "Auto this task", "This task", ""])
    #expect(forms(nil, .ask) == ["Ask"])
    #expect(forms("Opus 5.5", timed, brief: true) == ["7h 40m", ""])
  }

  /// The row never passes its box: the Mac's at its default and narrowest window, the phone's on the narrowest screens
  /// and at the largest text, in every state, with the longest name.
  @Test func theRowFitsItsBox() async throws {
    chat.models(.init(current: "", choices: ["", "a"], labels: ["": "Default: some-provider/a-very-long-model-name-20260801", "a": "A"]))
    let timed = ChatMode(.auto, until: .at(Date().addingTimeInterval(27_600)))
    for mode in [ChatMode.ask, timed] {
      chat.show(conversation: "mac:owner", title: "Tidy", lines: [], mode: mode)
      for words in [ComposerBox.Words.typed, .none] {
        for mic in ComposerBox.Mic.allCases {
          // The main actor is every test's: the measuring lets the others in.
          await Task.yield()
          let row = ComposerBox.row(.init(words: words, working: true, mic: mic, auto: mode.mode == .auto))
          for (room, size, scale) in [(270.0, ChipSize.box, 1.0), (330, .box, 1), (284, .thumb, 1), (284, .thumb, 2.35), (354, .thumb, 1)] {
            KOSType.scale = scale == 1 ? nil : scale
            defer { KOSType.scale = nil }
            let lead = width(ComposerLead(row, came: Newcomers(), chat: chat, voice: voice, size: size, open: false, menu: {}) {
              RoundFace(symbol: "plus", kind: .bare, size: size.round, reach: size.reach)
            }, in: room - Double(size.reach + size.gap) * Double(row.right.count))
            let wide = lead + Double(size.reach + size.gap) * Double(row.right.count)
            #expect(wide <= room + 0.5, "\(size) \(room) at \(scale), \(row.left): \(wide)")
          }
        }
      }
    }
  }

  /// How wide a view takes, offered `room`.
  private func width<V: View>(_ view: V, in room: Double) -> Double {
    let taken = Taken()
    let host = NSHostingView(rootView: Offer(room: room, taken: taken) { view })
    host.frame = CGRect(x: 0, y: 0, width: 1200, height: 100)
    host.layoutSubtreeIfNeeded()
    return taken.width
  }

  private final class Taken: @unchecked Sendable { var width = Double.infinity }

  private struct Offer: Layout {
    let room: Double
    let taken: Taken

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
      taken.width = subviews[0].sizeThatFits(ProposedViewSize(width: room, height: nil)).width
      return CGSize(width: room, height: 60)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
      subviews[0].place(at: bounds.origin, proposal: ProposedViewSize(width: room, height: nil))
    }
  }
}
