import DeviceCore
import DeviceKit
import PhoneCore
import SwiftUI

/// The Chat tab: the header every surface has (`ChatHeadBar`), its name
/// opening the chats; the thread, its steps folded; and the voice-first box at the foot, over the
/// tabs. The glance grew into the overview, and the settings went to More.
public struct ChatScreen: View {
  @ObservedObject private var phone: Phone
  @ObservedObject private var chat: ChatModel
  @State private var sheet: Sheet?
  /// Counts the presses on what waits with no card here: the thread goes to its end at each.
  @State private var toWaiting = 0
  /// The asks already seen, so a new one brings its sheet up by itself once.
  @State private var seenAsks: Set<String> = []
  /// An artifact picked in the chats sheet, opened once the sheet has gone.
  @State private var reading: ArtifactItem?
  @Environment(\.accessibilityReduceMotion) private var still
  @Environment(\.colorScheme) private var scheme
  @Environment(\.showTab) private var showTab

  enum Sheet: String, Identifiable {
    case ask, chats, address
    var id: String { rawValue }
  }

  public init(phone: Phone) {
    self.phone = phone
    chat = phone.chat
  }

  public var body: some View {
    PageFrame {
      ChatHeadBar(chat, open: sheet == .chats, rows: ChatHead.Look.tap, chats: { open(.chats) }, waiting: { if chat.asks.isEmpty { toWaiting += 1 } else { open(.ask) } }) {
        SpeakerOff(reader: phone.reader, voice: phone.voice)
        ChatHeadButton(symbol: "square.and.pencil", label: ChatHead.Words.newChat) { chat.say("/new") }.disabled(!chat.usable)
      }
    } content: {
      VStack(spacing: 0) {
        if let line = LineBanner.words(chat, at: phone.paired?.shownAddress) {
          LineBanner(
            words: line,
            mend: LineBanner.pairs(chat.link) ? ("Pair again", { phone.pairing.pairAgain() })
              : chat.link == .notThere ? ("Change address", { open(.address) }) : nil)
          .headsPage()
        }
        Thread(chat: chat, toEnd: toWaiting, review: { open(.ask) })
          // An artifact KOS names in its words opens here at a tap, to read.
          .environment(\.chatOpensArtifacts, true)
          .environment(\.openURL, OpenURLAction { url in
            guard let id = ArtifactLink.id(url) else { return .systemAction }
            phone.artifacts.open(id, dark: scheme == .dark)
            return .handled
          })
        // Under the thread, not over its foot: as the box grows the thread's window shrinks, and its end stays in sight.
        Composer(chat: chat, voice: phone.voice, tray: phone.tray)
      }
    }
    .menuCardHost()
    // The chat's words at the dashboard's size, as the Mac's window sets them.
    .font(.kos(.body))
    // The stack it is pushed in has the system's own ground, black or white, not the app's.
    .background(Theme.bg.ignoresSafeArea())
    .sheet(item: $sheet, onDismiss: openPicked) { which in
      sheetBody(which)
        .presentationBackground(Theme.panel)
        .presentationDragIndicator(.visible)
    }
    .onChange(of: chat.asks.map(\.id)) { _, ids in
      // An ask that arrives brings its sheet up, once: one tap from the owner decides it.
      let fresh = Set(ids).subtracting(seenAsks)
      seenAsks.formUnion(ids)
      if !fresh.isEmpty, sheet == nil { sheet = .ask }
      if ids.isEmpty, sheet == .ask { sheet = nil }
    }
  }

  private func open(_ which: Sheet) {
    if which == .chats {
      chat.list()
      phone.artifacts.list()
    }
    sheet = which
  }

  private func openPicked() {
    guard let item = reading else { return }
    reading = nil
    phone.artifacts.open(item.id, title: item.title, dark: scheme == .dark)
  }

  @ViewBuilder
  private func sheetBody(_ which: Sheet) -> some View {
    switch which {
    case .ask:
      ApprovalSheet(chat: chat) { sheet = nil }
        .presentationDetents([.medium, .large])
    case .address:
      AddressSheet(phone: phone) { sheet = nil }
    case .chats:
      ChatPicker(chat: chat, shelf: phone.artifacts) { id in
        sheet = nil
        if let id { chat.switchTo(id) } else { chat.say("/new") }
      } read: { item in
        reading = item
        sheet = nil
      } all: {
        sheet = nil
        showTab(.artifacts)
      }
      .presentationDetents([.medium, .large])
    }
  }
}

/// Replies are to be spoken, and are not while hands-free listens: it would hear them.
private struct SpeakerOff: View {
  @ObservedObject var reader: ReplyReader
  @ObservedObject var voice: VoiceModel

  var body: some View {
    if reader.on, voice.handsFree, !voice.muted {
      Image(systemName: "speaker.slash").font(.kos(.body, .medium)).foregroundStyle(Theme.muted).accessibilityLabel("Speak replies, off")
    }
  }
}

/// A round button in the header, 44 points to the thumb.
struct HeaderButton: View {
  let symbol: String
  let label: String
  var tint: Color = Theme.muted
  let action: () -> Void
  @Environment(\.isEnabled) private var enabled

  var body: some View {
    Button(action: action) {
      Image(systemName: symbol)
        .font(.kos(.title, .medium))
        .foregroundStyle(enabled ? tint : Theme.faint)
        .frame(width: 44, height: 44)
        .contentShape(Circle())
    }
    .buttonStyle(.plain)
    .accessibilityLabel(label)
  }
}

/// What the owner is to do about a KOS that answers and cannot be talked to, in a line under the header; the header says the rest.
struct LineBanner: View {
  let words: String
  /// What mends it, when the owner can.
  var mend: (words: String, act: () -> Void)?

  static func pairs(_ link: LinkState?) -> Bool { link == .untrusted || link == .addressRefused || link == .removed }

  static func words(_ chat: ChatModel, at address: String?) -> String? {
    if chat.silent { return "This KOS cannot talk to phones yet. Update KOS and restart it." }
    switch chat.link {
    case .notThere: return "\(address ?? "Something") answers, but KOS is not there."
    case .untrusted: return "Something answered that is not your KOS. Nothing was sent to it."
    case .addressRefused: return "The saved address is not allowed."
    case .removed: return "KOS removed this iPhone."
    case .replaced: return "Another copy of this app took the line."
    case .outdated: return "KOS speaks another version of the device protocol. Update this app or KOS."
    case .connected, .connecting, .offline, .disconnected, nil: return nil
    }
  }

  var body: some View {
    HStack(spacing: 8) {
      Dot(Theme.warn)
      Text(words).font(.kos(.detail)).foregroundStyle(Theme.muted).fixedSize(horizontal: false, vertical: true)
      Spacer(minLength: 0)
      if let mend {
        Button(mend.words, action: mend.act).buttonStyle(KOSButtonStyle(.secondary, small: true))
          // A finger's height, none of it drawn.
          .padding(.vertical, 10).contentShape(Rectangle()).padding(.vertical, -10)
      }
    }
    .padding(.horizontal, 16)
    .padding(.vertical, 8)
    .background(Theme.panel)
    .accessibilityElement(children: mend == nil ? .combine : .contain)
  }
}

/// Where KOS is now, typed by the owner: the same pairing, once the KOS there proves itself.
struct AddressSheet: View {
  let phone: Phone
  let done: () -> Void

  var body: some View {
    VStack(alignment: .leading, spacing: 16) {
      Text("KOS address").font(.kos(.title, .semibold)).accessibilityAddTraits(.isHeader)
      ChangeAddress(phone.paired?.address ?? "", labelled: false, large: true, cancel: done) { text in
        let refused = await phone.changeAddress(text)
        if refused == nil { done() }
        return refused
      }
      .autocorrectionDisabled()
      #if os(iOS)
      .textInputAutocapitalization(.never)
      .keyboardType(.URL)
      #endif
    }
    .padding(20)
    .padding(.top, 4)
    .frame(maxHeight: .infinity, alignment: .top)
    .presentationDetents([.height(220)])
  }
}
