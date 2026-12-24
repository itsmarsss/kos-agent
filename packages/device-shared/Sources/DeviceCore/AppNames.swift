import Foundation

/// An app there is on this Mac, running or installed: the name the Mac shows for it, and its bundle id.
public struct AppCandidate: Equatable, Hashable, Sendable {
  public let name: String
  public let bundle: String

  public init(name: String, bundle: String) {
    self.name = name
    self.bundle = bundle
  }
}

/// Which app a name means. Exact, never a guess: a bundle id, or the name as the Mac shows it, case aside. A name
/// two different apps answer to means neither, so KOS is told to say which rather than have one picked for it.
public enum AppNames {
  public enum Pick: Equatable, Sendable {
    case one(AppCandidate)
    case none
    case several
  }

  /// The longest name asked about.
  public static let limit = 200

  public static func pick(_ asked: String, from candidates: [AppCandidate]) -> Pick {
    let wanted = key(asked)
    guard !wanted.isEmpty, asked.count <= limit else { return .none }
    let byBundle = candidates.filter { !$0.bundle.isEmpty && $0.bundle.lowercased() == wanted }
    let matches = byBundle.isEmpty ? candidates.filter { key($0.name) == wanted } : byBundle
    // The same app found twice (running, and in Applications) is one app.
    var bundles: [String: AppCandidate] = [:]
    for match in matches where bundles[match.bundle.lowercased()] == nil { bundles[match.bundle.lowercased()] = match }
    switch bundles.count {
    case 0: return .none
    case 1: return .one(bundles.values.first!)
    default: return .several
    }
  }

  /// A name as it is compared: trimmed, lowercased, without the `.app` a file's name carries.
  static func key(_ name: String) -> String {
    let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    return trimmed.hasSuffix(".app") ? String(trimmed.dropLast(4)) : trimmed
  }
}
