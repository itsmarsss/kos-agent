import DeviceCore
import DeviceUI
import Foundation
import Testing

@testable import KOSDevice

/// What an owner set in an older version still reads, under the keys it was kept by, and stays theirs. The rules are in
/// hand here, never in a Keychain, and the preferences in a domain of the test's own.
@MainActor
@Suite("Settings kept by an older version")
struct SettingsTests {
  private final class Kept {
    let defaults: UserDefaults
    private let name = "kos-device-test-\(UUID().uuidString)"
    var rules: OwnerRules

    init(rules: OwnerRules) {
      defaults = UserDefaults(suiteName: name)!
      self.rules = rules
    }

    @MainActor
    func settings() -> Settings {
      Settings(defaults: defaults, loadRules: { RulesKeeper.Loaded(self.rules.kept()) }, saveRules: { self.rules = $0; return true })
    }

    deinit { defaults.removePersistentDomain(forName: name) }
  }

  private static let team = "ABCDE12345"

  private func kept() -> Kept {
    var rules = OwnerRules()
    rules.hiddenApps = ["com.example.vault"]
    rules.paused = true
    rules.stopKey = .period
    rules.allow(.app(bundle: "com.example.sheets", team: Self.team), for: "d1", name: "Sheets", now: Date(timeIntervalSince1970: 0))
    return Kept(rules: rules)
  }

  @Test func everyOldValueStillReads() {
    let kept = kept()
    for (key, value) in [
      "askBeforeEachSession": false, "askBeforeEachSessionByKOS": ["d1": true], "longestSessionMinutes": 240, "promptWaitSeconds": 120,
      "idleMinutes": 10, "connectWhenOpened": false, "takeover": "anyMove", "pace": "quick", "sounds": false, "timeInMenuBar": false,
      "theme": "light", "talkKey": "alt+cmd+j", "speechOnAppleServers": true, "voiceOnlyStopInSession": true,
    ] as [String: Any] { kept.defaults.set(value, forKey: key) }
    let settings = kept.settings()
    #expect(settings.askFirst(for: "d1") && !settings.askFirst(for: "d2"))
    #expect(settings.longestMinutes == 240 && settings.promptWaitSeconds == 120 && settings.idleMinutes == 10)
    #expect(!settings.connectWhenOpened && !settings.sounds && !settings.timeInMenuBar)
    #expect(settings.takeover == .anyMove && settings.pace == .quick && settings.theme == .light)
    #expect(settings.talkKey == "alt+cmd+j" && settings.speechServers && settings.onlyStopInSession)
    #expect(settings.pausedHere && settings.stopKey == .period && settings.isHidden("com.example.vault"))
    #expect(settings.grants.grants.map(\.name) == ["Sheets"])
    // The chat window's key was never kept: ⌥⌘K, as it was.
    #expect(settings.chatKey == nil)
    #expect(ChatKey.bind(kept: settings.chatKey, systemHas: { _ in false }, register: { _ in true }).combo == OwnKeys.chat)
  }

  @Test func whatWasNeverSetIsAsItWas() {
    let kept = Kept(rules: OwnerRules())
    let settings = kept.settings()
    #expect(settings.askFirst(for: "d1") && settings.connectWhenOpened && settings.sounds && settings.timeInMenuBar)
    #expect(settings.longestMinutes == 60 && settings.promptWaitSeconds == 60 && settings.idleMinutes == 3)
    #expect(settings.takeover == .clicksAndKeys && settings.pace == .shown && settings.theme == .dashboard)
    #expect(settings.talkKey == nil && !settings.speechServers && !settings.onlyStopInSession && settings.stopKey == .none && !settings.pausedHere)
  }

  /// Each is kept under the key an older version reads, so going back loses nothing either.
  @Test func aChangeIsKeptWhereItWas() {
    let kept = kept()
    let settings = kept.settings()
    var told = 0
    settings.onChange = { told += 1 }
    settings.setAskFirst(false, for: "d1")
    settings.takeover = .deliberate
    settings.chatKey = "alt+cmd+j"
    settings.stopKey = .escape
    settings.pausedHere = false
    #expect(told == 5)
    #expect(kept.defaults.dictionary(forKey: "askBeforeEachSessionByKOS") as? [String: Bool] == ["d1": false])
    #expect(kept.defaults.string(forKey: "takeover") == "deliberate" && kept.defaults.string(forKey: "chatKey") == "alt+cmd+j")
    #expect(kept.rules.stopKey == .escape && !kept.rules.paused && kept.rules.grants.grants.count == 1)
    settings.chatKey = nil
    #expect(kept.settings().chatKey == "", "none is a choice, and not the standard again")
  }
}
