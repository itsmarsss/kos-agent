/**
 * Settings, findable by name.
 *
 * The nine tabs, the tabs inside two of them, every row each tab draws
 * under the tab (and inner tab) it sits in, and where each address of the
 * seventeen tabs before them now lands. A query matches fuzzily, so "bnd"
 * finds Bind address and "chrom" finds Chrome to run, and the best matches
 * come first: the whole word, then where words begin, then letters in order.
 * settingsindex.test.ts keeps this list in step with the tabs' files.
 */

/** The rail, one flat list. */
export const TABS = [
  { id: "general", label: "General", blurb: "You, your time, the look" },
  { id: "models", label: "Models", blurb: "Engines, models, keys" },
  { id: "connections", label: "Connections", blurb: "Accounts, channels, calendars" },
  { id: "devices", label: "Devices", blurb: "Macs, Chrome, phones" },
  { id: "behaviour", label: "Behaviour", blurb: "Unwatched work, limits" },
  { id: "memory", label: "Memory & context", blurb: "Chat limits, memory, undo" },
  { id: "security", label: "Security", blurb: "Access, sites, approvals" },
  { id: "extensions", label: "Extensions", blurb: "Skills, MCP servers, modules" },
  { id: "system", label: "System", blurb: "Updates, restart, halt" },
] as const;

export type SettingsTab = (typeof TABS)[number]["id"];

/** The tabs inside a tab, first the one it opens on. */
export const INNER = {
  connections: [
    { id: "accounts", label: "Accounts" },
    { id: "channels", label: "Channels" },
    { id: "calendars", label: "Calendars" },
  ],
  extensions: [
    { id: "skills", label: "Skills" },
    { id: "mcp", label: "MCP servers" },
    { id: "modules", label: "Modules" },
  ],
} as const;

/** Cards with an address of their own under their tab (`#/settings/system/updates`), by the title the page lands on. */
export const CARDS = { system: { updates: "Version and updates" } } as const;

export type CardId = { [K in keyof typeof CARDS]: keyof (typeof CARDS)[K] }[keyof typeof CARDS];

/** The title of the card an address names in a tab; none for any other. */
export function cardOf(tab: SettingsTab, sub: string | undefined): string | undefined {
  const cards = (CARDS as Record<string, Readonly<Record<string, string>>>)[tab];
  return cards && sub !== undefined && Object.hasOwn(cards, sub) ? cards[sub] : undefined;
}

export type InnerTab = { [K in keyof typeof INNER]: (typeof INNER)[K][number]["id"] }[keyof typeof INNER];

const innerList = (tab: SettingsTab): readonly { id: InnerTab; label: string }[] | undefined => (INNER as Record<string, readonly { id: InnerTab; label: string }[]>)[tab];

export function isSettingsTab(id: string | undefined): id is SettingsTab {
  return TABS.some((t) => t.id === id);
}

/** The inner tab an address names, else the tab's first; none for a tab without them. */
export function innerOf(tab: SettingsTab, sub: string | undefined): InnerTab | undefined {
  const list = innerList(tab);
  if (!list) return undefined;
  return list.find((s) => s.id === sub)?.id ?? list[0]!.id;
}

/** Where a setting lives: its tab, and its inner tab when the tab has them, or the card an address names in it. */
export interface SettingsPlace {
  tab: SettingsTab;
  sub?: InnerTab | CardId;
}

/**
 * Every tab the page had before the nine, and where its settings went, so a
 * link anyone kept (a bookmark, a chat, KOS for Mac's Devices link, a push's
 * address) still lands on them. Spend left Settings for a page of its own.
 */
export const REDIRECTS: Readonly<Record<string, SettingsPlace | "usage">> = {
  you: { tab: "general" },
  appearance: { tab: "general" },
  providers: { tab: "models" },
  models: { tab: "models" },
  conversation: { tab: "memory" },
  behaviour: { tab: "behaviour" },
  skills: { tab: "extensions", sub: "skills" },
  mcp: { tab: "extensions", sub: "mcp" },
  modules: { tab: "extensions", sub: "modules" },
  connections: { tab: "connections", sub: "accounts" },
  calendar: { tab: "connections", sub: "calendars" },
  browser: { tab: "devices" },
  devices: { tab: "devices" },
  permissions: { tab: "security" },
  network: { tab: "security" },
  workspace: { tab: "system" },
  spend: "usage",
};

/** Where an address under #/settings opens: a tab, the Usage page, or nothing for a name no tab ever had. */
export function settingsPlace(section: string | undefined, sub?: string): SettingsPlace | "usage" | undefined {
  if (section === undefined) return undefined;
  const moved = REDIRECTS[section];
  if (moved === "usage") return moved;
  const tab = isSettingsTab(section) ? section : moved?.tab;
  if (!tab) return undefined;
  if (cardOf(tab, sub)) return { tab, sub: sub as CardId };
  const inner = innerOf(tab, sub ?? moved?.sub);
  return inner ? { tab, sub: inner } : { tab };
}

/**
 * Where a setting means something. `mac-host`: only on a Mac host; on a VM
 * it is hidden (`onVm: "hide"`) or greyed and explained (`"explain"`).
 * `vm-config`: the VM's compose file sets it, so it is read-only there.
 * `this-browser`: kept by this browser alone.
 */
export type RowScope = "mac-host" | "vm-config" | "this-browser";

/** One thing to find: a setting, or a card over a few, in a tab. */
export interface SettingEntry {
  tab: SettingsTab;
  sub?: InnerTab;
  label: string;
  /** More words it is known by: its hint, or what else it is called. */
  words?: string;
  scope?: RowScope;
  /** On a VM, a Mac-host row is left out (`hide`) or greyed with a line (`explain`). */
  onVm?: "hide" | "explain";
}

/** Every row the tabs draw, by tab. */
export const SETTINGS: SettingEntry[] = [
  { tab: "general", label: "Needs you", words: "waiting sign in vault locked halted attention" },
  { tab: "general", label: "Name", words: "what KOS calls you" },
  { tab: "general", label: "Time zone", words: "timezone schedules today" },
  { tab: "general", label: "Owner id", words: "identifies you across channels copy" },
  { tab: "general", label: "Standing rules", words: "never always rule quiet hours remember memory brief" },
  { tab: "general", label: "Theme", words: "dark light system appearance" },
  { tab: "general", label: "Density", words: "compact comfortable standard spacing", scope: "this-browser" },
  { tab: "general", label: "KOS's face", words: "blob avatar colour color icon look" },

  { tab: "models", label: "Engine", words: "chat engine sdk claude code subscription api key provider who does the thinking" },
  { tab: "models", label: "Claude Code", words: "engine program version bundled shared copy" },
  { tab: "models", label: "Default model", words: "engine model chat default" },
  { tab: "models", label: "Thinking effort", words: "thinking reasoning effort" },
  { tab: "models", label: "Build model", words: "coding agent builds" },
  { tab: "models", label: "Main model", words: "reasoning thinking model provider token limit" },
  { tab: "models", label: "Cheap model", words: "salience small fast model" },
  { tab: "models", label: "Screen model", words: "computer chrome clicks vision" },
  { tab: "models", label: "Anthropic", words: "api key provider" },
  { tab: "models", label: "OpenAI", words: "api key provider gpt" },
  { tab: "models", label: "Your own server", words: "custom endpoint base url ollama local gateway openai compatible" },
  { tab: "models", label: "Classifier", words: "endpoint url memory sort messages" },
  { tab: "models", label: "Speech to text", words: "voice transcribe microphone talk chrome whisper" },
  { tab: "models", label: "Usage and prices", words: "spend cost tokens rates money" },

  { tab: "connections", sub: "accounts", label: "Accounts", words: "google microsoft outlook gmail mail calendar files reconnect primary rename colour color remove disconnect admin approval sign in" },
  { tab: "connections", sub: "accounts", label: "Add account", words: "google microsoft outlook gmail school work personal sign in connect" },
  { tab: "connections", sub: "accounts", label: "App setup", words: "google oauth client json microsoft azure entra app registration client id redirect uri" },
  { tab: "connections", sub: "channels", label: "Bot token", words: "discord token bot" },
  { tab: "connections", sub: "channels", label: "Your Discord id", words: "discord owner id user" },
  { tab: "connections", sub: "channels", label: "Server", words: "discord guild server channels" },
  { tab: "connections", sub: "channels", label: "Scheduled posts where only you read", words: "discord jobs post without asking unasked" },
  { tab: "connections", sub: "channels", label: "Messages thread", words: "imessage messages sms", scope: "mac-host", onVm: "explain" },
  { tab: "connections", sub: "channels", label: "Hook secret", words: "webhook hooks secret trigger" },
  { tab: "connections", sub: "calendars", label: "Tell KOS your schedule", words: "note each turn today agenda context" },
  { tab: "connections", sub: "calendars", label: "Reminders for KOS's events", words: "default reminder minutes before event alert" },
  { tab: "connections", sub: "calendars", label: "Calendars KOS reads", words: "google microsoft outlook account calendar id primary default shared team" },
  { tab: "connections", sub: "calendars", label: "Reminders for your accounts' events", words: "google microsoft outlook reminder minutes before invite" },
  { tab: "connections", sub: "calendars", label: "Read your accounts every", words: "google microsoft refresh interval sync poll minutes" },
  { tab: "connections", sub: "calendars", label: "Days back KOS keeps", words: "google microsoft past cache window" },
  { tab: "connections", sub: "calendars", label: "Days ahead KOS keeps", words: "google microsoft future cache window" },

  { tab: "devices", label: "Add a device", words: "pair pairing code kos device extension chrome mac" },
  { tab: "devices", label: "Add the cloud browser", words: "pair cloud browser chromium vm" },
  { tab: "devices", label: "Get the apps", words: "install build kos for mac chrome extension" },
  { tab: "devices", label: "KOS asks for", words: "session length minutes" },
  { tab: "devices", label: "Work you did not start may use a computer", words: "unattended schedules" },
  { tab: "devices", label: "KOS works in", words: "browser cloud chrome preferred default vm" },
  { tab: "devices", label: "Show the window on this machine", words: "headed headless kos's browser chrome", scope: "mac-host", onVm: "hide" },
  { tab: "devices", label: "Chrome to run", words: "binary chromium path kos's browser", scope: "mac-host", onVm: "hide" },
  { tab: "devices", label: "Unpacked extension folders", words: "extensions kos's browser", scope: "mac-host", onVm: "hide" },
  { tab: "devices", label: "Where the address bar searches", words: "search engine duckduckgo google kos's browser", scope: "mac-host", onVm: "hide" },
  { tab: "devices", label: "Restart the browser", words: "kos's browser chrome restart", scope: "mac-host", onVm: "hide" },
  { tab: "devices", label: "Phones on this Wi-Fi", words: "lan iphone network", scope: "mac-host", onVm: "explain" },
  { tab: "devices", label: "Install KOS on this phone", words: "home screen app pwa add install android iphone" },
  { tab: "devices", label: "Notifications on this phone", words: "push web notify lock screen pwa", scope: "this-browser" },
  { tab: "devices", label: "Phone notifications", words: "push apns iphone lock screen key p8 team bundle" },
  { tab: "devices", label: "APNs key", words: "push apple p8 vault" },
  { tab: "devices", label: "Key ID", words: "push apns apple" },
  { tab: "devices", label: "Team ID", words: "push apns apple developer" },
  { tab: "devices", label: "Bundle ID", words: "push apns iphone xcode topic" },
  { tab: "devices", label: "Update devices on their own", words: "auto update rebuild" },

  { tab: "behaviour", label: "Try to fix failures on its own", words: "autofix" },
  { tab: "behaviour", label: "Check in on its own", words: "heartbeat minutes timer" },
  { tab: "behaviour", label: "Schedules that ask KOS, per hour", words: "budget self prompt" },
  { tab: "behaviour", label: "Run a missed schedule within", words: "catch up missed late restart sleep skip hours" },
  { tab: "behaviour", label: "Wait for your approval", words: "approval timeout minutes" },
  { tab: "behaviour", label: "An unanswered ask keeps", words: "approval expiry expires hours" },
  { tab: "behaviour", label: "Steps in a turn", words: "max steps effort" },
  { tab: "behaviour", label: "Steps on a screen", words: "screen steps computer chrome" },
  { tab: "behaviour", label: "Steps in a fix attempt", words: "fix steps" },
  { tab: "behaviour", label: "A build may run", words: "coding agent build timeout minutes" },
  { tab: "behaviour", label: "Steps a build may take", words: "coding agent turns" },
  { tab: "behaviour", label: "A build looks stuck after", words: "stall quiet minutes" },

  { tab: "memory", label: "Drop old messages", words: "trim history" },
  { tab: "memory", label: "Chat length KOS rereads", words: "history budget tokens characters" },
  { tab: "memory", label: "Messages KOS rereads", words: "exchanges kept" },
  { tab: "memory", label: "Longest single result", words: "tool result cap characters" },
  { tab: "memory", label: "Set big results aside once read", words: "context recall pdf page long results tokens smart" },
  { tab: "memory", label: "Extract memory in the background", words: "memory extraction" },
  { tab: "memory", label: "Read new chat after", words: "memory extraction characters every" },
  { tab: "memory", label: "Settle a conflict alone when", words: "question disagree confidence percent sure memory decide" },
  { tab: "memory", label: "Days a turn can be undone", words: "undo journal keep" },
  { tab: "memory", label: "Upkeep", words: "memory schedules read tidy observe run now dream jobs" },
  { tab: "memory", label: "Other apps", words: "callers api key token share memory apps revoke" },
  { tab: "memory", label: "Add an app", words: "caller new key token share memory tags" },

  { tab: "security", label: "Dashboard token", words: "token password sign in" },
  { tab: "security", label: "Sign this browser in", words: "token remember browser" },
  { tab: "security", label: "Remembered browsers", words: "sessions cookies sign out revoke" },
  { tab: "security", label: "Bind address", words: "host listen network", scope: "vm-config" },
  { tab: "security", label: "Dashboard port", words: "port network", scope: "vm-config" },
  { tab: "security", label: "Sites port", words: "port network sites", scope: "vm-config" },
  { tab: "security", label: "Sites KOS may reach", words: "allowed hosts fetch network" },
  { tab: "security", label: "Remembered approvals", words: "permissions always rules revoke" },
  { tab: "security", label: "Vault", words: "secrets passwords logins cards keys unlock" },
  { tab: "security", label: "Vault key", words: "vault rotate encrypt secrets" },
  { tab: "security", label: "Vault passphrase", words: "vault passphrase password lock secrets" },
  { tab: "security", label: "Unlock at login", words: "vault kos for mac keychain", scope: "mac-host", onVm: "explain" },
  { tab: "security", label: "Sign out every other browser", words: "danger sessions revoke all" },
  { tab: "security", label: "Revoke every remembered approval", words: "danger permissions all" },
  { tab: "security", label: "Wipe vault", words: "danger vault secrets erase delete all" },

  { tab: "extensions", sub: "skills", label: "Skills", words: "skill prompt script installed remove update which filter project kind state" },
  { tab: "extensions", sub: "skills", label: "Add a skill", words: "install skill catalogue github" },
  { tab: "extensions", sub: "mcp", label: "MCP servers", words: "mcp tools protocol remove" },
  { tab: "extensions", sub: "mcp", label: "Add a server", words: "mcp install registry" },
  { tab: "extensions", sub: "modules", label: "Built in", words: "features modules calendar" },
  { tab: "extensions", sub: "modules", label: "Your modules", words: "modules blueprint instances remove update" },
  { tab: "extensions", sub: "modules", label: "Install a module", words: "git url folder" },

  { tab: "system", label: "Workspace", words: "folder path where" },
  { tab: "system", label: "Settings file", words: "env file .env" },
  { tab: "system", label: "Sites served at", words: "sites url address" },
  { tab: "system", label: "Show in Finder", words: "open folder finder", scope: "mac-host", onVm: "hide" },
  { tab: "system", label: "Version", words: "commit build sha git about" },
  { tab: "system", label: "Updates", words: "update upgrade now check available new version" },
  { tab: "system", label: "Update every night", words: "nightly auto update automatic" },
  { tab: "system", label: "Nightly hour", words: "nightly update hour time when" },
  { tab: "system", label: "Last update", words: "update result failed" },
  { tab: "system", label: "Screen", words: "viewport window height safe area scroll display diagnostics about" },
  { tab: "system", label: "Restart KOS", words: "restart host" },
  { tab: "system", label: "Halt KOS", words: "kill stop halt resume danger" },
];

/** The rows a VM leaves out: said on General, with Show them. */
export const HIDDEN_ON_VM: readonly SettingEntry[] = SETTINGS.filter((e) => e.scope === "mac-host" && e.onVm === "hide");

export interface SettingHit {
  tab: SettingsTab;
  sub?: InnerTab;
  /** The setting, or nothing when the hit is the tab itself. */
  label?: string;
  score: number;
  /** Where the query's letters fell in what is shown, to mark them. */
  marks: number[];
}

/**
 * How well `query` matches `text`: its letters in order, scored higher for
 * a match that is one run, that starts a word, and that starts the text.
 * Undefined when the letters are not all there in order.
 */
export function fuzzy(query: string, text: string): { score: number; marks: number[] } | undefined {
  const q = query.toLowerCase();
  const t = text.toLowerCase();
  if (!q) return { score: 0, marks: [] };
  const whole = t.indexOf(q);
  if (whole >= 0) {
    const atWord = whole === 0 || !/[a-z0-9]/.test(t[whole - 1]!);
    return { score: 100 + (atWord ? 40 : 0) + (whole === 0 ? 20 : 0) - t.length / 100, marks: [...q].map((_, i) => whole + i) };
  }
  const marks: number[] = [];
  let score = 0;
  let from = 0;
  for (const ch of q) {
    if (ch === " ") continue;
    const at = t.indexOf(ch, from);
    if (at < 0) return undefined;
    const atWord = at === 0 || !/[a-z0-9]/.test(t[at - 1]!);
    score += atWord ? 8 : 0;
    score += marks.length && at === marks[marks.length - 1]! + 1 ? 5 : 0;
    score -= Math.min(at - from, 10) * 0.5;
    marks.push(at);
    from = at + 1;
  }
  return { score, marks };
}

export function tabLabel(tab: SettingsTab): string {
  return TABS.find((t) => t.id === tab)!.label;
}

/** A place in words: "Connections · Channels". */
export function placeLabel(tab: SettingsTab, sub?: InnerTab): string {
  const inner = sub ? innerList(tab)?.find((s) => s.id === sub)?.label : undefined;
  return inner ? `${tabLabel(tab)} · ${inner}` : tabLabel(tab);
}

/**
 * The settings and tabs a query finds, best first. Each word of the query
 * must match the label, its words, or its tab's name; a match on the label
 * itself counts most. `hidden` leaves out the rows this host hides.
 */
export function searchSettings(query: string, entries: readonly SettingEntry[] = SETTINGS, limit = 12, hidden: (e: SettingEntry) => boolean = () => false): SettingHit[] {
  const words = query.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const hits: SettingHit[] = [];
  const consider = (place: Pick<SettingHit, "tab" | "sub">, label: string | undefined, shown: string, more: string): void => {
    let score = 0;
    const marks: number[] = [];
    for (const word of words) {
      const onShown = fuzzy(word, shown);
      const onMore = fuzzy(word, more);
      if (!onShown && !onMore) return;
      if (onShown && (!onMore || onShown.score + 20 >= onMore.score)) {
        score += onShown.score + 20;
        marks.push(...onShown.marks);
      } else score += onMore!.score;
    }
    hits.push({ ...place, ...(label !== undefined ? { label } : {}), score, marks: [...new Set(marks)].sort((a, b) => a - b) });
  };
  for (const t of TABS) consider({ tab: t.id }, undefined, t.label, t.blurb);
  for (const e of entries) {
    if (hidden(e)) continue;
    consider({ tab: e.tab, ...(e.sub ? { sub: e.sub } : {}) }, e.label, e.label, `${e.words ?? ""} ${placeLabel(e.tab, e.sub)}`);
  }
  return hits.sort((a, b) => b.score - a.score).slice(0, limit);
}
