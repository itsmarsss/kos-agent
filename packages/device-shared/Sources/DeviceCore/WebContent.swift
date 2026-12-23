import Foundation

/// Whether an app is showing web pages: something under it is a web area. Read from what the app shows, never from
/// a list of browsers, so any app that draws pages counts and one that draws none does not.
public enum WebContent {
  /// How much of an app is looked through before it is said to show none.
  public static let nodes = 600
  public static let depth = 14

  public static func shows<Access: TreeAccess>(under root: Access.Element, _ access: Access) -> Bool {
    var queue: [(Access.Element, Int)] = [(root, 0)]
    var seen = 0
    while !queue.isEmpty, seen < nodes {
      let (element, level) = queue.removeFirst()
      seen += 1
      if access.facts(of: element)?.role == PagePlace.webArea { return true }
      if level < depth { queue.append(contentsOf: access.children(of: element).map { ($0, level + 1) }) }
    }
    return false
  }
}
