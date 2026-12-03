import Foundation

/// How schedules' runs are drawn, so a job that runs every hour does not bury
/// the calendar (docs/calendar.md, Drawing runs); the dashboard's rule too
/// (ui/src/calendar/runs.ts):
///
/// - A schedule with more than `foldAt` runs on one day is folded into one
///   all-day item for that day, which says how its runs went and lists them.
/// - A past run that went well (`ok`, `skipped`) is quiet and left out. One
///   that failed, partly failed, was cut off or is running is always shown,
///   as is one still to come.
public enum CalendarRuns {
  /// More runs than this of one schedule on one day, and that day's runs are one item.
  public static let foldAt = 3

  /// A past run that went well.
  public static func quiet(_ item: CalendarItem) -> Bool {
    item.source == .cron && (item.state == "ok" || item.state == "skipped")
  }

  /// The items as the calendar draws them: frequent schedules folded per day, quiet runs left out.
  public static func fold(_ items: [CalendarItem], clock: CalendarClock) -> [CalendarItem] {
    var groups: [String: [CalendarItem]] = [:]
    var order: [String] = []
    for item in items where item.source == .cron {
      let key = "\(item.jobId.map(String.init) ?? item.title)|\(clock.key(item.start))"
      if groups[key] == nil { order.append(key) }
      groups[key, default: []].append(item)
    }
    var folds: [String: CalendarItem] = [:]
    var foldedIds = Set<String>()
    for key in order {
      guard let runs = groups[key], runs.count > foldAt, let day = clock.date(String(key.split(separator: "|").last ?? "")) else { continue }
      folds[runs[0].id] = fold(runs, day: day, clock: clock)
      foldedIds.formUnion(runs.map(\.id))
    }
    let kept = items.compactMap { item -> CalendarItem? in
      if let fold = folds[item.id] { return fold }
      if foldedIds.contains(item.id) || quiet(item) { return nil }
      return item
    }
    // A fold is all day: first on its day, as the feed orders all-day items. The sort keeps the feed's order otherwise.
    return kept.enumerated().sorted { a, b in
      if a.element.start != b.element.start { return a.element.start < b.element.start }
      if a.element.allDay != b.element.allDay { return a.element.allDay }
      return a.offset < b.offset
    }.map(\.element)
  }

  /// The order a fold's runs are said in, worst first.
  private static let tally: [(states: [String?], words: String)] = [
    (["error", "interrupted"], "failed"),
    (["partial"], "partly done"),
    (["running"], "running"),
    (["ok"], "done"),
    (["skipped"], "skipped"),
    (["scheduled", nil], "to come"),
  ]

  private static func fold(_ runs: [CalendarItem], day: Date, clock: CalendarClock) -> CalendarItem {
    let first = runs[0]
    let worst = tally.first { t in runs.contains { t.states.contains($0.state) } }
    return CalendarItem(
      id: "cron:day/\(first.jobId.map(String.init) ?? first.title)@\(clock.key(day))", source: .cron, kind: .run, title: first.title,
      start: day, end: clock.day(1, after: day), allDay: true, date: clock.key(day), endDate: clock.key(clock.day(1, after: day)),
      trust: runs.contains { $0.trust == .external } ? .external : .owner, jobId: first.jobId, state: worst?.states.first ?? "scheduled",
      runs: runs.sorted { $0.start < $1.start })
  }

  /// How a fold's runs went: "24 runs, all done", "24 runs: 2 failed, 22 done", "12 runs: 5 done, 7 to come".
  public static func words(_ runs: [CalendarItem]) -> String {
    let counts = tally.map { t in (t.words, runs.filter { t.states.contains($0.state) }.count) }.filter { $0.1 > 0 }
    let total = "\(runs.count) runs"
    if counts.count == 1 { return "\(total), all \(counts[0].0)" }
    return "\(total): " + counts.map { "\($0.1) \($0.0)" }.joined(separator: ", ")
  }
}
