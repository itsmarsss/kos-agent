import DeviceCore
import SwiftUI

/// The chips at the start of a box's control row: the model where there is one to pick, the chat's mode, and where the
/// box's words come from. They never pass the room they are given: they give up words in the order of `forms`. With no
/// Stop they may stand where it was, so just after it went a press on Auto's words opens the menu, and Auto stays on.
public struct ComposerChips: View {
  /// Where the box's words come from.
  public enum Mark: Equatable, Sendable {
    case typed, heard
    /// Being heard now; `on` once the microphone is open.
    case listening(on: Bool)
  }

  /// The model's chip: what it says, in full and in brief, and the press that opens its menu.
  public struct Model {
    let name: String
    let brief: String
    let open: Bool
    let help: String
    let press: () -> Void

    public init(name: String, open: Bool, help: String, press: @escaping () -> Void) {
      self.name = name
      brief = ModelName.brief(name)
      self.open = open
      self.help = help
      self.press = press
    }
  }

  /// What the row may give up as it narrows: "Heard" (its waveform stays), the caret in Ask, what the model's name
  /// adds, "Auto" beside its time, the model's caret, the mode's words (its symbol stays), the middle of the model's name, the
  /// name.
  enum Part { case heard, askCaret, notes, auto, modelCaret, mode, middle, model }

  /// The forms the row takes, the first that fits: each gives up one thing more, but the caret in Ask, which is back
  /// if it was the model's notes that had no room.
  static let forms: [Set<Part>] = [
    [], [.heard], [.heard, .askCaret], [.heard, .notes], [.heard, .askCaret, .notes], [.heard, .askCaret, .notes, .auto],
    [.heard, .askCaret, .notes, .auto, .modelCaret], [.heard, .askCaret, .notes, .auto, .modelCaret, .mode],
    [.heard, .askCaret, .notes, .auto, .modelCaret, .mode, .middle], [.heard, .askCaret, .notes, .auto, .modelCaret, .mode, .middle, .model],
  ]

  private let model: Model?
  private let mode: ChatMode
  private let modeOpen: Bool
  private let mark: Mark
  private let size: ChipSize
  private let caret: Bool
  private let stoppable: Bool
  private let settle: TimeInterval
  private let cycle: () -> Void
  private let menu: () -> Void
  @State private var stopLeft = Date.distantPast

  public init(
    model: Model? = nil, mode: ChatMode, modeOpen: Bool, mark: Mark, size: ChipSize = .desk, caret: Bool = true, stoppable: Bool,
    settle: TimeInterval = Settle.time, cycle: @escaping () -> Void, menu: @escaping () -> Void
  ) {
    self.model = model
    self.mode = mode
    self.modeOpen = modeOpen
    self.mark = mark
    self.size = size
    self.caret = caret
    self.stoppable = stoppable
    self.settle = settle
    self.cycle = cycle
    self.menu = menu
  }

  public var body: some View {
    ViewThatFits(in: .horizontal) {
      ForEach(Self.forms, id: \.self) { chips(without: $0) }
    }
    .onChange(of: stoppable) { _, now in if !now { stopLeft = Date() } }
  }

  private func words() {
    if Settle.counts(since: stopLeft, now: Date(), after: settle) { cycle() } else { menu() }
  }

  private func chips(without gone: Set<Part>) -> some View {
    HStack(spacing: size == .desk ? 6 : 8) {
      if let model {
        Button(action: model.press) {
          if gone.contains(.model) {
            Image(systemName: "cpu").font(.system(size: size.symbol, weight: .semibold)).chip(size: size)
          } else {
            Chip(gone.contains(.notes) ? model.brief : model.name, opens: gone.contains(.modelCaret) ? nil : model.open, size: size, cut: .middle)
              .fixedSize(horizontal: !gone.contains(.middle), vertical: true)
              .frame(idealWidth: gone.contains(.middle) ? Self.least : nil, alignment: .leading)
          }
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Model: \(model.name)")
        .accessibilityHint("Opens the models to choose from")
        .help("\(model.name). \(model.help)")
      }
      ModeChip(mode: mode, open: modeOpen, size: size, caret: caret && !gone.contains(.askCaret), words: gone.contains(.mode) ? .none : gone.contains(.auto) ? .time : .all, cycle: words, menu: menu)
      switch mark {
      case .typed: EmptyView()
      case .heard: HeardChip(size: size, word: !gone.contains(.heard))
      case .listening(let on): ListeningBars(on: on, compact: true)
      }
    }
  }

  /// The narrowest a cut name still says which model it is.
  private static let least: CGFloat = 66
}
