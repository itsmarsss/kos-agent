import Foundation

/// A model's name as the chips say it, by the dashboard's rules (`packages/shared/src/chatmodel.ts`).
public enum ModelName {
  /// What KOS puts before the default's name in the list, which the list keeps and a chip has no need of.
  static let standard = "Default: "

  /// What answers, by its name alone.
  public static func plain(_ label: String) -> String {
    label.hasPrefix(standard) ? String(label.dropFirst(standard.count)) : label
  }

  /// The default's line in the list: "Default", and the name it has now beside it. Nil for any other.
  public static func standing(_ label: String) -> (line: String, now: String)? {
    label.hasPrefix(standard) ? (String(standard.dropLast(2)), plain(label)) : nil
  }

  /// A name without what it adds, where there is little room: its notes ("Opus 5 with 1M context" is "Opus 5"), or an
  /// id's date ("gpt-4o-2024-08-06" is "gpt-4o"). `briefModel`, word for word.
  public static func brief(_ name: String) -> String {
    func without(_ pattern: String, _ words: String) -> String {
      words.replacingOccurrences(of: pattern, with: "", options: [.regularExpression, .caseInsensitive])
    }
    let bare = without(#"\s+(?:with|·|-)\s.*$"#, without(#"\s*\(.*\)\s*$"#, name)).trimmingCharacters(in: .whitespaces)
    let named = bare.isEmpty ? name : bare
    if named.contains(where: \.isWhitespace) { return named }
    return without(#"-(?:\d{8}|\d{4}-\d{2}-\d{2})$"#, named)
  }
}
