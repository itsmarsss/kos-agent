import SwiftUI

/// A menu's lines where they are more than its room, as the Mac's own menus scroll: the row past an edge fades
/// (`RowFade`), and a small chevron stands there while there is more that way. Pressed it goes on by what shows; the
/// pointer resting on it goes on a row at a time. It never takes the keyboard, which is the menu's, and VoiceOver
/// hears it as "More below" or "More above".
public struct MenuScroll<Content: View>: View {
  private let row: CGFloat
  private let edge: CGFloat
  private let content: Content
  @Environment(\.accessibilityReduceMotion) private var still
  @State private var space = UUID()
  @State private var page = Measured()
  @State private var box = Measured()

  /// `row`: a line's height with the gap under it. `edge`: what is blank under the last one.
  public init(row: CGFloat, edge: CGFloat, @ViewBuilder content: () -> Content) {
    self.row = row
    self.edge = edge
    self.content = content()
  }

  /// The edge, and the air in a line round its words: that alone out of sight is no more to see.
  private var blank: CGFloat { edge + 8 }
  private var offset: CGFloat { -page.top }
  private var most: CGFloat { max(0, page.height - box.height) }

  public var body: some View {
    let above = RowFade.above(offset: min(offset, most), page: page.height, row: row, strip: MenuEdge.strip, edge: edge, blank: blank)
    let below = RowFade.below(offset: max(0, offset), box: box.height, page: page.height, row: row, strip: MenuEdge.strip, edge: edge, blank: blank)
    ScrollViewReader { scroller in
      PlainScroll {
        content
          .id(space)
          .onGeometryChange(for: Measured.self) { Measured(top: $0.frame(in: .named(space)).minY, height: $0.size.height) } action: { page = $0 }
      }
      .scrollBounceBehavior(.basedOnSize)
      .coordinateSpace(.named(space))
      .onGeometryChange(for: Measured.self) { Measured(height: $0.size.height) } action: { box = $0 }
      .mask { RowFade.mask(above: above, below: below, box: box.height) }
      .overlay(alignment: .top) { if above != nil { MenuMore(up: true) { go(up: true, by: $0, scroller) } } }
      .overlay(alignment: .bottom) { if below != nil { MenuMore(up: false) { go(up: false, by: $0, scroller) } } }
    }
  }

  /// On by a page less what the edges hide, or by one row.
  private func go(up: Bool, by step: MenuMore.Step, _ scroller: ScrollViewProxy) {
    guard most > 0 else { return }
    let far = step == .row ? row : max(row, ((box.height - 2 * MenuEdge.strip) / row).rounded(.down) * row - row)
    let next = offset + (up ? -far : far)
    withAnimation(still ? nil : step == .row ? .linear(duration: MenuMore.pace) : Theme.hover) {
      scroller.scrollTo(space, anchor: UnitPoint(x: 0, y: min(1, max(0, next / most))))
    }
  }
}

/// The chevron at a menu's edge that has more past it.
private struct MenuMore: View {
  enum Step { case page, row }

  let up: Bool
  let go: (Step) -> Void
  @State private var resting = false

  /// How long the pointer rests before the rows move, and how long each takes.
  static let rest: TimeInterval = 0.25
  static let pace: TimeInterval = 0.09
  /// How far in from the edge a press counts: past the chevron's own place for a finger.
  private static var reach: CGFloat {
    #if os(iOS)
    44
    #else
    MenuEdge.strip
    #endif
  }

  var body: some View {
    Button { go(.page) } label: {
      Image(systemName: up ? "chevron.up" : "chevron.down")
        .font(.system(size: 9, weight: .bold))
        .foregroundStyle(Theme.muted)
        .frame(height: MenuEdge.strip)
        .frame(maxWidth: .infinity, minHeight: Self.reach, alignment: up ? .top : .bottom)
        .contentShape(Rectangle())
    }
    .buttonStyle(.plain)
    .focusable(false)
    .accessibilityLabel(up ? "More above" : "More below")
    .onHover { resting = $0 }
    .task(id: resting) {
      guard resting, (try? await Task.sleep(for: .seconds(Self.rest))) != nil else { return }
      while !Task.isCancelled {
        go(.row)
        try? await Task.sleep(for: .seconds(Self.pace))
      }
    }
  }
}

/// How deep the chevron's place at a menu's edge is, where no words show.
enum MenuEdge { static let strip: CGFloat = 16 }
