import AppKit
import DeviceCore
import DeviceKit
import SwiftUI
import Testing

@testable import DeviceUI

/// The calendar's window at each width it is used at, its controls measured as a screen reader finds them: every one
/// whole, inside the window and clear of the rest. With KOS_SNAPSHOT_DIR set each is written there as a PNG.
@MainActor
@Suite("Calendar at each width", .serialized)
struct CalendarWidthTests {
  static let widths: [CGFloat] = [440, 490, 640, 900, 1280]
  static let height: CGFloat = 760

  /// The window as the app makes it, its lights and clear title bar over the view, never put on screen.
  private func window<V: View>(_ view: V, size: CGSize, appearance: NSAppearance.Name = .darkAqua) -> NSWindow {
    let window = NSWindow(
      contentRect: CGRect(origin: .zero, size: size), styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView], backing: .buffered, defer: false)
    window.isReleasedWhenClosed = false
    window.titlebarAppearsTransparent = true
    window.titleVisibility = .hidden
    window.appearance = NSAppearance(named: appearance)
    let host = NSHostingView(rootView: view)
    host.sizingOptions = []
    window.contentView = host
    window.setContentSize(size)
    host.layoutSubtreeIfNeeded()
    return window
  }

  /// SwiftUI makes its accessibility tree only for an app something reads, as a screen reader says it does.
  init() {
    NSApplication.shared.accessibilitySetValue(true, forAttribute: NSAccessibility.Attribute(rawValue: "AXEnhancedUserInterface"))
  }

  /// What is drawn, by the words a screen reader says for it, the view's top left at zero.
  private func found(_ window: NSWindow) throws -> [String: CGRect] {
    let host = try #require(window.contentView)
    let all = window.convertToScreen(host.frame)
    var found: [String: CGRect] = [:]
    // SwiftUI's nodes answer the accessibility getters without declaring the protocol.
    func read(_ element: NSObject, _ key: String) -> Any? {
      element.responds(to: Selector((key))) ? element.value(forKey: key) : nil
    }
    func walk(_ element: Any) {
      guard let element = element as? NSObject else { return }
      if let frame = (read(element, "accessibilityFrame") as? NSValue)?.rectValue {
        for key in ["accessibilityLabel", "accessibilityTitle", "accessibilityValue"] {
          if let words = read(element, key) as? String, !words.isEmpty, found[words] == nil {
            found[words] = CGRect(x: frame.minX - all.minX, y: all.maxY - frame.maxY, width: frame.width, height: frame.height)
          }
        }
      }
      (read(element, "accessibilityChildren") as? [Any])?.forEach(walk)
    }
    host.accessibilityChildren()?.forEach(walk)
    return found
  }

  private func draw<V: View>(_ name: String, _ view: V, size: CGSize) throws {
    guard let dir = ProcessInfo.processInfo.environment["KOS_SNAPSHOT_DIR"] else { return }
    for (theme, appearance) in [("dark", NSAppearance.Name.darkAqua), ("light", .aqua)] {
      let window = window(view, size: size, appearance: appearance)
      let whole = try #require(window.contentView?.superview)
      let rep = try #require(whole.bitmapImageRepForCachingDisplay(in: whole.bounds))
      whole.cacheDisplay(in: whole.bounds, to: rep)
      try #require(rep.representation(using: .png, properties: [:])).write(to: URL(fileURLWithPath: dir).appendingPathComponent("\(name)-\(theme).png"))
    }
  }

  /// The bar's controls at a width: each at least as large as it is with room to spare, in the window, over no other.
  private func check(_ view: CalendarView, width: CGFloat, title: [String], _ name: String) throws {
    let roomy = try found(window(view, size: CGSize(width: 2400, height: Self.height)))
    let shown = try found(window(view, size: CGSize(width: width, height: Self.height)))
    var bar: [(String, CGRect)] = []
    for words in ["Before", "Today", "After", "Day", "Week", "Month", "Agenda", "New"] {
      let own = try #require(roomy[words], "\(name): no \(words) at any width, of \(roomy.keys.sorted())")
      let here = try #require(shown[words] ?? (words == "Week" ? shown["3 days"] : nil), "\(name): \(words) is gone")
      #expect(here.width >= min(own.width, words == "Week" ? 40 : own.width) - 0.5, "\(name): \(words) is \(here.width) wide, not \(own.width)")
      #expect(abs(here.height - own.height) <= 0.5, "\(name): \(words) is \(here.height) high, not \(own.height)")
      bar.append((words, here))
    }
    let head = try #require(title.lazy.compactMap { shown[$0] }.first, "\(name): no title")
    #expect(head.height < 30 * (KOSType.scale ?? 1), "\(name): the title wraps")
    bar.append(("the title", head))
    for (n, (words, frame)) in bar.enumerated() {
      #expect(frame.minX >= 0 && frame.maxX <= width, "\(name): \(words) runs past the window")
      for (other, over) in bar[(n + 1)...] {
        #expect(!frame.insetBy(dx: 0.5, dy: 0.5).intersects(over), "\(name): \(words) is over \(other)")
      }
    }
  }

  private func titles(_ model: CalendarModel) -> [String] {
    [false, true].map { short in
      if model.span == .day { return CalendarWords.date(model.anchor, model.clock, weekday: true, short: short) }
      return model.anchor.formatted(.dateTime.month(short ? .abbreviated : .wide).year())
    }
  }

  @Test func theBarIsWholeAtEachWidth() async throws {
    for span in [CalendarModel.Span.day, .week, .month, .agenda] {
      let model = await CalendarRenderTests.calendar(span, connected: false)
      for width in Self.widths { try draw("width-\(Int(width))-\(span.rawValue)", CalendarView(model: model), size: CGSize(width: width, height: Self.height)) }
    }
    for span in [CalendarModel.Span.day, .week, .month, .agenda] {
      let model = await CalendarRenderTests.calendar(span, connected: false)
      for width in Self.widths {
        let view = CalendarView(model: model), name = "width-\(Int(width))-\(span.rawValue)"
        try check(view, width: width, title: titles(model), name)
      }
    }
  }

  @Test func theBarIsWholeInLargerText() async throws {
    let model = await CalendarRenderTests.calendar(.week)
    // Nothing waits between here and the end, so no other suite is drawn in it.
    KOSType.scale = 1.35
    defer { KOSType.scale = nil }
    for width in Self.widths {
      let view = CalendarView(model: model), name = "larger-\(Int(width))"
      try draw(name, view, size: CGSize(width: width, height: Self.height))
      try check(view, width: width, title: titles(model), name)
    }
  }

  @Test func anItemOpenAtEachWidth() async throws {
    let model = await CalendarRenderTests.calendar(.week)
    model.opened = model.feed?.items.first { $0.title == "Dentist" }
    let roomy = try found(window(CalendarView(model: model), size: CGSize(width: 2400, height: Self.height)))
    for width in Self.widths {
      let view = CalendarView(model: model)
      try draw("item-\(Int(width))", view, size: CGSize(width: width, height: Self.height))
      let shown = try found(window(view, size: CGSize(width: width, height: Self.height)))
      for words in ["Edit", "Remove", "Close"] {
        let frame = try #require(shown[words], "no \(words) at \(width)")
        #expect(frame.minX >= 0 && frame.maxX <= width && frame.size == roomy[words]?.size, "\(words) at \(width): \(frame)")
      }
    }
  }

  /// The least window: every view's rows fit its height, so the bar stays at the top.
  @Test func theSmallestWindow() async throws {
    for span in [CalendarModel.Span.day, .week, .month, .agenda] {
      let model = await CalendarRenderTests.calendar(span)
      let view = CalendarView(model: model), size = CGSize(width: CalendarView.smallest.width, height: CalendarView.smallest.height)
      try draw("smallest-\(span.rawValue)", view, size: size)
      let today = try #require(try found(window(view, size: size))["Today"])
      #expect(today.minY >= 0 && today.maxY < 100, "\(span.rawValue): Today is at \(today)")
    }
  }

  /// The other windows as small as they go.
  @Test func theChatAtItsSmallest() throws {
    let model = ChatModel()
    model.paired = true
    model.link = .connected
    model.beside = "Keynote"
    model.besideTitle = "Q3 review.key"
    model.models(.init(current: "gpt-5.5", choices: ["gpt-5.5", "gpt-5.4-mini"]))
    try draw("chat-smallest", ChatView(model: model), size: ChatView.smallest)
  }

  /// A kit button given less than its words need keeps its size.
  @Test func aKitButtonIsNeverSqueezed() {
    func width(_ view: some View, given: CGFloat) -> CGFloat { NSHostingController(rootView: view).sizeThatFits(in: CGSize(width: given, height: 400)).width }
    let buttons: [(String, AnyView)] = [
      ("primary", AnyView(Button {} label: { Label("New", systemImage: "plus") }.buttonStyle(KOSButtonStyle(.primary, small: true)))),
      ("secondary", AnyView(Button("Take over") {}.buttonStyle(KOSButtonStyle(.secondary)))),
      ("capsule", AnyView(Button("Hand back") {}.buttonStyle(KOSButtonStyle(.danger, capsule: true)))),
      ("chip", AnyView(Button("Agenda") {}.buttonStyle(ChipStyle(selected: true)))),
      ("icon", AnyView(IconButton(symbol: "plus", label: "New") {})),
    ]
    for (name, button) in buttons {
      let own = width(button, given: 1000)
      #expect(own > 20 && width(button, given: 12) == own, "\(name) is squeezed from \(own) to \(width(button, given: 12))")
    }
  }
}
