import SwiftUI

/// How the row that goes past an edge gives way there: every row before it is whole and plain, it alone fades, by how
/// much of it is out, and nothing past it shows. Never a line cut through its letters.
struct RowFade: Equatable {
  /// How far in from the edge the row begins, nearest the middle, and ends, which may be past the edge.
  let inner: CGFloat
  let outer: CGFloat
  /// How much of it shows at each.
  let near: CGFloat
  let far: CGFloat

  /// `shown`: how much of a row `row` tall is in sight, in 0...1, before a strip `strip` deep kept clear at the edge.
  init(shown: CGFloat, row: CGFloat, strip: CGFloat) {
    inner = strip + shown * row
    outer = inner - row
    near = min(1, max(0, 2.5 * shown - 1))
    far = min(1, max(0, 2.5 * shown - 1.5))
  }

  /// The row at the foot of a box `box` tall, `offset` down a page `page` tall whose rows end `edge` over its foot;
  /// none with no more there than `blank`.
  static func below(offset: CGFloat, box: CGFloat, page: CGFloat, row: CGFloat, strip: CGFloat, edge: CGFloat = 0, blank: CGFloat = 1) -> RowFade? {
    guard row > 0, box > 0, page - box - offset > blank else { return nil }
    let out = (page - edge - offset - box + strip) / row
    return RowFade(shown: 1 - max(0, out - out.rounded(.down)), row: row, strip: strip)
  }

  /// The same at the box's top.
  static func above(offset: CGFloat, page: CGFloat, row: CGFloat, strip: CGFloat, edge: CGFloat = 0, blank: CGFloat = 1) -> RowFade? {
    guard row > 0, offset > blank else { return nil }
    let left = (page - edge - offset - strip) / row, part = left - left.rounded(.down)
    return RowFade(shown: part < 0.001 ? 1 : part, row: row, strip: strip)
  }

  /// The mask's stops from the edge inwards, in points.
  var stops: [(at: CGFloat, shows: CGFloat)] {
    let cut = outer >= 0 ? far : far + (near - far) * -outer / (inner - outer)
    return (outer > 0 ? [(0, 0), (outer, 0)] : []) + [(max(0, outer), cut), (inner, near), (inner, 1)]
  }

  /// What shows of a box `box` tall with these at its top and its foot.
  static func mask(above: RowFade?, below: RowFade?, box: CGFloat) -> LinearGradient {
    func stop(_ at: CGFloat, _ shows: CGFloat) -> Gradient.Stop {
      Gradient.Stop(color: .black.opacity(shows), location: box > 0 ? min(1, max(0, at / box)) : 0)
    }
    let top = above?.stops.map { stop($0.at, $0.shows) } ?? [stop(0, 1)]
    let foot = below?.stops.reversed().map { stop(box - $0.at, $0.shows) } ?? [stop(box, 1)]
    return LinearGradient(stops: top + foot, startPoint: .top, endPoint: .bottom)
  }
}

/// Text's lines in whole numbers of them: a box no taller than the lines it shows, so its foot cuts none.
struct TextLines: Equatable {
  /// One line's height, and two lines'.
  var one: CGFloat = 0
  var two: CGFloat = 0
  /// What each line after the first adds.
  var more: CGFloat { one > 0 ? max(0, two - one) : 0 }

  /// The height of as many whole lines as `height` holds, one at the least.
  func whole(_ height: CGFloat) -> CGFloat {
    guard more > 0 else { return height }
    return one + max(0, ((height - one) / more + 0.01).rounded(.down)) * more
  }
}
