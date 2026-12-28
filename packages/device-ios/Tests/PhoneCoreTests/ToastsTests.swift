import Foundation
import Testing

@testable import PhoneCore

/// What a screen reader is told of a toast, and how long one stays.
@MainActor
@Suite("Toasts")
struct ToastsTests {
  @Test("each is announced once, as it is raised, and what did not go over anything else")
  func announced() {
    var said: [AttributedString] = []
    let toasts = Toasts(sleep: { _ in }, announce: { said.append($0) })
    toasts.say(.init("Restored Garden"))
    toasts.say(.init("Couldn't restore Garden.", tone: .warn))
    toasts.dismiss()
    #expect(said.map { String($0.characters) } == ["Restored Garden", "Couldn't restore Garden."])
    #expect(said.map(\.accessibilitySpeechAnnouncementPriority) == [nil, .high])
  }

  @Test("it stays long enough to reach its button by ear", arguments: [(false, 3), (true, 10)])
  func stays(assisted: Bool, seconds: Int) async {
    let (waits, wait) = AsyncStream.makeStream(of: Duration.self)
    let toasts = Toasts(sleep: { wait.yield($0) }, assisted: { assisted }, announce: { _ in })
    toasts.say(.init("Restored Garden"))
    #expect(await waits.first { _ in true } == .seconds(seconds))
  }
}
