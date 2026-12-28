import DeviceCore
import DeviceKit
import PhoneCore
import SwiftUI

/// The phone's own chats, as the Mac window's switcher lists its own, each
/// under where it lives, edge to edge: with KOS at the root, in a project, or a blob's.
/// A new chat on top; the one shown marked. Under it, the few artifacts
/// changed last, to open and read: what KOS made is one tap from the chat
/// it was asked in, and All artifacts goes to the Artifacts tab.
struct ChatPicker: View {
  @ObservedObject var chat: ChatModel
  @ObservedObject var shelf: ArtifactShelf
  var now: Date = Date()
  /// The chat picked, or nil for a new one.
  let pick: (String?) -> Void
  /// An artifact picked, to open.
  let read: (ArtifactItem) -> Void
  /// Every artifact, on the Artifacts tab.
  let all: () -> Void

  /// How many artifacts the picker offers: the last few, under the new chat, so the chats stay in reach.
  static let artifactsShown = 3

  /// The chats by where they live: KOS first, then each project, then each blob, in the order KOS gave them.
  static func groups(_ chats: [ChatModel.Pick]) -> [(title: String, kind: String?, chats: [ChatModel.Pick])] {
    var order: [ChatModel.Place] = []
    var by: [ChatModel.Place: [ChatModel.Pick]] = [:]
    for pick in chats {
      let place = pick.place ?? .kos
      if by[place] == nil { order.append(place) }
      by[place, default: []].append(pick)
    }
    let rank: (ChatModel.Place) -> Int = {
      switch $0 {
      case .kos: 0
      case .project: 1
      case .blob: 2
      }
    }
    return order.enumerated().sorted { (rank($0.element), $0.offset) < (rank($1.element), $1.offset) }.map { _, place in
      (title(place), kind(place), by[place] ?? [])
    }
  }

  private static func kind(_ place: ChatModel.Place) -> String? {
    switch place {
    case .kos: nil
    case .project: "Project"
    case .blob: "Blob"
    }
  }

  private static func title(_ place: ChatModel.Place) -> String {
    switch place {
    case .kos: "KOS"
    case .project(let name): name
    case .blob(let name): name
    }
  }

  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 0) {
        Text("Chats").font(.kos(.title, .semibold)).accessibilityAddTraits(.isHeader)
          .padding(.horizontal, sheetGutter).padding(.top, 24).padding(.bottom, 8)
        SheetRow(action: { pick(nil) }) {
          HStack(spacing: 10) {
            Image(systemName: "square.and.pencil").frame(width: 26)
            Text(ChatHead.Words.newChat)
          }
          .font(.kos(.row, .semibold)).foregroundStyle(Theme.accent)
        }
        if !shelf.recent.isEmpty {
          head("Recent artifacts")
          ForEach(shelf.recent.prefix(Self.artifactsShown)) { item in
            ArtifactRow(item: item, now: now, last: item.id == shelf.recent.last?.id) { read(item) }
          }
          if shelf.recent.count > Self.artifactsShown {
            SheetRow(last: true, action: all) {
              HStack(spacing: 10) {
                Tile("square.grid.2x2", tint: Theme.muted, small: true)
                Text("All artifacts").font(.kos(.row))
                Spacer(minLength: 8)
                Image(systemName: "chevron.right").font(.kos(.detail, .semibold)).foregroundStyle(Theme.faint)
              }
            }
            .accessibilityLabel("All artifacts")
            .accessibilityHint("Opens the Artifacts tab")
          }
        }
        if chat.chats.isEmpty {
          Text(chat.listed ? ChatHead.Words.noChats : ChatHead.Words.loadingChats).font(.kos(.row)).foregroundStyle(Theme.faint)
            .padding(.horizontal, sheetGutter).frame(minHeight: ChatListRow.Look.finger)
        }
        ForEach(Self.groups(chat.chats), id: \.title) { group in
          head(group.title, kind: group.kind)
          ForEach(Array(group.chats.enumerated()), id: \.element.id) { at, pick in
            let next = group.chats.indices.contains(at + 1) ? group.chats[at + 1].id : nil
            SheetRow(on: pick.id == chat.conversation, last: next == nil || next == chat.conversation, action: { self.pick(pick.id) }) {
              ChatRowWords(pick.title, at: pick.updated, now: now, finger: true)
            }
            .accessibilityAddTraits(pick.id == chat.conversation ? .isSelected : [])
          }
        }
      }
      .padding(.bottom, 20)
    }
    .background(Theme.panel)
  }

  /// A group's name over its rows, and what kind of place it is.
  private func head(_ title: String, kind: String? = nil) -> some View {
    HStack(spacing: 8) {
      SectionLabel(title)
      Spacer(minLength: 0)
      if let kind { Text(kind).font(.kos(.tiny, .medium)).foregroundStyle(Theme.faint) }
    }
    .padding(.horizontal, sheetGutter).padding(.top, 20).padding(.bottom, 4)
    .accessibilityElement(children: .combine)
    .accessibilityAddTraits(.isHeader)
  }
}

/// A row of a sheet, edge to edge: the one that is on a fill, else a hairline under it on the words' lines, but for the
/// last and the one over that fill.
private struct SheetRow<Content: View>: View {
  var on = false
  var last = false
  let action: () -> Void
  @ViewBuilder let content: () -> Content

  var body: some View {
    Button(action: action) {
      content()
        .padding(.horizontal, sheetGutter)
        .frame(maxWidth: .infinity, minHeight: ChatListRow.Look.finger, alignment: .leading)
        .contentShape(Rectangle())
    }
    .buttonStyle(Pressed(on: on))
    .overlay(alignment: .bottom) { if !on, !last { Hairline().padding(.horizontal, sheetGutter) } }
  }

  private struct Pressed: ButtonStyle {
    let on: Bool

    func makeBody(configuration: Configuration) -> some View {
      configuration.label
        .foregroundStyle(on ? Theme.accent : Theme.text)
        .background(on ? Theme.accent.opacity(Theme.tint) : configuration.isPressed ? Theme.panel2 : .clear)
        .animation(Theme.press, value: configuration.isPressed)
    }
  }
}

/// How far in from the sheet's edge its words stand.
private let sheetGutter: CGFloat = 16

/// One artifact to open, as the chats sheet draws it: its kind's mark, its title and its age.
private struct ArtifactRow: View {
  let item: ArtifactItem
  let now: Date
  let last: Bool
  let open: () -> Void

  var body: some View {
    SheetRow(last: last, action: open) {
      HStack(spacing: 10) {
        Tile(ArtifactKindMark.symbol(item.kind), tint: Theme.violet, small: true).accessibilityLabel(ArtifactKindMark.word(item.kind))
        ChatRowWords(item.title, at: Date(timeIntervalSince1970: item.updatedAt / 1000), now: now, finger: true)
      }
    }
    .accessibilityHint("Opens it to read")
  }
}
