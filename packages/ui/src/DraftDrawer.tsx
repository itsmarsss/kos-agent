import { Collapse, ease, Leaves, Menu, MoreIcon, IconButton, SheetFoot, useSending } from "@kos/kit";
import { AnimatePresence, m } from "motion/react";
import { createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactElement, type ReactNode } from "react";

import { useBackCloses } from "./backcloses.js";
import { Drawer } from "./Drawer.js";
import { Modal } from "./Modal.js";
import { useHoldsPage } from "./holdspage.js";
import { atRest, offOwnLayer, onArrive } from "./navhistory.js";

/**
 * A drawer that holds a draft of something (docs/components.md, Rows
 * first): a schedule, a blob, a server, a project. Its caller keeps the
 * draft; this keeps it from being lost. Every way out (the ×, Cancel, Back,
 * Escape, a pull, a link, ⌘K) asks first while anything differs, naming what does, and
 * a save on its way is waited for. Until something differs, its foot holds
 * the thing's own verbs, or is not there.
 */

/** Leaves the sheet for `to`, asking first where a draft would be lost. */
const Leave = createContext<(to: () => void) => void>((to) => to());

/** A button in a sheet that goes elsewhere. */
export function LeaveButton({ label, to }: { label: string; to: () => void }): ReactElement {
  const leave = useContext(Leave);
  return (
    <button type="button" className="btn btn--sm leave-button" onClick={() => leave(to)}>
      {label}
    </button>
  );
}

export interface SheetAction {
  label: string;
  /** What destroys the thing says whether it did: refused, the sheet stays, with what was typed. */
  act: () => void | Promise<boolean>;
  /** Run once `act` did, with no entry of the sheet's left in the way: it shuts the sheet. */
  gone?: () => void;
  danger?: boolean;
  disabled?: boolean;
  /** Asks this before it acts. */
  confirm?: { text: string; yes: string };
  /** It goes elsewhere, so a changed draft is asked about first. */
  leaves?: boolean;
}

export interface DraftDrawerProps {
  open: boolean;
  title: string;
  subtitle?: ReactNode;
  lead?: ReactNode;
  /** Its ⋯. */
  actions?: readonly SheetAction[];
  /** The names of what differs from what is kept, a secret by its name alone. */
  changed: readonly string[];
  /** A save is on its way. */
  saving: boolean;
  /** Whether what is typed can be sent. */
  ready: boolean;
  /** Why it cannot yet, beside the button. */
  held?: string;
  /** What a save would let it do that it may not now, said beside the button: that then reads Allow and save, and only a press of its own on it saves, not a key held since before. */
  allows?: string;
  /** The thing is new: Create, and Cancel beside it from the start. */
  isNew?: boolean;
  /** The foot at rest: its verbs, or null for no foot but to say an error. Left out, Cancel and Save are always there. */
  verbs?: ReactNode;
  onSave: () => void;
  onClose: () => void;
  /**
   * Opened by its address, whose entry Back leaves: it has one of its own
   * only while there is something to ask about. An address left for another
   * of the same thing's leaves it open: `byAddress` then starts it afresh
   * (`useOpening`'s `again`), as the draft was let go.
   */
  byAddress?: (() => void) | undefined;
  /** What follows a save that goes to another address: run once no entry of the sheet's is left in the way. */
  after?: (() => void) | null;
  /** Of what differs, what also became another thing elsewhere since the sheet opened: said before a Save, which writes the owner's. */
  elsewhere?: readonly string[];
  /** What a save was refused with, by a row or a field of the form: over the buttons while none that is drawn says it, so a refusal is never unseen. */
  refused?: string | null;
  /** Why a save was refused, where no one row is at fault: over the buttons, in sight wherever the sheet is scrolled to. */
  error?: string | null;
  /** Under the form and outside it, being a form itself: a vault to open. */
  under?: ReactNode;
  formId?: string;
  formClass?: string;
  children: ReactNode;
}

export function DraftDrawer({ open, title, subtitle, lead, actions, changed, saving, ready, held, allows, isNew = false, verbs, onSave, onClose, byAddress, after = null, elsewhere = [], refused = null, error: general = null, under, formId: named, formClass, children }: DraftDrawerProps): ReactElement {
  /** What was asked for with a changed draft open, done once it is discarded. */
  const [leaving, setLeaving] = useState<{ then: () => void } | null>(null);
  const [backArmed, setBackArmed] = useState(true);
  /** What closes it, once its own entries are gone from the history. */
  const [going, setGoing] = useState<{ then: () => void } | null>(null);
  /** The tab is where `going` took it. */
  const [there, setThere] = useState(false);
  const dirty = changed.length > 0;
  // One of its own: two of these can be in the page, one on its way out.
  const made = useId();
  const formId = named ?? made;
  const form = useRef<HTMLFormElement>(null);
  /** How often a save was asked for: one refused before it was sent shows what is at fault too. */
  const [presses, setPresses] = useState(0);
  useSending(form, saving, presses);
  /** Whether what was refused is said where it is: a kind or a schedule changed meanwhile may have taken its row. */
  const [told, setTold] = useState(true);
  useLayoutEffect(() => setTold(!refused || [...(form.current?.querySelectorAll("[data-fault]") ?? [])].some((said) => !said.closest("[data-leaving]"))));
  const error = general ?? (told ? null : refused);
  // Shut, it asks nothing more, and opens next with nothing under way.
  if (!open && leaving) setLeaving(null);
  if (!open && going) setGoing(null);
  /** Every way out: a save on its way is waited for, a changed draft is asked about first. */
  const leave = (then: () => void = byAddress && dirty ? () => setGoing({ then: onClose }) : onClose): boolean => {
    if (saving || going || after) return false;
    if (dirty) setLeaving({ then });
    else then();
    return true;
  };
  const elsewhereTo = (to: () => void): void => void leave(() => setGoing({ then: to }));
  // The page left under it: it goes too, by the address where that opened it.
  useHoldsPage(open, (go) => {
    if (going || after) return false;
    if (saving) return true;
    if (dirty) return leave(() => setGoing({ then: () => (byAddress || onClose(), go()) }));
    if (!byAddress) onClose();
    return false;
  });
  const latest = useRef(leave);
  latest.current = leave;
  const out = open && going === null && after === null;
  // Back shuts one layer: the question first, then the sheet (which asks, changed). One that shut nothing gives Back its entry again.
  useBackCloses(out && !leaving && backArmed && (!byAddress || dirty), () => {
    if (latest.current()) return;
    setBackArmed(false);
    setTimeout(() => setBackArmed(true), 0);
  });
  useBackCloses(out && leaving !== null, () => setLeaving(null));
  // After the hooks above, whose entries are let go of a task after this render: what comes next starts from the entry under them.
  const next = after ?? going?.then;
  const leaves = next !== undefined;
  useEffect(() => {
    if (!leaves) return;
    let stop = (): void => undefined;
    let heard = (): void => undefined;
    let t = setTimeout(() => {
      stop = atRest(() => {
        // A task after it, when the address is heard and what it shows is asked for.
        if (going) heard = onArrive(() => void (t = setTimeout(() => setThere(true), 0)));
        next!();
      });
    }, 0);
    return () => {
      clearTimeout(t);
      stop();
      heard();
    };
    // Once for each way out, by whichever was asked for.
  }, [leaves]);

  // Still open there: the same thing by another of its addresses.
  useEffect(() => {
    if (there && open) byAddress?.();
    // Once, as the tab gets there.
  }, [there]);

  const save = (): void => {
    if (!ready || saving || after || going || !(isNew || dirty)) return;
    setPresses((n) => n + 1);
    onSave();
  };
  const acts = (
    <SheetFoot
      onCancel={() => leave()}
      {...(held ? { held } : allows ? { note: allows } : {})}
      primary={
        <button {...(allows ? { type: "button", onClick: save, onKeyDown: (e: KeyboardEvent) => void (e.repeat && e.preventDefault()) } : { type: "submit", form: formId, "aria-keyshortcuts": "Meta+Enter" })} className="btn btn--primary" disabled={saving || !ready || (!isNew && !dirty)}>
          {saving ? (isNew ? "Creating…" : "Saving…") : isNew ? "Create" : allows ? "Allow and save" : "Save"}
        </button>
      }
    />
  );
  // One shape with an error and without, so the button pressed keeps the focus.
  const foot = (
    <div className={error ? "chatcfg-foot" : undefined}>
      {error && (
        <p className="field-error chatcfg-error" role="alert">
          {error}
        </p>
      )}
      {acts}
    </div>
  );
  return (
    <>
      <Drawer
        open={open}
        title={title}
        subtitle={subtitle}
        lead={lead}
        {...(actions?.length ? { actions: <SheetMenu name={title} actions={actions.map((a) => ({
          ...a,
          act: () => {
            if (a.leaves) return elsewhereTo(() => void a.act());
            const did = a.act();
            if (did && a.gone) void did.then((ok) => ok && setGoing({ then: a.gone! }));
          },
        }))} /> } : {})}
        onClose={() => leave()}
        backCloses={false}
        className="draft-drawer"
        footer={isNew || verbs === undefined ? foot : verbs === null ? <Collapse open={dirty || Boolean(error)}>{foot}</Collapse> : <FootSwap edits={dirty} verbs={<footer className="sheet-foot">{verbs}</footer>} foot={foot} />}
      >
        <form
          ref={form}
          id={formId}
          className={formClass}
          noValidate
          autoComplete="off"
          data-asks=""
          {...(dirty ? { "data-changed": "" } : {})}
          onKeyDown={(e) => {
            // From a box of many lines too, where Enter alone is a new line.
            if (e.defaultPrevented || e.key !== "Enter" || !(e.metaKey || e.ctrlKey) || e.nativeEvent.isComposing) return;
            e.preventDefault();
            e.currentTarget.requestSubmit();
          }}
          onSubmit={(e) => {
            e.preventDefault();
            if (!allows) save();
          }}
        >
          {elsewhere.length > 0 && (
            <p className="chatcfg-elsewhere draft-elsewhere" role="status">
              Changed elsewhere: {elsewhere.join(", ")}. Save keeps yours.
            </p>
          )}
          <Leave.Provider value={elsewhereTo}>{children}</Leave.Provider>
        </form>
        {under && <div className="draft-under">{under}</div>}
      </Drawer>
      <Modal
        open={open && leaving !== null}
        title="Discard changes?"
        size="sm"
        onClose={() => setLeaving(null)}
        footer={
          <SheetFoot
            onCancel={() => setLeaving(null)}
            cancelLabel="Keep editing"
            primary={
              <button
                type="button"
                className="btn btn--danger"
                onClick={() => {
                  setLeaving(null);
                  leaving!.then();
                }}
              >
                Discard changes
              </button>
            }
          />
        }
      >
        <p className="chatcfg-leave">{changed.join(", ")}</p>
      </Modal>
    </>
  );
}

/** The thing's verbs give way to Cancel and Save where they stand, and come back once nothing differs. */
function FootSwap({ edits, verbs, foot }: { edits: boolean; verbs: ReactNode; foot: ReactNode }): ReactElement {
  return (
    <div className="foot-swap">
      <AnimatePresence initial={false}>
        <Leaves key={edits ? "edits" : "verbs"} back={false} part>
          <m.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={ease}>
            {edits ? foot : verbs}
          </m.div>
        </Leaves>
      </AnimatePresence>
    </div>
  );
}

/** What else can be done with the thing: its ⋯ in the head. What destroys asks first. */
function SheetMenu({ name, actions }: { name: string; actions: readonly SheetAction[] }): ReactElement {
  const [open, setOpen] = useState(false);
  const [asking, setAsking] = useState<SheetAction | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  useBackCloses(asking !== null, () => setAsking(null), { hangs: true });
  return (
    <>
      <IconButton ref={button} label={`${name}'s actions`} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(true)}>
        <MoreIcon title="" />
      </IconButton>
      <Menu
        open={open}
        onClose={() => setOpen(false)}
        anchor={button}
        label={`${name}'s actions`}
        about={{ name }}
        items={actions.map((a) => ({
          label: a.confirm ? `${a.label}…` : a.label,
          ...(a.danger ? { danger: true, divided: true } : {}),
          ...(a.disabled ? { disabled: true } : {}),
          act: () => {
            setOpen(false);
            if (a.confirm) setAsking(a);
            else void a.act();
          },
        }))}
      />
      <Modal
        open={asking !== null}
        title={asking?.label ?? ""}
        size="sm"
        onClose={() => setAsking(null)}
        footer={
          <SheetFoot
            onCancel={() => setAsking(null)}
            primary={
              <button
                type="button"
                className={asking?.danger ? "btn btn--danger" : "btn btn--primary"}
                onClick={() => {
                  const act = asking!.act;
                  setAsking(null);
                  // From the entry under the question's: what it does may shut the sheet too.
                  offOwnLayer(() => void act());
                }}
              >
                {asking?.confirm?.yes}
              </button>
            }
          />
        }
      >
        <p className="chatcfg-leave">{asking?.confirm?.text}</p>
      </Modal>
    </>
  );
}

/**
 * The thing a sheet is open on, kept for as long as the sheet takes to go,
 * and which opening this is: the key its draft starts afresh by. `again`
 * makes it another opening of the same thing.
 */
export function useOpening<T>(now: T | null | undefined, id: string | undefined): { thing: T | null; open: boolean; opening: number; again: () => void } {
  const [was, setWas] = useState<{ id: string | undefined; opening: number }>({ id, opening: 0 });
  const kept = useRef<T | null>(null);
  const again = useCallback(() => setWas((w) => ({ ...w, opening: w.opening + 1 })), []);
  if (now) kept.current = now;
  if (was.id !== id) setWas({ id, opening: id === undefined ? was.opening : was.opening + 1 });
  return { thing: kept.current, open: Boolean(now), opening: was.opening, again };
}
