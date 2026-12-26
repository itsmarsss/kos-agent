import { assertName } from "@kos/shared";

import type { Db } from "../store/db.js";
import { Origins } from "../store/origins.js";
import { assertIdentifier, projectTable, slugify } from "./identifiers.js";

export type ProjectStatus = "born" | "active" | "dormant" | "done" | "archived";

/** How many instances a module/blueprint may have. */
export type Instancing = "single" | "multi";

export interface Project {
  id: number;
  name: string;
  slug: string;
  type: string;
  status: ProjectStatus;
  description: string | null;
  /** The owner's colour for it, #rrggbb, or null for the one its name gives. */
  colour: string | null;
  /**
   * The module (blueprint) this project is an instance of, or null for an
   * embedded/ad-hoc project not tied to a packaged module. A multi-instance
   * module has many rows here; a single-instance module has at most one.
   */
  module: string | null;
  createdAt: number;
  lastTouchedAt: number;
  /** The outside app whose work made it: its name and description are that app's words. */
  by?: string;
  /** Why the description is not given, when it is kept from the app whose work asks. */
  withheld?: string;
}

export interface CreateProjectInput {
  name: string;
  type: string;
  description?: string;
  status?: ProjectStatus;
  /** Module this is an instance of (omit for embedded/ad-hoc). */
  module?: string;
  /** Enforced when `module` is set; defaults to "multi". */
  instancing?: Instancing;
  /** The chat that made it, kept as history only: it gives no reach. */
  madeIn?: string;
}

const WITHHELD = "it may hold the text of a connected account this app was not granted";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS manifest (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  slug TEXT NOT NULL UNIQUE,
  type TEXT NOT NULL,
  status TEXT NOT NULL,
  description TEXT,
  module TEXT,
  created_at INTEGER NOT NULL,
  last_touched_at INTEGER NOT NULL
);
`;

interface Row {
  id: number;
  name: string;
  slug: string;
  type: string;
  status: string;
  description: string | null;
  colour: string | null;
  module: string | null;
  created_at: number;
  last_touched_at: number;
  by: string | null;
}

/** A project's row, with the outside app that made it. */
const SELECT = `SELECT manifest.*, made.caller AS by FROM manifest LEFT JOIN caller_origins made ON made.kind = 'project' AND made.ref = manifest.slug`;

function toProject(row: Row): Project {
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    type: row.type,
    status: row.status as ProjectStatus,
    description: row.description,
    colour: row.colour ?? null,
    module: row.module,
    createdAt: row.created_at,
    lastTouchedAt: row.last_touched_at,
    ...(row.by === null ? {} : { by: row.by }),
  };
}

/**
 * The manifest: the SQLite source of truth for every project. Only the
 * project-level primitives here mutate it, so it cannot drift. Project tables
 * are namespaced by the project slug (e.g. budget_tx) via projectTable.
 */
export class ProjectManifest {
  private readonly origins: Origins;
  /** What follows a connected account's text into a description, and keeps one that may hold it from an outside app's work: the kernel's (kernel/accounttext.ts). */
  follow?: { described(slug: string): void; withheld(slug: string): boolean };

  constructor(
    private readonly db: Db,
    private readonly now: () => number = Date.now,
  ) {
    this.origins = new Origins(db, now);
    this.db.exec(SCHEMA);
    // A column from after the table: added in place on an older workspace.
    const columns = (this.db.prepare(`PRAGMA table_info(manifest)`).all() as { name: string }[]).map((c) => c.name);
    if (!columns.includes("colour")) this.db.exec(`ALTER TABLE manifest ADD COLUMN colour TEXT`);
    if (!columns.includes("made_in")) this.db.exec(`ALTER TABLE manifest ADD COLUMN made_in TEXT`);
  }

  createProject(input: CreateProjectInput): Project {
    // Enforce single-instance modules: at most one instance per blueprint.
    if (input.module && (input.instancing ?? "multi") === "single") {
      if (this.listByModule(input.module).length > 0) {
        throw new Error(
          `module "${input.module}" is single-instance and already has an instance`,
        );
      }
    }
    // The one name check: a taken name in any case, too long, or no name at all is refused in words, never the store's UNIQUE constraint.
    const name = assertName(input.name, { noun: "project", taken: this.names() });
    const slug = this.uniqueSlug(slugify(name));
    assertIdentifier(slug, "project slug");
    const ts = this.now();
    const status: ProjectStatus = input.status ?? "active";
    this.db
      .prepare(
        `INSERT INTO manifest (name, slug, type, status, description, module, made_in, created_at, last_touched_at)
         VALUES (@name, @slug, @type, @status, @description, @module, @madeIn, @ts, @ts)`,
      )
      .run({
        name,
        slug,
        type: input.type,
        status,
        description: input.description ?? null,
        module: input.module ?? null,
        madeIn: input.madeIn ?? null,
        ts,
      });
    this.origins.remake("project", slug);
    this.follow?.described(slug);
    return this.get(slug)!;
  }

  private told(row: Row): Project {
    const project = toProject(row);
    return project.description !== null && this.follow?.withheld(row.slug) ? { ...project, description: null, withheld: WITHHELD } : project;
  }

  /** Every project's name, for the name check. */
  private names(): string[] {
    return (this.db.prepare(`SELECT name FROM manifest`).all() as { name: string }[]).map((r) => r.name);
  }

  /** All instances of a given module (blueprint). */
  listByModule(module: string): Project[] {
    const rows = this.db
      .prepare(
        `${SELECT} WHERE module = ? ORDER BY last_touched_at DESC`,
      )
      .all(module) as Row[];
    return rows.map((row) => this.told(row));
  }

  get(slug: string): Project | undefined {
    const row = this.db
      .prepare(`${SELECT} WHERE slug = ?`)
      .get(slug) as Row | undefined;
    return row ? this.told(row) : undefined;
  }

  list(status?: ProjectStatus): Project[] {
    const rows = (
      status
        ? this.db
            .prepare(
              `${SELECT} WHERE status = ? ORDER BY last_touched_at DESC`,
            )
            .all(status)
        : this.db
            .prepare(`${SELECT} ORDER BY last_touched_at DESC`)
            .all()
    ) as Row[];
    return rows.map((row) => this.told(row));
  }

  /** Bump last-touched, the freshness signal retrieval weights active over cold. */
  touchProject(slug: string): void {
    this.db
      .prepare(`UPDATE manifest SET last_touched_at = ? WHERE slug = ?`)
      .run(this.now(), slug);
  }

  /** Promotion: the project this blueprint was drawn from becomes its first instance. */
  setModule(slug: string, module: string | null): void {
    this.db.prepare(`UPDATE manifest SET module = ? WHERE slug = ?`).run(module, slug);
  }

  /** What the owner may change about a project after it is made; the slug stays, since it names the folder and the tables. */
  update(slug: string, patch: { name?: string; description?: string | null; type?: string }): Project {
    const current = this.get(slug);
    if (!current) throw new Error(`no project called ${slug}`);
    const name = patch.name === undefined ? current.name : assertName(patch.name, { noun: "project", taken: this.names().filter((n) => n !== current.name) });
    const type = patch.type === undefined ? current.type : patch.type.trim() || current.type;
    this.db.prepare(`UPDATE manifest SET name = ?, type = ?, last_touched_at = ? WHERE slug = ?`).run(name, type, this.now(), slug);
    if (patch.description !== undefined) {
      this.db.prepare(`UPDATE manifest SET description = ? WHERE slug = ?`).run(patch.description?.trim() || null, slug);
      // A description written anew is its writer's.
      this.origins.remake("project", slug);
      this.follow?.described(slug);
    }
    return this.get(slug)!;
  }

  /** The owner's colour for a project, as #rrggbb; null gives it back to the name. */
  setColour(slug: string, colour: string | null): void {
    if (colour !== null && !/^#[0-9a-f]{6}$/i.test(colour)) throw new Error("a colour is #rrggbb");
    this.db.prepare(`UPDATE manifest SET colour = ? WHERE slug = ?`).run(colour === null ? null : colour.toLowerCase(), slug);
  }

  setStatus(slug: string, status: ProjectStatus): void {
    this.db
      .prepare(`UPDATE manifest SET status = ?, last_touched_at = ? WHERE slug = ?`)
      .run(status, this.now(), slug);
  }

  /**
   * Remove a project's manifest row. The tables and pages it owns are the
   * caller's to drop first; this only forgets the registration.
   */
  remove(slug: string): boolean {
    this.origins.drop("project", slug);
    return this.db.prepare(`DELETE FROM manifest WHERE slug = ?`).run(slug).changes > 0;
  }

  /** Namespaced physical table name for one of this project's tables. */
  tableName(slug: string, table: string): string {
    return projectTable(slug, table);
  }

  /**
   * A slug no project has, and that no table already answers to. A project's
   * tables are named <slug>_<table>, so a slug that is, or prefixes, a table
   * that exists (KOS's own permission_rules, memory_claims, audit_log, or
   * another project's) would make that table look like the new project's.
   */
  private uniqueSlug(base: string): string {
    const tables = (this.db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table'`).all() as { name: string }[]).map((r) => r.name);
    const clashes = (slug: string): boolean => this.get(slug) !== undefined || tables.some((t) => t === slug || t.startsWith(`${slug}_`));
    let slug = base;
    let n = 2;
    while (clashes(slug)) {
      slug = `${base}_${n}`;
      n += 1;
    }
    return slug;
  }
}
