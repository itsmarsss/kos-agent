import Foundation

/// How a KOS event repeats, as Google Calendar asks it, and as the dashboard
/// does (ui/src/calendar/repeat.ts, the same rules, words and test vectors in
/// repeat.vectors.json): presets read from the event's first day, a custom
/// rule, and the rule in a sentence. Only what KOS takes is written, in KOS's
/// own order, so a rule read here and written back is the same text; one the
/// editor cannot show is said in words and kept until it is replaced.
public struct CalendarRepeatRule: Equatable, Sendable {
  public enum Freq: String, CaseIterable, Sendable {
    case daily = "DAILY", weekly = "WEEKLY", monthly = "MONTHLY", yearly = "YEARLY"
    var unit: String {
      switch self {
      case .daily: "day"
      case .weekly: "week"
      case .monthly: "month"
      case .yearly: "year"
      }
    }
  }

  /// A month's day (-1 the last), or its nth weekday (-1 the last).
  public enum Monthly: Equatable, Sendable {
    case day(Int)
    case nth(Int, String)
  }

  public enum Ends: Equatable, Sendable {
    case never
    /// The last day an occurrence may start on, `YYYY-MM-DD`.
    case until(String)
    case count(Int)
  }

  public var freq: Freq
  /// 1 to 1000.
  public var interval: Int
  /// WEEKLY: the days (`MO`..`SU`); none repeats on the start's own.
  public var days: [String]
  /// MONTHLY: nil repeats on the start's date.
  public var monthly: Monthly?
  /// YEARLY: a month and its day; nil repeats on the start's date.
  public var yearly: (month: Int, day: Int)?
  public var ends: Ends

  public static let weekdays = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"]
  static let dayNames = ["MO": "Monday", "TU": "Tuesday", "WE": "Wednesday", "TH": "Thursday", "FR": "Friday", "SA": "Saturday", "SU": "Sunday"]
  static let months = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"]
  static let ordinals = ["1": "first", "2": "second", "3": "third", "4": "fourth", "5": "fifth", "-1": "last"]
  static let workWeek = "MO,TU,WE,TH,FR"

  public init(freq: Freq, interval: Int = 1, days: [String] = [], monthly: Monthly? = nil, yearly: (month: Int, day: Int)? = nil, ends: Ends = .never) {
    self.freq = freq
    self.interval = interval
    self.days = days
    self.monthly = monthly
    self.yearly = yearly
    self.ends = ends
  }

  public static func == (a: Self, b: Self) -> Bool {
    a.freq == b.freq && a.interval == b.interval && a.days == b.days && a.monthly == b.monthly && a.yearly?.month == b.yearly?.month
      && a.yearly?.day == b.yearly?.day && a.ends == b.ends
  }

  static func parts(_ rule: String) -> [String: String]? {
    var map: [String: String] = [:]
    for part in rule.split(separator: ";", omittingEmptySubsequences: false) {
      let kv = part.split(separator: "=", omittingEmptySubsequences: false)
      guard kv.count == 2, !kv[0].isEmpty, !kv[1].isEmpty, map[String(kv[0])] == nil else { return nil }
      map[String(kv[0])] = String(kv[1])
    }
    return map
  }

  static func untilDay(_ v: String) -> String? {
    guard v.count == 8, v.allSatisfy(\.isNumber) else { return nil }
    let c = Array(v)
    return "\(String(c[0..<4]))-\(String(c[4..<6]))-\(String(c[6..<8]))"
  }

  /// The rule in KOS's own order: FREQ, INTERVAL, COUNT, UNTIL, BYDAY, BYMONTHDAY, BYMONTH.
  public var text: String {
    var out = ["FREQ=\(freq.rawValue)"]
    if interval != 1 { out.append("INTERVAL=\(interval)") }
    if case .count(let n) = ends { out.append("COUNT=\(n)") }
    if case .until(let day) = ends { out.append("UNTIL=\(day.replacingOccurrences(of: "-", with: ""))") }
    if freq == .weekly && !days.isEmpty { out.append("BYDAY=" + Self.weekdays.filter(days.contains).joined(separator: ",")) }
    if freq == .monthly, case .nth(let n, let day) = monthly { out.append("BYDAY=\(n)\(day)") }
    if freq == .monthly, case .day(let d) = monthly { out.append("BYMONTHDAY=\(d)") }
    if freq == .yearly, let y = yearly { out.append(contentsOf: ["BYMONTHDAY=\(y.day)", "BYMONTH=\(y.month)"]) }
    return out.joined(separator: ";")
  }

  /// A rule the editor can show and write back unchanged; nil for one it cannot (kept, and said in words).
  public init?(rule: String) {
    guard let p = Self.parts(rule), let freq = p["FREQ"].flatMap(Freq.init(rawValue:)) else { return nil }
    let allowed: Set = ["FREQ", "INTERVAL", "COUNT", "UNTIL", "BYDAY", "BYMONTHDAY", "BYMONTH"]
    guard p.keys.allSatisfy(allowed.contains) else { return nil }
    guard let interval = Int(p["INTERVAL"] ?? "1"), (1...1000).contains(interval) else { return nil }
    var ends = Ends.never
    if let c = p["COUNT"] {
      guard let n = Int(c), (1...1000).contains(n) else { return nil }
      ends = .count(n)
    } else if let u = p["UNTIL"] {
      guard let day = Self.untilDay(u) else { return nil }
      ends = .until(day)
    }
    var r = CalendarRepeatRule(freq: freq, interval: interval, ends: ends)
    let byDay = p["BYDAY"], byMonthDay = p["BYMONTHDAY"], byMonth = p["BYMONTH"]
    switch freq {
    case .daily:
      guard byDay == nil, byMonthDay == nil, byMonth == nil else { return nil }
    case .weekly:
      guard byMonthDay == nil, byMonth == nil else { return nil }
      if let byDay {
        let days = byDay.split(separator: ",").map(String.init)
        guard days.allSatisfy(Self.weekdays.contains) else { return nil }
        r.days = days
      }
    case .monthly:
      guard byMonth == nil, byDay == nil || byMonthDay == nil else { return nil }
      if let byDay {
        guard let code = Self.weekdays.first(where: { byDay.hasSuffix($0) }), let n = Int(byDay.dropLast(2)), n == -1 || (1...5).contains(n),
          String(byDay.dropLast(2)) == String(n)
        else { return nil }
        r.monthly = .nth(n, code)
      }
      if let byMonthDay {
        guard let d = Int(byMonthDay), (1...31).contains(d) || d == -1 else { return nil }
        r.monthly = .day(d)
      }
    case .yearly:
      guard byDay == nil, (byMonth == nil) == (byMonthDay == nil) else { return nil }
      if let byMonth, let byMonthDay {
        guard let m = Int(byMonth), let d = Int(byMonthDay), (1...12).contains(m), (1...31).contains(d), !byMonth.hasPrefix("+"), !byMonthDay.hasPrefix("+")
        else { return nil }
        r.yearly = (m, d)
      }
    }
    // Written back, it must be the same text: KOS's own order, the weekdays Monday first.
    guard r.text == rule else { return nil }
    self = r
  }

  // MARK: Words

  static func shortDay(_ code: String) -> String { String((dayNames[code] ?? code).prefix(3)) }

  /// A weekday's name: "Monday".
  public static func dayName(_ code: String) -> String { dayNames[code] ?? code }

  /// The weekday of a `YYYY-MM-DD` day as rules name it.
  public static func weekdayCode(_ day: String) -> String {
    var calendar = Calendar(identifier: .gregorian)
    calendar.timeZone = TimeZone(identifier: "UTC")!
    let parts = day.split(separator: "-").compactMap { Int($0) }
    guard parts.count == 3, let date = calendar.date(from: DateComponents(year: parts[0], month: parts[1], day: parts[2])) else { return "MO" }
    return weekdays[(calendar.component(.weekday, from: date) + 5) % 7]
  }

  /// The `YYYY-MM-DD` day `n` days after another.
  public static func day(_ n: Int, after day: String) -> String { CivilDay.add(n, to: day) }

  /// Which of its month's such weekdays a day is, 1 to 5, and whether it is the last.
  public static func nthOf(_ day: String) -> (nth: Int, last: Bool) {
    let date = Int(day.suffix(2)) ?? 1
    return ((date + 6) / 7, CivilDay.add(7, to: day).prefix(7) != day.prefix(7))
  }

  /// Any rule KOS takes in a sentence, with `start` (the event's first day) for one that repeats on it:
  /// "Every 2 weeks on Mon, Wed until Mar 1, 2027", "Every month on the last Friday, 10 times", "Every weekday".
  public static func summary(_ rule: String?, start: String? = nil) -> String {
    guard let rule, !rule.isEmpty else { return "Does not repeat" }
    guard let p = parts(rule), let freq = p["FREQ"].flatMap(Freq.init(rawValue:)) else { return "Repeats" }
    let interval = Int(p["INTERVAL"] ?? "1") ?? 1
    let byDay = p["BYDAY"], byMonthDay = p["BYMONTHDAY"], byMonth = p["BYMONTH"]
    var words = interval > 1 ? "Every \(interval) \(freq.unit)s" : "Every \(freq.unit)"
    let list = { (s: String) in s.split(separator: ",").map(String.init) }
    if byDay == workWeek && interval == 1 && freq == .weekly {
      words = "Every weekday"
    } else if let byDay, freq == .weekly || freq == .daily, list(byDay).allSatisfy({ dayNames[$0] != nil }) {
      words += " on " + list(byDay).map(shortDay).joined(separator: ", ")
    } else if let byDay, freq == .monthly {
      words += " on " + list(byDay).map(ordinalDay).joined(separator: " and ")
    } else if let byMonthDay, freq == .monthly {
      words += " on " + list(byMonthDay).map { $0 == "-1" ? "the last day" : (Int($0) ?? 0) < 0 ? "day \(-(Int($0) ?? 0)) from the end" : "day \($0)" }.joined(separator: " and ")
    } else if freq == .yearly, let byMonth, let byMonthDay, !byMonth.contains(","), !byMonthDay.contains(",") {
      words += " on \(months[(Int(byMonth) ?? 1) - 1]) \(byMonthDay)"
    } else if freq == .yearly, let byMonth {
      words += " in " + list(byMonth).map { months[(Int($0) ?? 1) - 1] }.joined(separator: ", ")
    } else if freq == .yearly, let byMonthDay {
      words += " on day \(byMonthDay) of each month"
    } else if let start, freq == .weekly {
      words += " on \(shortDay(weekdayCode(start)))"
    } else if let start, freq == .monthly {
      words += " on day \(Int(start.suffix(2)) ?? 1)"
    } else if let start, freq == .yearly {
      words += " on \(months[(Int(start.dropFirst(5).prefix(2)) ?? 1) - 1]) \(Int(start.suffix(2)) ?? 1)"
    }
    if let until = p["UNTIL"].flatMap(untilDay) {
      words += " until \(String(months[(Int(until.dropFirst(5).prefix(2)) ?? 1) - 1].prefix(3))) \(Int(until.suffix(2)) ?? 1), \(until.prefix(4))"
    } else if let count = p["COUNT"] {
      words += count == "1" ? ", once" : ", \(count) times"
    }
    return words
  }

  static func ordinalDay(_ code: String) -> String {
    guard let day = weekdays.first(where: { code.hasSuffix($0) }), let name = dayNames[day] else { return code }
    let n = String(code.dropLast(2))
    return n.isEmpty ? "every \(name)" : "the \(ordinals[n] ?? "\(n)th") \(name)"
  }

  // MARK: Presets

  public struct Preset: Equatable, Sendable, Identifiable {
    public let key: String
    public let label: String
    /// The rule without an end; nil for none.
    public let rule: String?
    public var id: String { key }
  }

  /// Google Calendar's presets for a start day: "Weekly on Thursday", "Monthly on the first Thursday", "Annually on December 3".
  public static func presets(for start: String) -> [Preset] {
    let code = weekdayCode(start)
    let (nth, last) = nthOf(start)
    let date = Int(start.suffix(2)) ?? 1
    let month = Int(start.dropFirst(5).prefix(2)) ?? 1
    let name = dayNames[code] ?? code
    var out = [
      Preset(key: "none", label: "Does not repeat", rule: nil), Preset(key: "daily", label: "Daily", rule: "FREQ=DAILY"),
      Preset(key: "weekly", label: "Weekly on \(name)", rule: "FREQ=WEEKLY;BYDAY=\(code)"),
    ]
    if nth <= 4 { out.append(Preset(key: "monthly-nth", label: "Monthly on the \(ordinals[String(nth)]!) \(name)", rule: "FREQ=MONTHLY;BYDAY=\(nth)\(code)")) }
    if last { out.append(Preset(key: "monthly-last", label: "Monthly on the last \(name)", rule: "FREQ=MONTHLY;BYDAY=-1\(code)")) }
    out += [
      Preset(key: "monthly-day", label: "Monthly on day \(date)", rule: "FREQ=MONTHLY;BYMONTHDAY=\(date)"),
      Preset(key: "yearly", label: "Annually on \(months[month - 1]) \(date)", rule: "FREQ=YEARLY;BYMONTHDAY=\(date);BYMONTH=\(month)"),
      Preset(key: "weekdays", label: "Every weekday (Monday to Friday)", rule: "FREQ=WEEKLY;BYDAY=\(workWeek)"),
    ]
    return out
  }

  /// A rule without its end, which is what a preset names.
  public static func withoutEnd(_ rule: String) -> String {
    rule.split(separator: ";").filter { !$0.hasPrefix("COUNT=") && !$0.hasPrefix("UNTIL=") }.joined(separator: ";")
  }

  /// A rule with an end put on it, in KOS's order; one the editor cannot show is kept as it is.
  public static func withEnd(_ rule: String, _ ends: Ends) -> String {
    guard var r = CalendarRepeatRule(rule: withoutEnd(rule)) else { return rule }
    r.ends = ends
    return r.text
  }

  /// The preset a key stands for on a start day: one the day offers. A month's nth weekday moved onto its last week
  /// becomes "the last", and the last moved off it the nth; every day offers one of the two.
  public static func offeredKey(_ key: String, start: String) -> String {
    if key == "none" || key == "custom" || presets(for: start).contains(where: { $0.key == key }) { return key }
    return key == "monthly-nth" ? "monthly-last" : key == "monthly-last" ? "monthly-nth" : "custom"
  }

  /// Custom's rule read again for a new first day: a month's day, its nth (or last) weekday and a year's date are the
  /// day's own.
  public func rederived(start: String) -> CalendarRepeatRule {
    var r = self
    let (nth, last) = Self.nthOf(start)
    let date = Int(start.suffix(2)) ?? 1
    switch (freq, monthly) {
    case (.monthly, .nth(let n, _)?): r.monthly = .nth((n == -1 && last) || nth > 4 ? -1 : nth, Self.weekdayCode(start))
    case (.monthly, .day(let d)?) where d > 0: r.monthly = .day(date)
    default: break
    }
    if freq == .yearly && yearly != nil { r.yearly = (Int(start.dropFirst(5).prefix(2)) ?? 1, date) }
    return r
  }

  /// A series' rule after its days move by `days` (a drag of "all of them"): the weekdays, the month's days and the
  /// year's date it names move with it, the last day it may start on too. Nil when the rule cannot say the move, so only
  /// the one occurrence moves: a month's nth weekday by other than whole weeks, or its last; weekdays of a rule every N
  /// weeks pushed across Monday into another week; a month's day moved onto the 29th to 31st, which short months lack; a
  /// year's date moved onto, off or across the 29th of February; a month's last day, months named alone, nth and plain
  /// weekdays mixed. The same rule as the dashboard's `shiftRule`.
  public static func shift(_ rule: String, days: Int) -> String? {
    if days == 0 { return rule }
    var keys: [String] = []
    var p: [String: String] = [:]
    for part in rule.split(separator: ";") {
      let kv = part.split(separator: "=", maxSplits: 1).map(String.init)
      guard kv.count == 2, p[kv[0]] == nil else { return nil }
      keys.append(kv[0])
      p[kv[0]] = kv[1]
    }
    guard let freq = p["FREQ"] else { return nil }
    var next = p
    let interval = Int(p["INTERVAL"] ?? "1") ?? 1
    if let until = p["UNTIL"] {
      guard let day = untilDay(until) else { return nil }
      next["UNTIL"] = CivilDay.add(days, to: day).replacingOccurrences(of: "-", with: "")
    }
    if let byDay = p["BYDAY"] {
      var codes: [(nth: Int?, day: String)] = []
      for code in byDay.split(separator: ",").map(String.init) {
        guard let day = weekdays.first(where: { code.hasSuffix($0) }) else { return nil }
        let n = String(code.dropLast(2))
        if n.isEmpty { codes.append((nil, day)) } else if let i = Int(n) { codes.append((i, day)) } else { return nil }
      }
      let nths = codes.filter { $0.nth != nil }.count
      if nths > 0 && nths < codes.count { return nil }
      if nths > 0 {
        guard days % 7 == 0, !codes.contains(where: { $0.nth == -1 }) else { return nil }
        let moved = codes.map { $0.nth! + days / 7 }
        guard moved.allSatisfy({ (1...4).contains($0) }) else { return nil }
        next["BYDAY"] = zip(moved, codes).map { "\($0)\($1.day)" }.joined(separator: ",")
      } else {
        let index = codes.map { weekdays.firstIndex(of: $0.day)! + days }
        // Every N weeks counts weeks from Monday: a day pushed into the next (or last) week would run a week off.
        if interval > 1 && index.contains(where: { !(0...6).contains($0) }) { return nil }
        let moved = index.map { weekdays[(($0 % 7) + 7) % 7] }
        next["BYDAY"] = weekdays.filter(moved.contains).joined(separator: ",")
      }
    }
    let byMonthDay = p["BYMONTHDAY"], byMonth = p["BYMONTH"]
    if byMonth != nil && byMonthDay == nil { return nil }
    if let byMonthDay, let byMonth, freq == "YEARLY" {
      // A year's date moves as a date, on a year's own calendar; the 29th of February is in some years only.
      guard !byMonthDay.contains(","), !byMonth.contains(","), let m = Int(byMonth), let d = Int(byMonthDay) else { return nil }
      let from = String(format: "2001-%02d-%02d", m, d)
      guard CalendarTarget.isDay(from), CivilDay.add(0, to: from) == from else { return nil }
      var day = from
      for _ in 0..<abs(days) {
        let step = CivilDay.add(days > 0 ? 1 : -1, to: day)
        let a = day.suffix(5), b = step.suffix(5)
        if (a == "02-28" && b == "03-01") || (a == "03-01" && b == "02-28") { return nil }
        day = step
      }
      next["BYMONTHDAY"] = String(Int(day.suffix(2)) ?? d)
      next["BYMONTH"] = String(Int(day.dropFirst(5).prefix(2)) ?? m)
    } else if let byMonthDay {
      let values = byMonthDay.split(separator: ",").compactMap { Int($0) }
      guard values.count == byMonthDay.split(separator: ",").count, values.allSatisfy({ $0 > 0 }) else { return nil }
      let moved = values.map { $0 + days }
      guard zip(values, moved).allSatisfy({ (1...31).contains($1) && !($0 <= 28 && $1 > 28) }) else { return nil }
      next["BYMONTHDAY"] = moved.map(String.init).joined(separator: ",")
    }
    return keys.map { "\($0)=\(next[$0]!)" }.joined(separator: ";")
  }

  /// Custom's starting point: the rule as it is, or every week on the start's weekday.
  public static func custom(from rule: String?, start: String) -> CalendarRepeatRule {
    if let rule, var r = CalendarRepeatRule(rule: rule) {
      if r.freq == .weekly && r.days.isEmpty { r.days = [weekdayCode(start)] }
      return r
    }
    return CalendarRepeatRule(freq: .weekly, days: [weekdayCode(start)])
  }
}

/// How a draft repeats, as an editor holds it: a preset, Custom, or none; its end; or a rule kept as it is.
public struct CalendarRepeatDraft: Equatable, Sendable {
  /// A preset's key, "custom" or "none".
  public var key: String
  /// Custom's rule, its end aside.
  public var custom: CalendarRepeatRule
  public var ends: CalendarRepeatRule.Ends
  /// A rule the editor cannot show, kept until it is replaced.
  public var kept: String?
  /// The first day it was opened on: moved off it, Custom's month day, nth weekday and date follow the new one.
  public let origin: String

  /// How an event's rule opens: its preset when it is one exactly, else Custom with the rule as it is (so saved
  /// untouched it is the same text), or kept whole when the editor cannot show it.
  public init(rule: String?, start: String) {
    origin = start
    custom = CalendarRepeatRule.custom(from: nil, start: start)
    ends = .never
    kept = nil
    key = "none"
    guard let rule else { return }
    guard let r = CalendarRepeatRule(rule: rule) else {
      key = "custom"
      kept = rule
      return
    }
    var plain = r
    plain.ends = .never
    custom = plain
    ends = r.ends
    key = CalendarRepeatRule.presets(for: start).first { $0.rule == CalendarRepeatRule.withoutEnd(rule) }?.key ?? "custom"
  }

  /// The rule it makes for a start day, or nil for none: never nil for a rule that was chosen, whatever day it moves to.
  public func rule(start: String) -> String? {
    if let kept { return kept }
    if key == "none" { return nil }
    if key == "custom" {
      var r = start == origin ? custom : custom.rederived(start: start)
      r.ends = ends
      return r.text
    }
    let offered = CalendarRepeatRule.offeredKey(key, start: start)
    return CalendarRepeatRule.presets(for: start).first { $0.key == offered }?.rule.map { CalendarRepeatRule.withEnd($0, ends) }
  }

  /// What is wrong with its end for a start day; nil when KOS will take it.
  public func problem(start: String) -> String? {
    guard kept == nil, key != "none" else { return nil }
    if case .count(let n) = ends, !(1...1000).contains(n) { return "Repeat 1 to 1,000 times." }
    if case .until(let day) = ends, day < start { return "The last day must be on or after the first." }
    return nil
  }
}
