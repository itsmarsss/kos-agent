import { existsSync } from "node:fs";
import { join } from "node:path";

import { inFolder } from "@kos/shared";

import type { OutsideCaller } from "../kernel/caller.js";
import { foldName } from "../kernel/files.js";
import { APPS_FOLDER } from "../mcpserver/ceiling.js";
import type { Db } from "./db.js";
import { Origins } from "./origins.js";
import { foldedPath } from "./workspace.js";

/**
 * Which files an outside app's work wrote, so a chat of the owner's that
 * reads one is told whose words they are. Kept as KOS's own file tools
 * write, copy, move and remove, and as a program of an app's changes them
 * (kernel/aftercall.ts); in an app's own folder everything is that app's.
 */
export class FileMakers {
  private readonly origins: Origins;

  constructor(
    db: Db,
    private readonly root: string,
  ) {
    this.origins = new Origins(db);
  }

  of(path: string): OutsideCaller | undefined {
    const at = this.at(path);
    const made = this.origins.of("file", at);
    if (made) return { id: made.id, name: made.name };
    const [, name, id] = inFolder(at, APPS_FOLDER) ? (/^(.+)-(\d+)$/.exec(at.slice(APPS_FOLDER.length + 1).split("/")[0]!) ?? []) : [];
    return name === undefined ? undefined : { id: Number(id), name: this.origins.nameOf(Number(id)) ?? name };
  }

  /** Written whole, it is its writer's; changed in part, it is an app's once one changed it. */
  wrote(path: string, part = false): void {
    if (part) this.origins.mark("file", this.at(path));
    else this.origins.remake("file", this.at(path));
  }

  /** A copy is as its original, and so is all that is in a folder's; moved away, nothing is left of it. */
  copied(from: string, to: string): void {
    const [was, is] = [this.at(from), this.at(to)];
    if (was === is) return;
    this.removed(to);
    this.origins.copy("file", was, is);
    for (const ref of this.origins.under("file", `${was}/`)) this.origins.copy("file", ref, `${is}/${ref.slice(was.length + 1)}`);
    if (!existsSync(join(this.root, from))) this.removed(from);
  }

  removed(path: string): void {
    const at = this.at(path);
    for (const ref of [at, ...this.origins.under("file", `${at}/`)]) this.origins.drop("file", ref);
  }

  private at(path: string): string {
    return foldName(foldedPath(this.root, path));
  }
}
