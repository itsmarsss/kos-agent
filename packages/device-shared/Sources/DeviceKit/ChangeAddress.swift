import SwiftUI

/// The new address of a KOS already paired, typed by the owner: tried as they press Change, and kept only once the KOS
/// there proves it is the one paired with. `change` answers why it was not taken, or nil; Cancel, and leaving, cancel it.
public struct ChangeAddress: View {
  private let labelled: Bool
  private let large: Bool
  private let cancel: () -> Void
  private let change: (String) async -> String?
  @State private var address: String
  @State private var refused: String?
  @State private var trial: Task<Void, Never>?

  /// `refused`: said from the first, for a picture.
  public init(
    _ address: String, labelled: Bool = true, large: Bool = false, refused: String? = nil, cancel: @escaping () -> Void,
    change: @escaping (String) async -> String?
  ) {
    _address = State(initialValue: address)
    _refused = State(initialValue: refused)
    self.labelled = labelled
    self.large = large
    self.cancel = cancel
    self.change = change
  }

  private var trying: Bool { trial != nil }
  private var blank: Bool { address.allSatisfy(\.isWhitespace) }

  public var body: some View {
    VStack(alignment: .leading, spacing: 10) {
      KOSField(labelled ? "KOS address" : nil, placeholder: "https://kos.example.ts.net", text: $address, mono: true)
        .accessibilityLabel("KOS address")
        .onSubmit(submit)
        .onChange(of: address) { refused = nil }
      HStack(spacing: 8) {
        if trying { ProgressView().controlSize(.small) }
        if let refused {
          Text(refused).font(.kos(.small)).foregroundStyle(Theme.danger).fixedSize(horizontal: false, vertical: true)
        }
        Spacer(minLength: 8)
        Button("Cancel") {
          trial?.cancel()
          cancel()
        }
        .buttonStyle(KOSButtonStyle(.ghost, large: large))
        Button("Change", action: submit).buttonStyle(KOSButtonStyle(.primary, large: large)).disabled(trying || blank)
      }
    }
    .onDisappear { trial?.cancel() }
  }

  private func submit() {
    guard !trying, !blank else { return }
    refused = nil
    trial = Task {
      let why = await change(address)
      if !Task.isCancelled { refused = why }
      trial = nil
    }
  }
}
