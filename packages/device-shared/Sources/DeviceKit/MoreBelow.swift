import SwiftUI

/// A box that scrolls only when what it holds is taller than its room, and then says so: "More below" stands under it
/// from the first drawing until its end has been in sight, since a line cut short, or a bar that shows on a scroll,
/// can be missed. Pressed, it goes on by what shows. For words read before a yes, where what the sign alone hides is no
/// reason for it: they come into sight as it goes. A menu's lines are looked through, not read: there it says for as
/// long as it is so which way the rest is, "More below" or "More above".
public struct MoreBelow<Content: View>: View {
  private let most: CGFloat
  private let menu: Bool
  private let edge: CGFloat
  private let content: Content
  @State private var space = UUID()
  /// Where the content is in the box, and the box.
  @State private var page = Measured()
  @State private var box = Measured()
  /// The box and the sign's place under it.
  @State private var room = Measured()
  /// The end has been in sight.
  @State private var read = false

  /// At most `most` tall, a height its row never squeezes; left out, as tall as it is given.
  public init(most: CGFloat = .infinity, @ViewBuilder content: () -> Content) {
    self.most = most
    menu = false
    edge = 0
    self.content = content()
  }

  /// A menu's, as tall as it is given, `edge` of its content blank at the top and at the foot: that alone out of sight
  /// is no more to see. The sign never takes the keyboard, which is the menu's.
  public init(menu edge: CGFloat, @ViewBuilder content: () -> Content) {
    most = .infinity
    menu = true
    self.edge = edge
    self.content = content()
  }

  /// Marks to scroll to stand this far apart: two are what shows, less a little to read on from.
  private var half: CGFloat { max(8, (box.height - min(24, box.height / 4)) / 2) }
  private var atEnd: Bool {
    let shows = menu ? box.height : room.height
    return page.height > 0 && shows > 0 && shows - page.top >= page.height - blank
  }
  private var below: Bool { menu ? !atEnd : !read }
  private var above: Bool { menu && -page.top > blank }
  /// How much may be out of sight with nothing to see in it: in a menu its edge and the air in a line round its words.
  private var blank: CGFloat { menu ? edge + 8 : 1 }

  public var body: some View {
    NoTaller(than: most) {
      // Chosen by what fits, not by a measure that comes a pass later: the sign is there when the content first is.
      ViewThatFits(in: .vertical) {
        content
        if menu { content.padding(.bottom, -edge) }
        ScrollViewReader { scroller in
          VStack(alignment: .leading, spacing: 8) {
            scrolled
            if below || above {
              HStack(spacing: 4) {
                if below { more("below", scroller) }
                if above { more("above", scroller) }
              }
              .padding(.bottom, edge)
            }
          }
          .onGeometryChange(for: Measured.self) { Measured(height: $0.size.height) } action: { room = $0 }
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

  /// Both ways at once, the way back is its arrow alone.
  @ViewBuilder
  private func more(_ way: String, _ scroller: ScrollViewProxy) -> some View {
    let up = way == "above", mark = -page.top / half
    let button = Button {
      let next = up ? Int((mark - 0.01).rounded(.up)) - 2 : Int(mark + 0.01) + 2, last = Int((page.height / half).rounded(.up)) - 1
      scroller.scrollTo(max(0, min(next, last)), anchor: .top)
    } label: {
      if up && below {
        Image(systemName: "chevron.up")
      } else {
        Label("More \(way)", systemImage: up ? "chevron.up" : "chevron.down")
      }
    }
    .buttonStyle(KOSButtonStyle(.secondary, small: true))
    .accessibilityLabel("More \(way)")
    #if os(iOS)
    .frame(minHeight: 44)
    .contentShape(Rectangle())
    #endif
    // Said only for a menu: elsewhere whether the keyboard goes to buttons is the Mac's setting to say.
    if menu { button.focusable(false) } else { button }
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
