import type { ReactElement, ReactNode } from "react";

import { Skeleton, Tag } from "@kos/kit";

import type { DirEntry } from "../api.js";
import { FileIcon, previewable } from "../FileIcon.js";
import { FileShown, isMediaPath, isPdfPath, pdfViewUrl, useFileContent } from "../FilePreview.js";
import { hasThumb, Thumb } from "../FileThumb.js";
import { isOfficePath } from "../OfficeView.js";
import { Signed } from "../signed.js";
import { useDashboardTheme } from "../theme.js";
import { FileFacts, OUTSIDE_WORDS, useFileInfo } from "./FileFacts.js";
import { useArtifactAt, type ArtifactAt } from "./open.js";

/**
 * The chosen thing beside the columns, as Finder's preview column has it:
 * the file itself in a box of one size (a document read from its top, code
 * in its colours, a picture, a PDF in the browser's viewer from its first
 * page (a same-origin frame, no sandbox: the viewer requires it), an
 * Office file in its viewer, an artifact's capture), lines in its shape while it is read, its
 * name, a few facts under it, and what can be done to it. The box never
 * changes size, so choosing the next file moves nothing round it.
 */

export function FilePeek({ entry, rootName, actions, paused = false }: { entry: DirEntry; rootName: string; actions?: ReactNode; paused?: boolean }): ReactElement {
  const facts = useFileInfo(entry.path, entry.modifiedAt);
  return (
    <div className="finder-peek" aria-label={`Preview of ${entry.name}`} role="region">
      <div className="finder-peek-art">
        <PeekArt entry={entry} paused={paused} />
      </div>
      <p className="finder-peek-name" title={entry.path}>
        <span>{entry.name}</span>
        {facts.info?.outside && (
          <Tag tone="warn" title={OUTSIDE_WORDS}>
            Outside text
          </Tag>
        )}
      </p>
      {actions}
      <FileFacts path={entry.path} version={entry.modifiedAt} rootName={rootName} compact art={false} known={facts} />
    </div>
  );
}

/** What a kind of file is drawn as in the box, by its name, before anything is read. */
type Drawn = "folder" | "picture" | "pdf" | "artifact" | "contents";

function drawnAs(entry: DirEntry): Drawn {
  if (entry.kind === "dir") return "folder";
  if (isPdfPath(entry.path)) return "pdf";
  if (/\.html?$/i.test(entry.path)) return "artifact";
  if (hasThumb(entry.name) && !isOfficePath(entry.path)) return "picture";
  return "contents";
}

function PeekArt({ entry, paused }: { entry: DirEntry; paused: boolean }): ReactElement {
  const drawn = drawnAs(entry);
  const artifact = useArtifactAt(drawn === "artifact" ? entry.path : null);
  if (drawn === "folder") return <Mark entry={entry} />;
  if (drawn === "picture") return <Thumb path={entry.path} name={entry.name} edge={512} iconSize={56} version={entry.modifiedAt} />;
  if (drawn === "pdf") return <Signed url={pdfViewUrl(entry.path)} renew={false}>{(src) => <iframe className="finder-peek-frame" src={`${src}#toolbar=0&navpanes=0&view=FitH`} title={entry.name} tabIndex={-1} />}</Signed>;
  if (drawn === "artifact" && artifact === undefined) return <Skeleton className="finder-peek-skeleton" />;
  if (artifact) return <ArtifactShot artifact={artifact} entry={entry} />;
  return <Contents entry={entry} paused={paused} />;
}

/** A file's contents read and drawn small; a file with none to show (a binary of no kind drawn here) is its kind's mark. */
function Contents({ entry, paused }: { entry: DirEntry; paused: boolean }): ReactElement {
  const { file, error } = useFileContent(entry.path, paused);
  if (file && file.omitted === "binary" && !previewable(entry.path) && !isOfficePath(entry.path) && !isMediaPath(entry.path)) return <Mark entry={entry} />;
  if (file?.omitted === "too-large") return <Mark entry={entry} />;
  return (
    <div className={`finder-peek-contents${isOfficePath(entry.path) ? " is-office" : ""}`}>
      <FileShown path={entry.path} file={file} error={error} />
    </div>
  );
}

function ArtifactShot({ artifact, entry }: { artifact: ArtifactAt; entry: DirEntry }): ReactElement {
  const theme = useDashboardTheme();
  if (!artifact.capturedAt) return <Mark entry={entry} />;
  return (
    <Signed url={`/api/artifacts/${encodeURIComponent(artifact.id)}/thumb?theme=${theme}&v=${Math.round(artifact.capturedAt)}`}>
      {(src, again) => <img className="finder-peek-shot" src={src} alt="" onError={again} />}
    </Signed>
  );
}

function Mark({ entry }: { entry: DirEntry }): ReactElement {
  return (
    <span className="finder-peek-mark">
      <FileIcon name={entry.name} kind={entry.kind} size={64} />
    </span>
  );
}
