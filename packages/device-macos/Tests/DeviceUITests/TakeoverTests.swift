import Testing

@testable import DeviceUI

/// What of the owner's hand takes the Mac over from KOS: a click or a key always; a move or a scroll only as they chose.
@Suite("Taking over")
struct TakeoverTests {
  @Test func eachChoiceTakesWhatItSays() {
    #expect(Takeover.deliberate.travel == 40)
    #expect(!Takeover.deliberate.scrollTakesOver)
    #expect(Takeover.clicksAndKeys.travel == nil)
    #expect(!Takeover.clicksAndKeys.scrollTakesOver)
    #expect(Takeover.anyMove.travel == 6)
    #expect(Takeover.anyMove.scrollTakesOver)
  }

  @Test func anOwnerWhoNeverChoseGetsClicksAndKeys() {
    #expect(Takeover.standard == .clicksAndKeys)
    #expect(Takeover(kept: nil) == .clicksAndKeys)
    #expect(Takeover(kept: "wheel") == .clicksAndKeys)
  }

  @Test func aChoiceTheOwnerMadeIsKept() {
    // A real move was the default before; an owner who chose it, so it was kept, still has it.
    #expect(Takeover(kept: "deliberate") == .deliberate)
    #expect(Takeover(kept: "anyMove") == .anyMove)
    #expect(Takeover(kept: "clicksAndKeys") == .clicksAndKeys)
  }
}
