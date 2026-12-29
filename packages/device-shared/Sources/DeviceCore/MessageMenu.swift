import Foundation

/// What may be done with a message, the same words in the same order on every surface: one table here and one in
/// TypeScript (`chatpieces.ts`), both held to `packages/shared/fixtures/chatpieces.json`, which is the contract.
public enum MessageMenu {
  /// `last`: the owner's newest, answered or not. `earlier`: one with another of theirs after it. `working`: any of
  /// theirs while the chat is at work. `queued` and `unsent` as `MessageSaid.State` has them. `kos`: a reply.
  public enum State: String, CaseIterable, Codable, Sendable { case last, earlier, working, queued, unsent, kos }

  public enum Entry: String, Codable, Hashable, Sendable {
    case copy, select, edit, editNew, retry, undo, drop

    public var word: String {
      switch self {
      case .copy: Words.copy
      case .select: Words.select
      case .edit: Words.edit
      case .editNew: Words.editNew
      case .retry: Words.retry
      case .undo: Words.undo
      case .drop: Words.drop
      }
    }
  }

  public enum Words {
    public static let copy = "Copy"
    public static let select = "Select text"
    public static let edit = "Edit"
    public static let editNew = "Edit in new chat"
    public static let retry = "Retry"
    public static let undo = "Undo changes…"
    public static let drop = "Drop"
    /// At the head of the box while a message is edited, and where it goes to a new chat; then its ×, to VoiceOver.
    public static let editing = "Editing"
    public static let editingNew = "Editing in a new chat"
    public static let cancel = "Stop editing"
    /// The ⋯ beside a message, and Copy once pressed.
    public static let more = "More"
    public static let copied = "Copied"
  }

  /// Points at the standard text size.
  public enum Look {
    /// How long a finger holds, in milliseconds.
    public static let hold = 500.0
    /// Under the owner's words, whatever follows.
    public static let after = 12.0
    /// How faint what sending an edit replaces is.
    public static let replaced = 0.4

    /// The ⋯ beside a message: its press, its gap to the bubble, and to the time beside it.
    public enum Mark {
      public static let size = 26.0
      public static let gap = 6.0
      public static let time = 8.0
    }

    /// The strip under a reply where its mark and time hang, which takes no room.
    public enum Under {
      public static let height = 20.0
      public static let inset = -6.0
    }
  }

  /// What the menu holds, in order. Copy alone, under a pointer, is a button that copies and no menu. `finger`: opened
  /// by a hold, which selects no words, so the menu does. `own`: the words may be said again. `changed`: the reply's
  /// turn changed something, and this surface has the sheet to put it back. `wordless`: files alone, with no words to take.
  public static func entries(_ state: State, finger: Bool, own: Bool, changed: Bool = false, wordless: Bool = false) -> [Entry] {
    let all: [Entry] =
      switch state {
      case .last, .unsent: [.copy, .edit, .retry]
      case .earlier: [.copy, .editNew]
      case .working: [.copy]
      case .queued: [.copy, .edit, .drop]
      case .kos: [.copy, .undo]
      }
    let held = all.filter { $0 == .copy ? !wordless : ($0 == .undo ? changed : own || state == .unsent) }
    return finger ? held.flatMap { $0 == .copy ? [.copy, .select] : [$0] } : held
  }

  /// Which of the owner's sent messages one is. `busy`: KOS would refuse to take the chat back now.
  public static func state(later: Bool, busy: Bool) -> State { busy ? .working : later ? .earlier : .last }
}
