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
        load: { self.refuses ? .init(Data()) : .init(self.item, paired: paired) },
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

  @Test("a Keychain that refused at launch is asked again before a change, so the change writes over nothing it holds")
  func refusedThenGiven() {
    let kept = Kept()
    var rules = OwnerRules()
    rules.hiddenApps = HiddenApps.standard + ["com.apple.MobileSMS"]
    rules.stopKey = .period
    kept.item = rules.kept()
    kept.refuses = true
    var keeper = kept.keeper()
    #expect(keeper.rules.paused && keeper.hiddenApps == HiddenApps.standard)
    let refused = keeper.change { $0.paused = false }
    #expect(!refused && keeper.rules.paused)
    kept.refuses = false
    let changed = keeper.change { $0.hiddenApps?.append("com.apple.mail") }
    #expect(changed)
    #expect(keeper.hiddenApps == HiddenApps.standard + ["com.apple.MobileSMS", "com.apple.mail"])
    #expect(keeper.rules.stopKey == .period && !keeper.rules.paused)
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

  @Test("compare whatever the case, and are listed once")
  func compare() {
    #expect(HiddenApps.once(["com.Apple.Mail", "com.apple.mail", "a.b"]) == ["com.Apple.Mail", "a.b"])
    #expect(HiddenApps.contains("COM.APPLE.passwords", in: HiddenApps.standard))
    #expect(!HiddenApps.contains(nil, in: HiddenApps.standard) && !HiddenApps.contains("com.apple.mail", in: HiddenApps.standard))
  }
}
