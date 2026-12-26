import { closeSync, constants, existsSync, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { AsyncLocalStorage } from "node:async_hooks";
import { basename, dirname, join } from "node:path";

import {
  assertName,
  isArtifactKind,
  isReadOnlyQuery,
  isValidPageSpec,
  sheetDataOf,
  sheetErrors,
  sheetTables,
  RENAME_DESCRIPTION_MAX,
  RENAME_TITLE_MAX,
  validateHtmlPage,
  validatePageSpec,
  withSheetData,
  type ArtifactEdit,
  type ArtifactKind,
  type HtmlPage,
  type PageSpec,
  type SheetBook,
  WORKSPACE_SCOPE,
} from "@kos/shared";

import { ROLE_NAME, RoleStore } from "../agents/roles.js";
import { AccountText } from "../kernel/accounttext.js";
import { caller } from "../kernel/caller.js";
import type { Db } from "../store/db.js";
import { Origins } from "../store/origins.js";
import { foldedPath, type Workspace } from "../store/workspace.js";
import { ownerOf, projectTable } from "./identifiers.js";
import type { ProjectManifest } from "./manifest.js";
import { docTextOf, unsavableDocText, withDocText } from "./artifactedit.js";
import {
  INDEX,
  MANIFEST,
  assemble,
  assemblyRefusal,
  changedPaths,
  decompose,
  fileHashes,
  filesErrors,
  isSingle,
  normalised,
  partWords,
  pathRefusal,
  withDocSections,
  type ArtifactFiles,
} from "./artifactfiles.js";
import { applyPatch, type PatchEdit } from "./artifactpatch.js";
import { BlobIds } from "./blobids.js";
import { markupExits } from "./markup.js";
import { BridgeRefusal, tablesRead } from "./pagebridge.js";
import { registeredTables } from "./registered.js";

/**
 * Artifacts: what KOS writes for the owner to read and use, indexed in SQLite
 * so the dashboard can list and render them. An artifact is content files of
 * one kind (page, doc, deck or sheet; artifacts.ts in @kos/shared) kept in its
 * own folder and assembled into one HTML document (artifactfiles.ts,
 * `writeFiles`), or one whole document (`writeHtml`), or, from before that, a JSON spec
 * over the widget library (`write`), which still renders as a page. It
 * belongs to a project, under the project's folder, or to no project, under
 * the workspace's `artifacts/`. Every write is kept as a version, so the
 * owner can go back to one, and so is every edit the owner makes in place.
 */

const SCHEMA = `
CREATE TABLE IF NOT EXISTS pages (
  id TEXT PRIMARY KEY,
  project_slug TEXT NOT NULL,
  title TEXT NOT NULL,
  path TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
`;

/** How many versions of one page are kept; older ones go. */
const VERSIONS_KEPT = 30;

/** The least time between two of the owner's saves to one artifact: an edit is a person typing, not a loop. */
export const EDIT_GAP_MS = 2000;

/**
 * An edit made on a version that is no longer the newest: KOS, or the owner
 * in another window, saved the artifact since. Taking it would silently
 * undo that save, so it is refused and the owner reloads.
 */
export class EditConflict extends Error {
  /** Keeping the owner's edit replaces the newer version whole (a sheet, one document, or a version no longer kept), not only where they overlap. */
  constructor(
    message: string,
    readonly whole = true,
  ) {
    super(message);
  }
}

/**
 * KOS's change made on a version that is no longer the newest: the owner
 * edited it, or another write landed, since KOS read it. Taking it would
 * write over that, so it is refused, naming the version that is live and
 * the files that changed, and KOS reads them again and redoes its change.
 */
export class VersionConflict extends Error {
  constructor(
    readonly id: string,
    readonly live: number,
    readonly changed: string[],
    base: number,
  ) {
    super(
      base > live
        ? `the artifact ${id} has no version ${base}; it is at version ${live}`
        : `the artifact ${id} is at version ${live}, not ${base}, and ${changed.length ? `${changed.join(", ")} changed since` : "versions since are no longer kept"}: what this change writes, or the order it sits in (an edit of the owner's, or another write). Read them again with artifacts.files, make your change on what is there now, and send it with base_version ${live}; never send back what you read before, or the owner's edit is lost.`,
    );
  }
}

/** A change asked of an artifact in the trash: it is left as it is until the owner restores it. */
export class ArtifactTrashed extends Error {}

/** A write's leave to move an artifact: the owner the caller checked it has now. Without it, a write keeps it where it is. */
export interface SaveOptions {
  from?: PageOwner;
  /** Who made the version; else whoever the call runs for (authoring, then the chat calling). */
  by?: VersionAuthor;
  /** A restore of a version that was an older widget spec, over the artifact of HTML it became: the one road a spec may take over one. */
  overHtml?: boolean;
}

/**
 * Who made a version: the owner (by hand in the page, `via: "page"`, which a
 * script in the page could also have sent under their gesture, or from the
 * dashboard's own menus), KOS in a chat, or a restore of an older version.
 */
export type VersionAuthor = { kind: "owner"; via?: "page" } | { kind: "kos"; chat?: string } | { kind: "restore"; from: number };

/** Who the writes made in a call are by, where the caller knows (the dashboard's routes: the owner). */
export const authoring = new AsyncLocalStorage<VersionAuthor>();

/** The author of a write made now: as the call says, or KOS in the chat that called. */
const currentAuthor = (): VersionAuthor | undefined => {
  const chat = caller.getStore();
  return authoring.getStore() ?? (chat ? { kind: "kos", chat } : undefined);
};

/** A version as it is kept, told to whoever watches artifacts (the dashboard's socket). */
export interface ArtifactVersionEvent {
  id: string;
  version: number;
  /** The record's updatedAt: an owner's save names its version by it. */
  at: number;
  changed: string[];
  parts: string[];
  by?: VersionAuthor;
}

/** An owner's saved edit, with the parts others changed since it was opened that it kept beside it. */
export type EditResult = PageRecord & { merged?: string[]; mergedBy?: "owner" | "kos" };

export type PageKind = "spec" | "html";

/**
 * Who an artifact belongs to: a project (its slug), a blob ({ blob: name,
 * id }), or the workspace (null). A blob owns what it makes as it owns its
 * files, in its own folder; like the workspace it has no tables, so its
 * artifacts reach none. A blob is told apart by its id (blobids.ts), not its
 * name, so a blob made later under a removed one's name owns none of its.
 */
export type BlobOwner = { blob: string; id: string };
export type PageOwner = string | null | BlobOwner;

/** The owner's project, if it is one. */
const projectOf = (owner: PageOwner): string | null => (typeof owner === "string" ? owner : null);
/** The owner's blob, if it is one. */
const blobOf = (owner: PageOwner): BlobOwner | null => (owner !== null && typeof owner === "object" ? owner : null);
/** One owner as a word, to compare two. */
export const ownerKey = (owner: PageOwner): string => (typeof owner === "string" ? `project:${owner}` : owner ? `blob:${owner.id}` : "workspace");
/** An owner as the words a refusal uses. */
const ownerWords = (owner: PageOwner): string => (typeof owner === "string" ? `project ${owner}'s` : owner ? `the blob ${owner.blob}'s` : "the workspace's");

export interface PageRecord {
  id: string;
  /** The project it belongs to; null for a blob's or a workspace artifact, which belong to none. */
  projectSlug: string | null;
  /** The blob it belongs to, by name, when a blob made it; absent for a project's or the workspace's. */
  blob?: string;
  /** That blob's id, which tells it from a later blob of the same name. */
  blobId?: string;
  /** The blob that made it has been removed: it is kept, the owner's to look at, restore or delete. */
  blobRemoved?: true;
  /** When the owner put it in the trash: kept as it is, out of every list, until restored or deleted for good. */
  trashedAt?: number;
  title: string;
  path: string;
  updatedAt: number;
  /** How it is stored: an HTML document, or an older widget spec. */
  kind: PageKind;
  /** What it is. A widget spec is a page. */
  artifactKind: ArtifactKind;
  description?: string;
}

/** A page as stored: a spec for the widget library, or an HTML page, its document assembled from its files (artifactfiles.ts). */
export type LoadedPage = { record: PageRecord; kind: "spec"; spec: PageSpec } | { record: PageRecord; kind: "html"; page: HtmlPage; files: ArtifactFiles };

/** An artifact's files as KOS's tools see them: as stored, or one document shown split as it would be kept once changed by path. */
export interface ArtifactView {
  kind: ArtifactKind;
  version: number;
  /** How it is kept now: one document (index.html), or files in its own folder. */
  stored: "document" | "files";
  files: ArtifactFiles;
  /** Files whose content is not what KOS kept (changed on disk outside KOS): read and drawn as they are. */
  changedOnDisk?: string[];
}

/** One kept write of a page, newest last. */
export interface PageVersion {
  version: number;
  at: number;
  title: string;
  kind: PageKind;
  /** The files this version changed from the one before it. */
  changed?: string[];
  /** Those changes in a person's words: "Slide 3", "Background". */
  parts?: string[];
  by?: VersionAuthor;
}

/** One kept version as written in .history: a whole document's body, or an artifact's files. */
interface Snapshot {
  at: number;
  title: string;
  kind: PageKind;
  body?: string;
  files?: ArtifactFiles;
  meta: HtmlMeta | null;
  changed?: string[];
  parts?: string[];
  by?: VersionAuthor;
}

/** A snapshot's files: those it kept, or its one document. */
const snapshotFiles = (v: Snapshot): ArtifactFiles => v.files ?? { [INDEX]: v.body ?? "" };

/** What an artifact's folder says of it beside its files. */
interface Manifest {
  kind: ArtifactKind;
  title: string;
  version: number;
  /** Each file's path and a hash of its content: the folder's index. */
  files: Record<string, string>;
}

/** A row's path when the artifact is kept as files: its folder's manifest. */
const isFolderPath = (path: string): boolean => basename(path) === MANIFEST;


interface Row {
  id: string;
  project_slug: string;
  title: string;
  path: string;
  updated_at: number;
  kind: string | null;
  meta: string | null;
  blob: string | null;
  blob_id: string | null;
  /** From blob_ids: when the owning blob was removed. */
  blob_removed: number | null;
  trashed_at: number | null;
}

/** A row's columns, with whether its blob was removed. */
const COLS = `p.id, p.project_slug, p.title, p.path, p.updated_at, p.kind, p.meta, p.blob, p.blob_id, b.removed_at AS blob_removed, p.trashed_at`;
const FROM = `pages p LEFT JOIN blob_ids b ON b.id = p.blob_id`;

/** What an HTML page declares besides its markup, kept on its row. */
type HtmlMeta = Omit<HtmlPage, "id" | "title" | "html">;

/** The row's project_slug for a workspace artifact, which has no project. */
const WORKSPACE = "";

const metaOf = (r: Row): HtmlMeta => (r.kind === "html" && r.meta ? (JSON.parse(r.meta) as HtmlMeta) : {});

const recordOf = (r: Row): PageRecord => {
  const meta = metaOf(r);
  return {
    id: r.id,
    projectSlug: r.project_slug === WORKSPACE ? null : r.project_slug,
    ...(r.blob && r.blob_id ? { blob: r.blob, blobId: r.blob_id, ...(r.blob_removed !== null ? { blobRemoved: true as const } : {}) } : {}),
    ...(r.trashed_at !== null ? { trashedAt: r.trashed_at } : {}),
    title: r.title,
    path: r.path,
    updatedAt: r.updated_at,
    kind: r.kind === "html" ? "html" : "spec",
    artifactKind: meta.kind ?? "page",
    ...(meta.description ? { description: meta.description } : {}),
  };
};

/** Who a row belongs to. */
const ownerOfRow = (r: Row): PageOwner => (r.blob && r.blob_id ? { blob: r.blob, id: r.blob_id } : r.project_slug === WORKSPACE ? null : r.project_slug);

/** Who a record belongs to. */
export const ownerOfRecord = (r: PageRecord): PageOwner => (r.blob && r.blobId ? { blob: r.blob, id: r.blobId } : r.projectSlug);

/** A stored path as a fence compares it: forward slashes, lower case. */
const fold = (path: string): string => path.split("\\").join("/").toLowerCase();

/** Where an artifact's file lives: its project's pages folder, its blob's artifacts folder beside its files, or the workspace's. */
const folderOf = (owner: PageOwner): string => {
  const project = projectOf(owner);
  const blob = blobOf(owner);
  return project ? join("projects", project, "pages") : blob ? join("blobs", blob.blob, "artifacts") : "artifacts";
};

/**
 * Models write `<\/script>` because that is how a closing tag is escaped inside
 * a JavaScript string; in HTML it closes nothing and the page silently does
 * nothing. It has no meaning in HTML, so it is repaired on the way in.
 */
const repairClosingTags = (html: string): string => html.replace(/<\\\//g, "</");

/** A write's input with its HTML repaired, or as given when it has none (validation then says so). */
const withRepairedClosingTags = (input: unknown): unknown =>
  input !== null && typeof input === "object" && typeof (input as { html?: unknown }).html === "string" ? { ...input, html: repairClosingTags((input as { html: string }).html) } : input;

/** What is wrong with an HTML artifact's document, as sentences: every check a write holds it to before it is kept. */
function documentErrors(page: HtmlPage): string[] {
  const errors = validateHtmlPage(page);
  // The exits again, from the document as the browser parses it: a pattern misses one behind an entity or a quoted >.
  const exits = errors.length === 0 ? markupExits(page.html) : [];
  if (exits.length) errors.push(`a page cannot leave its frame, so it may not hold ${exits.join("; ")}; keep everything on the page and reach data through window.kos`);
  // A doc's article is what the owner edits, and the editor saves only what a doc is made of: held to that now, not on their first save.
  const unsavable = errors.length === 0 && page.kind === "doc" ? unsavableDocText(page.html) : undefined;
  if (unsavable) errors.push(`the text inside <article data-doc> is what the owner edits, and the editor could not save it back: ${unsavable}. Keep the article to text, headings, lists, tables, figures and SVG with plain styles; put scripts, styles and anything else outside it, or add data-locked to the article if it is not to be edited`);
  return errors;
}

/** What each source tab reads of its table, by tab: its key, its order and its columns (in any order). */
const sourceColumns = (book: SheetBook): string =>
  JSON.stringify(book.sheets.map((s) => (s.source ? [s.source.key, s.source.orderBy ?? "", ...s.columns.map((c) => c.column ?? c.label).sort()] : null)));

export class PageStore {
  /** When each artifact last took one of the owner's edits. */
  private readonly lastEdit = new Map<string, number>();
  /** Why an artifact could not be read, by id, the last time it was asked for. */
  private readonly unreadable = new Map<string, string>();
  /** Files changed on disk since KOS kept them (their hash is not the manifest's), by id: still drawn, and said. */
  private readonly mismatched = new Map<string, string[]>();
  /** Who hears of each version as it is kept. */
  private readonly watchers = new Set<(event: ArtifactVersionEvent) => void>();
  private readonly removers = new Set<(id: string) => void>();
  private readonly origins: Origins;
  private readonly accountText: AccountText;
  /** Which blob is which, by id. */
  readonly blobIds: BlobIds;

  constructor(
    private readonly db: Db,
    private readonly workspace: Workspace,
    private readonly manifest: ProjectManifest,
    private readonly now: () => number = Date.now,
  ) {
    this.db.exec(SCHEMA);
    this.origins = new Origins(db, now);
    this.accountText = new AccountText(db);
    // An HTML page's kind and declarations, added to a table that predates them.
    const cols = new Set((this.db.prepare(`PRAGMA table_info(pages)`).all() as { name: string }[]).map((c) => c.name));
    if (!cols.has("kind")) this.db.exec(`ALTER TABLE pages ADD COLUMN kind TEXT NOT NULL DEFAULT 'spec'`);
    if (!cols.has("meta")) this.db.exec(`ALTER TABLE pages ADD COLUMN meta TEXT`);
    // The blob that owns it, added once blobs could own artifacts: every older row keeps its project or the workspace.
    if (!cols.has("blob")) this.db.exec(`ALTER TABLE pages ADD COLUMN blob TEXT`);
    // Its id, added once a blob was told apart from a later one of the same name.
    if (!cols.has("blob_id")) this.db.exec(`ALTER TABLE pages ADD COLUMN blob_id TEXT`);
    this.db.exec(`CREATE INDEX IF NOT EXISTS pages_blob_id ON pages(blob_id)`);
    // When the owner trashed it, added once an artifact could be set aside and brought back: every older row is in no trash.
    if (!cols.has("trashed_at")) this.db.exec(`ALTER TABLE pages ADD COLUMN trashed_at INTEGER`);
    this.blobIds = new BlobIds(db, now);
    this.giveBlobIds();
    this.recoverFolders();
  }

  /**
   * A blob's row from before ids: the living blob of that name owns it, and
   * one whose blob is gone goes to a retired id, so a blob made under that
   * name later is not handed it.
   */
  private giveBlobIds(): void {
    const names = (this.db.prepare(`SELECT DISTINCT blob FROM pages WHERE blob IS NOT NULL AND blob_id IS NULL`).all() as { blob: string }[]).map((r) => r.blob);
    if (names.length === 0) return;
    const roles = new RoleStore(this.workspace, this.blobIds);
    const give = this.db.prepare(`UPDATE pages SET blob_id = ? WHERE blob = ? AND blob_id IS NULL`);
    for (const name of names) give.run(roles.identity(name) ?? this.blobIds.retired(name), name);
  }

  /**
   * Where a move names: a project by its slug, the workspace as
   * WORKSPACE_SCOPE, or a living blob by its name; one of the two. Refused
   * with what to name instead.
   */
  destination(to: { project?: unknown; blob?: unknown }): PageOwner {
    const project = typeof to.project === "string" && to.project ? to.project : undefined;
    const blob = typeof to.blob === "string" && to.blob ? to.blob : undefined;
    if ((project === undefined) === (blob === undefined)) throw new Error(`say where it goes: project (a slug, or "${WORKSPACE_SCOPE}") or blob (a name), one of them`);
    if (blob !== undefined) {
      const id = ROLE_NAME.test(blob) ? new RoleStore(this.workspace, this.blobIds).identity(blob) : undefined;
      if (!id) throw new Error(`no blob is called ${blob}; blobs.list names them`);
      return { blob, id };
    }
    if (project === WORKSPACE_SCOPE) return null;
    if (!this.manifest.get(project!)) throw new Error(`unknown project: ${project}; systems.project_list names them`);
    return project!;
  }

  private row(id: string): Row | undefined {
    return this.db.prepare(`SELECT ${COLS} FROM ${FROM} WHERE p.id = ?`).get(id) as Row | undefined;
  }

  /**
   * Every artifact, or one owner's: a project's, a blob's ({ blob, id }), or
   * the workspace's own (null). What is in the trash is left out, or, with
   * `trashed`, is all that is listed.
   */
  list(owner?: PageOwner, { trashed = false }: { trashed?: boolean } = {}): PageRecord[] {
    const blob = owner === undefined ? undefined : blobOf(owner);
    const trash = trashed ? "p.trashed_at IS NOT NULL" : "p.trashed_at IS NULL";
    const rows = (
      owner === undefined
        ? this.db.prepare(`SELECT ${COLS} FROM ${FROM} WHERE ${trash} ORDER BY p.project_slug, p.title`).all()
        : blob
          ? this.db.prepare(`SELECT ${COLS} FROM ${FROM} WHERE p.blob_id = ? AND ${trash} ORDER BY p.title`).all(blob.id)
          : this.db.prepare(`SELECT ${COLS} FROM ${FROM} WHERE p.project_slug = ? AND p.blob_id IS NULL AND ${trash} ORDER BY p.title`).all(projectOf(owner) ?? WORKSPACE)
    ) as Row[];
    return rows.map(recordOf);
  }

  /** An artifact's record, whether or not its file is still there: whose it is, for a check before anything is read or written. */
  record(id: string): PageRecord | undefined {
    const row = this.row(id);
    return row ? recordOf(row) : undefined;
  }

  /**
   * The artifact a workspace path is part of: its file, or a version or
   * capture of it under its owner's folder. Undefined for any other path,
   * a folder's own file that is no artifact's included. Matched with the
   * path folded (foldedPath) and the id in any case, so `Blobs/x/Artifacts/`
   * is the folder it opens on a case-insensitive disk, and refused as one.
   */
  recordAt(path: string): PageRecord | undefined {
    const parts = foldedPath(this.workspace.root, path).split("/").filter((p) => p !== "");
    const at = parts[0] === "projects" && parts[2] === "pages" ? 3 : parts[0] === "blobs" && parts[2] === "artifacts" ? 3 : parts[0] === "artifacts" ? 1 : -1;
    if (at < 0 || parts.length <= at) return undefined;
    const rest = parts.slice(at);
    // Its file, a version or capture, or anything inside its own folder (an artifact kept as files).
    const id = rest[0] === ".history" || rest[0] === ".captures" ? rest[1] : rest.length === 1 ? rest[0]!.replace(/\.(html|json)$/, "") : rest[0];
    if (!id) return undefined;
    const folder = parts.slice(0, at).join("/");
    const rows = this.db.prepare(`SELECT ${COLS} FROM ${FROM} WHERE p.id = ? COLLATE NOCASE`).all(id) as Row[];
    const row = rows.find((r) => fold(folderOf(ownerOfRow(r))) === folder);
    return row ? recordOf(row) : undefined;
  }

  /**
   * Every artifact with a file, version or capture under a workspace folder:
   * read from the rows, not by walking the folder, so a folder operation
   * (an rm, an mv, a cp of `blobs/noter` or `projects/x/pages`) is held to
   * whose artifacts it would take with it. The workspace's root holds them
   * all. Compared folded, as recordAt compares a file.
   */
  recordsUnder(folder: string): PageRecord[] {
    const prefix = foldedPath(this.workspace.root, folder);
    const under = (path: string): boolean => prefix === "" || path === prefix || path.startsWith(`${prefix}/`);
    const rows = this.db.prepare(`SELECT ${COLS} FROM ${FROM}`).all() as Row[];
    return rows
      .filter((r) => {
        const dir = fold(folderOf(ownerOfRow(r)));
        return under(fold(r.path)) || [".history", ".captures"].some((sub) => under(`${dir}/${sub}/${r.id.toLowerCase()}`));
      })
      .map(recordOf);
  }

  get(id: string): LoadedPage | undefined {
    const row = this.row(id);
    if (!row) return undefined;
    const record = recordOf(row);
    if (record.kind === "html") {
      const stored = this.readStored(row.path);
      if ("error" in stored) {
        this.unreadable.set(id, stored.error);
        return undefined;
      }
      this.unreadable.delete(id);
      const files = stored.files;
      if (stored.mismatched.length) this.mismatched.set(id, stored.mismatched);
      else this.mismatched.delete(id);
      const meta = metaOf(row);
      return { record, kind: "html", page: { id: row.id, title: row.title, html: assemble(meta.kind ?? "page", files), ...meta }, files };
    }
    const abs = this.workspace.resolve(row.path);
    if (!existsSync(abs)) return undefined;
    return { record, kind: "spec", spec: JSON.parse(readFileSync(abs, "utf8")) as PageSpec };
  }

  /**
   * An HTML artifact's files as stored: its one document, or what its
   * folder's manifest lists, each read through the workspace's jail (no link
   * anywhere on its path) and only as a plain file; with the files whose
   * content is not what the manifest's hash says, which are still read. Why
   * it cannot be read, in words, when a file is missing, linked or not a
   * file, or the manifest is not one.
   */
  private readStored(path: string): { files: ArtifactFiles; mismatched: string[] } | { error: string } {
    const read = (rel: string): string | undefined => {
      let fd: number | undefined;
      try {
        // Opened without following a link, and checked as a plain file on the handle read: nothing can swap it in between. Never waiting: a FIFO planted there would hold the open, and the host, forever.
        fd = openSync(this.workspace.resolve(rel), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
        return fstatSync(fd).isFile() ? readFileSync(fd, "utf8") : undefined;
      } catch {
        return undefined;
      } finally {
        if (fd !== undefined) closeSync(fd);
      }
    };
    if (!isFolderPath(path)) {
      const text = read(path);
      return text === undefined ? { error: `${path} is not there, or is not a plain file` } : { files: { [INDEX]: text }, mismatched: [] };
    }
    const index = read(path);
    let manifest: Manifest | undefined;
    try {
      manifest = index === undefined ? undefined : (JSON.parse(index) as Manifest);
    } catch {
      manifest = undefined;
    }
    if (!manifest || typeof manifest.files !== "object" || manifest.files === null) return { error: `${path} is missing or is not KOS's index of the artifact's files` };
    const files: ArtifactFiles = {};
    for (const file of Object.keys(manifest.files)) {
      const text = /^[a-z0-9][a-z0-9./-]*$/.test(file) && !file.split("/").includes("..") ? read(join(dirname(path), file)) : undefined;
      if (text === undefined) return { error: `${file} is missing, or is a link or not a plain file, so the artifact is not read` };
      files[file] = text;
    }
    const hashes = fileHashes(files);
    return { files, mismatched: Object.keys(files).filter((f) => hashes[f] !== manifest.files[f]).sort() };
  }

  /** Why an artifact could not be read the last time it was asked for, if it could not. */
  whyUnreadable(id: string): string | undefined {
    return this.unreadable.get(id);
  }

  /**
   * An artifact's files as KOS's tools see them, with the version they are
   * at. One document of a deck, doc or sheet is shown as the files it would
   * be kept as once changed by path, when it splits into them unchanged.
   */
  view(id: string): ArtifactView | undefined {
    const got = this.get(id);
    if (!got || got.kind !== "html") return undefined;
    const kind = got.page.kind ?? "page";
    const single = isSingle(got.files);
    const split = single ? decompose(kind, got.files[INDEX]!) : undefined;
    const changedOnDisk = this.mismatched.get(id);
    return { kind, version: this.latestVersion(id) ?? 0, stored: single ? "document" : "files", files: split ?? got.files, ...(changedOnDisk ? { changedOnDisk } : {}) };
  }

  /** Hear of every version kept, from any road (KOS, the owner, a restore); the returned function stops. */
  watch(listener: (event: ArtifactVersionEvent) => void): () => void {
    this.watchers.add(listener);
    return () => this.watchers.delete(listener);
  }

  /** Hear of every artifact deleted for good (its row gone, not trashed), by its id; the returned function stops. */
  onRemoved(listener: (id: string) => void): () => void {
    this.removers.add(listener);
    return () => this.removers.delete(listener);
  }

  private removed(ids: string[]): void {
    for (const id of ids) {
      this.origins.drop("artifact", id);
      this.accountText.clear({ kind: "artifact", ref: id });
      for (const listener of this.removers) listener(id);
    }
  }

  /**
   * Refuse a change KOS made on a version that is no longer the newest when
   * it overlaps what changed since (VersionConflict, naming those files): the
   * files it writes (`touched`), and the ones they hang on (`deps`, a deck's
   * or a doc's order). A change to other files goes ahead on the newest, so
   * KOS's patch to one slide never waits on the owner's edit of another.
   * With no `touched`, or versions between no longer kept, any change since
   * refuses it. The owner's own saves name their version by its time
   * instead (applyEdit).
   */
  assertBase(id: string, base: unknown, touched?: string[], deps: string[] = []): void {
    const live = this.latestVersion(id) ?? 0;
    if (typeof base !== "number" || !Number.isInteger(base)) {
      throw new Error(`say which version this change was made on: base_version, the version artifacts.files or artifacts.get gave (${id} is at ${live})`);
    }
    if (base === live) return;
    if (base > live) throw new VersionConflict(id, live, [], base);
    const later = this.history(id).filter((v) => v.version > base);
    const complete = later.length === live - base && later.every((v) => v.changed !== undefined);
    const since = [...new Set(later.flatMap((v) => v.changed ?? []))].sort();
    const reach = touched === undefined ? undefined : new Set([...touched, ...deps]);
    const overlap = reach === undefined ? since : since.filter((p) => reach.has(p));
    if (!complete || overlap.length) throw new VersionConflict(id, live, complete ? overlap : [], base);
  }

  /** assertBase for a change to these paths of a loaded artifact: one kept as one document is one file, so any change since overlaps. */
  private refuseStale(got: Extract<LoadedPage, { kind: "html" }>, base: unknown, paths: string[]): void {
    const kind = got.page.kind ?? "page";
    const order = kind === "deck" ? "deck.json" : kind === "doc" ? "doc.json" : undefined;
    const deps = order && paths.some((p) => p.startsWith("slides/") || p.startsWith("sections/")) ? [order] : [];
    // One document, or index.html written whole over files, replaces everything: any change since overlaps it.
    const whole = isSingle(got.files) || paths.includes(INDEX);
    this.assertBase(got.record.id, base, whole ? undefined : paths, deps);
  }

  /** The files an artifact had at the version kept at this time (a record's updatedAt), while that version is kept. */
  private filesAt(id: string, at: number): ArtifactFiles | undefined {
    const row = this.row(id);
    if (!row) return undefined;
    const dir = this.historyDir(ownerOfRow(row), id);
    for (const version of this.versionNumbers(dir).reverse()) {
      const v = JSON.parse(readFileSync(join(dir, `${version}.json`), "utf8")) as Snapshot;
      if (v.at === at) return v.kind === "html" ? snapshotFiles(v) : undefined;
    }
    return undefined;
  }

  /**
   * A widget that writes has to name a table its project made.
   *
   * Tables are namespaced to the project slug on creation, so an agent that
   * writes the logical name gets a page that renders, passes validation, and
   * then fails on the first save with "no such table". The failure belongs at
   * write time, naming the physical table it should have used. A table that
   * exists but is not the project's (permission_rules, crons, another
   * project's) is refused as well: a form on it would write KOS's own rows.
   */
  private assertMutationTablesExist(projectSlug: string, page: PageSpec): void {
    const tables = registeredTables(this.db, projectSlug);
    page.widgets.forEach((widget, index) => {
      const target = (widget as { mutate?: { table?: unknown } }).mutate;
      const table = target?.table;
      if (typeof table !== "string" || table === "" || tables.has(table)) return;
      const namespaced = projectTable(projectSlug, table);
      throw new Error(
        tables.has(namespaced)
          ? `widget[${index}]: mutation target table "${table}" is not a table of project "${projectSlug}". Tables are namespaced to the project, so use "${namespaced}".`
          : `widget[${index}]: mutation target table "${table}" is not a table of project "${projectSlug}". Create it with systems.migrate first.`,
      );
    });
  }

  /** A spec widget's query reads only its project's own tables, as an HTML page's do; the refusal names the first that is not. */
  refuseSpecQuery(projectSlug: string, query: string): void {
    const tables = registeredTables(this.db, projectSlug);
    for (const table of tablesRead(this.db, query, [])) {
      if (!tables.has(table)) throw new BridgeRefusal(`it reads "${table}", which is not a table of project "${projectSlug}"`);
    }
  }

  /** Whether a spec widget may write a table: only one its project made, checked again on every write. */
  specMayWrite(projectSlug: string, table: string): boolean {
    return registeredTables(this.db, projectSlug).has(table);
  }

  /**
   * A page reads its own project's data, not another's.
   *
   * Tables are namespaced by slug, so a query naming another project's tables
   * says plainly that the page was filed in the wrong place. Left unchecked
   * the page renders correctly and the mistake shows up only as a stranger in
   * someone else's project on the Projects tab. Past that, what the query
   * plan opens must be the project's own tables, so a widget cannot show
   * audit_log or memory_claims.
   */
  private assertQueriesStayInProject(projectSlug: string, page: PageSpec): void {
    const all = this.manifest.list().map((p) => p.slug);
    const others = all.filter((s) => s !== projectSlug);

    page.widgets.forEach((widget, index) => {
      const query = (widget as { query?: unknown }).query;
      if (typeof query !== "string") return;
      for (const other of others) {
        // Word-boundary match on the namespace prefix: budget_tracker_expenses
        // belongs to budget_tracker, and nothing else looks like that.
        const re = new RegExp(`\\b${other}_[a-z0-9_]+`, "i");
        const hit = re.exec(query)?.[0];
        if (!hit) continue;
        // One slug can be a prefix of another: pantry and pantry_2. The
        // table belongs to the longest slug that prefixes it, which is how
        // a second instance of a blueprint keeps its own tables.
        const owner = ownerOf(hit, all);
        if (owner === projectSlug) continue;
        throw new Error(
          `widget[${index}]: query reads "${hit}", which belongs to project "${owner}", not "${projectSlug}". Write this page under "${owner}", or create the project it really belongs to.`,
        );
      }
    });
    page.widgets.forEach((widget, index) => {
      const query = (widget as { query?: unknown }).query;
      if (typeof query !== "string" || !query.trim()) return;
      try {
        this.refuseSpecQuery(projectSlug, query);
      } catch (err) {
        throw new Error(`widget[${index}].query: ${err instanceof Error ? err.message : String(err)}`);
      }
    });
  }

  /**
   * Fill a stat's label from its title.
   *
   * Every other widget captions itself with `title`, so a stat is the one
   * place a separate `label` is required, and every model tested wrote
   * `title` and got rejected for it. The two say the same thing to a reader,
   * so the spec is completed rather than refused.
   */
  private static fillStatLabels(spec: unknown): unknown {
    if (typeof spec !== "object" || spec === null) return spec;
    const page = spec as { widgets?: unknown };
    if (!Array.isArray(page.widgets)) return spec;
    for (const widget of page.widgets) {
      if (typeof widget !== "object" || widget === null) continue;
      const w = widget as { type?: unknown; label?: unknown; title?: unknown };
      if (w.type !== "stat") continue;
      if (!w.label && typeof w.title === "string" && w.title !== "") {
        w.label = w.title;
      }
    }
    return spec;
  }

  /**
   * Validate and write a page spec. page id must match the spec id. Project
   * must already exist in the manifest.
   */
  write(projectSlug: string, spec: unknown, opts: SaveOptions = {}): PageRecord {
    if (!this.manifest.get(projectSlug)) {
      throw new Error(`unknown project: ${projectSlug}`);
    }
    PageStore.fillStatLabels(spec);
    const errors = validatePageSpec(spec as PageSpec);
    if (errors.length > 0 || !isValidPageSpec(spec as PageSpec)) {
      throw new Error(`invalid page spec: ${errors.join("; ") || "failed validation"}`);
    }
    const page = spec as PageSpec;
    this.assertMutationTablesExist(projectSlug, page);
    this.assertQueriesStayInProject(projectSlug, page);
    return this.save(projectSlug, page.id, page.title, "spec", JSON.stringify(page, null, 2), null, opts);
  }

  /**
   * Validate and write an HTML artifact. What it may reach is checked here as
   * well as on every call: a table it says it writes, its headline reads, or
   * its sheet shows live, must be one its project made (registered.ts), so
   * the mistake is named now rather than on the owner's first save. A
   * workspace artifact (no project) has no tables or files to reach.
   */
  writeHtml(owner: PageOwner, given: unknown, opts: SaveOptions = {}): PageRecord {
    this.refuseUnknownOwner(owner);
    // Repaired before anything reads it, so every check sees the bytes that are stored: a <\/ in a title or a script's text is a real end tag once stored.
    const input = withRepairedClosingTags(given);
    if (typeof (input as { html?: unknown } | null)?.html !== "string") throw new Error(`invalid artifact: ${validateHtmlPage(input).join("; ")}`);
    const { html, ...page } = input as HtmlPage;
    return this.writeFiles(owner, page, { [INDEX]: html }, opts);
  }

  /**
   * Validate and write an HTML artifact from its files (artifactfiles.ts):
   * each path one its kind keeps, each file within its size, the files a
   * whole artifact of the kind, then the document they assemble to held to
   * every check a written document is (documentErrors) and its reach to its
   * owner's. One file, index.html, is a whole document, kept as one.
   */
  writeFiles(owner: PageOwner, given: Omit<HtmlPage, "html">, files: ArtifactFiles, opts: SaveOptions = {}): PageRecord {
    this.refuseUnknownOwner(owner);
    const kind = isArtifactKind(given.kind) ? given.kind : "page";
    const repaired: ArtifactFiles = Object.fromEntries(Object.entries(files).map(([path, text]) => [path, typeof text === "string" && path.endsWith(".html") ? repairClosingTags(text) : text]));
    if (!isSingle(repaired)) {
      const errors = filesErrors(kind, repaired);
      const refused = errors.length === 0 ? assemblyRefusal(kind, repaired) : undefined;
      if (errors.length || refused) throw new Error(`invalid artifact: ${[...errors, refused].filter(Boolean).join("; ")}`);
    }
    const kept = normalised(kind, repaired);
    const page = { ...given, html: assemble(kind, kept) } as HtmlPage;
    const errors = documentErrors(page);
    if (errors.length > 0) throw new Error(`invalid artifact: ${errors.join("; ")}`);
    this.refuseOutsideOwner(owner, page);
    return this.keepHtml(owner, page, kept, opts);
  }

  /** An owner a write can name: a project the manifest has, a blob by a blob's name, or the workspace. */
  private refuseUnknownOwner(owner: PageOwner): void {
    const projectSlug = projectOf(owner);
    const blob = blobOf(owner);
    if (projectSlug !== null && !this.manifest.get(projectSlug)) throw new Error(`unknown project: ${projectSlug}`);
    if (blob !== null && !ROLE_NAME.test(blob.blob)) throw new Error(`not a blob's name: ${blob.blob}`);
  }

  /**
   * What an artifact reaches must be its owner's to reach: the tables it
   * writes, its sheet reads and its headline queries, its owner's own, and
   * a blob's or a workspace artifact none, nor files. Held on every write,
   * and on a move, where a new owner must not hand it another's data.
   */
  private refuseOutsideOwner(owner: PageOwner, page: HtmlPage): void {
    const projectSlug = projectOf(owner);
    const blob = blobOf(owner);
    if (projectSlug === null) {
      const reaches = [page.capabilities?.writes?.length ? "capabilities.writes" : "", page.capabilities?.files ? "capabilities.files" : "", page.headline ? "a headline" : ""].filter(Boolean);
      const whose = blob ? `a blob's artifact (${blob.blob}'s)` : "a workspace artifact";
      if (reaches.length) throw new Error(`${whose} belongs to no project, so it has no tables or files; drop ${reaches.join(", ")}, or write it under the project whose data it shows`);
    }
    const tables = projectSlug === null ? new Set<string>() : registeredTables(this.db, projectSlug);
    const holder = projectSlug ?? (blob ? `the blob ${blob.blob}` : "the workspace");
    for (const [i, target] of (page.capabilities?.writes ?? []).entries()) {
      if (tables.has(target.table)) continue;
      const namespaced = projectTable(projectSlug ?? "", target.table);
      const hint = tables.has(namespaced) ? `use "${namespaced}"` : "create it with systems.migrate first";
      throw new Error(`capabilities.writes[${i}]: "${target.table}" is not a table of project "${holder}"; ${hint}`);
    }
    if (page.kind === "sheet") {
      const book = JSON.parse(sheetDataOf(page.html) ?? "{}") as SheetBook;
      for (const table of sheetTables(book)) {
        if (!tables.has(table)) throw new Error(`the sheet reads "${table}", which is not a table of ${projectSlug ? `project "${projectSlug}"` : "this artifact: a workspace artifact has none"}`);
      }
    }
    if (page.headline) {
      if (!isReadOnlyQuery(page.headline.query)) throw new Error("headline.query must be a single read-only SELECT");
      try {
        for (const table of tablesRead(this.db, page.headline.query, [])) {
          if (!tables.has(table)) throw new BridgeRefusal(`it reads "${table}", which is not a table of project "${holder}"`);
        }
      } catch (err) {
        throw new Error(`headline.query: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }

  /** An HTML artifact's files and row, its declarations kept on the row: the last step of every write, after its checks. */
  private keepHtml(owner: PageOwner, page: HtmlPage, files: ArtifactFiles, opts: SaveOptions): PageRecord {
    const { id: _id, title: _title, html: _html, ...declared } = page;
    const meta: HtmlMeta = Object.fromEntries(Object.entries(declared).filter(([, v]) => v !== undefined && v !== "")) as HtmlMeta;
    return this.save(owner, page.id, page.title, "html", files, meta, opts);
  }

  /**
   * The owner's edit, made in place in a doc or a sheet, kept as the
   * artifact's next version. Only the kind's own region changes (a doc's
   * article, a sheet's data), and the result goes through every check a
   * write does, so an edit can reach nothing a write could not.
   *
   * `base` is the version the edit was made on (its record's updatedAt): an
   * edit on an older one is an EditConflict. An edit that changes nothing is
   * refused, and an artifact takes one edit every EDIT_GAP_MS, so a page that
   * calls kos.save in a loop cannot fill its history.
   */
  applyEdit(id: string, edit: ArtifactEdit, base: unknown, { keep }: { keep?: "mine" } = {}): EditResult {
    const got = this.get(id);
    if (!got || got.kind !== "html") throw new Error(`artifact not found: ${id}`);
    if (typeof base !== "number") throw new Error("an edit says which version it was made on");
    const { html: _html, ...page } = got.page;
    const single = isSingle(got.files);
    const live = got.files;
    // A doc kept as files, edited on an older version: the edit is read against the files it was made on, and goes ahead where KOS changed other sections.
    const stale = base !== got.record.updatedAt;
    const was = stale && !single && page.kind === "doc" && "doc" in edit ? this.filesAt(id, base) : undefined;
    if (stale && !was && keep !== "mine") {
      throw new EditConflict("This artifact changed after it was opened: KOS or another window saved a newer version. Your draft is kept: keep yours, or use the new one.");
    }
    let files: ArtifactFiles;
    let merged: string[] = [];
    if ("doc" in edit && page.kind === "doc" && typeof edit.doc === "string") {
      if (single) files = { [INDEX]: withDocText(got.page.html, edit.doc) };
      else if (!was || isSingle(was)) files = withDocSections(live, docTextOf(edit.doc));
      else {
        const mine = withDocSections(was, docTextOf(edit.doc));
        const touched = changedPaths(was, mine);
        const since = changedPaths(was, live);
        const reach = new Set([...touched, ...(touched.length ? ["doc.json"] : [])]);
        const overlap = since.filter((p) => reach.has(p));
        if (overlap.length && keep !== "mine") {
          throw new EditConflict(`KOS changed ${partWords(overlap, was, live).join(", ")} since you opened it, where you edited too. Your draft is kept: keep yours, or use the new one.`, false);
        }
        files = { ...live };
        for (const path of touched) {
          if (mine[path] === undefined) delete files[path];
          else files[path] = mine[path]!;
        }
        if (keep === "mine") files = keptOrder(was, mine, live, files);
        merged = partWords(since.filter((p) => !touched.includes(p)), was, live);
      }
    } else if ("sheet" in edit && page.kind === "sheet") {
      const errors = sheetErrors(edit.sheet);
      if (errors.length) throw new Error(`the sheet cannot be saved: ${errors.join("; ")}`);
      const before = JSON.parse(sheetDataOf(got.page.html) ?? "{}") as SheetBook;
      // The owner edits the data, not where it comes from: a tab's live source stays as written.
      if (JSON.stringify(sheetTables(before)) !== JSON.stringify(sheetTables(edit.sheet))) throw new Error("an edit cannot change which tables the sheet reads");
      // Nor which of their columns: a table's columns are its migrations', so the owner renames and retypes what shows them, and asks KOS for more.
      if (sourceColumns(before) !== sourceColumns(edit.sheet)) throw new Error("an edit cannot change which columns of its tables the sheet reads, nor their key or order; a table's columns change through KOS");
      files = single ? { [INDEX]: withSheetData(got.page.html, edit.sheet) } : normalised("sheet", { ...live, "book.json": JSON.stringify(edit.sheet) });
    } else {
      throw new Error(page.kind === "doc" || page.kind === "sheet" ? "that edit does not fit this artifact" : "only a doc or a sheet is edited in place");
    }
    if (changedPaths(live, files).length === 0) throw new Error("nothing changed: the edit leaves the artifact as it is");
    const now = this.now();
    const last = this.lastEdit.get(id);
    if (last !== undefined && now - last < EDIT_GAP_MS) throw new Error("saved a moment ago; wait a second and save again");
    let record: PageRecord;
    try {
      record = this.writeFiles(ownerOfRecord(got.record), page, files, { by: { kind: "owner", via: "page" } });
    } catch (err) {
      // Put together on the owner's word, what still does not fit is said to them, not in a model's terms.
      if (keep !== "mine" || !was) throw err;
      throw new Error(`Your version could not be put together with KOS's, so nothing was saved: ${err instanceof Error ? err.message : String(err)}. Use the new one, then make your edit again.`);
    }
    this.lastEdit.set(id, now);
    if (!merged.length) return record;
    // Whose those were: the owner's own in another window, or KOS's.
    const authors = this.history(id).filter((v) => v.at > base && v.at < record.updatedAt).map((v) => v.by?.kind);
    return { ...record, merged, mergedBy: authors.length && authors.every((a) => a === "owner") ? "owner" : "kos" };
  }

  /**
   * Part of an artifact changed, the rest left as it is: the edits applied
   * to its stored HTML (artifactpatch.ts), then the whole document written
   * where it lives through writeHtml, so a patch is held to every check a
   * write is and kept as a version. Refused in the trash, and for an older
   * widget page, which has no HTML to patch. Who may patch it is the
   * caller's to check, as for a write.
   */
  patch(id: string, edits: PatchEdit[], { path = INDEX, base }: { path?: string; base?: unknown } = {}): { record: PageRecord; path: string; before: string; after: string; replaced: number } {
    const got = this.loaded(id);
    if (got.kind !== "html") throw new Error(`${id} is an older widget page, which has no HTML to patch; rewrite it as an artifact with artifacts.write`);
    const kind = got.page.kind ?? "page";
    const refused = pathRefusal(kind, path);
    if (refused) throw new Error(refused);
    if (base !== undefined) this.refuseStale(got, base, [path]);
    // A whole document is patched as it is stored; a part, from the files it is kept as, or would be.
    const files = path === INDEX ? got.files : this.startingFiles(got, [path]);
    const before = files[path];
    if (before === undefined) throw new Error(`${id} has no ${path}; its files are ${Object.keys(files).sort().join(", ")}, which artifacts.files reads`);
    // Compared as it will be stored: a <\/ is a </ once saved, so an edit that only writes one so changes nothing.
    const patched = applyPatch(before, edits);
    const after = path.endsWith(".html") ? repairClosingTags(patched.html) : patched.html;
    if (after === before) throw new Error("nothing changed: every edit leaves the artifact as it is");
    const { html: _html, ...page } = got.page;
    const record = this.writeFiles(ownerOfRecord(got.record), page, { ...files, [path]: after });
    return { record, path, before, after, replaced: patched.replaced };
  }

  /**
   * Files of an artifact written by path, the rest kept as they are: each
   * one's new text, or null to delete it, made on `base` (assertBase), then
   * written through writeFiles with every check. Its declarations may change
   * with them (`page`); its kind may not. One document of a deck, doc or
   * sheet becomes its files on its first change by path, unchanged but for
   * that change (decompose), and the document it was stays its version
   * before, so Undo puts it back.
   */
  change(id: string, changes: Record<string, string | null>, { base, page: declared = {} }: { base: unknown; page?: Partial<Omit<HtmlPage, "id" | "html" | "kind">> }): { record: PageRecord; changed: string[]; notes?: { kept: string[]; dropped: string[] } } {
    const got = this.loaded(id);
    if (got.kind !== "html") throw new Error(`${id} is an older widget page, which has no files; rewrite it as an artifact with artifacts.write`);
    const kind = got.page.kind ?? "page";
    const paths = Object.keys(changes);
    if (paths.length === 0) throw new Error("name at least one file to write");
    for (const path of paths) {
      const refused = pathRefusal(kind, path);
      if (refused) throw new Error(refused);
    }
    this.refuseStale(got, base, paths);
    const start = this.startingFiles(got, paths);
    const files = { ...start };
    for (const [path, text] of Object.entries(changes)) {
      if (text === null) {
        if (files[path] === undefined) throw new Error(`${id} has no ${path} to delete`);
        delete files[path];
      } else if (typeof text !== "string") throw new Error(`${path}: a file's content is text, or null to delete it`);
      else files[path] = text;
    }
    const notes = kind === "deck" ? keptNotes(start["deck.json"], files["deck.json"]) : undefined;
    if (notes) files["deck.json"] = notes.text;
    const { html: _html, ...page } = got.page;
    const next = { ...page, ...declared };
    if (changedPaths(start, files).length === 0 && JSON.stringify(next) === JSON.stringify(page)) throw new Error("nothing changed: the files are as they were");
    const record = this.writeFiles(ownerOfRecord(got.record), next, files);
    return { record, changed: this.history(id).at(-1)?.changed ?? [], ...(notes ? { notes: { kept: notes.kept, dropped: notes.dropped } } : {}) };
  }

  /**
   * The files a change to these paths starts from. Kept as files, or a page,
   * or a change to index.html: as stored. One document of a deck, doc or
   * sheet changed in one of its parts: split into its files first, refused
   * when it does not split unchanged. A typed kind's index.html written
   * whole, when it is kept as files, replaces them all.
   */
  private startingFiles(got: Extract<LoadedPage, { kind: "html" }>, paths: string[]): ArtifactFiles {
    const kind = got.page.kind ?? "page";
    const single = isSingle(got.files);
    if (kind === "page") return got.files;
    if (paths.includes(INDEX)) return single ? got.files : {};
    if (!single) return got.files;
    const split = decompose(kind, got.files[INDEX]!);
    if (!split) throw new Error(`${got.record.id} is kept as one document, which does not split into a ${kind}'s files unchanged; change it as index.html`);
    return split;
  }

  /** The number of an artifact's newest kept version, or undefined before its first. */
  latestVersion(id: string): number | undefined {
    const row = this.row(id);
    return row ? this.versionNumbers(this.historyDir(ownerOfRow(row), id)).at(-1) : undefined;
  }

  /**
   * Write a page's file and row, and keep the write as a version. An id is
   * one artifact's wherever it lives, so a write never takes another
   * owner's: the row it would replace must be the same owner's, or, for a
   * move the caller decided on, the owner it checked (`from`).
   *
   * Ids are told apart in any case, as a case-insensitive disk tells their
   * files apart: a new id, or one moving owner, that another artifact holds
   * in another case is refused before anything is written. A move puts its
   * versions and captures in place first and its file and row after, and
   * undoes what it did if any step fails, so a failed move leaves the
   * artifact whole where it was.
   */
  private save(owner: PageOwner, id: string, title: string, kind: PageKind, body: string | ArtifactFiles, meta: HtmlMeta | null, opts: SaveOptions): PageRecord {
    const projectSlug = projectOf(owner);
    const blob = blobOf(owner);
    const previous = this.row(id);
    if (previous?.trashed_at != null) throw new ArtifactTrashed(`the artifact ${id} is in the trash, so it is left as it is; the owner can restore it from the Artifacts page's Trash`);
    const was = previous ? ownerOfRow(previous) : undefined;
    if (was !== undefined) {
      const allowed = opts.from === undefined ? owner : opts.from;
      if (ownerKey(was) !== ownerKey(allowed)) throw new Error(`the artifact ${id} is ${ownerWords(was)}, so it is not written as ${ownerWords(owner)}`);
    }
    // An older widget spec never replaces an artifact of HTML, by any road (a tool, a blueprint, a task list): only a restore of a version that was one.
    if (kind === "spec" && previous?.kind === "html" && !opts.overHtml) throw new Error(`${id} is an artifact of HTML; it is not written over as an older widget spec`);
    const moving = was !== undefined && ownerKey(was) !== ownerKey(owner);
    if (!previous || moving) {
      const twin = this.db.prepare(`SELECT id FROM pages WHERE id = ? COLLATE NOCASE AND id != ?`).get(id, id) as { id: string } | undefined;
      if (twin) throw new Error(`the id ${id} is ${twin.id} in another case, which another artifact holds, and a disk that ignores case would take one for the other; give it another id`);
    }
    // One document is a file; an artifact kept as files, a folder of its own holding them and its manifest.
    const folder = typeof body !== "string" && !isSingle(body);
    const rel = folder ? join(folderOf(owner), id, MANIFEST) : join(folderOf(owner), `${id}.${kind === "html" ? "html" : "json"}`);
    const abs = this.workspace.resolve(rel);
    const target = folder ? dirname(abs) : abs;
    // A folder there that is not this artifact's own (a first split onto a name already taken) is never written over.
    if (folder && existsSync(target) && previous?.path !== rel && !moving) throw new Error(`${dirname(rel)} is already there and is not this artifact's, so KOS does not write over it; give the artifact another id`);
    const undo: (() => void)[] = [];
    const ts = this.now();
    const by = opts.by ?? currentAuthor();
    let kept: Snapshot & { version: number };
    // The folder the new one replaced, kept until the row names the new one, so a failure can put it back.
    let setAside: string | undefined;
    try {
      // An artifact moved between owners takes its history and captures with it, before anything else changes.
      if (moving) {
        for (const sub of [".history", ".captures"]) {
          const from = this.workspace.resolve(join(folderOf(was), sub, id));
          const to = this.workspace.resolve(join(folderOf(owner), sub, id));
          if (!existsSync(from)) continue;
          if (existsSync(to)) throw new Error(`${join(folderOf(owner), sub, id)} is already there, so the artifact ${id} is not moved over it`);
          mkdirSync(dirname(to), { recursive: true });
          renameSync(from, to);
          undo.push(() => renameSync(to, from));
        }
        if (existsSync(target)) throw new Error(`${folder ? dirname(rel) : rel} is already there, so the artifact ${id} is not moved over it`);
      }
      const version = (this.versionNumbers(this.historyDir(owner, id)).at(-1) ?? 0) + 1;
      // Files first in a hidden folder, then the version, then the files in place: a crash leaves history at or ahead of what shows, never behind it.
      const staged = folder ? this.stageFolder(owner, id, ts, body as ArtifactFiles, { kind: meta?.kind ?? "page", title, version, files: fileHashes(body as ArtifactFiles) }) : undefined;
      if (staged) undo.push(() => rmSync(this.workspace.resolve(staged), { recursive: true, force: true }));
      kept = this.keepVersion(owner, id, { at: ts, title, kind, ...(typeof body === "string" ? { body } : isSingle(body) ? { body: body[INDEX]! } : { files: body }), meta, ...(by ? { by } : {}) });
      undo.push(() => rmSync(join(this.historyDir(owner, id), `${kept.version}.json`), { force: true }));
      if (staged) {
        const swapped = this.swapFolder(staged, dirname(rel));
        undo.push(swapped.undo);
        if (swapped.old) setAside = swapped.old;
      } else {
        mkdirSync(dirname(abs), { recursive: true });
        writeFileSync(abs, typeof body === "string" ? body : body[INDEX]!);
      }
      if (moving) undo.push(() => rmSync(target, { recursive: true, force: true }));
      this.writeRow({ id, projectSlug: projectSlug ?? WORKSPACE, title, path: rel, ts, kind, meta: meta ? JSON.stringify(meta) : null, blob: blob?.blob ?? null, blobId: blob?.id ?? null });
    } catch (err) {
      // Every step is tried, and the error that stopped the write is the one told.
      for (const step of undo.reverse()) {
        try {
          step();
        } catch {
          // A step that cannot be undone leaves what a start after a crash recovers (recoverFolders).
        }
      }
      throw err;
    }
    if (setAside) rmSync(setAside, { recursive: true, force: true });
    // A page that changed kind, owner or form (one document, or files) leaves its old file or folder behind otherwise.
    if (previous && previous.path !== rel) this.removeStored(previous.path);
    const saved = this.row(id)!;
    const event: ArtifactVersionEvent = { id, version: kept.version, at: saved.updated_at, changed: kept.changed ?? [], parts: kept.parts ?? [], ...(by ? { by } : {}) };
    for (const watcher of this.watchers) watcher(event);
    if (projectSlug) this.manifest.touchProject(projectSlug);
    return recordOf(saved);
  }

  /** An artifact's row, made or replaced: what it is, whose, and where its file is. */
  private writeRow(row: { id: string; projectSlug: string; title: string; path: string; ts: number; kind: PageKind; meta: string | null; blob: string | null; blobId: string | null }): void {
    const write = this.db
      .prepare(
        `INSERT INTO pages (id, project_slug, title, path, updated_at, kind, meta, blob, blob_id)
         VALUES (@id, @projectSlug, @title, @path, @ts, @kind, @meta, @blob, @blobId)
         ON CONFLICT(id) DO UPDATE SET
           project_slug = excluded.project_slug,
           blob = excluded.blob,
           blob_id = excluded.blob_id,
           title = excluded.title,
           path = excluded.path,
           updated_at = excluded.updated_at,
           kind = excluded.kind,
           meta = excluded.meta`,
      );
    this.db.transaction(() => {
      write.run(row);
      // An app's work made or changed it: its words are in it from here on.
      this.origins.mark("artifact", row.id);
    })();
  }

  /** Where artifacts.check keeps an artifact's renders, which the gallery shows as its thumbnail. */
  capturesDir(id: string): string {
    const row = this.row(id);
    return this.workspace.resolve(join(folderOf(row ? ownerOfRow(row) : null), ".captures", id));
  }

  private historyDir(owner: PageOwner, id: string): string {
    return this.workspace.resolve(join(folderOf(owner), ".history", id));
  }

  /** Where a folder is written before it is put in place: hidden beside it, and named so a start after a crash finds it (recoverFolders). */
  private stageFolder(owner: PageOwner, id: string, ts: number, files: ArtifactFiles, manifest: Manifest): string {
    mkdirSync(this.workspace.resolve(folderOf(owner)), { recursive: true });
    // Named for the write's own time, which its row carries (recoverFolders reads it); a name taken already, never shared, is tried again with a count.
    let staged = "";
    for (let n = 0; !staged; n++) {
      const name = join(folderOf(owner), `.${id}.${process.pid}.${ts}${n ? `-${n}` : ""}.tmp`);
      try {
        mkdirSync(this.workspace.resolve(name));
        staged = name;
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== "EEXIST" || n >= 100) throw err;
      }
    }
    try {
      const put = (path: string, text: string): void => {
        const at = this.workspace.resolve(join(staged, path));
        mkdirSync(dirname(at), { recursive: true });
        // A new file, never one already there nor through a link.
        const fd = openSync(at, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o644);
        try {
          writeFileSync(fd, text);
        } finally {
          closeSync(fd);
        }
      };
      for (const [path, text] of Object.entries(files)) put(path, text);
      put(MANIFEST, `${JSON.stringify(manifest, null, 2)}\n`);
    } catch (err) {
      rmSync(this.workspace.resolve(staged), { recursive: true, force: true });
      throw err;
    }
    return staged;
  }

  /**
   * A staged folder put in place of the artifact's, the old one set aside as
   * `<staged>.old` first; a second rename that fails puts the old one back.
   * Returns how to undo the swap, and the old folder to remove once the
   * write has landed.
   */
  private swapFolder(staged: string, dir: string): { undo: () => void; old?: string } {
    const from = this.workspace.resolve(staged);
    const to = this.workspace.resolve(dir);
    if (!existsSync(to)) {
      renameSync(from, to);
      return { undo: () => renameSync(to, from) };
    }
    const old = `${from}.old`;
    renameSync(to, old);
    try {
      renameSync(from, to);
    } catch (err) {
      renameSync(old, to);
      throw err;
    }
    return {
      undo: () => {
        renameSync(to, from);
        renameSync(old, to);
      },
      old,
    };
  }

  /**
   * What a crash part way through a write left in the owners' folders. A
   * folder set aside (`.<id>.<pid>.<time>.tmp.old`) is put back only where
   * the artifact's row names that folder, it is gone, and what was set aside
   * is a real folder (no link) holding a manifest KOS can read; it is let go
   * where the row names that folder, it is there, and the row was written at
   * or after the write's time (the crash came after the row, before the old
   * folder went). A staged folder never put in place is let go once its
   * writer is gone or it is an hour old. Its writer is this process only if
   * it was made after this process started: in a container the pid repeats
   * across restarts. Anything else is left alone.
   */
  private recoverFolders(): void {
    const folders = ["artifacts", ...["projects", "blobs"].flatMap((top) => {
      try {
        const at = this.workspace.resolve(top);
        return existsSync(at) ? readdirSync(at).map((name) => join(top, name, top === "projects" ? "pages" : "artifacts")) : [];
      } catch {
        return [];
      }
    })];
    const started = Date.now() - process.uptime() * 1000;
    const writing = (pid: number, here: string): boolean => {
      if (pid === process.pid) return lstatSync(here).mtimeMs >= started;
      try {
        process.kill(pid, 0);
        return true;
      } catch (err) {
        return (err as NodeJS.ErrnoException).code === "EPERM";
      }
    };
    for (const folder of folders) {
      let names: string[];
      try {
        const abs = this.workspace.resolve(folder);
        names = existsSync(abs) ? readdirSync(abs) : [];
      } catch {
        continue;
      }
      for (const name of names) {
        const left = /^\.(.+)\.(\d+)\.(\d+)(?:-\d+)?\.tmp(\.old)?$/.exec(name);
        if (!left) continue;
        const [, id, pid, at, old] = left as unknown as [string, string, string, string, string | undefined];
        try {
          const here = this.workspace.resolve(join(folder, name));
          if (!lstatSync(here).isDirectory()) continue;
          if (old) {
            const target = join(folder, id);
            const row = this.row(id);
            if (row?.path !== join(target, MANIFEST)) continue;
            if (existsSync(this.workspace.resolve(target))) {
              if (row.updated_at >= Number(at)) rmSync(here, { recursive: true, force: true });
            } else if (!("error" in this.readStored(join(folder, name, MANIFEST)))) renameSync(here, this.workspace.resolve(target));
          } else if (!writing(Number(pid), here) || this.now() - Number(at) > 60 * 60 * 1000) {
            rmSync(here, { recursive: true, force: true });
          }
        } catch {
          // A link on the way, or a folder that went meanwhile: left as it is.
        }
      }
    }
  }

  /** An artifact's stored file, or its folder, taken away. */
  private removeStored(path: string): void {
    const abs = this.workspace.resolve(path);
    if (isFolderPath(path)) rmSync(dirname(abs), { recursive: true, force: true });
    else if (existsSync(abs)) unlinkSync(abs);
  }

  /** Keep a write as the next version, with the files it changed from the one before (all of them for the first), and those as parts in words. */
  private keepVersion(owner: PageOwner, id: string, snapshot: Snapshot): Snapshot & { version: number } {
    const dir = this.historyDir(owner, id);
    mkdirSync(dir, { recursive: true });
    const numbers = this.versionNumbers(dir);
    const next = (numbers.at(-1) ?? 0) + 1;
    if (snapshot.kind === "html") {
      const last = numbers.at(-1);
      const before = last === undefined ? {} : snapshotFiles(JSON.parse(readFileSync(join(dir, `${last}.json`), "utf8")) as Snapshot);
      const after = snapshotFiles(snapshot);
      snapshot.changed = changedPaths(before, after);
      snapshot.parts = partWords(snapshot.changed, before, after);
    }
    writeFileSync(join(dir, `${next}.json`), JSON.stringify(snapshot));
    for (const old of numbers.slice(0, Math.max(0, numbers.length + 1 - VERSIONS_KEPT))) unlinkSync(join(dir, `${old}.json`));
    return { ...snapshot, version: next };
  }

  private versionNumbers(dir: string): number[] {
    if (!existsSync(dir)) return [];
    return readdirSync(dir)
      .map((f) => /^(\d+)\.json$/.exec(f)?.[1])
      .filter((n): n is string => n !== undefined)
      .map(Number)
      .sort((a, b) => a - b);
  }

  /** Every kept write of a page, oldest first; the last is what shows now. */
  history(id: string): PageVersion[] {
    const row = this.row(id);
    if (!row) return [];
    const dir = this.historyDir(ownerOfRow(row), id);
    return this.versionNumbers(dir).map((version) => {
      const v = JSON.parse(readFileSync(join(dir, `${version}.json`), "utf8")) as Snapshot;
      return { version, at: v.at, title: v.title, kind: v.kind, ...(v.changed ? { changed: v.changed } : {}), ...(v.parts ? { parts: v.parts } : {}), ...(v.by ? { by: v.by } : {}) };
    });
  }

  /** An HTML artifact as it was at a version, to look at: nothing is written. */
  version(id: string, version: number): HtmlPage | undefined {
    const row = this.row(id);
    if (!row || !Number.isInteger(version)) return undefined;
    const file = join(this.historyDir(ownerOfRow(row), id), `${version}.json`);
    if (!existsSync(file)) return undefined;
    const v = JSON.parse(readFileSync(file, "utf8")) as Snapshot;
    return v.kind === "html" ? { id, title: v.title, html: assemble(v.meta?.kind ?? "page", snapshotFiles(v)), ...(v.meta ?? {}) } : undefined;
  }

  /**
   * Put a page back as it was at a version. It goes through the same checks as
   * any write, against the tables as they are now, and is itself kept as a
   * version, so a rollback can be undone. The owner's restore names the
   * version it was made on (`base`), as an edit does: one made on an older
   * version is an EditConflict rather than a silent overwrite.
   */
  rollback(id: string, version: number, base?: unknown): PageRecord {
    const row = this.row(id);
    if (!row) throw new Error(`page not found: ${id}`);
    if (base !== undefined && base !== row.updated_at) {
      throw new EditConflict("This artifact changed after it was opened: KOS or another window saved a newer version. Reload it, then restore again.");
    }
    const owner = ownerOfRow(row);
    const projectSlug = projectOf(owner);
    const file = join(this.historyDir(owner, id), `${version}.json`);
    if (!Number.isInteger(version) || !existsSync(file)) throw new Error(`page ${id} has no version ${version}`);
    const v = JSON.parse(readFileSync(file, "utf8")) as Snapshot;
    // Its files as they were, every one: an artifact kept as one document then is one again.
    if (v.kind === "html") return this.writeFiles(owner, { id, title: v.title, ...(v.meta ?? {}) }, snapshotFiles(v), { by: { kind: "restore", from: version } });
    if (projectSlug === null) throw new Error(`page ${id} version ${version} is a widget spec, which needs a project`);
    return this.write(projectSlug, JSON.parse(v.body ?? ""), { overHtml: true });
  }

  /** The artifact as stored, for a change that keeps its document: refused when it is gone, or in the trash. */
  private loaded(id: string): LoadedPage {
    const got = this.get(id);
    if (!got) throw new Error(`artifact not found: ${id}`);
    if (got.record.trashedAt !== undefined) throw new ArtifactTrashed(`the artifact ${id} is in the trash, so it is left as it is; the owner can restore it from the Artifacts page's Trash`);
    return got;
  }

  /**
   * Write a loaded artifact again as `owner`, with what changes, kept as its
   * next version. What a change checks is what it changes:
   *
   * - `all`, a copy: a new artifact, so every check a write makes;
   * - `reach`, a move: the document is the one already kept, so only what it
   *   reaches is held again, against its new owner, and a move can hand it
   *   no data its new owner lacks;
   * - `none`, a rename: its words about itself change, nothing it holds or
   *   reaches does.
   *
   * So an artifact written before a rule it would now fail can still be
   * renamed or moved, and the fence on who may ask for either stays with
   * the caller.
   */
  private rewrite(got: LoadedPage, owner: PageOwner, change: { id?: string; title?: string; description?: string }, checks: "all" | "reach" | "none", opts: SaveOptions = {}): PageRecord {
    if (got.kind === "html") {
      const { description, ...rest } = got.page;
      const about = change.description ?? description;
      const page: HtmlPage = { ...rest, id: change.id ?? rest.id, title: change.title ?? rest.title, ...(about ? { description: about } : {}) };
      if (checks === "all") {
        const { html: _html, ...declared } = page;
        return this.writeFiles(owner, declared, got.files, opts);
      }
      this.refuseUnknownOwner(owner);
      if (checks === "reach") this.refuseOutsideOwner(owner, page);
      return this.keepHtml(owner, page, got.files, opts);
    }
    const project = projectOf(owner);
    if (project === null) throw new Error(`${got.record.id} is an older widget page, which needs a project`);
    if (change.description !== undefined) throw new Error(`${got.record.id} is an older widget page, which has no description`);
    const spec: PageSpec = { ...got.spec, id: change.id ?? got.spec.id, title: change.title ?? got.spec.title };
    if (checks === "all") return this.write(project, spec, opts);
    this.refuseUnknownOwner(project);
    if (checks === "reach") {
      this.assertMutationTablesExist(project, spec);
      this.assertQueriesStayInProject(project, spec);
    }
    return this.save(project, spec.id, spec.title, "spec", JSON.stringify(spec, null, 2), null, opts);
  }

  /** Nothing new goes to a removed blob: what it made is kept as it was. */
  private refuseRemovedBlob(owner: PageOwner): void {
    const blob = blobOf(owner);
    if (blob && this.blobIds.removed(blob.id)) throw new Error(`the blob ${blob.blob} was removed, so nothing new goes to it`);
  }

  /**
   * A new title, a new description, or both. The id stays, so every
   * reference to it (a mention, a chat's card) still finds it, and the
   * change is kept as a version like any write.
   */
  rename(id: string, change: { title?: string; description?: string }): PageRecord {
    // The one name check, at the title's own limit; a title may repeat, as a copy's does.
    const title = change.title === undefined ? undefined : assertName(change.title, { noun: "artifact", max: RENAME_TITLE_MAX });
    if ((change.description?.trim().length ?? 0) > RENAME_DESCRIPTION_MAX) throw new Error(`a description is one sentence of at most ${RENAME_DESCRIPTION_MAX} characters`);
    const got = this.loaded(id);
    // An older widget page has no description, so clearing one changes nothing.
    const description = got.kind === "spec" && change.description?.trim() === "" ? undefined : change.description?.trim();
    if (title === undefined && description === undefined) throw new Error("say a new title or description");
    return this.rewrite(got, ownerOfRecord(got.record), { ...(title ? { title } : {}), ...(description !== undefined ? { description } : {}) }, "none");
  }

  /** The id a copy of `id` takes: `<id>-copy`, then `-copy-2` and on, free in any case so its file is its own on any disk. */
  private copyId(id: string): string {
    const taken = (c: string): boolean => this.db.prepare(`SELECT 1 FROM pages WHERE id = ? COLLATE NOCASE`).get(c) !== undefined;
    for (let n = 1; ; n++) {
      const candidate = `${id}-copy${n === 1 ? "" : `-${n}`}`;
      if (!taken(candidate)) return candidate;
    }
  }

  /**
   * A copy beside it, the same owner's, named "<title> copy": an artifact of
   * its own, its history starting at this one version. Not its headline: the
   * project's card shows one figure, the original's, not a second of the same.
   */
  duplicate(id: string): PageRecord {
    const got = this.loaded(id);
    const owner = ownerOfRecord(got.record);
    this.refuseRemovedBlob(owner);
    const source: LoadedPage = got.kind === "html" ? { ...got, page: (({ headline: _headline, ...page }) => page)(got.page) } : got;
    const copy = this.rewrite(source, owner, { id: this.copyId(id), title: `${got.record.title} copy` }, "all");
    // Whoever's words are in the one are in the other.
    this.origins.copy("artifact", id, copy.id);
    this.accountText.carry({ kind: "artifact", ref: id }, { kind: "artifact", ref: copy.id });
    return copy;
  }

  /**
   * Give an artifact to another owner: a project, a blob or the workspace.
   * The id stays, and its versions and captures go with it (save). It goes
   * through every check a write makes as the new owner's, so one that reads
   * its project's tables does not land where those tables are not.
   */
  move(id: string, to: PageOwner): PageRecord {
    const got = this.loaded(id);
    const from = ownerOfRecord(got.record);
    if (ownerKey(from) === ownerKey(to)) throw new Error(`the artifact ${id} is already ${ownerWords(to)}`);
    this.refuseRemovedBlob(to);
    return this.rewrite(got, to, {}, "reach", { from });
  }

  /** Set an artifact aside: out of every list, its file and versions kept as they are, until it is restored or deleted for good. */
  trash(id: string): PageRecord {
    const row = this.row(id);
    if (!row) throw new Error(`artifact not found: ${id}`);
    if (row.trashed_at !== null) throw new Error(`the artifact ${id} is already in the trash`);
    this.db.prepare(`UPDATE pages SET trashed_at = ? WHERE id = ?`).run(this.now(), id);
    return this.record(id)!;
  }

  /** Bring an artifact back from the trash, to where it was. */
  restore(id: string): PageRecord {
    const row = this.row(id);
    if (!row) throw new Error(`artifact not found: ${id}`);
    if (row.trashed_at === null) throw new Error(`the artifact ${id} is not in the trash`);
    this.db.prepare(`UPDATE pages SET trashed_at = NULL WHERE id = ?`).run(id);
    return this.record(id)!;
  }

  /** Remove an artifact, its row, file, versions and captures: whatever of them is still there. */
  remove(id: string): boolean {
    const record = this.record(id);
    if (!record) return false;
    this.removeStored(record.path);
    rmSync(this.historyDir(ownerOfRecord(record), id), { recursive: true, force: true });
    rmSync(this.capturesDir(id), { recursive: true, force: true });
    this.db.prepare(`DELETE FROM pages WHERE id = ?`).run(id);
    this.removed([id]);
    return true;
  }

  /**
   * Delete every page a project owns, records and files, and remove the
   * `projects/<slug>` folder so nothing is left on disk to re-discover.
   * What the owner put in the trash is not deleted on its own: it goes to
   * the workspace's trash first, still trashed, with its versions and
   * captures, and without what reached the project's tables and files,
   * which go with the project. One that has no free place there refuses
   * the whole delete first (refuseTrashClash). Returns how many were
   * removed and kept.
   */
  removeProject(projectSlug: string): { removed: number; keptInTrash: number } {
    this.refuseTrashClash(projectSlug);
    const trashed = this.projectTrash(projectSlug);
    for (const row of trashed) this.toWorkspaceTrash(row);
    const going = (this.db.prepare(`SELECT id FROM pages WHERE project_slug = ?`).all(projectSlug) as { id: string }[]).map((r) => r.id);
    const info = this.db
      .prepare(`DELETE FROM pages WHERE project_slug = ?`)
      .run(projectSlug);
    const abs = this.workspace.resolve(join("projects", projectSlug));
    rmSync(abs, { recursive: true, force: true });
    this.removed(going);
    return { removed: info.changes, keptInTrash: trashed.length };
  }

  /**
   * A project's trash, checked before the project goes: each artifact's
   * file, versions and captures must have a free place in the workspace's,
   * as a move's must. One that would land on something already there (a
   * file left behind) is not dropped or written over: the delete is refused,
   * naming it, before anything is removed.
   */
  refuseTrashClash(projectSlug: string): void {
    for (const row of this.projectTrash(projectSlug)) {
      const taken = trashMoves(row).find(([was, to]) => existsSync(this.workspace.resolve(was)) && existsSync(this.workspace.resolve(to)));
      if (taken) throw new Error(`${taken[1]} is already there, so the project ${projectSlug} is not deleted: its trashed artifact ${row.id} would go there. Move that away or delete it, then delete the project again`);
    }
  }

  private projectTrash(projectSlug: string): Row[] {
    return this.db.prepare(`SELECT ${COLS} FROM ${FROM} WHERE p.project_slug = ? AND p.blob_id IS NULL AND p.trashed_at IS NOT NULL`).all(projectSlug) as Row[];
  }

  /** A trashed artifact of a project going away, given to the workspace as it is: its file, versions and captures, its declarations of the project's data dropped. */
  private toWorkspaceTrash(row: Row): void {
    const moves = trashMoves(row);
    const rel = isFolderPath(row.path) ? join(moves[0]![1], MANIFEST) : moves[0]![1];
    for (const [was, to] of moves) {
      const src = this.workspace.resolve(was);
      if (!existsSync(src)) continue;
      const dest = this.workspace.resolve(to);
      mkdirSync(dirname(dest), { recursive: true });
      renameSync(src, dest);
    }
    const { capabilities, headline: _headline, ...meta } = metaOf(row);
    const { writes: _writes, files: _files, ...kept } = capabilities ?? {};
    const declared = { ...meta, ...(Object.keys(kept).length ? { capabilities: kept } : {}) };
    this.db.prepare(`UPDATE pages SET project_slug = ?, path = ?, meta = ? WHERE id = ?`).run(WORKSPACE, rel, row.kind === "html" ? JSON.stringify(declared) : row.meta, row.id);
  }
}

/** Where a project's trashed artifact goes in the workspace's trash, as [from, to] pairs: its file (or its folder) first, then its versions and captures. */
function trashMoves(row: Row): [string, string][] {
  const from = ownerOfRow(row);
  const file: [string, string] = isFolderPath(row.path) ? [dirname(row.path), join(folderOf(null), row.id)] : [row.path, join(folderOf(null), row.path.split(/[\\/]/).at(-1)!)];
  return [file, ...[".history", ".captures"].map((sub): [string, string] => [join(folderOf(from), sub, row.id), join(folderOf(null), sub, row.id)])];
}


/**
 * A deck.json written without its notes keeps the notes it had for the
 * slides still in it, and drops those of slides taken out, so rewriting the
 * order never loses what to say. Undefined when nothing is kept or dropped
 * (notes given, none before, or not JSON: the write's checks say so).
 */
function keptNotes(before: string | undefined, after: string | undefined): { text: string; kept: string[]; dropped: string[] } | undefined {
  if (before === undefined || after === undefined || before === after) return undefined;
  let was: { notes?: Record<string, string> };
  let now: { slides?: unknown; notes?: unknown };
  try {
    was = JSON.parse(before) as { notes?: Record<string, string> };
    now = JSON.parse(after) as { slides?: unknown; notes?: unknown };
  } catch {
    return undefined;
  }
  if (typeof now !== "object" || now === null || "notes" in now || !was.notes || !Array.isArray(now.slides)) return undefined;
  const slides = now.slides as unknown[];
  const kept = Object.keys(was.notes).filter((id) => slides.includes(id));
  const dropped = Object.keys(was.notes).filter((id) => !slides.includes(id));
  if (!kept.length && !dropped.length) return undefined;
  const notes = Object.fromEntries(kept.map((id) => [id, was.notes![id]!]));
  const text = JSON.stringify({ ...now, ...(kept.length ? { notes } : {}) }, null, after.includes("\n") ? 2 : undefined);
  return { text, kept, dropped };
}

/** A doc.json's sections, or none when it has no list. */
const sectionsOf = (files: ArtifactFiles): string[] => {
  try {
    const v = JSON.parse(files["doc.json"] ?? "{}") as { sections?: unknown };
    return Array.isArray(v.sections) ? v.sections.filter((s): s is string => typeof s === "string") : [];
  } catch {
    return [];
  }
};

/**
 * A doc's sections when the owner keeps theirs over KOS's change: the
 * owner's order, then each section KOS added since; a section the owner
 * edited stays even if KOS took it out, one they did not edit stays out,
 * and a file no section names goes, so the order and the files agree.
 */
function keptOrder(was: ArtifactFiles, mine: ArtifactFiles, live: ArtifactFiles, merged: ArtifactFiles): ArtifactFiles {
  // `merged` is the newest with the owner's touched files laid over it: a section KOS took out stays out unless the owner edited it.
  const before = sectionsOf(was);
  const ours = sectionsOf(mine);
  const added = sectionsOf(live).filter((id) => !before.includes(id) && !ours.includes(id));
  const order = [...ours, ...added];
  const out: ArtifactFiles = Object.fromEntries(Object.entries(merged).filter(([path]) => !path.startsWith("sections/")));
  for (const id of order) {
    const path = `sections/${id}.html`;
    const text = merged[path];
    if (text !== undefined) out[path] = text;
  }
  out["doc.json"] = JSON.stringify({ sections: order.filter((id) => out[`sections/${id}.html`] !== undefined) });
  return out;
}
