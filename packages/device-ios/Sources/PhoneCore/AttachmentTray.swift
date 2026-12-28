import DeviceCore
import DeviceKit
import Foundation
import ImageIO
import UniformTypeIdentifiers

/// The files the owner has picked to go with their next words: pictures,
/// downscaled as they are picked, and files as they are. Each is held to
/// what KOS takes (docs/computer.md, Files with the words): four with one
/// message, a hundred megabytes each, and only what it can read. Sent, they wait
/// aside until the chat has the words, and come back to the box as the words do.
@MainActor
public final class AttachmentTray: ObservableObject {
  public struct File: Equatable, Identifiable, Sendable {
    /// The id it goes to KOS under.
    public let id: String
    public let name: String
    public let mediaType: String
    public let bytes: Data
    /// A small JPEG of a picture, for the box; none for a file.
    public let thumbnail: Data?

    public init(id: String = "f\(UUID().uuidString.prefix(8).lowercased())", name: String, mediaType: String, bytes: Data, thumbnail: Data? = nil) {
      self.id = id
      self.name = name
      self.mediaType = mediaType
      self.bytes = bytes
      self.thumbnail = thumbnail
    }

    public var isPicture: Bool { mediaType.hasPrefix("image/") }

    /// The same file under a new id.
    var renewed: File { File(name: name, mediaType: mediaType, bytes: bytes, thumbnail: thumbnail) }
  }

  /// Files with one message, as KOS takes them.
  public static let most = 4
  /// Bytes in one file, as KOS takes them from every surface (harness attachments.ts, FILE_MAX_BYTES).
  public static let largest = 100 * 1024 * 1024
  /// The long side a photo is brought down to, and its JPEG quality.
  public static let pictureEdge = 2048
  static let pictureQuality = 0.8
  /// The long side of a picture's thumbnail in the box, in pixels: 56 points at three to a point.
  static let thumbnailEdge = 168

  @Published public private(set) var files: [File] = [] {
    didSet { if files.count > oldValue.count { added() } }
  }
  /// Told as a file is put beside the box's words.
  public var added: () -> Void = {}
  /// Those beside the boxes not in sight, by place.
  private var others: [String: [File]] = [:]
  /// Said once over the box: why a file was not taken.
  @Published public var note: String?
  /// What went with one message: what the chat tells it by (`ChatModel.sentKeys`) and the files.
  struct Sent {
    let key: String
    let files: [File]
  }
  /// Sent, oldest first, until the chat shows the words: they may still come back, and these with them.
  private(set) var sent: [Sent] = []
  /// How many messages' files are held for that.
  private static let sentMost = 8
  /// What came back to a box, by the message it went with, the files under the ids they have there.
  private var returned: [Sent] = []

  public init() {}

  public var full: Bool { files.count >= Self.most }

  /// A photo the owner picked, as it came from the library: brought down to `pictureEdge` as a JPEG.
  public func addPicture(_ data: Data, name: String? = nil) {
    guard let picture = Picture(data) else { return refuse("That photo could not be read.") }
    let named = (name.map { ($0 as NSString).deletingPathExtension } ?? "Photo \(files.count + 1)") + ".jpg"
    guard let jpeg = picture.jpeg(edge: Self.pictureEdge, quality: Self.pictureQuality) else { return refuse("That photo could not be read.") }
    add(File(name: named, mediaType: "image/jpeg", bytes: jpeg, thumbnail: picture.jpeg(edge: Self.thumbnailEdge, quality: 0.7)))
  }

  /// A file the owner picked: a picture is brought down as a photo is; anything else goes as it is, if KOS reads it.
  public func addFile(_ data: Data, name: String) {
    let type = UTType(filenameExtension: (name as NSString).pathExtension)
    if type?.conforms(to: .image) == true { return addPicture(data, name: name) }
    guard let mediaType = Self.readable(type) else {
      return refuse("KOS cannot read \(name): send a picture, a PDF, an Office file or a text file.")
    }
    add(File(name: name, mediaType: mediaType, bytes: data))
  }

  public func remove(_ id: String) {
    files.removeAll { $0.id == id }
    note = nil
  }

  /// What goes with a message now: taken out of the box, and held aside until the chat has them.
  public func take(with key: String) -> [File] {
    let taken = files
    if !taken.isEmpty { sent = (sent + [Sent(key: key, files: taken)]).suffix(Self.sentMost) }
    returned.removeAll { back in back.files.contains { taken.contains($0) } }
    files = []
    note = nil
    return taken
  }

  /// The chat as KOS shows it: what went with a message no longer on its way, `onWay`, is done with.
  public func shown(onWay: [String]) {
    sent.removeAll { !onWay.contains($0.key) }
  }

  /// The files go where the words of their box do. Back with words that did not go, they are ahead of anything picked
  /// since, each under a new id, so sending them again is a new file to KOS rather than the end of one it half has.
  public func follow(_ move: ChatModel.BoxMove) {
    switch move {
    case .putAway(let place):
      if !files.isEmpty { others[place] = join(others[place], files) }
      files = []
    case .takenOut(let place):
      if let waiting = others.removeValue(forKey: place) { files = join(waiting, files) }
    case .moved(let from, let to):
      if let waiting = others.removeValue(forKey: from) { others[to] = join(others[to], waiting) }
    case .wentBack(let key, let place):
      guard let at = sent.lastIndex(where: { $0.key == key }) else { return }
      let back = sent.remove(at: at).files.map(\.renewed)
      returned = (returned + [Sent(key: key, files: back)]).suffix(Self.sentMost)
      if let place { others[place] = join(back, others[place]) } else { files = join(back, files) }
    case .unnamed(let id, let words):
      sent = sent.map { $0.key == id ? Sent(key: words, files: $0.files) : $0 }
    case .tookAfterAll(let key):
      guard let at = returned.lastIndex(where: { $0.key == key }) else { return }
      let back = returned.remove(at: at)
      let theirs = { (file: File) in back.files.contains { $0.id == file.id } }
      files.removeAll(where: theirs)
      for place in others.keys { others[place]?.removeAll(where: theirs) }
      // KOS may yet fail them.
      sent = (sent + [back]).suffix(Self.sentMost)
    }
  }

  private func join(_ first: [File]?, _ next: [File]?) -> [File] { Array(((first ?? []) + (next ?? [])).prefix(Self.most)) }

  public func reset() {
    files = []
    others = [:]
    sent = []
    returned = []
    note = nil
  }

  private func add(_ file: File) {
    guard !full else { return refuse("\(Self.most) files go with one message.") }
    // Measured as KOS measures it, from the base64's length (harness attachments.ts), so a file it takes here goes.
    guard (file.bytes.count + 2) / 3 * 3 <= Self.largest else {
      return refuse("\(file.name) is \(Self.megabytes(file.bytes.count)); KOS takes files up to \(Self.largest / 1024 / 1024) MB.")
    }
    note = nil
    files.append(file)
  }

  private func refuse(_ why: String) {
    note = why
  }

  private static func megabytes(_ bytes: Int) -> String {
    String(format: "%.1f MB", Double(bytes) / 1024 / 1024)
  }

  /// The media type KOS reads a file as, or nil for one it cannot: a PDF, an Office file, or text (harness attachments.ts).
  static func readable(_ type: UTType?) -> String? {
    guard let type else { return nil }
    if type.conforms(to: .pdf) { return "application/pdf" }
    let office = ["org.openxmlformats.wordprocessingml.document", "org.openxmlformats.spreadsheetml.sheet", "org.openxmlformats.presentationml.presentation"]
    if office.contains(type.identifier) { return type.preferredMIMEType }
    if type.conforms(to: .text) || type.conforms(to: .json) || type.conforms(to: .commaSeparatedText) || type.conforms(to: .sourceCode) {
      return type.preferredMIMEType ?? "text/plain"
    }
    return nil
  }

  /// The content types the file picker offers: what KOS reads.
  public static let pickable: [UTType] = [.image, .pdf, .text, .json, .commaSeparatedText, .sourceCode]
    + ["org.openxmlformats.wordprocessingml.document", "org.openxmlformats.spreadsheetml.sheet", "org.openxmlformats.presentationml.presentation"].compactMap { UTType($0) }
}

/// A picture read with ImageIO, which an iPhone and a Mac both have: brought down to a size, as a JPEG, upright.
struct Picture {
  private let source: CGImageSource

  init?(_ data: Data) {
    guard let source = CGImageSourceCreateWithData(data as CFData, nil), CGImageSourceGetCount(source) > 0 else { return nil }
    self.source = source
  }

  /// At most `edge` pixels on its long side, never larger than it is, turned the way it was taken.
  func jpeg(edge: Int, quality: Double) -> Data? {
    let options: [CFString: Any] = [
      kCGImageSourceCreateThumbnailFromImageAlways: true,
      kCGImageSourceCreateThumbnailWithTransform: true,
      kCGImageSourceThumbnailMaxPixelSize: edge,
    ]
    guard let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) else { return nil }
    let out = NSMutableData()
    guard let destination = CGImageDestinationCreateWithData(out, UTType.jpeg.identifier as CFString, 1, nil) else { return nil }
    CGImageDestinationAddImage(destination, image, [kCGImageDestinationLossyCompressionQuality: quality] as CFDictionary)
    return CGImageDestinationFinalize(destination) ? out as Data : nil
  }
}
