import AppKit
import DeviceCore
import DeviceKit
import Foundation
import PhoneCore
import SwiftUI
import Testing

@testable import PhoneUI

/// The box in every state it stands in, whole screen: at rest, with words to its limit, spoken to, over a
/// turn, carrying files, offline, and in large text.
extension RenderTests {
  static let one = "Book a table for two on Friday"
  static let four =
    "Move the bike service to Sunday at nine, tell Sam we can ride after that, then book Lucia's for four people at half past seven, near the window if they still have it"
  static let many = four + ". " + four + ". " + four + "."

  private func chatting(_ speech: RenderSpeech? = nil) -> Phone {
    let phone = Phone.preview(recognizer: speech ?? RenderSpeech())
    conversation(phone)
    return phone
  }

  /// Its height, the foot's room included, on the narrower phone.
  private func height(_ phone: Phone, width: CGFloat = 390) -> CGFloat {
    NSHostingView(rootView: Composer(chat: phone.chat, voice: phone.voice, tray: phone.tray).frame(width: width)).fittingSize.height
  }

  private static var timed: ChatMode { ChatMode(.auto, until: .at(Date().addingTimeInterval(7 * 3600 + 40 * 60))) }

  private func work(_ phone: Phone) {
    phone.chat.say("Book it for Sunday then")
    phone.chat.status(taken: false, story: .some("› Read the calendar"), error: nil, said: "Book it for Sunday then", conversation: "phone:owner")
  }

  /// KOS starting to work takes room from the row, never adds a line to the box.
  @Test func theBoxAtRestKeepsItsHeightAsKOSWorks() {
    defer { KOSType.scale = nil }
    for scale in [1, 1.35, 2.35] {
      KOSType.scale = scale
      for mode in [ChatMode.ask, Self.timed] {
        for width in [375.0, 390, 430] {
          let phone = chatting()
          phone.chat.show(conversation: "phone:owner", title: "Saturday plans", lines: phone.chat.lines, mode: mode)
          let idle = height(phone, width: width)
          work(phone)
          #expect(phone.chat.stoppable)
          #expect(height(phone, width: width) == idle, "\(mode.mode) on \(width) at \(scale)")
        }
      }
    }
  }

  @Test func theBoxIsOneRowAtRestAndStopsGrowing() throws {
    struct Shared: Decodable {
      struct Look: Decodable {
        struct Phone: Decodable { let height, radius: CGFloat }
        let phone: Phone
      }
      let look: Look
    }
    let table = URL(fileURLWithPath: #filePath).deletingLastPathComponent().appendingPathComponent("../../../shared/fixtures/composer.json").standardized
    let look = try JSONDecoder().decode(Shared.self, from: Data(contentsOf: table)).look.phone
    let phone = chatting()
    #expect(height(phone) == 56)
    phone.chat.draft = Self.one
    let line = height(phone)
    // The foot's room is 8 of it.
    #expect(line == look.height + 8 && Composer.radius == look.radius)
    phone.chat.draft = Self.many
    let most = height(phone)
    #expect(most > line)
    phone.chat.draft = Self.many + Self.many
    #expect(height(phone) == most)
  }

  /// The box in the approved picture's states and the rest that a phone can be in.
  @Test func theBoxInEveryState() async throws {
    typealias Case = (name: String, auto: Bool, set: (Phone, RenderSpeech) async -> Void)
    func listen(_ phone: Phone, _ speech: RenderSpeech, _ words: String?) async {
      for _ in 0..<20 { await Task.yield() }
      if let words { speech.heard?(words, false) }
    }
    let typed = "And match the legend", heard = "Make the chart on slide three"
    let cases: [Case] = [
      ("01-empty", false, { _, _ in }),
      ("02-typed", false, { phone, _ in phone.chat.draft = typed }),
      ("03-working", false, { phone, _ in work(phone) }),
      ("04-working-typed", false, { phone, _ in work(phone); phone.chat.draft = typed }),
      ("05-auto", true, { _, _ in }),
      ("06-dictating", false, { phone, speech in phone.voice.press(); await listen(phone, speech, heard) }),
      ("07-hands-free", false, { phone, speech in phone.voice.startHandsFree(); await listen(phone, speech, heard) }),
      ("08-heard", false, { phone, _ in phone.chat.join(heard, duringSession: false) }),
      ("10-auto-typed-working", true, { phone, _ in work(phone); phone.chat.draft = typed }),
      ("11-dictating-working-auto", true, { phone, speech in work(phone); phone.voice.press(); await listen(phone, speech, heard) }),
      ("12-hands-free-waiting", false, { phone, speech in phone.voice.startHandsFree(); await listen(phone, speech, nil) }),
      ("13-hands-free-typed", false, { phone, speech in work(phone); phone.chat.draft = typed; phone.voice.startHandsFree(); await listen(phone, speech, nil) }),
      ("14-muted", true, { phone, speech in phone.voice.startHandsFree(); await listen(phone, speech, nil); phone.voice.mute() }),
      ("15-adding", false, { phone, speech in phone.chat.join(heard, duringSession: false); phone.voice.add(); await listen(phone, speech, "a bar chart") }),
      ("16-heard-auto-working", true, { phone, _ in work(phone); phone.chat.join(heard, duringSession: false) }),
      ("19-auto-working", true, { phone, _ in work(phone) }),
      ("20-offline", false, { phone, _ in phone.chat.link = .offline("KOS is not answering.") }),
      ("22-offline-auto", true, { phone, _ in phone.chat.link = .offline("KOS is not answering.") }),
      ("23-heard-muted", true, { phone, speech in work(phone); phone.chat.join(heard, duringSession: false); phone.voice.startHandsFree(); await listen(phone, speech, nil); phone.voice.mute() }),
      ("24-carried", false, { phone, speech in phone.voice.startHandsFree(); await listen(phone, speech, heard); phone.voice.mute(); phone.voice.unmute(); await listen(phone, speech, "a bar chart"); phone.chat.error = nil }),
      ("21-offline-typed", true, { phone, _ in phone.chat.draft = typed; phone.chat.link = .offline("KOS is not answering.") }),
    ]
    for one in cases {
      let speech = RenderSpeech(), phone = chatting(speech)
      models(phone)
      if one.auto { phone.chat.show(conversation: "phone:owner", title: "Saturday plans", lines: phone.chat.lines, mode: Self.timed) }
      await one.set(phone, speech)
      for (screen, width) in [("320", 320.0), ("430", 430)] {
        for theme in ["dark", "light"] {
          try draw("one-\(one.name)", phone: (screen, CGSize(width: width, height: 260)), theme: theme) {
            VStack(spacing: 0) {
              Spacer(minLength: 0)
              Composer(chat: phone.chat, voice: phone.voice, tray: phone.tray)
            }
            .background(Theme.bg)
          }
        }
      }
    }
    let phone = chatting()
    models(phone)
    try render("one-17-menu-ask") { MenuSheet(chat: phone.chat) }
    phone.chat.show(conversation: "phone:owner", title: "Saturday plans", lines: phone.chat.lines, mode: Self.timed)
    try render("one-09-menu") { MenuSheet(chat: phone.chat) }
    // More models than the screen: the sheet scrolls as a menu does.
    phone.chat.models(.init(current: "model-3", choices: (1...24).map { "model-\($0)" }))
    try render("one-25-menu-long") { MenuSheet(chat: phone.chat) }
  }

  private func models(_ phone: Phone) {
    phone.chat.models(.init(current: "", choices: ["", "sonnet", "haiku"], labels: ["": "Default: Opus 5.5", "sonnet": "Sonnet 5.5", "haiku": "Haiku 5.5"]))
  }

  @Test func theBoxAtRestAndWithWords() throws {
    let phone = chatting()
    try render("box-empty") { Tabbed { ChatScreen(phone: phone) } }
    phone.chat.draft = Self.one
    try render("box-one") { Tabbed { ChatScreen(phone: phone) } }
    try render("box-keyboard") { Typed { ChatScreen(phone: phone) } }
    phone.chat.draft = Self.four
    try render("box-four") { Tabbed { ChatScreen(phone: phone) } }
    phone.chat.draft = Self.many
    try render("box-limit") { Tabbed { ChatScreen(phone: phone) } }
    try render("box-limit-keyboard") { Typed { ChatScreen(phone: phone) } }
  }

  @Test func theBoxWithHeardWords() throws {
    let phone = chatting()
    phone.chat.sayHeard(Self.four)
    phone.chat.giveBack("The line to KOS dropped. Your words are back in the box.")
    try render("box-heard") { Tabbed { ChatScreen(phone: phone) } }
    // Auto counting down leaves the mark the waveform alone.
    phone.chat.show(
      conversation: "phone:owner", title: "Saturday plans", lines: phone.chat.lines,
      mode: Self.timed)
    try render("box-heard-auto") { Tabbed { ChatScreen(phone: phone) } }
  }

  @Test func theBoxListening() async throws {
    let speech = RenderSpeech()
    let phone = chatting(speech)
    phone.voice.press()
    for _ in 0..<20 { await Task.yield() }
    try render("box-listening-first") { Tabbed { ChatScreen(phone: phone) } }
    for (name, loud) in [("soft", 0.015), ("normal", 0.05), ("loud", 0.2)] {
      speech.speak(loud, to: phone.voice)
      // The Mac it is drawn on may have Reduce Motion on, as GitHub's do.
      try render("box-listening-\(name)") { Tabbed { ChatScreen(phone: phone) }.environment(\._accessibilityReduceMotion, false) }
    }
    speech.heard?(Self.four, false)
    try render("box-listening") { Tabbed { ChatScreen(phone: phone) } }
  }

  @Test func theBoxWhileKOSWorks() throws {
    let phone = chatting()
    phone.chat.say("Book it for Sunday then")
    try render("box-sending") { Tabbed { ChatScreen(phone: phone) } }
    work(phone)
    #expect(phone.chat.busy)
    try render("box-working") { Tabbed { ChatScreen(phone: phone) } }
    phone.chat.draft = "And tell Sam"
    try render("box-working-typed") { Tabbed { ChatScreen(phone: phone) } }
  }

  @Test func theBoxOfflineAndNoticed() throws {
    let phone = chatting()
    phone.chat.draft = Self.one
    phone.chat.link = .offline("KOS is not answering.")
    phone.chat.giveBack("The line to KOS dropped. Your words are back in the box.")
    try render("box-offline") { Tabbed { ChatScreen(phone: phone) } }
    let empty = chatting()
    empty.voice.note = "Heard nothing."
    try render("box-note") { Tabbed { ChatScreen(phone: empty) } }
  }

  @Test func theBoxInLargeText() throws {
    defer { KOSType.scale = nil }
    let phone = chatting()
    phone.chat.sayHeard("Remind me to call the bike shop")
    phone.chat.giveBack("Your words are back in the box.")
    let empty = chatting()
    for (name, scale) in [("large", 1.35), ("largest", 2.35)] {
      KOSType.scale = scale
      try render("box-text-\(name)") { Tabbed { ChatScreen(phone: phone) } }
      try render("box-text-\(name)-empty") { Tabbed { ChatScreen(phone: empty) } }
    }
    // Counting down, with heard words, at rest and over a turn: the row at its fullest.
    for phone in [phone, empty] {
      phone.chat.show(conversation: "phone:owner", title: "Saturday plans", lines: phone.chat.lines, mode: Self.timed)
    }
    try render("box-text-largest-auto") { Tabbed { ChatScreen(phone: phone) } }
    try render("box-text-largest-auto-empty") { Tabbed { ChatScreen(phone: empty) } }
    phone.chat.status(taken: false, story: .some("› Read the calendar"), error: nil, said: "Book it", conversation: "phone:owner")
    work(empty)
    try render("box-text-largest-auto-working") { Tabbed { ChatScreen(phone: phone) } }
    try render("box-text-largest-auto-working-empty") { Tabbed { ChatScreen(phone: empty) } }
  }

  /// The owner has the Mac and no turn runs; and Auto counting down over a turn, where the hint gives way.
  @Test func theBoxHeldAndInAuto() throws {
    let held = chatting()
    held.chat.status(taken: false, story: nil, error: nil, said: nil, conversation: "phone:owner", held: true)
    #expect(held.chat.heldByOwner && !held.chat.busy)
    try render("box-held") { Tabbed { ChatScreen(phone: held) } }
    let auto = chatting()
    auto.chat.show(conversation: "phone:owner", title: "Saturday plans", lines: auto.chat.lines, mode: Self.timed)
    try render("box-auto") { Tabbed { ChatScreen(phone: auto) } }
    work(auto)
    try render("box-auto-working") { Tabbed { ChatScreen(phone: auto) } }
  }
}

/// The page over the keyboard, which takes the tabs' place.
struct Typed<Content: View>: View {
  @ViewBuilder let content: () -> Content

  var body: some View {
    VStack(spacing: 0) {
      content().frame(maxHeight: .infinity)
      Theme.lineStrong.frame(height: 302 + PhoneFrame<Content>.bottom).padding(.bottom, -PhoneFrame<Content>.bottom)
    }
  }
}
