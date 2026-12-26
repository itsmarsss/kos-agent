import DeviceCore
import DeviceKit
import SwiftUI

/// What KOS is at on this Mac, as the menu bar says it: nothing, at work on a
/// step, waiting on the owner, or paused while the owner has the Mac. Read
/// from the session (what KOS said it is at, whichever chat the window shows)
/// and from the chat window's own chat.
public struct MenuTurn: Equatable {
  public enum State: Equatable { case idle, working, waiting, paused }

  public var state: State
  /// The step under way, in its words; "Thinking" between steps.
  public var step: String?
  /// What the session is for, while KOS has this Mac.
  public var task: String?
  /// Which KOS, when this Mac is paired with several.
  public var kos: String?
  /// The first approval waiting in the window's chat, to decide from the menu.
  public var ask: ChatModel.Ask?
  /// A session is live: it can be taken over and given more time.
  public var session: Bool
  /// Whole screen is on or paused, with a session or none.
  public var whole: Bool

  public init(state: State, step: String? = nil, task: String? = nil, kos: String? = nil, ask: ChatModel.Ask? = nil, session: Bool = false, whole: Bool = false) {
    self.state = state
    self.step = step
    self.task = task
    self.kos = kos
    self.ask = ask
    self.session = session
    self.whole = whole
  }

  public static let idle = MenuTurn(state: .idle)

  /// Paused while the owner has the Mac, waiting while an approval or a session's ask is up, working while a session or
  /// the window's turn goes on, else idle. Whole screen paused with no session is paused too: it waits for Hand back,
  /// and says so. The step is the session's, as KOS said it, else the window's foot.
  @MainActor public static func of(session: LiveSession?, kos: String? = nil, chat: ChatModel, whole: WholeScreen.Phase = .off) -> MenuTurn {
    let state: State
    if session?.paused == true || chat.heldByOwner || (whole == .paused && session == nil) {
      state = .paused
    } else if session?.waiting == true || chat.waitingOnOwner {
      state = .waiting
    } else if session != nil || chat.working {
      state = .working
    } else {
      return MenuTurn(state: .idle, whole: whole != .off)
    }
    let foot = chat.working && !chat.waitingOnOwner && !chat.heldByOwner ? chat.foot : nil
    // The ask the badge is about: the session's chat's when it is the session that waits, the window's otherwise.
    let ask: ChatModel.Ask?
    if let session, session.waiting {
      ask = session.conversation.flatMap { held in chat.asks.first { ($0.chat ?? chat.conversation) == held } }
    } else {
      ask = chat.asks.first
    }
    return MenuTurn(state: state, step: (session?.step ?? foot).map(untyped), task: session?.task, kos: kos, ask: ask, session: session != nil, whole: whole != .off)
  }

  /// A step as the menu bar may say it, where anyone near the screen reads it: what is typed stays out.
  static func untyped(_ step: String) -> String {
    if step.hasPrefix("Type “") { return "Typing" }
    return step.replacingOccurrences(of: "“[^”]*”", with: "…", options: .regularExpression)
  }

  /// The longest the words beside the icon run.
  public static let titleLength = 24

  /// The words beside the icon: the step at work, cut to fit, or that KOS waits on the owner.
  public var title: String? {
    switch state {
    case .working: return step.map(Self.cut)
    case .waiting: return "Waiting on you"
    case .idle, .paused: return nil
    }
  }

  /// What the head of the menu says.
  public var headline: String {
    switch state {
    case .idle: return "Nothing running"
    case .working: return session ? "KOS is using this Mac" : "KOS is working"
    case .waiting: return "Waiting on you"
    case .paused: return "Paused, you have control"
    }
  }

  /// The line under it: the ask to decide, the step at work, or what the session is for.
  public var detail: String? {
    let what: String?
    switch state {
    case .waiting: what = ask.map { $0.summary ?? $0.tool } ?? task
    case .working: what = step ?? task
    case .paused: what = task
    case .idle: what = nil
    }
    return kos.map { k in what.map { "\($0), for \(k)" } ?? "For \(k)" } ?? what
  }

  static func cut(_ words: String) -> String {
    guard words.count > titleLength else { return words }
    return String(words.prefix(titleLength - 1)).trimmingCharacters(in: .whitespaces) + "…"
  }
}
