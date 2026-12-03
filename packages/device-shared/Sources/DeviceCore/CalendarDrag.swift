import Foundation

/// Dragging on the calendar, as the dashboard drags (ui/src/calendar/drag.ts):
/// what may be dragged, the range a sweep over empty time makes, and a move
/// waiting on the owner, said from and to in words for the dialog that
/// confirms it.
public enum CalendarDrag {
  /// Every drag and sweep snaps to a quarter hour.
  public static let snap = 15
  /// What a press on empty time makes: an hour.
  public static let pressMinutes = 60

  /// A KOS event moves; a task's due moves; Google's events and schedules' runs are changed where they live.
  public static func canDrag(_ item: CalendarItem) -> Bool {
    (item.source == .local && item.editable) || (item.source == .task && item.done != true)
  }

  /// A sweep down a day from where it was pressed to where the pointer is, in quarter hours, at least one, inside the day.
  public static func sweep(pressed: Double, now: Double) -> (from: Int, to: Int) {
    let q = Double(snap)
    let a = min(Int((pressed / q).rounded(.down)) * snap, 1440 - snap)
    let b = max(0, min(1440, Int((now / q).rounded()) * snap))
    if b > a { return (a, max(b, a + snap)) }
    return (min(a, b), a + snap)
  }

  /// Minutes a drag moved, snapped to the quarter hour.
  public static func snapped(_ minutes: Double) -> Int {
    Int((minutes / Double(snap)).rounded()) * snap
  }
}

/// A drag let go, waiting on the owner's yes: the item and how far it moves.
public struct CalendarMove: Equatable, Identifiable, Sendable {
  public let item: CalendarItem
  /// Minutes on (or back), whole days for an all-day item.
  public let minutes: Int
  public var id: String { item.id }

  public init(item: CalendarItem, minutes: Int) {
    self.item = item
    self.minutes = minutes
  }

  /// The item drawn where it would go, before KOS has it.
  public func moved(clock: CalendarClock) -> CalendarItem {
    let by = TimeInterval(minutes * 60)
    let i = item
    let days = minutes / 1440
    return CalendarItem(
      id: i.id, source: i.source, kind: i.kind, title: i.title, start: i.allDay ? clock.day(days, after: i.start) : i.start.addingTimeInterval(by),
      end: i.end.map { i.allDay ? clock.day(days, after: $0) : $0.addingTimeInterval(by) }, allDay: i.allDay,
      date: i.date.map { CivilDay.add(days, to: $0) }, endDate: i.endDate.map { CivilDay.add(days, to: $0) }, trust: i.trust, editable: i.editable,
      location: i.location, notes: i.notes, reminders: i.reminders, recurrence: i.recurrence, eventId: i.eventId, occurrence: i.occurrence,
      calendarId: i.calendarId, link: i.link?.absoluteString, meeting: i.meeting, cancelled: i.cancelled, jobId: i.jobId, runId: i.runId, state: i.state,
      error: i.error, list: i.list, taskId: i.taskId, done: i.done, tally: i.tally, nextRun: i.nextRun)
  }

  /// From and to, in the dialog's words: "Thu, Dec 3, 9:30 AM to 9:45 AM".
  public func words(clock: CalendarClock) -> (from: String, to: String) {
    let say = { (i: CalendarItem) in "\(CalendarWords.date(i.start, clock, weekday: true, short: true)), \(CalendarWords.when(i, clock))" }
    return (say(item), say(moved(clock: clock)))
  }

  /// Whole days the move takes it on (or back), on the owner's clock.
  public func days(clock: CalendarClock) -> Int {
    clock.calendar.dateComponents([.day], from: clock.startOfDay(item.start), to: clock.startOfDay(moved(clock: clock).start)).day ?? 0
  }

  /// A repeating event's rule if all of it moves as this one does; nil when its rule cannot say the move, so only this
  /// one may (`CalendarRepeatRule.shift`).
  public func seriesRule(clock: CalendarClock) -> String? {
    guard let rule = item.recurrence else { return nil }
    return CalendarRepeatRule.shift(rule, days: days(clock: clock))
  }

  /// A task's due after the move, as tasks.set_due takes it: its date, or its date and time on the owner's clock.
  public func due(clock: CalendarClock) -> String {
    let at = moved(clock: clock)
    return at.allDay ? (at.date ?? clock.key(at.start)) : clock.wall(at.start)
  }
}
