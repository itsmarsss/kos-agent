import DeviceCore
import Foundation
import SwiftUI

/// An approval as KOS for Mac and KOS for iPhone ask it, the web kit's AskCard in SwiftUI: what KOS wants to do,
/// where, each action with its keys as keycaps, what its title cannot hold in blocks (`AskBlockView`), the lines KOS says must be read before a yes, what it must weigh first, and the arguments
/// folded under Details. The buttons are the surface's own: Deny and Approve at one height, the remembered yes a
/// quiet `AskAlwaysButton`.
public struct AskSummary: View {
  private let ask: ChatModel.Ask
  @Binding private var read: String?

  /// `read` is the ask whose part a yes waits on (`Ask.waits`) the owner has opened.
  public init(_ ask: ChatModel.Ask, read: Binding<String?> = .constant(nil)) {
    self.ask = ask
    _read = read
  }

  public var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      // What a yes must weigh comes first, as on every surface.
      ForEach(ask.lines.filter(\.leads), id: \.id) { WarnNote($0.text, leads: true).padding(.bottom, 2) }
      // With steps, they are what is approved: the title says only what they act on, quieter.
      let steps = ask.stepLines
      Text(ask.heading)
        .font(steps.isEmpty ? .kos(.body, .semibold) : .kos(.detail, .semibold))
        .foregroundStyle(steps.isEmpty ? Theme.text : Theme.muted)
        .fixedSize(horizontal: false, vertical: true)
      if let place = ask.place {
        HStack(spacing: 6) {
          PlaceMark(tool: ask.tool)
          Text(place).font(.kos(.detail)).foregroundStyle(Theme.muted).fixedSize(horizontal: false, vertical: true)
        }
      }
      if let secret = ask.secret { AskSecretBlock(secret, warned: ask.must != nil) }
      AskStepList(steps)
      ForEach(Array(ask.blocks.enumerated()), id: \.offset) { _, block in
        if block.waits { AskBlockView(block, unread: ask.waits(read: read)) { read = ask.id } } else { AskBlockView(block) }
      }
      if let said = ask.said { quoted("KOS says: ", said) }
      if let why = ask.why { quoted("KOS said before asking: ", why) }
      // Before any yes: why it asks, what the turn read that the owner did not write, that no turn waits on it.
      ForEach(ask.lines.filter { !$0.leads }, id: \.id) { line in
        if line.warns { WarnNote(line.text) } else { QuietNote(line.text) }
      }
      if let refused = ask.refusal { WarnNote(refused) }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
  }

  /// The model's own words, after what the yes does and never as it.
  private func quoted(_ who: String, _ words: String) -> some View {
    (Text(who).foregroundStyle(Theme.faint) + Text("\u{201C}\(words)\u{201D}").foregroundStyle(Theme.muted))
      .font(.kos(.detail))
      .fixedSize(horizontal: false, vertical: true)
  }
}

/// Part of what a yes does, under what it is and what KOS left out: whole when short, else its start and a button that says how
/// much there is and opens it in place.
public struct AskBlockView: View {
  private let block: AskBlock
  private let reach: CGFloat
  private let unread: Bool
  private let opened: () -> Void
  @State private var open: Bool

  /// How far past what is drawn, above and below, a press on the button counts under a thumb: 44 points of it.
  public static let thumbs: CGFloat = 12
  #if os(iOS)
    public static let reached = thumbs
  #else
    public static let reached: CGFloat = 0
  #endif

  /// `open` to draw it unfolded, as a picture of it does; `unread` while a yes waits on its being opened, which `opened` is told.
  public init(_ block: AskBlock, open: Bool = false, reach: CGFloat = Self.reached, unread: Bool = false, opened: @escaping () -> Void = {}) {
    self.block = block
    self.reach = reach
    self.unread = unread
    self.opened = opened
    _open = State(initialValue: open)
  }

  public var body: some View {
    let face = block.face
    VStack(alignment: .leading, spacing: 6) {
      HStack(alignment: .firstTextBaseline, spacing: 6) {
        Text(block.label).font(.kos(.small, .semibold)).foregroundStyle(Theme.muted)
        if let hidden = block.hidden { Text(hidden).font(.kos(.small)).foregroundStyle(Theme.warn) }
      }
      .accessibilityElement(children: .combine)
      Text(open ? block.text : face.text)
        .font(block.code == true ? .kos(.small, design: .monospaced) : .kos(.detail))
        .foregroundStyle(Theme.text)
        .textSelection(.enabled)
        .fixedSize(horizontal: false, vertical: true)
      if face.left > 0 {
        Button(open ? "Show less" : "Show all, \(block.size ?? "\(block.text.count.formatted()) characters")") {
          open.toggle()
          if open { opened() }
        }.buttonStyle(KOSButtonStyle(.ghost, small: true, reach: reach))
          .padding(.vertical, -reach)
          // Its words in line with the block's.
          .padding(.leading, -8)
        if unread { Text("Open \(block.label) to approve.").font(.kos(.small)).foregroundStyle(Theme.faint) }
      }
    }
    .padding(10)
    .frame(maxWidth: .infinity, alignment: .leading)
    .background(Theme.bg, in: RoundedRectangle(cornerRadius: Theme.radiusSm, style: .continuous))
    .overlay(RoundedRectangle(cornerRadius: Theme.radiusSm, style: .continuous).strokeBorder(Theme.line))
  }
}

/// The secret an ask places, as the web kit's AskSecretBlock shows it: its label and handle, its fields, and where it
/// goes (the app on a Mac, or the page's site), with what the owner should weigh unless the card has it (`warned`). Never a value.
public struct AskSecretBlock: View {
  private let secret: ChatSecret
  private let warned: Bool

  public init(_ secret: ChatSecret, warned: Bool = false) {
    self.secret = secret
    self.warned = warned
  }

  public var body: some View {
    VStack(alignment: .leading, spacing: 4) {
      HStack(spacing: 6) {
        Image(systemName: "key.fill").font(.kos(.detail)).foregroundStyle(Theme.warn).accessibilityHidden(true)
        // A one-time code has no handle until it is given: its label alone.
        (Text(secret.label).font(.kos(.body, .semibold)).foregroundStyle(Theme.text)
          + Text(secret.asksCode ? "" : "  \(secret.handle)").font(.kos(.detail, design: .monospaced)).foregroundStyle(Theme.faint))
          .fixedSize(horizontal: false, vertical: true)
      }
      if let fields = AskWords.secretFields(secret) {
        Text(fields).font(.kos(.detail)).foregroundStyle(Theme.muted).fixedSize(horizontal: false, vertical: true)
      }
      if let place = AskWords.secretPlace(secret) {
        Text(place).font(.kos(.body, .semibold)).foregroundStyle(Theme.text).fixedSize(horizontal: false, vertical: true)
      }
      ForEach(warned ? [] : secret.warnings ?? [], id: \.self) { warning in
        Text(warning).font(.kos(.detail)).foregroundStyle(Theme.warn).fixedSize(horizontal: false, vertical: true)
      }
    }
    .padding(10)
    .frame(maxWidth: .infinity, alignment: .leading)
    .background(RoundedRectangle(cornerRadius: 8).fill(Theme.warn.opacity(0.08)))
    .accessibilityElement(children: .combine)
  }
}

/// The masked box an ask for a one-time code has, as the web kit's AskCard draws it: the code is typed here, sent with
/// the yes and emptied, never saved or logged. Return in it approves, once what is typed is a code a card takes.
public struct AskCodeField: View {
  private let secret: ChatSecret
  @Binding private var code: String
  private let summons: Int?
  private let submit: () -> Void
  @FocusState private var typing: Bool

  /// It takes the keys as it comes in with `summons`, and as that changes to another.
  public init(secret: ChatSecret, code: Binding<String>, summons: Int? = nil, submit: @escaping () -> Void) {
    self.secret = secret
    _code = code
    self.summons = summons
    self.submit = submit
  }

  public var body: some View {
    VStack(alignment: .leading, spacing: 4) {
      KOSField("The code", placeholder: "Type or paste it", text: $code, mono: true, secure: true, keys: $typing)
        // Told it is a one-time code, so the system offers the one a text just brought, and keeps it from the keychain.
        .textContentType(.oneTimeCode)
        .onSubmit { if OneTimeCode.typed(code) != nil { submit() } }
        .onChange(of: summons, initial: true) { if summons != nil { typing = true } }
      Text(AskWords.codeHelp(secret)).font(.kos(.detail)).foregroundStyle(Theme.muted).fixedSize(horizontal: false, vertical: true)
    }
  }
}

/// Each action of an ask, a line each, numbered when there are several.
public struct AskStepList: View {
  private let lines: [StepLine]

  public init(_ lines: [StepLine]) {
    self.lines = lines
  }

  public var body: some View {
    if lines.count == 1 {
      StepWords(lines[0])
    } else if !lines.isEmpty {
      VStack(alignment: .leading, spacing: 3) {
        ForEach(Array(lines.enumerated()), id: \.offset) { i, line in
          HStack(alignment: .firstTextBaseline, spacing: 6) {
            Text(verbatim: "\(i + 1).").font(.kos(.body)).monospacedDigit().foregroundStyle(Theme.faint).frame(minWidth: 16, alignment: .trailing)
            StepWords(line)
          }
        }
      }
    }
  }
}

/// A step's line in one Text, so it wraps as words do; each key on a keycap's tint, in the monospaced face.
public struct StepWords: View {
  private let line: StepLine

  public init(_ line: StepLine) {
    self.line = line
  }

  public var body: some View {
    Text(AskWords.attributed(line)).font(.kos(.body, .medium)).foregroundStyle(Theme.text).fixedSize(horizontal: false, vertical: true)
  }
}

/// The remembered yes, quieter than Deny and Approve: muted words with no box, as the web kit's `.kos-ask-always`,
/// underlined under the pointer. As tall as a button beside it, so a row of them shares a line; `oneLine` keeps it
/// from wrapping, so a row too narrow for it gives way to the stacked layout instead.
public struct AskAlwaysButton: View {
  private let title: String
  private let oneLine: Bool
  private let action: () -> Void
  @State private var hovering = false

  public init(_ title: String, oneLine: Bool = false, action: @escaping () -> Void) {
    self.title = title
    self.oneLine = oneLine
    self.action = action
  }

  public var body: some View {
    Button(action: action) {
      Text(title)
        .font(.kos(.detail, .medium))
        .underline(true, color: hovering ? Theme.text : Theme.muted.opacity(0.35))
        .foregroundStyle(hovering ? Theme.text : Theme.muted)
        .multilineTextAlignment(.leading)
        .lineLimit(oneLine ? 1 : nil)
        .fixedSize(horizontal: oneLine, vertical: true)
        .padding(.vertical, 6)
        .contentShape(Rectangle())
    }
    .buttonStyle(.plain)
    .onHover { hovering = $0 }
    .pointingHand()
  }
}

/// The kind of place's own symbol. Never a site's icon: fetching one would reach whatever site the agent named,
/// from the owner's device, before they said yes.
struct PlaceMark: View {
  let tool: String

  var body: some View {
    Image(systemName: AskWords.placeSymbol(tool))
      .font(.system(size: 11))
      .foregroundStyle(Theme.faint)
      .frame(width: 14, height: 14)
  }
}

/// The arguments, folded until asked for: why it asks in the host's technical words, then the tool's name, each field
/// by its name, a list numbered, a long string cut with Show all, in a box that scrolls rather than running off the
/// card; and Copy JSON.
public struct AskDetails: View {
  private let tool: String
  private let args: String?
  private let detail: String?
  @State private var open = false
  @State private var copied = false
  @State private var tall: CGFloat = 0
  @Environment(\.accessibilityReduceMotion) private var still

  private struct Tall: PreferenceKey {
    static let defaultValue: CGFloat = 0
    static func reduce(value: inout CGFloat, nextValue: () -> CGFloat) { value = max(value, nextValue()) }
  }

  /// `open` to draw it unfolded, as a picture of it does.
  public init(tool: String, args: String?, detail: String? = nil, open: Bool = false) {
    self.tool = tool
    self.args = args
    self.detail = detail
    _open = State(initialValue: open)
  }

  public var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      Button {
        withAnimation(still ? nil : Theme.spring) { open.toggle() }
      } label: {
        HStack(spacing: 4) {
          Image(systemName: "chevron.right").font(.system(size: 9, weight: .semibold)).rotationEffect(.degrees(open ? 90 : 0))
          Text("Details").font(.kos(.detail))
        }
        .foregroundStyle(Theme.muted)
        .contentShape(Rectangle())
      }
      .buttonStyle(.plain)
      .accessibilityLabel(open ? "Hide the details" : "Show the details")
      if open, let detail {
        VStack(alignment: .leading, spacing: 2) {
          Text("Why it asks").font(.kos(.small, .semibold)).foregroundStyle(Theme.faint)
          Text(detail).font(.kos(.detail)).foregroundStyle(Theme.muted).textSelection(.enabled).fixedSize(horizontal: false, vertical: true)
        }
        .accessibilityElement(children: .combine)
        .transition(.opacity)
      }
      if open, let args {
        VStack(alignment: .leading, spacing: 8) {
          HStack {
            Text(tool).font(.kos(.small, design: .monospaced)).foregroundStyle(Theme.text)
              .padding(.horizontal, 7).padding(.vertical, 3)
              .background(Theme.panel2, in: Capsule())
              .overlay(CapsuleEdge().strokeBorder(Theme.line))
            Spacer(minLength: 6)
            Button(copied ? "Copied" : "Copy JSON") { copy(args) }.buttonStyle(KOSButtonStyle(.ghost, small: true))
          }
          // As tall as the fields, up to a scroll's worth: it never runs off the card.
          ScrollView {
            ArgView(node: ArgNode.parse(args))
              .frame(maxWidth: .infinity, alignment: .leading)
              .background(GeometryReader { box in Color.clear.preference(key: Tall.self, value: box.size.height) })
          }
          .frame(height: min(tall, 220))
          .onPreferenceChange(Tall.self) { tall = $0 }
        }
        .padding(10)
        .background(Theme.bg, in: RoundedRectangle(cornerRadius: Theme.radiusSm, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: Theme.radiusSm, style: .continuous).strokeBorder(Theme.line))
        .transition(.opacity)
      }
    }
  }

  private func copy(_ args: String) {
    // What KOS is about to send, and a clipboard read's preview of the owner's own: marked, and gone in a minute.
    Clipboard.copy(ArgNode.pretty(args), sensitive: true)
    copied = true
  }
}

/// One value of the arguments, as its kind reads.
struct ArgView: View {
  let node: ArgNode

  var body: some View {
    switch node {
    case .text(let text):
      LongText(text: text)
    case .plain(let text):
      Text(text).font(.kos(.small, design: .monospaced)).foregroundStyle(Theme.text)
    case .list(let items):
      VStack(alignment: .leading, spacing: 2) {
        ForEach(Array(items.enumerated()), id: \.offset) { i, item in
          HStack(alignment: .firstTextBaseline, spacing: 6) {
            Text(verbatim: "\(i + 1).").font(.kos(.tiny)).monospacedDigit().foregroundStyle(Theme.faint)
            ArgView(node: item)
          }
        }
      }
    case .fields(let fields):
      VStack(alignment: .leading, spacing: 4) {
        ForEach(Array(fields.enumerated()), id: \.offset) { _, field in
          HStack(alignment: .firstTextBaseline, spacing: 10) {
            Text(field.key).font(.kos(.tiny, design: .monospaced)).foregroundStyle(Theme.faint)
            ArgView(node: field.value)
          }
        }
      }
    }
  }
}

/// A string in full when short, cut with Show all when long.
private struct LongText: View {
  let text: String
  @State private var all = false

  var body: some View {
    let long = text.count > ArgNode.long
    VStack(alignment: .leading, spacing: 2) {
      Text(long && !all ? "\(text.prefix(ArgNode.long))…" : text)
        .font(.kos(.small)).foregroundStyle(Theme.text)
        .textSelection(.enabled)
        .fixedSize(horizontal: false, vertical: true)
      if long {
        Button(all ? "Show less" : "Show all") { all.toggle() }.buttonStyle(.plain).font(.kos(.small)).foregroundStyle(Theme.accent)
      }
    }
  }
}

/// The arguments as a tree to lay out: fields by name in the order written, lists numbered, strings, and the rest
/// as written. Text that is not JSON (cut by the host to fit) stays the text it is.
public indirect enum ArgNode: Equatable, Sendable {
  case text(String)
  case plain(String)
  case list([ArgNode])
  case fields([Field])

  public struct Field: Equatable, Sendable {
    public let key: String
    public let value: ArgNode
  }

  /// Strings longer than this are cut, with Show all.
  public static let long = 240

  public static func parse(_ args: String) -> ArgNode {
    var reader = OrderedJSON(Array(args.utf8))
    guard let node = reader.document() else { return .text(args) }
    return node
  }

  /// The arguments laid out for copying: JSON indented, or the text as it came.
  public static func pretty(_ args: String) -> String {
    guard let data = args.data(using: .utf8), let value = try? JSONSerialization.jsonObject(with: data, options: [.fragmentsAllowed]),
      let out = try? JSONSerialization.data(withJSONObject: value, options: [.prettyPrinted, .withoutEscapingSlashes, .fragmentsAllowed])
    else { return args }
    return String(decoding: out, as: UTF8.self)
  }
}

/// JSON read into an ArgNode with each object's fields in the order the text gives them, which Foundation's
/// readers do not keep. Nothing for text that is not one whole JSON value.
private struct OrderedJSON {
  private let bytes: [UInt8]
  private var at = 0

  init(_ bytes: [UInt8]) {
    self.bytes = bytes
  }

  mutating func document() -> ArgNode? {
    guard let value = value() else { return nil }
    space()
    return at == bytes.count ? value : nil
  }

  private mutating func space() {
    while at < bytes.count, [0x20, 0x0A, 0x0D, 0x09].contains(bytes[at]) { at += 1 }
  }

  private mutating func value() -> ArgNode? {
    space()
    guard at < bytes.count else { return nil }
    switch bytes[at] {
    case UInt8(ascii: "{"): return object()
    case UInt8(ascii: "["): return list()
    case UInt8(ascii: "\""): return string().map(ArgNode.text)
    default: return literal()
    }
  }

  private mutating func object() -> ArgNode? {
    at += 1
    var fields: [ArgNode.Field] = []
    space()
    if at < bytes.count, bytes[at] == UInt8(ascii: "}") {
      at += 1
      return .fields(fields)
    }
    while true {
      space()
      guard at < bytes.count, bytes[at] == UInt8(ascii: "\""), let key = string() else { return nil }
      space()
      guard at < bytes.count, bytes[at] == UInt8(ascii: ":") else { return nil }
      at += 1
      guard let v = value() else { return nil }
      fields.append(.init(key: key, value: v))
      space()
      guard at < bytes.count else { return nil }
      if bytes[at] == UInt8(ascii: ",") {
        at += 1
      } else if bytes[at] == UInt8(ascii: "}") {
        at += 1
        return .fields(fields)
      } else {
        return nil
      }
    }
  }

  private mutating func list() -> ArgNode? {
    at += 1
    var items: [ArgNode] = []
    space()
    if at < bytes.count, bytes[at] == UInt8(ascii: "]") {
      at += 1
      return .list(items)
    }
    while true {
      guard let v = value() else { return nil }
      items.append(v)
      space()
      guard at < bytes.count else { return nil }
      if bytes[at] == UInt8(ascii: ",") {
        at += 1
      } else if bytes[at] == UInt8(ascii: "]") {
        at += 1
        return .list(items)
      } else {
        return nil
      }
    }
  }

  /// A string's text, its escapes read by Foundation, which knows them all.
  private mutating func string() -> String? {
    let start = at
    at += 1
    while at < bytes.count {
      if bytes[at] == UInt8(ascii: "\\") {
        at += 2
        continue
      }
      if bytes[at] == UInt8(ascii: "\"") {
        at += 1
        return try? JSONDecoder().decode(String.self, from: Data(bytes[start..<at]))
      }
      at += 1
    }
    return nil
  }

  /// A number, true, false or null, as written.
  private mutating func literal() -> ArgNode? {
    let start = at
    while at < bytes.count, !(Set(",]} \n\r\t".utf8)).contains(bytes[at]) { at += 1 }
    let word = String(decoding: bytes[start..<at], as: UTF8.self)
    if word == "true" || word == "false" || word == "null" || Double(word) != nil { return .plain(word) }
    return nil
  }
}

/// The words and symbols an ask's card is drawn with, apart from the views so they can be tested.
public enum AskWords {
  /// A line as one string with its keys set in the monospaced face on a keycap's tint, a thin space either side.
  public static func attributed(_ line: StepLine) -> AttributedString {
    var out = AttributedString()
    for piece in line {
      switch piece {
      case .text(let text):
        out += AttributedString(text)
      case .key(let key):
        var cap = AttributedString("\u{2009}\(key)\u{2009}")
        cap.font = .kos(.detail, .medium, design: .monospaced)
        cap.backgroundColor = Theme.lineStrong.opacity(0.45)
        out += cap
      }
    }
    return out
  }

  /// A line as plain words, its keys as their caps.
  public static func plain(_ line: StepLine) -> String {
    line.map(\.words).joined()
  }

  /// The symbol for where an ask acts.
  /// A secret's fields in words, as the dashboard says them: "password", "card number and CVC".
  public static func secretFields(_ secret: ChatSecret) -> String? {
    let words = secret.fields.map { secretFieldWords[$0] ?? $0 }
    guard let last = words.last else { return nil }
    return words.count == 1 ? last : "\(words.dropLast().joined(separator: ", ")) and \(last)"
  }

  /// Where a secret goes, in words: "Into Safari on Studio MacBook", or the page's site.
  public static func secretPlace(_ secret: ChatSecret) -> String? {
    if let app = secret.app {
      let site = secret.origin.map { " on \($0.replacingOccurrences(of: "https://", with: ""))" } ?? ""
      return "Into \(app.name)\(site)\(secret.device.map { ", on \($0)" } ?? "")"
    }
    return secret.origin.map { "On \($0.replacingOccurrences(of: "https://", with: ""))" }
  }

  /// What a one-time code's box says it is for: where it goes, once, and for how long; never kept.
  public static func codeHelp(_ secret: ChatSecret) -> String {
    let site = secret.origin.map { " on \($0.replacingOccurrences(of: "https://", with: "").replacingOccurrences(of: "http://", with: ""))" }
    let place = site ?? secret.app.map { " into \($0.name)" } ?? ""
    return "\(secret.app == nil ? "Filled" : "Typed") once\(place) within \(OneTimeCode.minutes) minutes, and never saved. Or deny, and type it there yourself."
  }

  static let secretFieldWords = ["number": "card number", "cvc": "CVC", "name": "name on card", "text": "note", "token": "token"]

  public static func placeSymbol(_ tool: String) -> String {
    if tool.hasPrefix("computer.") { return "desktopcomputer" }
    if tool.hasPrefix("files.") || tool == "shell.run" || tool == "python.run" { return "folder" }
    if tool.hasPrefix("mcp."), tool.hasSuffix(".send_email") || tool.hasSuffix(".email_send") { return "envelope" }
    if tool.hasPrefix("mcp.") { return "server.rack" }
    return "globe"
  }

  /// An older host's reason as the card's risk: less what a place says, nothing for "risky tool".
  public static func risk(_ reason: String) -> String? {
    var said = reason
    if let range = said.range(of: ", in your Chrome", options: [.backwards, .anchored]) { said.removeSubrange(range) }
    if said == "risky tool" || (said.hasPrefix("on ") && !said.dropFirst(3).contains(" ")) || said.isEmpty { return nil }
    return said.prefix(1).uppercased() + said.dropFirst()
  }
}
