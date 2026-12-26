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

  private static let timed = ChatMode(.auto, until: .at(Date().addingTimeInterval(7 * 3600 + 40 * 60 + 20)))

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

  @Test func theBoxIsOneRowAtRestAndStopsGrowing() {
    let phone = chatting()
    #expect(height(phone) == 56)
    phone.chat.draft = Self.one
    let line = height(phone)
    #expect(line > 56 && line < 100)
    phone.chat.draft = Self.many
    let most = height(phone)
    #expect(most > line)
    phone.chat.draft = Self.many + Self.many
    #expect(height(phone) == most)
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
