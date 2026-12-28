import DeviceCore
import Foundation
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
    model.addKOS()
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

  /// The unpaired chat's Pair goes to the form, wherever the window was left, and takes nothing typed out of it.
  @Test func pairInTheChatGoesToTheFormAsItStands() {
    let model = HomeModel()
    model.page = .settings
    model.code = "K7QX-M2PA"
    model.toPairing()
    #expect(model.page == .home && model.showPairing && model.code == "K7QX-M2PA")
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

  /// Pair again: the form is in that KOS's card with what is known of it, and this Mac's own name is back after.
  @Test func pairingAgainFillsTheFormAndGivesItBack() throws {
    let model = HomeModel()
    model.name = "This Mac"
    let removed = KOSEntry(id: "d1", host: "kos.example.ts.net", dashboard: URL(string: "https://kos.example.ts.net"), deviceName: "Studio", link: .removed, askFirst: true)
    model.kos = [removed]
    model.pairAgain(removed)
    #expect(model.again?.id == "d1" && !model.pairing)
    #expect(model.address == "https://kos.example.ts.net" && model.name == "Studio" && model.code.isEmpty)
    // Its own link, opened: into the card. One for another KOS: the ordinary form.
    model.open(try #require(try PairingLink.parse(Self.pasted)))
    #expect(model.again?.id == "d1" && !model.pairing && model.code == "K7QX-M2PA")
    model.code = ""
    model.open(try #require(try PairingLink.parse("kos-device://pair?url=https://work.example.ts.net&code=AAAA-BBBB")))
    #expect(model.again == nil && model.showPairing && model.name == "This Mac" && model.address == "https://work.example.ts.net")
    model.endPairing()
    #expect(!model.pairing && model.address.isEmpty && model.code.isEmpty && model.note.isEmpty)
    // Well again by itself, there is nothing to pair; nor does a second form take the place of one that is pairing.
    model.pairAgain(removed)
    model.kos = [KOSEntry(id: "d1", host: removed.host, dashboard: removed.dashboard, deviceName: "Studio", link: .connected, askFirst: true)]
    #expect(model.again == nil)
    model.addKOS()
    #expect(model.name == "This Mac" && model.address.isEmpty)
    model.address = Self.pasted
    model.busy = true
    model.pairAgain(removed)
    #expect(model.showPairing && model.code == "K7QX-M2PA")
  }

  /// Edited to another KOS's address, it would have taken that one's place.
  @Test func pairingAgainKeepsToItsOwnAddress() throws {
    let model = HomeModel()
    let removed = KOSEntry(id: "d1", host: "kos.example.ts.net", dashboard: URL(string: "https://kos.example.ts.net"), deviceName: "Studio", link: .untrusted, askFirst: false)
    let work = KOSEntry(id: "d2", host: "work.example.ts.net", dashboard: URL(string: "https://work.example.ts.net"), deviceName: "Studio", link: .connected, askFirst: true)
    model.kos = [removed, work]
    model.pairAgain(removed)
    // Its link goes in with the code, and another KOS's does not.
    model.code = Self.pasted
    #expect(model.address == "https://kos.example.ts.net" && model.code == "K7QX-M2PA" && !model.noteFailed)
    model.code = "kos-device://pair?url=https://work.example.ts.net&code=AAAA-BBBB"
    #expect(model.address == "https://kos.example.ts.net" && model.code == "K7QX-M2PA")
    #expect(model.noteFailed && model.note == "That link is for work.example.ts.net.")
    #expect(try model.entered().address.display == "kos.example.ts.net")
    // One whose kept address is not allowed is typed anew, and still takes no other's place.
    let refused = KOSEntry(id: "d1", host: "http://kos.example.com", dashboard: nil, deviceName: "Studio", link: .addressRefused, askFirst: true)
    model.endPairing()
    model.kos = [refused, work]
    model.pairAgain(refused)
    #expect(model.lockedTo == nil)
    model.address = "https://work.example.ts.net"
    model.code = "AAAA-BBBB"
    #expect(throws: DeviceError.self) { try model.entered() }
    model.address = "https://kos.example.ts.net"
    #expect(try model.entered().address.display == "kos.example.ts.net")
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
