import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import type { Db } from "../store/db.js";
import { GLOBAL_SCOPE, normalizeKey, projectScope, type Fact, type FactsStore } from "./facts.js";

import type { Workspace } from "../store/workspace.js";

/**
 * Pages: memory the owner can read.
 *
 * Claims are rows; a page is prose. The dream job writes one per project
 * and per topic under memory/, rendered from the claims, so the owner can
 * open a file and see what KOS believes about a thing without reading a
 * table. The claims stay the source of truth; a page is a view of them.
 */

export const PAGES_DIR = "memory";
export const PAGE_NAME = /^[a-z0-9][a-z0-9_-]{0,63}$/;

export interface PageInfo {
  name: string;
  /** Workspace-relative path. */
  path: string;
  updatedAt: number;
  bytes: number;
}

export function writePage(ws: Workspace, name: string, markdown: string): PageInfo {
  if (!PAGE_NAME.test(name)) throw new Error(`not a page name: ${name}`);
  const dir = ws.resolve(PAGES_DIR);
  mkdirSync(dir, { recursive: true });
  const rel = `${PAGES_DIR}/${name}.md`;
  const abs = ws.resolve(rel);
  writeFileSync(abs, markdown.endsWith("\n") ? markdown : `${markdown}\n`, "utf8");
  const st = statSync(abs);
  return { name, path: rel, updatedAt: st.mtimeMs, bytes: st.size };
}

export function readPage(ws: Workspace, name: string): string | undefined {
  if (!PAGE_NAME.test(name)) throw new Error(`not a page name: ${name}`);
  const abs = ws.resolve(`${PAGES_DIR}/${name}.md`);
  return existsSync(abs) ? readFileSync(abs, "utf8") : undefined;
}

export function listPages(ws: Workspace): PageInfo[] {
  const dir = ws.resolve(PAGES_DIR);
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => f.endsWith(".md") && PAGE_NAME.test(f.slice(0, -3)))
    .sort()
    .map((f) => {
      const st = statSync(join(dir, f));
      return { name: f.slice(0, -3), path: `${PAGES_DIR}/${f}`, updatedAt: st.mtimeMs, bytes: st.size };
    });
}


/**
 * The pages as last written, so an edit can be told from the dream job's
 * own rewrite. A page line of the form `- key: value` is a claim in the
 * page's scope; an edited line comes back in as KOS's belief, since the
 * edit may be any chat's as well as the owner's.
 */
export class PageLog {
  constructor(private readonly db: Db, private readonly now: () => number = Date.now) {
    this.db.exec(`CREATE TABLE IF NOT EXISTS memory_pages (name TEXT PRIMARY KEY, hash TEXT NOT NULL, written_at INTEGER NOT NULL)`);
    // The text too, added to a table that may be older: what changed since it was written is told line by line.
    const columns = new Set((this.db.prepare(`PRAGMA table_info(memory_pages)`).all() as { name: string }[]).map((c) => c.name));
    if (!columns.has("text")) this.db.exec(`ALTER TABLE memory_pages ADD COLUMN text TEXT`);
    if (!columns.has("claims")) this.db.exec(`ALTER TABLE memory_pages ADD COLUMN claims TEXT`);
    if (!columns.has("kept")) this.db.exec(`ALTER TABLE memory_pages ADD COLUMN kept TEXT`);
    if (!columns.has("out")) this.db.exec(`ALTER TABLE memory_pages ADD COLUMN out TEXT`);
    if (!columns.has("said")) this.db.exec(`ALTER TABLE memory_pages ADD COLUMN said TEXT`);
  }

  /** A page read back, against its claims as they then stand. Words typed into it that are no claim are the page's to keep. A claim's line gone from it is owed: the file is one any chat can write, so who took it out is not known. */
  record(name: string, markdown: string, claims: Fact[] = [], past: string[] = []): void {
    const before = new Set(proseOf(this.written(name) ?? ""));
    const kept = this.keptOf(name);
    this.put(name, markdown, claims, past, [], kept && [...new Set([...kept, ...proseOf(markdown).filter((line) => !before.has(line))])]);
  }

  /** A page written, against its claims. `past`: as `pastOn` gives it. `taken`: the keys of those the owner asked to have off it. `kept`: the lines of it that are not KOS's. Returns the keys it still has a line of whose claim is gone. */
  wrote(name: string, markdown: string, claims: Fact[], past: string[], taken: string[], kept: string[]): string[] {
    return this.put(name, markdown, claims, past, taken, kept);
  }

  /** What a page's claims were is kept only when every one wanted on it is there, and no line of one that is gone: until then it is not up to date. */
  private put(name: string, markdown: string, claims: Fact[], past: string[], taken: string[], kept: string[] | undefined): string[] {
    const missing = new Set(pageGaps(claims, "", markdown, []).missing);
    const were = this.outOf(name);
    const out = claims.filter((c) => missing.has(c.key) && (taken.includes(c.key) || were.includes(claimMark(c))));
    const stand = claims.filter((c) => !out.includes(c));
    const said = this.saidOn(name, markdown, claims, past);
    const gone = goneFrom(markdown, stand, said, kept ?? proseOf(markdown));
    const whole = missing.size === out.length && gone.length === 0;
    this.db.prepare(`INSERT OR REPLACE INTO memory_pages (name, hash, written_at, text, claims, kept, out, said) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(name, hashOf(markdown), this.now(), markdown, whole ? pageClaims(stand) : null, kept ? JSON.stringify(kept) : null, JSON.stringify(out.map(claimMark)), JSON.stringify(said));
    return gone;
  }

  /** The lines of a page, as `lineMark` has them, that are or were its claims' words, which a claim forgotten leaves no other trace of; none said for a page not looked at since that was recorded. */
  said(name: string): string[] | undefined {
    const r = this.db.prepare(`SELECT said FROM memory_pages WHERE name = ?`).get(name) as { said: string | null } | undefined;
    return r?.said ? (JSON.parse(r.said) as string[]) : undefined;
  }

  /** The same for these words of it, with the claims that stand now and those that ever did. Where it was not recorded, every claim line of a page written from claims was one. */
  saidOn(name: string, text: string, claims: Fact[], past: string[]): string[] {
    const from = this.claimsOf(name);
    const ofNone = this.recorded(name) === undefined || from === NO_CLAIMS || (from === undefined && claims.length + past.length === 0);
    const were = this.said(name) ?? (ofNone ? [] : bullets(this.written(name) ?? text).filter((b) => claimLine(b.line)).map(lineMark));
    const known = new Set([...were, ...past, ...claims.map(lineMark)]);
    return [...new Set(bullets(text).map(lineMark).filter((mark) => known.has(mark)))];
  }

  private outOf(name: string): string[] {
    const r = this.db.prepare(`SELECT out FROM memory_pages WHERE name = ?`).get(name) as { out: string | null } | undefined;
    return r?.out ? (JSON.parse(r.out) as string[]) : [];
  }

  /** These claims of a page but for those the owner asked to have off it, which stay off until the claim changes. */
  wanted(name: string, claims: Fact[]): Fact[] {
    const out = this.outOf(name);
    return claims.filter((c) => !out.includes(claimMark(c)));
  }

  /** The lines of a page that are not KOS's; none said for a page written before that was recorded. */
  private keptOf(name: string): string[] | undefined {
    const r = this.db.prepare(`SELECT kept FROM memory_pages WHERE name = ?`).get(name) as { kept: string | null } | undefined;
    return r?.kept ? (JSON.parse(r.kept) as string[]) : undefined;
  }

  /** What of a page's words that are no claim a rewrite keeps: those not KOS's own, and all of them where that is not known. */
  notOurs(ws: Workspace, name: string): string[] {
    const there = proseOf(readPage(ws, name) ?? "");
    const kept = this.keptOf(name);
    return kept ? there.filter((line) => kept.includes(line)) : there;
  }

  /** The claims a page was last written from, when that was recorded. */
  claimsOf(name: string): string | undefined {
    const r = this.db.prepare(`SELECT claims FROM memory_pages WHERE name = ?`).get(name) as { claims: string | null } | undefined;
    return r?.claims ?? undefined;
  }

  /** Whether a page written from claims is up to date with these, its scope's now. One whose lines already are those claims', though last written from others or before that was recorded, is noted as such. */
  upToDate(ws: Workspace, name: string, claims: Fact[], past: string[]): boolean {
    const text = readPage(ws, name);
    if (text === undefined) return false;
    const wanted = this.wanted(name, claims);
    const now = pageClaims(wanted);
    if (hashOf(text) !== this.recorded(name)) return this.claimsOf(name) === now;
    const said = this.saidOn(name, text, claims, past);
    const right = pageGaps(wanted, "", text, []).missing.length === 0 && goneFrom(text, wanted, said, this.notOurs(ws, name)).length === 0;
    this.db.prepare(`UPDATE memory_pages SET claims = ?, said = ? WHERE name = ?`).run(right ? now : null, JSON.stringify(said), name);
    return right;
  }

  /** The page as last written or read back, when that was recorded. */
  written(name: string): string | undefined {
    const r = this.db.prepare(`SELECT text FROM memory_pages WHERE name = ?`).get(name) as { text: string | null } | undefined;
    return r?.text ?? undefined;
  }

  recorded(name: string): string | undefined {
    const r = this.db.prepare(`SELECT hash FROM memory_pages WHERE name = ?`).get(name) as { hash: string } | undefined;
    return r?.hash;
  }

  /** Pages on disk that differ from what was last written: the owner's edits, or a page they made. */
  edited(ws: Workspace): string[] {
    return listPages(ws)
      .filter((p) => hashOf(readPage(ws, p.name) ?? "") !== this.recorded(p.name))
      .map((p) => p.name);
  }
}

function hashOf(markdown: string): string {
  return createHash("sha256").update(markdown.endsWith("\n") ? markdown : `${markdown}\n`).digest("hex");
}

/** A bullet, a name, a colon and a value: what may be a claim line, before its name is checked. */
const BULLET = /^\s*[-*]\s+(\S[^:]*?)\s*:\s+(.+?)\s*$/u;

/** The names a page's line was always taken by: a-z and 0-9 first, then those and underscores, up to 60. */
const OLD_NAME = /^[a-z0-9][a-z0-9_]{0,59}$/;

/** A page's line as a claim: "- name: value", the name in the shape lines always had, or exactly as KOS keeps keys (normalizeKey); else none. */
export function claimLine(line: string): { key: string; value: string } | undefined {
  const m = BULLET.exec(line);
  if (!m || (!OLD_NAME.test(m[1]!) && normalizeKey(m[1]!) !== m[1])) return undefined;
  return { key: m[1]!, value: m[2]! };
}

/** A claim as it stands: changed, it has another. */
const claimMark = (f: Fact): string => `${f.id}\0${f.key}\0${f.value}`;

/** Claims as they stand, in a word: what a page written now is written from. */
export const pageClaims = (claims: Fact[]): string => createHash("sha256").update(claims.map(claimMark).sort().join("\n")).digest("hex").slice(0, 12);

/** What a page written from no claims is written from. */
const NO_CLAIMS = pageClaims([]);

const oneLine = (text: string): string => text.trim().replace(/\s+/g, " ");

/** A page's lines that are no claim, blank ones aside. */
function proseOf(markdown: string): string[] {
  return [...new Set(markdown.split("\n").filter((line) => line.trim() && !claimLine(line)).map(oneLine))];
}

/** What a page would lose or lack if these words were written to it, against the claims it is a view of. */
export function pageGaps(claims: { key: string; value: string }[], now: string, markdown: string, notOurs: string[]): { dropped: string[]; lines: string[]; missing: string[] } {
  const on = (text: string): Map<string, string> => new Map(text.split("\n").flatMap((line) => { const c = claimLine(line); return c ? [[c.key, oneLine(c.value)]] : []; }));
  const before = on(now);
  const after = on(markdown);
  const prose = new Set(proseOf(markdown));
  return {
    dropped: claims.filter((c) => before.has(c.key) && !after.has(c.key)).map((c) => c.key),
    lines: notOurs.filter((line) => !prose.has(line)),
    // A claim kept under an older spelling is no claim line, so it is looked for as the line it would be.
    missing: claims.filter((c) => after.get(c.key) !== oneLine(c.value) && !prose.has(oneLine(`- ${c.key}: ${c.value}`))).map((c) => c.key),
  };
}

/** A page's lines that are a name and a value, whatever the name. */
const bullets = (markdown: string): { key: string; value: string; line: string }[] => markdown.split("\n").flatMap((line) => { const m = BULLET.exec(line); return m ? [{ key: m[1]!, value: m[2]!, line }] : []; });

/** A line that is a claim's, in that claim's words. */
const lineMark = (c: { key: string; value: string }): string => `${c.key}\0${oneLine(c.value)}`;

/** The keys a page has a line of that no claim says any more: in the words of one that is gone, or in other words than the one that stands. One under an older spelling may be someone's words, and counts only when it is known not to be. */
function goneFrom(markdown: string, claims: Fact[], said: string[], notOurs: string[]): string[] {
  const stand = new Set(claims.map(lineMark));
  const keys = new Set(claims.map((c) => c.key));
  const gone = bullets(markdown).filter((b) => !stand.has(lineMark(b)) && (keys.has(b.key) || said.includes(lineMark(b))) && (claimLine(b.line) !== undefined || !notOurs.includes(oneLine(b.line))));
  return [...new Set(gone.map((b) => b.key))];
}

/** Whether a page has more on it than headings and these lines. */
export function saysMore(markdown: string, said: string[]): boolean {
  const theirs = new Set(bullets(markdown).filter((b) => said.includes(lineMark(b))).map((b) => b.line));
  return markdown.split("\n").some((line) => line.trim() !== "" && !line.trim().startsWith("#") && !theirs.has(line));
}

/** The lines of these words of a page that a claim of its scope says or said, as far as the store still knows. */
export function pastOn(facts: FactsStore, ownerId: string, name: string, text: string): string[] {
  const scope = pageScope(name);
  return bullets(text).filter((b) => facts.history(ownerId, b.key).some((f) => f.scope === scope && lineMark(f) === lineMark(b))).map(lineMark);
}

/** The scope a page's lines belong to: profile is the owner everywhere, any other name is a project. */
export function pageScope(name: string): string {
  return name === "profile" ? GLOBAL_SCOPE : projectScope(name);
}

export interface PageImport {
  name: string;
  scope: string;
  /** Keys written or changed from the page. */
  imported: string[];
  /** Claim lines whose value the store already had. */
  unchanged: number;
}

/** A page's claim lines, as key and value. */
function claimLines(text: string): Set<string> {
  const out = new Set<string>();
  for (const line of text.split("\n")) {
    const c = claimLine(line);
    if (c) out.add(`${c.key}\0${c.value}`);
  }
  return out;
}

/**
 * Read a page's claim lines back into memory, and note the page as read.
 * A tool's import is KOS's belief throughout, since a page is a file any
 * chat can write. The owner's own import from the dashboard makes their
 * word only of the lines their edit changed, those not in the page as it
 * was last written; a line KOS wrote and nobody changed stays its belief.
 * One nobody changed whose claim is gone or says something else by now is
 * not read back: only a line typed since the page was written is.
 */
export function importPage(ws: Workspace, facts: FactsStore, log: PageLog, ownerId: string, name: string, by: "owner" | "agent"): PageImport {
  const text = readPage(ws, name);
  if (text === undefined) throw new Error(`no page named ${name}`);
  const scope = pageScope(name);
  const before = claimLines(log.written(name) ?? "");
  const past = pastOn(facts, ownerId, name, text);
  const said = log.saidOn(name, text, facts.all(ownerId, [scope]), past);
  const imported: string[] = [];
  let unchanged = 0;
  for (const line of text.split("\n")) {
    const c = claimLine(line);
    if (!c) continue;
    const { key, value } = c;
    const current = facts.get(ownerId, key, scope);
    if (current && current.value === value) {
      unchanged++;
      continue;
    }
    if (before.has(`${key}\0${value}`) && (current || said.includes(lineMark(c)))) continue;
    const trust = by === "owner" && !before.has(`${key}\0${value}`) ? "owner" : "agent";
    facts.upsert(ownerId, { key: key, value: value, kind: current?.kind ?? "fact", scope, trust }, `page:${name}`);
    imported.push(key);
  }
  log.record(name, text, facts.all(ownerId, [scope]), past);
  return { name, scope, imported, unchanged };
}
