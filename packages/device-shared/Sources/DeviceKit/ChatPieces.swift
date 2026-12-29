import DeviceCore
import SwiftUI

/// The pieces a device's chat is drawn from, the Mac's window and the phone
/// alike (docs/components.md, The chat): the owner's bubble, what the
/// steps saw, and the foot of a running turn.

/// The owner's words: on the right, the accent's tint over panel-2, the corner by the edge tucked in.
/// In light, the dashboard's lighter tint over the white panel, which panel-2's grey made dull.
public struct Bubble: View {
  private static let fill = Color(
    dark: Theme.Dark.accent.opacity(0.18).blended(over: Theme.Dark.panel2),
    light: Theme.Light.accent.opacity(0.09).blended(over: Theme.Light.panel))
  let text: String
  let files: [String]
  let quote: ChatModel.Quote?
  /// When it was said, drawn on its left while the thread shows its times.
  let time: Date?
  let acts: MessageActs?
  /// How faint it is, what opens its menu apart.
  let strength: Double

  public init(text: String, files: [String], quote: ChatModel.Quote? = nil, time: Date? = nil) {
    self.init(text: text, files: files, quote: quote, time: time, acts: nil)
  }

  init(text: String, files: [String], quote: ChatModel.Quote? = nil, time: Date? = nil, acts: MessageActs?, strength: Double = 1) {
    self.text = text
    self.files = files
    self.quote = quote
    self.time = time
    self.acts = acts
    self.strength = strength
  }

  private static let shape = UnevenRoundedRectangle(
    topLeadingRadius: Theme.radiusLg, bottomLeadingRadius: Theme.radiusLg, bottomTrailingRadius: Theme.radiusXs, topTrailingRadius: Theme.radiusLg, style: .continuous)

  public var body: some View {
    HStack {
      // Up to 88% of the thread's width, as on the dashboard.
      Spacer(minLength: 40)
      VStack(alignment: .leading, spacing: 6) {
        if let quote { QuoteCard(text: quote.text, from: quote.from) }
        if !text.isEmpty { ChatMarkdown(text) }
        ForEach(files, id: \.self) { FileName($0) }
      }
      .padding(.horizontal, 12)
      .padding(.vertical, 9)
      .background(Self.shape.fill(Self.fill))
      .opacity(strength)
      .messageMenu(acts, preview: Self.shape, .beside)
      // Its time left of it, in the room the spacer keeps: drawn over the row, so the bubble is as wide without one.
      .overlay(alignment: .bottomLeading) {
        if let time { ThreadTime(time).frame(width: 0, alignment: .trailing).offset(x: -8, y: -10) }
      }
    }
  }
}

/// A file that goes with words, by its name.
struct FileName: View {
  let name: String

  init(_ name: String) { self.name = name }

  /// A file named as a picture is, by its extension.
  static func isPicture(_ name: String) -> Bool {
    ["jpg", "jpeg", "png", "gif", "webp", "heic"].contains((name as NSString).pathExtension.lowercased())
  }

  var body: some View {
    HStack(spacing: 6) {
      // One width for either mark, so names under each other are on one edge.
      Image(systemName: Self.isPicture(name) ? "photo" : "doc").frame(width: KOSType.detail.scaled * 1.4)
      Text(name)
    }
    .font(.kos(.detail)).foregroundStyle(Theme.muted)
  }
}

/// Words of the owner's on their way: as they will stand, and, while they wait behind a running turn, dim with the one
/// word under them, as `MessageWord` draws it on the web.
public struct SentBubble: View {
  let text: String
  let files: [String]
  let row: MessageSaid.Row
  let acts: MessageActs?

  init(text: String, files: [String] = [], queued: Bool, acts: MessageActs? = nil) {
    self.text = text
    self.files = files
    self.acts = acts
    row = MessageSaid.row(queued ? .queued : .going)
  }

  public var body: some View {
    VStack(alignment: .trailing, spacing: MessageSaid.Look.gap) {
      Bubble(text: text, files: files, acts: acts, strength: row.dim ? MessageSaid.Look.dim : 1)
      if let word = row.word {
        Text(word).font(.kos(.detail)).foregroundStyle(Theme.muted).frame(minHeight: MessageSaid.Look.height)
      }
    }
  }
}

/// One quiet line over the box, gone as the owner types: that the words are back in it, or what KOS said of an error.
public struct BoxLine: View {
  let words: String

  public init(_ words: String) { self.words = words }

  public var body: some View {
    Text(words)
      .font(.kos(.detail))
      .foregroundStyle(Theme.muted)
      .fixedSize(horizontal: false, vertical: true)
  }
}

/// The steps' pictures in rows that wrap, the newest last; the one pressed opens full width under them.
struct FlowPictures: View {
  let pictures: [ChatModel.Picture]
  @State private var open: Int?

  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      LazyVGrid(columns: [GridItem(.adaptive(minimum: StepPicture.small, maximum: StepPicture.small), spacing: 6, alignment: .leading)], alignment: .leading, spacing: 6) {
        ForEach(pictures, id: \.id) { picture in
          StepPicture(picture) { withAnimation(Theme.spring) { open = open == picture.id ? nil : picture.id } }
        }
      }
      if let open, let picture = pictures.first(where: { $0.id == open }) {
        StepPicture(picture, open: true) { withAnimation(Theme.spring) { self.open = nil } }
          .transition(.opacity)
      }
    }
  }
}

/// The dashboard's live head, at the foot of a running turn: three dots of the accent pulsing in turn, what it is at, and for how long.
/// Held on the owner, it is the words alone: no dots, no clock counting the owner's time. KOS out of reach, both stand
/// still, the clock where it stood as the line went (`out`).
public struct Working: View {
  let what: String
  let since: Date
  let line: WorkingLine.State
  let out: Date?

  public init(what: String, since: Date, line: WorkingLine.State, out: Date?) {
    self.what = what
    self.since = since
    self.line = line
    self.out = out
  }

  /// As the running turn in the chat stands.
  @MainActor public init?(in chat: ChatModel) {
    guard let foot = chat.foot else { return nil }
    self.init(what: foot, since: chat.workingSince ?? Date(), line: chat.footLine, out: chat.lineOut)
  }

  public var body: some View {
    HStack(spacing: 8) {
      if line != .words { dots }
      Text(what).font(.kos(.detail)).foregroundStyle(Theme.muted).lineLimit(1).truncationMode(.tail)
      if line != .words { elapsed }
    }
    .padding(.vertical, 4)
  }

  private var dots: some View {
    // A fade read as well at 30 frames a second, and none while the line cannot be seen.
    LiveTimeline(.pulse, paused: line == .still) { date in
      let now = date.timeIntervalSinceReferenceDate
      HStack(spacing: 3) {
        ForEach(0..<3, id: \.self) { i in
          Dot(Theme.accent, size: 4).opacity(line == .still ? Self.atRest : Self.pulse(at: now - Double(i) * 0.15))
        }
      }
    }
  }

  private var elapsed: some View {
    LiveTimeline(.periodic(from: since, by: 1), paused: line == .still) { date in
      Text(elapsedWords((line == .still ? out ?? date : date).timeIntervalSince(since)))
        .font(.kos(.detail).monospacedDigit())
        .foregroundStyle(Theme.faint)
    }
  }

  /// The dots standing still, as the web's do.
  static let atRest = 0.7

  /// The dashboard's live-pulse: a quarter lit, up to full at 30% of each 1.1 s, and back by 60%.
  static func pulse(at time: Double) -> Double {
    let period = 1.1
    let at = (time.truncatingRemainder(dividingBy: period) + period).truncatingRemainder(dividingBy: period) / period
    let rise = at < 0.3 ? at / 0.3 : at < 0.6 ? 1 - (at - 0.3) / 0.3 : 0
    return 0.25 + 0.75 * rise
  }
}

/// A message's own time, as the dashboard's `.msg-time`: small and faint, kept in its place while hidden so nothing
/// moves when it shows; its help says the date in full.
public struct MessageTime: View {
  let date: Date
  let shown: Bool

  public init(_ date: Date, shown: Bool) {
    self.date = date
    self.shown = shown
  }

  public var body: some View {
    let card = ChatTime.card(date)
    Text(ChatTimes.clock(date))
      .font(.kos(.tiny).monospacedDigit())
      .foregroundStyle(Theme.faint)
      .fixedSize()
      .opacity(shown ? 1 : 0)
      .animation(Theme.hover, value: shown)
      .help("\(card.date)\n\(card.time)")
      .accessibilityLabel("\(card.date) \(card.time)")
      .accessibilityHidden(!shown)
  }
}

/// The quiet line over a message where the day changes ("Today") or after a pause ("9:41 AM"), as the dashboard's `.chat-mark`.
public struct TimeMarkLine: View {
  let mark: ChatTimes.Mark

  public init(_ mark: ChatTimes.Mark) {
    self.mark = mark
  }

  public var body: some View {
    // Drawn again at each midnight, so "Today" becomes "Yesterday" on a window left open.
    TimelineView(.explicit(Self.midnights())) { context in
      Text(ChatTimes.words(mark, now: context.date))
        .font(.kos(.tiny).monospacedDigit())
        .foregroundStyle(Theme.faint)
        .frame(maxWidth: .infinity)
        .padding(.top, 4)
        .accessibilityAddTraits(.isHeader)
    }
  }

  /// The next week's midnights on the owner's clock.
  static func midnights(from now: Date = Date(), calendar: Calendar = .autoupdatingCurrent) -> [Date] {
    let today = calendar.startOfDay(for: now)
    return [now] + (1...7).compactMap { calendar.date(byAdding: .day, value: $0, to: today) }
  }
}

private struct ChatTimesShownKey: EnvironmentKey {
  static let defaultValue = false
}

extension EnvironmentValues {
  /// Every line in the thread shows its time: the phone's swipe to the left, as iMessage reveals its times.
  public var chatTimesShown: Bool {
    get { self[ChatTimesShownKey.self] }
    set { self[ChatTimesShownKey.self] = newValue }
  }
}

/// A line's time, drawn while the thread shows them all.
private struct ThreadTime: View {
  let time: Date
  @Environment(\.chatTimesShown) private var shown

  init(_ time: Date) { self.time = time }

  var body: some View { MessageTime(time, shown: shown) }
}

/// KOS's words, with their time and what copies them in a strip that hangs under them and takes no room.
struct Reply: View {
  let text: String
  let time: Date?
  let acts: MessageActs?

  var body: some View {
    ChatMarkdown(text)
      .frame(maxWidth: .infinity, alignment: .leading)
      .messageMenu(acts, preview: RoundedRectangle(cornerRadius: Theme.radiusLg, style: .continuous).inset(by: -8), .under)
      .overlay(alignment: .bottomLeading) {
        if let time { ThreadTime(time).frame(height: 0, alignment: .top) }
      }
  }
}

/// One line of the chat as both devices draw it: the owner's bubble, KOS's words, or a note. Nothing stands under a
/// message at rest: its menu has its time, and a pointer over a note shows the note's.
struct ChatLine: View {
  let line: ChatModel.Line
  let time: Date?
  let acts: MessageActs?
  @State private var hovered = false
  /// Every line's time at once, while the thread asks: the phone's swipe to the left.
  @Environment(\.chatTimesShown) private var allShown

  init(_ line: ChatModel.Line, time: Date?, acts: MessageActs? = nil) {
    self.line = line
    self.time = time
    self.acts = acts
  }

  var body: some View {
    switch line {
    case .you(let text, let files, let quote):
      Bubble(text: text, files: files, quote: quote, time: time, acts: acts)
    case .kos(let text):
      Reply(text: text, time: time, acts: acts)
    case .note(let text):
      // Its time after it, and the same room kept before it, so the note stays centred.
      HStack(alignment: .lastTextBaseline, spacing: 8) {
        if let time { MessageTime(time, shown: false).hidden().accessibilityHidden(true) }
        Text(text).font(.kos(.tiny)).foregroundStyle(Theme.faint).multilineTextAlignment(.center)
        if let time { MessageTime(time, shown: hovered || allShown) }
      }
      .frame(maxWidth: .infinity)
      .onHover { hovered = $0 }
    case .steps:
      // `ThreadItem` draws them, by the turn they are of.
      EmptyView()
    }
  }
}
