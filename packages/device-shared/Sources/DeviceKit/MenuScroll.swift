import SwiftUI

/// A menu's lines where they are more than its room, as the Mac's own menus scroll: the row past an edge fades
/// (`RowFade`), and a small chevron stands there while there is more that way. Pressed it goes on by what shows; the
/// pointer moved onto it and resting there goes on a row at a time. It never takes the keyboard, which is the menu's, and VoiceOver
/// hears it as "More below" or "More above".
public struct MenuScroll<Content: View>: View {
  private let row: CGFloat
  private let edge: CGFloat
  private let content: Content
  @Environment(\.accessibilityReduceMotion) private var still
  @State private var space = UUID()
  @State private var page = Measured()
  @State private var box = Measured()
  @State private var parts: [RowSpan] = []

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
    let strip = MenuEdge.strip, down = min(offset, most), up = max(0, offset)
    let above = down > blank ? RowFade(crossing: down + strip, up: true, parts: parts, row: row, strip: strip) : nil
    let below = box.height > 0 && most - up > blank ? RowFade(crossing: up + box.height - strip, up: false, parts: parts, row: row, strip: strip) : nil
    ScrollViewReader { scroller in
      PlainScroll {
        content
          .coordinateSpace(.named(RowSpans.page))
          .id(space)
          .onGeometryChange(for: Measured.self) { Measured(top: $0.frame(in: .named(space)).minY, height: $0.size.height) } action: { page = $0 }
      }
      .onPreferenceChange(RowSpans.self) { parts = $0 }
      .scrollBounceBehavior(.basedOnSize)
      .coordinateSpace(.named(space))
      .onGeometryChange(for: Measured.self) { Measured(height: $0.size.height) } action: { box = $0 }
      .mask { RowFade.mask(above: above, below: below, box: box.height) }
      .overlay(alignment: .top) { if let above { MenuMore(up: true, reach: above.inner) { go(up: true, by: $0, scroller) } } }
      .overlay(alignment: .bottom) { if let below { MenuMore(up: false, reach: below.inner) { go(up: false, by: $0, scroller) } } }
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
  /// How far in from the edge a finger's press counts: to where the first plain line begins, which takes its own.
  let reach: CGFloat
  let go: (Step) -> Void
  @State private var pointer = PointerMoves()
  @State private var resting = false

  /// How long the pointer rests before the rows move, and how long each takes.
  static let rest: TimeInterval = 0.25
  static let pace: TimeInterval = 0.09
  private var tall: CGFloat {
    #if os(iOS)
    min(44, reach)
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
        .frame(maxWidth: .infinity, minHeight: tall, alignment: up ? .top : .bottom)
        .contentShape(Rectangle())
    }
    .buttonStyle(.plain)
    .focusable(false)
    .accessibilityLabel(up ? "More above" : "More below")
    // Not for one that comes under a still pointer: the menu would run to its end by itself.
    .onContinuousHover(coordinateSpace: .global) { over in
      guard case .active(let at) = over else { return resting = false }
      if pointer.moved(to: at) { resting = true }
    }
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

/// Whether a pointer is moved, or only told of again as lines come or scroll under it: where it is first heard is
/// where it stood. By a point or more: one still may be told of again with its place rounded.
struct PointerMoves {
  private var last: CGPoint?

  mutating func moved(to at: CGPoint) -> Bool {
    let moved = last.map { hypot(at.x - $0.x, at.y - $0.y) >= 1 } ?? false
    if moved || last == nil { last = at }
    return moved
  }
}
