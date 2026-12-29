/// The words given back that stand at the head of one box: in the order they were sent, ahead of what the owner typed
/// since. Each can be taken out again should KOS have had it after all, from a box nobody has touched since.
struct GivenBack {
  /// `n`: its place among the messages that went.
  private var given: [(n: Int, words: String)] = []
  /// The box as it was left with them: nothing is touched in it while it still reads so.
  private var text = ""

  enum Taken: Equatable {
    /// The box without them.
    case out(String)
    /// The box was touched since and has them still: they are the owner's.
    case inHand
    /// Sent from the box, or taken out of it, by the owner.
    case notThere
  }

  var isEmpty: Bool { given.isEmpty }

  func holds(_ n: Int) -> Bool { given.contains { $0.n == n } }

  /// One more given back, into the box that reads `now`: the box with it.
  mutating func put(_ words: String, _ n: Int, in now: String) -> String {
    let (standing, typed) = parts(of: now)
    return leave(standing + [(n, words)], [typed])
  }

  /// KOS had it, `now` being what the box reads.
  mutating func take(_ n: Int, from now: String) -> Taken {
    guard now == text else { return given.contains { $0.n == n && now.contains($0.words) } ? .inHand : .notThere }
    let (standing, typed) = parts(of: now)
    guard standing.contains(where: { $0.n == n }) else { return .notThere }
    return .out(leave(standing.filter { $0.n != n }, [typed]))
  }

  /// This box, reading `now`, and another in one: what was given back in either first, then what was typed in this one
  /// and in the other.
  mutating func join(_ now: String, _ other: GivenBack, _ text: String) -> String {
    guard !text.allSatisfy(\.isWhitespace) else { return now }
    guard !now.allSatisfy(\.isWhitespace) else {
      self = other
      return text
    }
    let mine = parts(of: now), theirs = other.parts(of: text)
    return leave(mine.given + theirs.given, [mine.typed, theirs.typed])
  }

  /// What the words in it are said about, ahead of them in the box that reads `now`: the box with it, its first words
  /// given back known by it from here on.
  mutating func lead(_ quoted: String, _ now: String) -> String {
    guard !quoted.isEmpty, !now.allSatisfy(\.isWhitespace) else { return now }
    let (standing, typed) = parts(of: now)
    guard let first = standing.first else { return "\(quoted)\(now)" }
    return leave([(first.n, "\(quoted)\(first.words)")] + standing.dropFirst(), [typed])
  }

  private mutating func leave(_ given: [(n: Int, words: String)], _ typed: [String]) -> String {
    self.given = given.sorted { $0.n < $1.n }
    text = (self.given.map(\.words) + typed.filter { !$0.allSatisfy(\.isWhitespace) }).joined(separator: "\n")
    return text
  }

  /// What of it stands at the head of the box still, untouched, and what follows.
  private func parts(of now: String) -> (given: [(n: Int, words: String)], typed: String) {
    var standing = given
    while !standing.isEmpty {
      let head = standing.map(\.words).joined(separator: "\n")
      if now == head { return (standing, "") }
      if now.hasPrefix("\(head)\n") { return (standing, String(now.dropFirst(head.count + 1))) }
      standing.removeLast()
    }
    return ([], now)
  }
}
