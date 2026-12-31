import { useState } from "react";

import { announce, toast } from "@kos/kit";

import { api, type Attachment } from "../api.js";
import { readFile } from "../Attachments.js";
import { joinPath, nameOf, parentOf, within } from "./model.js";

/**
 * What the owner does to files by hand, each through the server's jailed
 * routes: rename, a new folder, duplicate, move, the trash and back,
 * upload, download, copy a path. Each tells the view what changed so it
 * reads the folders again, and says what went wrong in words.
 */

/** The most one file may be, as the server takes it (FILE_MAX_BYTES). */
export const UPLOAD_MAX_BYTES = 100 * 1024 * 1024;

export interface FinderOps {
  rename: (path: string, name: string) => Promise<string | undefined>;
  newFolder: (dir: string, name: string) => Promise<string | undefined>;
  duplicate: (paths: string[]) => Promise<string[]>;
  move: (paths: string[], dir: string) => Promise<void>;
  trash: (paths: string[]) => Promise<void>;
  upload: (files: File[], dir: string) => Promise<void>;
  download: (paths: string[]) => void;
  copyPath: (paths: string[]) => void;
  /** How far through a batch of uploads, while one runs. */
  uploading: { done: number; total: number } | null;
  /** Say what was done elsewhere (the trash's Restore), as every op does. */
  say: (text: string) => void;
}

/** Paths on the clipboard, a line each, and said. */
export function copyPaths(paths: readonly string[]): void {
  void navigator.clipboard
    .writeText(paths.join("\n"))
    .then(() => void toast(paths.length === 1 ? "Copied the path" : `Copied ${paths.length} paths`))
    .catch((err: unknown) => void toast.error(message(err)));
}

const message = (err: unknown): string => (err instanceof Error ? err.message : String(err));

export function useFinderOps({ onChanged, send = (file, dir) => api.uploadFile(dir === "." ? "" : dir, file) }: { onChanged: () => void; send?: (file: Attachment, dir: string) => Promise<unknown> }): FinderOps {
  const [uploading, setUploading] = useState<{ done: number; total: number } | null>(null);
  const fail = (err: unknown): void => void toast.error(err);
  const say = (text: string, undo?: () => void): void => void toast.success(text, undo ? { action: { label: "Undo", run: undo } } : {});

  /** What failed, said once: how many under what was being done, then each by name and why. */
  const failedAt = (doing: string, failed: string[], noun = "item"): void =>
    void toast.error(`Could not ${doing} ${failed.length} ${noun}${failed.length === 1 ? "" : "s"}`, { description: failed.join(" · ") });

  /** Each path in turn; what failed is said once, by name. */
  const each = async <T,>(doing: string, paths: string[], work: (path: string) => Promise<T>): Promise<T[]> => {
    const done: T[] = [];
    const failed: string[] = [];
    for (const path of paths) {
      try {
        done.push(await work(path));
      } catch (err) {
        failed.push(`${nameOf(path)}: ${message(err)}`);
      }
    }
    onChanged();
    if (failed.length) failedAt(doing, failed);
    return done;
  };

  return {
    rename: async (path, name) => {
      const clean = name.trim();
      if (!clean || clean === nameOf(path)) return undefined;
      if (clean.includes("/")) {
        fail(new Error("a name cannot hold a slash"));
        return undefined;
      }
      try {
        const done = await api.renameFile(path, joinPath(parentOf(path), clean));
        onChanged();
        say(`Renamed to ${clean}`, () => {
          void each("rename", [done.path], (p) => api.renameFile(p, path));
        });
        return done.path;
      } catch (err) {
        fail(err);
        return undefined;
      }
    },
    newFolder: async (dir, name) => {
      try {
        const made = await api.makeDir(joinPath(dir, name));
        onChanged();
        // Seen as a new row; said for a reader, who would otherwise hear nothing happen.
        announce(`Made the folder ${nameOf(made.path)}`);
        return made.path;
      } catch (err) {
        fail(err);
        return undefined;
      }
    },
    duplicate: async (paths) => {
      const made = await each("duplicate", paths, async (p) => (await api.copyFile(p)).path);
      if (made.length) announce(made.length === 1 ? `Duplicated as ${nameOf(made[0]!)}` : `Duplicated ${made.length} items`);
      return made;
    },
    move: async (paths, dir) => {
      // Not into itself, and not where it already is.
      const moving = paths.filter((p) => !within(dir, p) && parentOf(p) !== dir);
      if (!moving.length) return;
      const moved = await each("move", moving, async (p) => ({ from: p, to: (await api.renameFile(p, joinPath(dir, nameOf(p)))).path }));
      if (!moved.length) return;
      say(`Moved ${moved.length === 1 ? nameOf(moved[0]!.from) : `${moved.length} items`} to ${dir === "." ? "the workspace" : nameOf(dir)}`, () => {
        const back = new Map(moved.map((m) => [m.to, m.from]));
        void each("move back", [...back.keys()], (to) => api.renameFile(to, back.get(to)!));
      });
    },
    trash: async (paths) => {
      const items = await each("move to the Trash", paths, (p) => api.trashFile(p));
      if (!items.length) return;
      say(`Moved ${items.length === 1 ? items[0]!.name : `${items.length} items`} to the Trash`, () => {
        // A put-back that fails says so by name, as any op does.
        void each("put back", items.map((i) => i.id), (id) => api.restoreFile(id));
      });
    },
    upload: async (files, dir) => {
      const tooBig = files.filter((f) => f.size > UPLOAD_MAX_BYTES);
      const fits = files.filter((f) => f.size <= UPLOAD_MAX_BYTES);
      const failed = tooBig.map((f) => `${f.name}: over the ${UPLOAD_MAX_BYTES / 1024 / 1024} MB a file can be`);
      setUploading({ done: 0, total: fits.length });
      for (const [i, f] of fits.entries()) {
        try {
          await send(await readFile(f), dir);
        } catch (err) {
          failed.push(`${f.name}: ${message(err)}`);
        }
        setUploading({ done: i + 1, total: fits.length });
      }
      setUploading(null);
      onChanged();
      if (failed.length) failedAt("upload", failed, "file");
      else if (fits.length) say(`Uploaded ${fits.length === 1 ? fits[0]!.name : `${fits.length} files`}`);
    },
    // One at a time: each is held whole in memory until it is saved, and a browser asks before it saves several at once.
    download: (paths) => {
      void (async () => {
        const failed: string[] = [];
        for (const p of paths) {
          try {
            await api.downloadFile(p);
          } catch (err) {
            failed.push(`${nameOf(p)}: ${message(err)}`);
          }
        }
        if (failed.length) failedAt("download", failed, "file");
        else if (paths.length > 1) say(`Downloaded ${paths.length} files`);
      })();
    },
    copyPath: copyPaths,
    uploading,
    say: (text) => say(text),
  };
}
