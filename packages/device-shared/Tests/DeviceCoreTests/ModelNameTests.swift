import Foundation
import Testing

@testable import DeviceCore

/// A model's name in a chip, as the dashboard's says it (chatmodel.test.ts), and Auto's where there is little room.
@Suite("Chip words")
struct ModelNameTests {
  @Test func theDefaultByItsNameAlone() {
    #expect(ModelName.plain("Default: Opus 5.5 with 1M context") == "Opus 5.5 with 1M context")
    #expect(ModelName.standing("Default: Opus 5.5")?.line == "Default" && ModelName.standing("Default: Opus 5.5")?.now == "Opus 5.5" && ModelName.standing("Opus 5.5") == nil)
    #expect(ModelName.plain("Sonnet 5") == "Sonnet 5")
  }

  @Test func aNameWithoutWhatItAdds() {
    let names = [
      "Opus 5 with 1M context": "Opus 5", "Sonnet 5 (new)": "Sonnet 5", "Large model · for most work": "Large model",
      "gpt-4o-2024-08-06": "gpt-4o", "claude-opus-4-20250514": "claude-opus-4", "gpt-5.5": "gpt-5.5", "(new)": "(new)",
    ]
    for (name, brief) in names { #expect(ModelName.brief(name) == brief) }
  }

  @Test func autoByItsTimeAlone() {
    let now = Date()
    #expect(ChatMode.ask.brief(now: now) == "Ask")
    #expect(ChatMode(.auto).brief(now: now) == "Auto")
    #expect(ChatMode(.auto, until: .task).brief(now: now) == "This task")
    #expect(ChatMode(.auto, until: .at(now.addingTimeInterval(7 * 3600 + 40 * 60))).brief(now: now) == "7h 40m")
    #expect(ChatMode(.auto, until: .at(now.addingTimeInterval(30))).brief(now: now) == "<1m")
  }
}
