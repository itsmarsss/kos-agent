import DeviceCore
import Foundation

/// The chat calls a KOS makes (docs/browser-extension.md), read off the wire
/// and drawn into a ChatModel: one reading for every device that draws the
/// chat, the Mac's window and the phone alike. The app around it answers the
/// call and keeps its own timers by what it was.
@MainActor
public enum ChatCalls {
  /// What a call was, for the app's timers: the chat shown, a turn's status, or anything else.
  public enum Heard: Equatable, Sendable {
    case shown, status, other
  }

  /// What a KOS whose chats no window shows is told: its call is let go, but for words it gives back, which it keeps
  /// until one does.
  public static func unshown(_ call: Call, as method: ChatMethod) throws {
    guard method == .status, try call.params(ChatStatus.self).back != nil else { return }
    throw DeviceError(.noPanel, "No window here shows this KOS.")
  }

  /// Draws the call into the model. Throws a bad request for params that do not read, which the app answers with.
  @discardableResult
  public static func draw(_ call: Call, as method: ChatMethod, into model: ChatModel) throws -> Heard {
    switch method {
    case .show:
      let p = try call.params(ChatShow.self)
      model.silent = false
      model.starting = false
      let kept = p.messages.compactMap { m in line(m).map { (line: $0, at: m.said, mid: m.mid, named: m.line.map { ChatRewind.Line(number: $0, at: m.at, seen: m.mid) }) } }
      model.show(
        conversation: p.chat ?? p.conversation, title: p.title, lines: kept.map(\.line), times: kept.map(\.at), mids: kept.map(\.mid), named: kept.map(\.named),
        notice: p.notice.map { ($0.text, $0.from, $0.waiting ?? false) }, answering: p.notice?.said, answeringId: p.notice?.mid, mode: p.chatMode, takesChat: p.takesChat ?? false, ids: p.ids ?? false, rewinds: p.rewind ?? false, running: p.running ?? false,
        // Keys that read as the same number ("7" and "07") keep the last: never a trap on a duplicate.
        pictures: Dictionary((p.pictures ?? [:]).compactMap { k, v in Int(k).map { ($0, v) } }, uniquingKeysWith: { _, last in last }))
      model.readOutside(p.outside ?? false)
      if let gone = p.gone { model.bringBack(from: gone) }
      return .shown
    case .status:
      let p = try call.params(ChatStatus.self)
      if p.turnChat == model.conversation { model.readOutside(p.outside ?? false) }
      // A step's picture comes on its own: the turn's story is told apart, and is not ended by it.
      if let frame = p.frame {
        model.frame(frame.id, image: frame.image, said: p.said, mid: p.mid, conversation: p.turnChat)
        return .status
      }
      // Said again, as KOS did not hear that they are back: they are in the box, or the owner has moved them on.
      if let back = p.back, !model.firstBack(back) { return .status }
      // Not known here any more, as after a relaunch: what KOS says of them is all there is.
      let unknown = p.back != nil && p.gone != true && !model.knows(p.mid ?? p.said)
      var story = p.story
      if let more = p.more {
        // A piece of a story this window does not have says nothing here: the next comes whole.
        guard let whole = model.pieced(p.mid ?? p.said, keep: p.keep ?? 0, more: more) else { return .status }
        story = .some(whole)
      }
      model.status(
        taken: p.taken ?? false, story: story, from: p.from, error: p.error, said: p.said, mid: p.mid, conversation: p.turnChat,
        waiting: p.waiting.flatMap { ChatModel.Wait(rawValue: $0.rawValue) }, held: p.held ?? false, command: p.command, unread: p.unread ?? (unknown ? p.said : nil), gone: p.gone ?? false, back: p.back != nil,
        since: p.since.map { Date(timeIntervalSince1970: $0 / 1000) })
      return .status
    case .ask:
      let p = try call.params(ChatAsk.self)
      model.ask(ask(p.approval, chat: p.chat))
    case .settled:
      let p = try call.params(ChatSettled.self)
      model.settled(p.approval, p.outcome)
    case .standing:
      let p = try call.params(ChatStandings.self)
      model.stand(p.asked, p.standings)
      return .status
    case .unqueued:
      let p = try call.params(ChatUnqueued.self)
      model.unqueued(p.mid, in: p.chat, taken: p.taken, words: p.text)
      return .status
    case .chats:
      let p = try call.params(ChatChats.self)
      model.chats(p.chats.map { .init(id: $0.id, title: $0.title, updated: Date(timeIntervalSince1970: $0.updatedAt / 1000), place: $0.place.map(place)) })
    case .models:
      let p = try call.params(ChatModels.self)
      model.models(.init(current: p.current, choices: p.choices, labels: p.labels, names: p.names), error: p.error)
    case .mentions:
      let p = try call.params(ChatMentions.self)
      model.mentions(p.mentions.map { .init(kind: $0.kind, id: $0.id, label: $0.label, hint: $0.hint) }, for: p.q)
    }
    return .other
  }

  /// An approval as KOS sends it, as the model holds it: in `chat.ask`, and in a phone's glance.
  public static func ask(_ a: ChatApproval, chat: String?) -> ChatModel.Ask {
    .init(
      id: a.id, tool: a.tool, summary: a.summary, title: a.title, args: a.args, mechanics: a.mechanics, steps: a.steps, said: a.said, place: a.place,
      tooLong: a.tooLong ?? false, risk: a.risk, why: a.why, reason: a.reason, notice: a.notice, warns: a.warns ?? false, detail: a.detail, always: a.always, alwaysTip: a.alwaysTip,
      alwaysNote: a.alwaysNote, asker: a.asker,
      expires: a.expiresAt.map { Date(timeIntervalSince1970: $0 / 1000) }, chat: chat, secret: a.secret, detached: a.detached, after: a.after, whole: a.whole, must: a.must, keyApproves: a.barred == .no, blocks: a.blocks ?? [], refused: a.refused)
  }

  /// One entry of the chat as KOS sends it, as a window draws it; one of a role this app does not know is left out.
  public static func line(_ m: ChatMessage) -> ChatModel.Line? {
    switch m.role {
    case "you": return .you(m.text ?? "", files: m.files ?? [], quote: m.quote.map { .init(text: $0.text, from: $0.from) })
    case "kos": return m.text.map { .kos($0) }
    case "note": return m.text.map { .note($0) }
    case "steps": return .steps((m.steps ?? []).map(TurnStep.init(kept:)))
    default: return nil
    }
  }

  /// Where a chat or an artifact lives, as KOS says it.
  public static func place(_ p: ChatPlace) -> ChatModel.Place {
    switch p.kind {
    case "project": return .project(p.name ?? "A project")
    case "blob": return .blob(p.name ?? "A blob")
    default: return .kos
    }
  }
}
