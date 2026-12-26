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
  let controls: WindowControls
  let step: (Int) -> Void
  let today: () -> Void
  let choose: (CalendarModel.Span) -> Void
  let make: () -> Void

  static let spans: [CalendarModel.Span] = [.day, .week, .month, .agenda]

  var body: some View {
    BarRows {
      // The window's own, in its head as the home's are, so they share the row's middle.
      HStack(spacing: 4) {
        IconButton(symbol: "xmark", label: "Close", tint: Theme.danger, action: controls.close)
          .keyboardShortcut("w", modifiers: .command)
        IconButton(symbol: "minus", label: "Minimise", action: controls.minimise)
          .keyboardShortcut("m", modifiers: .command)
        IconButton(symbol: "arrow.up.left.and.arrow.down.right", label: "Full screen", action: controls.fullScreen)
          .keyboardShortcut("f", modifiers: [.command, .control])
      }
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

/// What the calendar's window does when its own controls are pressed.
public struct WindowControls {
  var close: () -> Void
  var minimise: () -> Void
  var fullScreen: () -> Void

  public init(close: @escaping () -> Void = {}, minimise: @escaping () -> Void = {}, fullScreen: @escaping () -> Void = {}) {
    self.close = close
    self.minimise = minimise
    self.fullScreen = fullScreen
  }
}

/// The bar's five pieces (the window's controls, the way back and forth, the title, the views, New) on as few rows as
/// hold them whole: all on one; the controls, the title and New over the rest; or the views on a third.
struct BarRows: Layout {
  static let edge: CGFloat = 16
  static let gap: CGFloat = 8
  static let between: CGFloat = 12
  /// The window's controls from the calendar's, where they share a row.
  static let apart: CGFloat = 24
  /// The first row, its middle where the home's is, and from one row's middle to the next.
  static let head: CGFloat = 56
  static let pitch: CGFloat = 40
  /// An arrow or a cross sits on the edge itself, not the round it lights on.
  static let start: CGFloat = edge - 8

  func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
    let sizes = subviews.map { $0.sizeThatFits(.unspecified) }
    let width = proposal.width.flatMap { $0.isFinite ? $0 : nil } ?? Self.row(sizes)
    let rows = Self.rows(sizes, width: width)
    return CGSize(width: width, height: rows == 1 ? Self.head : Self.head / 2 + Self.pitch * CGFloat(rows - 1) + 22)
  }

  func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
    let sizes = subviews.map { $0.sizeThatFits(.unspecified) }
    let rows = Self.rows(sizes, width: bounds.width)
    let (controls, nav, title, views, new) = (0, 1, 2, 3, 4)
    let right = bounds.maxX - Self.edge
    func middle(_ row: Int) -> CGFloat { bounds.minY + Self.head / 2 + Self.pitch * CGFloat(row) }
    func put(_ piece: Int, x: CGFloat, row: Int, width: CGFloat? = nil) {
      let size = CGSize(width: width ?? sizes[piece].width, height: sizes[piece].height)
      subviews[piece].place(at: CGPoint(x: x, y: middle(row)), anchor: .leading, proposal: ProposedViewSize(size))
    }
    let newX = right - sizes[new].width
    let after = bounds.minX + Self.start + sizes[controls].width + Self.between
    put(controls, x: bounds.minX + Self.start, row: 0)
    put(new, x: newX, row: 0)
    if rows == 1 {
      let navX = bounds.minX + Self.start + sizes[controls].width + Self.apart
      let titleX = navX + sizes[nav].width + Self.between
      let viewsX = newX - Self.gap - sizes[views].width
      put(nav, x: navX, row: 0)
      put(title, x: titleX, row: 0, width: viewsX - Self.gap - titleX)
      put(views, x: viewsX, row: 0)
    } else {
      put(title, x: after, row: 0, width: max(0, newX - Self.gap - after))
      put(nav, x: bounds.minX + Self.start, row: 1)
      put(views, x: rows == 2 ? right - sizes[views].width : bounds.minX + Self.edge, row: rows - 1)
    }
  }

  /// All five on one row, at their own widths.
  static func row(_ sizes: [CGSize]) -> CGFloat {
    start + sizes[0].width + apart + sizes[1].width + between + sizes[2].width + gap + sizes[3].width + gap + sizes[4].width + edge
  }

  static func rows(_ sizes: [CGSize], width: CGFloat) -> Int {
    if row(sizes) <= width { return 1 }
    return start + sizes[1].width + between + sizes[3].width + edge <= width ? 2 : 3
  }
}
