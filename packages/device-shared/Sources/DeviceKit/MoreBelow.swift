import SwiftUI

/// A box that scrolls only when what it holds is taller than its room, and then says so: "More below" stands under it
/// from the first drawing until its end has been in sight, since a line cut short, or a bar that shows on a scroll,
/// can be missed. Pressed, it goes on by what shows. For words read before a yes, a menu's lines, any scrolled box.
public struct MoreBelow<Content: View>: View {
  private let most: CGFloat
  private let focusable: Bool
  private let content: Content
  @State private var space = UUID()
  /// Where the content is in the box, and the box.
  @State private var page = Measured()
  @State private var box = Measured()
  /// The end has been in sight.
  @State private var read = false

  /// At most `most` tall, a height its row never squeezes; left out, as tall as it is given. In a menu run by the
  /// keyboard "More below" is not `focusable`: a press on it leaves the keys the menu's.
  public init(most: CGFloat = .infinity, focusable: Bool = true, @ViewBuilder content: () -> Content) {
    self.most = most
    self.focusable = focusable
    self.content = content()
  }

  /// Marks to scroll to stand this far apart: two are what shows, less a little to read on from.
  private var half: CGFloat { max(8, (box.height - min(24, box.height / 4)) / 2) }
  private var atEnd: Bool { page.height > 0 && box.height > 0 && box.height - page.top >= page.height - 1 }

  public var body: some View {
    NoTaller(than: most) {
      // Chosen by what fits, not by a measure that comes a pass later: the sign is there when the content first is.
      ViewThatFits(in: .vertical) {
        content
        ScrollViewReader { scroller in
          VStack(alignment: .leading, spacing: 8) {
            scrolled
            if !read { more(scroller) }
          }
        }
        .onChange(of: atEnd, initial: true) { _, now in if now { read = true } }
      }
    }
  }

  private var scrolled: some View {
    PlainScroll {
      content
        .background(alignment: .top) {
          VStack(spacing: 0) {
            ForEach(0..<max(1, Int((page.height / half).rounded(.up))), id: \.self) { n in Color.clear.frame(height: half).id(n) }
          }
          .frame(height: 0, alignment: .top)
          .accessibilityHidden(true)
        }
        .onGeometryChange(for: Measured.self) { Measured(top: $0.frame(in: .named(space)).minY, height: $0.size.height) } action: { page = $0 }
    }
    .coordinateSpace(.named(space))
    .onGeometryChange(for: Measured.self) { Measured(height: $0.size.height) } action: { box = $0 }
  }

  private func more(_ scroller: ScrollViewProxy) -> some View {
    Button {
      let next = Int(-page.top / half + 0.01) + 2, last = Int((page.height / half).rounded(.up)) - 1
      scroller.scrollTo(max(0, min(next, last)), anchor: .top)
    } label: {
      Label("More below", systemImage: "chevron.down")
    }
    .buttonStyle(KOSButtonStyle(.secondary, small: true))
    .focusable(focusable)
    #if os(iOS)
    .frame(minHeight: 44)
    .contentShape(Rectangle())
    #endif
  }
}

/// A vertical scroll view whose bar takes no room of its own. A Mac's always-shown bar would: it set the calendar's
/// hours narrower than the days' names over them. A phone's never does.
#if os(macOS)
typealias PlainScroll = OverlayScroll
#else
typealias PlainScroll = ScrollView
#endif

/// What a scroll view's page and box are measured as. Not a CGRect: in a type one package gives another, a release
/// build of Swift 6.1 stops on it.
struct Measured: Equatable, Sendable {
  var top: CGFloat = 0
  var width: CGFloat = 0
  var height: CGFloat = 0
}

/// Its content's own height, up to a most; with none, up to what it is given.
private struct NoTaller: Layout {
  let most: CGFloat

  init(than most: CGFloat) {
    self.most = most
  }

  func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
    guard let content = subviews.first else { return .zero }
    let own = content.sizeThatFits(ProposedViewSize(width: proposal.width, height: nil))
    return CGSize(width: own.width, height: min(own.height, most.isFinite ? most : proposal.height ?? most))
  }

  func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
    subviews.first?.place(at: bounds.origin, proposal: ProposedViewSize(bounds.size))
  }
}
