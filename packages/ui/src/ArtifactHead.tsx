import { createPortal } from "react-dom";
import { ChatIcon, ChevronLeft, ChevronRight, ClockIcon, IconButton, Menu, MoreIcon, PageBar, toast, ease, float, useDismiss, When, type Crumb, type OverflowItem, type StatusTone } from "@kos/kit";
import { AnimatePresence, m } from "motion/react";
import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactElement, type ReactNode, type Ref } from "react";

import type { PageSummary } from "./api.js";
import { ConfirmButton } from "./kit.js";
import { SEE_NOTE, type DeckPress, type DeckView, type EditState } from "./widgets/ArtifactPage.js";
import type { EditTold } from "./widgets/frameheight.js";

/**
 * The artifact viewer's head: the page bar, which sticks over the artifact as
 * it scrolls by. Where it is (Bakery / Artifacts / Ingredient costs), one
 * chip while a doc is being edited, then what can be done with it, Edit last.
 * What it is (kind, owner, saved, the description) is in the title's details.
 *
 * The frame's own controls live here too, posted up through the frame's
 * bridge: a doc's Undo, Redo, Discard and Done, and a deck's slide, notes
 * and grid. So there is one toolbar, not one over another, and one Present.
 * Narrow, the row keeps one line: the title, Done while editing, and the
 * rest in the ⋯.
 */

export interface ArtifactHeadProps {
  record: PageSummary;
  /** The owner's mark (a project's tile, a blob's face) and name, for the crumbs. */
  ownerMark?: ReactNode;
  ownerName: string;
  /** The kind as a word, or what an older widget page is. */
  kind: string;
  /** Only when the viewer was opened from another page. */
  back?: { label: string; onBack: () => void };
  /** Go to the owner's own page; absent when there is none to go to. */
  onOpenOwner?: () => void;
  onHistory: () => void;
  history: boolean;
  /** Open or close the comments beside it; absent where there are none to keep (an older widget page, the trash). */
  onNotes?: () => void;
  notes: boolean;
  /** How many notes are open. */
  noteCount?: number;
  /** The title, renamed in place. */
  onRename?: (title: string) => void;
  /** The owner's own handles on it (duplicate, move, export, the trash), last in the menu. */
  manage?: MenuItem[];
  /** Show it full screen: a deck presents. */
  onPresent?: () => void;
  /** Present a deck with its notes: the presenter view here, the slide in an audience window. */
  onPresentNotes?: () => void;
  edit?: EditState;
  /** `trusted`: pressed by the owner's own hand (the event's isTrusted). */
  onEdit: (action: EditTold["action"], trusted?: boolean) => void;
  deck?: DeckView;
  onDeck: (action: DeckPress) => void;
  ref?: Ref<HTMLElement>;
}

/** A row of an artifact's menu: the viewer's ⋯ or a gallery card's. */
export interface MenuItem {
  label: string;
  act: () => void;
  /** A line above it: the start of another group. */
  divided?: boolean;
  danger?: boolean;
  /** What cannot be undone asks once, beside the item (ConfirmButton), with these words. */
  confirm?: string;
}

/** Presenting with notes wants a screen and keys: not on a touch screen with no pointer, nor in a window narrower than the presenter's two columns. */
const DESK = "(hover: none) and (pointer: coarse), (max-width: 900px)";

/** Whether the window is a desk's now, as it is resized or turned. */
function useAtDesk(): boolean {
  const query = typeof window.matchMedia === "function" ? window.matchMedia(DESK) : null;
  const [desk, setDesk] = useState(() => !query?.matches);
  useEffect(() => {
    if (!query) return;
    const read = (): void => setDesk(!query.matches);
    query.addEventListener("change", read);
    return () => query.removeEventListener("change", read);
  }, [query?.media]);
  return desk;
}

/** How long "Saved" stays after a save, before the chip goes. */
export const SAVED_MS = 2000;

/**
 * How a doc's editing stands, as the bar's one chip, in a word or two: only
 * while it asks for attention. Why a save failed is the toast's to say.
 */
function editStatus(edit: EditState | undefined, justSaved: boolean): { tone: StatusTone; word: string } | undefined {
  if (!edit) return undefined;
  if (edit.bad) return { tone: "failed", word: "Not saved" };
  if (/saving/i.test(edit.status)) return { tone: "saving", word: "Saving" };
  if (edit.editing) return { tone: "editing", word: "Editing" };
  if (justSaved) return { tone: "saved", word: "Saved" };
  return undefined;
}

/** The chip's state, with "Saved" shown for a moment after a save and a failure's reason said once in a toast. */
function useEditStatus(edit: EditState | undefined): { tone: StatusTone; word: string } | undefined {
  const [justSaved, setJustSaved] = useState(false);
  const was = useRef<EditState | undefined>(undefined);
  useEffect(() => {
    const before = was.current;
    was.current = edit;
    // A conflict's reason and its choices are the page's note over the doc, said once there; any other refusal, in a toast.
    if (edit?.bad && edit.status && edit.status !== before?.status && edit.status !== `Not saved: ${SEE_NOTE}`) toast.error(edit.status);
    // From editing or saving to settled and clean: said as Saved for a moment, never left standing.
    const busy = (e: EditState | undefined): boolean => e !== undefined && (e.editing || e.pending || /saving/i.test(e.status));
    if (!busy(before) || busy(edit) || !edit || edit.bad) return;
    setJustSaved(true);
    const timer = window.setTimeout(() => setJustSaved(false), SAVED_MS);
    return () => window.clearTimeout(timer);
  }, [edit]);
  return editStatus(edit, justSaved);
}

export function ArtifactHead(props: ArtifactHeadProps): ReactElement {
  const { record, edit, deck } = props;
  const editing = edit?.editing === true;
  const canEdit = edit !== undefined;
  const steering = deck !== undefined && !deck.reading;
  const atDesk = useAtDesk();
  // In the trash it is only looked at: no versions to restore, nothing to ask.
  const trashed = record.trashedAt !== undefined;

  // The menu: what the row has no room for when narrow, then the rest.
  const items: (OverflowItem & { confirm?: string })[] = [];
  if (editing) {
    items.push({ label: "Undo", act: () => props.onEdit("undo", true), narrow: true }, { label: "Redo", act: () => props.onEdit("redo", true), narrow: true }, { label: "Discard changes", act: () => props.onEdit("discard"), narrow: true });
    // While editing the row holds the editing; the rest waits here.
    items.push({ label: "History", act: props.onHistory });
  } else {
    if (steering) items.push({ label: "Notes", act: () => props.onDeck("notes"), narrow: true, checked: deck.notes }, { label: "All slides", act: () => props.onDeck("grid"), narrow: true, checked: deck.grid });
    // In the row while it has the room (an action, or the primary of a page that cannot be edited); in the menu on a phone, where it took the title's.
    if (props.onPresent) items.push({ label: "Present", act: props.onPresent, narrow: true });
    if (props.onPresentNotes && atDesk) items.push({ label: "Present with notes", act: props.onPresentNotes });
    if (!trashed) items.push({ label: "History", act: props.onHistory, narrow: true });
    if (props.onNotes) items.push({ label: props.noteCount ? `Comments on it (${props.noteCount})` : "Comments on it", act: props.onNotes, narrow: true, checked: props.notes });
  }
  // The owner is the first crumb, a press away; the menu stays short enough for a phone.
  const confirms = editing ? [] : (props.manage ?? []).filter((item) => item.confirm);
  // The formats are one row, Export, opening a menu of their own: the ⋯ stays short enough for a phone.
  const manage = editing ? [] : (props.manage ?? []).filter((item) => !item.confirm);
  const exports = manage.filter((item) => item.label.startsWith("Export"));
  const [exporting, setExporting] = useState(false);
  const bar = useRef<HTMLElement | null>(null);
  const more = useRef<HTMLElement | null>(null);
  const rows = manage.flatMap((item): MenuItem[] => {
    if (!item.label.startsWith("Export")) return [item];
    if (item !== exports[0]) return [];
    return [{ label: "Export…", divided: item.divided, act: () => {
      more.current = bar.current?.querySelector<HTMLElement>(".page-bar-more") ?? null;
      setExporting(true);
    } }];
  });
  items.push(...rows.map((item, i) => (i === 0 && items.length ? { ...item, divided: true } : item)));

  // Where it lives: its project's or blob's name, or the workspace's artifacts.
  const owned = record.projectSlug !== null || record.blob !== undefined;
  const crumbs: Crumb[] = owned ? [{ label: props.ownerName, mark: props.ownerMark, ...(props.onOpenOwner ? { onClick: props.onOpenOwner } : {}) }] : [{ label: "Artifacts", href: "#/artifacts" }];
  const status = useEditStatus(edit);

  return (
    <>
    <PageBar
      ref={(el) => {
        bar.current = el;
        if (typeof props.ref === "function") props.ref(el);
        else if (props.ref) (props.ref as { current: HTMLElement | null }).current = el;
      }}
      className={`artifact-view-head${editing ? " is-editing" : ""}`}
      title={record.title}
      crumbs={crumbs}
      {...(props.back ? { back: props.back } : {})}
      {...(status ? { status } : {})}
      details={{
        about: record.description,
        facts: [
          { label: "Kind", value: props.kind },
          { label: "Belongs to", value: props.ownerName },
          { label: "Saved", value: <When at={record.updatedAt} /> },
        ],
      }}
      {...(props.onRename && !trashed && !editing ? { onRename: props.onRename } : {})}
      menu={items}
      menuRows={confirms.map((item) => (
        <ConfirmButton key={item.label} role="menuitem" className="kos-menu-row is-danger is-divided" label={item.label} text={item.confirm!} onConfirm={item.act} />
      ))}
      actions={
        <>
          {steering && (
            <span className="artifact-view-deck" role="group" aria-label="Slides">
              <IconButton label="Previous slide" disabled={deck.index === 0} onClick={() => props.onDeck("prev")}>
                <ChevronLeft size={14} title="" />
              </IconButton>
              <span className="artifact-view-count" aria-live="polite">
                {Math.min(deck.index + 1, deck.count)} / {deck.count}
              </span>
              <IconButton label="Next slide" disabled={deck.index >= deck.count - 1} onClick={() => props.onDeck("next")}>
                <ChevronRight size={14} title="" />
              </IconButton>
            </span>
          )}
          {steering && !editing && (
            <>
              <button type="button" className="btn btn--ghost btn--sm page-bar-wide" aria-pressed={deck.notes} onClick={() => props.onDeck("notes")}>
                Notes
              </button>
              <button type="button" className="btn btn--ghost btn--sm page-bar-wide" aria-pressed={deck.grid} onClick={() => props.onDeck("grid")}>
                Grid
              </button>
            </>
          )}
          {editing ? (
            <>
              <button type="button" className="btn btn--ghost btn--sm page-bar-wide" title="Undo (Cmd+Z)" onClick={(e) => props.onEdit("undo", e.isTrusted)}>
                Undo
              </button>
              <button type="button" className="btn btn--ghost btn--sm page-bar-wide" title="Redo (Shift+Cmd+Z)" onClick={(e) => props.onEdit("redo", e.isTrusted)}>
                Redo
              </button>
              <button type="button" className="btn btn--ghost btn--sm page-bar-wide" title="Put back what is not yet saved, and stop editing" onClick={() => props.onEdit("discard")}>
                Discard
              </button>
            </>
          ) : (
            <>
              {!trashed && (
                <IconButton className="page-bar-wide" label="History" aria-expanded={props.history} onClick={props.onHistory}>
                  <ClockIcon />
                </IconButton>
              )}
              {props.onNotes && (
                // A bubble with the count, not the word: a deck's own Notes, its presenter notes, sit in the same row.
                <button type="button" className="btn btn--ghost btn--sm page-bar-wide artifact-view-notes" aria-pressed={props.notes} aria-label={props.noteCount ? `Comments on it, ${props.noteCount} open` : "Comments on it"} title="Comments on it" onClick={props.onNotes}>
                  <ChatIcon size={15} />
                  {props.noteCount ? <span className="artifact-view-notes-count">{props.noteCount}</span> : null}
                </button>
              )}
              {props.onPresent && canEdit && (
                <button type="button" className="btn btn--sm page-bar-wide" title="Present full screen (P)" onClick={props.onPresent}>
                  Present
                </button>
              )}
            </>
          )}
        </>
      }
      primary={
        editing ? (
          <button type="button" className="btn btn--primary btn--sm" title="Save and stop editing (Cmd+S)" onClick={() => props.onEdit("done")}>
            Done
          </button>
        ) : canEdit ? (
          <button type="button" className="btn btn--primary btn--sm" title="Edit the text in place" onClick={() => props.onEdit("edit")}>
            Edit
          </button>
        ) : props.onPresent ? (
          <button type="button" className="btn btn--primary btn--sm page-bar-wide" title="Present full screen (P)" onClick={props.onPresent}>
            Present
          </button>
        ) : undefined
      }
    />
    <Menu open={exporting} onClose={() => setExporting(false)} label="Export" anchor={more} items={exports.map((item) => ({ label: item.label, act: item.act }))} />
    </>
  );
}

/**
 * A gallery card's menu: what can be done with the artifact. Fixed to the
 * window, so no card or list clips it.
 */
export function ArtifactMenu({ items, label = "More", className }: { items: MenuItem[]; label?: string; className?: string }): ReactElement | null {
  const [open, setOpen] = useState(false);
  const [place, setPlace] = useState<CSSProperties>({});
  const wrap = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  // Escape closes it here and gives the focus back to its button.
  const close = (refocus: boolean): void => {
    setOpen(false);
    if (refocus) button.current?.focus();
  };
  useDismiss(open, () => close(false), { inside: [wrap, list], escape: false });
  // The focus moves into it as it opens, onto its first item.
  useEffect(() => {
    if (open) rows()[0]?.focus();
  }, [open]);
  if (!items.length) return null;
  const rows = (): HTMLElement[] => [...(list.current?.querySelectorAll<HTMLElement>("[role^='menuitem']") ?? [])];
  const keys = (e: KeyboardEvent<HTMLDivElement>): void => {
    const all = rows();
    const at = all.indexOf(document.activeElement as HTMLElement);
    const go = (i: number): void => {
      e.preventDefault();
      all[(i + all.length) % all.length]?.focus();
    };
    if (e.key === "ArrowDown") go(at + 1);
    else if (e.key === "ArrowUp") go(at < 0 ? -1 : at - 1);
    else if (e.key === "Home") go(0);
    else if (e.key === "End") go(-1);
    else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close(true);
    } else if (e.key === "Tab") close(false);
  };
  const toggle = (): void => {
    const r = button.current?.getBoundingClientRect();
    if (r) setPlace({ top: r.bottom + 6, right: Math.max(8, window.innerWidth - r.right) });
    setOpen((v) => !v);
  };
  return (
    <div className={`artifact-view-menu-wrap${className ? ` ${className}` : ""}`} ref={wrap}>
      <IconButton ref={button} className="artifact-view-more" label={label} aria-haspopup="menu" aria-expanded={open} onClick={toggle}>
        <MoreIcon title="" />
      </IconButton>
      {/* At the body, as the kit's Menu is: inside the gallery a card that arrives is a stacking context of its own, and the cards after it lay over the menu. */}
      {createPortal(
      <AnimatePresence>
        {open && (
          <m.div className="kos-menu artifact-view-menu" style={place} variants={float} initial="hidden" animate="show" exit="hidden" transition={ease} onKeyDown={keys}>
            <div role="menu" aria-label={label} ref={list}>
              {items.map((item) => {
                const cls = ["kos-menu-row", item.divided && "is-divided", item.danger && "is-danger"].filter(Boolean).join(" ");
                const act = (): void => {
                  close(false);
                  item.act();
                };
                return item.confirm ? (
                  <ConfirmButton key={item.label} role="menuitem" className={cls} label={item.label} text={item.confirm} onConfirm={act} />
                ) : (
                  <button key={item.label} type="button" tabIndex={-1} role="menuitem" className={cls} onClick={act}>
                    {item.label}
                  </button>
                );
              })}
            </div>
          </m.div>
        )}
      </AnimatePresence>,
      document.body,
      )}
    </div>
  );
}
