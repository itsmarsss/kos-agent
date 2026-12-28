import DeviceCore
import DeviceKit
import PhoneCore
import SwiftUI

/// The calendar on the phone: the agenda first, the next two weeks as a
/// list, or the month as a grid of days with the picked day's items under
/// it. Where each connected account stands is said over them, with Read again. An item
/// opens in a sheet; KOS's own can be changed or removed there, and the
/// plus makes a new one. Pulled, it reads the span again.
struct CalendarScreen: View {
  @ObservedObject var calendar: CalendarModel
  let toasts: Toasts
  @State private var editing: Editing?
  @Environment(\.dismiss) private var dismiss

  /// What the editor is open for.
  enum Editing: Identifiable {
    case new(Date)
    case change(CalendarItem)

    var id: String {
      switch self {
      case .new(let day): "new-\(day.timeIntervalSince1970)"
      case .change(let item): item.id
      }
    }
  }

  private var clock: CalendarClock { calendar.clock }

  /// The month or the agenda's first day, under the title.
  private var detail: String {
    if calendar.span == .month { return CalendarWords.month(calendar.anchor, clock) }
    let day = CalendarWords.day(calendar.anchor, clock, now: calendar.now())
    return "From " + (["Today", "Tomorrow", "Yesterday"].contains(day) ? day.lowercased() : day)
  }

  var body: some View {
    PageFrame {
      PageHead(title: "Calendar", detail: detail, back: { dismiss() }) {
        HeaderButton(symbol: "plus", label: "New event", tint: Theme.accent) { editing = .new(calendar.anchor) }
          .disabled(calendar.off)
      }
    } content: {
      VStack(spacing: 0) {
        bar
        ScrollView {
          VStack(alignment: .leading, spacing: 0) {
            if calendar.standing != nil { CalendarStatusLine(model: calendar).headsPage().padding(.top, 10) }
            if let error = calendar.error, calendar.feed != nil {
              StaleNote(error: error)
            }
            if calendar.off {
              PageNote(kind: .empty(symbol: "calendar", title: CalendarModel.offWords.title, detail: CalendarModel.offWords.detail))
            } else if calendar.feed == nil {
              if let error = calendar.error {
                PageNote(kind: .failed(error, retry: calendar.load))
              } else {
                PageNote(kind: .loading("Reading the calendar"))
              }
            } else if calendar.span == .month {
              month
            } else {
              CalendarAgenda(days: calendar.days, clock: clock, now: calendar.now(), empty: "Nothing in these two weeks.") { calendar.opened = $0 }
              Button("Later") { calendar.step(1) }
                .buttonStyle(KOSButtonStyle(.ghost))
                .frame(minHeight: 44)
                .padding(.leading, -12)
            }
          }
          .padding(.horizontal, 16)
          .padding(.bottom, 24)
        }
        .refreshable { await calendar.load() }
      }
    }
    .task { await calendar.ensure() }
    .onChange(of: calendar.said) { _, said in
      if let said { toasts.say(Toast(said.words, tone: said.failed ? .warn : .done)) }
    }
    .sheet(item: $calendar.opened) { item in
      CalendarSheet {
        CalendarItemCard(model: calendar, item: item, large: true, edit: {
          calendar.opened = nil
          editing = .change(item)
        }, close: { calendar.opened = nil })
      }
    }
    .sheet(item: $editing) { editing in
      CalendarSheet {
        switch editing {
        case .new(let day): CalendarEditor(model: calendar, day: day, large: true) { self.editing = nil }
        case .change(let item): CalendarEditor(model: calendar, item: item, large: true) { self.editing = nil }
        }
      }
    }
  }

  /// Agenda or month, and the way back and forth, one height.
  private var bar: some View {
    HStack(spacing: 6) {
      ForEach([CalendarModel.Span.agenda, .month]) { span in
        Button(span.title) { calendar.span = span }
          .buttonStyle(ChipStyle(selected: calendar.span == span))
      }
      Spacer(minLength: 0)
      HeaderButton(symbol: "chevron.left", label: calendar.span == .month ? "Month before" : "Earlier") { calendar.step(-1) }
      Button("Today") { calendar.goToday() }.buttonStyle(ChipStyle(selected: false))
      HeaderButton(symbol: "chevron.right", label: calendar.span == .month ? "Month after" : "Later") { calendar.step(1) }
    }
    .padding(.leading, 16)
    .padding(.trailing, 4)
    .frame(height: 52)
    .overlay(alignment: .bottom) { Hairline() }
    .headsPage()
  }

  /// The month's grid, and the picked day's items under it.
  @ViewBuilder
  private var month: some View {
    let days = calendar.days
    CalendarMonthGrid(month: calendar.anchor, days: days, clock: clock, now: calendar.now(), picked: calendar.anchor, titles: 0, cell: 50) { calendar.pick($0) }
      .padding(.top, 10)
    let picked = days.first { clock.sameDay($0.day, calendar.anchor) }
    CalendarDayHead(day: calendar.anchor, clock: clock, now: calendar.now())
    if let picked, !picked.items.isEmpty {
      ForEach(picked.items) { item in
        Button { calendar.opened = item } label: { CalendarRow(item, clock: clock) }.buttonStyle(.plain)
      }
    } else {
      Text("Nothing on this day.").font(.kos(.dense)).foregroundStyle(Theme.muted).padding(.vertical, 6)
    }
  }
}

/// An item or the editor over the calendar: on the panel, scrolling, with its grabber.
struct CalendarSheet<Content: View>: View {
  @ViewBuilder let content: () -> Content

  var body: some View {
    ScrollView {
      content().padding(20)
    }
    .menuCardHost()
    .background(Theme.panel)
    .presentationBackground(Theme.panel)
    .presentationDetents([.medium, .large])
    .presentationDragIndicator(.visible)
  }
}
