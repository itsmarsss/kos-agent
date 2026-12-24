import AppKit
import Testing

@testable import DeviceUI

/// The standard editing keys reach whichever text field has the keyboard, by the responder chain.
@MainActor
@Suite("The Edit menu")
struct EditMenuTests {
  @Test("carries cut, copy, paste, select all, undo and redo under their standard keys")
  func keys() throws {
    let edit = try #require(EditMenu.main().items.last?.submenu)
    let found = edit.items.map { "\($0.title) \($0.keyEquivalentModifierMask.contains(.shift) ? "shift+" : "")cmd+\($0.keyEquivalent)" }
    #expect(found == ["Undo cmd+z", "Redo shift+cmd+z", "Cut cmd+x", "Copy cmd+c", "Paste cmd+v", "Select All cmd+a"])
    #expect(edit.items.allSatisfy { $0.keyEquivalentModifierMask.contains(.command) })
  }

  @Test("sends each to the first responder, never to an object of the app's")
  func responderChain() throws {
    let edit = try #require(EditMenu.main().items.last?.submenu)
    #expect(edit.items.allSatisfy { $0.target == nil && $0.action != nil })
    // A text view answers every one of them itself: paste is the field's own, and nothing of KOS reads the pasteboard.
    let field = NSTextView()
    for item in edit.items where item.title != "Undo" && item.title != "Redo" {
      let action = try #require(item.action)
      #expect(field.responds(to: action), "\(item.title)")
    }
    // Undo and redo are the window's undo manager's, reached the same way.
    #expect(NSWindow().responds(to: Selector(("undo:"))))
    #expect(NSWindow().responds(to: Selector(("redo:"))))
  }

  @Test("Quit is under ⌘Q in the app's own menu, sent to the application")
  func quit() throws {
    let app = try #require(EditMenu.main().items.first?.submenu)
    let quit = try #require(app.items.first)
    #expect(quit.keyEquivalent == "q")
    #expect(quit.keyEquivalentModifierMask == [.command])
    #expect(quit.action == #selector(NSApplication.terminate(_:)))
    #expect(quit.target == nil)
    #expect(NSApplication.shared.responds(to: #selector(NSApplication.terminate(_:))))
  }

  @Test("a key reaches a field in a window through the menu")
  func performs() throws {
    let window = NSWindow(contentRect: CGRect(x: 0, y: 0, width: 200, height: 80), styleMask: .borderless, backing: .buffered, defer: false)
    let field = NSTextView(frame: CGRect(x: 0, y: 0, width: 200, height: 80))
    window.contentView = field
    window.makeFirstResponder(field)
    field.string = "hello"
    let edit = try #require(EditMenu.main().items.last?.submenu)
    let selectAll = try #require(edit.items.first { $0.title == "Select All" })
    // What the menu does with ⌘A: the action, to no target, taken by the window's first responder.
    let action = try #require(selectAll.action)
    #expect(selectAll.target == nil)
    #expect(window.firstResponder === field)
    #expect(field.tryToPerform(action, with: nil))
    #expect(field.selectedRange() == NSRange(location: 0, length: 5))
  }
}
