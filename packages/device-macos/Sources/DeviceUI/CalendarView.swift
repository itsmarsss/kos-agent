import DeviceCore
import DeviceKit
import SwiftUI

/// KOS for Mac's calendar window: the week by default, or a day, the month
/// or the agenda, with the way back and forth and New at the top, where
/// each connected account stands under them, and the item or the editor in a panel at the
/// right. A double press on an empty time, or a sweep down it, makes an
/// event there; a KOS event or a task dragged asks to move first; a day in
/// the month opens that day.
public struct CalendarView: View {
  @ObservedObject private var model: CalendarModel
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
  public static let smallest = CGSize(width: 760, height: 480)
  /// The panel's width, for an item or the editor.
  static let panel: CGFloat = 330
  /// Room for the window's own lights at the top left.
  static let lights: CGFloat = 76

  public init(model: CalendarModel) {
    self.model = model
  }

  private var clock: CalendarClock { model.clock }

  /// The span's name: the day, or the month it is in.
  private var title: String {
    model.span == .day ? CalendarWords.date(model.anchor, clock, weekday: true) : CalendarWords.month(model.anchor, clock)
  }

  public var body: some View {
    VStack(spacing: 0) {
      bar
      CalendarStatusLine(model: model)
        .padding(.horizontal, 16)
        .padding(.bottom, model.standing == nil ? 0 : 8)
      Hairline()
      HStack(spacing: 0) {
        content.frame(maxWidth: .infinity, maxHeight: .infinity)
        if editing != nil || model.opened != nil {
          Rectangle().fill(Theme.line).frame(width: 1)
          side.frame(width: Self.panel).transition(.move(edge: .trailing).combined(with: .opacity))
        }
      }
    }
    .overlay(alignment: .bottom) { note }
    .background(Theme.bg)
    .animation(Theme.spring, value: editing != nil || model.opened != nil)
    .sheet(item: Binding(get: { model.pendingMove }, set: { if $0 == nil { model.cancelMove() } })) { move in
      CalendarMoveSheet(model: model, move: move)
    }
    .task { await model.ensure() }
    .onChange(of: model.said) { _, now in said = now }
    .task(id: said?.id) {
      guard said != nil else { return }
      try? await Task.sleep(for: .seconds(3.2))
      said = nil
    }
  }

  // MARK: The bar

  private var bar: some View {
    HStack(spacing: 8) {
      IconButton(symbol: "chevron.left", label: "Before") { model.step(-1) }
        .keyboardShortcut(.leftArrow, modifiers: .command)
      Button("Today") { model.goToday() }
        .buttonStyle(KOSButtonStyle(.secondary, small: true))
        .keyboardShortcut("t", modifiers: .command)
      IconButton(symbol: "chevron.right", label: "After") { model.step(1) }
        .keyboardShortcut(.rightArrow, modifiers: .command)
      Text(title).font(.kos(.title, .semibold)).foregroundStyle(Theme.text).lineLimit(1).padding(.leading, 4)
      if model.loading { ProgressView().controlSize(.small) }
      Spacer(minLength: 8)
      HStack(spacing: 4) {
        ForEach([CalendarModel.Span.day, .week, .month, .agenda]) { span in
          Button(span.title) { model.span = span }.buttonStyle(ChipStyle(selected: model.span == span)).fixedSize()
        }
      }
      Button {
        model.opened = nil
        editing = .new(model.anchor)
      } label: {
        Label("New", systemImage: "plus")
      }
      .buttonStyle(KOSButtonStyle(.primary, small: true))
      .keyboardShortcut("n", modifiers: .command)
      .disabled(model.off)
    }
    .padding(.leading, Self.lights)
    .padding(.trailing, 16)
    .frame(height: 52)
  }

  // MARK: The span

  @ViewBuilder
  private var content: some View {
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
        span
      }
    }
  }

  @ViewBuilder
  private var span: some View {
    let now = model.now()
    switch model.span {
    case .day, .week:
      CalendarTimeGrid(
        days: model.days, clock: clock, now: now, selected: model.opened?.id, open: open,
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
      .id(model.range.from)
    case .month:
      CalendarMonthGrid(month: model.anchor, days: model.days, clock: clock, now: now, picked: nil, titles: 3) { model.pick($0, as: .day) }
        .padding(.horizontal, 8)
        .padding(.bottom, 8)
    case .agenda:
      ScrollView {
        CalendarAgenda(days: model.days, clock: clock, now: now, empty: "Nothing in these two weeks.", open: open)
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

  private var side: some View {
    VStack(alignment: .leading, spacing: 0) {
      HStack {
        Spacer()
        IconButton(symbol: "xmark", label: "Close") {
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
    .background(Theme.panel)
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
      HStack(spacing: 8) {
        Image(systemName: said.failed ? "exclamationmark.triangle.fill" : "checkmark.circle.fill").foregroundStyle(said.failed ? Theme.warn : Theme.ok)
        Text(verbatim: said.words).font(.kos(.dense, .medium)).foregroundStyle(Theme.text).lineLimit(2)
      }
      .padding(.horizontal, 14)
      .padding(.vertical, 9)
      .background(Theme.panel2, in: RoundedRectangle(cornerRadius: Theme.radiusMd, style: .continuous))
      .overlay(RoundedRectangle(cornerRadius: Theme.radiusMd, style: .continuous).strokeBorder(Theme.line))
      .padding(.bottom, 16)
      .transition(.move(edge: .bottom).combined(with: .opacity))
      .onTapGesture { self.said = nil }
    }
  }
}
