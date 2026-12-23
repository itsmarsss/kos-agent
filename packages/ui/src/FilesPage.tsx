import { useEffect, useRef, useState, type ReactElement } from "react";

import { NotFound, PageBar } from "@kos/kit";

import { api } from "./api.js";
import { isGone } from "./found.js";
import { Finder } from "./finder/Finder.js";
import { hashParam, useHashParam } from "./hashparams.js";
import { openedFileHref } from "./finder/open.js";
import { parentOf } from "./finder/model.js";
import { previousHash, replaceHash } from "./navhistory.js";
import { hrefFor, parseRoute } from "./routes.js";
import { PHONE_DENSITY } from "./touch.js";

/**
 * The workspace, browsed and kept in order.
 *
 * KOS's whole premise is that everything is one folder you own, so being
 * able to see that folder is not a convenience. This is the file manager
 * over the whole workspace: its places, views, preview pane, Quick Look and
 * trash. The address names a folder, or a file, which opens its folder with
 * the file chosen and looked at; with `?open=1` the file is opened, in the
 * file view. With no folder named it is the workspace, or on a phone the
 * list of places a folder is pushed from.
 */

export interface FilesPageProps {
  /** The folder or file the address names; none is the root: the workspace, or on a phone the places. */
  path?: string;
  onOpen: (path?: string) => void;
  /** Ask KOS about these, in a chat that references them. */
  onAsk?: (paths: string[]) => void;
}

/**
 * The file view shut by its own Back or Escape: the entry before, when it is
 * this folder, so Forward opens the file again; else this entry becomes the
 * folder, the file chosen in it. Not back to the file as a search chose it,
 * which would put it up again in Quick Look: a close opens nothing.
 */
function shutFile(folder: string): void {
  const prev = previousHash();
  const was = prev === undefined ? undefined : parseRoute(prev);
  // An address with no folder is the workspace at a desk, and a phone's places: not the folder a file there was opened over.
  const rootIsPlaces = typeof window.matchMedia === "function" && window.matchMedia(PHONE_DENSITY).matches;
  if (was?.name === "files" && (was.path ?? (rootIsPlaces ? undefined : ".")) === folder) history.back();
  // The folder by its own address, the workspace's too: with none, a phone would land on its places.
  else replaceHash(hrefFor({ name: "files", path: folder }));
}

/**
 * A phone's back, up a level (null: to the places): the entry before, when
 * it is that very address, so the way down is not walked twice by Back;
 * else this entry becomes it.
 */
function upTo(folder: string | null): void {
  const href = hrefFor({ name: "files", ...(folder === null ? {} : { path: folder }) });
  if (previousHash() === href) history.back();
  else replaceHash(href);
}

/**
 * The file the file view is open on, or null, by the address: the path,
 * while the address that names it opens it (`?open=1`). The page's path
 * follows the address a render apart from its query, either way round, so
 * while the two name different places the last answer stands: on Back the
 * file would otherwise read as chosen for that render and come up in Quick
 * Look over its folder. Once they agree, the address decides, so Back to the
 * file chosen (a search's) shuts the view too.
 */
export function stillOpened(was: string | null, path: string, hash: string): string | null {
  const at = parseRoute(hash);
  const addressed = at.name === "files" ? (at.path ?? ".") : undefined;
  if (addressed !== path) return was === path ? was : null;
  return hashParam(hash, "open") === "1" ? path : null;
}

export function FilesPage({ path: named, onOpen, onAsk }: FilesPageProps): ReactElement {
  const path = named ?? ".";
  /** The address as a folder, and the file in it it names, once known. */
  const [at, setAt] = useState<{ folder: string; focus?: string } | { gone: string } | null>(null);
  /** The line a search found in the file (`?line=` on the address). */
  const [line] = useHashParam("line");
  // Drawn again as the query changes (`?open=1`), which is read with the path below.
  useHashParam("open");
  /** The file opened (`?open=1`) in the file view, not only chosen and looked at. */
  const openedFor = useRef<string | null>(null);
  openedFor.current = stillOpened(openedFor.current, path, window.location.hash);
  const opened = openedFor.current !== null;
  useEffect(() => {
    let cancelled = false;
    if (path === ".") {
      setAt({ folder: "." });
      return undefined;
    }
    void api
      .fileInfo(path)
      .then((info) => !cancelled && setAt(info.kind === "dir" ? { folder: path } : { folder: parentOf(path), focus: path }))
      // Gone, or never was: said so. A line that broke is no answer, so it opens the folder it would be in.
      .catch((err: unknown) => !cancelled && setAt(isGone(err) ? { gone: path } : { folder: parentOf(path) }));
    return () => {
      cancelled = true;
    };
  }, [path]);
  if (!at)
    return (
      <div className="finder finder--loading" aria-busy="true">
        <PageBar className="finder-bar" title="Files" />
      </div>
    );
  if ("gone" in at)
    return (
      <>
        <PageBar className="finder-bar" title="Not found" crumbs={[{ label: "Files", onClick: () => onOpen(".") }]} />
        <NotFound what="file or folder" name={at.gone} back={{ label: "Back to Files", onClick: () => onOpen(".") }} />
      </>
    );
  const shown = Number(line);
  return (
    <>
      {/* The file only while the address still names it: read for an address since left (the file view shut to its folder), it would open Quick Look on the way out. Opened, it is the address's at once, not once the file is read: a Back before then left the file view up over its folder. */}
      <Finder
        page
        {...(named === undefined ? {} : { path: at.folder })}
        {...(opened ? { opened: path } : at.focus && at.focus === path ? { focus: at.focus } : {})}
        {...(at.focus && Number.isInteger(shown) && shown > 0 ? { focusLine: shown } : {})}
        onNavigate={(to, opening) => {
          if (to === null) onOpen();
          else if (opening) window.location.hash = openedFileHref(to);
          // The file view put away: back to the folder it was opened over, never a new entry that Back would open it again from.
          else if (opened) shutFile(to);
          else onOpen(to);
        }}
        onUp={upTo}
        {...(onAsk ? { onAsk } : {})}
      />
    </>
  );
}
