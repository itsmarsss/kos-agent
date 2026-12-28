import AppKit
import DeviceKit
import SwiftUI
import Testing

@testable import PhoneUI

/// Where the tabs stand at the foot of the screen, in the room the system keeps for the home bar.
@MainActor
@Suite("The tab bar's place")
struct TabBarTests {
  private static let size = CGSize(width: 390, height: 844)
  /// The home bar is 5 high, 8 over the glass's edge.
  private static let homeBar: CGFloat = 13

  /// The page's height, and each tab's frame, over a bottom `inset`.
  private func places(_ inset: CGFloat, bar: Bool = true) throws -> (page: CGFloat, tabs: [CGRect]) {
    var page: CGFloat = 0
    let view = OverTabs(bar: bar ? TabBar(selected: .chat) { _ in } : nil) {
      Color.clear.onGeometryChange(for: CGFloat.self) { $0.size.height } action: { page = $0 }
    }
    .safeAreaInset(edge: .bottom, spacing: 0) { Color.clear.frame(height: inset) }
    NSApplication.shared.accessibilitySetValue(true, forAttribute: NSAccessibility.Attribute(rawValue: "AXEnhancedUserInterface"))
    let host = NSHostingView(rootView: view.frame(width: Self.size.width, height: Self.size.height))
    let window = NSWindow(contentRect: CGRect(origin: .zero, size: Self.size), styleMask: .borderless, backing: .buffered, defer: false)
    window.isReleasedWhenClosed = false
    window.contentView = host
    host.layoutSubtreeIfNeeded()
    RunLoop.main.run(until: Date().addingTimeInterval(0.02))
    let all = window.convertToScreen(host.frame)
    var tabs: [CGRect] = []
    func read(_ node: NSObject, _ key: String) -> Any? { node.responds(to: Selector((key))) ? node.value(forKey: key) : nil }
    func walk(_ node: Any) {
      guard let node = node as? NSObject else { return }
      if let words = read(node, "accessibilityLabel") as? String, PhoneTab.allCases.contains(where: { $0.title == words }), let frame = (read(node, "accessibilityFrame") as? NSValue)?.rectValue {
        tabs.append(CGRect(x: frame.minX - all.minX, y: all.maxY - frame.maxY, width: frame.width, height: frame.height))
      }
      (read(node, "accessibilityChildren") as? [Any])?.forEach(walk)
    }
    host.accessibilityChildren()?.forEach(walk)
    return (page, tabs)
  }

  @Test("under the bar: part of the home bar's room, upright and on its side, and nothing with a home button", arguments: [(34, 18), (21, 18), (0, 0)] as [(CGFloat, CGFloat)])
  func theRoomUnderIt(inset: CGFloat, foot: CGFloat) throws {
    #expect(TabBar.foot(of: inset) == foot)
    let (page, tabs) = try places(inset)
    #expect(tabs.count == PhoneTab.allCases.count)
    for tab in tabs {
      #expect(tab.height >= 44 && tab.width >= 44)
      #expect(abs(tab.maxY - (Self.size.height - foot)) < 0.5)
      if inset > 0 { #expect(tab.maxY < Self.size.height - Self.homeBar) }
    }
    // All the rest is the page's.
    #expect(abs(page - (Self.size.height - foot - TabBar.top - TabBar.tab)) < 0.5)
  }

  /// How far under the line a tab's drawing begins, with `badges`.
  private func ink(_ tab: PhoneTab, _ badges: [PhoneTab: Int] = [:]) throws -> CGFloat {
    let host = NSHostingView(rootView: TabBar(selected: .chat, badges: badges) { _ in }.frame(width: Self.size.width))
    host.frame = CGRect(origin: .zero, size: host.fittingSize)
    host.layoutSubtreeIfNeeded()
    let rep = try #require(host.bitmapImageRepForCachingDisplay(in: host.bounds))
    host.cacheDisplay(in: host.bounds, to: rep)
    let scale = CGFloat(rep.pixelsWide) / Self.size.width
    let wide = rep.pixelsWide / PhoneTab.allCases.count
    let at = try #require(PhoneTab.allCases.firstIndex(of: tab)) * wide
    let line = Int(scale.rounded(.up))
    let ground = try #require(rep.colorAt(x: at + wide / 2, y: line + 1))
    let row = (line..<rep.pixelsHigh).first { y in
      (at + wide / 6..<at + wide * 5 / 6).contains { x in
        guard let c = rep.colorAt(x: x, y: y) else { return false }
        return abs(c.redComponent - ground.redComponent) + abs(c.greenComponent - ground.greenComponent) + abs(c.blueComponent - ground.blueComponent) > 0.15
      }
    }
    return CGFloat(try #require(row) - line) / scale
  }

  @Test("the tallest symbol is as far under the line as the box is over it, and a count is clear of the line")
  func theAirOverTheSymbols() throws {
    #expect(abs(try ink(.chat) - TabBar.air) < 0.5)
    #expect(try ink(.inbox, [.inbox: 2]) >= 4)
  }

  @Test("with no bar, as the keyboard is up, the page ends where the system says")
  func noBar() throws {
    #expect(try places(336, bar: false).page == Self.size.height - 336)
  }
}
