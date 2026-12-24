import SwiftUI

/// The bar at the top of the screen while KOS has this Mac: who, for what,
/// and the two buttons that matter, as capsules inside the bar's own.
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
        HStack(spacing: 6) {
          // The step at work while KOS says one, else what the session is for.
          Text(model.step ?? model.task)
            .lineLimit(1)
            .truncationMode(.tail)
            .frame(maxWidth: 230, alignment: .leading)
            .fixedSize(horizontal: true, vertical: false)
          // Re-read each quarter minute: a countdown that ticks every second would only pull the eye.
          TimelineView(.periodic(from: .now, by: 15)) { context in
            Text("· \(left(at: context.date))").monospacedDigit()
          }
        }
        .font(.kos(.tiny))
        .foregroundStyle(Theme.muted)
      }
      Spacer(minLength: 4)
      if model.listening {
        Image(systemName: model.reconnecting ? "mic.slash.fill" : "mic.fill")
          .font(.system(size: 12, weight: .semibold))
          .foregroundStyle(model.reconnecting ? Theme.warn : Theme.accent)
          .help(model.reconnecting ? "Microphone reconnecting" : "KOS is listening")
          .accessibilityLabel(model.reconnecting ? "Microphone reconnecting" : "KOS is listening")
      }
      Button("+15 min", action: model.extend)
        .buttonStyle(KOSButtonStyle(.ghost, capsule: true))
        .help("Give KOS fifteen more minutes")
      Button(model.paused ? "Hand back" : "Take over", action: model.paused ? model.resume : model.pause)
        .buttonStyle(KOSButtonStyle(.secondary, capsule: true))
        // As wide as the wider word, so the bar keeps its size when it pauses.
        .frame(minWidth: 88)
      Button("Stop", action: model.stop).buttonStyle(KOSButtonStyle(.danger, capsule: true))
    }
    .padding(.leading, 12)
    .padding(.trailing, 8)
    .frame(height: Self.height)
    .background(Theme.panel.opacity(0.96), in: Capsule())
    .overlay(CapsuleEdge().strokeBorder(tone.opacity(Theme.edge)))
    .shadow(color: tone.opacity(0.35), radius: 12)
    // A dark lift under the glow, so the bar stands off a light page as well as a dark one.
    .shadow(color: .black.opacity(0.18), radius: 4, y: 1)
    .padding(14)
  }

  private func left(at now: Date) -> String {
    let minutes = Int((model.until.timeIntervalSince(now) / 60).rounded(.up))
    return minutes <= 1 ? "under a minute left" : "\(minutesWords(minutes)) left"
  }
}
