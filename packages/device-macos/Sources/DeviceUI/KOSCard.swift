import DeviceCore
import SwiftUI

/// What a KOS's card has open under its line, one at a time. Pairing it again is the model's, whose form it is.
enum CardOpen {
  case stopAsking, unpair, pair, address
}

/// A KOS on a line, where it stands and what may be done with it at the right; under it why it is not connected and
/// the one thing that puts that right, or what the owner chose to do. KOS for Chrome's KosCard.
struct KOSCard: View {
  @ObservedObject var model: HomeModel
  let entry: KOSEntry
  @Binding var open: CardOpen?
  @Binding var menu: Bool
  @Environment(\.openURL) private var openURL

  private var words: LinkWords { LinkWords(entry.link, host: entry.host) }

  var body: some View {
    Card {
      HStack(spacing: 12) {
        Tile("server.rack", tint: words.tone.colour)
        RowText(entry.host, entry.asks, titleLines: 1, cut: .middle)
        Spacer(minLength: 0)
        Pill(words.word, tone: words.tone, dot: true).id(words.word).transition(.opacity)
        IconButton(symbol: "ellipsis", label: Self.actions(entry.host), help: "More", lit: menu) { menu.toggle() }
          .actions(Self.actions(entry.host), isOpen: $menu, head: "As \(entry.deviceName)", options: CardAction.menu(entry), on: entry.askFirst ? .ask : nil, choose: act)
          .padding(.leading, -4)
          .padding(.trailing, -6)
      }
      if let why = words.why, !entry.link.well, open != .pair, open != .address {
        reason(why).transition(HomeView.inPlace)
      }
      switch open {
      case .stopAsking:
        ask(.stopAsking) { model.actions.setAskFirst(entry.id, false) }
      case .unpair:
        ask(.unpair(entry.host), .danger) { model.actions.unpair(entry.id) }
      case .pair:
        PairForm(model: model, again: entry).padding(.top, 2).id(HomeView.pairingForm).transition(HomeView.inPlace)
      case .address:
        ChangeAddress(entry.dashboard?.absoluteString ?? entry.host, cancel: { open = nil }) { text in
          let refused = await model.actions.changeAddress(entry.id, text)
          if refused == nil { open = nil }
          return refused
        }
        .padding(.top, 2)
        .transition(HomeView.inPlace)
      case nil:
        EmptyView()
      }
    }
    .clipped()
  }

  static func actions(_ host: String) -> String { "\(host)'s actions" }

  /// The menu may have stood open while the KOS changed under it: what is done is what the line said, on the KOS as it is now.
  private func act(_ action: CardAction) {
    guard let now = model.kos.first(where: { $0.id == entry.id }) else { return }
    switch action {
    case .ask: if now.askFirst { open = .stopAsking } else { model.actions.setAskFirst(now.id, true) }
    case .dashboard: if let dashboard = now.dashboard { openURL(dashboard) }
    case .address: open = .address
    case .connect: model.actions.connect(now.id)
    case .disconnect: model.actions.disconnect(now.id)
    case .unpair: open = .unpair
    }
  }

  private func reason(_ why: String) -> some View {
    HStack(spacing: 12) {
      Text(why).font(.kos(.detail)).foregroundStyle(Theme.muted).lineLimit(2).lineSpacing(1.5)
        .fixedSize(horizontal: false, vertical: true).help(words.help ?? why)
      Spacer(minLength: 0)
      if let cure = words.cure {
        Button(cure.rawValue) { put(right: cure) }
          .buttonStyle(KOSButtonStyle(cure == .tryNow ? .secondary : .primary, small: true))
          .fixedSize()
          .disabled(cure == .pairAgain && model.busy)
      }
    }
    .padding(.vertical, 9)
    .padding(.horizontal, 10)
    .frame(maxWidth: .infinity)
    .background(Theme.panel2.opacity(0.7), in: RoundedRectangle(cornerRadius: Theme.radiusSm, style: .continuous))
  }

  private func put(right cure: Cure) {
    switch cure {
    // Dialling again meets the same key, or none: a fresh pairing with that KOS is what mends it.
    case .pairAgain: open = .pair
    case .changeAddress: open = .address
    case .connect: model.actions.connect(entry.id)
    case .tryNow: model.actions.reconnect(entry.id)
    }
  }

  private func ask(_ question: ConfirmWords, _ kind: KOSButtonStyle.Kind = .primary, then act: @escaping () -> Void) -> some View {
    VStack(alignment: .leading, spacing: 8) {
      Text(question.words).font(.kos(.dense)).foregroundStyle(Theme.muted).fixedSize(horizontal: false, vertical: true)
      HStack(spacing: 8) {
        Spacer()
        Button(question.keep) { open = nil }.buttonStyle(KOSButtonStyle(.ghost, small: true))
        Button(question.go) {
          open = nil
          act()
        }
        .buttonStyle(KOSButtonStyle(kind, small: true))
      }
    }
    .padding(10)
    .frame(maxWidth: .infinity, alignment: .leading)
    .background(Theme.warn.opacity(0.08), in: RoundedRectangle(cornerRadius: Theme.radiusSm, style: .continuous))
    .transition(HomeView.inPlace)
  }
}
