import DeviceCore
import SwiftUI

/// One item opened: what it is, when, where from, its place and notes, how
/// it repeats and when KOS reminds the owner. A KOS item can be changed or
/// removed (a repeating one asks which occurrences); an account's event opens
/// on its provider's own page only (Google Calendar, Outlook on the web); the
/// rest say where they are changed. Every word from the item is drawn as
/// plain text.
public struct CalendarItemCard: View {
  @ObservedObject private var model: CalendarModel
  private let item: CalendarItem
  private let large: Bool
  private let edit: () -> Void
  private let close: () -> Void
  @State private var removing = false
  /// Why KOS would not remove it, in its words.
  @State private var refused: String?
  @Environment(\.openURL) private var openURL

  /// `large` for a phone: buttons a thumb presses. `close` is told once the item is removed.
  public init(model: CalendarModel, item: CalendarItem, large: Bool = false, edit: @escaping () -> Void, close: @escaping () -> Void) {
    self.model = model
    self.item = item
    self.large = large
    self.edit = edit
    self.close = close
  }

  private var clock: CalendarClock { model.clock }

  public var body: some View {
    VStack(alignment: .leading, spacing: 14) {
      HStack(alignment: .top, spacing: 12) {
        Tile(item.symbol, tint: item.tint)
        VStack(alignment: .leading, spacing: 3) {
          Text.itemTitle(item)
            .font(.kos(.body, .semibold))
            .foregroundStyle(Theme.text)
            .strikethrough(item.gone)
            .lineLimit(4)
            .fixedSize(horizontal: false, vertical: true)
            .textSelection(.enabled)
          Text(verbatim: "\(CalendarWords.day(item.start, clock, now: model.now())), \(CalendarWords.when(item, clock))")
            .font(.kos(.dense)).foregroundStyle(Theme.muted)
          Text(verbatim: CalendarWords.source(item)).font(.kos(.small)).foregroundStyle(item.tint)
        }
      }
      facts
      if let trust = CalendarWords.trust(item) {
        Text(verbatim: trust.long)
          .font(.kos(.small)).foregroundStyle(Theme.faint).fixedSize(horizontal: false, vertical: true)
      }
      actions
      if let refused {
        Text(verbatim: refused).font(.kos(.small)).foregroundStyle(Theme.danger).fixedSize(horizontal: false, vertical: true)
      }
    }
  }

  @ViewBuilder
  private var facts: some View {
    VStack(alignment: .leading, spacing: 8) {
      if let blob = item.blob { fact("person.crop.circle", Text(verbatim: "@\(CalendarText.line(blob))").foregroundColor(Theme.warn)) }
      if let project = item.project { fact("folder", Text.outside(project)) }
      if item.chat != nil { fact("bubble.left", Text("Last changed in a chat")) }
      if let location = item.location, !location.isEmpty { fact("mappin.and.ellipse", Text.outside(location)) }
      if let notes = item.notes, !notes.isEmpty { fact("text.alignleft", Text.outsideLines(notes)) }
      if let rule = item.recurrence { fact("repeat", Text(verbatim: CalendarRepeatRule.summary(rule, start: item.occurrence ?? clock.key(item.start)))) }
      if let reminders = item.reminders, item.source == .local {
        fact("bell", Text(verbatim: reminders.isEmpty ? "No reminder" : reminders.sorted().map(CalendarWords.reminder).joined(separator: ", ")))
      }
      if let error = item.error, !error.isEmpty, !item.nothingNew { fact("exclamationmark.triangle", Text.outside(error), tint: Theme.danger) }
      if let tally = item.tally {
        fact("clock.arrow.circlepath", Text(verbatim: CalendarRuns.words(tally)))
        if let next = item.nextRun { fact("forward.end", Text(verbatim: "Next at \(CalendarWords.time(next, clock))")) }
      }
      if item.meeting != nil, item.source.isAccount { fact("video", Text(verbatim: "Has a video link. Open it from \(item.source == .google ? "Google Calendar" : "Outlook").")) }
    }
  }

  private func fact(_ symbol: String, _ text: Text, tint: Color = Theme.muted) -> some View {
    HStack(alignment: .firstTextBaseline, spacing: 8) {
      Image(systemName: symbol).font(.kos(.small)).foregroundStyle(tint).frame(width: 16)
      text.font(.kos(.dense)).foregroundStyle(Theme.text).fixedSize(horizontal: false, vertical: true).textSelection(.enabled)
    }
  }

  @ViewBuilder
  private var actions: some View {
    if item.editable && item.source == .local {
      if removing {
        removeChoices
      } else {
        HStack(spacing: 8) {
          Button("Edit", action: edit).buttonStyle(KOSButtonStyle(.secondary, large: large))
          Button("Remove") { removing = true }.buttonStyle(KOSButtonStyle(.danger, large: large))
          if !large { Spacer(minLength: 0) }
        }
        .disabled(model.busy)
      }
    } else if let link = item.link {
      Button {
        openURL(link)
      } label: {
        Label(item.source == .microsoft ? "Open in Outlook" : "Open in Google Calendar", systemImage: "arrow.up.right.square")
      }
      .buttonStyle(KOSButtonStyle(.secondary, large: large))
    } else {
      Text(verbatim: CalendarModel.notKOS(item)).font(.kos(.small)).foregroundStyle(Theme.faint)
    }
  }

  /// A repeating one: this occurrence or all; a single one: once more to be sure.
  private var removeChoices: some View {
    VStack(alignment: .leading, spacing: 8) {
      Text(item.repeats ? "Remove only this one, or every time it repeats?" : "Remove it from the calendar?")
        .font(.kos(.dense)).foregroundStyle(Theme.text)
      // A phone's share the row; elsewhere each is whole, on to the next line when it must.
      let row = large ? AnyLayout(HStackLayout(spacing: 8)) : AnyLayout(ChipFlow(spacing: 8))
      row {
        Button("Keep it") { removing = false }.buttonStyle(KOSButtonStyle(.secondary, large: large))
        if item.repeats {
          Button("This one") { remove(.this) }.buttonStyle(KOSButtonStyle(.danger, large: large))
          Button("All of them") { remove(.all) }.buttonStyle(KOSButtonStyle(.danger, large: large))
        } else {
          Button("Remove") { remove(nil) }.buttonStyle(KOSButtonStyle(.danger, large: large))
        }
      }
      .disabled(model.busy)
    }
  }

  private func remove(_ scope: CalendarScope?) {
    refused = nil
    Task {
      if await model.remove(item, scope: scope) { close() } else { refused = model.said?.words }
      removing = false
    }
  }
}

/// Over the calendar: where each connected account stands, in its colour, with Read again: fresh with when, stale
/// with when and why, could not be read; or that none is connected, or left out. A schedule counted only so far says
/// so on its own day ("520+ runs"), not here.
public struct CalendarStatusLine: View {
  @ObservedObject private var model: CalendarModel

  public init(model: CalendarModel) {
    self.model = model
  }

  public var body: some View {
    if let standing = model.standing {
      HStack(alignment: .top, spacing: 8) {
        VStack(alignment: .leading, spacing: 4) {
          if let words = standing.words {
            line(Theme.muted, words)
          }
          if case .accounts(let accounts) = standing {
            ForEach(accounts) { account in
              line(account.warns ? Theme.warn : AccountTint.color(account.color) ?? account.source.tint, account.words(now: model.now()))
            }
          }
        }
        Spacer(minLength: 0)
        if standing.refreshable {
          Button {
            Task { await model.refreshAccounts() }
          } label: {
            Label(model.busy ? "Reading" : "Read again", systemImage: "arrow.clockwise")
          }
          .buttonStyle(KOSButtonStyle(.ghost, small: true))
          .disabled(model.busy)
        }
      }
      .accessibilityElement(children: .combine)
    }
  }

  private func line(_ tint: Color, _ words: String) -> some View {
    // The dot beside the first line, however many the words take.
    HStack(alignment: .firstTextBaseline, spacing: 8) {
      Dot(tint).alignmentGuide(.firstTextBaseline) { $0[.bottom] + 1 }
      Text(verbatim: words).font(.kos(.detail)).foregroundStyle(Theme.muted).fixedSize(horizontal: false, vertical: true)
    }
  }
}
