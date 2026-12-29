import Foundation

/// Which controls a chat's box shows, on every surface: one function here and one in TypeScript (`composerbox.ts`),
/// both held to `packages/shared/fixtures/composer.json`, which is the contract. The box itself is each app's to draw.
public enum ComposerBox {
  /// What there is to send.
  public enum Words: String, CaseIterable, Codable, Sendable {
    case none
    /// In the box by the owner's hand; a file counts.
    case typed
    /// Being heard now.
    case hearing
    /// Heard words left in the box.
    case heard
    /// Heard words there that the owner has typed on.
    case edited
  }

  /// The microphone: none on this surface, closed, open for one thing said, open until ended, or open and muted.
  public enum Mic: String, CaseIterable, Codable, Sendable { case none, off, dictating, handsfree, muted }

  /// `narrow` is a row the full chip has no room in; `phone` a box that is one line until there is something to send,
  /// `tight` such a box whose line has no room for Auto's time.
  public enum Width: String, CaseIterable, Codable, Sendable { case wide, narrow, phone, tight }

  public enum Control: String, Codable, Sendable {
    case plus
    /// The one menu's own: the model and the mode, the mode alone, Auto's time on a phone's one line, and Auto's sign
    /// alone, while the microphone is open and on a tight line.
    case chip, mode, time, bolt
    /// Ends the listening.
    case cross
    /// Signs, not controls.
    case bars, muted
    /// Hands-free.
    case `repeat`
    case stop, send, mic
    /// The microphone while hands-free, on and off.
    case mute, unmute

    var sign: Bool { self == .bars || self == .muted }
    /// The one chip, however much of it is drawn: a press on any of them opens the same menu.
    var chips: Bool { [.chip, .mode, .time, .bolt].contains(self) }
  }

  public struct State: Hashable, Sendable {
    public var words: Words
    /// A turn, or a session, that can be stopped.
    public var working: Bool
    public var mic: Mic
    public var auto: Bool
    public var width: Width

    public init(words: Words = .none, working: Bool = false, mic: Mic = .off, auto: Bool = false, width: Width = .wide) {
      self.words = words
      self.working = working
      self.mic = mic
      self.auto = auto
      self.width = width
    }
  }

  public struct Row: Equatable, Sendable {
    /// One line has the field between left and right; two has it over them.
    public let lines: Int
    public let left: [Control]
    /// The last is the main button.
    public let right: [Control]
    /// The wave at the end of the first line: the words in the box were heard.
    public let mark: Bool

    public init(lines: Int, left: [Control], right: [Control], mark: Bool) {
      self.lines = lines
      self.left = left
      self.right = right
      self.mark = mark
    }

    /// The controls standing where another stood in `was`, so a second press meant for that one is not theirs. Places
    /// are counted from the row's outer ends, which do not move. One come into an empty place is not among them:
    /// nobody was pressing there, and a Stop is never swallowed for it.
    public func newcomers(since was: Row) -> [Control] {
      func taken(_ before: [Control], _ after: [Control]) -> [Control] {
        zip(before, after).compactMap { stood, stands in stood == stands || (stood.chips && stands.chips) || stood.sign || stands.sign ? nil : stands }
      }
      return taken(was.left, left) + taken(was.right.reversed(), right.reversed())
    }
  }

  public static func row(_ state: State) -> Row {
    let closed = state.mic == .off || state.mic == .none
    let one = (state.width == .phone || state.width == .tight) && state.words == .none && closed
    let left: [Control] =
      closed ? [.plus] + chip(state, one: one) : [.cross] + (state.auto ? [.bolt] : []) + [state.mic == .muted ? .muted : .bars]
    let first: [Control] = state.mic == .dictating ? [.repeat] : state.words == .heard && !closed ? [.send] : []
    let right: [Control] = first + (state.working ? [.stop] : []) + [main(state)]
    return Row(lines: one ? 1 : 2, left: left, right: right, mark: state.words == .heard || state.words == .edited)
  }

  private static func chip(_ state: State, one: Bool) -> [Control] {
    if one { return state.auto ? [state.width == .tight ? .bolt : .time] : [] }
    return [state.width == .narrow || state.width == .tight ? .mode : .chip]
  }

  /// Hands-free, muted or not, the button is the microphone's until the owner types: words it heard go by themselves,
  /// and do not take it.
  private static func main(_ state: State) -> Control {
    if state.words == .typed || state.words == .edited || (state.words == .heard && state.mic == .off) { return .send }
    switch state.mic {
    case .none, .dictating: return .send
    case .off: return .mic
    case .handsfree: return .mute
    case .muted: return .unmute
    }
  }
}
