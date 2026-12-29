import { useEffect, useState, type ReactElement, type ReactNode } from "react";

import { DetailPane, Facts, PaneSection, Skeleton, Tag, type OverflowItem, type PaneMode } from "@kos/kit";
import { bytesWords } from "@kos/shared";

import { api, type DirEntry, type FileInfo } from "../api.js";
import { FileIcon, previewable } from "../FileIcon.js";
import { FileShown, isMediaPath, isPdfPath, pdfViewUrl, useFileContent } from "../FilePreview.js";
import { hasThumb, Thumb } from "../FileThumb.js";
import { isOfficePath } from "../OfficeView.js";
import { Signed } from "../signed.js";
import { useDashboardTheme } from "../theme.js";
import { dateWords, kindOf, nameOf } from "./model.js";
import { useArtifactAt, type ArtifactAt } from "./open.js";
import { toneOf } from "./rows.js";

/**
 * One file or folder in the kit's pane (DetailPane): beside the list as its
 * preview, the columns' last column, a sheet for Info where there is no
 * room beside, and on a phone the page a tapped file pushes. Its head says
 * the name, kind, size and when it changed; a file is then drawn in a box
 * of one size (a document read from its top, code in its colours, a
 * picture, a PDF in the browser's viewer from its first page (a same-origin
 * frame, no sandbox: the viewer requires it), an Office file in its viewer,
 * an artifact's capture), lines in its shape while it is read, so choosing
 * the next file moves nothing round it; then its facts, and what can be
 * done to it at the foot.
 */

export function useFileInfo(path: string | null, version?: number): { info: FileInfo | null; error: string | null } {
  const [info, setInfo] = useState<FileInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setInfo(null);
    setError(null);
  }, [path]);
  useEffect(() => {
    if (!path) return undefined;
    let cancelled = false;
    void api
      .fileInfo(path)
      .then((i) => !cancelled && setInfo(i))
      .catch((err: unknown) => !cancelled && setError(err instanceof Error ? err.message : String(err)));
    return () => {
      cancelled = true;
    };
  }, [path, version]);
  return { info, error };
}

/** What a file from outside text says of itself. */
export const OUTSIDE_WORDS = "Came from outside text: KOS wrote or fetched this after reading text you did not write";

/** The facts under the preview: where it is, when it was made and changed, its pixels or pages, a folder's count. */
export function factsOf(info: FileInfo, where: string): { label: string; value: string }[] {
  return [
    { label: "Where", value: where },
    ...(info.items !== undefined ? [{ label: "Items", value: String(info.items) }] : []),
    ...(info.width && info.height ? [{ label: "Dimensions", value: `${info.width} × ${info.height}` }] : []),
    ...(info.pages !== undefined ? [{ label: info.pagesUnit === "slides" ? "Slides" : info.pagesUnit === "sheets" ? "Sheets" : "Pages", value: String(info.pages) }] : []),
    ...(info.kind === "file" && info.size >= 1000 ? [{ label: "Size", value: `${info.size.toLocaleString()} bytes` }] : []),
    { label: "Created", value: dateWords(info.createdAt) },
    { label: "Modified", value: dateWords(info.modifiedAt) },
  ];
}

export interface FilePaneProps {
  /** What it shows: a row of the list, or a folder known only by its path. */
  entry: Pick<DirEntry, "path" | "name" | "kind"> & Partial<Pick<DirEntry, "size" | "modifiedAt">>;
  /** Where it is, in words: "Bakery / menus". */
  where: string;
  mode: PaneMode;
  onClose: () => void;
  /** Where back goes on a phone: the folder's name. */
  backLabel: string;
  primary?: ReactNode;
  actions?: ReactNode;
  menu?: OverflowItem[];
  paused?: boolean;
}

export function FilePane({ entry, where, mode, onClose, backLabel, primary, actions, menu, paused = false }: FilePaneProps): ReactElement {
  const { info, error } = useFileInfo(entry.path, entry.modifiedAt);
  const known = info ?? entry;
  const line = [kindOf({ name: entry.name, kind: known.kind }), known.kind === "file" && known.size !== undefined ? bytesWords(known.size) : "", known.modifiedAt ? dateWords(known.modifiedAt) : ""].filter(Boolean);
  return (
    <DetailPane
      title={entry.name || nameOf(entry.path)}
      mark={
        <span className="list-row-tile" data-tone={toneOf(entry)}>
          <FileIcon name={entry.name} kind={entry.kind} size={18} />
        </span>
      }
      sub={line.join(" · ")}
      {...(info?.outside
        ? {
            pill: (
              <Tag tone="warn" title={OUTSIDE_WORDS}>
                Outside text
              </Tag>
            ),
          }
        : {})}
      mode={mode}
      onClose={onClose}
      backLabel={backLabel}
      {...(primary ? { primary } : {})}
      {...(actions ? { actions } : {})}
      {...(menu ? { menu } : {})}
    >
      {entry.kind === "file" && (
        <div className="finder-peek" role="region" aria-label={`Preview of ${entry.name}`}>
          <PeekArt key={entry.path} entry={{ ...entry, modifiedAt: entry.modifiedAt ?? 0 }} paused={paused} />
        </div>
      )}
      <PaneSection>
        {error && <p className="hint">{error}</p>}
        {info ? (
          <Facts facts={factsOf(info, where)} />
        ) : (
          !error && (
            <div className="finder-facts-loading" aria-hidden="true">
              {[38, 52, 30].map((w, i) => (
                <Skeleton key={i} width={`${w}%`} height={10} />
              ))}
            </div>
          )
        )}
      </PaneSection>
    </DetailPane>
  );
}

type Shown = Pick<DirEntry, "path" | "name" | "kind" | "modifiedAt">;

/** What a kind of file is drawn as in the box, by its name, before anything is read. */
type Drawn = "picture" | "pdf" | "artifact" | "contents";

function drawnAs(entry: Shown): Drawn {
  if (isPdfPath(entry.path)) return "pdf";
  if (/\.html?$/i.test(entry.path)) return "artifact";
  if (hasThumb(entry.name) && !isOfficePath(entry.path)) return "picture";
  return "contents";
}

function PeekArt({ entry, paused }: { entry: Shown; paused: boolean }): ReactElement {
  const drawn = drawnAs(entry);
  const artifact = useArtifactAt(drawn === "artifact" ? entry.path : null);
  if (drawn === "picture") return <Thumb path={entry.path} name={entry.name} edge={512} iconSize={56} version={entry.modifiedAt} />;
  if (drawn === "pdf") return <Signed url={pdfViewUrl(entry.path)} renew={false}>{(src) => <iframe key={src} className="finder-peek-frame" src={`${src}#toolbar=0&navpanes=0&view=FitH`} title={entry.name} tabIndex={-1} />}</Signed>;
  if (drawn === "artifact" && artifact === undefined) return <Skeleton className="finder-peek-skeleton" />;
  if (artifact) return <ArtifactShot artifact={artifact} entry={entry} />;
  return <Contents entry={entry} paused={paused} />;
}

/** A file's contents read and drawn small; a file with none to show (a binary of no kind drawn here) is its kind's mark. */
function Contents({ entry, paused }: { entry: Shown; paused: boolean }): ReactElement {
  const { file, error } = useFileContent(entry.path, paused);
  if (file && file.omitted === "binary" && !previewable(entry.path) && !isOfficePath(entry.path) && !isMediaPath(entry.path)) return <Mark entry={entry} />;
  if (file?.omitted === "too-large") return <Mark entry={entry} />;
  return (
    <div className={`finder-peek-contents${isOfficePath(entry.path) ? " is-office" : ""}`}>
      <FileShown path={entry.path} file={file} error={error} />
    </div>
  );
}

function ArtifactShot({ artifact, entry }: { artifact: ArtifactAt; entry: Shown }): ReactElement {
  const theme = useDashboardTheme();
  if (!artifact.capturedAt) return <Mark entry={entry} />;
  return (
    <Signed url={`/api/artifacts/${encodeURIComponent(artifact.id)}/thumb?theme=${theme}&v=${Math.round(artifact.capturedAt)}`}>
      {(src, again) => <img className="finder-peek-shot" src={src} alt="" onError={again} />}
    </Signed>
  );
}

function Mark({ entry }: { entry: Shown }): ReactElement {
  return (
    <span className="finder-peek-mark">
      <FileIcon name={entry.name} kind={entry.kind} size={64} />
    </span>
  );
}
