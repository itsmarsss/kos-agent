import AppKit
import SwiftUI

/// One thing the owner can hand KOS: the whole screen, or a window of one app.
public struct TargetChoice: Identifiable, Equatable {
  public static let screen = "screen"

  public let id: String
  /// The window's title, or "Entire screen".
  public let title: String
  /// The app the window is of; nothing for the screen.
  public let app: String?
  public let icon: NSImage?
  public var thumbnail: NSImage?
  /// Whether the owner may say Always for it: not an app nobody signed, which anything could claim to be.
  public let keepable: Bool
  /// The app shows web pages now: allowing it is allowing every site in it.
  public var web = false

  public init(id: String, title: String, app: String?, icon: NSImage?, thumbnail: NSImage? = nil, keepable: Bool = true) {
    self.id = id
    self.title = title
    self.app = app
    self.icon = icon
    self.thumbnail = thumbnail
    self.keepable = keepable
  }
}

/// The owner's yes or no to a session: who asks, for what, for how long.
///
/// The one moment KOS for Mac interrupts, so it says plainly what allowing
/// means, and it counts down to no rather than waiting on a Mac nobody is at.

@MainActor
public final class ConsentModel: ObservableObject {
  public let task: String
  public let requester: String
  /// Which KOS asks, when this Mac is paired with more than one.
  public let kos: String?
  /// The chat asking, on the dashboard, to read before allowing.
  public let chat: URL?
  /// Whole minutes the owner may choose from, longest last.
  public let offered: [Int]
  /// The most a custom length may be: the owner's longest session.
  public let longest: Int
  public let timeout: Int
  /// The asking KOS's face.
  public let face: FaceLook
  @Published public var minutes: Int
  /// A length of the owner's own, set with the stepper.
  @Published public var custom = false
  @Published public var remaining: Int
  /// The screen and the windows the owner can hand KOS, and the one chosen.
  @Published public var targets: [TargetChoice] = []
  @Published public var target = TargetChoice.screen
  /// The app KOS asked to work in, when it said.
  public var suggested: String?
  public var allow: (Int, String) -> Void = { _, _ in }
  /// Allowed, and from now on without asking: the chosen target is remembered on this Mac.
  public var always: (Int, String) -> Void = { _, _ in }
  public var deny: () -> Void = {}

  var chosen: TargetChoice? { targets.first { $0.id == target } }

  public init(
    task: String, requester: String, kos: String? = nil, chat: URL? = nil, offered: [Int], longest: Int? = nil, timeout: Int,
    face: FaceLook = .kos
  ) {
    self.task = task
    self.face = face
    self.requester = requester
    self.kos = kos
    self.chat = chat
    self.offered = offered
    self.longest = max(1, longest ?? offered.last ?? 60)
    self.timeout = timeout
    minutes = offered.last ?? 5
    remaining = timeout
  }
}

public struct ConsentView: View {
  @ObservedObject private var model: ConsentModel

  public init(model: ConsentModel) {
    self.model = model
  }

  public var body: some View {
    VStack(spacing: 16) {
      ZStack {
        Pulsing(period: 1.6) { glow in
          Circle()
            .fill(Theme.accent.opacity(0.08 + 0.14 * glow))
            .frame(width: 84, height: 84)
            .blur(radius: 10)
        }
        KOSFace(size: 54, mood: .needsYou, look: model.face)
      }
      .padding(.top, 6)

      VStack(spacing: 5) {
        Text("KOS wants to use this Mac").font(.kos(.title, .semibold)).foregroundStyle(Theme.text)
          .multilineTextAlignment(.center)
          .fixedSize(horizontal: false, vertical: true)
        // A long name goes on under itself, whole: who asks is read before a yes.
        ViewThatFits(in: .horizontal) {
          HStack(spacing: 4) { asker }
          VStack(spacing: 2) { asker }.multilineTextAlignment(.center)
        }
      }

      Card(tone: Theme.accent, wash: true, padding: EdgeInsets(top: 12, leading: 12, bottom: 12, trailing: 12)) {
        // Longer than five lines, it scrolls, the sixth cut to say there is more.
        NoTaller(than: KOSType.dense.scaled * 1.25 * 5.6) {
          ViewThatFits(in: .vertical) {
            task
            OverlayScroll { task }
          }
        }
      }

      VStack(alignment: .leading, spacing: 7) {
        Text("For").font(.kos(.small, .medium)).foregroundStyle(Theme.muted)
        FlowRow(spacing: 6) {
          ForEach(model.offered, id: \.self) { minutes in
            Button(minutesWords(minutes)) {
              model.custom = false
              model.minutes = minutes
            }
            .buttonStyle(ChipStyle(selected: !model.custom && model.minutes == minutes))
          }
          Button("Custom") { model.custom = true }
            .buttonStyle(ChipStyle(selected: model.custom))
        }
        if model.custom {
          MinutesStepper(minutes: $model.minutes, longest: model.longest)
            .transition(.opacity.combined(with: .move(edge: .top)))
        }
      }
      .frame(maxWidth: .infinity, alignment: .leading)
      .animation(Theme.spring, value: model.custom)

      if model.targets.count > 1 { TargetPicker(model: model) }

      Text(model.target == TargetChoice.screen
        ? "It will see this screen and use the mouse and keyboard: that includes any app already open. Touch either to pause it. It never types into password fields or sees the apps you hid."
        : "It will see only this window and act only in it, bringing it to the front first. Touch the mouse or keyboard to pause it.")
        .font(.kos(.small))
        .foregroundStyle(Theme.muted)
        .fixedSize(horizontal: false, vertical: true)
        .frame(maxWidth: .infinity, alignment: .leading)

      if model.chosen?.web == true, let app = model.chosen?.app {
        Text("\(app) shows web pages: allowing it is allowing every site in it.")
          .font(.kos(.small))
          .foregroundStyle(Theme.warn)
          .fixedSize(horizontal: false, vertical: true)
          .frame(maxWidth: .infinity, alignment: .leading)
      }

      VStack(alignment: .leading, spacing: 12) {
        AnswerRow {
          Button("No", action: model.deny)
            .buttonStyle(KOSButtonStyle(.secondary))
            .keyboardShortcut(.cancelAction)
          ChipFlow(spacing: 8, trailing: true) {
            if model.chosen?.keepable ?? true {
              Button { model.always(model.minutes, model.target) } label: { NamedLabel("Always allow", name: model.chosen?.app ?? "the screen") }
                .buttonStyle(KOSButtonStyle(.secondary))
                .environment(\.kosLabelsGiveWay, true)
            }
            Button(allowLabel) { model.allow(model.minutes, model.target) }
              .buttonStyle(KOSButtonStyle(.primary))
              .keyboardShortcut(.defaultAction)
          }
        }
        Countdown(remaining: model.remaining, timeout: model.timeout)
      }
    }
    .padding(Theme.gutter)
    .frame(width: 420)
    .background(Theme.bg)
  }

  @ViewBuilder
  private var asker: some View {
    Text("Asked from").foregroundStyle(Theme.muted).font(.kos(.control))
    if let chat = model.chat {
      KOSLink(model.requester, to: chat, size: KOSType.control.scaled)
    } else {
      Text(model.requester).foregroundStyle(Theme.accent).font(.kos(.control, .medium))
    }
    if let kos = model.kos {
      Text("on \(kos)").foregroundStyle(Theme.muted).font(.kos(.control))
    }
  }

  private var task: some View {
    Text(model.task)
      .font(.kos(.dense))
      .foregroundStyle(Theme.text)
      .multilineTextAlignment(.leading)
      .fixedSize(horizontal: false, vertical: true)
      .frame(maxWidth: .infinity, alignment: .leading)
  }
}

/// Its content's own height, up to a most.
private struct NoTaller: Layout {
  let most: CGFloat

  init(than most: CGFloat) {
    self.most = most
  }

  func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
    guard let content = subviews.first else { return .zero }
    let own = content.sizeThatFits(ProposedViewSize(width: proposal.width, height: nil))
    return CGSize(width: own.width, height: min(own.height, most))
  }

  func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
    subviews.first?.place(at: bounds.origin, proposal: ProposedViewSize(bounds.size))
  }
}

/// A thin bar running down under the buttons, edge to edge with them, and the seconds until the ask says no by itself.
struct Countdown: View {
  let remaining: Int
  let timeout: Int

  /// The last seconds of the wait, when the bar and the words turn warn.
  static let soon = 10

  var body: some View {
    let soon = remaining <= Self.soon
    VStack(alignment: .leading, spacing: 6) {
      GeometryReader { geo in
        ZStack(alignment: .leading) {
          Capsule().fill(Theme.line)
          Capsule()
            .fill(soon ? Theme.warn : Theme.accent.opacity(0.55))
            .frame(width: geo.size.width * CGFloat(remaining) / CGFloat(max(timeout, 1)))
            .animation(.linear(duration: 1), value: remaining)
        }
      }
      .frame(height: 3)
      Text("Says no in \(remaining) s")
        .font(.kos(.tiny))
        .monospacedDigit()
        .foregroundStyle(soon ? Theme.warn : Theme.faint)
    }
    .frame(maxWidth: .infinity, alignment: .leading)
  }
}

extension ConsentView {
  var allowLabel: String {
    "This time, \(minutesWords(model.minutes))"
  }
}

/// What to share, as a screen-sharing picker asks it: the whole screen, or one window, each as it looks now.
struct TargetPicker: View {
  @ObservedObject var model: ConsentModel

  private let columns = [GridItem(.flexible(), spacing: 8), GridItem(.flexible(), spacing: 8)]

  var body: some View {
    VStack(alignment: .leading, spacing: 7) {
      HStack(spacing: 4) {
        Text("Share").font(.kos(.small, .medium)).foregroundStyle(Theme.muted)
        if let app = model.suggested {
          Text("· KOS asked for \(app)").font(.kos(.small)).foregroundStyle(Theme.faint)
        }
      }
      OverlayScroll {
        LazyVGrid(columns: columns, spacing: 8) {
          ForEach(model.targets) { choice in
            TargetTile(choice: choice, selected: choice.id == model.target) { model.target = choice.id }
          }
        }
        .padding(1)
      }
      .frame(maxHeight: 236)
    }
  }
}

/// One window, or the screen: its picture, its app's icon and its title; lit when chosen.
private struct TargetTile: View {
  let choice: TargetChoice
  let selected: Bool
  let choose: () -> Void
  @State private var hovering = false

  var body: some View {
    Button(action: choose) {
      // A choice drawn as a card: picked on the accent's tint, lit under the pointer.
      Card(picked: selected, lit: hovering, padding: 6, spacing: 6) {
        ZStack {
          RoundedRectangle(cornerRadius: Theme.radiusXs, style: .continuous).fill(Theme.bg)
          if let picture = choice.thumbnail {
            Image(nsImage: picture).resizable().aspectRatio(contentMode: .fit).padding(4)
          } else {
            Image(systemName: choice.app == nil ? "display" : "macwindow").font(.system(size: 20)).foregroundStyle(Theme.faint)
          }
        }
        .frame(height: 92)
        HStack(spacing: 5) {
          if let icon = choice.icon {
            Image(nsImage: icon).resizable().frame(width: 14, height: 14)
          } else if choice.app == nil {
            Image(systemName: "display").font(.kos(.tiny)).foregroundStyle(Theme.muted)
          }
          Text(choice.app.map { app in choice.title.isEmpty ? app : "\(app): \(choice.title)" } ?? choice.title)
            .font(.kos(.small, selected ? .semibold : .medium))
            .foregroundStyle(selected ? Theme.text : Theme.muted)
            .lineLimit(1)
            .truncationMode(.tail)
        }
      }
      .contentShape(Rectangle())
    }
    .buttonStyle(.plain)
    .onHover { hovering = $0 }
    .pointingHand()
    .animation(Theme.hover, value: hovering)
    .animation(Theme.hover, value: selected)
    .help(choice.app.map { "\($0): \(choice.title)" } ?? choice.title)
  }
}

/// A length of the owner's own: five minutes a step, one at a time under ten, never past the longest.
struct MinutesStepper: View {
  @Binding var minutes: Int
  let longest: Int

  var body: some View {
    HStack(spacing: 10) {
      step("minus", enabled: minutes > 1) { minutes = max(1, minutes - (minutes <= 10 ? 1 : 5)) }
      Text(minutesWords(minutes))
        .font(.kos(.dense, .semibold, design: .rounded))
        .monospacedDigit()
        .foregroundStyle(Theme.text)
        .frame(minWidth: 64)
      step("plus", enabled: minutes < longest) { minutes = min(longest, minutes + (minutes < 10 ? 1 : 5)) }
      Text("up to \(minutesWords(longest))").font(.kos(.tiny)).foregroundStyle(Theme.faint)
    }
  }

  private func step(_ symbol: String, enabled: Bool, action: @escaping () -> Void) -> some View {
    Button(action: action) {
      Image(systemName: symbol).font(.kos(.tiny, .bold))
    }
    .buttonStyle(KOSButtonStyle(.secondary))
    .disabled(!enabled)
  }
}
