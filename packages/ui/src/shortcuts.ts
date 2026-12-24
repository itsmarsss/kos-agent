/**
 * Every key the dashboard answers, by where it works: what the "?" sheet
 * lists. Only what exists: a key added to a page is added here, and a key
 * listed here that a page stops answering is a bug in one or the other.
 */
export interface Shortcut {
  keys: string;
  does: string;
}

export interface ShortcutGroup {
  where: string;
  keys: Shortcut[];
}

export const SHORTCUTS: readonly ShortcutGroup[] = [
  {
    where: "Anywhere",
    keys: [
      { keys: "⌘K", does: "Search everything, and > for commands (New project, New schedule, New claim, the theme)" },
      { keys: "⌘⇧K", does: "Quick ask, beside the open chat" },
      { keys: "⌘⇧B", does: "KOS's browser" },
      { keys: "/", does: "Search this page" },
      { keys: "?", does: "These keys" },
      { keys: "Esc", does: "Shut the menu or sheet on top" },
    ],
  },
  {
    where: "A chat's box",
    keys: [
      { keys: "↵", does: "Send" },
      { keys: "⇧↵", does: "A new line" },
      { keys: "⌘↵", does: "Stop the turn that is running" },
      { keys: "/  @", does: "Commands, and name things" },
    ],
  },
  {
    where: "The chat list",
    keys: [{ keys: "↓  ↑  ↵", does: "From its search, walk the chats and open one" }],
  },
  {
    where: "An approval",
    keys: [
      { keys: "↵", does: "Approve the ask you went to (never the next one on its own)" },
      { keys: "⌘⌫", does: "Deny it" },
    ],
  },
  {
    where: "The calendar",
    keys: [
      { keys: "T", does: "Today" },
      { keys: "J  K", does: "The next or the last day, week or month" },
      { keys: "D  W  M  A", does: "Day, week, month or the list" },
      { keys: "C", does: "A new event" },
    ],
  },
  {
    where: "Runs, Schedule and other lists",
    keys: [
      { keys: "↑  ↓  Home  End", does: "Move between rows" },
      { keys: "↵  Space", does: "Open the row" },
    ],
  },
  {
    where: "Blobs, and the lists on the kit's rows",
    keys: [
      { keys: "J  K  ↓  ↑", does: "The next or the last row" },
      { keys: "↵", does: "Open the row in the pane" },
      { keys: "Space", does: "Open or shut the pane" },
      { keys: "X  ⇧X", does: "Choose the row; extend from the last chosen" },
      { keys: "⇧J  ⇧K", does: "Move and choose on the way" },
      { keys: "⌘A", does: "Choose every row shown" },
      { keys: "E", does: "Edit" },
      { keys: "O", does: "Open its chat" },
      { keys: "Esc", does: "Shut the pane, then clear the choice" },
    ],
  },
  {
    where: "Projects",
    keys: [
      { keys: "J  K  ↓  ↑", does: "The next or the last card" },
      { keys: "↵", does: "Open the project" },
      { keys: "Space", does: "Its details" },
      { keys: "E", does: "Edit it" },
    ],
  },
  {
    where: "A project's page",
    keys: [
      { keys: "J  K  ↓  ↑", does: "The next or the last row" },
      { keys: "↵", does: "Open the row" },
    ],
  },
  {
    where: "Memory, a claim",
    keys: [
      { keys: "P", does: "Pin or unpin" },
      { keys: "E", does: "Edit" },
      { keys: "Delete", does: "Forget, after you confirm" },
    ],
  },
  {
    where: "Files",
    keys: [
      { keys: "↓  ↑", does: "The next or the last row" },
      { keys: "A to Z", does: "Go to the name that starts so" },
      { keys: "↵", does: "Open" },
      { keys: "Space", does: "Quick Look" },
      { keys: "⇧↓  ⇧↑  ⌘A", does: "Choose on the way, choose all" },
      { keys: "F2", does: "Rename" },
      { keys: "→  ←", does: "Open a folder in place, and shut it" },
      { keys: "⌘↓  ⌘↑", does: "Open, and go up a folder" },
      { keys: "⌘D", does: "Duplicate" },
      { keys: "⌘⌫", does: "Move to the Trash" },
      { keys: "⌘I", does: "Info" },
      { keys: "⌘⇧N", does: "New folder" },
      { keys: "⌘1  ⌘2  ⌘3", does: "The views" },
      { keys: "Menu  ⇧F10", does: "The selection's menu" },
    ],
  },
  {
    where: "Menus and sheets",
    keys: [
      { keys: "↑  ↓  Home  End", does: "Walk a menu's rows" },
      { keys: "Tab", does: "Stays inside a sheet while it is open" },
      { keys: "↵", does: "In New project's or New schedule's name: create it" },
    ],
  },
];

/** A key pressed with nothing to type into, and no other key held: the page's own, not a field's. */
export function isLooseKey(e: KeyboardEvent): boolean {
  const t = e.target instanceof Element ? e.target : null;
  return !e.metaKey && !e.ctrlKey && !e.altKey && !t?.closest("input, textarea, select, [contenteditable=''], [contenteditable='true']");
}

const SYMBOL_WORDS: Record<string, string> = {
  "⌘": "Command",
  "⇧": "Shift",
  "⌥": "Option",
  "⌃": "Control",
  "↵": "Return",
  "⌫": "Delete",
  "↑": "Up",
  "↓": "Down",
  "←": "Left",
  "→": "Right",
  "/": "Slash",
  "?": "Question mark",
  ">": "Greater than",
  "@": "At",
};

/**
 * A keycap as words, for a screen reader: "⌘⇧K" is "Command Shift K".
 * Read as they are drawn, the symbols came out as "place of interest sign"
 * and "erase to the left".
 */
export function keyWords(cap: string): string {
  const words: string[] = [];
  let run = "";
  for (const ch of cap) {
    const word = SYMBOL_WORDS[ch];
    if (word === undefined) {
      run += ch;
      continue;
    }
    if (run.trim()) words.push(run.trim());
    run = "";
    words.push(word);
  }
  if (run.trim()) words.push(run.trim());
  return words.join(" ");
}
