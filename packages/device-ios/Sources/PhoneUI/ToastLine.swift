import DeviceKit
import PhoneCore
import SwiftUI

/// What the owner did on a page, said for a moment, clear of the tabs and the composer: a run started, a restore done, a
/// decision that did not go. The kit's `ToastCard`, 8 under what heads the page (`PageTop`), so it covers none of it.
struct ToastLine: View {
  @ObservedObject var toasts: Toasts
  @ObservedObject var under: PageTop
  @Environment(\.accessibilityReduceMotion) private var still

  var body: some View {
    ZStack {
      // On a page just opened, not before it is known where.
      if let toast = toasts.shown, let height = under.height {
        ToastCard(toast.words, variant: toast.tone == .done ? .success : .error) { toasts.dismiss() }
          .padding(.horizontal, 12)
          .padding(.top, height + 8)
          .transition(.offset(y: -8).combined(with: .opacity))
          .accessibilityAddTraits(.updatesFrequently)
      }
    }
    .animation(still ? nil : Theme.spring, value: toasts.shown)
    .animation(still ? nil : Theme.spring, value: under.height)
  }
}

/// How far down a page what heads it reaches: its head, whatever height that has, and each row of controls that follows
/// it, as they are drawn. `PageFrame` measures the head, and a row says where it is with `headsPage`.
@MainActor
final class PageTop: ObservableObject {
  /// Nil until the page is first drawn, its rows and all.
  @Published private(set) var height: CGFloat?
  private var head: CGRect?
  private var rows: [UUID: CGRect] = [:]
  /// Rows no longer drawn: a list keeps one it scrolled away, and says nothing of its place as it comes back.
  private var gone: Set<UUID> = []
  /// The rows that headed the page as it was last measured.
  private var counted: Set<UUID> = []
  private var measuring = false

  /// The widest gap between the head and a row that belongs to it.
  nonisolated static let gap: CGFloat = 24
  /// The same for a row that was counted: a pull to refresh takes it from the head for a moment.
  nonisolated static let pull: CGFloat = 160

  nonisolated static func measured(_ head: CGRect, _ rows: [UUID: CGRect], counted: Set<UUID> = []) -> (height: CGFloat, counted: Set<UUID>) {
    var foot = head.maxY, now: Set<UUID> = []
    for (id, row) in rows.sorted(by: { $0.value.minY < $1.value.minY }) where row.height > 0 && row.minY <= foot + (counted.contains(id) ? pull : gap) {
      foot = max(foot, row.maxY)
      now.insert(id)
    }
    return (foot - head.minY, now)
  }

  func headed(_ at: CGRect) {
    head = at
    measure()
  }

  func row(_ id: UUID, at: CGRect) {
    rows[id] = at
    measure()
  }

  func row(_ id: UUID, drawn: Bool) {
    if drawn { gone.remove(id) } else { gone.insert(id) }
    measure()
  }

  /// The head and its rows each say where they are as the page is drawn: it is measured once they all have, on the next
  /// turn of the loop, and said only as it changes.
  private func measure() {
    guard !measuring else { return }
    measuring = true
    RunLoop.main.perform(inModes: [.common]) { [weak self] in
      MainActor.assumeIsolated {
        guard let self else { return }
        self.measuring = false
        guard let head = self.head else { return }
        let now = Self.measured(head, self.rows.filter { !self.gone.contains($0.key) }, counted: self.counted)
        self.counted = now.counted
        if now.height != self.height { self.height = now.height }
      }
    }
  }
}

private struct HeadsPage: ViewModifier {
  @Environment(\.pageTop) private var top
  @State private var id = UUID()

  func body(content: Content) -> some View {
    content
      .onGeometryChange(for: CGRect.self) { $0.frame(in: .global) } action: { top?.row(id, at: $0) }
      .onAppear { top?.row(id, drawn: true) }
      .onDisappear { top?.row(id, drawn: false) }
  }
}

extension View {
  /// A row of controls, or a line, that a page may have right under its head: a toast stands under it then.
  func headsPage() -> some View { modifier(HeadsPage()) }
}

private struct PageTopKey: EnvironmentKey {
  static let defaultValue: PageTop? = nil
}

private struct ToastsKey: EnvironmentKey {
  static let defaultValue: Toasts? = nil
}

extension EnvironmentValues {
  var pageTop: PageTop? {
    get { self[PageTopKey.self] }
    set { self[PageTopKey.self] = newValue }
  }

  /// What the pages say, each over itself.
  var toasts: Toasts? {
    get { self[ToastsKey.self] }
    set { self[ToastsKey.self] = newValue }
  }
}
