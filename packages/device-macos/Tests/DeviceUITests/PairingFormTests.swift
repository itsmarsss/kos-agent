import DeviceCore
import Testing

@testable import DeviceUI

@MainActor
@Suite("The pairing form")
struct PairingFormTests {
  private static let pin = "5M0IYxHO9_X0el-UCBYbsqpoA5nBtVocc3d18qMjq2I"
  private static let pasted = "kos-device://pair?url=https%3A%2F%2Fkos.example.ts.net&code=K7QX-M2PA"

  @Test func aPastedLinkLeavesThePlainAddressAndTheCode() throws {
    let model = HomeModel()
    model.address = Self.pasted
    #expect(model.address == "https://kos.example.ts.net")
    #expect(model.code == "K7QX-M2PA")
    #expect(model.devicesPage?.absoluteString == "https://kos.example.ts.net/#/settings/devices")
    #expect(!model.noteFailed)
    #expect(try model.entered() == PairingLink(address: KOSAddress("https://kos.example.ts.net"), code: "K7QX-M2PA"))
  }

  @Test func aSecondLinkTakesTheFirstOnesPlace() throws {
    let model = HomeModel()
    model.kos = [KOSEntry(id: "d1", host: "kos.example.ts.net", dashboard: nil, deviceName: "Mac", link: .connected, askFirst: true)]
    model.showPairing = true
    model.address = Self.pasted
    model.address = "kos-device://pair?url=https://work.example.ts.net&code=AAAA-BBBB"
    #expect(try model.entered() == PairingLink(address: KOSAddress("https://work.example.ts.net"), code: "AAAA-BBBB"))
    // The same KOS again with a new code, opened this time.
    model.open(try #require(try PairingLink.parse("kos-device://pair?url=https://work.example.ts.net&code=CCCC-DDDD")))
    #expect(model.address == "https://work.example.ts.net")
    #expect(model.code == "CCCC-DDDD")
  }

  @Test func anOpenedLinkShowsTheFormAndWaitsForPair() throws {
    let model = HomeModel()
    model.page = .settings
    let link = try #require(try PairingLink.parse(Self.pasted))
    model.open(link)
    #expect(model.page == .home)
    #expect(model.showPairing)
    #expect(!model.busy)
    #expect(try model.entered() == link)
  }

  @Test func aLinkForAnotherKOSDoesNotTakeAReadyFormsPlace() throws {
    let model = HomeModel()
    model.address = Self.pasted
    let other = try #require(try PairingLink.parse("kos-device://pair?url=https://work.example.ts.net&code=AAAA-BBBB"))
    model.open(other)
    #expect(try model.entered().address.display == "kos.example.ts.net")
    #expect(model.code == "K7QX-M2PA")
    #expect(model.note == "A link for work.example.ts.net was opened. Clear the address, then open it again.")
    #expect(!model.noteFailed)
    // The same KOS with a new code does, and so does any once the form did not pair, or is cleared.
    model.open(try #require(try PairingLink.parse("kos-device://pair?url=https://kos.example.ts.net&code=CCCC-DDDD")))
    #expect(model.code == "CCCC-DDDD")
    model.say("That code is wrong.", failed: true)
    model.open(other)
    #expect(try model.entered() == other)
    model.address = ""
    model.open(try #require(try PairingLink.parse(Self.pasted)))
    #expect(model.address == "https://kos.example.ts.net")
  }

  @Test func whatWasWrongIsSaidUntilItIsPutRight() {
    let model = HomeModel()
    model.address = "kos-device://pair?url=https://kos.example.ts.net"
    #expect(model.noteFailed)
    model.address = "https://kos.example.ts.net"
    #expect(model.note.isEmpty && !model.noteFailed)
    model.say("That code is wrong.", failed: true)
    model.code = "K7QX-M2PA"
    #expect(model.note.isEmpty)
    model.say("Check this is your KOS, then press Pair.")
    model.code = "K7QX-M2PB"
    #expect(!model.note.isEmpty)
  }

  @Test func aLinkOpenedWhileOnePairsIsLetGo() throws {
    let model = HomeModel()
    model.address = Self.pasted
    model.busy = true
    model.open(try #require(try PairingLink.parse("kos-device://pair?url=https://work.example.ts.net&code=AAAA-BBBB")))
    #expect(model.address == "https://kos.example.ts.net")
    #expect(model.code == "K7QX-M2PA")
  }

  /// A pin would have the Mac take a certificate nobody vouches for: such a link is a phone's.
  @Test func aLinkWithAPinIsRefusedAndTheFormStays() throws {
    let phones = "kos-device://pair?url=https://192.168.1.20:4319&code=AAAA-BBBB&pin=\(Self.pin)"
    for before in ["", Self.pasted] {
      let model = HomeModel()
      model.address = before
      let form = (model.address, model.code, model.devicesPage)
      let ways: [(HomeModel) throws -> Void] = [
        { $0.address = phones },
        { $0.open(try #require(try PairingLink.parse(phones))) },
      ]
      for refuse in ways {
        model.say("")
        try refuse(model)
        #expect((model.address, model.code, model.devicesPage) == form)
        #expect(model.noteFailed)
        #expect(model.note == "That link is for a phone. For a Mac, press Copy link in KOS.")
      }
      #expect(try before.isEmpty || model.entered().pin == nil)
    }
  }

  @Test func anOpenedLinkWithAPinSaysWhyInTheForm() throws {
    let model = HomeModel()
    model.page = .settings
    model.open(try #require(try PairingLink.parse("kos-device://pair?url=https://192.168.1.20:4319&code=AAAA-BBBB&pin=\(Self.pin)")))
    #expect(model.page == .home)
    #expect(model.pairing)
    #expect(model.linksOpened == 1)
  }

  @Test func aLinkThatDoesNotReadSaysWhy() {
    let model = HomeModel()
    model.address = "kos-device://pair?url=https://kos.example.ts.net"
    #expect(model.noteFailed)
    #expect(model.note == "The pairing link is missing its address or code.")
  }
}
