import Foundation
import Testing

@testable import DeviceCore

@Suite("The hidden apps, kept with the owner's rules")
struct HiddenAppsTests {
  /// A Keychain item and a preferences file, in memory.
  final class Kept {
    var item: Data?
    var preference: [String]?
    /// The Keychain gives nothing up and takes nothing.
    var refuses = false
    var saves = 0

    func keeper(paired: Bool = true) -> RulesKeeper {
      RulesKeeper(
        load: { self.refuses ? .refused : .init(self.item, paired: paired) },
        save: { rules in
          guard !self.refuses else { return false }
          self.item = rules.kept()
          self.saves += 1
          return true
        },
        oldHidden: { self.preference ?? [] }, moved: { self.preference = nil })
    }
  }

  /// Rules as an app from before the list was kept with them wrote them: a grant, a stop key, no list.
  static let before = Data(#"{"grants":{"grants":[{"kos":"dev_home","target":{"screen":{}},"name":"","since":0}]},"paused":false,"stopKey":"period"}"#.utf8)

  @Test("move out of preferences once: what the owner added is kept, and so are their grants and stop key")
  func moves() {
    let kept = Kept()
    kept.item = Self.before
    kept.preference = HiddenApps.standard + ["com.apple.MobileSMS"]
    let keeper = kept.keeper()
    #expect(keeper.hiddenApps == HiddenApps.standard + ["com.apple.MobileSMS"])
    #expect(keeper.rules.grants.grants.count == 1 && keeper.rules.stopKey == .period && !keeper.rules.paused)
    #expect(kept.preference == nil && kept.saves == 1)
    // The next launch reads it from the item, and writes nothing.
    #expect(kept.keeper().hiddenApps == keeper.hiddenApps)
    #expect(kept.saves == 1)
  }

  @Test("a preference written later changes nothing, now or at the next launch")
  func laterWrites() {
    let kept = Kept()
    kept.item = Self.before
    var keeper = kept.keeper()
    let changed = keeper.change { $0.hiddenApps = ["com.bitwarden.desktop"] }
    #expect(changed)
    for planted in [[], ["com.example.other"]] {
      kept.preference = planted
      #expect(keeper.hiddenApps == ["com.bitwarden.desktop"])
      #expect(kept.keeper().hiddenApps == ["com.bitwarden.desktop"])
    }
  }

  @Test("a preference that had lost a password app before the move does not unhide it")
  func plantedBefore() {
    let kept = Kept()
    kept.item = Self.before
    kept.preference = []
    #expect(kept.keeper().hiddenApps == HiddenApps.standard)
  }

  @Test("missing or corrupt, at least the standard apps are hidden, and nothing is written over what is there")
  func failsClosed() {
    for item in [nil, Data(), Data("{".utf8), Data(#"{"grants":{"grants":[]},"paused":false,"stopKey":"none","hiddenApps":"none"}"#.utf8)] as [Data?] {
      let kept = Kept()
      kept.item = item
      let keeper = kept.keeper()
      #expect(keeper.hiddenApps == HiddenApps.standard)
      #expect(keeper.rules.paused)
      #expect(kept.item == item && kept.saves == 0)
    }
  }

  @Test("a Keychain that refused at launch is asked again before a change, and each edit is made to the rules it holds")
  func refusedThenGiven() throws {
    let now = Date(timeIntervalSince1970: 0)
    let edits: [(inout OwnerRules) -> Void] = [
      { $0.hide("com.apple.mail") }, { $0.unhide("com.1password.1password") }, { $0.paused = false }, { $0.stopKey = .period },
      { $0.allow(.app(bundle: "com.apple.Notes", team: GrantTarget.appleSigner), for: "dev_home", name: "Notes", now: now) }, { $0.grants.remove(.screen, for: "dev_other") },
    ]
    for edit in edits {
      let kept = Kept()
      var rules = OwnerRules()
      rules.hiddenApps = HiddenApps.standard + ["com.apple.MobileSMS"]
      rules.stopKey = .period
      rules.grants.allow(.screen, for: "dev_home", name: "", now: now, hidden: { _ in false })
      kept.item = rules.kept()
      kept.refuses = true
      var keeper = kept.keeper()
      // What a window draws meanwhile, and what its owner then changes.
      #expect(keeper.refused && keeper.rules.paused && keeper.hiddenApps == HiddenApps.standard && keeper.rules.grants.grants.isEmpty)
      let whileRefused = keeper.change(edit)
      #expect(!whileRefused && keeper.rules.paused && kept.saves == 0)
      kept.refuses = false
      let changed = keeper.change(edit)
      // Told as a change even when the edit makes none: the rules in hand are the kept ones now, not the stand-ins.
      #expect(changed && !keeper.refused)
      #expect(keeper.hiddenApps.contains("com.apple.MobileSMS"))
      #expect(keeper.rules.grants.grants.contains { $0.kos == "dev_home" && $0.target == .screen })
      #expect(keeper.rules.stopKey == .period && !keeper.rules.paused)
      var expected = rules
      edit(&expected)
      #expect(keeper.rules == expected)
    }
  }

  @Test("the stop key is armed again when the rules come back, and the owner is told what was not kept until then")
  func backAgain() {
    let kept = Kept()
    kept.item = Self.before
    kept.refuses = true
    var keeper = kept.keeper()
    var armed = Followed<StopKey>()
    // At launch: the stand-in rules set none.
    let first = armed.changed(keeper.rules.stopKey)
    #expect(first && keeper.rules.stopKey == .none)
    let hidden = keeper.change { $0.hide("com.apple.mail") }
    let meanwhile = armed.changed(keeper.rules.stopKey)
    #expect(!hidden && keeper.problem != nil && !meanwhile)
    kept.refuses = false
    // Turning the pause off changes nothing in the kept rules, and brings them back.
    let back = keeper.change { $0.paused = false }
    #expect(back && keeper.problem == nil)
    let another = armed.changed(keeper.rules.stopKey)
    #expect(another && keeper.rules.stopKey == .period)
    let same = armed.changed(keeper.rules.stopKey)
    #expect(!same)
  }

  @Test("a change the Keychain reads and will not keep is said, until one is kept")
  func unkept() {
    let kept = Kept()
    kept.item = Self.before
    var keeper = kept.keeper()
    kept.refuses = true
    let changed = keeper.change { $0.hide("com.apple.mail") }
    // Not the refusal: KOS is not paused by it, and the pause switch says nothing of it.
    #expect(!changed && keeper.problem != nil && keeper.problem != RulesKeeper.refusal && !keeper.refused && !keeper.hiddenApps.contains("com.apple.mail"))
    kept.refuses = false
    let again = keeper.change { $0.hide("com.apple.mail") }
    #expect(again && keeper.problem == nil)
    kept.refuses = true
    _ = keeper.change { $0.hide("com.apple.Notes") }
    #expect(keeper.problem != nil)
    keeper.read()
    #expect(keeper.problem == nil)
  }

  @Test("a removed KOS's grants go, and the owner is told when the store will not let go of them")
  func dropsGrants() {
    let kept = Kept()
    kept.item = Self.before
    var keeper = kept.keeper()
    #expect(!keeper.rules.grants.grants.isEmpty)
    kept.refuses = true
    var dropped = keeper.dropGrants(of: "dev_home")
    #expect(!dropped && !keeper.rules.grants.grants.isEmpty)
    #expect(keeper.problem?.contains("removed KOS's grants") == true)
    kept.refuses = false
    dropped = keeper.dropGrants(of: "dev_home")
    #expect(dropped && keeper.rules.grants.grants.isEmpty && keeper.problem == nil)
    #expect(OwnerRules.read(kept.item).grants.grants.isEmpty)
  }

  @Test("a store that refuses to be read is never written, though it would take a write")
  func neverOverRefused() {
    var saved = 0
    var keeper = RulesKeeper(load: { .refused }, save: { _ in saved += 1; return true }, oldHidden: { [] }, moved: {})
    let changed = keeper.change { $0.paused = false }
    keeper.keep()
    #expect(!changed && saved == 0 && keeper.rules.paused)
  }

  @Test("a Mac not paired yet makes no item for the list until the owner changes it or pairs")
  func unpaired() {
    let kept = Kept()
    kept.preference = ["com.apple.mail"]
    var keeper = kept.keeper(paired: false)
    #expect(keeper.hiddenApps == HiddenApps.standard + ["com.apple.mail"] && !keeper.rules.paused)
    #expect(kept.item == nil && kept.preference != nil)
    keeper.keep()
    #expect(kept.item != nil && kept.preference == nil)
    #expect(kept.keeper().hiddenApps == HiddenApps.standard + ["com.apple.mail"])
  }

  @Test("a paired Mac with no rules comes up paused at every launch until the owner ends it, and then no more")
  func missingRules() {
    let kept = Kept()
    #expect(kept.keeper().rules.paused)
    #expect(kept.keeper().rules.paused && kept.saves == 0)
    var keeper = kept.keeper()
    let ended = keeper.change { $0.paused = false }
    #expect(ended && !keeper.rules.paused)
    for _ in 0..<3 { #expect(!kept.keeper().rules.paused) }
    // Taken away after all that, they pause it again.
    kept.item = nil
    #expect(kept.keeper().rules.paused)
  }

  @Test("rules written before the first pairing is kept are there at the next launch, not paused")
  func beforeTheFirstPairing() {
    let kept = Kept()
    var keeper = kept.keeper(paired: false)
    keeper.keep()
    #expect(!kept.keeper(paired: true).rules.paused)
  }

  @Test("compare whatever the case, and are listed once")
  func compare() {
    #expect(HiddenApps.once(["com.Apple.Mail", "com.apple.mail", "a.b"]) == ["com.Apple.Mail", "a.b"])
    #expect(HiddenApps.contains("COM.APPLE.passwords", in: HiddenApps.standard))
    #expect(!HiddenApps.contains(nil, in: HiddenApps.standard) && !HiddenApps.contains("com.apple.mail", in: HiddenApps.standard))
  }
}
