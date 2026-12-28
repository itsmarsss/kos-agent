import DeviceCore
import SwiftUI

/// Pairing, as KOS for Chrome asks for it: the KOS's address and its code, or the pairing link pasted whole, which
/// fills both in; this Mac's name beside the code. `again` is a KOS paired already and paired anew in its own card.
struct PairForm: View {
  @ObservedObject var model: HomeModel
  var again: KOSEntry?

  private var words: PairWords { again.map { .again($0.host) } ?? (model.kos.isEmpty ? .first : .another) }

  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      Text(words.title).font(.kos(.dense, .semibold)).foregroundStyle(Theme.text)
      HStack(alignment: .firstTextBaseline, spacing: 6) {
        // The kit's .hint: the muted grey at the base size.
        Text(words.hint).font(.kos(.dense)).foregroundStyle(Theme.muted).fixedSize(horizontal: false, vertical: true)
        if let page = model.devicesPage {
          Spacer(minLength: 4)
          KOSLink("Devices", to: page)
        }
      }
      KOSField("KOS address or pairing link", placeholder: "https://kos.example.ts.net", text: $model.address, mono: true)
        .disabled(model.lockedTo != nil)
      HStack(alignment: .top, spacing: 10) {
        KOSField("Code", placeholder: "K7QX-M2PA", text: $model.code, mono: true).frame(width: 140)
        KOSField("This Mac's name in KOS", placeholder: "MacBook", text: $model.name)
      }
      HStack(spacing: 8) {
        if model.busy { ProgressView().controlSize(.small) }
        Text(model.note)
          .font(.kos(.small))
          .foregroundStyle(model.noteFailed ? Theme.danger : Theme.muted)
          .fixedSize(horizontal: false, vertical: true)
        Spacer(minLength: 8)
        if !model.kos.isEmpty {
          Button("Cancel", action: model.endPairing).buttonStyle(KOSButtonStyle(.ghost))
        }
        Button("Pair", action: model.actions.pair)
          .buttonStyle(KOSButtonStyle(.primary))
          .keyboardShortcut(.defaultAction)
          .disabled(model.busy || model.address.isEmpty || model.code.isEmpty)
      }
    }
  }
}
