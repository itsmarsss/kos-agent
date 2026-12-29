import Foundation

/// What became of a message the owner sent, said the same way on every surface: one function here and one in TypeScript
/// (`chatpieces.ts`), both held to `packages/shared/fixtures/chatpieces.json`, which is the contract.
public enum MessageSaid {
  /// `going`: on its way. `queued`: KOS has it, and it waits behind the turn that runs. `unsent`: KOS never had it,
  /// and it stands in the thread.
  public enum State: String, CaseIterable, Codable, Sendable { case going, queued, sent, unsent }

  public struct Row: Equatable, Sendable {
    /// The one word under the bubble; nil draws no line.
    public let word: String?
    public let dim: Bool
    /// Edit and Retry stand beside the word.
    public let again: Bool
  }

  public enum Words {
    public static let queued = "Queued"
    public static let unsent = "Not sent"
    public static let edit = "Edit"
    public static let retry = "Retry"
    /// Over the box whose words KOS had after all.
    public static let took = "KOS took that after all."
    /// Over the box where one that waited was to be taken back, and its turn had begun.
    public static let started = "KOS already started on this."
    /// Over the box where files went with its words: they are not kept once the app is closed.
    public static let files = "Not sent. Attach the files again"
  }

  /// Points at the standard text size.
  public enum Look {
    public static let size = 12.0
    public static let height = 16.0
    public static let gap = 4.0
    public static let tap = 44.0
    public static let dim = 0.6
  }

  /// The story KOS tells of words that wait behind a running turn, in a sentence apps from before drew as one.
  public static let queuedStory = "-# KOS is mid-turn and will take this in"

  /// What became of a turn in a chat not in sight, by its title.
  public static func of(chat title: String?, _ why: String) -> String { "\(title.flatMap { $0.isEmpty ? nil : $0 } ?? "A chat"): \(why)" }

  public static func row(_ state: State) -> Row {
    switch state {
    case .going, .sent: Row(word: nil, dim: false, again: false)
    case .queued: Row(word: Words.queued, dim: true, again: false)
    case .unsent: Row(word: Words.unsent, dim: false, again: true)
    }
  }
}
