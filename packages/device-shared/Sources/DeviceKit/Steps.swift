import DeviceCore
import SwiftUI

/// Which of a chat's steps the owner opened, each by its id in the chat (`ChatModel.steps(of:)`).
@MainActor
@Observable
public final class OpenSteps {
  private var ids: Set<Int> = []

  func isOpen(_ id: Int) -> Bool { ids.contains(id) }
  func toggle(_ id: Int) { if ids.remove(id) == nil { ids.insert(id) } }
  func open(_ id: Int) { ids.insert(id) }
  /// Forgets all others: they are in the chat no more.
  func keep(_ there: Set<Int>) { if !ids.isSubset(of: there) { ids.formIntersection(there) } }
}

extension OpenSteps: Equatable {
  public nonisolated static func == (a: OpenSteps, b: OpenSteps) -> Bool { a === b }
}

/// A turn's tool calls, folded to one chip that opens to a row each, as `TurnSteps` says them. Under them, what the
/// steps saw, open or shut.
struct Steps: View {
  let steps: [TurnStep]
  /// Their turn is on the go.
  let live: Bool
  let pictures: [ChatModel.Picture]
  let opened: OpenSteps
  let id: Int
  let finger: Bool
  /// When KOS went out of reach, where a clock stands still.
  let out: Date?
  @Environment(\.accessibilityReduceMotion) private var still

  var body: some View {
    let open = opened.isOpen(id)
    VStack(alignment: .leading, spacing: TurnSteps.Look.gap) {
      if let chip = TurnSteps.chip(steps, runs: live, open: open) {
        Button {
          withAnimation(still ? nil : Theme.spring) { opened.toggle(id) }
        } label: {
          face(chip, open: open)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(chip.lit && !open ? "Working: \(chip.words)" : chip.words)
        .accessibilityValue(open ? "Open" : "Shut")
        if open { rows.transition(.opacity.combined(with: .move(edge: .top))) }
      }
      if !pictures.isEmpty { FlowPictures(pictures: pictures) }
    }
  }

  private func face(_ chip: TurnSteps.Chip, open: Bool) -> some View {
    // Under a finger it is pressed around it too, which moves nothing.
    let around = finger ? max(0, TurnSteps.Look.tap - ChipSize.finger.height) / 2 : 0
    return Chip(words(chip), symbol: "list.bullet", lit: chip.lit, opens: open, size: finger ? .finger : .desk)
      .contentTransition(still ? .identity : .opacity)
      .animation(still ? nil : Theme.spring, value: chip)
      .padding(.vertical, around)
      .contentShape(Rectangle())
      .padding(.vertical, -around)
  }

  /// What is muted or in the accent takes the chip's own colour.
  private func words(_ chip: TurnSteps.Chip) -> Text {
    chip.parts.dropFirst().reduce(Text(chip.parts.first?.text ?? "")) { said, part in
      said + Text(" · ") + Text(part.text).foregroundStyle(part.tone.color)
    }
  }

  private var rows: some View {
    VStack(spacing: 0) {
      ForEach(Array(TurnSteps.shown(steps).enumerated()), id: \.offset) { at, step in
        if at > 0 { Hairline() }
        StepRow(step: step, runs: live && step.state == .running, finger: finger, out: out)
      }
    }
  }
}

extension TurnSteps.Tone {
  fileprivate var color: Color {
    switch self {
    case .accent: Theme.accent
    case .muted: Theme.muted
    case .danger: Theme.danger
    case .text: Theme.text
    }
  }
}

/// One step: what it did, and at the right how long it took and how it ended, when it did not simply run.
private struct StepRow: View {
  let step: TurnStep
  let runs: Bool
  let finger: Bool
  let out: Date?

  var body: some View {
    // At an accessibility size what stands at the right would leave the words no room: it goes under them.
    let layout = KOSType.accessibilitySize ? AnyLayout(VStackLayout(alignment: .leading, spacing: 2)) : AnyLayout(HStackLayout(alignment: .firstTextBaseline, spacing: 8))
    layout {
      Text(step.summary)
        .fixedSize(horizontal: false, vertical: true)
        .frame(maxWidth: .infinity, alignment: .leading)
      HStack(alignment: .firstTextBaseline, spacing: 8) {
        if runs, let since = step.since {
          LiveTimeline(.periodic(from: since, by: 1), paused: out != nil) { date in
            Text(step.running(at: out ?? date) ?? "")
          }
        } else if let time = step.time {
          Text(time)
        }
        if let end = step.end { Text(end.word).foregroundStyle(end.tone.color) }
      }
      .font(.kos(finger ? .dense : .detail).monospacedDigit())
      .fixedSize()
    }
    .font(.kos(finger ? .table : .dense))
    .foregroundStyle(runs ? Theme.accent : Theme.muted)
    .padding(.vertical, 6)
    .frame(minHeight: TurnSteps.Look.row)
    .accessibilityElement(children: .combine)
    .accessibilityValue(runs ? "Working" : "")
  }
}
