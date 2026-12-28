import DeviceCore
import DeviceKit
import Foundation

/// A KOS's card and the settings in words, KOS for Chrome's (linkwords.ts, popup.tsx): both are held to
/// packages/shared/fixtures/devicecard.json.

/// What the owner presses to put a line right, by its button's words.
enum Cure: String, CaseIterable {
  case pairAgain = "Pair again"
  case changeAddress = "Change address"
  case connect = "Connect"
  case tryNow = "Try now"
}

/// A line in words: one for the pill, its tone, and, where the word does not say it all, why, with the one button for it.
struct LinkWords: Equatable {
  let word: String
  let tone: Pill.Tone
  var why: String?
  /// None where only another build is the cure.
  var cure: Cure?
  /// What the line itself said, for the pointer.
  var help: String?

  init(_ link: LinkState, host: String) {
    (word, tone, why, cure) = Self.row(link, host)
    if case .offline(let said) = link { help = said } else { help = why }
  }

  private static func row(_ link: LinkState, _ host: String) -> (String, Pill.Tone, String?, Cure?) {
    switch link {
    case .connected: ("Connected", .ok, nil, nil)
    case .connecting: ("Connecting", .accent, nil, nil)
    case .offline: ("Can't reach KOS", .warn, "No answer. Trying again.", .tryNow)
    case .notThere: ("Wrong address", .warn, "\(host) answers, but KOS is not there.", .changeAddress)
    case .untrusted: ("Not KOS", .danger, "Not the KOS you paired with. Nothing it says is acted on.", .pairAgain)
    case .addressRefused: ("Refused", .danger, "Its saved address is not allowed.", .pairAgain)
    case .removed: ("Not paired", .danger, "KOS removed this Mac.", .pairAgain)
    case .replaced: ("Elsewhere", .warn, "Another copy of KOS for Mac took the line.", .tryNow)
    case .outdated: ("Update", .warn, "KOS speaks a newer protocol. Update KOS for Mac.", nil)
    case .disconnected: ("Disconnected", .muted, "KOS can't reach this Mac.", .connect)
    }
  }
}

extension LinkState {
  /// On, or on its way: nothing to put right.
  var well: Bool { self == .connected || self == .connecting }
}

extension KOSEntry {
  /// Who decides this KOS's sessions here: the card's line under the KOS.
  var asks: String { askFirst ? "Asks first" : "Its approvals decide" }
}

/// What a KOS's menu does. Connect and Disconnect are two, so what a press does is what it was labelled.
enum CardAction: String, CaseIterable {
  case ask = "Ask before each session"
  case dashboard = "Dashboard"
  case address = "Change address"
  case connect = "Connect"
  case disconnect = "Disconnect"
  case unpair = "Unpair"

  static func menu(_ entry: KOSEntry) -> [MenuOption<CardAction>] {
    allCases.filter { $0 != (entry.link == .disconnected ? .disconnect : .connect) && ($0 != .dashboard || entry.dashboard != nil) }
      .map { MenuOption($0, $0.rawValue, danger: $0 == .unpair, divided: $0 == .unpair || $0 == .dashboard) }
  }
}

/// A question asked in the card, before something is turned off or let go.
struct ConfirmWords: Equatable {
  let words: String
  let keep: String
  let go: String

  static let stopAsking = ConfirmWords(
    words: "Sessions from this KOS start without asking here. Its approvals decide.", keep: "Keep asking", go: "Stop asking")
  static func unpair(_ host: String) -> ConfirmWords {
    ConfirmWords(words: "\(host) forgets this Mac. Reaching it again takes a new code.", keep: "Cancel", go: "Unpair")
  }
}

/// The pairing form's title and where its link comes from.
struct PairWords: Equatable {
  let title: String
  let hint: String

  static let first = PairWords(title: "Pair with your KOS", hint: "From KOS: Settings, Devices, Add a device. Paste its link here.")
  static let another = PairWords(
    title: "Pair with another KOS", hint: "From that KOS: Settings, Devices, Add a device. Pairing one already here replaces it.")
  static func again(_ host: String) -> PairWords {
    PairWords(
      title: "Pair again with \(host)",
      hint: "From that KOS: Settings, Devices, Add a device. Paste its link or its code here; this pairing takes the old one's place.")
  }
}
