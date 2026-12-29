import Foundation

/// How schedules' runs are drawn, so a job that runs every hour does not bury
/// the calendar (docs/calendar.md, Drawing runs); the dashboard's rule too
/// (shared/src/calendar/runs.ts). KOS sends a busy day of one schedule as one
/// all-day item with its runs counted (`tally`); this says it in words and
/// leaves quiet runs out: a past run that went well (`ok`, `skipped`). One
/// that failed, partly failed, was cut off or is running is always shown, as
/// is one still to come.
public enum CalendarRuns {
  /// A past run that went well.
  public static func quiet(_ item: CalendarItem) -> Bool {
    item.source == .cron && item.tally == nil && (item.state == "ok" || item.state == "skipped")
  }

  /// The items as the calendar draws them: quiet runs left out.
  public static func shown(_ items: [CalendarItem]) -> [CalendarItem] {
    items.filter { !quiet($0) }
  }

  /// The order a busy day's runs are said in, worst first.
  private static let order: [(states: [String], words: String)] = [
    (["error", "interrupted"], "failed"),
    (["partial"], "partly done"),
    (["running"], "running"),
    (["ok"], "done"),
    (["skipped"], "skipped"),
    (["scheduled"], "to come"),
  ]

  /// How many, as a busy day's chip says it: "24", or "520+" when there were more than KOS counted.
  public static func count(_ tally: CalendarRunTally) -> String {
    "\(tally.total)\(tally.more ? "+" : "")"
  }

  /// How a busy day's runs went: "24 runs, all done", "24 runs: 1 failed, 9 done, 14 to come", "520+ runs, all to come".
  public static func words(_ tally: CalendarRunTally) -> String {
    let counts = order.flatMap { o -> [(String, Int)] in
      let n = o.states.reduce(0) { $0 + (tally.states[$1] ?? 0) }
      return o.words == "skipped" ? [("with nothing new", tally.nothingNew), (o.words, n - tally.nothingNew)] : [(o.words, n)]
    }.filter { $0.1 > 0 }
    let total = "\(count(tally)) \(tally.total == 1 && !tally.more ? "run" : "runs")"
    if counts.count == 1 { return "\(total), all \(counts[0].0)" }
    return "\(total): " + counts.map { "\($0.1) \($0.0)" }.joined(separator: ", ")
  }
}
