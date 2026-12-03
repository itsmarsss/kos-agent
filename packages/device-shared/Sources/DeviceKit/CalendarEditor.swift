import DeviceCore
import SwiftUI

/// Making or changing a KOS event, deadline or reminder: its title, kind,
/// when (all day or at a time, on the owner's clock), how it repeats, when
/// KOS reminds the owner, where and notes. Changing one that repeats asks
/// first whether it is for this occurrence or all of them. KOS checks every
/// field again and says what to fix.
public struct CalendarEditor: View {
  @ObservedObject private var model: CalendarModel
  private let item: CalendarItem?
  private let large: Bool
  private let done: () -> Void
  @State private var draft: CalendarDraft
  @State private var scope: CalendarScope = .this
  @State private var reminder: ReminderChoice
  /// How it repeats, as the repeat fields hold it; written into the draft's rule as it changes.
  @State private var repeating: CalendarRepeatDraft
  /// Why KOS would not take it, in its words, until the next try.
  @State private var refused: String?

  /// A new one on `day`, or `item` to change. `large` for a phone. `done` is told once KOS has it, or on Cancel.
  public init(model: CalendarModel, item: CalendarItem? = nil, day: Date? = nil, allDay: Bool = false, large: Bool = false, done: @escaping () -> Void) {
    let clock = model.clock
    let draft = item.map { CalendarDraft($0, clock: clock) } ?? CalendarDraft.new(on: day ?? model.anchor, now: model.now(), allDay: allDay, clock: clock)
    self.init(model: model, item: item, draft: draft, large: large, done: done)
  }

  /// A new one at a time picked on the grid, an hour long, or to `until` when it was swept out.
  public init(model: CalendarModel, at time: Date, until: Date? = nil, large: Bool = false, done: @escaping () -> Void) {
    var draft = CalendarDraft.new(on: time, now: model.now(), clock: model.clock)
    draft.moveStart(to: time)
    if let until, until > time { draft.end = until }
    self.init(model: model, item: nil, draft: draft, large: large, done: done)
  }

  private init(model: CalendarModel, item: CalendarItem?, draft: CalendarDraft, large: Bool, done: @escaping () -> Void) {
    self.model = model
    self.item = item
    self.large = large
    self.done = done
    _draft = State(initialValue: draft)
    _reminder = State(initialValue: ReminderChoice(draft.reminders))
    _repeating = State(initialValue: CalendarRepeatDraft(rule: draft.rule, start: model.clock.key(draft.start)))
  }

  private var clock: CalendarClock { model.clock }

  public var body: some View {
    VStack(alignment: .leading, spacing: 14) {
      Text(item == nil ? "New on your calendar" : "Change \(draft.kind.rawValue)").font(.kos(.title, .semibold)).foregroundStyle(Theme.text)
      KOSField("Title", placeholder: "What it is", text: $draft.title)
      choices("Kind", CalendarDraft.kinds.map { ($0, $0.rawValue.capitalized) }, selected: draft.kind) { kind in
        draft.kind = kind
        if kind == .reminder { draft.allDay = false }
      }
      if draft.kind != .reminder {
        HStack {
          Text("All day").font(.kos(.small, .medium)).foregroundStyle(Theme.muted)
          Spacer()
          KOSSwitch(isOn: draft.allDay) { on in draft.allDay = on }.accessibilityLabel("All day")
        }
      }
      times
      CalendarRepeatFields(value: $repeating, start: clock.key(draft.start), clock: clock, series: item?.repeats == true)
        .onChange(of: repeating) { _, now in draft.rule = now.rule(start: clock.key(draft.start)) }
        .onChange(of: clock.key(draft.start)) { _, day in draft.rule = repeating.rule(start: day) }
      if !(draft.kind == .deadline && draft.allDay) || draft.reminders?.isEmpty == false {
        choices("Remind me", ReminderChoice.offered(keeping: reminder, new: item == nil).map { ($0, $0.words) }, selected: reminder) { choice in
          reminder = choice
          draft.reminders = choice.reminders
        }
      }
      KOSField("Where", placeholder: "A place, if it has one", text: $draft.location)
      KOSField("Notes", placeholder: "Anything to keep with it", text: $draft.notes, lines: 2...6)
      if let item, item.repeats {
        if CalendarModel.scope(item, draft: draft, before: CalendarDraft(item, clock: clock), asked: nil) == .all {
          Text("A new rule changes every one of them.").font(.kos(.small)).foregroundStyle(Theme.muted)
        } else {
          choices("Change", [(CalendarScope.this, "Only this one"), (.all, "All of them")], selected: scope) { scope = $0 }
        }
      }
      foot
    }
    .environment(\.timeZone, clock.zone)
  }

  @ViewBuilder
  private var times: some View {
    let starts = draft.allDay ? "First day" : draft.kind == .event ? "Starts" : "At"
    row(starts) {
      DatePicker(starts, selection: Binding(get: { draft.start }, set: { draft.moveStart(to: $0) }), displayedComponents: draft.allDay ? [.date] : [.date, .hourAndMinute])
    }
    if draft.allDay && draft.kind == .event {
      row("Last day") { DatePicker("Last day", selection: $draft.lastDay, in: draft.start..., displayedComponents: [.date]) }
    } else if !draft.allDay && draft.kind == .event {
      row("Ends") { DatePicker("Ends", selection: $draft.end, in: draft.start..., displayedComponents: [.date, .hourAndMinute]) }
    }
  }

  private func row<Control: View>(_ label: String, @ViewBuilder control: () -> Control) -> some View {
    HStack {
      Text(label).font(.kos(.small, .medium)).foregroundStyle(Theme.muted)
      Spacer()
      control().labelsHidden().datePickerStyle(.compact).fixedSize()
    }
  }

  private func choices<Value: Hashable>(_ label: String, _ options: [(Value, String)], selected: Value, choose: @escaping (Value) -> Void) -> some View {
    VStack(alignment: .leading, spacing: 6) {
      Text(label).font(.kos(.small, .medium)).foregroundStyle(Theme.muted)
      KOSChoices(options.map { (value: $0.0, label: $0.1) }, selected: selected, choose: choose)
    }
  }

  private var foot: some View {
    let problem = draft.problem ?? repeating.problem(start: clock.key(draft.start))
    return VStack(alignment: .leading, spacing: 8) {
      if let problem {
        Text(problem).font(.kos(.small)).foregroundStyle(Theme.muted)
      } else if let refused {
        Text(verbatim: refused).font(.kos(.small)).foregroundStyle(Theme.danger).fixedSize(horizontal: false, vertical: true)
      }
      HStack(spacing: 8) {
        if !large { Spacer(minLength: 0) }
        Button("Cancel", action: done).buttonStyle(KOSButtonStyle(.secondary, large: large))
        Button(item == nil ? "Add" : "Save") { save() }
          .buttonStyle(KOSButtonStyle(.primary, large: large))
          .disabled(problem != nil || model.busy)
          .keyboardShortcut(.defaultAction)
      }
    }
  }

  private func save() {
    refused = nil
    Task {
      let saved = if let item { await model.change(item, to: draft, scope: item.repeats ? scope : nil) } else { await model.make(draft) }
      if saved { done() } else { refused = model.said?.words }
    }
  }
}

/// When KOS reminds the owner, as one choice: its default for the kind (a new one), none, one offset, or the
/// several an event already has, kept as they are.
enum ReminderChoice: Hashable {
  case usual
  case none
  case before(Int)
  case kept([Int])

  init(_ reminders: [Int]?) {
    switch reminders {
    case nil: self = .usual
    case let list? where list.isEmpty: self = .none
    case let list? where list.count == 1: self = .before(list[0])
    case let list?: self = .kept(list)
    }
  }

  var reminders: [Int]? {
    switch self {
    case .usual: nil
    case .none: []
    case .before(let minutes): [minutes]
    case .kept(let list): list
    }
  }

  var words: String {
    switch self {
    case .usual: "As usual"
    case .none: "Never"
    case .before(let minutes): CalendarWords.reminder(minutes)
    case .kept(let list): list.sorted().map(CalendarWords.reminder).joined(separator: ", ")
    }
  }

  /// The offsets offered, with what it has now among them.
  static func offered(keeping current: ReminderChoice, new: Bool) -> [ReminderChoice] {
    var all: [ReminderChoice] = (new ? [.usual] : []) + [.none] + CalendarDraft.reminderChoices.map(ReminderChoice.before)
    if !all.contains(current) { all.append(current) }
    return all
  }
}
