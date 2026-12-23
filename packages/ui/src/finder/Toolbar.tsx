import { useRef, useState, type ReactElement, type ReactNode } from "react";

import { ChevronLeft, ChevronRight, Chips, ColumnsIcon, FolderPlusIcon, GridIcon, IconButton, ListIcon, MoreIcon, PageBar, PanelIcon, SearchField, SearchIcon, UploadIcon, useCrumbsFolded, type Crumb, type OverflowItem } from "@kos/kit";

import type { FinderView, SortKey } from "./model.js";

/**
 * The bar over the files.
 *
 * On the Files page it is the page's bar (kit PageBar): the history arrows
 * lead, the path is its crumbs ending in the folder, then the view, the
 * search, New folder, the preview's toggle, a ⋯ for the rest and Upload
 * last. Where the kit folds the crumbs away (860 px and under) back, up a
 * level, takes the arrows' place; on a phone the tools are the ⋯'s too.
 *
 * In a panel beside a chat (`PanelBar`) it is the panel's own row: back and
 * forward, where you are, the search behind a button, and one ⋯.
 */

const VIEW_CHOICES: Record<FinderView, [FinderView, ReactNode, string]> = {
  // Named in words a screen reader says, beside the mark: an icon alone left the button nameless.
  list: ["list", <><ListIcon title="" /><span className="sr-only">View as a list</span></>, "View as a list (Cmd+1)"],
  columns: ["columns", <><ColumnsIcon title="" /><span className="sr-only">View as columns</span></>, "View as columns (Cmd+2)"],
  gallery: ["gallery", <><GridIcon title="" /><span className="sr-only">View as a gallery</span></>, "View as a gallery (Cmd+3)"],
};

export const VIEW_WORDS: Record<FinderView, string> = { list: "List", columns: "Columns", gallery: "Gallery" };

export const SORT_CHOICES: { value: SortKey; label: string }[] = [
  { value: "name", label: "Name" },
  { value: "modified", label: "Modified" },
  { value: "size", label: "Size" },
  { value: "kind", label: "Kind" },
];

interface History {
  back?: (() => void) | undefined;
  forward?: (() => void) | undefined;
}

function Arrows({ back, forward }: History): ReactElement {
  return (
    <>
      <IconButton label="Back" disabled={!back} onClick={back}>
        <ChevronLeft size={15} title="" />
      </IconButton>
      <IconButton label="Forward" disabled={!forward} onClick={forward}>
        <ChevronRight size={15} title="" />
      </IconButton>
    </>
  );
}

export interface FilesBarProps extends History {
  title: string;
  crumbs: Crumb[];
  /** A phone: the tools are the ⋯'s. */
  phone: boolean;
  /** Up a level, where the bar draws no crumbs (a phone, a narrow window): its back, in the history arrows' place. Absent at the root. */
  up?: { label: string; onBack: () => void } | undefined;
  /** The views offered, and the one shown; absent where there is nothing to view another way (the trash, a file open). */
  view?: { shown: FinderView; onView: (view: FinderView) => void } | undefined;
  /** Absent where there is nothing to search: the trash, a file open, the places. */
  search?: { value: string; onChange: (q: string) => void; noun: string; onEscape: () => void } | undefined;
  /** Absent where nothing can be made: the trash, Recents. */
  onNewFolder?: (() => void) | undefined;
  onUpload?: (() => void) | undefined;
  uploading: { done: number; total: number } | null;
  /** The preview pane beside the list, shown or not; absent where there is no room for one. */
  preview?: { on: boolean; onToggle: () => void } | undefined;
  menu: OverflowItem[];
}

export function FilesBar(p: FilesBarProps): ReactElement {
  // At the width the kit folds the crumbs away there is no other way up by a pointer: back is up a level, the parents a long press on it.
  const folded = useCrumbsFolded();
  return (
    <PageBar
      className="finder-bar"
      {...(p.phone || folded ? (p.up ? { back: p.up } : {}) : { lead: <span className="finder-nav"><Arrows back={p.back} forward={p.forward} /></span> })}
      crumbs={p.crumbs}
      title={p.title}
      {...(p.search ? { search: p.search } : {})}
      actions={
        // A phone's bar keeps the search and the ⋯, where these are rows.
        !p.phone && (
        <>
          {p.view && (
            <span className="page-bar-wide finder-views">
              <Chips small label="View" options={(["list", "columns", "gallery"] as const).map((v) => VIEW_CHOICES[v])} selected={p.view.shown} onChoose={p.view.onView} />
            </span>
          )}
          {p.onNewFolder && (
            <IconButton className="page-bar-wide" label="New folder" onClick={p.onNewFolder}>
              <FolderPlusIcon />
            </IconButton>
          )}
          {p.preview && (
            <IconButton className="page-bar-wide" label="Preview" aria-pressed={p.preview.on} onClick={p.preview.onToggle}>
              <PanelIcon />
            </IconButton>
          )}
        </>
        )
      }
      menu={p.menu}
      {...(p.onUpload && !p.phone
        ? {
            primary: (
              <button type="button" className="btn btn--primary btn--sm" disabled={p.uploading !== null} onClick={p.onUpload}>
                <UploadIcon size={14} />
                {p.uploading ? `Uploading ${p.uploading.done} of ${p.uploading.total}` : "Upload"}
              </button>
            ),
          }
        : {})}
    />
  );
}

export interface PanelBarProps extends History {
  title: ReactNode;
  searchable: boolean;
  query: string;
  onQuery: (q: string) => void;
  onMore?: ((button: HTMLElement) => void) | undefined;
}

export function PanelBar(p: PanelBarProps): ReactElement {
  const [searchOpen, setSearchOpen] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const searching = searchOpen || p.query !== "";
  return (
    <div className={`finder-toolbar${searching ? " is-searching" : ""}`}>
      <div className="finder-nav">
        <Arrows back={p.back} forward={p.forward} />
        {!searching && (
          <div className="finder-title" role="heading" aria-level={2}>
            {p.title}
          </div>
        )}
      </div>
      <div className="finder-tools">
        {p.searchable && searching && (
          <SearchField
            className="finder-search"
            inputRef={field}
            noun="this folder"
            label="Search this folder and below"
            value={p.query}
            onChange={p.onQuery}
            onBlur={() => setSearchOpen(false)}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === "Escape") {
                e.preventDefault();
                p.onQuery("");
                setSearchOpen(false);
              }
            }}
          />
        )}
        {p.searchable && !searching && (
          <IconButton
            label="Search"
            onClick={() => {
              setSearchOpen(true);
              // The field is drawn once the bar knows it is searching.
              requestAnimationFrame(() => field.current?.focus());
            }}
          >
            <SearchIcon size={15} title="" />
          </IconButton>
        )}
        {p.onMore && (
          <IconButton label="More" onClick={(e) => p.onMore?.(e.currentTarget)}>
            <MoreIcon />
          </IconButton>
        )}
      </div>
    </div>
  );
}
