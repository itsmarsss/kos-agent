import { randomBytes } from "node:crypto";

import type { Db } from "@kos/harness";

import type { DeviceRole } from "./protocol.js";

/**
 * The devices the owner has paired: who each is and the key it proves
 * itself with. Whether one is online is the hub's business and does not
 * survive a restart; this is the part that must.
 *
 * A trust table: the kernel's sql fence never lets a model write it, since
 * a row here decides which computers KOS will drive.
 */

const SCHEMA = `
CREATE TABLE IF NOT EXISTS devices (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  platform TEXT NOT NULL,
  public_key TEXT NOT NULL UNIQUE,
  paired_at INTEGER NOT NULL,
  last_seen INTEGER
);
CREATE TABLE IF NOT EXISTS device_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS device_updates (
  device TEXT NOT NULL,
  build TEXT NOT NULL,
  from_build TEXT,
  outcome TEXT NOT NULL,
  detail TEXT,
  at INTEGER NOT NULL,
  PRIMARY KEY (device, build)
);
CREATE TABLE IF NOT EXISTS device_push (
  device TEXT PRIMARY KEY,
  token TEXT NOT NULL,
  env TEXT NOT NULL,
  at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS device_owed (
  id TEXT PRIMARY KEY,
  device TEXT NOT NULL,
  chat TEXT,
  said TEXT NOT NULL,
  mid TEXT,
  unread TEXT,
  error TEXT NOT NULL,
  gone INTEGER NOT NULL,
  at INTEGER NOT NULL
);
`;

/**
 * The owner's rules for computer use on the KOS side. The device keeps its
 * own (how long a session may last, whether it asks), and wins: these only
 * say what KOS asks for, and whether work nobody started may ask at all.
 * A trust table too, since `unattended` lets a schedule reach a computer.
 */
export interface ComputerSettings {
  /** How long KOS asks for when a chat does not say. */
  askMinutes: number;
  /** Whether a schedule, a blob's own timer or a guest's message may start a session. */
  unattended: boolean;
  /** Whether phones on the home Wi-Fi may reach the device socket, over the listener KOS opens for them (lan.ts). */
  lan: boolean;
  /** Whether a device app behind KOS's build updates on its own (updates.ts); KOS for Mac only once signing is set up. */
  autoUpdate: boolean;
  /** Which Chrome chrome.start uses when none is named: KOS's cloud browser, the owner's own Chrome, or neither unasked. */
  browser: BrowserChoice;
}

/** The Chrome KOS prefers: its cloud browser while one is online, the owner's own while one is, or the owner asked which. */
export type BrowserChoice = "cloud" | "owner" | "ask";
export const BROWSER_CHOICES: readonly BrowserChoice[] = ["cloud", "owner", "ask"];

export const DEFAULT_SETTINGS: ComputerSettings = { askMinutes: 15, unattended: false, lan: false, autoUpdate: true, browser: "cloud" };
export const MAX_ASK_MINUTES = 480;

export interface Device {
  id: string;
  name: string;
  platform: string;
  publicKey: string;
  pairedAt: number;
  lastSeen: number | null;
  /** KOS's cloud browser, set by the code it paired with; none for the owner's own devices. */
  role?: DeviceRole;
}

interface Row {
  id: string;
  name: string;
  platform: string;
  public_key: string;
  paired_at: number;
  last_seen: number | null;
  role: string | null;
}

/** How far one update of a device to one build got: KOS told it or began it, it took, or it did not. */
export type UpdateOutcome = "told" | "reloading" | "installing" | "installed" | "updated" | "failed" | "still_behind";

export interface UpdateAttempt {
  device: string;
  /** The build it was being updated to, and the one it ran then (none for an app stamped before builds were). */
  build: string;
  from?: string;
  outcome: UpdateOutcome;
  detail?: string;
  at: number;
}

/** One of the owner's messages KOS will not run, for the device it came from to put back in its box. */
export interface OwedWords {
  /** The chat it was for; none for one that never had an id. */
  chat: string | null;
  said: string;
  /** The id the device sent them with. */
  mid?: string;
  /** The words as they stood, where a Stop took them before KOS read them. */
  unread?: string;
  /** Why they did not run. */
  error: string;
  /** Its chat was not there already as they were refused. */
  gone?: boolean;
}

/** The most messages owed to one device, the oldest going first, and how long each waits for it. */
const OWED_KEPT = 50;
const OWED_MS = 24 * 60 * 60_000;
const OWED = "id, chat, said, mid, unread, error, gone";
interface OwedRow {
  id: string;
  chat: string | null;
  said: string;
  mid: string | null;
  unread: string | null;
  error: string;
  gone: number;
}
const owedOf = ({ mid, unread, gone, ...r }: OwedRow): OwedWords & { id: string } => ({ ...r, ...(mid === null ? {} : { mid }), ...(unread === null ? {} : { unread }), gone: gone === 1 });

/** Which of APNs' two gateways a phone's token is good on: the sandbox for a build run from Xcode, production for TestFlight and the App Store. */
export type PushEnv = "sandbox" | "production";

/** Where a phone's notifications go: the token its iPhone gave it, for the gateway it is good on. */
export interface PushTarget {
  device: string;
  token: string;
  env: PushEnv;
  at: number;
}

/**
 * The owner's APNs key as Settings keeps it: the key's id, the team, the
 * app's bundle id, and the vault secret holding the .p8 itself, by handle.
 * None of these is the key; the key is only ever read from the vault.
 */
export interface PushSettings {
  keyId: string;
  teamId: string;
  topic: string;
  secret: string;
}

const PUSH_FIELDS = ["keyId", "teamId", "topic", "secret"] as const satisfies readonly (keyof PushSettings)[];

const toDevice = (r: Row): Device => ({
  id: r.id,
  name: r.name,
  platform: r.platform,
  publicKey: r.public_key,
  pairedAt: r.paired_at,
  lastSeen: r.last_seen,
  ...(r.role === "cloud" ? { role: "cloud" as const } : {}),
});

/** A device's name, as given: trimmed, one line, and short enough for a menu. */
export function cleanName(name: string): string {
  return name.replace(/\s+/g, " ").trim().slice(0, 60);
}

export class DeviceStore {
  constructor(
    private readonly db: Db,
    private readonly now: () => number = Date.now,
    /** Told of words owed to a device that will never have them: too old, too many, or the device removed. */
    private readonly lost: (words: OwedWords) => void = () => undefined,
  ) {
    this.db.exec(SCHEMA);
    // Added with the cloud browser: a store made before it has no role column, and its devices are none of them cloud browsers.
    const columns = this.db.prepare(`PRAGMA table_info(devices)`).all() as { name: string }[];
    if (!columns.some((c) => c.name === "role")) this.db.exec(`ALTER TABLE devices ADD COLUMN role TEXT`);
    // Which vault key a Mac holds, learnt when it answers with it; on its pairing's row, so unpairing forgets which Mac it was (the Mac keeps the key).
    if (!columns.some((c) => c.name === "vault_key")) this.db.exec(`ALTER TABLE devices ADD COLUMN vault_key TEXT`);
    const owed = this.db.prepare(`PRAGMA table_info(device_owed)`).all() as { name: string }[];
    if (!owed.some((c) => c.name === "mid")) this.db.exec(`ALTER TABLE device_owed ADD COLUMN mid TEXT`);
  }

  add(input: { name: string; platform: string; publicKey: string; role?: DeviceRole }): Device {
    const id = `dev_${randomBytes(9).toString("base64url")}`;
    const name = this.unique(cleanName(input.name) || "Computer");
    this.db
      .prepare(`INSERT INTO devices (id, name, platform, public_key, paired_at, role) VALUES (?, ?, ?, ?, ?, ?)`)
      .run(id, name, input.platform.slice(0, 20), input.publicKey, this.now(), input.role ?? null);
    return this.get(id)!;
  }

  /** A name no other device has: "Studio MacBook", then "Studio MacBook 2", so the owner can say which. */
  private unique(name: string): string {
    const taken = new Set(this.list().map((d) => d.name.toLowerCase()));
    if (!taken.has(name.toLowerCase())) return name;
    let n = 2;
    while (taken.has(`${name} ${n}`.toLowerCase())) n++;
    return `${name} ${n}`;
  }

  get(id: string): Device | undefined {
    const row = this.db.prepare(`SELECT * FROM devices WHERE id = ?`).get(id) as Row | undefined;
    return row ? toDevice(row) : undefined;
  }

  byKey(publicKey: string): Device | undefined {
    const row = this.db.prepare(`SELECT * FROM devices WHERE public_key = ?`).get(publicKey) as Row | undefined;
    return row ? toDevice(row) : undefined;
  }

  list(): Device[] {
    return (this.db.prepare(`SELECT * FROM devices ORDER BY paired_at`).all() as Row[]).map(toDevice);
  }

  rename(id: string, name: string): Device | undefined {
    const clean = cleanName(name);
    if (!clean) throw new Error("a device needs a name");
    this.db.prepare(`UPDATE devices SET name = ? WHERE id = ?`).run(clean, id);
    return this.get(id);
  }

  remove(id: string): boolean {
    this.db.prepare(`DELETE FROM device_updates WHERE device = ?`).run(id);
    this.db.prepare(`DELETE FROM device_push WHERE device = ?`).run(id);
    this.letGo(`device = ?`, id);
    return this.db.prepare(`DELETE FROM devices WHERE id = ?`).run(id).changes > 0;
  }

  /** The vault key a Mac showed it holds, by its point: which paired Mac a vault's device slot is for. */
  setVaultKey(device: string, key: string): void {
    this.db.prepare(`UPDATE devices SET vault_key = ? WHERE id = ?`).run(key, device);
  }

  /** Which paired Mac holds this vault key: `unseen` while none is known to and one has not told its own. */
  vaultKeyHolder(key: string): string | "unpaired" | "unseen" {
    const holder = this.db.prepare(`SELECT id FROM devices WHERE vault_key = ?`).get(key) as { id: string } | undefined;
    return holder?.id ?? (this.db.prepare(`SELECT 1 FROM devices WHERE platform = 'macos' AND vault_key IS NULL`).get() ? "unseen" : "unpaired");
  }

  /** Whether a Mac has told which vault key it holds. */
  hasVaultKey(device: string): boolean {
    return this.db.prepare(`SELECT 1 FROM devices WHERE id = ? AND vault_key IS NOT NULL`).get(device) !== undefined;
  }

  /** How far updating a device to a build got, kept across restarts so a build is tried once. */
  attempt(device: string, build: string): UpdateAttempt | undefined {
    const row = this.db.prepare(`SELECT device, build, from_build, outcome, detail, at FROM device_updates WHERE device = ? AND build = ?`).get(device, build) as
      | { device: string; build: string; from_build: string | null; outcome: UpdateOutcome; detail: string | null; at: number }
      | undefined;
    if (!row) return undefined;
    return { device: row.device, build: row.build, ...(row.from_build ? { from: row.from_build } : {}), outcome: row.outcome, ...(row.detail ? { detail: row.detail } : {}), at: row.at };
  }

  /** Every attempt that got as far as this, for every device. */
  attemptsAt(outcome: UpdateOutcome): UpdateAttempt[] {
    const rows = this.db.prepare(`SELECT device, build FROM device_updates WHERE outcome = ?`).all(outcome) as { device: string; build: string }[];
    return rows.map((r) => this.attempt(r.device, r.build)!);
  }

  /** Where updating a device to a build got; `from` is kept from the first word of it. */
  setAttempt(attempt: { device: string; build: string; from?: string; outcome: UpdateOutcome; detail?: string }): void {
    this.db
      .prepare(
        `INSERT INTO device_updates (device, build, from_build, outcome, detail, at) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(device, build) DO UPDATE SET outcome = excluded.outcome, detail = excluded.detail, at = excluded.at,
           from_build = COALESCE(device_updates.from_build, excluded.from_build)`,
      )
      .run(attempt.device, attempt.build, attempt.from ?? null, attempt.outcome, attempt.detail ?? null, this.now());
  }

  /** The owner asked again: the build may be tried once more. */
  clearAttempt(device: string, build: string): void {
    this.db.prepare(`DELETE FROM device_updates WHERE device = ? AND build = ?`).run(device, build);
  }

  /** Where a phone's notifications go; a token another device held is taken from it, since one iPhone app has one token. */
  setPush(device: string, token: string, env: PushEnv): void {
    this.db.prepare(`DELETE FROM device_push WHERE token = ? AND device != ?`).run(token, device);
    this.db
      .prepare(`INSERT INTO device_push (device, token, env, at) VALUES (?, ?, ?, ?) ON CONFLICT(device) DO UPDATE SET token = excluded.token, env = excluded.env, at = excluded.at`)
      .run(device, token, env, this.now());
  }

  /** The phone turned its notifications off, or APNs said its token is no longer good. */
  clearPush(device: string): void {
    this.db.prepare(`DELETE FROM device_push WHERE device = ?`).run(device);
  }

  push(device: string): PushTarget | undefined {
    return this.pushes().find((p) => p.device === device);
  }

  /** Every paired phone with a token, by when it was given. */
  pushes(): PushTarget[] {
    return this.db.prepare(`SELECT device, token, env, at FROM device_push ORDER BY at`).all() as unknown as PushTarget[];
  }

  /** Words to give back, kept until the device has them (`settle`), so neither its line nor KOS going down loses them. Whether they are kept. */
  owe(device: string, words: OwedWords): boolean {
    if (!this.get(device)) return false;
    this.dropOld();
    this.db
      .prepare(`INSERT INTO device_owed (id, device, chat, said, mid, unread, error, gone, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(randomBytes(9).toString("base64url"), device, words.chat, words.said, words.mid ?? null, words.unread ?? null, words.error, words.gone ? 1 : 0, this.now());
    this.letGo(`device = ? AND rowid NOT IN (SELECT rowid FROM device_owed WHERE device = ? ORDER BY rowid DESC LIMIT ?)`, device, device, OWED_KEPT);
    return true;
  }

  /** What a device is owed, in the order it was refused; what waited longer than a day is let go. */
  owed(device: string): (OwedWords & { id: string })[] {
    this.dropOld();
    return (this.db.prepare(`SELECT ${OWED} FROM device_owed WHERE device = ? ORDER BY rowid`).all(device) as OwedRow[]).map(owedOf);
  }

  settle(id: string): void {
    this.db.prepare(`DELETE FROM device_owed WHERE id = ?`).run(id);
  }

  private dropOld(): void {
    this.letGo(`at < ?`, this.now() - OWED_MS);
  }

  private letGo(which: string, ...of: (string | number)[]): void {
    const rows = this.db.prepare(`DELETE FROM device_owed WHERE ${which} RETURNING ${OWED}`).all(...of) as OwedRow[];
    for (const row of rows) this.lost(owedOf(row));
  }

  pushSettings(): PushSettings {
    const rows = this.db.prepare(`SELECT key, value FROM device_settings WHERE key LIKE 'push.%'`).all() as { key: string; value: string }[];
    const saved = new Map(rows.map((r) => [r.key.slice("push.".length), r.value]));
    return { keyId: saved.get("keyId") ?? "", teamId: saved.get("teamId") ?? "", topic: saved.get("topic") ?? "", secret: saved.get("secret") ?? "" };
  }

  /** Change some of the push settings; each is trimmed, and an empty one is cleared. */
  setPushSettings(patch: Partial<PushSettings>): PushSettings {
    const put = this.db.prepare(`INSERT INTO device_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`);
    const clear = this.db.prepare(`DELETE FROM device_settings WHERE key = ?`);
    for (const field of PUSH_FIELDS) {
      const value = patch[field]?.trim();
      if (value === undefined) continue;
      if (value) put.run(`push.${field}`, value);
      else clear.run(`push.${field}`);
    }
    return this.pushSettings();
  }

  seen(id: string): void {
    this.db.prepare(`UPDATE devices SET last_seen = ? WHERE id = ?`).run(this.now(), id);
  }

  settings(): ComputerSettings {
    const rows = this.db.prepare(`SELECT key, value FROM device_settings`).all() as { key: string; value: string }[];
    const saved = Object.fromEntries(rows.map((r) => [r.key, r.value]));
    const minutes = Number(saved.askMinutes);
    return {
      askMinutes: Number.isInteger(minutes) && minutes >= 1 && minutes <= MAX_ASK_MINUTES ? minutes : DEFAULT_SETTINGS.askMinutes,
      unattended: saved.unattended === "true",
      lan: saved.lan === "true",
      autoUpdate: saved.autoUpdate !== "false",
      browser: BROWSER_CHOICES.find((c) => c === saved.browser) ?? DEFAULT_SETTINGS.browser,
    };
  }

  /** Change some of the settings; anything out of range is refused, not clamped. */
  setSettings(patch: Partial<ComputerSettings>): ComputerSettings {
    if (patch.askMinutes !== undefined && !(Number.isInteger(patch.askMinutes) && patch.askMinutes >= 1 && patch.askMinutes <= MAX_ASK_MINUTES)) {
      throw new Error(`askMinutes is a whole number of minutes from 1 to ${MAX_ASK_MINUTES}`);
    }
    if (patch.browser !== undefined && !BROWSER_CHOICES.includes(patch.browser)) throw new Error(`browser is one of ${BROWSER_CHOICES.join(", ")}`);
    const put = this.db.prepare(`INSERT INTO device_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`);
    if (patch.askMinutes !== undefined) put.run("askMinutes", String(patch.askMinutes));
    if (patch.unattended !== undefined) put.run("unattended", String(patch.unattended));
    if (patch.lan !== undefined) put.run("lan", String(patch.lan));
    if (patch.autoUpdate !== undefined) put.run("autoUpdate", String(patch.autoUpdate));
    if (patch.browser !== undefined) put.run("browser", patch.browser);
    return this.settings();
  }
}
