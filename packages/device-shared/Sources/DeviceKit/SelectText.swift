import DeviceCore
import SwiftUI

/// A message's words to select from: the hold on a message is its menu's, so they are selected here.
struct SelectText: View {
  let words: String
  @Environment(\.dismiss) private var dismiss

  var body: some View {
    VStack(spacing: 0) {
      HStack {
        Text(MessageMenu.Words.select).font(.kos(.title, .semibold)).foregroundStyle(Theme.text).accessibilityAddTraits(.isHeader)
        Spacer()
        Button("Done") { dismiss() }.buttonStyle(.plain).font(.kos(.body, .semibold)).foregroundStyle(Theme.accent)
          .frame(minHeight: RoundFace.reach).contentShape(Rectangle())
      }
      .padding(.horizontal, Theme.gutter)
      .padding(.top, 12)
      Hairline()
      SelectableWords(words: ChatBlock.plain(words))
    }
    .background(Theme.panel)
    .presentationDetents([.medium, .large])
    .presentationDragIndicator(.visible)
  }
}

#if os(iOS)
  import UIKit

  /// The system's own text view: SwiftUI's selects all of a text or nothing under a finger.
  private struct SelectableWords: UIViewRepresentable {
    let words: String

    func makeUIView(context: Context) -> UITextView {
      let view = UITextView()
      view.isEditable = false
      view.backgroundColor = .clear
      view.textContainerInset = UIEdgeInsets(top: 12, left: Theme.gutter, bottom: 24, right: Theme.gutter)
      view.textContainer.lineFragmentPadding = 0
      return view
    }

    func updateUIView(_ view: UITextView, context: Context) {
      if view.text != words { view.text = words }
      view.font = .systemFont(ofSize: KOSType.body.scaled)
      view.textColor = UIColor(Theme.text)
    }
  }
#else
  private struct SelectableWords: View {
    let words: String

    var body: some View {
      ScrollView {
        Text(words).font(.kos(.body)).foregroundStyle(Theme.text).textSelection(.enabled)
          .frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, Theme.gutter).padding(.vertical, 12)
      }
    }
  }
#endif

extension ChatBlock {
  /// Words as they read, with no marks: what is selected from them is as the thread shows it.
  static func plain(_ text: String) -> String { blocks(text).map { $0.plain }.joined(separator: "\n\n") }

  private var plain: String {
    // The slivers at the ends of a code chip are drawn, not said.
    let inline = { (text: String) in
      let words = chatInline(text)
      return words.runs.filter { $0.swiftUI.backgroundColor == nil || words[$0.range].characters.elementsEqual("\u{2009}") == false }.map { String(words[$0.range].characters) }.joined()
    }
    switch self {
    case .paragraph(let text), .heading(_, let text), .small(let text), .quote(let text): return inline(text)
    case .code(let code): return code
    case .list(let ordered, let start, let items):
      return items.enumerated().map { at, item in
        let words = item.map(\.plain).joined(separator: "\n").split(separator: "\n", omittingEmptySubsequences: false).joined(separator: "\n   ")
        return "\(ordered ? "\(start + at)." : "•") \(words)"
      }.joined(separator: "\n")
    case .table(let head, _, let rows): return ([head] + rows).map { $0.map(inline).joined(separator: "\t") }.joined(separator: "\n")
    case .block(let block, _): return (block.fields.map { "\($0.key): \($0.value)" } + [block.body]).filter { !$0.isEmpty }.joined(separator: "\n")
    }
  }
}
