import Foundation

/// A chat's mode: how KOS treats a risky step in it (docs/browser-extension.md, The chat's mode).
///
/// Ask, the default, asks the owner before each one. Auto goes ahead without asking, for the owner's own turns in
/// that chat, within what Auto never covers. KOS alone decides what it lets through; a device only shows the mode
/// and sets it. The words are the dashboard's (`packages/shared/src/chatmode.ts`), word for word.
public struct ChatMode: Codable, Equatable, Sendable {
  public enum Name: String, Codable, CaseIterable, Sendable {
    case ask, auto
  }

  /// When Auto ends of itself: at a moment, or when the chat's running or next turn finishes.
  public enum Until: Equatable, Sendable {
    case at(Date)
    case task
  }

  public var mode: Name
  /// None lasts until the owner turns it off.
  public var until: Until?
  /// Auto also starts Mac and Chrome sessions the device leaves to KOS's approvals.
  public var sessions: Bool

  public init(_ mode: Name, until: Until? = nil, sessions: Bool = false) {
    self.mode = mode
    self.until = mode == .auto ? until : nil
    self.sessions = mode == .auto && sessions
  }

  public static let ask = ChatMode(.ask)

  /// A mode picked in the menu: Ask, or Auto keeping sessions if they were on.
  public func picking(_ name: Name) -> ChatMode {
    name == .ask ? .ask : ChatMode(.auto, until: mode == .auto ? until : nil, sessions: sessions)
  }

  /// A span picked in the menu: Auto for that long, sessions kept.
  public func lasting(_ span: Span, now: Date) -> ChatMode {
    ChatMode(.auto, until: span.until(now: now), sessions: sessions)
  }

  /// The sessions switch, which only Auto has.
  public func starting(sessions: Bool) -> ChatMode {
    ChatMode(mode, until: until, sessions: sessions)
  }

  /// The mode as it stands at `now`: Ask once Auto's time ran out.
  public func live(now: Date) -> ChatMode {
    guard mode == .auto else { return .ask }
    if case .at(let end) = until, end <= now { return .ask }
    return self
  }

  /// The mode in words, with how long Auto has left when it ends of itself.
  public func label(now: Date) -> String {
    let live = live(now: now)
    switch (live.mode, live.until) {
    case (.ask, _): return "Ask"
    case (.auto, .task): return "Auto · this task"
    case (.auto, .at(let end)): return "Auto · \(Self.leftWords(end.timeIntervalSince(now)))"
    case (.auto, nil): return "Auto"
    }
  }

  /// The same where there is no room for "Auto" beside its time, which the chip's bolt and colour say.
  public func brief(now: Date) -> String {
    let live = live(now: now)
    switch live.until {
    case .task: return "This task"
    case .at(let end):
      let left = end.timeIntervalSince(now)
      return left < 60 ? "<1m" : Self.leftWords(left)
    case nil: return live.label(now: now)
    }
  }

  /// The mode in the chip that has the model's name beside it: "Ask", "Auto", "Auto 7h 40m", "Auto this task".
  public func sign(now: Date) -> String {
    let live = live(now: now)
    guard live.mode == .auto, let until = live.until else { return live.label(now: now) }
    return until == .task ? "Auto this task" : "Auto \(live.brief(now: now))"
  }

  /// The chip's tooltip: the mode, and what it does.
  public func tip(now: Date) -> String {
    let live = live(now: now)
    return "\(live.label(now: now)): \(Self.does(live.mode))"
  }

  /// Time left, as a person says it: "45m", "7h", "7h 40m", "under a minute". A minute begun is counted, so 8 hours
  /// just set read "8h".
  public static func leftWords(_ seconds: TimeInterval) -> String {
    if seconds < 60 { return "under a minute" }
    let minutes = Int((seconds / 60).rounded(.up))
    let h = minutes / 60
    let m = minutes % 60
    return h == 0 ? "\(m)m" : m == 0 ? "\(h)h" : "\(h)h \(m)m"
  }

  /// What a mode does, for the tooltip and the menu.
  public static func does(_ mode: Name) -> String {
    switch mode {
    case .ask: "KOS asks you before anything risky in this chat."
    case .auto:
      "KOS goes ahead without asking for risky steps you start in this chat, in its own browser, your Chrome and your Mac too. Each one is in the Inbox as approved by auto mode."
    }
  }


  /// How long Auto may be set for, as the chip's menu offers it.
  public enum Span: String, CaseIterable, Sendable {
    case off, task, hour, eight

    public var label: String {
      switch self {
      case .off: "Until I turn it off"
      case .task: "Until this task finishes"
      case .hour: "For 1 hour"
      case .eight: "For 8 hours"
      }
    }

    /// The same in a word or two, for a chip.
    public var short: String {
      switch self {
      case .off: "Until off"
      case .task: "This task"
      case .hour: "1 hour"
      case .eight: "8 hours"
      }
    }

    /// The `until` this span sets, from `now`.
    public func until(now: Date) -> Until? {
      switch self {
      case .off: nil
      case .task: .task
      case .hour: .at(now.addingTimeInterval(3600))
      case .eight: .at(now.addingTimeInterval(8 * 3600))
      }
    }
  }

  /// The span Auto was set for, to light it in the menu. With an hour or less left it may have been either count: nil.
  public func span(now: Date) -> Span? {
    switch until {
    case nil: .off
    case .task: .task
    case .at(let end): end.timeIntervalSince(now) > 3600 ? .eight : nil
    }
  }

  /// Where what Auto never covers is written out: the menu links there and says none of it. KOS enforces it.
  public static let neverDoc = URL(string: "https://github.com/itsmarsss/kos-agent/blob/main/docs/browser-extension.md#the-chats-mode")!

  /// The sessions setting, as the menu says it.
  public static let sessionsLabel = "Start sessions too"

  // MARK: The wire: { mode, until?: epoch ms | "task", sessions? }

  enum CodingKeys: String, CodingKey { case mode, until, sessions }

  public init(from decoder: Decoder) throws {
    let c = try decoder.container(keyedBy: CodingKeys.self)
    let mode = try c.decode(Name.self, forKey: .mode)
    var until: Until?
    if let word = try? c.decodeIfPresent(String.self, forKey: .until) {
      until = word == "task" ? .task : nil
    } else if let ms = try? c.decodeIfPresent(Double.self, forKey: .until), ms.isFinite, ms > 0 {
      until = .at(Date(timeIntervalSince1970: ms / 1000))
    }
    let sessions = (try? c.decodeIfPresent(Bool.self, forKey: .sessions)) ?? false
    self.init(mode, until: until, sessions: sessions == true)
  }

  public func encode(to encoder: Encoder) throws {
    var c = encoder.container(keyedBy: CodingKeys.self)
    try c.encode(mode, forKey: .mode)
    switch until {
    case .task: try c.encode("task", forKey: .until)
    case .at(let end): try c.encode((end.timeIntervalSince1970 * 1000).rounded(), forKey: .until)
    case nil: break
    }
    if sessions { try c.encode(true, forKey: .sessions) }
  }
}
