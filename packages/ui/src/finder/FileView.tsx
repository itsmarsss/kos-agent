import { useEffect, useRef, useState, type ReactElement, type ReactNode } from "react";

import { ChevronLeft, IconButton } from "@kos/kit";
import { bytesWords, timeWords } from "@kos/shared";

import { useBackCloses } from "../backcloses.js";
import { FileIcon, previewable } from "../FileIcon.js";
import { FileShown, RawToggle, rawable, useFileContent } from "../FilePreview.js";
import { isOfficePath } from "../OfficeView.js";
import { nameOf } from "./model.js";

/**
 * A file opened: what a double click, Return or Open does to a file that
 * is not an artifact. It takes the folder's place in the window, under the
 * same toolbar, drawn full size for what it is (a document read, code in
 * its colours, an Office file or a PDF in its viewer), until Back or Escape
 * puts the folder back with the file chosen. Quick Look is the glance over
 * the page; this is the file itself.
 */

export interface FileViewProps {
  path: string;
  /** What Back says it goes back to: the folder's name. */
  backTo: string;
  /** Off where the bar over it says the name and has the way back (the Files page): the head keeps the file's facts and verbs alone. */
  named?: boolean;
  onBack: () => void;
  /** The buttons at the right of its head: Quick Look, Download, Show in Finder, Ask KOS. */
  actions?: ReactNode;
  /** A line to show lit: where a search found it. */
  line?: number;
  paused?: boolean;
  /**
   * Back in the browser puts the folder back, as the view's own Back does.
   * Off where the address already says the file is open (the Files page's
   * `?open=1`): Back takes that off, and an entry of its own would make it two.
   */
  backCloses?: boolean;
}

export function FileView({ path, backTo, onBack, actions, line, paused = false, backCloses = false, named = true }: FileViewProps): ReactElement {
  useBackCloses(backCloses, onBack);
  const { file, error } = useFileContent(path, paused);
  const [raw, setRaw] = useState(false);
  useEffect(() => setRaw(false), [path]);
  const frame = useRef<HTMLElement>(null);
  // The keys come here as it opens, so Escape and the arrows answer it rather than the folder that is gone.
  useEffect(() => frame.current?.focus({ preventScroll: true }), [path]);
  const name = nameOf(path);
  const office = isOfficePath(path);
  return (
    <section
      ref={frame}
      className="finder-fileview"
      aria-label={name}
      tabIndex={-1}
      onKeyDown={(e) => {
        if (e.key !== "Escape" || e.defaultPrevented) return;
        e.preventDefault();
        e.stopPropagation();
        onBack();
      }}
    >
      {(named || actions || (file && rawable(file))) && (
        <header className="preview-head finder-fileview-head">
          {named && (
            <>
              <IconButton label={`Back to ${backTo}`} onClick={onBack}>
                <ChevronLeft size={14} title="" />
              </IconButton>
              <FileIcon name={name} kind="file" />
              <span className="preview-name" title={path}>
                {name}
              </span>
            </>
          )}
          {file && (
            <span className="preview-meta">
              {bytesWords(file.size)}
              {file.modifiedAt ? ` · ${timeWords(file.modifiedAt)}` : ""}
            </span>
          )}
          <span className="preview-acts">
            {file && rawable(file) && <RawToggle raw={raw} onChange={setRaw} />}
            {actions}
          </span>
        </header>
      )}
      <div className={`preview-body finder-fileview-body${previewable(path) ? " preview-body--image" : ""}${office && !raw ? " preview-body--office" : ""}`}>
        <FileShown path={path} file={file} error={error} raw={raw} {...(line !== undefined ? { line } : {})} />
      </div>
    </section>
  );
}
