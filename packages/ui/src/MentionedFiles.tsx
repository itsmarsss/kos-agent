import { useEffect, useState, type ReactElement } from "react";

import { DownloadIcon, ExternalIcon, IconButton, IconLink } from "@kos/kit";
import { bytesWords, mentionIdOf, mentionSource, refLabel } from "@kos/shared";

import { api } from "./api.js";
import { FileIcon, previewable } from "./FileIcon.js";
import { FilePreview, PreviewLinks } from "./FilePreview.js";
import { Thumb } from "./FileThumb.js";
import { hrefFor } from "./routes.js";
import { goTo } from "./navhistory.js";

/**
 * The files a message talks about, laid out under it.
 *
 * A chip in a sentence says "this file exists"; it does not show it, and
 * getting to it meant a page change to Files. When KOS mentions a file or a
 * folder, a card for each sits under the message: a thumbnail for a
 * picture, the kind's glyph otherwise, the size, and the two things you want
 * to do with it, look and download. A file opens in the popup preview, a
 * folder opens in Files.
 */

/** `@file:` mentions as the Markdown chips read them: a bare path, or a bracketed one. */
const FILE_MENTION = new RegExp(mentionSource(["file"]), "g");

/** A mentioned path: the name it decodes to, and as written when that differs (a file really named "a%20b.pdf"). */
export interface MentionedPath {
  path: string;
  written?: string;
}

const tidy = (path: string): string => path.trim().replace(/^\.?\//, "").replace(/\/+$/, "");

/** The distinct paths a message mentions, in the order they appear. */
export function mentionedPaths(text: string): MentionedPath[] {
  const out: MentionedPath[] = [];
  for (const m of text.matchAll(FILE_MENTION)) {
    const path = tidy(mentionIdOf(m));
    const written = tidy(m[2] ?? m[3] ?? "");
    if (path && !out.some((p) => p.path === path)) out.push(written !== path ? { path, written } : { path });
  }
  return out;
}

export type MentionedKind = "file" | "folder" | "missing";

export interface Mentioned {
  path: string;
  name: string;
  kind: MentionedKind;
  /** A file's size; a folder's number of entries. */
  size?: number;
  language?: string;
}

/** One lookup per path for the life of the page: a chat lists the same file many times. */
const known = new Map<string, Promise<Mentioned>>();

/** A mentioned path as it is: by its decoded name, else as written, as the harness resolves one. */
function lookupMentioned({ path, written }: MentionedPath): Promise<Mentioned> {
  return lookup(path).then((found) => (found.kind !== "missing" || written === undefined ? found : lookup(written).then((alt) => (alt.kind === "missing" ? found : alt))));
}

function lookup(path: string): Promise<Mentioned> {
  const cached = known.get(path);
  if (cached) return cached;
  const name = refLabel(path.split("/").pop() ?? path);
  const p = api
    .file(path)
    .then((f): Mentioned => ({ path, name, kind: "file", size: f.size, ...(f.language ? { language: f.language } : {}) }))
    .catch(() =>
      api
        .files(path)
        .then((d): Mentioned => ({ path, name, kind: "folder", size: d.entries.length }))
        .catch((): Mentioned => ({ path, name, kind: "missing" })),
    );
  known.set(path, p);
  return p;
}

/** Forget a lookup, so a file written later is seen for what it now is. */
export function forgetMentioned(path?: string): void {
  if (path) known.delete(path);
  else known.clear();
}

function sub(m: Mentioned): string {
  if (m.kind === "missing") return "not found";
  if (m.kind === "folder") return `folder · ${m.size ?? 0} item${m.size === 1 ? "" : "s"}`;
  return `${bytesWords(m.size ?? 0)}${m.language && m.language !== "text" ? ` · ${m.language}` : ""}`;
}

export function MentionedFiles({ text }: { text: string }): ReactElement | null {
  const paths = mentionedPaths(text);
  const [items, setItems] = useState<Mentioned[]>([]);
  const [open, setOpen] = useState<string | null>(null);

  useEffect(() => {
    if (paths.length === 0) {
      setItems([]);
      return;
    }
    let cancelled = false;
    void Promise.all(paths.map(lookupMentioned)).then((all) => {
      if (!cancelled) setItems(all);
    });
    return () => {
      cancelled = true;
    };
    // The paths are derived from the text; the text is the dependency.
  }, [text]);

  if (paths.length === 0 || items.length === 0) return null;
  const files = items.filter((m) => m.kind === "file").map((m) => m.path);

  return (
    <div className="mfiles" aria-label="Files mentioned">
      {items.map((m) => {
        const href = hrefFor({ name: "files", path: m.path });
        const act = (): void => {
          if (m.kind === "file") setOpen(m.path);
          else if (m.kind === "folder") goTo(href.replace(/^#/, ""));
        };
        return (
          <div key={m.path} className={`mfile mfile--${m.kind}`} title={m.path}>
            <button type="button" className="mfile-main" onClick={act} disabled={m.kind === "missing"}>
              {m.kind === "file" && previewable(m.name) ? (
                <Thumb path={m.path} name={m.name} />
              ) : (
                <span className={`mfile-glyph mfile-glyph--${m.kind}`}>
                  <FileIcon name={m.name} kind={m.kind === "folder" ? "dir" : "file"} size={15} />
                </span>
              )}
              <span className="mfile-text">
                <span className="mfile-name">{m.name}</span>
                <span className="mfile-sub">{sub(m)}</span>
              </span>
            </button>
            {m.kind !== "missing" && (
              <span className="mfile-acts">
                {m.kind === "file" && (
                  <IconButton

                    label={`Download ${m.name}`}
                    title="Download"
                    onClick={() => void api.downloadFile(m.path).catch(() => {})}
                  >
                    <DownloadIcon size={13} />
                  </IconButton>
                )}
                <IconLink href={href} label={`Open ${m.name} in Files`} title="Open in Files">
                  <ExternalIcon size={13} />
                </IconLink>
              </span>
            )}
          </div>
        );
      })}
      <FilePreview
        path={open}
        siblings={files}
        onStep={setOpen}
        onClose={() => setOpen(null)}
        actions={open && <PreviewLinks path={open} onOpenInFiles={() => setOpen(null)} />}
      />
    </div>
  );
}
