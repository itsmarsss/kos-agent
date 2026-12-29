import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent, type MouseEvent, type ReactElement, type ReactNode } from "react";

import { BulkBar, DownloadIcon, EmptyState, FilterBar, IconButton, ListLayout, type MenuAbout, MoreIcon, PaneSheet, toast, useChoice, useListKeys, useOverlayScroll, usePaneMode, type ChipOption, type OverflowItem } from "@kos/kit";

import { api, type Attachment, type DirEntry, type FileSearch, type Project } from "../api.js";
import { useBackCloses } from "../backcloses.js";
import { FileIcon } from "../FileIcon.js";
import { FilePreview } from "../FilePreview.js";
import { hrefFor } from "../routes.js";
import { isCoarse } from "../touch.js";
import { ColumnsView, type Column } from "./ColumnsView.js";
import { FilePane } from "./FilePane.js";
import { FileView } from "./FileView.js";
import { GalleryView } from "./GalleryView.js";
import { FILES_LAYOUT, PANEL_LAYOUT } from "./columns.js";
import { ListView, type ListRow } from "./ListView.js";
import { FinderMenu, type MenuItem } from "./Menu.js";
import { freeName, namedTrail, nameOf, parentOf, rememberView, sortBy, sortEntries, stepFrom, topmost, trail, typeSelect, viewFor, within, type FinderView, type Sort, type SortKey } from "./model.js";
import { MoveDialog } from "./MoveDialog.js";
import { NewFolderDialog } from "./NewFolderDialog.js";
import { useFinderOps } from "./ops.js";
import { artifactIndex, mayBeArtifact, openWay, useHostFinder } from "./open.js";
import { Crumbs, pathWords, type Crumb } from "./Crumbs.js";
import { placeGroups, PlacesRows, PlacesSide, samePlace, type Place } from "./Places.js";
import { reveal } from "./reveal.js";
import type { RowHandlers } from "./rows.js";
import { FilesBar, PanelBar, SORT_CHOICES, VIEW_WORDS } from "./Toolbar.js";
import { TrashView } from "./TrashView.js";
import { useFolders } from "./useFolders.js";
import { goTo } from "../navhistory.js";

/**
 * The workspace's files as a calm explorer on the dashboard's one list kit
 * (docs/components.md, Lists): places at the left, a folder as the kit's
 * rows (a list, columns or a gallery of cards), the chosen file in the
 * preview pane, Quick Look on Space, the bulk bar for what is chosen, and
 * the trash. The Files page shows it over the whole workspace; a project's
 * page shows it over the project's folder, without the places, in a narrow
 * column. On a phone the Files page drills in: the places are its root, a
 * folder is pushed, a file is the pane as a page. Every change goes
 * through the server's jailed routes.
 *
 * A press points at one thing (the pane follows), Space glances (Quick
 * Look), a double press or Return opens where the thing lives (open.ts): a
 * folder is gone into, an artifact opens on its page, a file in the file
 * view (FileView) in the folder's place, or, from a panel, on the Files
 * page. A finger's tap goes into a folder and pushes a file's page.
 */

export interface FinderProps {
  /** The folder it is kept inside: "." for the workspace, a project's folder. */
  root?: string;
  rootName?: string;
  /** The folder to show; a change from outside (the address) goes there. On the Files page, none is the root: on a phone, the places. */
  path?: string;
  /** A file to choose and look at on arrival. */
  focus?: string;
  /** The line of `focus` or `opened` to show lit: where a search found it. */
  focusLine?: number;
  /** A file to show opened, in the file view, on arrival: the address's `?open=1`. */
  opened?: string;
  /** Told of each folder it goes to (null: a phone's places), for the address, and of each file opened (`open`) and put away again. */
  onNavigate?: (path: string | null, open?: boolean) => void;
  /** A phone's back, up a level: the address goes back rather than on. Absent, it is told as any move is. */
  onUp?: (path: string | null) => void;
  /** Opens a file somewhere other than here: a panel sends it to the Files page. Absent, it opens in this Finder's file view. */
  onOpenFile?: (path: string) => void;
  sidebar?: boolean;
  /** How a file gets in; the workspace's upload route when absent. */
  upload?: (file: Attachment, dir: string) => Promise<unknown>;
  /** Ask KOS about these, in a chat with them referenced. */
  onAsk?: (paths: string[]) => void;
  onOpenInFiles?: (path: string) => void;
  /** Something changed that the rest of the dashboard lists too. */
  onChanged?: () => void;
  /** Off screen: nothing is read until it is back. */
  paused?: boolean;
  /** The Files page's own: its toolbar is the page's bar. */
  page?: boolean;
}

/** The type a dragged row carries: workspace paths, so a drop from the desktop is not mistaken for one. */
const DRAG_TYPE = "application/x-kos-paths";
const SORT_KEY = "kos.finder.sort";
/** Whether KOS's own files (kos.sqlite, profile.json) are listed: hidden unless the owner asks, remembered per browser. */
const OWN_KEY = "kos.finder.showOwn";
/** Whether the preview pane is beside the list: shown unless the owner puts it away, remembered per browser. */
const PREVIEW_KEY = "kos.finder.preview";
/** At this width and under the finder is one column: no places beside it, no columns view, no pane beside. */
const NARROW_PX = 640;
/** How long a pause in typing a name before the next letter starts another. */
const TYPE_RESET_MS = 900;

function readFlag(key: string, fallback: boolean): boolean {
  try {
    const kept = localStorage.getItem(key);
    return kept === null ? fallback : kept === "1";
  } catch {
    return fallback;
  }
}

function keepFlag(key: string, on: boolean): void {
  try {
    localStorage.setItem(key, on ? "1" : "0");
  } catch {
    // For this visit only.
  }
}

function readSort(): Sort {
  try {
    const s = JSON.parse(localStorage.getItem(SORT_KEY) ?? "null") as Sort | null;
    if (s && ["name", "modified", "size", "kind"].includes(s.key)) return { key: s.key, desc: !!s.desc };
  } catch {
    // A default is fine.
  }
  return { key: "name", desc: false };
}

const SEARCH_IN: readonly ChipOption<"names" | "contents">[] = [
  ["names", "Names"],
  ["contents", "Contents", "Search inside text files too"],
];
const SORT_CHIPS: readonly ChipOption<SortKey>[] = SORT_CHOICES.map((c) => [c.value, c.label] as const);

const narrowWindow = (): boolean => typeof window.matchMedia === "function" && window.matchMedia(`(max-width: ${NARROW_PX}px)`).matches;

const carriesPaths = (e: DragEvent): boolean => Array.from(e.dataTransfer.types).includes(DRAG_TYPE);

/**
 * The drag this page started, by a token it made: a drop carrying our type
 * from anywhere else (another site's page, a crafted drag) names paths this
 * page never chose, and moves nothing.
 */
let dragging: string | null = null;

/** The paths a drop carries, only when they are this page's own drag. */
function droppedPaths(e: DragEvent): string[] | undefined {
  try {
    const got = JSON.parse(e.dataTransfer.getData(DRAG_TYPE)) as { token?: unknown; paths?: unknown };
    if (!dragging || got.token !== dragging || !Array.isArray(got.paths) || !got.paths.every((p) => typeof p === "string")) return undefined;
    return got.paths as string[];
  } catch {
    return undefined;
  }
}
const carriesFiles = (e: DragEvent): boolean => Array.from(e.dataTransfer.types).includes("Files");

/** The row a pointer's event is on, by the path the kit's row carries. */
const rowAt = (target: EventTarget | null): string | undefined => (target instanceof Element ? target.closest<HTMLElement>("[data-row-id]")?.dataset.rowId : undefined);

export function Finder({ root = ".", rootName = "Workspace", path, focus, focusLine, opened: openedAt, onNavigate, onUp, onOpenFile, sidebar = true, upload, onAsk, onOpenInFiles, onChanged, paused = false, page = false }: FinderProps): ReactElement {
  const frame = useRef<HTMLDivElement>(null);
  const main = useRef<HTMLDivElement>(null);
  const mainScroll = useOverlayScroll(main);
  const [narrow, setNarrow] = useState(() => page && narrowWindow());
  useEffect(() => {
    const el = frame.current;
    if (!el || typeof ResizeObserver === "undefined") return undefined;
    const seen = new ResizeObserver(([r]) => setNarrow((r?.contentRect.width ?? 1000) <= NARROW_PX));
    seen.observe(el);
    return () => seen.disconnect();
  }, []);
  /** The Files page on a phone: it drills in from its places, and the page scrolls, not a box inside it. */
  const phone = page && narrow;

  const [history, setHistory] = useState<{ list: Place[]; at: number }>(() => ({ list: [phone && path === undefined ? { kind: "places" } : { kind: "folder", path: path && within(path, root) ? path : root }], at: 0 }));
  const place = history.list[history.at]!;
  const folder = place.kind === "folder" ? place.path : root;
  const inFolder = place.kind === "folder";

  const [chosenView, setChosenView] = useState<FinderView>(() => viewFor(folder, "list"));
  useEffect(() => setChosenView(viewFor(folder, "list")), [folder]);
  const view: FinderView = narrow && chosenView === "columns" ? "list" : chosenView;
  const [sort, setSortState] = useState<Sort>(readSort);
  const [showOwn, setShowOwnState] = useState(() => readFlag(OWN_KEY, false));
  const setShowOwn = (on: boolean): void => {
    setShowOwnState(on);
    keepFlag(OWN_KEY, on);
  };
  const [previewOn, setPreviewOnState] = useState(() => readFlag(PREVIEW_KEY, true));
  const setPreviewOn = (on: boolean): void => {
    setPreviewOnState(on);
    keepFlag(PREVIEW_KEY, on);
  };
  const setSort = (s: Sort): void => {
    setSortState(s);
    try {
      localStorage.setItem(SORT_KEY, JSON.stringify(s));
    } catch {
      // For this visit only.
    }
  };

  /** The one row pointed at: the pane follows it, and the keys go on from it. What is chosen for a verb is the kit's (`choice`, below). */
  const [leadPath, setLead] = useState<string | null>(null);
  /** Asked to Select (a phone's ⋯): rows choose on a tap until the choice is cleared. */
  const [selecting, setSelecting] = useState(false);
  /** The row the focus is on while nothing is pointed at: where the keys go on from. */
  const [focused, setFocused] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const [editing, setEditingAt] = useState<string | null>(null);
  const newName = useRef<string | null>(null);
  const setEditing = (at: string | null): void => {
    newName.current = null;
    setEditingAt(at);
  };
  const [looking, setLooking] = useState(false);
  /** The file open in the file view, in the folder's place. */
  const [opened, setOpened] = useState<string | null>(null);
  const hostFinder = useHostFinder();
  /** What the pane shows over the list, asked for: Info, or the file a finger tapped. */
  const [info, setInfo] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ at: { x: number; y: number }; items: MenuItem[]; label: string; about: MenuAbout } | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [dragged, setDragged] = useState<ReadonlySet<string>>(new Set());
  const [moving, setMoving] = useState<string[] | null>(null);
  const [query, setQuery] = useState("");
  const [contents, setContents] = useState(false);
  const [found, setFound] = useState<FileSearch | null>(null);
  const [recents, setRecents] = useState<DirEntry[] | null>(null);
  const [projects, setProjects] = useState<Project[]>([]);
  const [trashTick, setTrashTick] = useState(0);
  const [trashCount, setTrashCount] = useState(0);
  /** In columns, the chosen folder whose contents show in the next column. */
  const [leadDir, setLeadDir] = useState<string | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  /** What to point at on arriving somewhere: the folder just come up out of. */
  const arriving = useRef<string | null>(null);
  /** Whether the last press was a finger's: a tap goes in, where a click points. */
  const finger = useRef(false);
  /** Whether the press being answered was made with Cmd or Ctrl held: the kit's row tells a tick of its box and such a press apart no other way. */
  const withCmd = useRef(false);
  /** Whether the focus is in here: a panel's keys are its own only then. */
  const [focusIn, setFocusIn] = useState(false);

  // Somewhere else is a fresh start: nothing open in place, no search, and nothing pointed at but what was come out of.
  useEffect(() => {
    point(arriving.current);
    arriving.current = null;
    setFocused(null);
    setExpanded(new Set());
    setEditing(null);
    setInfo(null);
    setQuery("");
    setFound(null);
  }, [place]);

  // The address moved (back in the browser, a link): go there too. On a phone the Files page's root is its places.
  useEffect(() => {
    if (path === undefined) {
      if (!page) return;
      if (phone ? place.kind !== "places" : !(inFolder && folder === root)) show(phone ? { kind: "places" } : { kind: "folder", path: root });
      return;
    }
    if (!within(path, root) || (inFolder && place.path === path)) return;
    show({ kind: "folder", path });
    // Only a change of the address or of the layout is followed, not every render.
  }, [path, phone]);

  // A file the address names opened (or no longer does): the file view follows it.
  useEffect(() => {
    if (openedAt && within(openedAt, root)) {
      setOpened(openedAt);
      point(openedAt);
      // Opened by the address (a search's Return), Quick Look is not left up over it.
      setLooking(false);
    } else setOpened(null);
  }, [openedAt, root]);

  // A file asked for by the address: pointed at, and looked at, once its folder is the one shown.
  useEffect(() => {
    if (!focus || place.kind !== "folder" || parentOf(focus) !== place.path) return;
    point(focus);
    setLooking(true);
  }, [focus, place]);

  /** There, without telling the address: it is where the address already is. */
  const show = (next: Place): void => {
    setHistory((h) => (samePlace(h.list[h.at]!, next) ? h : { list: [...h.list.slice(0, h.at + 1), next], at: h.at + 1 }));
    setLooking(false);
    setOpened(null);
  };
  const tell = (next: Place, up = false): void => {
    if (next.kind !== "folder" && next.kind !== "places") return;
    const to = next.kind === "folder" ? next.path : null;
    if (up && onUp) onUp(to);
    else onNavigate?.(to);
  };
  const go = (next: Place, up = false): void => {
    show(next);
    tell(next, up);
  };
  const step = (by: number): (() => void) | undefined => {
    const at = history.at + by;
    if (at < 0 || at >= history.list.length) return undefined;
    return () => {
      setHistory((h) => ({ ...h, at }));
      tell(history.list[at]!);
    };
  };

  /* What is on screen, folder by folder. */

  const columnDirs = useMemo(() => {
    if (view !== "columns" || !inFolder) return [folder];
    const lead = leadPath && within(leadPath, folder) && leadPath !== folder ? leadPath : null;
    if (!lead) return [folder];
    return trail(parentOf(lead), folder, "").map((s) => s.path);
  }, [view, inFolder, folder, leadPath]);

  const visible = useMemo(() => {
    const dirs = inFolder ? (view === "list" ? [folder, ...[...expanded].filter((d) => within(d, folder))] : view === "columns" ? [...columnDirs, ...(leadDir ? [leadDir] : [])] : [folder]) : [];
    // The places name the workspace's top folders and each blob's.
    if (sidebar) dirs.push(".", "blobs");
    return [...new Set(dirs)];
  }, [inFolder, view, folder, expanded, columnDirs, leadDir, sidebar]);
  const folders = useFolders(visible, paused);
  const entriesOf = (dir: string): DirEntry[] | undefined => {
    const got = folders.get(dir).entries;
    return got ? sortEntries(got.filter((e) => !e.name.startsWith(".") && (showOwn || !e.reserved)), sort) : undefined;
  };

  // The lead's own entry, when it is a folder in columns: its column shows next.
  const leadEntryDir = view === "columns" && leadPath ? folders.get(parentOf(leadPath)).entries?.find((e) => e.path === leadPath && e.kind === "dir") : undefined;
  const columns: Column[] = [...columnDirs, ...(leadEntryDir ? [leadEntryDir.path] : [])].map((dir, i, all) => {
    const state = folders.get(dir);
    const entries = entriesOf(dir);
    return { path: dir, entries, ...(state.error ? { error: state.error } : {}), chosen: all[i + 1] ?? null };
  });
  useEffect(() => setLeadDir(leadEntryDir?.path ?? null), [leadEntryDir?.path]);

  // Recents and the projects, read when wanted.
  useEffect(() => {
    if (place.kind !== "recents" || paused) return;
    void api.recentFiles().then((r) => setRecents(r.entries)).catch(() => setRecents([]));
  }, [place.kind, paused]);
  useEffect(() => {
    if (!sidebar) return;
    void api.projects().then((p) => setProjects(p.filter((x) => x.status !== "archived"))).catch(() => setProjects([]));
  }, [sidebar]);

  // A search runs a moment after the typing stops, over this folder and below.
  useEffect(() => {
    const q = query.trim();
    if (!q) {
      setFound(null);
      return undefined;
    }
    const ask = new AbortController();
    const t = setTimeout(() => {
      void api
        .searchFiles(inFolder ? folder : root, q, contents, ask.signal)
        .then((r) => !ask.signal.aborted && setFound(r))
        .catch(() => !ask.signal.aborted && setFound({ entries: [], truncated: false }));
    }, 220);
    return () => {
      ask.abort();
      clearTimeout(t);
    };
  }, [query, contents, folder, inFolder, root]);

  /** A folder's way from the root, as the bar names it: on the Files page the root is Files, and a project goes by its name. */
  const wayTo = (dir: string): { path: string; name: string }[] => namedTrail(dir, root, page ? "Files" : rootName, projects);
  /** Where something is, in words: "Bakery / menus". */
  const whereWords = (dir: string): string => {
    const steps = wayTo(dir);
    return pathWords((steps.length > 1 ? steps.slice(1) : steps).map((s) => s.name));
  };
  /** The folder a search's or Recents' row is in. */
  const whereOf = (at: string): { name: string; path: string } => ({ name: wayTo(parentOf(at)).at(-1)!.name, path: whereWords(parentOf(at)) });
  const treeOf = (dir: string): ListRow[] =>
    (entriesOf(dir) ?? []).map((entry) => {
      if (entry.kind !== "dir" || !expanded.has(entry.path)) return { entry };
      return entriesOf(entry.path) ? { entry, children: treeOf(entry.path) } : { entry, reading: true };
    });
  /** The rows as drawn: a folder's, each open folder's under it; a search's; Recents'. */
  const listRows: ListRow[] = found
    ? sortEntries(found.entries, sort).map((e) => ({ entry: e, where: whereOf(e.path), ...(e.text ? { match: `Line ${e.line}: ${e.text}` } : {}) }))
    : place.kind === "recents"
      ? (recents ?? []).map((e) => ({ entry: e, where: whereOf(e.path) }))
      : inFolder
        ? treeOf(folder)
        : [];
  const flat = (rows: ListRow[]): DirEntry[] => rows.flatMap((r) => [r.entry, ...flat(r.children ?? [])]);
  const listed = inFolder && !found;
  const leadColumn = view === "columns" && listed ? columns.find((c) => leadPath && c.entries?.some((e) => e.path === leadPath)) ?? columns[0] : undefined;
  /** What the keys move through, in the order drawn. */
  const ordered: DirEntry[] = view === "columns" && listed ? (leadColumn?.entries ?? []) : view === "gallery" && listed ? (entriesOf(folder) ?? []) : flat(listRows);
  const order = ordered.map((e) => e.path);
  const byPath = new Map<string, DirEntry>();
  for (const e of flat(listRows)) byPath.set(e.path, e);
  for (const c of columns) for (const e of c.entries ?? []) byPath.set(e.path, e);
  /**
   * What is chosen for a verb, by the kit: always among the rows drawn, in
   * every column. A fold shut, a search narrowed, KOS's own files hidden or
   * another place gone to lets go of what is no longer shown, so the bar's
   * count and what its verbs act on are one set.
   */
  const drawn = view === "columns" && listed ? columns.flatMap((c) => (c.entries ?? []).map((e) => e.path)) : order;
  // KOS's own files are never among them: no verb may change one, so none can be ticked, by its box, a run or Cmd+A, and the count is what the verbs will act on.
  const tickable = drawn.filter((p) => !byPath.get(p)?.reserved);
  const tickableKey = tickable.join("\n");
  const choice = useChoice(useMemo(() => tickable, [tickableKey]));
  /** The row pointed at, while it is drawn. */
  const lead = leadPath ? byPath.get(leadPath) : undefined;
  const choosing = selecting || choice.chosen.size > 0;
  /** What a verb acts on: the rows chosen, in the order drawn; with none chosen, the one pointed at. */
  const held: DirEntry[] = choice.chosen.size > 0 ? drawn.filter((p) => choice.chosen.has(p)).map((p) => byPath.get(p)!) : lead ? [lead] : [];
  const heldPaths = held.map((e) => e.path);
  /** Where a Shift pick runs from: the row pointed at or picked last. */
  const pickedAt = useRef<string | null>(null);
  /** Points at one row (or none): whatever was chosen is let go. */
  const point = (at: string | null): void => {
    choice.clear();
    setSelecting(false);
    setLead(at);
    pickedAt.current = at;
  };
  const files = ordered.filter((e) => e.kind === "file").map((e) => e.path);
  /** Where a new folder or an upload goes: the folder shown, or in columns the deepest one open. */
  const here = view === "columns" && inFolder ? (leadEntryDir?.path ?? columnDirs[columnDirs.length - 1] ?? folder) : folder;

  /** The focus on a row, kept in view by its own scroller alone; on the list itself when the row is not drawn. */
  const focusRow = (id: string | null): void => {
    const box = main.current;
    const row = id === null ? undefined : [...(box?.querySelectorAll<HTMLElement>("[data-row-id]") ?? [])].find((el) => el.dataset.rowId === id);
    const press = row?.querySelector<HTMLElement>("[data-row-main]");
    if (row) reveal(row);
    (press ?? box)?.focus({ preventScroll: true });
  };
  // The lead keeps the focus as the keys move it, while the focus is the list's to give.
  useEffect(() => {
    if (!leadPath || editing) return;
    const at = document.activeElement;
    if (at && at !== document.body && !main.current?.contains(at)) return;
    if (at instanceof HTMLElement && at.closest("input, textarea")) return;
    if (at === document.body && !page) return;
    focusRow(leadPath);
  }, [leadPath]);

  const ops = useFinderOps({
    onChanged: () => {
      folders.reload();
      setTrashTick((t) => t + 1);
      if (place.kind === "recents") void api.recentFiles().then((r) => setRecents(r.entries));
      onChanged?.();
    },
    ...(upload ? { send: upload } : {}),
  });

  /* Doing things to what is chosen. */

  const clearChoice = (): void => point(null);
  /** The name the new-folder dialog offers, while it is open: at the workspace's top level a folder is named before it is made. */
  const [naming, setNaming] = useState<string | null>(null);
  const startNewFolder = async (): Promise<void> => {
    const name = freeName((entriesOf(here) ?? []).map((e) => e.name), "untitled folder");
    if (here === ".") {
      setNaming(name);
      return;
    }
    const made = await ops.newFolder(here, name);
    if (made) {
      if (view === "list" && here !== folder) setExpanded((x) => new Set(x).add(here));
      point(made);
      setEditing(made);
    }
  };
  /**
   * Of these, what a verb may change: never KOS's own files, never a path
   * that is not drawn (so its kind is not known), and a folder alone when
   * what it holds is among them.
   */
  const changeable = (paths: string[]): string[] => topmost(paths.filter((p) => byPath.has(p) && !byPath.get(p)!.reserved));
  /** Copies of these, beside them; one copy is pointed at once made, so the next key acts on the copy. */
  const duplicate = (paths: string[]): void => {
    void ops.duplicate(paths).then((made) => point(made.length === 1 ? made[0]! : null));
  };
  const trashChosen = (given = heldPaths): void => {
    const paths = changeable(given);
    if (!paths.length) return;
    setLooking(false);
    setInfo(null);
    void ops.trash(paths).then(clearChoice);
  };
  const rename = (at: string): void => {
    setLooking(false);
    setInfo(null);
    point(at);
    setEditing(at);
  };
  /** The folder a file was opened over, and where it was scrolled: the list comes back there, by Back or by the file view's own. */
  const openedOver = useRef<{ folder: string; top: number } | null>(null);
  useLayoutEffect(() => {
    const was = openedOver.current;
    if (opened || !was) return;
    openedOver.current = null;
    if (was.folder === folder && main.current) main.current.scrollTop = was.top;
  }, [opened, folder]);
  /** Opens it where it lives (open.ts): into a folder, an artifact on its page, any other file in the file view. */
  const openEntry = (entry: DirEntry): void => {
    // KOS's own files are listed and looked at, never opened.
    if (entry.reserved) return;
    if (entry.kind === "dir") {
      go({ kind: "folder", path: entry.path });
      return;
    }
    point(entry.path);
    /*
     * Where it goes is decided before anything moves: Quick Look is put
     * away in the same step that sets the new address, never a fetch
     * earlier, so nothing that closes it (a Back of its own) can land
     * after the address it opened to. Only an HTML file waits, for the
     * artifacts' paths; Quick Look stays up while it does.
     */
    const decide = (artifactAt: (path: string) => string | undefined): void => {
      const way = openWay(entry, artifactAt);
      setLooking(false);
      setInfo(null);
      if (way.to === "artifact") goTo(hrefFor({ name: "artifacts", id: way.id }));
      else if (onOpenFile) onOpenFile(entry.path);
      else {
        openedOver.current = { folder, top: main.current?.scrollTop ?? 0 };
        setOpened(entry.path);
        onNavigate?.(entry.path, true);
      }
    };
    if (mayBeArtifact(entry.path)) void artifactIndex().then((all) => decide((p) => all.get(p)?.id));
    else decide(() => undefined);
  };
  /** The file view put away: the folder back, the file pointed at in it. */
  const closeFile = (): void => {
    const file = opened;
    if (!file) return;
    setOpened(null);
    const dir = parentOf(file);
    if (inFolder && dir === folder) {
      point(file);
      onNavigate?.(folder);
    } else {
      arriving.current = file;
      go({ kind: "folder", path: dir });
    }
  };
  // The keys back on the list once the file view is put away.
  const wasOpen = useRef(false);
  useEffect(() => {
    if (wasOpen.current && !opened) focusRow(leadPath);
    wasOpen.current = opened !== null;
  }, [opened]);
  const glance = (entry: DirEntry): void => {
    point(entry.path);
    setInfo(null);
    setLooking(true);
  };
  /** Show in Finder: the host Mac's own, asked of it; it runs nothing. Never offered for KOS's own files, which the host refuses. */
  const showInFinder = (at: string): void => {
    void api.revealFile(at).catch((err: unknown) => toast.error(err));
  };
  const revealable = (entry: Pick<DirEntry, "reserved"> | undefined): boolean => hostFinder && !!entry && !entry.reserved;

  /* The pane: beside the list as its preview, or over it when asked. */

  const paneMode = usePaneMode();
  /** One thing pointed at, not chosen for a verb. */
  const pointed = choosing ? undefined : lead;
  /** Room for the pane beside the files: the columns' last column always; the list's and gallery's on a wide window, unless put away. */
  const besideRoom = !narrow && !opened && place.kind !== "trash" && (view === "columns" && listed ? true : page && paneMode === "beside" && previewOn);
  const beside = besideRoom && pointed && !(view === "columns" && listed && pointed.kind === "dir") ? pointed : undefined;
  const infoEntry: Pick<DirEntry, "path" | "name" | "kind"> | undefined = info === null ? undefined : (byPath.get(info) ?? { path: info, name: info === root ? rootName : nameOf(info), kind: "dir" });
  // As on every list page, a window crossing the pane's width takes the pane with it: the preview is Info over the list, and Info of the row pointed at its preview. While a name is typed in the list the preview only goes: Info would take the focus from it.
  const [paneWas, setPaneWas] = useState({ mode: paneMode, shown: beside?.path });
  if (paneWas.mode !== paneMode || paneWas.shown !== beside?.path) {
    setPaneWas({ mode: paneMode, shown: beside?.path });
    if (paneWas.mode === "beside" && paneMode === "sheet" && paneWas.shown && view !== "columns" && info === null && !editing) setInfo(paneWas.shown);
    if (beside && info === beside.path) setInfo(null);
  }
  const closeInfo = (): void => {
    const was = info;
    setInfo(null);
    if (was !== null) requestAnimationFrame(() => focusRow(was));
  };
  useBackCloses(info !== null, closeInfo);
  // A phone's Recents and Trash have no address of their own: an entry over the places', so Back shuts that one layer.
  const layered = phone && (place.kind === "recents" || place.kind === "trash");
  useBackCloses(layered, () => show({ kind: "places" }));
  /** Info: beside the list where the preview is, else the pane over it. */
  const showInfo = (at: string): void => {
    if (besideRoom && byPath.has(at) && !(view === "columns" && byPath.get(at)?.kind === "dir")) point(at);
    else setInfo(at);
  };

  const itemsFor = (entries: DirEntry[], inPane = false): MenuItem[] => {
    const paths = entries.map((e) => e.path);
    const one = entries.length === 1 ? entries[0] : undefined;
    const filesChosen = entries.filter((e) => e.kind === "file");
    const items: MenuItem[] = [];
    if (one && !one.reserved && !inPane) items.push({ label: "Open", act: () => openEntry(one), keys: "↩" });
    if (one?.kind === "file") items.push({ label: "Quick Look", act: () => glance(one), keys: "Space" });
    if (!inPane) items.push({ label: "Get Info", act: () => one && showInfo(one.path), keys: "⌘I", disabled: !one });
    // KOS's own files are looked at, never changed: no rename, duplicate, move or trash.
    const kept = entries.some((e) => e.reserved);
    if (!kept) {
      items.push({ label: "Rename", act: () => one && rename(one.path), divided: true, disabled: !one, keys: "F2" });
      items.push({ label: "Duplicate", act: () => duplicate(paths), keys: "⌘D" });
      // The same set the bar's Move takes: a folder alone when what it holds is chosen with it.
      items.push({ label: "Move to…", act: () => setMoving(changeable(paths)) });
    }
    if (filesChosen.length) items.push({ label: filesChosen.length > 1 ? `Download ${filesChosen.length} files` : "Download", act: () => ops.download(filesChosen.map((e) => e.path)) });
    items.push({ label: paths.length > 1 ? "Copy paths" : "Copy path", act: () => ops.copyPath(paths) });
    if (one && revealable(one)) items.push({ label: "Show in Finder", act: () => showInFinder(one.path), divided: true });
    if (onAsk) items.push({ label: "Ask KOS about this", act: () => onAsk(paths), divided: true });
    if (onOpenInFiles && one) items.push({ label: "Show in Files", act: () => onOpenInFiles(one.path), ...(onAsk ? {} : { divided: true }) });
    if (!kept) items.push({ label: "Move to trash", act: () => trashChosen(paths), danger: true, divided: true, keys: "⌘⌫" });
    // Said rather than left out: a menu with no Rename or Trash looked broken.
    else items.push({ label: "KOS's own file: it can't be renamed, moved or trashed", act: () => undefined, disabled: true, divided: true });
    return items;
  };
  /** This folder holds KOS's own files (the workspace's root does), so the toggle that shows them is offered. */
  const holdsOwn = (folders.get(folder).entries ?? []).some((e) => e.reserved);
  const ownItem = (): MenuItem[] => (holdsOwn ? [{ label: "Show KOS's files", act: () => setShowOwn(!showOwn), checked: showOwn, toggle: true, divided: true }] : []);
  const folderItems = (): MenuItem[] => [
    { label: "New Folder", act: () => void startNewFolder(), keys: "⇧⌘N" },
    { label: "Upload Files…", act: () => picker.current?.click() },
    { label: "Get Info", act: () => showInfo(here), divided: true },
    { label: "Copy path", act: () => ops.copyPath([here]) },
    ...(onAsk ? [{ label: "Ask KOS about this folder", act: () => onAsk([here]), divided: true }] : []),
    // A panel's way to the Files page from the folder it is in, not only from its root (the head's Open in Files).
    ...(onOpenInFiles ? [{ label: "Open in Files", act: () => onOpenInFiles(here), ...(onAsk ? {} : { divided: true }) }] : []),
    ...ownItem(),
  ];
  const pickView = (v: FinderView): void => {
    setChosenView(v);
    rememberView(folder, v);
  };
  const viewItems = (): MenuItem[] => (listed ? (narrow ? (["list", "gallery"] as const) : (["list", "columns", "gallery"] as const)).map((v) => ({ label: VIEW_WORDS[v], act: () => pickView(v), checked: view === v })) : []);
  const sortItems = (): MenuItem[] => SORT_CHOICES.map((c) => ({ label: `Sort by ${c.label}`, act: () => setSort(sortBy(sort, c.value)), checked: sort.key === c.value, keys: sort.key === c.value ? (sort.desc ? "↓" : "↑") : "" }));
  const divide = (items: MenuItem[]): MenuItem[] => items.map((item, i) => (i === 0 ? { ...item, divided: true } : item));
  /** A panel's one menu: how it is shown and sorted, then what can be done to what is chosen, or here. */
  const moreItems = (): MenuItem[] => [...viewItems(), ...divide(sortItems()), ...divide(held.length ? itemsFor(held) : inFolder ? folderItems() : [])];
  type Called = { label: string; about: MenuAbout };
  /** What a menu is called: by the one thing it is for, or by how many. */
  const calledFor = (entries: readonly Pick<DirEntry, "name" | "kind">[]): Called => {
    const one = entries.length === 1 ? entries[0] : undefined;
    const name = one?.name ?? `${entries.length} items`;
    return { label: `Actions for ${name}`, about: { name, ...(one ? { mark: <FileIcon name={one.name} kind={one.kind} size={20} /> } : {}) } };
  };
  const calledHere = (label: string): Called => ({ label, about: { name: pathSteps.at(-1)?.name ?? title } });
  /** The menu for what is chosen, or for the folder when nothing is: the menu key, Shift+F10. */
  const keyMenu = (): void => {
    const rowEl = leadPath ? [...(main.current?.querySelectorAll<HTMLElement>("[data-row-id]") ?? [])].find((el) => el.dataset.rowId === leadPath) : undefined;
    const r = (rowEl ?? main.current)?.getBoundingClientRect();
    const at = r ? { x: r.left + 24, y: rowEl ? r.bottom : r.top + 24 } : { x: 0, y: 0 };
    if (held.length) setMenu({ at, items: itemsFor(held), ...calledFor(held) });
    else if (inFolder) setMenu({ at, items: folderItems(), ...calledHere("Folder actions") });
  };
  const menuUnder = (button: HTMLElement, items: MenuItem[], called: Called): void => {
    const r = button.getBoundingClientRect();
    setMenu({ at: { x: r.right, y: r.bottom + 4 }, items, ...called });
  };

  /** What a pane says can be done to what it shows: Open first, then Ask KOS; on a phone the pair sits at the thumb, Open last. */
  const paneActs = (entry: Pick<DirEntry, "path" | "name" | "kind">, atThumb: boolean): { primary?: ReactNode; actions?: ReactNode; menu: OverflowItem[] } => {
    const known = byPath.get(entry.path);
    const open = known && !known.reserved && (
      <button key="open" type="button" className="btn btn--sm btn--primary" onClick={() => openEntry(known)}>
        Open
      </button>
    );
    const ask = onAsk && (
      <button key="ask" type="button" className="btn btn--sm" onClick={() => onAsk([entry.path])}>
        Ask KOS
      </button>
    );
    const items = known ? itemsFor([known], true) : folderItems().filter((item) => item.label !== "Get Info");
    return {
      ...(open || ask ? { primary: atThumb ? [ask, open] : [open, ask] } : {}),
      actions: (
        <>
          {entry.kind === "file" && (
            <IconButton label="Download" onClick={() => ops.download([entry.path])}>
              <DownloadIcon size={15} />
            </IconButton>
          )}
          <IconButton label="More" onClick={(e) => menuUnder(e.currentTarget, items, calledFor([entry]))}>
            <MoreIcon />
          </IconButton>
        </>
      ),
      menu: items,
    };
  };

  /* The pointer, dragging, dropping. */

  const dropOn = (dir: string, e: DragEvent): void => {
    e.preventDefault();
    e.stopPropagation();
    setOver(null);
    if (carriesPaths(e)) {
      const paths = droppedPaths(e);
      if (paths) void ops.move(paths, dir);
    } else if (e.dataTransfer.files.length) void ops.upload(Array.from(e.dataTransfer.files), dir);
  };
  const hoverOn = (dir: string, e: DragEvent): void => {
    if (byPath.get(dir)?.reserved || (!carriesPaths(e) && !carriesFiles(e))) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = carriesPaths(e) ? "move" : "copy";
    setOver(dir);
  };
  /** A place that takes a drop (a folder in the places, a panel's crumb): a row dragged from here, or files from the desktop. */
  const dropInto = (dir: string): { onDragOver: (e: DragEvent) => void; onDragLeave: (e: DragEvent) => void; onDrop: (e: DragEvent) => void } => ({
    onDragOver: (e) => hoverOn(dir, e),
    onDragLeave: (e) => {
      if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
      setOver((o) => (o === dir ? null : o));
    },
    onDrop: (e) => dropOn(dir, e),
  });
  /** The folder under the pointer in a view: a folder's row, a column, else the folder shown. */
  const dirAt = (target: EventTarget | null): string | null => {
    const row = rowAt(target);
    if (row !== undefined && byPath.get(row)?.kind === "dir") return row;
    const column = target instanceof Element ? target.closest<HTMLElement>("[data-drop]")?.dataset.drop : undefined;
    return column ?? (inFolder ? here : null);
  };
  const dropOnTrash = {
    onDragOver: (e: DragEvent) => {
      if (!carriesPaths(e)) return;
      e.preventDefault();
      setOver("#trash");
    },
    onDragLeave: () => setOver((o) => (o === "#trash" ? null : o)),
    onDrop: (e: DragEvent) => {
      if (!carriesPaths(e)) return;
      e.preventDefault();
      setOver(null);
      const paths = droppedPaths(e);
      if (paths) trashChosen(paths);
    },
  };

  /**
   * Chooses a row for a verb: a press on its lead, Cmd or Shift with a press,
   * a long press. Shift picks the run from the row pointed at or picked last;
   * across two columns there is no run, and it picks nothing. Cmd or Ctrl on
   * another row adds it to the one a pointer already points at, as a file
   * list has it; a press on a row's box ticks that row alone.
   */
  const choose = (at: string, extend: boolean): void => {
    if (byPath.get(at)?.reserved) return;
    const from = pickedAt.current && byPath.has(pickedAt.current) ? pickedAt.current : (lead?.path ?? at);
    if (extend) {
      if (view === "columns" && listed && parentOf(from) !== parentOf(at)) return;
      choice.extend(at, from);
    } else {
      if (!choosing && withCmd.current && lead && lead.path !== at && !lead.reserved) choice.toggle(lead.path);
      choice.toggle(at);
    }
    pickedAt.current = at;
    setLead(at);
  };
  /** A finger's long press on a row: the menu a right click opens for it, with Select where rows can be chosen, before what trashes it. */
  const holdRow = (path: string, at: { x: number; y: number }): void => {
    const entry = byPath.get(path);
    if (!entry) return;
    const items = itemsFor([entry]);
    const select: MenuItem[] = entry.reserved
      ? []
      : [
          {
            label: "Select",
            divided: true,
            act: () => {
              setSelecting(true);
              choice.toggle(entry.path);
            },
          },
        ];
    const last = items.findIndex((item) => item.danger);
    setMenu({ at, items: last < 0 ? [...items, ...select] : [...items.slice(0, last), ...select, ...items.slice(last)], ...calledFor([entry]) });
  };
  const h: RowHandlers = {
    hold: holdRow,
    lead: lead?.path ?? null,
    chosen: choice.chosen,
    choosing,
    current: lead?.path ?? (focused !== null && byPath.has(focused) ? focused : (order[0] ?? null)),
    editing,
    over,
    dragged,
    focus: setFocused,
    press: (at) => {
      const entry = byPath.get(at);
      if (!entry || editing) return;
      if (!finger.current) {
        point(at);
        return;
      }
      // A finger has no second press: a tap goes into a folder, and shows a file (its page on a phone, the pane where there is one, else the file itself).
      if (entry.kind === "dir") openEntry(entry);
      else {
        point(at);
        if (phone) setInfo(at);
        else if (!besideRoom) openEntry(entry);
      }
    },
    choose,
    newName,
    renamed: (entry, name, byKey) => {
      setEditing(null);
      // Ended by a press elsewhere, the focus is where the press put it (the search, say): what is typed next is not the list's.
      if (byKey) requestAnimationFrame(() => focusRow(entry.path));
      if (name === null) return;
      void ops.rename(entry.path, name).then((to) => to && point(to));
    },
  };

  /* The keys: the list kit's (useListKeys), then the explorer's own. */

  const cardsPerRow = (): number => {
    const cards = [...(main.current?.querySelectorAll<HTMLElement>(".finder-card") ?? [])];
    const top = cards[0]?.offsetTop;
    return Math.max(1, cards.filter((t) => t.offsetTop === top).length);
  };
  /** A move by a key: with Shift the choice grows to the row moved to; while rows are chosen the keys walk among them and let none go; else the row is pointed at. */
  const move = (to: string | null, extend: boolean): void => {
    if (to === null) return;
    if (extend) choose(to, true);
    else if (choosing) setLead(to);
    else point(to);
  };
  /** A Shift move grew the choice: the move itself then leaves it be. */
  const extended = useRef(false);
  const keyed = place.kind !== "trash" && place.kind !== "places" && !opened && !editing && !(phone && info !== null) && (page || focusIn);
  useListKeys({
    ids: order,
    current: lead?.path ?? focused,
    setCurrent: (id) => {
      if (extended.current) extended.current = false;
      else move(id, false);
    },
    list: main,
    enabled: keyed,
    // Typing a name's first letters goes to it (below): the list's own letters stand down here.
    letters: false,
    onOpen: (id) => {
      const entry = byPath.get(id);
      if (entry) openEntry(entry);
    },
    onPreview: (id) => {
      const entry = byPath.get(id);
      if (entry?.kind === "file") glance(entry);
    },
    onExtend: (to) => {
      extended.current = true;
      choose(to, true);
    },
    // Every row of the list, or of the column the keys are in.
    onChooseAll: () => {
      const rows = order.filter((p) => tickable.includes(p));
      const [first, last] = [rows[0], rows[rows.length - 1]];
      if (first === undefined || last === undefined) return;
      choice.clear();
      choice.extend(last, first);
      pickedAt.current = last;
    },
    // Escape takes back one thing here, and with nothing to take back is left to what holds the list (a side panel's drawer).
    onEscape: () => {
      if (!choosing && !lead) return false;
      clearChoice();
      return true;
    },
  });
  /** What was typed lately, toward a name. */
  const typed = useRef({ text: "", at: 0 });

  const onKey = (e: KeyboardEvent): void => {
    if (!keyed || (e.target instanceof Element && e.target.closest("input, textarea, [role='separator']"))) return;
    const meta = e.metaKey || e.ctrlKey;
    const handled = (): void => {
      e.preventDefault();
      e.stopPropagation();
    };
    // Quick Look leaves the keys here: Return opens the file it shows.
    if (looking) {
      if (e.key === "Enter" && !meta && lead && !lead.reserved) {
        handled();
        openEntry(lead);
      }
      return;
    }
    // An open sheet (Move to, the pane over the list) has Escape and its own keys; ⌘I shuts Info as it opened it.
    if (info !== null || moving !== null) {
      if (info !== null && meta && e.key.toLowerCase() === "i") {
        handled();
        closeInfo();
      }
      return;
    }
    if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) {
      handled();
      keyMenu();
      return;
    }
    if (e.key === "F2" && lead && !lead.reserved) {
      handled();
      rename(lead.path);
      return;
    }
    if ((e.key === "Backspace" || e.key === "Delete") && meta) {
      handled();
      trashChosen();
      return;
    }
    if (meta && (e.key === "ArrowDown" || e.key.toLowerCase() === "o")) {
      handled();
      if (lead) openEntry(lead);
      return;
    }
    if (meta && e.key === "ArrowUp") {
      handled();
      if (inFolder && folder !== root) {
        arriving.current = folder;
        go({ kind: "folder", path: parentOf(folder) });
      }
      return;
    }
    if (meta && e.key.toLowerCase() === "i") {
      handled();
      showInfo(lead?.path ?? here);
      return;
    }
    if (meta && e.key.toLowerCase() === "d") {
      handled();
      const paths = changeable(heldPaths);
      if (paths.length) duplicate(paths);
      return;
    }
    if (meta && e.shiftKey && e.key.toLowerCase() === "n") {
      handled();
      void startNewFolder();
      return;
    }
    if (meta && ["1", "2", "3"].includes(e.key)) {
      handled();
      pickView((["list", "columns", "gallery"] as const)[Number(e.key) - 1]!);
      return;
    }
    if (meta && (e.key === "[" || e.key === "]")) {
      handled();
      step(e.key === "[" ? -1 : 1)?.();
      return;
    }
    if (meta || e.altKey) return;
    const gallery = view === "gallery" && listed;
    // A gallery's rows of cards: up and down move by a row of them.
    if (gallery && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
      handled();
      const by = cardsPerRow();
      move(stepFrom(order, lead?.path ?? null, e.key === "ArrowDown" ? by : -by), e.shiftKey);
      return;
    }
    if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
      const right = e.key === "ArrowRight";
      if (gallery) {
        handled();
        move(stepFrom(order, lead?.path ?? null, right ? 1 : -1), e.shiftKey);
      } else if (view === "columns" && listed) {
        handled();
        if (right && lead?.kind === "dir") {
          const first = entriesOf(lead.path)?.[0];
          if (first) point(first.path);
        } else if (!right && lead && parentOf(lead.path) !== folder) point(parentOf(lead.path));
      } else if (view === "list" && listed && lead) {
        handled();
        if (lead.kind === "dir" && right !== expanded.has(lead.path)) toggleFolder(lead.path);
        else if (!right && parentOf(lead.path) !== folder && order.includes(parentOf(lead.path))) point(parentOf(lead.path));
      }
      return;
    }
    // Typing a name's first letters goes to it.
    if (e.key.length === 1 && e.key !== " ") {
      const now = Date.now();
      typed.current = { text: now - typed.current.at > TYPE_RESET_MS ? e.key : typed.current.text + e.key, at: now };
      const hit = typeSelect(ordered, typed.current.text);
      if (hit) point(hit);
      handled();
    }
  };
  const toggleFolder = (dir: string): void =>
    setExpanded((x) => {
      const next = new Set(x);
      if (next.has(dir)) next.delete(dir);
      else next.add(dir);
      return next;
    });

  /* Drawing. */

  const top = (folders.get(".").entries ?? []).filter((e) => e.kind === "dir");
  /** The top folders the owner's things may go in: not KOS's own (locks, .kos). */
  const topFolders = top.filter((e) => !e.reserved).map((e) => e.name);
  const groups = useMemo(
    () => placeGroups(top.map((e) => e.name), projects, (folders.get("blobs").entries ?? []).filter((e) => e.kind === "dir" && !e.name.startsWith(".")).map((e) => e.name)),
    [top.map((e) => e.name).join("\n"), projects, folders.get("blobs").entries],
  );
  const loading = inFolder && !found && !folders.get(folder).entries && !folders.get(folder).error;
  const folderError = inFolder ? folders.get(folder).error : undefined;
  const way = wayTo(folder);
  const title = place.kind === "recents" ? "Recents" : place.kind === "trash" ? "Trash" : place.kind === "places" ? "Files" : way.at(-1)!.name;
  /** An empty folder says how things get in; anything else just says what it found. */
  const empty =
    inFolder && !found && !folderError ? (
      // Under a finger nothing is dropped: the one way in is the button.
      isCoarse() ? (
        <>
          <FileIcon name="" kind="dir" size={30} />
          <span>Empty</span>
          <button type="button" className="btn btn--sm" onClick={() => picker.current?.click()}>
            Upload
          </button>
        </>
      ) : (
        <>
          <FileIcon name="" kind="dir" size={30} />
          <span>Drop files here, or use Upload.</span>
        </>
      )
    ) : found ? (
      // A search that found nothing says so as every search does, with the one way back.
      <EmptyState variant="inline" query={{ noun: "files", onClear: () => setQuery("") }} />
    ) : (
      (folderError ?? "Nothing has changed lately.")
    );
  /** Still reading what to list: rows in its shape stand in for it. */
  const reading = !found && ((place.kind === "recents" && recents === null) || loading);
  const count = place.kind === "trash" ? trashCount : inFolder && !found ? (entriesOf(folder)?.length ?? 0) : ordered.length;
  // Nothing counted while reading: "0 items" said the folder was empty before it had been read.
  const counted = reading ? "" : `${count} item${count === 1 ? "" : "s"}${found?.truncated ? ", search stopped early" : ""}`;
  /** Under the list at a desk: how many, and how many of them are pointed at. The bulk bar says its own. */
  const status = counted && pointed ? `${counted}, 1 selected` : counted;
  const lookPath = looking && lead?.kind === "file" ? lead.path : null;
  const sidebarShown = sidebar && !narrow;
  /** A phone's back: up a level, and from a place's own folder to the places. */
  const isPlace = groups.some((g) => g.items.some((item) => item.place.kind === "folder" && item.place.path === folder));
  const upTo: Place | null = phone
    ? place.kind === "places"
      ? null
      : !inFolder || isPlace || folder === root
        ? { kind: "places" }
        : { kind: "folder", path: parentOf(folder) }
    : // A window too narrow for the bar's crumbs: up a folder, or from Recents and the Trash back to the folders.
      !inFolder
      ? { kind: "folder", path: root }
      : folder === root
        ? null
        : { kind: "folder", path: parentOf(folder) };
  const upName = !upTo ? "" : upTo.kind === "places" ? "Files" : wayTo((upTo as { path: string }).path).at(-1)!.name;

  /** The buttons over a file looked at or open: Open (from Quick Look) or Quick Look (from the file view), Download, Show in Finder, Ask KOS. */
  const fileActions = (at: string, glancing: boolean): ReactElement => {
    const entry = byPath.get(at) ?? { name: nameOf(at), path: at, kind: "file" as const, size: 0, modifiedAt: 0 };
    return (
      <>
        {glancing ? (
          <button type="button" className="btn btn--sm btn--primary" onClick={() => openEntry(entry)}>
            Open
          </button>
        ) : (
          <button type="button" className="btn btn--sm" onClick={() => glance(entry)}>
            Quick Look
          </button>
        )}
        <button type="button" className="btn btn--sm" onClick={() => ops.download([at])}>
          Download
        </button>
        {revealable(entry) && (
          <button type="button" className="btn btn--sm" onClick={() => showInFinder(at)}>
            Show in Finder
          </button>
        )}
        {onAsk && (
          <button type="button" className="btn btn--sm" onClick={() => onAsk([at])}>
            Ask KOS
          </button>
        )}
      </>
    );
  };
  /** The same for a phone's bar, whose ⋯ holds them while a file is open. */
  const fileItems = (at: string): MenuItem[] => {
    const entry = byPath.get(at) ?? { name: nameOf(at), path: at, kind: "file" as const, size: 0, modifiedAt: 0 };
    return [
      { label: "Quick Look", act: () => glance(entry) },
      { label: "Download", act: () => ops.download([at]) },
      { label: "Copy path", act: () => ops.copyPath([at]) },
      ...(revealable(entry) ? [{ label: "Show in Finder", act: () => showInFinder(at) }] : []),
      ...(onAsk ? [{ label: "Ask KOS about this", act: () => onAsk([at]), divided: true }] : []),
    ];
  };
  const body = (): ReactElement => {
    if (place.kind === "trash") return <TrashView key={trashTick} where={whereWords} onChanged={() => folders.reload()} onDone={ops.say} onError={(text) => toast.error(text)} onCount={setTrashCount} />;
    if (view === "gallery" && listed) return <GalleryView entries={ordered} h={h} empty={empty} reading={reading} />;
    if (view === "columns" && listed) return <ColumnsView columns={columns} rootName={rootName} h={h} />;
    return (
      <ListView
        key={phone ? "phone" : narrow ? "compact" : "columns"}
        shape={phone ? "phone" : narrow ? "compact" : "columns"}
        rows={listRows}
        layout={sidebar ? FILES_LAYOUT : PANEL_LAYOUT}
        sort={sort}
        onSort={setSort}
        h={h}
        empty={empty}
        reading={reading}
        label={title}
        // A folder opens in place under its row, except on a phone, where it is gone into.
        {...(listed && !phone ? { onToggle: toggleFolder } : {})}
      />
    );
  };

  /** Under the bar, one row at most: the bulk bar while rows are chosen, what a search looks in, a phone's sort. */
  const under = choosing ? (
    // The count is what the verbs will act on: a folder ticked with what it holds is one thing, moved or trashed whole.
    <BulkBar count={choice.chosen.size > 0 ? topmost(heldPaths).length : 0} noun={{ one: "item", many: "items" }} onClear={clearChoice}>
      <button type="button" className="btn btn--sm" disabled={changeable(heldPaths).length === 0} onClick={() => setMoving(changeable(heldPaths))}>
        Move
      </button>
      {/* A phone's bar has room for two verbs and the rest: Download is among the rest. */}
      {!phone && (
        <button type="button" className="btn btn--sm" disabled={!held.some((e) => e.kind === "file")} onClick={() => ops.download(held.filter((e) => e.kind === "file").map((e) => e.path))}>
          Download
        </button>
      )}
      <button type="button" className="btn btn--sm" disabled={changeable(heldPaths).length === 0} onClick={() => trashChosen()}>
        Trash
      </button>
      {/* In words, as its neighbours are: an icon's finger box would lie over the × beside it. */}
      <button type="button" className="btn btn--sm" disabled={choice.chosen.size === 0} onClick={(e) => menuUnder(e.currentTarget, itemsFor(held), calledFor(held))}>
        More
      </button>
    </BulkBar>
  ) : query ? (
    <FilterBar chips={{ label: "Search in", value: contents ? "contents" : "names", onChange: (v) => setContents(v === "contents"), options: SEARCH_IN }} {...(found ? { tail: counted } : {})} />
  ) : phone && inFolder && !opened && count > 0 ? (
    <FilterBar chips={{ label: "Sort by", value: sort.key, onChange: (key) => setSort(sortBy(sort, key)), options: SORT_CHIPS }} tail={counted} />
  ) : null;

  const viewBox = opened ? (
    <FileView
      path={opened}
      backTo={way.at(-1)!.name}
      onBack={closeFile}
      // Held by its own entry only where no address holds it.
      backCloses={!onNavigate}
      paused={paused}
      named={!page}
      {...(openedAt === opened && focusLine !== undefined ? { line: focusLine } : {})}
      // On a phone its verbs are the bar's ⋯.
      {...(phone ? {} : { actions: fileActions(opened, false) })}
    />
  ) : (
    <div
      ref={mainScroll}
      className={`finder-main${over === here && inFolder ? " is-drop" : ""}`}
      tabIndex={-1}
      role="group"
      aria-label={status ? `${title}, ${status}` : title}
      onKeyDown={onKey}
      onDoubleClick={(e) => {
        const entry = byPath.get(rowAt(e.target) ?? "");
        // The second press of a pair on a row's words; its lead, its fold and a name being typed keep their own.
        if (entry && !finger.current && !(e.target as Element).closest("input, .list-row-lead, .list-row-fold-btn")) openEntry(entry);
      }}
      onMouseDown={(e) => {
        // A press on the ground clears the choice.
        if (!(e.target as Element).closest("[data-row-id], button, input, [role='separator']")) clearChoice();
      }}
      onContextMenu={(e: MouseEvent) => {
        // At a phone's width the row opened its own menu (Select in it) and said so: this one would only replace it.
        if (e.defaultPrevented || (e.target as Element).closest("input")) return;
        const entry = byPath.get(rowAt(e.target) ?? "");
        if (entry) {
          e.preventDefault();
          // A long press opened the row's own menu already.
          if (finger.current) return;
          const keep = heldPaths.includes(entry.path);
          const entries = keep ? held : [entry];
          if (!keep) point(entry.path);
          setMenu({ at: { x: e.clientX, y: e.clientY }, items: itemsFor(entries), ...calledFor(entries) });
          return;
        }
        // The menu key on the list, not a press on its ground: the menu for what is chosen.
        if (e.button !== 2) {
          e.preventDefault();
          keyMenu();
          return;
        }
        if (!inFolder) return;
        e.preventDefault();
        clearChoice();
        setMenu({ at: { x: e.clientX, y: e.clientY }, items: folderItems(), ...calledHere("Folder actions") });
      }}
      onDragStart={(e) => {
        const entry = byPath.get(rowAt(e.target) ?? "");
        const paths = entry ? changeable(heldPaths.includes(entry.path) ? heldPaths : [entry.path]) : [];
        if (!paths.length) {
          e.preventDefault();
          return;
        }
        dragging = crypto.randomUUID();
        e.dataTransfer.setData(DRAG_TYPE, JSON.stringify({ token: dragging, paths }));
        e.dataTransfer.setData("text/plain", paths.join("\n"));
        e.dataTransfer.effectAllowed = "move";
        setDragged(new Set(paths));
      }}
      // After the drop, if there was one: a later drop of the same data is no longer ours.
      onDragEnd={() => {
        dragging = null;
        setDragged(new Set());
      }}
      onDragOver={(e) => {
        const dir = dirAt(e.target);
        if (dir !== null) hoverOn(dir, e);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(null);
      }}
      onDrop={(e) => {
        const dir = dirAt(e.target);
        if (dir !== null && !byPath.get(dir)?.reserved) dropOn(dir, e);
      }}
    >
      {body()}
      {!narrow && !(view === "columns" && listed) && count > 0 && !query && !choosing && place.kind !== "trash" && <p className="finder-count">{status}</p>}
    </div>
  );

  const pane = (entry: Pick<DirEntry, "path" | "name" | "kind">, mode: "beside" | "sheet" | "page", onClose: () => void): ReactElement => (
    <FilePane entry={entry} where={whereWords(parentOf(entry.path))} mode={mode} onClose={onClose} backLabel={title} paused={paused} {...paneActs(entry, mode === "page")} />
  );

  /** While a file is open: the way to it, each folder a step back to, and the file. */
  const openedWay = opened ? wayTo(parentOf(opened)) : [];
  const crumbs: Crumb[] = opened
    ? [...openedWay.map((s): Crumb => ({ key: s.path, name: s.name, go: () => (s.path === parentOf(opened) ? closeFile() : go({ kind: "folder", path: s.path })) })), { key: `file:${opened}`, name: nameOf(opened), here: true }]
    : way.map((s, i, all) => (i === all.length - 1 ? { key: s.path, name: s.name, here: true } : { key: s.path, name: s.name, go: () => go({ kind: "folder", path: s.path }), drop: dropInto(s.path), over: over === s.path }));
  const pathSteps = opened || inFolder ? crumbs : [];
  const searchable = place.kind !== "trash" && place.kind !== "places" && !opened;
  const making = inFolder && !opened;
  const bar = page ? (
    <FilesBar
      title={pathSteps.at(-1)?.name ?? title}
      crumbs={pathSteps.slice(0, -1).map((c) => ({ label: c.name, ...(c.go ? { onClick: c.go } : {}), ...(c.drop ? { drop: { ...c.drop, over: c.over === true } } : {}) }))}
      phone={phone}
      // From a phone's Recents or Trash the way back is its own entry's (above): shown, not told again.
      up={opened ? { label: `Back to ${way.at(-1)!.name}`, onBack: closeFile } : upTo ? { label: `Back to ${upName}`, onBack: () => (layered ? show(upTo) : go(upTo, true)) } : undefined}
      back={opened ? closeFile : step(-1)}
      forward={opened ? undefined : step(1)}
      view={listed && !opened ? { shown: view, onView: pickView } : undefined}
      search={searchable ? { value: query, onChange: setQuery, noun: inFolder ? way.at(-1)!.name : title, onEscape: () => focusRow(leadPath) } : undefined}
      onNewFolder={making ? () => void startNewFolder() : undefined}
      onUpload={making ? () => picker.current?.click() : undefined}
      uploading={ops.uploading}
      preview={!narrow && paneMode === "beside" && view !== "columns" && place.kind !== "trash" && !opened ? { on: previewOn, onToggle: () => setPreviewOn(!previewOn) } : undefined}
      menu={
        opened
          ? phone
            ? fileItems(opened)
            : []
          : place.kind === "trash" || place.kind === "places"
            ? []
            : [
              ...viewItems().map((item) => ({ ...item, narrow: true })),
              ...(!phone && view !== "list" && listed ? divide(sortItems()) : []),
              ...(making ? [{ label: "New folder", act: () => void startNewFolder(), narrow: true, divided: true }, { label: "Upload", act: () => picker.current?.click(), narrow: true }] : []),
              ...(phone && order.length > 0 ? [{ label: "Select", act: () => setSelecting(true), divided: true }] : []),
              // What is shown is the folder's to say whatever is chosen in it.
              ...divide(held.length ? [...itemsFor(held), ...ownItem()] : inFolder ? folderItems().slice(2) : []),
            ]
      }
    />
  ) : (
    <PanelBar
      title={pathSteps.length ? <Crumbs items={pathSteps} label="Where you are" title={pathWords(pathSteps.map((c) => c.name))} /> : <span className="finder-title-words">{title}</span>}
      back={opened ? closeFile : step(-1)}
      forward={opened ? undefined : step(1)}
      searchable={searchable}
      query={query}
      onQuery={setQuery}
      onMore={place.kind !== "trash" && !opened ? (button) => menuUnder(button, moreItems(), held.length ? calledFor(held) : calledHere("More")) : undefined}
    />
  );

  // Keyed, so what is typed in one stays as the window crosses a phone's width.
  const overlays = (
    <Fragment key="overlays">
      <input
        ref={picker}
        type="file"
        multiple
        hidden
        aria-label="Upload files"
        onChange={(e) => {
          void ops.upload(Array.from(e.target.files ?? []), here);
          e.target.value = "";
        }}
      />
      <FinderMenu
        open={menu}
        onClose={() => {
          setMenu(null);
          // The keys go back to the list, with the choice they had; an item that opens a sheet takes them from there.
          if (main.current) focusRow(leadPath);
        }}
      />
      <NewFolderDialog
        suggested={naming}
        onClose={() => setNaming(null)}
        onMake={(name) => {
          setNaming(null);
          void ops.newFolder(here, name).then((made) => made && point(made));
        }}
      />
      <MoveDialog
        paths={moving}
        projects={projects}
        folders={[".", ...topFolders, ...projects.map((p) => `projects/${p.slug}`), ...trail(folder, root, rootName).map((s) => s.path), ...(entriesOf(here) ?? []).filter((e) => e.kind === "dir").map((e) => e.path)].filter((f) => within(f, root))}
        onClose={() => setMoving(null)}
        onMove={(dir) => {
          const paths = moving ?? [];
          setMoving(null);
          void ops.move(paths, dir).then(clearChoice);
        }}
      />
      <FilePreview
        path={lookPath}
        siblings={files}
        onStep={(p) => point(p)}
        onClose={() => setLooking(false)}
        paused={paused}
        quickLook
        {...(focus && focusLine !== undefined ? { line: { path: focus, line: focusLine } } : {})}
        actions={lookPath ? fileActions(lookPath, true) : undefined}
      />
    </Fragment>
  );
  const shell = {
    ref: frame,
    onPointerDownCapture: (e: { pointerType: string }) => {
      finger.current = e.pointerType === "touch";
      withCmd.current = false;
    },
    onClickCapture: (e: { metaKey: boolean; ctrlKey: boolean }) => void (withCmd.current = e.metaKey || e.ctrlKey),
    onFocus: () => setFocusIn(true),
    onBlur: (e: { currentTarget: Element; relatedTarget: EventTarget | null }) => {
      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setFocusIn(false);
    },
  };

  if (phone) {
    return (
      <div {...shell} className="finder finder--phone">
        <ListLayout mode="page" bar={bar} filter={under} pane={infoEntry ? pane(infoEntry, "page", closeInfo) : undefined}>
          {place.kind === "places" ? <PlacesRows groups={groups} go={go} /> : viewBox}
        </ListLayout>
        {overlays}
      </div>
    );
  }
  return (
    <div {...shell} className={`finder finder--${view}`}>
      {bar}
      <div className="finder-body">
        {sidebarShown && <PlacesSide groups={groups} place={place} go={go} drop={dropInto} over={over} dropOnTrash={dropOnTrash} />}
        <div className="finder-stage">
          {under}
          {viewBox}
        </div>
        {/* Put away, the preview is off until its toggle brings it back; the columns' last column goes with its file. */}
        <PaneSheet over={!beside}>{beside ? pane(beside, "beside", view === "columns" && listed ? clearChoice : () => setPreviewOn(false)) : infoEntry && pane(infoEntry, "sheet", closeInfo)}</PaneSheet>
        <PaneSheet over>{beside && infoEntry && pane(infoEntry, "sheet", closeInfo)}</PaneSheet>
      </div>
      {overlays}
    </div>
  );
}
