import CoreGraphics
import DeviceCore
import DeviceKit
import Foundation
import ImageIO
import Testing
import UniformTypeIdentifiers

@testable import PhoneCore

/// The owner's artifacts on the phone: listed, opened as KOS drew them, their reads relayed by the phone's own call
/// numbers, and nothing else.
@MainActor
@Suite("Artifacts on the phone")
struct ArtifactShelfTests {
  private let opened = #"{"id":"plan","title":"Garden plan","kind":"doc","updatedAt":1761800000000,"place":{"kind":"project","name":"Garden"},"document":"<!doctype html>","themes":{"light":":root{}","dark":":root{--scheme:dark}"},"theme":"dark"}"#

  @Test func listsAndOpensOverTheLineInThePhonesTheme() async throws {
    let rig = try await Rig.online()
    rig.phone.artifacts.list()
    #expect(rig.line.events == ["chat.artifacts"])
    _ = try await rig.line.call("chat.artifacts", #"{"artifacts":[{"id":"plan","title":"Garden plan","kind":"doc","updatedAt":5}]}"#)
    #expect(rig.phone.artifacts.recent.map(\.id) == ["plan"])
    #expect(rig.phone.artifacts.listed)
    rig.phone.artifacts.open("plan", dark: true)
    #expect(rig.line.last("chat.artifact") as? [String: String] == ["id": "plan", "theme": "dark"])
    #expect(rig.phone.artifacts.shown == .loading(id: "plan", title: "Garden plan"))
    let reply = try await rig.line.call("chat.artifact", opened)
    #expect(reply["ok"] as? Bool == true)
    guard case .open(let artifact) = rig.phone.artifacts.shown else { Issue.record("not open"); return }
    #expect(artifact.title == "Garden plan" && artifact.kind == "doc" && artifact.place == .project("Garden") && artifact.dark)
    #expect(artifact.themes.dark == ":root{--scheme:dark}")
  }

  @Test func saysWhyOneDidNotOpenAndTakesOnlyTheOneAskedFor() async throws {
    let rig = try await Rig.online()
    rig.phone.artifacts.open("../etc", dark: false)
    #expect(rig.phone.artifacts.shown == .failed(id: "../etc", title: nil, why: "That is not an artifact's id."))
    #expect(rig.line.events.isEmpty)
    rig.phone.artifacts.open("nope", dark: false)
    _ = try await rig.line.call("chat.artifact", opened)
    #expect(rig.phone.artifacts.shown == .loading(id: "nope", title: nil))
    _ = try await rig.line.call("chat.artifact", #"{"id":"nope","error":"There is no artifact by that id that opens here."}"#)
    #expect(rig.phone.artifacts.shown == .failed(id: "nope", title: nil, why: "There is no artifact by that id that opens here."))
  }

  @Test func relaysTheOpenArtifactsReadsByItsOwnCallsAndRefusesTheRest() async throws {
    let rig = try await Rig.online()
    var answers: [ArtifactShelf.Answer] = []
    rig.phone.artifacts.read("query", args: .object([:])) { answers.append($0) }
    #expect(answers == [.failure(.init("The artifact is not open."))])
    rig.phone.artifacts.open("plan", dark: false)
    _ = try await rig.line.call("chat.artifact", opened)
    rig.line.forget()
    rig.phone.artifacts.read("write", args: .object([:])) { answers.append($0) }
    rig.phone.artifacts.read("query", args: .object(["sql": .string("SELECT 1")])) { answers.append($0) }
    rig.phone.artifacts.read("file", args: .object(["path": .string("notes.md")])) { answers.append($0) }
    #expect(rig.line.events == ["chat.read", "chat.read"])
    let first = try #require(rig.line.sent.first?["data"] as? [String: Any])
    #expect(first["artifact"] as? String == "plan" && first["call"] as? Int == 1 && first["method"] as? String == "query")
    // Answers come by call: another artifact's, and one for a call never made, are not taken.
    _ = try await rig.line.call("chat.read", #"{"artifact":"other","call":2,"result":1}"#)
    _ = try await rig.line.call("chat.read", #"{"artifact":"plan","call":2,"error":"no such file"}"#)
    _ = try await rig.line.call("chat.read", #"{"artifact":"plan","call":1,"result":{"rows":[]}}"#)
    _ = try await rig.line.call("chat.read", #"{"artifact":"plan","call":9,"result":1}"#)
    #expect(answers == [
      .failure(.init("The artifact is not open.")), .failure(.init("A phone only reads an artifact.")), .failure(.init("no such file")),
      .success(.object(["rows": .array([])])),
    ])
  }

  @Test func aRowTappedShowsOnlyOverAnOpenSheetAndGoesWithIt() async throws {
    let rig = try await Rig.online()
    let row = try #require(ArtifactShelf.Row(sheet: "Costs", title: "Seed", fields: [["label": "Qty", "value": "9", "numeric": true]]))
    rig.phone.artifacts.tapped(row)
    #expect(rig.phone.artifacts.row == nil)
    rig.phone.artifacts.open("plan", dark: false)
    _ = try await rig.line.call("chat.artifact", opened)
    rig.phone.artifacts.tapped(row)
    #expect(rig.phone.artifacts.row == nil)
    rig.phone.artifacts.open("costs", dark: false)
    _ = try await rig.line.call("chat.artifact", opened.replacingOccurrences(of: #""id":"plan""#, with: #""id":"costs""#).replacingOccurrences(of: #""kind":"doc""#, with: #""kind":"sheet""#))
    rig.phone.artifacts.tapped(row)
    #expect(rig.phone.artifacts.row?.fields == [.init(label: "Qty", value: "9", numeric: true)])
    rig.phone.artifacts.close()
    #expect(rig.phone.artifacts.row == nil)
  }

  @Test func aReadKOSNeverAnswersIsRefusedInTimeAndClosingEndsTheRest() async throws {
    let rig = try await Rig.online()
    rig.phone.artifacts.open("plan", dark: false)
    _ = try await rig.line.call("chat.artifact", opened)
    var answers: [ArtifactShelf.Answer] = []
    rig.phone.artifacts.read("query", args: .null) { answers.append($0) }
    try await until("the wait for the read's answer") { rig.sleeps.pending == [.seconds(9)] }
    rig.sleeps.fire()
    try await until("the read refused") { !answers.isEmpty }
    #expect(answers == [.failure(.init("KOS did not answer in time; try again."))])
    rig.phone.artifacts.read("query", args: .null) { answers.append($0) }
    rig.phone.artifacts.close()
    #expect(answers.last == .failure(.init("The artifact was closed.")))
    #expect(rig.phone.artifacts.shown == nil)
  }

  @Test func nothingOfAnUnpairedKOSsArtifactsStays() async throws {
    let rig = try await Rig.online()
    _ = try await rig.line.call("chat.artifacts", #"{"artifacts":[{"id":"plan","title":"Garden plan","kind":"doc","updatedAt":5}]}"#)
    rig.phone.artifacts.open("plan", dark: false)
    rig.phone.unpair()
    #expect(rig.phone.artifacts.recent.isEmpty && rig.phone.artifacts.shown == nil)
  }
}

/// Photos and files picked to go with the owner's words: brought down, held to KOS's limits, sent ahead in parts,
/// and given back with the words when KOS never takes them.
@MainActor
@Suite("Files with the words")
struct AttachmentTests {
  /// A PNG of the size given, as a camera's photo would be: big.
  private func photo(_ width: Int, _ height: Int) throws -> Data {
    let context = try #require(CGContext(data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue))
    context.setFillColor(CGColor(red: 0.2, green: 0.6, blue: 0.3, alpha: 1))
    context.fill(CGRect(x: 0, y: 0, width: width, height: height))
    let image = try #require(context.makeImage())
    let out = NSMutableData()
    let destination = try #require(CGImageDestinationCreateWithData(out, UTType.png.identifier as CFString, 1, nil))
    CGImageDestinationAddImage(destination, image, nil)
    #expect(CGImageDestinationFinalize(destination))
    return out as Data
  }

  private func size(_ jpeg: Data) -> (Int, Int)? {
    guard let source = CGImageSourceCreateWithData(jpeg as CFData, nil), let props = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any] else { return nil }
    return (props[kCGImagePropertyPixelWidth] as? Int ?? 0, props[kCGImagePropertyPixelHeight] as? Int ?? 0)
  }

  @Test func bringsAPhotoDownToAJPEGWithAThumbnail() throws {
    let tray = AttachmentTray()
    tray.addPicture(try photo(4032, 3024), name: "IMG_0042.HEIC")
    let file = try #require(tray.files.first)
    #expect(file.name == "IMG_0042.jpg" && file.mediaType == "image/jpeg" && file.isPicture)
    #expect(size(file.bytes).map { $0.0 == AttachmentTray.pictureEdge && $0.1 == 1536 } == true)
    #expect(size(try #require(file.thumbnail)).map { max($0.0, $0.1) == 168 } == true)
    // A small one is not made larger.
    tray.addPicture(try photo(300, 200))
    #expect(size(tray.files[1].bytes).map { $0.0 == 300 } == true)
    #expect(tray.files[1].name == "Photo 2.jpg")
  }

  /// The files picked for a chat stay its own.
  @Test func keepsEachChatsFiles() {
    let tray = AttachmentTray()
    tray.addFile(Data("a,b".utf8), name: "costs.csv")
    let turn = { (from: String, to: String) in
      tray.follow(.putAway(from))
      tray.follow(.takenOut(to))
    }
    turn("phone:owner", "phone:2")
    #expect(tray.files.isEmpty)
    tray.addFile(Data("x".utf8), name: "notes.md")
    turn("phone:2", "phone:owner")
    #expect(tray.files.map(\.name) == ["costs.csv"])
    turn("phone:owner", "phone:2")
    #expect(tray.files.map(\.name) == ["notes.md"])
    tray.reset()
    turn("phone:2", "phone:owner")
    #expect(tray.files.isEmpty)
  }

  @Test func takesWhatKOSReadsUpToItsLimits() throws {
    let tray = AttachmentTray()
    tray.addFile(Data("%PDF-1.7".utf8), name: "lease.pdf")
    tray.addFile(Data("a,b".utf8), name: "costs.csv")
    tray.addFile(Data("PK".utf8), name: "photos.zip")
    #expect(tray.note == "KOS cannot read photos.zip: send a picture, a PDF, an Office file or a text file.")
    tray.addFile(Data(count: AttachmentTray.largest + 1), name: "scan.pdf")
    #expect(tray.note == "scan.pdf is 100.0 MB; KOS takes files up to 100 MB.")
    #expect(tray.files.map(\.mediaType) == ["application/pdf", "text/csv"])
    tray.addFile(Data("x".utf8), name: "notes.md")
    tray.addFile(Data("{}".utf8), name: "plan.json")
    #expect(tray.full)
    tray.addFile(Data("y".utf8), name: "more.txt")
    #expect(tray.note == "4 files go with one message." && tray.files.count == 4)
    tray.remove(tray.files[0].id)
    #expect(tray.files.count == 3 && tray.note == nil)
  }

  @Test func sendsEachFileAheadInPartsThenTheWordsThatNameThem() async throws {
    let rig = try await Rig.online()
    _ = try await rig.line.call("chat.show", #"{"chat":"phone:owner","title":"T","messages":[]}"#)
    rig.phone.tray.addFile(Data(repeating: 7, count: AttachmentPart.chars), name: "notes.txt")
    rig.phone.tray.addPicture(try photo(800, 600))
    let ids = rig.phone.tray.files.map(\.id)
    rig.phone.chat.say("what are these?", files: rig.phone.tray.files.map(\.name))
    #expect(rig.line.events == ["chat.attach", "chat.attach", "chat.attach", "chat.send"])
    let send = try #require(rig.line.last("chat.send"))
    #expect(send["files"] as? [String] == ids && send["text"] as? String == "what are these?")
    #expect(rig.phone.tray.files.isEmpty)
    #expect(rig.phone.chat.sendingFiles["what are these?"] == ["notes.txt", "Photo 2.jpg"])
    // Shown in the chat, they are done with, and do not come back.
    _ = try await rig.line.call("chat.show", #"{"chat":"phone:owner","title":"T","messages":[{"role":"you","text":"what are these?"}]}"#)
    _ = try await rig.line.call("chat.status", #"{"chat":"phone:owner","said":"what are these?","error":"too late"}"#)
    #expect(rig.phone.tray.files.isEmpty && rig.phone.chat.draft.isEmpty)
  }

  @Test func filesMayGoAloneAndACommandLeavesThemWaiting() async throws {
    let rig = try await Rig.online()
    rig.phone.tray.addFile(Data("milk".utf8), name: "list.txt")
    rig.phone.chat.say("/clear", files: ["list.txt"])
    #expect(rig.line.last("chat.send")?["files"] == nil)
    #expect(rig.phone.tray.files.count == 1)
    rig.phone.chat.say("", files: ["list.txt"])
    #expect(rig.line.last("chat.send")?["text"] as? String == "")
    #expect((rig.line.last("chat.send")?["files"] as? [String])?.count == 1)
  }

  @Test func filesComeBackWithWordsKOSRefusedOrNeverTook() async throws {
    let rig = try await Rig.online()
    rig.phone.tray.addFile(Data("milk".utf8), name: "list.txt")
    rig.phone.chat.say("and this", files: ["list.txt"])
    _ = try await rig.line.call("chat.status", #"{"chat":"phone:owner","said":"and this","error":"list.txt did not arrive whole. Attach it again."}"#)
    #expect(rig.phone.tray.files.map(\.name) == ["list.txt"])
    #expect(rig.phone.chat.draft == "and this")
    rig.phone.chat.say("again", files: ["list.txt"])
    try await until("the wait for KOS to take the words") { rig.sleeps.pending == [.seconds(12)] }
    rig.sleeps.fire()
    try await until("the files given back") { rig.phone.tray.files.map(\.name) == ["list.txt"] }
  }

  /// Refused once another chat is shown, they wait with their words in the box of the one they were sent to; that one
  /// gone, both are in sight.
  @Test func filesOfAChatSinceLeftWaitWithItsWords() async throws {
    for gone in [false, true] {
      let rig = try await Rig.online()
      let show = { (id: String) in _ = try await rig.line.call("chat.show", #"{"chat":"\#(id)","title":"T","messages":[],"takesChat":true}"#) }
      try await show("phone:owner")
      rig.phone.tray.addFile(Data("milk".utf8), name: "list.txt")
      rig.phone.chat.say("and this", files: ["list.txt"])
      try await show("phone:2")
      _ = try await rig.line.call("chat.status", #"{"chat":"phone:owner","said":"and this","error":"why","gone":\#(gone)}"#)
      #expect(rig.phone.tray.files.map(\.name) == (gone ? ["list.txt"] : []) && rig.phone.chat.draft == (gone ? "and this" : ""))
      try await show("phone:owner")
      #expect(rig.phone.tray.files.map(\.name) == (gone ? [] : ["list.txt"]) && rig.phone.chat.draft == (gone ? "" : "and this"))
    }
  }

  /// The chat shown deleted with only a draft in it: the draft and its file come to the one shown in its place.
  @Test func aDraftComesFromAChatThatIsGone() async throws {
    let rig = try await Rig.online()
    _ = try await rig.line.call("chat.show", #"{"chat":"phone:owner","title":"T","messages":[]}"#)
    rig.phone.chat.draft = "and this"
    rig.phone.tray.addFile(Data("milk".utf8), name: "list.txt")
    _ = try await rig.line.call("chat.show", #"{"chat":"phone:2","title":"T","messages":[],"gone":"phone:owner"}"#)
    #expect(rig.phone.chat.draft == "and this" && rig.phone.tray.files.map(\.name) == ["list.txt"])
  }

  /// From the press on New chat a file picked is that chat's, as the words are; the one left keeps its own.
  @Test func aNewChatsFilesAreItsOwnAtOnce() async throws {
    let rig = try await Rig.online()
    _ = try await rig.line.call("chat.show", #"{"chat":"phone:owner","title":"T","messages":[]}"#)
    rig.phone.tray.addFile(Data("milk".utf8), name: "list.txt")
    rig.phone.chat.say("/new")
    #expect(rig.phone.tray.files.isEmpty)
    rig.phone.tray.addFile(Data("eggs".utf8), name: "new.txt")
    _ = try await rig.line.call("chat.show", #"{"chat":"phone:2","title":"T","messages":[],"notice":{"text":"Started","said":"/new"}}"#)
    #expect(rig.phone.tray.files.map(\.name) == ["new.txt"])
    _ = try await rig.line.call("chat.show", #"{"chat":"phone:owner","title":"T","messages":[]}"#)
    #expect(rig.phone.tray.files.map(\.name) == ["list.txt"])
  }

  /// Every way out of the box: the words and their file are in one place, together. On their way, in the box of their
  /// chat, or, that chat gone, in the one in sight.
  @Test func wordsAndFilesAreInOnePlace() async throws {
    let mine = #""chat":"phone:owner","said":"and this""#
    let left = "show phone:2"
    let made = #"{"chat":"phone:2","title":"T","messages":[],"takesChat":true,"notice":{"text":"Started","said":"/new"}}"#
    let ways: [(name: String, steps: [String], at: String)] = [
      ("sent", [], "way"),
      ("taken", [#"{\#(mine),"taken":true}"#], "way"),
      ("refused", [#"{\#(mine),"error":"why"}"#], "phone:owner"),
      ("refused, unnamed", [#"{"chat":"phone:owner","error":"why"}"#], "phone:owner"),
      ("failed once taken", [#"{\#(mine),"taken":true}"#, #"{\#(mine),"story":null,"error":"why"}"#], "phone:owner"),
      ("stopped unread", [#"{\#(mine),"taken":true}"#, #"{\#(mine),"error":"why","unread":"and this"}"#], "phone:owner"),
      ("line dropped", ["drop"], "phone:owner"),
      ("line dropped once taken", [#"{\#(mine),"taken":true}"#, "drop"], "way"),
      ("line dropped, taken late", ["drop", #"{\#(mine),"taken":true}"#], "way"),
      ("line dropped, taken late and failed", ["drop", #"{\#(mine),"taken":true}"#, #"{\#(mine),"story":null,"error":"why"}"#], "phone:owner"),
      ("line dropped, refused late", ["drop", #"{\#(mine),"error":"why"}"#], "phone:owner"),
      ("line dropped, chat left, taken late", ["drop", left, #"{\#(mine),"taken":true}"#], "way"),
      ("chat left", [left], "way"),
      ("chat left, refused", [left, #"{\#(mine),"error":"why"}"#], "phone:owner"),
      ("chat left, line dropped", [left, "drop"], "phone:owner"),
      ("chat left, stopped unread", [#"{\#(mine),"taken":true}"#, left, #"{\#(mine),"error":"why","unread":"and this"}"#], "phone:owner"),
      ("New chat", ["new", made], "way"),
      ("New chat, refused in the one left", ["new", #"{\#(mine),"error":"why"}"#, made], "phone:owner"),
      ("chat gone", [left, #"{\#(mine),"error":"why","gone":true}"#], "phone:2"),
      ("chat gone once taken", [#"{\#(mine),"taken":true}"#, left, #"{\#(mine),"error":"why","gone":true}"#], "phone:2"),
    ]
    for way in ways {
      let rig = try await Rig.online()
      let chat = rig.phone.chat, tray = rig.phone.tray
      let show = { (id: String) in _ = try await rig.line.call("chat.show", #"{"chat":"\#(id)","title":"T","messages":[],"takesChat":true}"#) }
      try await show("phone:owner")
      tray.addFile(Data("milk".utf8), name: "list.txt")
      chat.draft = "and this"
      chat.sendDraft(files: ["list.txt"])
      // Begun since, with a file of its own: that chat's, and in sight too once it is gone.
      chat.draft = "Mine"
      tray.addFile(Data("eggs".utf8), name: "mine.txt")
      for step in way.steps {
        if step == "new" {
          chat.say("/new")
        } else if step.contains("messages") {
          _ = try await rig.line.call("chat.show", step)
        } else if step == "drop" {
          rig.line.onStatus?(.offline("KOS is not answering."))
        } else if step.hasPrefix("show ") {
          try await show(String(step.dropFirst(5)))
        } else {
          _ = try await rig.line.call("chat.status", step)
        }
      }
      var words = (chat.sending + chat.sentElsewhere).map { _ in "way" }, files = tray.sent.map { _ in "way" }
      var own: [String] = []
      let seen = try #require(chat.conversation)
      for id in [seen] + ["phone:owner", "phone:2"].filter({ $0 != seen }) {
        try await show(id)
        words += Array(repeating: id, count: chat.draft.components(separatedBy: "and this").count - 1)
        files += tray.files.filter { $0.name == "list.txt" }.map { _ in id }
        own += chat.draft.contains("Mine") ? [id] : []
        own += tray.files.filter { $0.name == "mine.txt" }.map { _ in id }
      }
      #expect(words == [way.at] && files == [way.at], "\(way.name)")
      let home = way.at == "phone:2" ? way.at : "phone:owner"
      #expect(own == [home, home], "\(way.name)")
    }
  }

  /// Two messages on their way at once, each with a file: an error gives back the files of the words it is about.
  @Test func filesComeBackByTheWordsTheyWentWith() async throws {
    let rig = try await Rig.online()
    for (words, file) in [("one", "a.txt"), ("two", "b.txt")] {
      rig.phone.tray.addFile(Data(words.utf8), name: file)
      rig.phone.chat.say(words, files: [file])
    }
    rig.phone.chat.say("three")
    _ = try await rig.line.call("chat.status", #"{"chat":"phone:owner","said":"three","error":"why"}"#)
    #expect(rig.phone.tray.files.isEmpty)
    _ = try await rig.line.call("chat.status", #"{"chat":"phone:owner","said":"two","taken":true}"#)
    _ = try await rig.line.call("chat.status", #"{"chat":"phone:owner","said":"one","error":"why"}"#)
    #expect(rig.phone.tray.files.map(\.name) == ["a.txt"])
    // The other was taken, and comes back as a Stop takes its words before they are read.
    _ = try await rig.line.call("chat.status", #"{"chat":"phone:owner","said":"two","error":"why","unread":"two"}"#)
    #expect(rig.phone.tray.files.map(\.name) == ["b.txt", "a.txt"])
  }

  /// The same words as a line the chat already has, with a file: that line is not them, and they come back whole.
  @Test func wordsTheChatAlreadyHadKeepTheirFile() async throws {
    let rig = try await Rig.online()
    let shown = #"{"chat":"phone:owner","title":"T","messages":[{"role":"you","text":"and this"},{"role":"kos","text":"Noted."}],"takesChat":true}"#
    _ = try await rig.line.call("chat.show", shown)
    rig.phone.tray.addFile(Data("milk".utf8), name: "list.txt")
    rig.phone.chat.say("and this", files: ["list.txt"])
    _ = try await rig.line.call("chat.show", shown)
    #expect(rig.phone.chat.sending == ["and this"])
    rig.line.onStatus?(.offline("KOS is not answering."))
    #expect(rig.phone.chat.draft == "and this" && rig.phone.tray.files.map(\.name) == ["list.txt"])
  }

  @Test func filesComeBackWithWordsAStopTookBeforeKOSReadThem() async throws {
    let rig = try await Rig.online()
    rig.phone.chat.say("book the flight")
    _ = try await rig.line.call("chat.status", #"{"chat":"phone:owner","said":"book the flight","taken":true}"#)
    rig.phone.tray.addFile(Data("milk".utf8), name: "list.txt")
    rig.phone.chat.say("and this", files: ["list.txt"])
    // KOS has the words and the file, waiting behind the running turn.
    _ = try await rig.line.call("chat.status", #"{"chat":"phone:owner","said":"and this","taken":true}"#)
    #expect(rig.phone.tray.files.isEmpty)
    rig.phone.chat.stop()
    _ = try await rig.line.call("chat.status", #"{"chat":"phone:owner","said":"and this","error":"Not sent: Stop was pressed before KOS read this.","unread":"and this"}"#)
    // Back in the box with the words: one tap sends both again, and the stopped turn's words stay where they are.
    #expect(rig.phone.tray.files.map(\.name) == ["list.txt"])
    #expect(rig.phone.chat.draft == "and this")
    #expect(rig.phone.chat.sending == ["book the flight"])
    #expect(rig.phone.chat.foot == "Stopping")
  }

  @Test func spokenWordsGoAloneAndTheFilesWait() async throws {
    let rig = try await Rig.online()
    rig.phone.tray.addFile(Data("milk".utf8), name: "list.txt")
    rig.phone.voice.press()
    try await until("listening") { rig.phone.voice.state == .listening }
    rig.phone.voice.press()
    rig.speech.say("what is on this list", final: true)
    #expect(rig.line.last("chat.send")?["text"] as? String == "what is on this list")
    #expect(rig.line.last("chat.send")?["files"] == nil)
    // Marked as heard, so KOS reads no command in them; typed words carry no mark.
    #expect(rig.line.last("chat.send")?["voice"] as? Bool == true)
    #expect(!rig.line.events.contains("chat.attach"))
    #expect(rig.phone.tray.files.map(\.name) == ["list.txt"])
  }

  @Test func filesGivenBackGoAgainUnderNewIds() async throws {
    let rig = try await Rig.online()
    rig.phone.tray.addFile(Data("milk".utf8), name: "list.txt")
    let first = try #require(rig.phone.tray.files.first?.id)
    rig.phone.chat.say("and this", files: ["list.txt"])
    _ = try await rig.line.call("chat.status", #"{"chat":"phone:owner","said":"and this","error":"The line dropped."}"#)
    let again = try #require(rig.phone.tray.files.first?.id)
    #expect(again != first)
    #expect(rig.phone.tray.files.first?.bytes == Data("milk".utf8))
  }

  @Test func theWaitForKOSStartsOnceTheLastPartHasGone() async throws {
    let rig = try await Rig.online()
    rig.line.holding = true
    rig.phone.tray.addFile(Data(repeating: 7, count: AttachmentPart.chars), name: "notes.txt")
    rig.phone.chat.say("read this", files: ["notes.txt"])
    await settle()
    #expect(!rig.sleeps.pending.contains(.seconds(12)))
    rig.line.release()
    try await until("the wait for KOS to take the words") { rig.sleeps.pending.contains(.seconds(12)) }
  }

  @Test func refusesAFileOfExactlyTheLimitAsKOSMeasuresIt() {
    let tray = AttachmentTray()
    tray.addFile(Data(count: AttachmentTray.largest), name: "scan.pdf")
    #expect(tray.files.isEmpty && tray.note != nil)
    tray.addFile(Data(count: AttachmentTray.largest - 2), name: "scan.pdf")
    #expect(tray.files.count == 1)
  }
}
