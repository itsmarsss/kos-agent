import DeviceCore
import DeviceKit
import SwiftUI

/// KOS for Mac's calendar window: the week by default, or a day, the month
/// or the agenda, with the way back and forth and New at the top, where
/// each connected account stands under them, and the item or the editor in a panel at the
/// right: beside the days, or over them where they would be crushed. Narrow, a
/// week is three days and a month's days hold dots. A double press on an empty time, or a sweep down it, makes an
/// event there; a KOS event or a task dragged asks to move first; a day in
/// the month opens that day.
public struct CalendarView: View {
  @ObservedObject private var model: CalendarModel
  @ObservedObject private var controls: WindowControls
  @State private var editing: Editing?
  /// The words of what just happened, shown for a moment at the foot.
  @State private var said: CalendarModel.Said?

  /// What the editor is open for.
  enum Editing: Equatable {
    case new(Date)
    case at(Date, until: Date?)
    case change(CalendarItem)
  }

  public static let size = CGSize(width: 1000, height: 700)
  public static let smallest = CGSize(width: 440, height: 480)
  /// The panel's width, for an item or the editor.
  static let panel: CGFloat = 330
  /// Narrower than this seven columns cannot be read: the dashboard's `NARROW_PX`.
  static let narrow: CGFloat = 640
  /// The narrowest window whose week can be read with the panel beside it.
  static let beside: CGFloat = 900

  @MainActor
  public init(model: CalendarModel, controls: WindowControls? = nil) {
    self.model = model
    self.controls = controls ?? WindowControls()
  }

  private var clock: CalendarClock { model.clock }

  public var body: some View {
    GeometryReader { window in page(width: window.size.width) }
      // Up to the window's top edge: its title bar is clear, and its controls are the bar's own.
      .ignoresSafeArea(.container, edges: .top)
  }

  private func page(width: CGFloat) -> some View {
    let narrow = width < Self.narrow, beside = width >= Self.beside
    return VStack(spacing: 0) {
      bar(narrow: narrow)
      CalendarStatusLine(model: model)
        .padding(.horizontal, 16)
        .padding(.bottom, model.standing == nil ? 0 : 8)
      Hairline()
      // The panel has one place at every width, so what is being written in it outlives a resize: beside the days they
      // give it its room, and filling the window they are out of reach under it.
      content(narrow: narrow)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .padding(.trailing, beside && panelOpen ? Self.panel : 0)
        .disabled(narrow && panelOpen)
        .accessibilityHidden(narrow && panelOpen)
        .overlay(alignment: .trailing) {
          if panelOpen { side(over: !beside, filling: narrow) }
        }
        .clipped()
    }
    .overlay(alignment: .bottomTrailing) { note }
    .menuCardHost()
    .background(Theme.bg)
    .animation(Theme.spring, value: panelOpen)
    .sheet(item: Binding(get: { model.pendingMove }, set: { if $0 == nil { model.cancelMove() } })) { move in
      CalendarMoveSheet(model: model, move: move)
    }
    .task { await model.ensure() }
    .onChange(of: model.said) { _, now in said = now }
    .task(id: said?.id) {
      guard said != nil else { return }
      guard let lasting = (said?.failed == true ? ToastVariant.error : .success).lasting else { return }
      try? await Task.sleep(for: lasting)
      said = nil
    }
  }

  private var panelOpen: Bool { editing != nil || model.opened != nil }

  // MARK: The bar

  private func bar(narrow: Bool) -> some View {
    CalendarBar(
      clock: clock, span: model.span, anchor: model.anchor, narrow: narrow, loading: model.loading, off: model.off, controls: controls,
      step: { model.step($0, narrow: narrow) }, today: { model.goToday() }, choose: { model.span = $0 },
      make: {
        model.opened = nil
        editing = .new(model.anchor)
      })
  }

  // MARK: The span

  @ViewBuilder
  private func content(narrow: Bool) -> some View {
    if model.off {
      VStack(spacing: 10) {
        Tile("calendar", tint: Theme.muted)
        Text(CalendarModel.offWords.title).font(.kos(.body, .semibold)).foregroundStyle(Theme.text)
        Text(CalendarModel.offWords.detail).font(.kos(.dense)).foregroundStyle(Theme.muted)
        Button("Try again") { Task { await model.load() } }.buttonStyle(KOSButtonStyle(.secondary))
      }
      .frame(maxWidth: .infinity, maxHeight: .infinity)
    } else if model.feed == nil {
      VStack(spacing: 10) {
        if let error = model.error {
          Tile("exclamationmark.triangle", tint: Theme.warn)
          Text("Couldn't read the calendar").font(.kos(.body, .semibold)).foregroundStyle(Theme.text)
          Text(verbatim: error).font(.kos(.dense)).foregroundStyle(Theme.muted).multilineTextAlignment(.center).frame(maxWidth: 360)
          Button("Try again") { Task { await model.load() } }.buttonStyle(KOSButtonStyle(.secondary))
        } else {
          ProgressView().controlSize(.small)
          Text("Reading the calendar").font(.kos(.dense)).foregroundStyle(Theme.muted)
        }
      }
      .frame(maxWidth: .infinity, maxHeight: .infinity)
    } else {
      VStack(spacing: 0) {
        if let error = model.error {
          HStack(spacing: 8) {
            Dot(Theme.warn)
            Text(verbatim: "Showing what KOS said last. \(error)").font(.kos(.detail)).foregroundStyle(Theme.muted)
            Spacer(minLength: 0)
          }
          .padding(.horizontal, 16)
          .padding(.vertical, 6)
        }
        span(narrow: narrow)
      }
    }
  }

  @ViewBuilder
  private func span(narrow: Bool) -> some View {
    let now = model.now()
    let days = model.days(narrow: narrow)
    switch model.span {
    case .day, .week:
      CalendarTimeGrid(
        days: days, clock: clock, now: now, selected: model.opened?.id, open: open,
        make: { time in
          model.opened = nil
          editing = .at(time, until: nil)
        },
        sweep: { from, to in
          model.opened = nil
          editing = .at(from, until: to)
        },
        move: { model.ask($0) }
      )
      .id(days.first?.day)
    case .month:
      GeometryReader { grid in
        CalendarMonthGrid(
          month: model.anchor, days: days, clock: clock, now: now, picked: nil,
          titles: narrow ? 0 : CalendarMonthGrid.titles(height: grid.size.height, most: 3)
        ) { model.pick($0, as: .day) }
      }
      .padding(.horizontal, 8)
      .padding(.bottom, 8)
    case .agenda:
      ScrollView {
        CalendarAgenda(days: days, clock: clock, now: now, empty: "Nothing in these two weeks.", open: open)
          .padding(.horizontal, 20)
          .padding(.bottom, 20)
          .frame(maxWidth: 720, alignment: .leading)
          .frame(maxWidth: .infinity)
      }
    }
  }

  private func open(_ item: CalendarItem) {
    editing = nil
    model.opened = item
  }

  // MARK: The panel

  /// `over` the days, lifted off them; `filling` the window, where what it left of them would be a sliver.
  private func side(over: Bool, filling: Bool) -> some View {
    card
      .frame(width: filling ? nil : Self.panel)
      // The ground alone casts the shadow: on the card, its words and buttons would each cast one.
      .background { Theme.panel.shadow(color: .black.opacity(over && !filling ? 0.22 : 0), radius: 14) }
      .overlay(alignment: .leading) { if !filling { Rectangle().fill(Theme.line).frame(width: 1) } }
      .transition(.move(edge: .trailing).combined(with: .opacity))
  }

  private var card: some View {
    VStack(alignment: .leading, spacing: 0) {
      HStack {
        Spacer()
        IconButton(symbol: "xmark", label: "Close the event") {
          editing = nil
          model.opened = nil
        }
        .keyboardShortcut(.cancelAction)
      }
      .padding(.horizontal, 10)
      .frame(height: 40)
      ScrollView {
        Group {
          if let editing {
            editor(editing)
          } else if let item = model.opened {
            CalendarItemCard(model: model, item: item, edit: { editing = .change(item) }, close: { model.opened = nil })
              .id(item.id)
          }
        }
        .padding(.horizontal, 18)
        .padding(.bottom, 18)
      }
    }
  }

  @ViewBuilder
  private func editor(_ editing: Editing) -> some View {
    let done = {
      self.editing = nil
      model.opened = nil
    }
    switch editing {
    case .new(let day): CalendarEditor(model: model, day: day, done: done).id("new")
    case .at(let time, let until): CalendarEditor(model: model, at: time, until: until, done: done).id(time)
    case .change(let item): CalendarEditor(model: model, item: item, done: done).id(item.id)
    }
  }

  // MARK: The note

  @ViewBuilder
  private var note: some View {
    if let said {
      ToastCard(said.words, variant: said.failed ? .error : .success) { self.said = nil }
        .frame(maxWidth: 360)
        .padding(16)
        .transition(.opacity.combined(with: .scale(scale: 0.96)))
    }
  }
}
