import SwiftUI

/// Whether a chat's thread follows its end: it does until the owner scrolls
/// up to read, and again once they come back down, so a reply arriving never
/// pulls the page from under them. Kept by reference and told on every scroll,
/// so telling it redraws nothing.
@MainActor
public final class ThreadEnd {
  /// Where the thread is: how far down its page what shows begins, how tall the page is, and how much of it shows.
  public struct Place: Equatable, Sendable {
    public var top: CGFloat
    public var content: CGFloat
    public var visible: CGFloat

    public init(top: CGFloat, content: CGFloat, visible: CGFloat) {
      self.top = top
      self.content = content
      self.visible = visible
    }
  }

  public private(set) var following = true
  private var last: Place?

  /// How near the end counts as at it.
  static let near: CGFloat = 40

  public init() {}

  /// Words arriving make the page taller and leave what shows where it was: only what shows moving up the page is the
  /// owner leaving the end. As a page grows SwiftUI first says it shows past the end of it, then where it does: a place
  /// past the end is the end, and not one the thread has moved up from.
  public func measure(_ place: Place) {
    let left = place.content - place.visible - place.top
    let past = place.top > max(0, place.content - place.visible) + 0.5
    let up = !past && (last.map { place.top < $0.top - 0.5 && place.content >= $0.content } ?? false)
    if !past { last = place }
    if left < Self.near { following = true } else if up { following = false }
  }

  /// Something for the owner at the end (their own words sent, an ask, another chat): it is followed again.
  public func follow() { following = true }
}

extension View {
  /// On a scroll view's content: tells `end` where the thread is, as it scrolls and as it grows.
  public func tellsPlace(to end: ThreadEnd) -> some View {
    onGeometryChange(for: ThreadEnd.Place?.self) { page in
      page.bounds(of: .scrollView).map { ThreadEnd.Place(top: $0.minY, content: page.size.height, visible: $0.height) }
    } action: { place in
      if let place { end.measure(place) }
    }
  }
}
