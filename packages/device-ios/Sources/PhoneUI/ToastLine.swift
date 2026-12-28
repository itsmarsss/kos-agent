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
      if let toast = toasts.shown {
        ToastCard(toast.words, variant: toast.tone == .done ? .success : .error) { toasts.dismiss() }
          .padding(.horizontal, 12)
          .padding(.top, under.height + 8)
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
  @Published private(set) var height: CGFloat = 0
  private var head = CGRect.zero
  private var rows: [UUID: CGRect] = [:]
  /// Rows no longer drawn: a list keeps one it scrolled away, and says nothing of its place as it comes back.
  private var gone: Set<UUID> = []

  /// The widest gap between the head and a row that belongs to it.
  nonisolated static let gap: CGFloat = 24

  nonisolated static func height(_ head: CGRect, _ rows: [CGRect]) -> CGFloat {
    rows.sorted { $0.minY < $1.minY }.reduce(head.maxY) { foot, row in row.minY <= foot + gap ? max(foot, row.maxY) : foot } - head.minY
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

  /// Said only as it changes: a page that scrolls is measured at every step.
  private func measure() {
    let now = Self.height(head, rows.filter { !gone.contains($0.key) }.map(\.value))
    if now != height { height = now }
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
