import { useEffect, useState, type ReactElement } from "react";

import { NotFound, PageBar } from "@kos/kit";

import { api } from "./api.js";
import { isGone } from "./found.js";
import { Finder } from "./finder/Finder.js";
import { useHashParam } from "./hashparams.js";
import { openedFileHref } from "./finder/open.js";
import { parentOf } from "./finder/model.js";
import { previousHash, replaceHash } from "./navhistory.js";
import { hrefFor, parseRoute } from "./routes.js";

/**
 * The workspace, browsed and kept in order.
 *
 * KOS's whole premise is that everything is one folder you own, so being
 * able to see that folder is not a convenience. This is the file manager
 * over the whole workspace: its sidebar, views, Quick Look and trash. The
 * address names a folder, or a file, which opens its folder with the file
 * chosen and looked at; with `?open=1` the file is opened, in the file view.
 */

export interface FilesPageProps {
  path?: string;
  onOpen: (path: string) => void;
  /** Ask KOS about these, in a chat that references them. */
  onAsk?: (paths: string[]) => void;
}

/**
 * The file view shut by its own Back or Escape: the entry before, when it is
 * this folder (or the file chosen in it), so Forward opens the file again;
 * else this entry becomes the folder.
 */
function shutFile(folder: string): void {
  const prev = previousHash();
  const was = prev === undefined ? undefined : parseRoute(prev);
  const at = was?.name === "files" ? (was.path ?? ".") : undefined;
  if (at !== undefined && (at === folder || parentOf(at) === folder)) history.back();
  else replaceHash(hrefFor({ name: "files", ...(folder === "." ? {} : { path: folder }) }));
}

export function FilesPage({ path = ".", onOpen, onAsk }: FilesPageProps): ReactElement {
  /** The address as a folder, and the file in it it names, once known. */
  const [at, setAt] = useState<{ folder: string; focus?: string } | { gone: string } | null>(null);
  /** The line a search found in the file (`?line=` on the address). */
  const [line] = useHashParam("line");
  /** Whether the file the address names is opened (`?open=1`), not only chosen and looked at. */
  const [open] = useHashParam("open");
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
        <PageBar title="Files" />
      </div>
    );
  if ("gone" in at)
    return (
      <>
        <PageBar title="Not found" crumbs={[{ label: "Files", onClick: () => onOpen(".") }]} />
        <NotFound what="file or folder" name={at.gone} back={{ label: "Back to Files", onClick: () => onOpen(".") }} />
      </>
    );
  const shown = Number(line);
  return (
    <>
      {/* The file only while the address still names it: read for an address since left (the file view shut to its folder), it would open Quick Look on the way out. */}
      <Finder
        page
        path={at.folder}
        {...(at.focus && at.focus === path ? (open === "1" ? { opened: at.focus } : { focus: at.focus }) : {})}
        {...(at.focus && Number.isInteger(shown) && shown > 0 ? { focusLine: shown } : {})}
        onNavigate={(to, opening) => {
          if (opening) window.location.hash = openedFileHref(to);
          // The file view put away: back to the folder it was opened over, never a new entry that Back would open it again from.
          else if (open === "1") shutFile(to);
          else onOpen(to);
        }}
        {...(onAsk ? { onAsk } : {})}
      />
    </>
  );
}
