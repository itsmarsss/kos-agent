import DeviceCore
import DeviceKit
import SwiftUI
import Testing

@testable import PhoneCore
@testable import PhoneUI

/// A toast on every kind of page: under its head, and under the row of controls that follows it.
extension RenderTests {
  @Test func toastsOnThePages() async throws {
    let phone = await calendarPhone(span: .agenda)
    let board = phone.board
    conversation(phone)
    board.inbox.waiting.value = try Self.inbox()
    board.gallery.all.value = try Self.read(Routes.List<Routes.Artifact>.self, Self.artifacts).items
    board.projects.list.value = try (1...8).map {
      try Self.read(Routes.Project.self, #"{"slug":"p\#($0)","name":"Bed \#($0)","type":"tracker","status":"active","lastTouchedAt":\#(Self.ago(12))}"#)
    }
    board.memory.claims.value = try Self.read(
      Routes.Memory.self,
      #"{"facts":[{"id":1,"key":"home.city","value":"Toronto, since March 2025","kind":"fact","scope":"global","source":"c_1","tags":["home"],"pinned":false,"trust":"owner","updatedAt":\#(Self.ago(30))}],"tags":[]}"#).facts
    board.toasts.say(.init("Couldn't approve email.send. KOS didn't answer in time. Try again.", tone: .warn))
    try toast("chat", phone) { Tabbed { ChatScreen(phone: phone) } }
    try toast("inbox", phone) { Tabbed(tab: .inbox) { InboxScreen(inbox: board.inbox) } }
    try toast("artifacts", phone) { Tabbed(tab: .artifacts) { GalleryScreen(gallery: board.gallery, projects: board.projects.list, shelf: phone.artifacts) } }
    try toast("projects", phone) { Tabbed(tab: .projects) { ProjectsScreen(projects: board.projects) } }
    try toast("memory", phone) { Tabbed(tab: .more) { MemoryScreen(memory: board.memory) } }
    try toast("calendar", phone) { Tabbed(tab: .more) { CalendarScreen(calendar: board.calendar, toasts: board.toasts) } }
    phone.chat.link = .removed
    try toast("chat-removed", phone) { Tabbed { ChatScreen(phone: phone) } }
    KOSType.scale = 2
    defer { KOSType.scale = nil }
    try toast("artifacts-accessibility-text", phone) { Tabbed(tab: .artifacts) { GalleryScreen(gallery: board.gallery, projects: board.projects.list, shelf: phone.artifacts) } }
    try toast("calendar-accessibility-text", phone) { Tabbed(tab: .more) { CalendarScreen(calendar: board.calendar, toasts: board.toasts) } }
  }

  private func toast<V: View>(_ name: String, _ phone: Phone, _ view: @escaping () -> V) throws {
    for theme in ["dark", "light"] {
      try draw("toast-\(name)", phone: Self.phones[0], theme: theme, settles: true) {
        view().environment(\.toasts, phone.board.toasts).environment(\._accessibilityReduceMotion, true)
      }
    }
  }
}
