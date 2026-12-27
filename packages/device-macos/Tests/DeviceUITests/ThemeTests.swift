import AppKit
import DeviceCore
import SwiftUI
import Testing

@testable import DeviceUI

/// The tokens are the dark palette's or the light one's by the appearance they are drawn in.
/// On the main actor: SwiftUI resolves a colour AppKit gives it there.
@MainActor
@Suite("Theme")
struct ThemeTests {
  private func hex(_ colour: Color, _ name: NSAppearance.Name) -> UInt32 {
    var rgb: UInt32 = 0
    NSAppearance(named: name)?.performAsCurrentDrawingAppearance {
      let c = NSColor(colour).usingColorSpace(.sRGB) ?? .clear
      rgb = UInt32((c.redComponent * 255).rounded()) << 16 | UInt32((c.greenComponent * 255).rounded()) << 8
        | UInt32((c.blueComponent * 255).rounded())
    }
    return rgb
  }

  private func hex(_ colour: Color, _ scheme: ColorScheme) -> UInt32 {
    var environment = EnvironmentValues()
    environment.colorScheme = scheme
    let c = colour.resolve(in: environment)
    return UInt32((c.red * 255).rounded()) << 16 | UInt32((c.green * 255).rounded()) << 8 | UInt32((c.blue * 255).rounded())
  }

  private func near(_ a: UInt32, _ b: UInt32) -> Bool {
    [16, 8, 0].allSatisfy { abs(Int((a >> $0) & 0xFF) - Int((b >> $0) & 0xFF)) <= 1 }
  }

  @Test func aTokenIsTheDarkPalettesInDarkAndTheLightOnesInLight() {
    #expect(hex(Theme.bg, .darkAqua) == 0x0C0E12)
    #expect(hex(Theme.bg, .aqua) == 0xF4F5F8)
    #expect(hex(Theme.accent, .darkAqua) == 0x7C9CFF)
    #expect(hex(Theme.accent, .aqua) == 0x3558D6)
    #expect(hex(Theme.text, .dark) == 0xE7EBF3)
    #expect(hex(Theme.text, .light) == 0x161A22)
  }

  @Test func aBlendFollowsBothOfItsColours() {
    let tint = Theme.accent.opacity(0.5).blended(over: Theme.panel)
    // Half the accent over the panel, in each palette, to a step of rounding.
    #expect(near(hex(tint, .dark), 0x47598E))
    #expect(near(hex(tint, .light), 0x9AACEB))
    #expect(near(hex(tint, .aqua), 0x9AACEB))
  }

  @Test func theHighContrastAppearancesCountAsTheirOwnShade() {
    #expect(NSAppearance(named: .accessibilityHighContrastDarkAqua)?.isDark == true)
    #expect(NSAppearance(named: .accessibilityHighContrastAqua)?.isDark == false)
    #expect(NSAppearance(named: .aqua)?.isDark == false)
  }

  /// What AppearanceModel sets the app in: light and dark their own, system none, so macOS's own shows through.
  @Test func eachThemeSetsTheAppearanceItNames() {
    #expect(ThemeMode.light.appearanceName == .aqua)
    #expect(ThemeMode.dark.appearanceName == .darkAqua)
    #expect(ThemeMode.system.appearanceName == nil)
    #expect(ThemeChoice.dashboard.mode(sent: DashboardTheme(mode: .system, drawn: .dark)).appearanceName.flatMap(NSAppearance.init(named:))?.isDark == true)
  }
}

/// A window already open follows a change of the app's appearance, as AppearanceModel makes when the dashboard's
/// theme arrives: drawn as a window opened in the new one is, and nothing like it was.
@MainActor
@Suite("Theme follows", .serialized)
struct ThemeFollowsTests {
  private func pixels(_ host: NSView) -> [UInt8] {
    let w = Int(host.bounds.width), h = Int(host.bounds.height)
    guard let space = CGColorSpace(name: CGColorSpace.sRGB),
          let context = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4, space: space,
                                  bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return [] }
    host.layer?.render(in: context)
    guard let data = context.data else { return [] }
    return Array(UnsafeBufferPointer(start: data.assumingMemoryBound(to: UInt8.self), count: w * h * 4))
  }

  /// The share of pixels that differ by more than a step of rounding.
  private func apart(_ a: [UInt8], _ b: [UInt8]) -> Double {
    guard a.count == b.count, !a.isEmpty else { return 1 }
    var differ = 0
    for i in stride(from: 0, to: a.count, by: 4) where (0..<3).contains(where: { abs(Int(a[i + $0]) - Int(b[i + $0])) > 8 }) {
      differ += 1
    }
    return Double(differ) / Double(a.count / 4)
  }

  /// Where two pictures differ, for a failure to say: the box that holds every differing pixel, how many there are
  /// in each tenth of its height, and the colour each picture has at the first of them.
  private func whereApart(_ a: [UInt8], _ b: [UInt8], width: Int) -> String {
    guard a.count == b.count, width > 0 else { return "sizes differ" }
    var xs = (Int.max, -1), ys = (Int.max, -1), first: Int?
    var rows: [Int: Int] = [:]
    for i in stride(from: 0, to: a.count, by: 4) where (0..<3).contains(where: { abs(Int(a[i + $0]) - Int(b[i + $0])) > 8 }) {
      let x = (i / 4) % width, y = (i / 4) / width
      xs = (min(xs.0, x), max(xs.1, x))
      ys = (min(ys.0, y), max(ys.1, y))
      rows[y, default: 0] += 1
      if first == nil { first = i }
    }
    guard let first else { return "nowhere" }
    let bands = rows.keys.sorted().reduce(into: [(Int, Int, Int)]()) { out, y in
      if let last = out.last, y - last.1 <= 2 { out[out.count - 1] = (last.0, y, last.2 + rows[y]!) } else { out.append((y, y, rows[y]!)) }
    }
    let hex = { (p: [UInt8]) in String(format: "%02x%02x%02x", p[first], p[first + 1], p[first + 2]) }
    return "x \(xs.0)...\(xs.1), y \(ys.0)...\(ys.1) from the bottom; bands \(bands.prefix(12).map { "\($0.0)-\($0.1):\($0.2)" }.joined(separator: " ")); first pixel \(hex(a)) against \(hex(b))"
  }

  /// Opened as the app would open it: no appearance of its own, so the app's shows through.
  private func open<V: View>(_ view: V, _ size: CGSize) -> (NSView, NSWindow) {
    let host = NSHostingView(rootView: view)
    host.frame = CGRect(origin: .zero, size: size)
    let window = NSWindow(contentRect: host.frame, styleMask: .borderless, backing: .buffered, defer: false)
    window.contentView = host
    _ = settled(host, window)
    return (host, window)
  }

  /// The longest a window is given to finish drawing, and the fewest looks it is given however slow the machine is.
  private static let patience: TimeInterval = 8
  private static let fewest = 10

  /// The window's picture once it has finished drawing, as the app's run loop draws it, not by a redraw forced on
  /// it: turns of the run loop and display passes until two pictures a turn apart are the same. With `since`, a
  /// picture it must first have moved away from: a redraw that is on its way (a theme change) is waited for, however
  /// late it starts and in however many passes it lands. A fixed wait was not that: this suite shares the main
  /// thread with every other suite's drawing, and on a slow machine a window was pictured part way through.
  private func settled(_ host: NSView, _ window: NSWindow, since before: [UInt8]? = nil) -> [UInt8] {
    looked(host, window, since: before).picture
  }

  /// The same, with how many looks it took, and whether the last of them agreed or it gave up.
  private func looked(_ host: NSView, _ window: NSWindow, since before: [UInt8]? = nil) -> (picture: [UInt8], looks: Int, agreed: Bool) {
    let deadline = Date().addingTimeInterval(Self.patience)
    var last: [UInt8] = []
    var same = 0, looks = 0
    while Date() < deadline || looks < Self.fewest {
      looks += 1
      RunLoop.main.run(until: Date().addingTimeInterval(0.05))
      window.displayIfNeeded()
      let now = pixels(host)
      let moved = before.map { apart(now, $0) > 0.01 } ?? true
      // The same but for what is always moving (a face that blinks): well under what the comparison allows.
      same = moved && apart(now, last) < 0.002 ? same + 1 : 0
      last = now
      // Three in a row: nothing has changed for a tenth of a second of run loop.
      if same >= 3 { return (last, looks, true) }
    }
    return (last, looks, false)
  }

  /// What a window that is not as it should be is told apart by: who has its keys, and where its fields stand.
  private func held(_ window: NSWindow) -> String {
    let drawn = Drawn(window), fields = drawn.fields.map { "\($0.convert($0.bounds, to: nil))" }
    return "the keys with \(drawn.keysWith), fields \(fields.joined(separator: " "))"
  }

  private func follows<V: View>(_ make: () -> V, _ size: CGSize) async throws {
    let app = NSApplication.shared
    let was = app.appearance
    defer { app.appearance = was }
    for (from, to) in [(NSAppearance.Name.aqua, NSAppearance.Name.darkAqua), (.darkAqua, .aqua)] {
      app.appearance = NSAppearance(named: from)
      let (host, window) = open(make(), size)
      let before = pixels(host)
      app.appearance = NSAppearance(named: to)
      var after = settled(host, window, since: before)
      let (freshHost, freshWindow) = open(make(), size)
      var fresh = settled(freshHost, freshWindow)
      // By turns: what either still waits for from the main queue comes only once this test lets go of it.
      for _ in 0..<20 where apart(after, fresh) >= 0.01 {
        try await Task.sleep(for: .milliseconds(20))
        after = settled(host, window)
        fresh = settled(freshHost, freshWindow)
      }
      #expect(
        apart(after, fresh) < 0.01,
        """
        \(V.self) did not redraw in \(to.rawValue): \(whereApart(after, fresh, width: Int(host.bounds.width))); \
        \(held(window)) against \(held(freshWindow))
        """)
      #expect(apart(after, before) > 0.5, "\(V.self) kept its look from \(from.rawValue)")
    }
  }

  /// A view that redraws late and in two passes, as a window on a slow, busy machine does after a theme change.
  private final class LateView: NSView {
    private let halves = [CALayer(), CALayer()]

    override init(frame: CGRect) {
      super.init(frame: frame)
      wantsLayer = true
      layer?.backgroundColor = NSColor.white.cgColor
      for (index, half) in halves.enumerated() {
        half.frame = CGRect(x: 0, y: CGFloat(index) * frame.height / 2, width: frame.width, height: frame.height / 2)
        half.backgroundColor = NSColor.white.cgColor
        half.actions = ["backgroundColor": NSNull()]
        layer?.addSublayer(half)
      }
    }

    @available(*, unavailable) required init?(coder: NSCoder) { nil }

    /// Goes black, one half after `first`, the other after `second`. By timers of the run loop, which a run loop
    /// turned from inside a test still fires; the main queue's own blocks wait for the test to return.
    func darken(after first: TimeInterval, and second: TimeInterval) {
      for (half, wait) in zip(halves, [first, second]) {
        Timer.scheduledTimer(withTimeInterval: wait, repeats: false) { _ in
          MainActor.assumeIsolated { half.backgroundColor = NSColor.black.cgColor }
        }
      }
    }
  }

  /// The picture a window is compared by is its finished one: a redraw that starts late and lands in two passes is
  /// waited for whole, where a fixed fifth of a second pictured it part way (the failure this suite had on CI).
  @Test func aLateRedrawInTwoPassesIsPicturedWhole() {
    let view = LateView(frame: CGRect(x: 0, y: 0, width: 200, height: 100))
    let window = NSWindow(contentRect: view.frame, styleMask: .borderless, backing: .buffered, defer: false)
    window.contentView = view
    let before = settled(view, window)
    #expect(before.first == 255)
    // Later than the old fixed wait of a fifth of a second, and the second pass a turn of the run loop after the first.
    view.darken(after: 0.3, and: 0.38)
    let after = settled(view, window, since: before)
    let black = stride(from: 0, to: after.count, by: 4).filter { after[$0] < 8 }.count
    #expect(black == after.count / 4, "pictured with \(black * 4 * 100 / max(after.count, 1))% redrawn")
    // With nothing on its way, the picture is the one there is, and soon.
    let again = looked(view, window)
    let unchanged = again.picture == after
    #expect(unchanged)
    #expect(again.agreed && again.looks == 4, "\(again.looks) looks: one to have a picture, three the same as it")
  }

  @Test func anOpenHomeWindowFollows() async throws {
    try await follows({ HomeView(model: HomeModel()) }, CGSize(width: HomeView.width, height: HomeView.height))
  }

  @Test func anOpenChatWindowFollows() async throws {
    try await follows({ () -> ChatView in
      let model = ChatModel()
      model.paired = true
      model.link = .connected
      model.beside = "Keynote"
      model.show(conversation: "c", title: "Q3", lines: [.you("What still needs numbers?", files: []), .kos("Slides **4** and 7.")])
      return ChatView(model: model)
    }, ChatView.size)
  }
}
