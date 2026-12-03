import DeviceCore
import SwiftUI

/// Every drag that changes something ends here, so a slip moves nothing:
/// what moves, from and to, and Move or Cancel (Return moves, Escape
/// cancels and the block goes back). A repeating event asks here which of
/// it moves, this one or all of them, in the same sheet.
public struct CalendarMoveSheet: View {
  @ObservedObject private var model: CalendarModel
  private let move: CalendarMove

  public init(model: CalendarModel, move: CalendarMove) {
    self.model = model
    self.move = move
  }

  public var body: some View {
    let words = move.words(clock: model.clock)
    VStack(alignment: .leading, spacing: 14) {
      Text(move.item.source == .task ? "Move a task's due date" : move.item.repeats ? "Move a repeating event" : "Move this")
        .font(.kos(.title, .semibold)).foregroundStyle(Theme.text)
      VStack(alignment: .leading, spacing: 6) {
        Text.outside(move.item.title).font(.kos(.body, .semibold)).foregroundStyle(Theme.text).lineLimit(2)
        Text(verbatim: words.from).font(.kos(.dense).monospacedDigit()).foregroundStyle(Theme.muted).strikethrough(color: Theme.faint)
        HStack(spacing: 6) {
          Image(systemName: "arrow.right").font(.kos(.small)).foregroundStyle(Theme.faint)
          Text(verbatim: words.to).font(.kos(.dense, .semibold).monospacedDigit()).foregroundStyle(Theme.text)
        }
      }
      if move.item.repeats {
        Text("It repeats. Move only this one, or every one in the series by as much?").font(.kos(.small)).foregroundStyle(Theme.muted)
          .fixedSize(horizontal: false, vertical: true)
      }
      HStack(spacing: 8) {
        Spacer(minLength: 0)
        Button("Cancel") { model.cancelMove() }
          .buttonStyle(KOSButtonStyle(.secondary))
          .keyboardShortcut(.cancelAction)
        if move.item.repeats {
          Button("All of them") { go(.all) }.buttonStyle(KOSButtonStyle(.secondary))
          Button("This one") { go(.this) }.buttonStyle(KOSButtonStyle(.primary)).keyboardShortcut(.defaultAction)
        } else {
          Button("Move") { go(nil) }.buttonStyle(KOSButtonStyle(.primary)).keyboardShortcut(.defaultAction)
        }
      }
      .disabled(model.busy)
    }
    .padding(20)
    .frame(width: 380)
    .background(Theme.panel)
  }

  private func go(_ scope: CalendarScope?) {
    Task { await model.confirmMove(scope: scope) }
  }
}
