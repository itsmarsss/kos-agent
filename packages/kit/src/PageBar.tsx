import { createContext, useContext, useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactElement, type ReactNode, type Ref, type RefObject, type DragEvent } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, m } from "motion/react";

import { ChevronDown, ChevronLeft, MoreIcon, PlusIcon, SearchIcon } from "./icons.js";
import { Count, IconButton, type DotState } from "./kit.js";
import { Menu, menuPlace, type MenuAbout, type MenuItem } from "./Menu.js";
import { ease, float } from "./motion.js";
import { SearchField } from "./PageParts.js";
import { Leaves } from "./Leaves.js";
import { Tooltip, type TooltipAnchorProps } from "./Tooltip.js";
import { useDismiss } from "./useDismiss.js";
import { goTo } from "./onehistory.js";

/**
 * The one head every page has: a 48 px bar (52 on a phone) that says where
 * the page sits and what can be done on it, and sticks as the page scrolls.
 *
 * Back, only when the page was opened from another; the page's parents as a
 * breadcrumb, then its own title; one status chip, only while something asks for
 * attention; then the actions, the primary last, and a ⋯ for the rest. What
 * a page used to say under its title (a sentence, a kind, a version, a time)
 * is in a details card the title opens. Nine heads had grown, at four title
 * sizes and four heights; this is the one (docs/components.md, Page bar).
 *
 * On a phone it is the window's only bar: the shell hands it its menu button
 * (`PageBarShell`), which takes the leading place when there is no back, and
 * the parents fold away behind a long press on back.
 */

/** A parent of the page, in the bar's breadcrumb: a link, or a press. */
export interface Crumb {
  label: string;
  href?: string;
  onClick?: () => void;
  /** A small mark before the label: a project's tile, a blob's face. */
  mark?: ReactNode;
  /** The parent takes a drop (a file dragged onto a folder of its path): its handlers, and whether something is over it now. */
  drop?: { onDragOver: (e: DragEvent) => void; onDragLeave: (e: DragEvent) => void; onDrop: (e: DragEvent) => void; over?: boolean };
}

/** What asks for attention now; nothing else earns a chip. */
export type StatusTone = "saving" | "saved" | "editing" | "working" | "live" | "needs" | "warn" | "failed" | "off";

const TONE_WORDS: Record<StatusTone, string> = { saving: "Saving", saved: "Saved", editing: "Editing", working: "Working", live: "Live", needs: "Needs you", warn: "Check", failed: "Failed", off: "Off" };
const TONE_DOTS: Record<StatusTone, DotState> = { saving: "working", saved: "on", editing: "unread", working: "working", live: "on", needs: "needs-you", warn: "needs-you", failed: "error", off: "off" };

/** A row of the ⋯ menu. `narrow` ones are on the bar's row itself while it has the room, and in the menu only when it does not. */
export interface OverflowItem extends MenuItem {
  narrow?: boolean;
}

/** A page's search, as the bar holds it. */
export interface PageSearch {
  value: string;
  onChange: (value: string) => void;
  /** What the page holds, for "Search <noun>": "projects", "the trash". */
  noun: string;
  /** Escape in the field: it clears, then this (a list takes the focus back). */
  onEscape?: () => void;
  /** The page's own keys in the field, ahead of Escape: its results walked and chosen (Settings). */
  onKeyDown?: (e: KeyboardEvent<HTMLInputElement>) => void;
}

/** What the details card says: a line about the page, then its facts. */
export interface PageDetails {
  about?: ReactNode;
  facts?: { label: string; value: ReactNode }[];
  /** Anything more, under the facts. */
  children?: ReactNode;
}

/** Inside a details card: shuts it and gives the focus back to what opened it, for a choice made in it (a calendar's day). Outside one, nothing. */
const DetailsShut = createContext<() => void>(() => undefined);
export const useDetailsClose = (): (() => void) => useContext(DetailsShut);

/** A bar's Back. `leave` is asked first (words not saved): it runs what it is given and answers true, or answers that the owner stays. */
export interface PageBack {
  label: string;
  onBack: () => void;
  leave?: (go: () => void) => Promise<boolean>;
}

/** What a bar's Back does now, for the pull from the left edge to do the same. */
export interface BarPress {
  /** Goes, asking nothing. */
  go: () => void;
  /** The page's `leave`, where it has one. */
  ask: PageBack["leave"];
  toSender: boolean;
}

/**
 * What the shell gives every bar: on a phone the menu button that opens the
 * sidebar, and the page that sent you here (`sender`), which a bar's Back is
 * named for and goes to in place of its own. `always` gives one to a bar with
 * no Back of its own (a phone's). `press` holds what each bar's Back does, the
 * last drawn last (a row's page has a bar of its own over its list's).
 */
export const PageBarShell = createContext<{ menu?: ReactNode; sender?: (Omit<PageBack, "leave"> & { always: boolean }) | undefined; press?: RefObject<BarPress[]> }>({});

/** A page's `leave`, for as long as the page is shown: a late answer (a slow save) never takes away the page the owner has gone on to. */
function whileHere(leave: NonNullable<PageBack["leave"]>): NonNullable<PageBack["leave"]> {
  return async (go) => {
    const asked = window.location.hash;
    let went = false;
    await leave(() => {
      if (window.location.hash !== asked) return;
      went = true;
      go();
    });
    return went;
  };
}

/** The Back a bar shows: to the page that sent you here, else the page's own. */
export function useBarBack(own: PageBack | undefined): PageBack | undefined {
  const { sender, press } = useContext(PageBarShell);
  const toSender = sender !== undefined && (own !== undefined || sender.always);
  const to = toSender ? sender : own;
  const latest = useRef<Omit<BarPress, "toSender"> | undefined>(undefined);
  const ask = own?.leave && whileHere(own.leave);
  latest.current = to && { go: to.onBack, ask };
  const has = to !== undefined;
  useEffect(() => {
    if (!press || !has) return undefined;
    const mine: BarPress = {
      go: () => latest.current?.go(),
      get ask() {
        return latest.current?.ask;
      },
      toSender,
    };
    press.current = [...press.current, mine];
    return () => {
      press.current = press.current.filter((p) => p !== mine);
    };
  }, [press, has, toSender]);
  return to && { label: to.label, onBack: () => (ask ? void ask(to.onBack) : to.onBack()) };
}

/**
 * At this window width and under the bar draws no crumbs (kit.css): the
 * parents are behind a long press on back, so a page with parents gives the
 * bar a `back` there. `useCrumbsFolded` says whether the window is that narrow.
 */
export const CRUMBS_FOLD = 860;

export function useCrumbsFolded(): boolean {
  const query = `(max-width: ${CRUMBS_FOLD}px)`;
  const read = (): boolean => typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia(query).matches;
  const [folded, setFolded] = useState(read);
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return undefined;
    const media = window.matchMedia(query);
    const change = (): void => setFolded(media.matches);
    media.addEventListener("change", change);
    change();
    return () => media.removeEventListener("change", change);
  }, [query]);
  return folded;
}

/** Below this width the bar keeps one line by putting the `narrow` items in its menu and dropping `page-bar-wide` actions. */
export const NARROW_BAR = 560;
const HOLD_MS = 500;
const FOCUSABLE = "a[href], button:not([disabled]), input:not([disabled]), select, textarea, [tabindex]:not([tabindex='-1'])";

/** A page's state, as a chip by its title. */
export interface PageStatus {
  tone: StatusTone;
  word?: string;
  /** The whole of what `word` rounds, as StatusChip's. */
  exact?: string;
  /** The chip is a button that opens the details card, where the state's actions are (a chat's outside-text warning). */
  opensDetails?: boolean;
  /** The chip is a button that goes to what the state asks for on the page itself. */
  onPress?: () => void;
}

export interface PageBarProps {
  title: string;
  /** A mark before the title: an artifact's kind, a chat's face. */
  mark?: ReactNode;
  /** How many the page holds, beside its title. */
  count?: number;
  /** A few muted words after the title that say there is more in its details (a chat's brief). */
  hint?: string;
  /** The page's parents, the root first; the title ends them. */
  crumbs?: Crumb[];
  /** Only when the page was opened from another. */
  back?: PageBack;
  /** The page's own control before the crumbs (the chats' list toggle). */
  lead?: ReactNode;
  /** Two only where neither may hide the other: a chat waits on you, and it read outside text. One of them opens the details. */
  status?: PageStatus | readonly PageStatus[];
  details?: PageDetails;
  /** The title opens nothing: only the chip does, its card hung from it (a chat, whose facts are in its ⋯). */
  titleStill?: boolean;
  /** Where the page allows it: a double click on the title, or Rename in ⋯, edits it in place. */
  onRename?: (title: string) => void | Promise<void>;
  search?: PageSearch;
  /** Controls right after the title that move what it names (a calendar's Today and arrows); a `page-bar-wide` one leaves when the bar narrows. */
  beside?: ReactNode;
  /** Buttons at the right, before the ⋯; a `page-bar-wide` one leaves the row when it narrows. */
  actions?: ReactNode;
  /** The one primary action, last, after the ⋯. */
  primary?: ReactNode;
  menu?: OverflowItem[];
  /** Rows of the menu's own after its items (a confirm). */
  menuRows?: ReactNode;
  className?: string;
  ref?: Ref<HTMLElement>;
}

/** Whether the bar is narrow, for the button in it that makes something. */
const InNarrowBar = createContext(false);

/**
 * The button that makes a new one of what a page lists, as the bar's
 * `primary`: its words, and in a narrow bar a + alone, so the title keeps its
 * room beside it. The same one with its words in the page's EmptyState.
 */
export function NewButton({ label, onClick }: { label: string; onClick: () => void }): ReactElement {
  const narrow = useContext(InNarrowBar);
  // One button at both widths, its words there though not seen: the focus on it stays as the bar narrows.
  return (
    <button type="button" className={narrow ? "icon-btn" : "btn btn--primary"} title={narrow ? label : undefined} onClick={onClick}>
      {narrow && <PlusIcon size={16} title="" />}
      <span className={narrow ? "sr-only" : undefined}>{label}</span>
    </button>
  );
}

export function PageBar(props: PageBarProps): ReactElement {
  const { title, crumbs = [], details, onRename, menu = [] } = props;
  const shell = useContext(PageBarShell);
  const back = useBarBack(props.back);
  const bar = useRef<HTMLElement | null>(null);
  const chip = useRef<HTMLButtonElement>(null);
  const states = [props.status ?? []].flat();
  const narrow = useNarrow(bar);
  const stuck = useStuck(bar);
  const [renaming, setRenaming] = useState(false);
  const [cardOpen, setCardOpen] = useState(false);
  /** Narrow, the search is a button until pressed, then the field in the title's place. */
  const [searchOpen, setSearchOpen] = useState(false);
  const searching = narrow && props.search !== undefined && (searchOpen || props.search.value !== "");

  const items: OverflowItem[] = menu.filter((item) => !item.narrow || narrow);
  // Rename first, the page's own verbs after it, the danger group last (the page orders its own).
  if (onRename) items.unshift({ label: "Rename", act: () => setRenaming(true) });
  /** Renaming ended by a key: the focus goes back to the title rather than to the page's body. */
  const endRename = (byKey: boolean): void => {
    setRenaming(false);
    if (byKey) requestAnimationFrame(() => bar.current?.querySelector<HTMLElement>(".page-bar-title-btn:not(.page-bar-title-btn--still), .page-bar-title")?.focus());
  };

  return (
    <header
      ref={(el) => {
        bar.current = el;
        if (typeof props.ref === "function") props.ref(el);
        else if (props.ref) (props.ref as { current: HTMLElement | null }).current = el;
      }}
      data-heads=""
      className={["page-bar", stuck && "is-stuck", searching && "is-searching", props.className].filter(Boolean).join(" ")}
      data-narrow={narrow || undefined}
    >
      <div className="page-bar-lead">
        {back ? <BackButton back={back} crumbs={crumbs} name={props.title} /> : shell.menu}
        {props.lead}
      </div>
      <div className="page-bar-where">
        {crumbs.length > 0 && <Crumbs crumbs={crumbs} />}
        {renaming && onRename ? (
          <RenameField title={title} onRename={onRename} onDone={endRename} />
        ) : (
          <Title title={title} mark={props.mark} count={props.count} hint={props.hint} details={props.titleStill ? undefined : details} open={cardOpen} setOpen={setCardOpen} onRename={onRename ? () => setRenaming(true) : undefined} />
        )}
        {/* The state that asks for attention, right after what it is about; one that says more in the details opens them. */}
        {states.map((s) => (
          <StatusChip key={s.word ?? s.tone} ref={s.opensDetails ? chip : undefined} tone={s.tone} word={s.word} exact={s.exact} {...(s.onPress ? { onOpen: s.onPress, inPage: true } : s.opensDetails && details ? { onOpen: () => setCardOpen(true) } : {})} />
        ))}
        {props.titleStill && details && <DetailsCard open={cardOpen} onClose={() => setCardOpen(false)} anchor={chip} title={title} details={details} />}
        {props.beside && <span className="page-bar-beside">{props.beside}</span>}
      </div>
      <div className="page-bar-acts">
        {props.search &&
          (narrow && !searching ? (
            <IconButton label={`Search ${props.search.noun}`} onClick={() => setSearchOpen(true)}>
              <SearchIcon size={15} title="" />
            </IconButton>
          ) : (
            <SearchField className="page-bar-search" value={props.search.value} onChange={props.search.onChange} noun={props.search.noun} autoFocus={searchOpen} onBlur={() => setSearchOpen(false)} {...(props.search.onEscape || props.search.onKeyDown ? { onKeyDown: searchKeys(props.search) } : {})} />
          ))}
        {props.actions}
        {(items.length > 0 || props.menuRows) && <OverflowMenu items={items} about={{ name: props.title, mark: props.mark }}>{props.menuRows}</OverflowMenu>}
        <InNarrowBar.Provider value={narrow}>{props.primary}</InNarrowBar.Provider>
      </div>
    </header>
  );
}

/** The page's parents, the root first, each a link (or a press), "/" after each: the title follows it, outside the landmark. */
export function Crumbs({ crumbs, label = "Breadcrumb" }: { crumbs: Crumb[]; label?: string }): ReactElement {
  return (
    <nav className="crumbs" aria-label={label}>
      <ol>
        {crumbs.map((c, i) => {
          const words = (
            <>
              {c.mark && <span className="crumb-mark" aria-hidden="true">{c.mark}</span>}
              <span>{c.label}</span>
            </>
          );
          const { over = false, ...drop } = c.drop ?? {};
          const cls = `crumb-link${over ? " is-drop" : ""}`;
          return (
            <li key={`${i}:${c.label}`} className="crumb">
              {c.href ? (
                <a className={cls} href={c.href} onClick={c.onClick ? (e) => (e.preventDefault(), c.onClick!()) : undefined} {...drop}>
                  {words}
                </a>
              ) : c.onClick ? (
                <button type="button" className={cls} onClick={c.onClick} {...drop}>
                  {words}
                </button>
              ) : (
                <span className="crumb-link crumb-link--still">{words}</span>
              )}
              <span className="crumb-sep" aria-hidden="true">
                /
              </span>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

/**
 * One state that asks for attention, as a chip: a dot and its word, said to a
 * screen reader as it changes. `quiet` for a row's state at its trail: the
 * same chip, read with its row rather than announced, so a list that polls
 * does not talk over the page. `exact` is the whole of what the word rounds
 * ("49m left", "Expires at 3:42 PM"): its tooltip, and said after its word.
 */
export function StatusChip({ tone, word, exact, onOpen, inPage = false, quiet = false, ref }: { tone: StatusTone; word?: string | undefined; exact?: string | undefined; onOpen?: () => void; /** `onOpen` goes somewhere on the page, and opens nothing over it. */ inPage?: boolean; quiet?: boolean; ref?: Ref<HTMLButtonElement> }): ReactElement {
  const inner = (
    <>
      <span className={`status-dot status-dot--${TONE_DOTS[tone]}`} aria-hidden="true" />
      <span className="status-chip-word">{word ?? TONE_WORDS[tone]}</span>
      {exact && <span className="sr-only">, {exact}</span>}
    </>
  );
  const still = (
    <span className={`status-chip status-chip--${tone}`} {...(quiet ? {} : { role: "status" })}>
      {inner}
    </span>
  );
  return onOpen ? (
    <span role="status" className="status-chip-wrap">
      <button ref={ref} type="button" className={`status-chip status-chip--${tone} status-chip--opens`} {...(inPage ? {} : { "aria-haspopup": "dialog" as const })} onClick={onOpen}>
        {inner}
      </button>
    </span>
  ) : exact ? (
    <Tooltip tip={exact}>{still as ReactElement<TooltipAnchorProps>}</Tooltip>
  ) : (
    still
  );
}

/** The ⋯ and the menu it opens: the page's verbs that are not on the row. */
export function OverflowMenu({ items, label = "More", about, children }: { items: MenuItem[]; label?: string; about?: MenuAbout; children?: ReactNode }): ReactElement {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  return (
    <>
      <IconButton ref={button} className="page-bar-more" label={label} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        <MoreIcon title="" />
      </IconButton>
      <Menu open={open} onClose={() => setOpen(false)} label={label} anchor={button} items={items} {...(about ? { about } : {})}>
        {children}
      </Menu>
    </>
  );
}

function Title({ title, mark, count, hint, details, open, setOpen, onRename }: { title: string; mark: ReactNode; count: number | undefined; hint: string | undefined; details: PageDetails | undefined; open: boolean; setOpen: (open: boolean | ((was: boolean) => boolean)) => void; onRename: (() => void) | undefined }): ReactElement {
  const button = useRef<HTMLButtonElement>(null);
  const cardId = useId();
  const words = (
    <>
      {mark && <span className="page-bar-mark">{mark}</span>}
      <span className="page-bar-title-text">{title}</span>
      {count !== undefined && <Count n={count} />}
      {/* Seen, not read: the card it opens says the whole of it. */}
      {hint && (
        <span className="page-bar-hint" aria-hidden="true">
          {hint}
        </span>
      )}
    </>
  );
  const rename = onRename
    ? () => {
        setOpen(false);
        onRename();
      }
    : undefined;
  return (
    <h1 className="page-bar-title" tabIndex={-1} onDoubleClick={rename} title={rename ? `${title}. Double-click to rename.` : undefined}>
      {details ? (
        <>
          <button
            ref={button}
            type="button"
            className="page-bar-title-btn"
            aria-expanded={open}
            aria-controls={open ? cardId : undefined}
            aria-haspopup="dialog"
            // The second press of a double click renames; it does not shut the card it just opened.
            onClick={(e) => e.detail < 2 && setOpen((v) => !v)}
            onKeyDown={(e) => {
              if (e.key === "F2" && rename) {
                e.preventDefault();
                rename();
              }
            }}
          >
            {words}
            <span className="page-bar-caret">
              <ChevronDown size={12} title="" />
            </span>
          </button>
          <DetailsCard id={cardId} open={open} onClose={() => setOpen(false)} anchor={button} title={title} details={details} />
        </>
      ) : (
        <span className="page-bar-title-btn page-bar-title-btn--still">{words}</span>
      )}
    </h1>
  );
}

/**
 * What a page is, beyond its name: a line about it and its facts (kind,
 * owner, saved, version, who made it). Opened from the title by a press,
 * Enter or Space; the focus goes in, Escape or a press away shuts it and the
 * focus goes back to the title.
 */
export function DetailsCard({ id, open, onClose, anchor, title, details }: { id?: string; open: boolean; onClose: () => void; anchor: RefObject<HTMLElement | null>; title: string; details: PageDetails }): ReactElement {
  return createPortal(<AnimatePresence>{open && <Leaves><DetailsBox id={id} onClose={onClose} anchor={anchor} title={title} details={details} /></Leaves>}</AnimatePresence>, document.body);
}

function DetailsBox({ id, onClose, anchor, title, details }: { id: string | undefined; onClose: () => void; anchor: RefObject<HTMLElement | null>; title: string; details: PageDetails }): ReactElement {
  const box = useRef<HTMLDivElement>(null);
  const [spot, setSpot] = useState<{ left: number; top: number } | null>(null);
  useDismiss(true, onClose, { inside: [box, anchor], by: anchor, escape: false });
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const place = menuPlace({ width: el.offsetWidth, height: el.offsetHeight }, anchor.current?.getBoundingClientRect() ?? null, undefined, "below", "start");
    setSpot({ left: place.left, top: place.top });
  }, [anchor]);
  const placed = spot !== null;
  useLayoutEffect(() => {
    if (!placed) return;
    // The focus goes to what in it asks for it (`data-autofocus`: a month's picked day, the vault's passphrase field inside a marked form), else the card itself.
    const marked = box.current?.querySelector<HTMLElement>("[data-autofocus]");
    const field = marked?.matches("input, textarea, select, button") ? marked : marked?.querySelector<HTMLElement>("input, textarea, select, button");
    (field ?? box.current)?.focus({ preventScroll: true });
  }, [placed]);
  const shut = (back: boolean): void => {
    onClose();
    if (back) anchor.current?.focus();
  };
  const keys = (e: KeyboardEvent<HTMLDivElement>): void => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      shut(true);
      return;
    }
    if (e.key !== "Tab") return;
    // Drawn at the body, the card is last in the page: Tab past its ends goes back to the bar, Shift to the title, on to what follows it.
    const inside = [...(box.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])];
    const at = inside.indexOf(document.activeElement as HTMLElement);
    const leaving = e.shiftKey ? at <= 0 : at === inside.length - 1;
    if (!leaving) return;
    e.preventDefault();
    if (e.shiftKey) return shut(true);
    const from = anchor.current;
    onClose();
    const order = [...document.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => !box.current?.contains(el));
    const next = from ? order[order.indexOf(from) + 1] : undefined;
    (next ?? from)?.focus();
  };
  return (
    <m.div
      ref={box}
      id={id}
      className="details-card kos-pop"
      role="dialog"
      aria-label={`About ${title}`}
      tabIndex={-1}
      style={spot ?? { left: 0, top: 0, visibility: "hidden" }}
      variants={float}
      initial="hidden"
      animate="show"
      exit="hidden"
      transition={ease}
      onKeyDown={keys}
      onBlur={(e) => {
        // Tabbing out of it shuts it, as a menu's Tab does.
        const next = e.relatedTarget;
        if (next instanceof Node && !box.current?.contains(next) && !anchor.current?.contains(next)) shut(false);
      }}
    >
      <p className="details-card-title">{title}</p>
      {details.about && <p className="details-card-about">{details.about}</p>}
      {details.facts && details.facts.length > 0 && (
        <dl className="details-card-facts">
          {details.facts.map((f) => (
            <div key={f.label}>
              <dt>{f.label}</dt>
              <dd>{f.value}</dd>
            </div>
          ))}
        </dl>
      )}
      <DetailsShut.Provider value={() => shut(true)}>{details.children}</DetailsShut.Provider>
    </m.div>
  );
}

function RenameField({ title, onRename, onDone }: { title: string; onRename: (title: string) => void | Promise<void>; onDone: (byKey: boolean) => void }): ReactElement {
  const [value, setValue] = useState(title);
  const input = useRef<HTMLInputElement>(null);
  const settled = useRef(false);
  useEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, []);
  const finish = (save: boolean, byKey: boolean): void => {
    if (settled.current) return;
    settled.current = true;
    const next = value.trim();
    if (save && next && next !== title) void onRename(next);
    onDone(byKey);
  };
  return (
    <input
      ref={input}
      className="page-bar-rename"
      aria-label="Title"
      value={value}
      maxLength={200}
      onChange={(e) => setValue(e.target.value)}
      onBlur={() => finish(true, false)}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          finish(true, true);
        } else if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          finish(false, true);
        }
      }}
    />
  );
}

/** Back, and on a long press (or a right click) the page's parents to go to instead, under the page's `name` on a phone. */
export function BackButton({ back, crumbs, name }: { back: { label: string; onBack: () => void }; crumbs: Crumb[]; name: string }): ReactElement {
  const button = useRef<HTMLButtonElement>(null);
  const [parents, setParents] = useState(false);
  const timer = useRef(0);
  const held = useRef(false);
  const links = crumbs.filter((c) => c.href || c.onClick);
  const hold = (): void => {
    if (!links.length) return;
    held.current = false;
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      held.current = true;
      setParents(true);
    }, HOLD_MS);
  };
  const release = (): void => window.clearTimeout(timer.current);
  useEffect(() => release, []);
  return (
    <>
      <IconButton
        ref={button}
        className="page-bar-back"
        label={back.label}
        onPointerDown={hold}
        onPointerUp={release}
        onPointerLeave={release}
        onPointerCancel={release}
        onContextMenu={(e) => {
          if (!links.length) return;
          e.preventDefault();
          release();
          held.current = true;
          setParents(true);
        }}
        onClick={() => {
          // The press that ended a hold opened the parents; it does not also go back.
          if (held.current) {
            held.current = false;
            return;
          }
          back.onBack();
        }}
      >
        <ChevronLeft size={16} title="" />
      </IconButton>
      <Menu
        open={parents}
        onClose={() => setParents(false)}
        label="Go to"
        about={{ name }}
        anchor={button}
        align="start"
        items={links.map((c) => ({ label: c.label, act: () => (c.onClick ? c.onClick() : goTo(c.href!.replace(/^#/, ""))) }))}
      />
    </>
  );
}

/** The keys of a page that steers the bar's search: its own, then Escape, the words cleared and the page's move. */
function searchKeys(search: PageSearch): (e: KeyboardEvent<HTMLInputElement>) => void {
  return (e) => {
    search.onKeyDown?.(e);
    if (e.defaultPrevented || e.key !== "Escape") return;
    e.preventDefault();
    search.onChange("");
    search.onEscape?.();
  };
}

/** Whether the bar has less room than one line of everything needs. */
function useNarrow(bar: RefObject<HTMLElement | null>): boolean {
  const [narrow, setNarrow] = useState(false);
  useLayoutEffect(() => {
    const el = bar.current;
    if (!el) return;
    const read = (): void => setNarrow(el.getBoundingClientRect().width > 0 && el.getBoundingClientRect().width < NARROW_BAR);
    read();
    if (typeof ResizeObserver === "undefined") return;
    const watch = new ResizeObserver(read);
    watch.observe(el);
    return () => watch.disconnect();
  }, [bar]);
  return narrow;
}

/** Whether the page has scrolled under the bar: its hairline shows only then. */
function useStuck(bar: RefObject<HTMLElement | null>): boolean {
  const [stuck, setStuck] = useState(false);
  useEffect(() => {
    const el = bar.current;
    if (!el) return;
    // The page's own scroller, while it scrolls: a phone's row page floats in a box of its own only while it moves, and is the window's at rest.
    const own = scrollerOf(el);
    const read = (): void => {
      const box = own && own.isConnected && /auto|scroll/.test(getComputedStyle(own).overflowY) ? own : null;
      setStuck((box ? box.scrollTop : window.scrollY) > 0);
    };
    read();
    own?.addEventListener("scroll", read, { passive: true });
    window.addEventListener("scroll", read, { passive: true });
    return () => {
      own?.removeEventListener("scroll", read);
      window.removeEventListener("scroll", read);
    };
  }, [bar]);
  return stuck;
}

/** The nearest box that scrolls the bar's page, or none for the window. */
function scrollerOf(el: HTMLElement): HTMLElement | null {
  for (let at = el.parentElement; at; at = at.parentElement) {
    const { overflowY } = getComputedStyle(at);
    if (overflowY === "auto" || overflowY === "scroll") return at;
  }
  return null;
}
