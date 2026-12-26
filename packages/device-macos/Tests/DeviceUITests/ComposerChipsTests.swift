import AppKit
import DeviceCore
import SwiftUI
import Testing

@testable import DeviceKit
@testable import DeviceUI

/// The chips may stand where Stop was, so what a press on them does just after it went.
@MainActor
@Suite("Composer chips")
struct ComposerChipsTests {
  private final class Turn: ObservableObject { @Published var on = true }
  private final class Pressed { var model = 0, menu = 0, cycle = 0 }

  private struct Chips: View {
    @ObservedObject var turn: Turn
    let pressed: Pressed
    let settle: TimeInterval

    var body: some View {
      ComposerChips(
        model: .init(name: "Opus 5.5", open: false, help: "") { pressed.model += 1 }, mode: ChatMode(.auto, until: .at(Date().addingTimeInterval(27_630))),
        modeOpen: false, mark: .heard, stoppable: turn.on, settle: settle, cycle: { pressed.cycle += 1 }, menu: { pressed.menu += 1 }
      )
      .frame(width: 320, height: 40, alignment: .leading)
    }
  }

  /// Just after Stop went, no press anywhere on the chips does more than open a menu: Auto stays on.
  @Test func aSecondPressOnStopOpensAMenuAtMost() {
    for (settle, cycles) in [(3600.0, 0), (0, 1)] {
      let turn = Turn(), pressed = Pressed()
      let drawn = Drawn(Chips(turn: turn, pressed: pressed, settle: settle), size: CGSize(width: 320, height: 40))
      func wait() {
        RunLoop.main.run(until: Date().addingTimeInterval(0.1))
        drawn.window.contentView?.layoutSubtreeIfNeeded()
      }
      wait()
      turn.on = false
      wait()
      let words = Set(drawn.frames.keys)
      for word in words { drawn.element(word)?.press() }
      wait()
      #expect(pressed.model == 1 && pressed.cycle == cycles && pressed.menu == 2 - cycles, "\(words): \(pressed.model), \(pressed.menu), \(pressed.cycle)")
    }
  }
}
