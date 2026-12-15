import { useEffect, useState } from "react";

import { api, type ArtifactSummary, type DirEntry } from "../api.js";
import { withParams } from "../hashparams.js";
import { hrefFor } from "../routes.js";

/**
 * What a press does to a file, in every view of a folder and in the panel:
 *
 * - one click chooses it (the preview beside it follows);
 * - Space looks at it in Quick Look, over the page, and Space or Escape
 *   puts it away; the arrows step through the folder while it is up;
 * - a double click, Return or Cmd+Down opens it where it lives: a folder
 *   is gone into, an artifact opens on its page, any other file in the
 *   file view (a document drawn full size, an Office file or a PDF in its
 *   viewer).
 *
 * `openWay` is the last rule, by what the entry is.
 */

export type OpenWay = { to: "folder"; path: string } | { to: "artifact"; id: string } | { to: "file"; path: string };

export function openWay(entry: Pick<DirEntry, "path" | "kind">, artifactAt: (path: string) => string | undefined): OpenWay {
  if (entry.kind === "dir") return { to: "folder", path: entry.path };
  const id = artifactAt(entry.path);
  return id ? { to: "artifact", id } : { to: "file", path: entry.path };
}

/** The address of a file opened on the Files page (`?open=1`): where a panel's double press goes. */
export function openedFileHref(path: string): string {
  return withParams(hrefFor({ name: "files", path }), { open: "1" });
}

/** Only an HTML file can be an artifact's own: anything else is opened without asking. */
export const mayBeArtifact = (path: string): boolean => /\.html?$/i.test(path);

/** How long one reading of the artifacts' paths is trusted. */
const INDEX_MS = 30_000;
/** An artifact as a file names it: its id, and when its capture was drawn, for its picture. */
export type ArtifactAt = Pick<ArtifactSummary, "id" | "capturedAt">;
let index: { at: number; read: Promise<Map<string, ArtifactAt>> } | null = null;

/** The artifacts by the file each is kept in, read when first wanted and again once stale. */
export function artifactIndex(now = Date.now()): Promise<Map<string, ArtifactAt>> {
  if (!index || now - index.at > INDEX_MS) {
    const read = api
      .artifacts()
      .then((all: ArtifactSummary[]) => new Map(all.filter((a) => !a.trashedAt).map((a) => [a.path, { id: a.id, ...(a.capturedAt ? { capturedAt: a.capturedAt } : {}) }])))
      .catch(() => new Map<string, ArtifactAt>());
    index = { at: now, read };
  }
  return index.read;
}

/** Forget the artifacts' paths: a test's fresh start. */
export function forgetArtifactIndex(): void {
  index = null;
}

/** The artifact kept in this file: undefined while it is looked up, null for any other file. */
export function useArtifactAt(path: string | null): ArtifactAt | null | undefined {
  const [found, setFound] = useState<{ path: string; at: ArtifactAt | null } | null>(null);
  useEffect(() => {
    if (!path || !mayBeArtifact(path)) return undefined;
    let cancelled = false;
    void artifactIndex().then((all) => !cancelled && setFound({ path, at: all.get(path) ?? null }));
    return () => {
      cancelled = true;
    };
  }, [path]);
  if (!path || !mayBeArtifact(path)) return null;
  return found && found.path === path ? found.at : undefined;
}

let finder: Promise<boolean> | null = null;

/** Whether the host is a Mac whose Finder can show a file: asked of the status once a page. */
export function useHostFinder(): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => {
    let cancelled = false;
    finder ??= api.status().then(
      (s) => s.finder === true,
      () => {
        finder = null;
        return false;
      },
    );
    void finder.then((v) => !cancelled && setOn(v));
    return () => {
      cancelled = true;
    };
  }, []);
  return on;
}

/** Forget what the host said: a test's fresh start. */
export function forgetHostFinder(): void {
  finder = null;
}
