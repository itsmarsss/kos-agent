import SwiftUI

/// The bar at the top of the screen while KOS has this Mac: who, for what,
/// and the buttons that matter, as capsules inside the bar's own.
///
/// It is as wide as what it says, up to the screen it is on (`frame`).
/// Short of room, the words give way and the buttons never do: the line
/// under the headline is cut first, being the longer, then the headline;
/// the microphone and the buttons keep their size, on one line, and Stop is
/// whole at any width a Mac's screen has. Stop is also where it was: the
/// bar grows and shrinks at its leading end, its trailing edge kept.
@MainActor
public final class SessionBarModel: ObservableObject {
  @Published public var task: String
  @Published public var paused = false
  /// The step KOS says is under way, in its words: said in place of the task while there is one.
  @Published public var step: String?
  /// KOS says the session's chat waits on the owner for an approval.
  @Published public var waiting = false
  /// The chat's microphone is open, the chat window in sight or not: the bar says so for as long as it is.
  @Published public var listening = false
  /// Hands-free lost the recognizer and is trying it again.
  @Published public var reconnecting = false
  /// When the session ends unless the owner gives it more.
  @Published public var until: Date
  /// The face of the KOS at work.
  public let face: FaceLook
  public var pause: () -> Void = {}
  public var resume: () -> Void = {}
  public var stop: () -> Void = {}
  public var extend: () -> Void = {}

  public init(task: String, until: Date, face: FaceLook = .kos) {
    self.task = task
    self.until = until
    self.face = face
  }
}

public struct SessionBar: View {
  @ObservedObject private var model: SessionBarModel

  public static let height: CGFloat = 48
  /// The clear margin around the capsule, which holds its glow.
  static let margin: CGFloat = 14

  /// Where the bar's window goes: as wide as the bar wants (`ideal`) and no wider than the screen's free part
  /// (`visible`: under the menu bar and the notch, beside the Dock), at its top or its bottom. Centred when it
  /// first appears; from then on its trailing edge stays where that put it (`trailing`), so Stop, the last thing
  /// in it, is never a moving target as the step under way is named and renamed. Only a screen too narrow for
  /// that moves it.
  public static func frame(ideal: CGSize, visible: CGRect, bottom: Bool, trailing: CGFloat? = nil) -> CGRect {
    let width = min(ideal.width.rounded(.up), visible.width)
    let y = bottom ? visible.minY : visible.maxY - ideal.height
    let x = trailing.map { min(max($0 - width, visible.minX), visible.maxX - width) } ?? (visible.midX - width / 2).rounded()
    return CGRect(x: x, y: y, width: width, height: ideal.height)
  }

  public init(model: SessionBarModel) {
    self.model = model
  }

  private var tone: Color { model.paused || model.waiting ? Theme.warn : Theme.accent }

  private var headline: String {
    if model.paused { return "Paused, you have control" }
    return model.waiting ? "Waiting on you" : "KOS is using this Mac"
  }

  public var body: some View {
    HStack(spacing: 12) {
      ZStack(alignment: .bottomTrailing) {
        KOSFace(size: 26, mood: model.paused ? .idle : model.waiting ? .needsYou : .working, look: model.face)
        Pulsing(period: 0.9, running: !(model.paused || model.waiting)) { beat in
          Dot(tone, size: 8)
            .overlay(Circle().strokeBorder(Theme.panel, lineWidth: 1.5))
            .opacity(1 - 0.65 * beat)
        }
      }
      VStack(alignment: .leading, spacing: 1) {
        Text(headline)
          .font(.kos(.control, .semibold))
          .foregroundStyle(Theme.text)
          .lineLimit(1)
        HStack(spacing: 6) {
          // The step at work while KOS says one, else what the session is for.
          Text(model.step ?? model.task)
            .lineLimit(1)
            .truncationMode(.tail)
            .frame(maxWidth: 230, alignment: .leading)
          // Re-read each quarter minute: a countdown that ticks every second would only pull the eye.
          TimelineView(.periodic(from: .now, by: 15)) { context in
            Text("· \(left(at: context.date))").monospacedDigit().lineLimit(1)
          }
          // The time left is said whole for as long as the task has anything to give.
          .layoutPriority(1)
        }
        .font(.kos(.tiny))
        .foregroundStyle(Theme.muted)
      }
      // The words take what room there is before the gap does, and give way before anything else.
      .layoutPriority(1)
      Spacer(minLength: 0)
      // The microphone's own place, there or not: the bar is the same width listening or not, and nothing moves.
      Image(systemName: model.reconnecting ? "mic.slash.fill" : "mic.fill")
        .font(.system(size: 12, weight: .semibold))
        .foregroundStyle(model.reconnecting ? Theme.warn : Theme.accent)
        .frame(width: 16)
        .opacity(model.listening ? 1 : 0)
        .help(model.reconnecting ? "Microphone reconnecting" : "KOS is listening")
        .accessibilityLabel(model.reconnecting ? "Microphone reconnecting" : "KOS is listening")
        .accessibilityHidden(!model.listening)
      // Each button at its own size on one line, whatever the bar is given.
      Group {
        Button("+15 min", action: model.extend)
          .buttonStyle(KOSButtonStyle(.ghost, capsule: true))
          .help("Give KOS fifteen more minutes")
        Button(action: model.paused ? model.resume : model.pause) {
          // As wide as the wider word, so the bar keeps its size when it pauses.
          Text(model.paused ? "Hand back" : "Take over").frame(minWidth: 64)
        }
        .buttonStyle(KOSButtonStyle(.secondary, capsule: true))
        Button("Stop", action: model.stop).buttonStyle(KOSButtonStyle(.danger, capsule: true))
      }
      .lineLimit(1)
      .fixedSize()
    }
    .padding(.leading, 12)
    .padding(.trailing, 8)
    .frame(height: Self.height)
    .background(Theme.panel.opacity(0.96), in: Capsule())
    .overlay(CapsuleEdge().strokeBorder(tone.opacity(Theme.edge)))
    .shadow(color: tone.opacity(0.35), radius: 12)
    // A dark lift under the glow, so the bar stands off a light page as well as a dark one.
    .shadow(color: .black.opacity(0.18), radius: 4, y: 1)
    .padding(Self.margin)
  }

  private func left(at now: Date) -> String {
    let minutes = Int((model.until.timeIntervalSince(now) / 60).rounded(.up))
    return minutes <= 1 ? "under a minute left" : "\(minutesWords(minutes)) left"
  }
}
