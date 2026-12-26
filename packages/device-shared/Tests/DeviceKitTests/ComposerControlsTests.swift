import AppKit
import DeviceCore
import Foundation
import SwiftUI
import Testing

@testable import DeviceKit

/// What the end of the box offers in every state, on the Mac and the phone, and that Stop's place is its own.
@Suite("Composer controls")
struct ComposerControlsTests {
  private typealias C = ComposerControls

  /// The gap beside the cross is a dash.
  private func names(_ row: [C.Place?]) -> [String] {
    row.map { place in place.map { ($0.leads ? "*" : "") + "\($0.control)" + ($0.enabled ? "" : " off") } ?? "-" }
  }

  @Test func theTable() {
    let table: [(String, C, desk: [String], thumb: [String])] = [
      ("idle", C(), ["handsFree", "talk", "send off"], ["*talk"]),
      ("typed", C(draft: true), ["handsFree", "talk", "send"], ["talk", "send"]),
      ("asked to listen", C(hearing: true, micOn: true), ["cancel", "-", "handsFree", "talk", "send off"], ["cancel", "send off"]),
      ("listening", C(hearing: true, listening: true, micOn: true), ["cancel", "-", "handsFree", "talk", "send"], ["cancel", "send"]),
      ("working", C(stoppable: true), ["stop", "handsFree", "talk", "send off"], ["stop", "talk", "send off"]),
      ("working, typed", C(stoppable: true, draft: true), ["stop", "handsFree", "talk", "send"], ["stop", "talk", "send"]),
      ("working, listening", C(stoppable: true, hearing: true, listening: true, micOn: true), ["cancel", "stop", "handsFree", "talk", "send"], ["stop", "cancel", "send"]),
      ("stopping", C(stoppable: true, stopDown: true, draft: true), ["stop off", "handsFree", "talk", "send"], ["stop off", "talk", "send"]),
      ("offline", C(usable: false, draft: true), ["handsFree off", "talk off", "send off"], ["talk off", "send off"]),
      ("offline, empty", C(usable: false), ["handsFree off", "talk off", "send off"], ["*talk off"]),
    ]
    for (state, controls, desk, thumb) in table {
      #expect(names(controls.desk) == desk, "\(state), Mac")
      #expect(names(controls.thumb) == thumb, "\(state), phone")
    }
    // The Mac's own: hands-free waiting for a word leaves the box's words to send, and a mute works offline.
    #expect(names(C(draft: true, listening: true, micOn: true, handsFree: true).desk) == ["cancel", "-", "handsFree", "mute", "send"])
    #expect(names(C(stoppable: true, micOn: true, handsFree: true, muted: true).desk) == ["cancel", "stop", "handsFree", "mute", "send off"])
    #expect(names(C(usable: false, micOn: true, muted: true).desk) == ["cancel", "-", "handsFree off", "mute", "send off"])
  }

  /// What does something by itself: never where Stop was.
  private static let acts: Set<ComposerControl> = [.cancel, .handsFree, .talk, .mute, .send]

  private static let states = (0..<512).map { bits in
    func on(_ i: Int) -> Bool { bits >> i & 1 == 1 }
    return C(
      stoppable: on(0), stopDown: on(1), usable: on(2), draft: on(3), hearing: on(4), listening: on(5), micOn: on(6), handsFree: on(7), muted: on(8))
  }

  /// From any state to any other, by place, counted from the end the row is held by: where Stop stood in the first, the
  /// second has nothing that acts. Every pair of states is every Stop's place against all that ever stands in it.
  @Test func nothingThatActsStandsWhereStopWas() {
    for (surface, rows) in [("Mac", Self.states.map(\.desk)), ("phone", Self.states.map { $0.thumb.map(Optional.some) })] {
      var stops: Set<Int> = [], stands: [Int: Set<ComposerControl>] = [:]
      for (state, row) in zip(Self.states, rows) {
        let controls = row.compactMap { $0?.control }
        #expect(controls.contains(.stop) == state.stoppable && Set(controls).count == controls.count)
        for (place, control) in row.reversed().enumerated() {
          guard let control = control?.control else { continue }
          stands[place, default: []].insert(control)
          if control == .stop { stops.insert(place) }
        }
      }
      #expect(stops.count == 1, "\(surface): Stop has one place, not \(stops)")
      for place in stops { #expect(stands[place, default: []].isDisjoint(with: Self.acts), "\(surface): \(stands[place] ?? [])") }
      // No control is left out of the list.
      #expect(stands.values.reduce(into: Set()) { $0.formUnion($1) }.subtracting([.stop]).isSubset(of: Self.acts))
    }
  }

  /// The chips have Stop's place while it is away. As it comes it takes its own width from them, as it always did, and
  /// moves no other control; only the cross, whose own place that would be, keeps it from them.
  @Test func theChipsHaveStopsPlaceAtRest() {
    for state in Self.states where !state.stoppable {
      var working = state
      working.stoppable = true
      let desk = names(state.desk), stop = names(working.desk).filter { $0.hasPrefix("stop") }
      #expect(names(working.desk) == (state.micOn ? [desk[0]] + stop + desk.dropFirst(2) : stop + desk))
      #expect(desk.contains("-") == state.micOn)
      if state.draft || state.hearing { #expect(Array(working.thumb.dropFirst()) == state.thumb) }
    }
  }

  /// The owner has the Mac and no turn runs: there is still a session to stop, and the press is said.
  @MainActor @Test func aSessionTheOwnerHoldsCanBeStopped() {
    let chat = ChatModel()
    chat.paired = true
    chat.link = .connected
    chat.show(conversation: "phone:owner", title: "Tidy", lines: [.kos("Done.")])
    chat.status(taken: false, story: nil, error: nil, said: nil, conversation: "phone:owner", held: true)
    #expect(chat.heldByOwner && !chat.busy)
    let voice = VoiceModel(recognizer: NoWords())
    #expect(ComposerControls(chat: chat, voice: voice).thumb.map(\.control) == [.stop, .talk, .send])
    chat.stopTold()
    #expect(chat.stopDown)
    chat.status(taken: false, story: nil, error: nil, said: nil, conversation: "phone:owner", held: false)
    #expect(!chat.stoppable && chat.stopPressed == nil)
  }

  @Test func aPressCountsOnlyOnceTheControlHasStood() {
    let now = Date()
    #expect(!Settle.counts(since: nil, now: now))
    #expect(!Settle.counts(since: now.addingTimeInterval(-0.3), now: now))
    #expect(Settle.counts(since: now.addingTimeInterval(-0.5), now: now))
  }

  /// The chips never pass the room the row leaves them: the Mac's at its default and narrowest window, the phone's on
  /// the narrowest screens and at the largest text, in every mode, with the words heard or not, beside every control.
  @MainActor @Test func theChipsFitTheirRoom() async {
    let now = Date()
    let modes = [ChatMode.ask, ChatMode(.auto, until: .at(now.addingTimeInterval(27_630))), ChatMode(.auto, until: .at(now.addingTimeInterval(40)))]
    let marks: [ComposerChips.Mark] = [.heard, .listening(on: false)]
    let states = [C(draft: true), C(stoppable: true, draft: true, micOn: true, handsFree: true)]
    for mode in modes {
      for mark in marks {
        for state in states {
          // The main actor is every test's: the measuring lets the others in.
          for window in [320.0, 380.0] {
            await Task.yield()
            // The box's gutters and padding, then each control and its gap.
            let room = window - 24 - 18 - state.desk.reduce(0.0) { $0 + ([nil, .stop, .send].contains($1?.control) ? 30 : 26) + 6 }
            for name in ["Default: Opus 5.5 with 1M context", "some-provider/a-very-long-model-name-20260801"] {
              let chips = ComposerChips(model: .init(name: ModelName.plain(name), open: false, help: "") {}, mode: mode, modeOpen: false, mark: mark, stoppable: false, cycle: {}, menu: {})
              let wide = width(chips, in: room)
              #expect(wide <= room + 0.5, "Mac \(window), \(name), \(mode.label(now: now)), \(mark), \(names(state.desk)): \(wide) of \(room)")
            }
          }
          for screen in [320.0, 390] {
            defer { KOSType.scale = nil }
            await Task.yield()
            // Nothing waits between here and the end of the scales, so no other suite is drawn in one.
            for scale in [1.0, 2.35] {
              KOSType.scale = scale
              let room = screen - 32 - 2 - 44 - 44 * Double(state.thumb.count)
              let chips = ComposerChips(mode: mode, modeOpen: false, mark: mark, size: .thumb, caret: false, stoppable: false, cycle: {}, menu: {})
              let wide = width(chips, in: room)
              #expect(wide <= room + 0.5, "phone \(screen) at \(scale), \(mode.label(now: now)), \(mark), \(names(state.thumb)): \(wide) of \(room)")
            }
          }
        }
      }
    }
  }

  /// With room for all of it, nothing is given up; the heard word goes before the model's name does.
  @MainActor @Test func theChipsGiveUpInOrder() {
    let chips = ComposerChips(model: .init(name: "Opus 5.5", open: false, help: "") {}, mode: .ask, modeOpen: false, mark: .heard, stoppable: false, cycle: {}, menu: {})
    let all = width(chips, in: 1000)
    let marked = width(chips, in: all - 1)
    #expect(all - marked > 20 && all - marked < 50, "the word of the heard chip alone")
    #expect(width(chips, in: all) == all)
  }

  /// How wide a view takes, offered `room`.
  @MainActor private func width<V: View>(_ view: V, in room: Double) -> Double {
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

  @MainActor private final class NoWords: SpeechRecognizer {
    func requestAccess() async -> SpeechAccess { .allowed }
    func start(heard: @escaping (String, Bool) -> Void, failed: @escaping (String) -> Void) throws {}
    func finish() {}
    func cancel() {}
  }
}
