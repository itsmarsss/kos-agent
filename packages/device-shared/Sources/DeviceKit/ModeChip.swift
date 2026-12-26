import DeviceCore
import SwiftUI

/// The chat's mode in the composer, as the dashboard's and the side panel's mode chip: the hand in Ask, the bolt
/// and the accent in Auto, with how long Auto has left. A press on the words in Auto goes back to Ask, and in Ask
/// opens `ModeMenu`, as the chevron does: going into Auto is a choice made in the menu, never one press or a key. The words count down each half minute, and an Auto whose time ran out reads as Ask.
///
/// A thumb's chip (`size`) is pressed over 44 points, more than it is drawn. Where the row is narrow (`caret` false)
/// it has no chevron in Ask, whose press opens the same menu; narrower still (`words`) Auto is its time alone, then
/// either is its symbol, whose press opens the menu.
public struct ModeChip: View {
  public enum Words: Sendable { case all, time, none }

  private let mode: ChatMode
  private let open: Bool
  private let size: ChipSize
  private let caret: Bool
  private let words: Words
  private let cycle: () -> Void
  private let menu: () -> Void
  @State private var hovering = false

  /// The height a thumb's press takes.
  private static let reach: CGFloat = 44

  public init(mode: ChatMode, open: Bool = false, size: ChipSize = .desk, caret: Bool = true, words: Words = .all, cycle: @escaping () -> Void, menu: @escaping () -> Void) {
    self.mode = mode
    self.open = open
    self.size = size
    self.caret = caret
    self.words = words
    self.cycle = cycle
    self.menu = menu
  }

  private var thumb: Bool { size == .thumb }

  public var body: some View {
    TimelineView(.periodic(from: .now, by: 30)) { context in
      let live = mode.live(now: context.date)
      let lit = live.mode == .auto
      let chevron = words != .none && (lit || caret)
      let cycles = chevron && lit
      HStack(spacing: 0) {
        Button(action: cycles ? cycle : menu) {
          HStack(spacing: 4) {
            Image(systemName: lit ? "bolt.fill" : "hand.raised").font(.system(size: size.symbol, weight: .semibold))
            if words != .none { Text(words == .all ? live.label(now: context.date) : live.brief(now: context.date)).lineLimit(1).fixedSize() }
          }
          .padding(.leading, size.ends)
          .padding(.trailing, chevron ? 5 : size.ends)
          .frame(minWidth: thumb ? Self.reach : nil, maxHeight: .infinity)
          .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Mode: \(live.label(now: context.date))")
        .accessibilityHint(cycles ? "Goes back to Ask" : "Opens the modes to choose from")
        if chevron {
          Button(action: menu) {
            Image(systemName: "chevron.down").font(.system(size: size.chevron, weight: .bold))
              .rotationEffect(.degrees(open ? 180 : 0))
              .padding(.leading, 3)
              .padding(.trailing, size.ends - 1)
              // A thumb's reaches past the chip's end and over the words' last letters.
              .frame(minWidth: thumb ? Self.reach : nil, maxHeight: .infinity)
              .contentShape(Rectangle())
              .padding(.horizontal, thumb ? -Self.spill : 0)
          }
          .buttonStyle(.plain)
          .accessibilityLabel("Mode options")
        }
      }
      .font(size.words)
      .foregroundStyle(lit ? Theme.accent : hovering ? Theme.text : Theme.muted)
      .frame(height: thumb ? max(Self.reach, size.height) : size.height)
      .background {
        Capsule()
          .fill(lit ? Theme.accent.opacity(Theme.tint).blended(over: Theme.panel) : hovering ? Theme.line : Theme.panel2)
          .frame(height: size.height)
      }
      .contentShape(Rectangle())
      .onHover { hovering = $0 }
      .pointingHand()
      .animation(Theme.hover, value: hovering)
      .animation(Theme.spring, value: open)
      .help(live.tip(now: context.date, keys: !thumb))
    }
    .fixedSize(horizontal: true, vertical: false)
  }

  /// How far a thumb's chevron is pressed past where it is drawn, on each side.
  private static let spill: CGFloat = 9
}

/// What the mode chip opens, as labels and controls alone: Ask or Auto; in Auto, how long it lasts and whether it
/// starts sessions too; and one link to what Auto never covers. Nothing to read, nothing that scrolls. Drawn by the
/// window itself, as the / menu is, so it looks the same on the Mac and the phone. `choose` is told each change.
public struct ModeMenu: View {
  private let mode: ChatMode
  private let now: Date
  private let choose: (ChatMode) -> Void

  public init(mode: ChatMode, now: Date = Date(), choose: @escaping (ChatMode) -> Void) {
    self.mode = mode.live(now: now)
    self.now = now
    self.choose = choose
  }

  public var body: some View {
    VStack(alignment: .leading, spacing: 10) {
      KOSChoices(ChatMode.Name.allCases.map { ($0, $0 == .auto ? "Auto" : "Ask") }, selected: mode.mode) { choose(mode.picking($0)) }
      if mode.mode == .auto {
        KOSChoices(ChatMode.Span.allCases.map { (Optional($0), $0.short) }, selected: mode.span) { span in
          if let span { choose(mode.lasting(span, now: now)) }
        }
        HStack(spacing: 8) {
          Text(ChatMode.sessionsLabel).font(.kos(.control)).foregroundStyle(Theme.text)
          Spacer(minLength: 8)
          KOSSwitch(isOn: mode.sessions) { on in choose(mode.starting(sessions: on)) }
            .accessibilityLabel(ChatMode.sessionsLabel)
        }
      }
      KOSLink("What Auto never covers", to: ChatMode.neverDoc)
    }
  }
}
