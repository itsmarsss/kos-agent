import SwiftUI

/// Words that scroll only when they are taller than their room, and then say so: "More below" stands under them from
/// the first drawing until their end has been in sight, since a line cut short, or a bar that shows on a scroll, can
/// be missed. Pressed, it goes on by what shows. For words read before a yes, where what the sign alone hides is no
/// reason for it: they come into sight as it goes. The box is whole lines tall, and scrolled between two, the line
/// going out at an edge fades (`RowFade`): none is cut. A menu's lines are looked through, not read: `MenuScroll`.
public struct MoreBelow<Content: View>: View {
  private let most: CGFloat
  private let font: Font
  private let content: Content
  @State private var space = UUID()
  /// Where the words are in their box, and the box.
  @State private var page = Measured()
  @State private var box = Measured()
  /// The box and the sign's place under it.
  @State private var room = Measured()
  @State private var lines = TextLines()
  /// The end has been in sight.
  @State private var read = false

  /// At most `most` tall, a height its row never squeezes; left out, as tall as it is given. `font` is the words'.
  public init(most: CGFloat = .infinity, font: Font, @ViewBuilder content: () -> Content) {
    self.most = most
    self.font = font
    self.content = content()
  }

  private var offset: CGFloat { -page.top }
  /// With the sign gone the box has its room, in whole lines.
  private var atEnd: Bool { page.height > 0 && lines.more > 0 && lines.whole(room.height) + offset >= page.height - 1 }

  public var body: some View {
    NoTaller(than: most) {
      // Chosen by what fits, not by a measure that comes a pass later: the sign is there when the words first are.
      ViewThatFits(in: .vertical) {
        content
        ScrollViewReader { scroller in
          VStack(alignment: .leading, spacing: 8) {
            WholeLines {
              scrolled
              Text(verbatim: "A").hidden().accessibilityHidden(true)
                .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { lines.one = $0 }
              Text(verbatim: "A\nA").fixedSize().hidden().accessibilityHidden(true)
                .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { lines.two = $0 }
            }
            if !read { more(scroller) }
          }
          .onGeometryChange(for: Measured.self) { Measured(height: $0.size.height) } action: { room = $0 }
        }
        .onChange(of: atEnd, initial: true) { _, now in if now { read = true } }
      }
    }
    .font(font)
  }

  private var scrolled: some View {
    let above = RowFade.above(offset: offset, page: page.height, row: lines.more, strip: 0)
    let below = RowFade.below(offset: offset, box: box.height, page: page.height, row: lines.more, strip: 0)
    return PlainScroll {
      content
        .id(space)
        .onGeometryChange(for: Measured.self) { Measured(top: $0.frame(in: .named(space)).minY, height: $0.size.height) } action: { page = $0 }
    }
    .coordinateSpace(.named(space))
    .onGeometryChange(for: Measured.self) { Measured(height: $0.size.height) } action: { box = $0 }
    .mask { RowFade.mask(above: above, below: below, box: box.height) }
  }

  private func more(_ scroller: ScrollViewProxy) -> some View {
    Button {
      // By what shows less a line to read on from, a whole number of lines from the top.
      let most = page.height - box.height
      guard most > 0, lines.more > 0 else { return }
      let shows = (box.height / lines.more).rounded(.down)
      let next = ((offset / lines.more + 0.01).rounded(.down) + max(1, shows - 1)) * lines.more
      scroller.scrollTo(space, anchor: UnitPoint(x: 0, y: min(1, next / most)))
    } label: {
      Label("More below", systemImage: "chevron.down")
    }
    .buttonStyle(KOSButtonStyle(.secondary, small: true))
    .accessibilityLabel("More below")
    #if os(iOS)
    .frame(minHeight: 44)
    .contentShape(Rectangle())
    #endif
  }
}

/// Its first view as tall as the whole lines it has room for, by its other two: a line of the text and two of them.
private struct WholeLines: Layout {
  private func height(_ room: CGFloat?, _ subviews: Subviews) -> CGFloat? {
    let lines = TextLines(one: subviews[1].sizeThatFits(.unspecified).height, two: subviews[2].sizeThatFits(.unspecified).height)
    return room.map { $0.isFinite ? lines.whole($0) : $0 }
  }

  func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
    subviews[0].sizeThatFits(ProposedViewSize(width: proposal.width, height: height(proposal.height, subviews)))
  }

  func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
    subviews[0].place(at: bounds.origin, proposal: ProposedViewSize(bounds.size))
    for probe in subviews.dropFirst() { probe.place(at: bounds.origin, proposal: .unspecified) }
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
