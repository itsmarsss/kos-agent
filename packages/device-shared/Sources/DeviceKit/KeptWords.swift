import DeviceCore
import Foundation

/// The owner's words that KOS may not have, kept on this device until they are sent or cleared: a message from Send until
/// KOS answers for it, and a box with words given back in it. An app closed or killed has them again. What may hold a
/// secret is never written, and nothing stays past a week.
struct KeptWords: Codable, Equatable {
  /// A message on its way, by its id, and the place of the chat it is for.
  struct Message: Codable, Equatable {
    let place: String
    let id: String
    let words: String
    let mark: HeardMark?
    let edited: Bool
    /// When it was sent.
    let at: Date
    /// Files went with it, which are not kept.
    let files: Bool
    /// The owner took it back as it waited: KOS having dropped it, they are theirs.
    var takenBack: Bool?
    /// What it was said about.
    var quote: Quote?
  }

  struct Box: Codable, Equatable {
    let place: String
    let words: String
    let mark: HeardMark?
    let typed: Bool
    /// When its words last changed.
    let at: Date
    var quote: Quote?
  }

  var messages: [Message] = []
  var boxes: [Box] = []

  /// How long words are kept, and the most of them, the newest first.
  static let keptFor: TimeInterval = 7 * 24 * 60 * 60
  static let mostMessages = 50
  static let mostBoxes = 20
  static let mostCharacters = 200_000

  /// As it may be written `now`: a box that ends in what may be the start of a secret is not there at all, nor as it was
  /// before that.
  func written(now: Date) -> KeptWords {
    var characters = Self.mostCharacters
    func newest<T>(_ all: [T], _ most: Int, _ at: (T) -> Date, _ size: (T) -> Int) -> [T] {
      let recent = all.filter { now.timeIntervalSince(at($0)) < Self.keptFor }.sorted { at($0) > at($1) }.prefix(most)
      // One that does not fit is left out alone.
      return recent.filter { one in
        let size = size(one)
        guard size <= characters else { return false }
        characters -= size
        return true
      }.reversed()
    }
    func blank(_ words: String) -> Bool { words.allSatisfy(\.isWhitespace) }
    // What words were said about may hold one too, and is then left out alone.
    func quotable(_ quote: Quote?) -> Quote? { quote.flatMap { SecretWords.mayKeep($0.text) && SecretWords.mayKeep($0.from) ? $0 : nil } }
    let messages = messages.filter { ($0.files || !blank($0.words)) && SecretWords.mayKeep($0.words) }.map { one in
      var one = one
      one.quote = quotable(one.quote)
      return one
    }
    let boxes = boxes.filter { !blank($0.words) && SecretWords.mayKeep($0.words) && !SecretWords.mayBegin($0.words) }.map { one in
      var one = one
      one.quote = quotable(one.quote)
      return one
    }
    return KeptWords(
      messages: newest(messages, Self.mostMessages, \.at) { $0.words.count + ($0.quote?.text.count ?? 0) }, boxes: newest(boxes, Self.mostBoxes, \.at) { $0.words.count + ($0.quote?.text.count ?? 0) })
  }
}

/// Where an app keeps them.
public struct WordStore {
  /// Throws where they are there and cannot be read yet, as on a locked iPhone.
  let read: () throws -> Data?
  let write: (Data?) throws -> Void

  public init(read: @escaping () throws -> Data?, write: @escaping (Data?) throws -> Void) {
    self.read = read
    self.write = write
  }

  /// A file of this app's own, in a folder no backup takes and no other user of the computer reads. On an iPhone it is
  /// readable only while that is unlocked.
  public static func file(in folder: URL = home) -> WordStore {
    let file = folder.appendingPathComponent("words.json")
    return WordStore(
      read: {
        do { return try Data(contentsOf: file) } catch CocoaError.fileReadNoSuchFile { return nil }
      },
      write: { data in
        guard let data else {
          do { try FileManager.default.removeItem(at: file) } catch CocoaError.fileNoSuchFile {}
          return
        }
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        var folder = folder, alone = URLResourceValues()
        alone.isExcludedFromBackup = true
        try folder.setResourceValues(alone)
        #if os(iOS)
        // Not complete protection: words given back while the phone is locked are written then.
        try data.write(to: file, options: [.atomic, .completeFileProtectionUnlessOpen])
        #else
        try data.write(to: file, options: .atomic)
        #endif
      })
  }

  /// This app's folder for them.
  public static var home: URL {
    URL.applicationSupportDirectory.appendingPathComponent(Bundle.main.bundleIdentifier ?? "KOS", isDirectory: true).appendingPathComponent("unsent", isDirectory: true)
  }

  /// In memory, for tests and previews.
  public static func memory() -> WordStore {
    var kept: Data?
    return WordStore(read: { kept }, write: { kept = $0 })
  }
}
