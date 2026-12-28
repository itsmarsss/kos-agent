import Foundation

/// One step of a turn, kept or on the go.
public struct TurnStep: Equatable, Sendable {
  /// How it ended, when it did not simply run, as KOS says it.
  public enum End: String, CaseIterable, Sendable {
    case failed, denied, lapsed
    case notRun = "not run"

    public var word: String {
      switch self {
      case .failed: "Failed"
      case .denied: "Denied"
      case .lapsed: "Lapsed"
      case .notRun: "Not run"
      }
    }

    /// A kept step's end as KOS sent it: from an older KOS only that it failed, and from a newer one a word this does not know, which is not a step that simply ran.
    public init?(kept end: String?, failed: Bool?) {
      if let end { self = Self(rawValue: end) ?? .notRun } else if failed == true { self = .failed } else { return nil }
    }
  }

  /// Held: it waits on the owner's yes, and is on no chip until that is decided.
  public enum State: Equatable, Sendable { case over, running, held }

  public let summary: String
  public let end: End?
  public let state: State
  /// How long it took, in words; nil under a second, or when it was not timed.
  public let time: String?
  /// How long it had run as KOS told of it, in seconds.
  public let soFar: TimeInterval
  /// When it began, for one at work.
  public var since: Date?
  /// The frame id of what it saw, when it kept a picture.
  public let frame: Int?

  public init(summary: String, end: End? = nil, state: State = .over, time: String? = nil, soFar: TimeInterval = 0, frame: Int? = nil) {
    self.summary = summary
    self.end = end
    self.state = state
    self.time = time
    self.soFar = soFar
    self.frame = frame
  }

  public init(kept step: ChatStep) {
    self.init(summary: step.summary, end: End(kept: step.end, failed: step.failed), time: Self.took(step.ms), frame: step.frame)
  }

  /// How long one at work has run, in whole seconds; nil under one.
  public func running(at now: Date) -> String? {
    since.flatMap { Self.took(now.timeIntervalSince($0) * 1000, live: true) }
  }

  static func took(_ ms: Double?, live: Bool = false) -> String? {
    ms.flatMap { $0 >= 1000 ? durationWords($0, live: live) : nil }
  }
}

/// A turn's steps, as every surface draws them: one chip, and the rows it opens to. `steps.ts` of `@kos/shared`, both
/// held to `steps` in `packages/shared/fixtures/chatpieces.json`. A step with no word beside it ran, so every other end
/// has its word. DeviceKit's `Steps` draws it.
public enum TurnSteps {
  /// Points at the standard text size: what a finger presses, the gap to the rows, and a row, which on a device is only
  /// read. The chip's own are DeviceKit's `ChipSize`, `.desk` under a pointer and `.finger` under one.
  public enum Look {
    public static let tap = 44.0
    public static let gap = 6.0
    public static let row = 32.0
  }

  public enum Tone: String, Sendable { case accent, muted, danger, text }

  public struct Part: Equatable, Sendable {
    public let text: String
    public let tone: Tone
  }

  public struct Chip: Equatable, Sendable {
    /// In the accent: a step of a turn that runs.
    public let lit: Bool
    /// What it says, a dot between.
    public let parts: [Part]

    public var words: String { parts.map(\.text).joined(separator: " · ") }
  }

  /// The steps a chip counts and opens to: all but one that waits on the owner.
  public static func shown(_ steps: [TurnStep]) -> [TurnStep] { steps.filter { $0.state != .held } }

  /// What the chip says. Shut while the turn `runs`, the step it is on; open, how many, as the rows say which. Else how
  /// many, and of those how many failed or never ran: a lone step says the word itself. A failure in a turn that still
  /// runs is on its row alone, as beside the step at work it would read as that one's. Nil for no steps.
  public static func chip(_ steps: [TurnStep], runs: Bool, open: Bool) -> Chip? {
    let shown = shown(steps)
    guard let last = shown.last(where: { $0.state == .running }) ?? shown.last else { return nil }
    let ran = last.end == nil || last.end == .failed
    let count = "\(shown.count) step\(shown.count == 1 ? "" : "s")"
    if runs, ran, last.state == .running || shown.count == steps.count {
      return Chip(lit: true, parts: [Part(text: open ? count : last.summary, tone: .accent)])
    }
    let ends = TurnStep.End.allCases.compactMap { end -> Part? in
      let n = shown.filter { $0.end == end }.count
      guard n > 0 else { return nil }
      return Part(text: shown.count == 1 ? end.word : "\(n) \(end.word.lowercased())", tone: end == .failed ? .danger : .text)
    }
    return Chip(lit: false, parts: [Part(text: count, tone: .muted)] + ends)
  }

  /// What the running turn's foot says: never the step, which the chip says, nor an ask its card says; nil draws no foot.
  public static func foot(step: Bool, words: Bool, waiting: Bool, card: Bool) -> String? {
    if waiting { return card ? nil : "Waiting on you" }
    return step || words ? "Working" : "Thinking"
  }

  /// Begins a step's line in a turn's story: `› what · how long · waited so long for you · denied (done)`.
  public static let mark = "› "
  private static let between = " · "

  /// A story's step line, read from its end. One with no closing mark is at work, or waits on the owner.
  public static func read(line: String) -> TurnStep {
    var rest = line.hasPrefix(mark) ? String(line.dropFirst(mark.count)) : line
    let failed = drop(" (failed)", from: &rest)
    let over = drop(" (done)", from: &rest, unless: failed) || failed
    var parts = rest.components(separatedBy: between)
    /// The last part, taken off when it is `read` as one of KOS's: the first is the step's own words whatever they say.
    func last<Read>(_ read: (String) -> Read?) -> Read? {
      guard parts.count > 1, let found = read(parts[parts.count - 1]) else { return nil }
      parts.removeLast()
      return found
    }
    let undone = over && !failed ? last { TurnStep.End(rawValue: $0).flatMap { $0 == .failed ? nil : $0 } } : nil
    _ = last { $0.hasPrefix("waited ") && $0.hasSuffix(" for you") ? seconds($0.dropFirst(7).dropLast(8)) : nil }
    let waits = last { $0 == "waiting on you" ? true : nil } ?? false
    let ran = waits ? nil : last { said -> (words: Substring, seconds: TimeInterval)? in
      let words = said.hasSuffix(" so far") ? said.dropLast(7) : said[...]
      return seconds(words).map { (words, $0) }
    }
    return TurnStep(
      summary: parts.joined(separator: between), end: failed ? .failed : undone, state: over ? .over : waits ? .held : .running,
      time: over ? ran.map { String($0.words) } : nil, soFar: over ? 0 : ran?.seconds ?? 0)
  }

  private static func drop(_ mark: String, from rest: inout String, unless not: Bool = false) -> Bool {
    guard !not, rest.hasSuffix(mark) else { return false }
    rest.removeLast(mark.count)
    return true
  }

  /// `durationWords` read back: "2.4s", "41s", "1m 04s", "1h 04m"; nil for anything else.
  private static func seconds(_ words: Substring) -> TimeInterval? {
    let parts = words.split(separator: " ", omittingEmptySubsequences: false)
    func number(_ part: Substring, _ unit: Character) -> Double? {
      let digits = part.dropLast()
      return part.last == unit && digits.split(separator: ".", omittingEmptySubsequences: false).allSatisfy { !$0.isEmpty && $0.utf8.allSatisfy { (48...57).contains($0) } } ? Double(digits) : nil
    }
    if parts.count == 1 { return number(parts[0], "s") }
    guard parts.count == 2, parts[1].count == 3, !words.contains(".") else { return nil }
    if let m = number(parts[0], "m"), let s = number(parts[1], "s") { return m * 60 + s }
    if let h = number(parts[0], "h"), let m = number(parts[1], "m") { return h * 3600 + m * 60 }
    return nil
  }
}

/// How long something took, as `@kos/shared` formatDuration says it: "420ms", "2.4s", "12s", "1m 04s", "1h 04m".
/// A live count says whole seconds: "3s".
public func durationWords(_ ms: Double, live: Bool = false) -> String {
  let t = max(0, ms)
  if !live, t < 1_000 { return "\(Int(t.rounded()))ms" }
  if !live, t < 9_950 { return String(format: "%.1fs", t / 1_000) }
  let seconds = Int(t / 1_000)
  if seconds < 60 { return "\(seconds)s" }
  let minutes = seconds / 60
  if minutes < 60 { return "\(minutes)m \(String(format: "%02d", seconds % 60))s" }
  return "\(minutes / 60)h \(String(format: "%02d", minutes % 60))m"
}
