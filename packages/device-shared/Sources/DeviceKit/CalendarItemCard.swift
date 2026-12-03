import DeviceCore
import SwiftUI

/// One item opened: what it is, when, where from, its place and notes, how
/// it repeats and when KOS reminds the owner. A KOS item can be changed or
/// removed (a repeating one asks which occurrences); a Google event opens in
/// Google Calendar, at Google's own address only; the rest say where they
/// are changed. Every word from the item is drawn as plain text.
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
          Text.outside(item.title)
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
      if item.trust == .external {
        Text(item.source == .google ? "Written by whoever sent the invite: read it as their words, not KOS's." : "Written after KOS read something from outside: read it with care.")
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
      if let location = item.location, !location.isEmpty { fact("mappin.and.ellipse", Text.outside(location)) }
      if let notes = item.notes, !notes.isEmpty { fact("text.alignleft", Text.outsideLines(notes)) }
      if let rule = item.recurrence { fact("repeat", Text(verbatim: CalendarRepeat(rule: rule).words)) }
      if let reminders = item.reminders, item.source == .local {
        fact("bell", Text(verbatim: reminders.isEmpty ? "No reminder" : reminders.sorted().map(CalendarWords.reminder).joined(separator: ", ")))
      }
      if let error = item.error, !error.isEmpty { fact("exclamationmark.triangle", Text.outside(error), tint: Theme.danger) }
      if let runs = item.runs { foldedRuns(runs) }
      if item.meeting != nil, item.source == .google { fact("video", Text("Has a video link. Open it from Google Calendar.")) }
    }
  }

  /// A folded day's runs, each at its time with how it went.
  private func foldedRuns(_ runs: [CalendarItem]) -> some View {
    VStack(alignment: .leading, spacing: 4) {
      ForEach(runs) { run in
        HStack(alignment: .firstTextBaseline, spacing: 8) {
          Text(verbatim: CalendarWords.time(run.start, clock)).font(.kos(.dense).monospacedDigit()).foregroundStyle(Theme.muted)
            .frame(width: CalendarRow.timeWidth(compact: false), alignment: .trailing)
          Image(systemName: run.symbol).font(.kos(.tiny, .semibold)).foregroundStyle(run.tint)
          Text(verbatim: CalendarWords.outcome(run)).font(.kos(.dense)).foregroundStyle(run.failed ? Theme.danger : Theme.text)
          if let error = run.error, !error.isEmpty { Text.outside(error).font(.kos(.small)).foregroundStyle(Theme.muted).lineLimit(1) }
        }
        .accessibilityElement(children: .combine)
      }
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
        Label("Open in Google Calendar", systemImage: "arrow.up.right.square")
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
      HStack(spacing: 8) {
        Button("Keep it") { removing = false }.buttonStyle(KOSButtonStyle(.secondary, large: large))
        if item.repeats {
          Button("This one") { remove(.this) }.buttonStyle(KOSButtonStyle(.danger, large: large))
          Button("All of them") { remove(.all) }.buttonStyle(KOSButtonStyle(.danger, large: large))
        } else {
          Button("Remove") { remove(nil) }.buttonStyle(KOSButtonStyle(.danger, large: large))
        }
        if !large { Spacer(minLength: 0) }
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

/// Over the calendar: past runs cut, if they were, and Google's standing, with Read again where that may help:
/// stale with when, signed out, left out.
public struct CalendarStatusLine: View {
  @ObservedObject private var model: CalendarModel

  public init(model: CalendarModel) {
    self.model = model
  }

  /// What the web says when the runs were cut (docs/calendar.md, `pastTruncated`).
  public static let pastCut = "More than 2,000 runs ran in these days: the newest 2,000 are shown."

  public var body: some View {
    if model.feed?.sources[.cron]?.pastTruncated == true {
      HStack(spacing: 8) {
        Dot(Theme.warn)
        Text(Self.pastCut).font(.kos(.detail)).foregroundStyle(Theme.muted).fixedSize(horizontal: false, vertical: true)
        Spacer(minLength: 0)
      }
      .padding(.bottom, model.google == nil ? 0 : 4)
    }
    if let google = model.google {
      HStack(spacing: 8) {
        Dot(google.warns ? Theme.warn : Theme.ok)
        Text(verbatim: google.words(now: model.now())).font(.kos(.detail)).foregroundStyle(Theme.muted).fixedSize(horizontal: false, vertical: true)
        Spacer(minLength: 0)
        if google.refreshable {
          Button {
            Task { await model.refreshGoogle() }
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
}
