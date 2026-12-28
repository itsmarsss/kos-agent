import DeviceCore
import SwiftUI

/// A chat's row in the list of them, as every surface draws it (`ChatListRow`): its name, cut at its end, and its age.
public struct ChatRowWords: View {
  private let title: String
  private let at: Date
  private let now: Date
  private let finger: Bool

  /// `finger` for the list a finger presses, whose words are larger.
  public init(_ title: String, at: Date, now: Date, finger: Bool = false) {
    self.title = title
    self.at = at
    self.now = now
    self.finger = finger
  }

  public var body: some View {
    HStack(spacing: 8) {
      Text(title).font(.kos(finger ? .row : .table)).lineLimit(1).truncationMode(.tail)
      Spacer(minLength: 0)
      Text(ChatListRow.age(at, now: now)).font(.kos(finger ? .dense : .detail)).monospacedDigit().foregroundStyle(Theme.faint).fixedSize()
        .accessibilityLabel(ChatTime.relative(min(at, now), now: now))
    }
  }
}
