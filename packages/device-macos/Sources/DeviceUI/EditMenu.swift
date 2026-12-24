import AppKit

/// The app's main menu: an Edit menu, and nothing else.
///
/// KOS for Mac lives in the menu bar and shows no menu of its own there, but AppKit finds the standard key
/// equivalents (⌘X, ⌘C, ⌘V, ⌘A, ⌘Z, ⇧⌘Z) through the main menu all the same. Each item goes to the first responder
/// (no target), so the text field that has the keyboard does the work itself, in every window alike: nothing here
/// reads the pasteboard, and no field is wired by hand.
@MainActor
public enum EditMenu {
  /// One standard editing command: its title, the responder's own action, and its key.
  public struct Command: Equatable {
    public let title: String
    public let action: Selector
    public let key: String
    public let modifiers: NSEvent.ModifierFlags
  }

  public static let commands: [Command] = [
    Command(title: "Undo", action: Selector(("undo:")), key: "z", modifiers: [.command]),
    Command(title: "Redo", action: Selector(("redo:")), key: "z", modifiers: [.command, .shift]),
    Command(title: "Cut", action: #selector(NSText.cut(_:)), key: "x", modifiers: [.command]),
    Command(title: "Copy", action: #selector(NSText.copy(_:)), key: "c", modifiers: [.command]),
    Command(title: "Paste", action: #selector(NSText.paste(_:)), key: "v", modifiers: [.command]),
    Command(title: "Select All", action: #selector(NSText.selectAll(_:)), key: "a", modifiers: [.command]),
  ]

  /// The main menu to give NSApp: one item, Edit, holding the commands.
  public static func main() -> NSMenu {
    let edit = NSMenu(title: "Edit")
    for command in commands {
      let item = NSMenuItem(title: command.title, action: command.action, keyEquivalent: command.key)
      item.keyEquivalentModifierMask = command.modifiers
      // No target: the responder chain finds whoever has the keyboard.
      item.target = nil
      edit.addItem(item)
    }
    let main = NSMenu()
    let holder = NSMenuItem(title: "Edit", action: nil, keyEquivalent: "")
    holder.submenu = edit
    main.addItem(holder)
    return main
  }
}
