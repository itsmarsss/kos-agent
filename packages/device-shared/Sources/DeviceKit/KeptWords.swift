import DeviceCore
import Foundation

/// The owner's words that KOS may not have, kept on this device until they are sent or cleared: a message from Send until
/// KOS answers for it, and a box with words given back in it. An app closed or killed has them again. What looks like a
/// secret is never written.
struct KeptWords: Codable, Equatable {
  /// A message on its way, by its id, and the place of the chat it is for. Its files are not kept.
  struct Message: Codable, Equatable {
    let place: String
    let id: String
    let words: String
    let mark: HeardMark?
    let edited: Bool
  }

  struct Box: Codable, Equatable {
    let place: String
    let words: String
    let mark: HeardMark?
    let typed: Bool
  }

  var messages: [Message] = []
  var boxes: [Box] = []

  /// As it may be written.
  var written: KeptWords {
    let may = { (words: String) in !words.allSatisfy(\.isWhitespace) && !SecretWords.any(in: words) }
    return KeptWords(messages: messages.filter { may($0.words) }, boxes: boxes.filter { may($0.words) })
  }
}

/// Where an app keeps them: its own defaults.
public struct WordStore {
  public static let key = "unsentWords"
  let read: () -> Data?
  let write: (Data?) -> Void

  public init(read: @escaping () -> Data?, write: @escaping (Data?) -> Void) {
    self.read = read
    self.write = write
  }
}
