import DeviceCore
import SwiftUI

/// The calendar's bar: the way back and forth, the title, which view, and
/// New, each whole at every width. What does not fit on one row goes on to
/// the next (`BarRows`); only the title gives way, to its shorter words.
struct CalendarBar: View {
  let clock: CalendarClock
  let span: CalendarModel.Span
  let anchor: Date
  /// Three days for a week, and its chip says so.
  let narrow: Bool
  let loading: Bool
  let off: Bool
  let step: (Int) -> Void
  let today: () -> Void
  let choose: (CalendarModel.Span) -> Void
  let make: () -> Void

  static let spans: [CalendarModel.Span] = [.day, .week, .month, .agenda]

  var body: some View {
    BarRows {
      HStack(spacing: 8) {
        IconButton(symbol: "chevron.left", label: "Before") { step(-1) }
          .keyboardShortcut(.leftArrow, modifiers: .command)
        Button("Today", action: today)
          .buttonStyle(KOSButtonStyle(.secondary))
          .keyboardShortcut("t", modifiers: .command)
        IconButton(symbol: "chevron.right", label: "After") { step(1) }
          .keyboardShortcut(.rightArrow, modifiers: .command)
      }
      title
      HStack(spacing: 4) {
        ForEach(Self.spans) { span in
          Button(span == .week && narrow ? "\(CalendarModel.narrowWeek) days" : span.title) { choose(span) }
            .buttonStyle(ChipStyle(selected: self.span == span))
            .accessibilityAddTraits(self.span == span ? .isSelected : [])
        }
      }
      Button(action: make) { Label("New", systemImage: "plus") }
        .buttonStyle(KOSButtonStyle(.primary))
        .keyboardShortcut("n", modifiers: .command)
        .disabled(off)
    }
  }

  /// The day, or the month it is in; its shorter words where the whole does not fit. It asks for the room its year's
  /// longest would take, so going from May to September never moves the buttons under the pointer to another row.
  private var title: some View {
    ZStack(alignment: .leading) {
      HStack(spacing: 8) {
        Text(verbatim: words(longest, short: false))
        Color.clear.frame(width: 16, height: 16)
      }
      .hidden()
      HStack(spacing: 8) {
        ViewThatFits(in: .horizontal) {
          Text(verbatim: words(anchor, short: false))
          Text(verbatim: words(anchor, short: true))
        }
        ZStack {
          if loading { ProgressView().controlSize(.small) }
        }
        .frame(width: 16, height: 16)
      }
    }
    .font(.kos(.title, .semibold))
    .foregroundStyle(Theme.text)
    .lineLimit(1)
    .accessibilityAddTraits(.isHeader)
  }

  private func words(_ day: Date, short: Bool) -> String {
    span == .day ? CalendarWords.date(day, clock, weekday: true, short: short) : CalendarWords.month(day, clock, short: short)
  }

  /// The day of the anchor's year named by the longest month, and the longest weekday of two figures in it.
  private var longest: Date {
    let calendar = clock.calendar
    let month = Self.longest(calendar.monthSymbols) + 1, weekday = Self.longest(calendar.weekdaySymbols) + 1
    let days = (21...27).compactMap { calendar.date(from: DateComponents(year: calendar.component(.year, from: anchor), month: month, day: $0)) }
    return days.first { calendar.component(.weekday, from: $0) == weekday } ?? anchor
  }

  private static func longest(_ names: [String]) -> Int {
    names.indices.max { names[$0].count < names[$1].count } ?? 0
  }
}

/// The bar's four pieces (the way back and forth, the title, the views, New) on as few rows as hold them whole: all
/// on one; the title and New over the rest; or the views on a third. Beside the window's lights only on the first.
struct BarRows: Layout {
  /// Room for the window's own lights at the top left.
  static let lights: CGFloat = 76
  static let edge: CGFloat = 16
  static let gap: CGFloat = 8
  static let between: CGFloat = 12
  /// A row alone, and each of several.
  static let alone: CGFloat = 52
  static let stacked: CGFloat = 40

  func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
    let sizes = subviews.map { $0.sizeThatFits(.unspecified) }
    let width = proposal.width.flatMap { $0.isFinite ? $0 : nil } ?? Self.row(sizes)
    let rows = Self.rows(sizes, width: width)
    return CGSize(width: width, height: rows == 1 ? Self.alone : Self.stacked * CGFloat(rows) + 4)
  }

  func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
    let sizes = subviews.map { $0.sizeThatFits(.unspecified) }
    let rows = Self.rows(sizes, width: bounds.width)
    let (nav, title, views, new) = (0, 1, 2, 3)
    let right = bounds.maxX - Self.edge
    func middle(_ row: Int) -> CGFloat { bounds.minY + (rows == 1 ? Self.alone / 2 : Self.stacked * (CGFloat(row) + 0.5) + 2) }
    func put(_ piece: Int, x: CGFloat, row: Int, width: CGFloat? = nil) {
      let size = CGSize(width: width ?? sizes[piece].width, height: sizes[piece].height)
      subviews[piece].place(at: CGPoint(x: x, y: middle(row)), anchor: .leading, proposal: ProposedViewSize(size))
    }
    let newX = right - sizes[new].width
    put(new, x: newX, row: 0)
    if rows == 1 {
      let titleX = bounds.minX + Self.lights + sizes[nav].width + Self.between
      let viewsX = newX - Self.gap - sizes[views].width
      put(nav, x: bounds.minX + Self.lights, row: 0)
      put(title, x: titleX, row: 0, width: viewsX - Self.gap - titleX)
      put(views, x: viewsX, row: 0)
    } else {
      let titleX = bounds.minX + Self.lights
      put(title, x: titleX, row: 0, width: max(0, newX - Self.gap - titleX))
      // The arrow itself on the edge, not the round it lights on.
      put(nav, x: bounds.minX + Self.edge - 8, row: 1)
      put(views, x: rows == 2 ? right - sizes[views].width : bounds.minX + Self.edge, row: rows - 1)
    }
  }

  /// All four on one row, at their own widths.
  static func row(_ sizes: [CGSize]) -> CGFloat {
    lights + sizes[0].width + between + sizes[1].width + gap + sizes[2].width + gap + sizes[3].width + edge
  }

  static func rows(_ sizes: [CGSize], width: CGFloat) -> Int {
    if row(sizes) <= width { return 1 }
    return edge + sizes[0].width + between + sizes[2].width + edge <= width ? 2 : 3
  }
}
