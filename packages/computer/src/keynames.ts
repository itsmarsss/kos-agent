/**
 * A key combination as KOS for Mac reads it (DeviceCore, KeyCombo), read
 * here the same way so a key step is judged as the keys the device will
 * press: every alias the device takes for a modifier or a key is one name
 * here. The two tables are held together by one list both sides' tests
 * read (packages/shared/fixtures/keynames.json). A combination this side
 * cannot read is not guessed at: the caller holds it for the owner.
 */

const MODIFIERS: Readonly<Record<string, string>> = {
  cmd: "cmd",
  command: "cmd",
  meta: "cmd",
  super: "cmd",
  win: "cmd",
  windows: "cmd",
  shift: "shift",
  ctrl: "ctrl",
  control: "ctrl",
  alt: "alt",
  option: "alt",
  opt: "alt",
  fn: "fn",
  function: "fn",
};

const NAMED: Readonly<Record<string, string>> = {
  return: "return",
  enter: "return",
  ret: "return",
  kpenter: "kpenter",
  tab: "tab",
  space: "space",
  spacebar: "space",
  escape: "escape",
  esc: "escape",
  backspace: "backspace",
  delete: "delete",
  del: "delete",
  forwarddelete: "delete",
  capslock: "capslock",
  help: "help",
  insert: "help",
  home: "home",
  end: "end",
  pageup: "pageup",
  prior: "pageup",
  pagedown: "pagedown",
  next: "pagedown",
  left: "left",
  right: "right",
  down: "down",
  up: "up",
  arrowleft: "left",
  arrowright: "right",
  arrowdown: "down",
  arrowup: "up",
  minus: "-",
  equal: "=",
  equals: "=",
  bracketleft: "[",
  bracketright: "]",
  semicolon: ";",
  apostrophe: "'",
  quote: "'",
  grave: "`",
  backslash: "\\",
  comma: ",",
  period: ".",
  slash: "/",
  volumeup: "volumeup",
  volumedown: "volumedown",
  mute: "mute",
  plus: "plus",
};

/** The characters a key is named by itself, and those typed with shift on them. */
const CHARACTERS = "asdfhgzxcvbqweryt123465=97-80]ou[ip" + "lj'k;\\,/nm.`" + "!@#$%^&*()_{}|:\"<>?~";
const FUNCTION_KEYS = 20;

/** A name as the device compares it: lowercased, underscores gone, a modifier's left or right side dropped (Control_L, cmdr). */
function normalized(name: string): string {
  const n = name.toLowerCase().replaceAll("_", "");
  return n.length > 2 && (n.endsWith("l") || n.endsWith("r")) && MODIFIERS[n.slice(0, -1)] !== undefined ? n.slice(0, -1) : n;
}

function modifierOf(name: string): string | undefined {
  return MODIFIERS[normalized(name)];
}

function keyOf(name: string): string | undefined {
  if ([...name].length === 1) {
    if (name === "+") return "plus";
    if (CHARACTERS.includes(name.toLowerCase())) return name.toLowerCase();
  }
  const n = normalized(name);
  const named = NAMED[n];
  if (named !== undefined) return named;
  const f = /^f([1-9][0-9]?)$/.exec(n);
  return f && Number(f[1]) <= FUNCTION_KEYS ? n : undefined;
}

/**
 * A combination's parts by their one name each, modifiers first and the
 * key last ("Super_L+Return" is ["cmd", "return"]); undefined for one the
 * device would not take either, or that is not text at all.
 */
export function keyParts(text: unknown): string[] | undefined {
  if (typeof text !== "string") return undefined;
  const trimmed = text.replace(/^[ \t]+|[ \t]+$/g, "");
  if (!trimmed) return undefined;
  const parts = (trimmed === "+" ? ["+"] : trimmed.endsWith("++") ? [...trimmed.slice(0, -2).split("+"), "+"] : trimmed.split("+")).map((p) => p.replace(/^[ \t]+|[ \t]+$/g, ""));
  const last = parts.pop();
  if (last === undefined || !last || parts.some((p) => !p)) return undefined;
  const modifiers = parts.map(modifierOf);
  // A modifier pressed by itself is a key too.
  const key = keyOf(last) ?? modifierOf(last);
  if (key === undefined || modifiers.some((m) => m === undefined)) return undefined;
  return [...new Set(modifiers as string[]), key];
}
