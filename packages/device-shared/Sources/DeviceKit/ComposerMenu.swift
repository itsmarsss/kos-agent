import DeviceCore
import SwiftUI

/// What the box's one chip opens: the chat's mode with its limits, a hairline, and the models where there are any to
/// pick, the chosen one checked. The keyboard goes through the models. On a Mac a card, which scrolls (`scrolls`); on
/// a phone in a sheet that does. `done` is told when a choice is one to close on.
public struct ComposerMenu: View {
  @ObservedObject private var chat: ChatModel
  private let scrolls: Bool
  private let size: ChipSize
  private let done: () -> Void

  /// How wide the card is: the mode's four spans on one row, where the window has the width.
  public static let width: CGFloat = 336
  /// How much of the card always shows: the modes, and some of the models.
  public static let least: CGFloat = 260

  public init(chat: ChatModel, scrolls: Bool = true, size: ChipSize = .box, done: @escaping () -> Void) {
    self.chat = chat
    self.scrolls = scrolls
    self.size = size
    self.done = done
  }

  private static let everyChat = "The model for every chat"

  /// The default is said once, its name of now beside it.
  private func option(_ choice: String) -> MenuOption<String> {
    let label = chat.models?.label(choice) ?? choice, standing = ModelName.standing(label)
    return MenuOption(choice, standing?.line ?? label, note: standing?.now)
  }

  public var body: some View {
    let models = chat.models.flatMap { $0.offered ? $0 : nil }
    MenuList(options: (models?.choices ?? []).map(option), selected: models?.current, named: models.map { $0.everyChat ? Self.everyChat : "This chat's model" }, height: size == .thumb ? RoundFace.reach : MenuLine.height, scrolls: scrolls) { choice in
      if let choice { chat.chooseModel(choice) }
      done()
    } head: {
      ModeMenu(mode: chat.mode, size: size) { mode in
        // Going into Auto leaves the menu up, where how long it lasts now shows, and the sessions switch is not a
        // choice to close on; Ask, or a span picked, is done with.
        let stays = mode.mode == .auto && mode.until == chat.mode.until
        chat.choose(mode)
        if !stays { done() }
      }
      .padding(EdgeInsets(top: 9, leading: 8, bottom: models == nil ? 9 : 12, trailing: 8))
      if let models {
        Hairline().padding(.bottom, 4)
        // Beside a mode that is this chat's alone, a pick that is not.
        if models.everyChat {
          Text(Self.everyChat).font(.kos(.detail)).foregroundStyle(Theme.muted).padding(.horizontal, 8).padding(.vertical, 5)
        }
      }
    }
  }
}

/// The mode's part, as labels and controls alone: Ask or Auto; in Auto, how long it lasts and whether it starts
/// sessions too; and one link to what Auto never covers. `choose` is told each change.
struct ModeMenu: View {
  private let mode: ChatMode
  private let now: Date
  private let size: ChipSize
  private let choose: (ChatMode) -> Void
  /// When Auto's own part came, moving what was there: the second press of two on Auto is none of its.
  @State private var came: Date?

  init(mode: ChatMode, now: Date = Date(), size: ChipSize = .box, choose: @escaping (ChatMode) -> Void) {
    self.mode = mode.live(now: now)
    self.now = now
    self.size = size
    self.choose = choose
  }

  var body: some View {
    VStack(alignment: .leading, spacing: gap) {
      KOSChoices(ChatMode.Name.allCases.map { ($0, $0 == .auto ? "Auto" : "Ask") }, selected: mode.mode, size: size) { choose(mode.picking($0)) }
      VStack(alignment: .leading, spacing: gap) {
        if mode.mode == .auto {
          KOSChoices(ChatMode.Span.allCases.map { (Optional($0), $0.short) }, selected: mode.span(now: now), paired: true, size: size) { span in
            if let span { choose(mode.lasting(span, now: now)) }
          }
          HStack(spacing: 8) {
            Text(ChatMode.sessionsLabel).font(.kos(.control)).foregroundStyle(Theme.text)
            Spacer(minLength: 8)
            KOSSwitch(isOn: mode.sessions, reach: reach) { on in choose(mode.starting(sessions: on)) }
              .accessibilityLabel(ChatMode.sessionsLabel)
          }
        }
        KOSLink("What Auto never covers", to: ChatMode.neverDoc, quiet: true, reach: reach)
      }
      .settles(since: came)
    }
    .onChange(of: mode.mode) { came = Date() }
  }

  /// A thumb's lines have the room between them in their reach.
  private var reach: CGFloat? { size == .thumb ? RoundFace.reach : nil }
  private var gap: CGFloat { size == .thumb ? 0 : 10 }
}
