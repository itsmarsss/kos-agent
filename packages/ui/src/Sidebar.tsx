import { useEffect, useRef, useState, type MouseEvent, type ReactElement, type RefObject } from "react";
import { AnimatePresence, m } from "motion/react";
import { CalendarIcon, ChevronLeft, ChevronRight, ease, Face, faceLookOf, IconButton, KOS_SEED, type Mood, Menu, NavIcon, RetryIcon, sheetOpen, useDismiss, useEdgeFade, useFocusTrap, useKosLook, useRaise, Leaves, topGround, useTopGround } from "@kos/kit";

import type { KosVersion, Status } from "./api.js";
import { useBackCloses } from "./backcloses.js";
import { Gutter } from "./Gutter.js";
import { RailGroup, useRailFolds } from "./RailGroup.js";
import { hrefFor, NAV, NAV_SECTIONS, navActive, type NavSection, type Route } from "./routes.js";
import { openRoot } from "./navhistory.js";
import { useSide } from "./sideframe.js";
import { holdAcross, PHONE, swipedShut, watchEdgeSwipe } from "./touch.js";
import { commitDay, commitUrl } from "./version.js";

/**
 * The shell's left edge: where you are, where else you can be, and whether
 * KOS is well.
 *
 * It was a top bar with seven tabs, a health badge, the model name, a Search
 * button and a dots menu, and Settings lived in the menu because the bar had
 * run out of room. A column has room: the nav reads top to bottom, the Inbox
 * carries a count, and the status sits at the foot where a glance finds it
 * without it competing with the page title.
 *
 * On a phone the column is a drawer behind a menu button in a slim bar, the
 * way every chat product does it.
 */
/** The drawer's id, for the Menu button that opens it. */
const DRAWER_ID = "side-drawer";
/** The sections folded until the owner opens them, and where the owner's folds are kept: the sidebar's own, apart from the chats rail's. */
const SHUT_SECTIONS: readonly string[] = ["nav.system"];
const FOLDS_KEY = "kos.nav.shut";

type MoreAction = "ask" | "browser" | "refresh" | "snapshot" | "open" | "copy";

/** Where nothing hovers the drawer holds Refresh as a row of its own (touch.css), so More does not say it twice. */
const ownRefresh = (): boolean => typeof matchMedia === "function" && matchMedia("(hover: none)").matches;

/**
 * The More menu's items, each with a line saying what it does; Halt stands
 * apart below them. Quick ask and KOS's browser were rows of their own in
 * the sidebar's foot; each has its keys, the palette and this menu, and the
 * browser comes back as a row of its own while KOS is browsing.
 */
const MORE_ITEMS: { action: MoreAction; label: string; hint?: string; keys?: string; divided?: boolean }[] = [
  { action: "ask", label: "Quick ask", keys: "⌘⇧K" },
  { action: "browser", label: "KOS's browser", keys: "⌘⇧B" },
  { action: "refresh", label: "Refresh", divided: true },
  { action: "snapshot", label: "Back up now", hint: "No restore here yet" },
  { action: "open", label: "Open workspace folder" },
  { action: "copy", label: "Copy workspace path" },
];

/** Whether the drawer is drawn: open, or still sliding back out by its own transition. */
function useDrawn(drawer: RefObject<HTMLElement | null>, open: boolean): boolean {
  const [drawn, setDrawn] = useState(open);
  if (open && !drawn) setDrawn(true);
  useEffect(() => {
    if (open) return undefined;
    let again = false;
    // A finger's hold on it is let go in this same frame, and the slide sets off from there.
    const frame = requestAnimationFrame(() => {
      const slides = drawer.current?.getAnimations?.() ?? [];
      void Promise.allSettled(slides.map((a) => a.finished)).then(() => {
        if (!again) setDrawn(false);
      });
    });
    return () => {
      again = true;
      cancelAnimationFrame(frame);
    };
  }, [open, drawer]);
  return drawn;
}

export function Sidebar({
  route,
  status,
  hidden,
  down,
  inboxCount,
  busy,
  onSearch,
  onAsk,
  onBrowser,
  browsing,
  onRefresh,
  onSnapshot,
  onOpenWorkspace,
  onCopyWorkspace,
  onToggleKill,
  open,
  setOpen,
}: {
  route: Route;
  /** The drawer, on a phone: the page bar's menu button opens it too (PageBarShell). */
  open: boolean;
  setOpen: (open: boolean) => void;
  status: Status | null;
  /** Pages whose module is off (the calendar): their entries are not drawn. */
  hidden?: ReadonlySet<Route["name"]>;
  /** KOS has stopped answering this tab: the status above is from before. */
  down: boolean;
  /** (KOS's face is read from context; see @kos/kit's Face.tsx.) */
  /** Everything waiting on the owner, for the badge beside Inbox. */
  inboxCount: number;
  /** What the shell is doing right now, if anything. */
  busy: string | null;
  onSearch: () => void;
  /** Toggle the quick-question window (the floating aside about the open chat). */
  onAsk: () => void;
  onBrowser: () => void;
  /** KOS has the browser open right now. */
  browsing: boolean;
  onRefresh: () => void;
  onSnapshot: () => void;
  onOpenWorkspace: () => void;
  onCopyWorkspace: () => void;
  onToggleKill: () => void;
}): ReactElement {
  /** KOS's face, in the brand: bouncing when something waits on you, asleep when halted. */
  const kos = useKosLook();
  const kosMood: Mood = inboxCount > 0 ? "needs-you" : status?.halted ? "asleep" : "idle";
  const { spec, column, railed, setRailed } = useSide();
  const drawer = useRef<HTMLElement>(null);
  const drawerTop = useTopGround(drawer);
  /** Where a finger came down on the drawer, and whether it has it: a swipe back toward the edge takes it along and shuts it, as a phone's drawers do. */
  const swipe = useRef<{ x: number; y: number; across?: boolean } | null>(null);
  const [moreOpen, setMoreOpen] = useState(false);
  /** Library open and System folded until the owner says otherwise, remembered as the chats rail's sections are. */
  const folds = useRailFolds(SHUT_SECTIONS, FOLDS_KEY);
  // A window too short for every entry scrolls the list, its edge fading where more is past it; looked at again as System folds.
  const navRef = useEdgeFade<HTMLElement>(undefined, "y", folds.isOpen("nav.system"));
  // And the page you are on is never the entry scrolled out of it: on arriving, and again each time a section above or below it has opened or shut (its height settled, the animation done). The list alone moves, not the window.
  useEffect(() => {
    const nav = navRef.current;
    if (!nav) return undefined;
    const keep = (): void => {
      const here = nav.querySelector<HTMLElement>('[aria-current="page"]');
      if (!here) return;
      const box = nav.getBoundingClientRect();
      const at = here.getBoundingClientRect();
      // Clear of the fade at either end too (styles.css, --fade-y), not drawn under it.
      const fade = parseFloat(getComputedStyle(nav).getPropertyValue("--fade-y")) || 0;
      if (at.bottom > box.bottom - fade) nav.scrollTop += at.bottom - box.bottom + fade;
      else if (at.top < box.top + fade) nav.scrollTop -= box.top + fade - at.top;
    };
    keep();
    if (typeof ResizeObserver !== "function") return undefined;
    const sizes = new ResizeObserver(keep);
    for (const section of nav.children) sizes.observe(section);
    return () => sizes.disconnect();
  }, [route, navRef]);
  const moreRef = useRef<HTMLButtonElement>(null);
  // A swipe in from the left edge opens it, as a phone's drawers do, the drawer coming out with the finger; not over a sheet, which has the page until it shuts.
  useEffect(
    () =>
      watchEdgeSwipe(
        () => {
          if (!sheetOpen()) setOpen(true);
        },
        () => (sheetOpen() ? null : drawer.current),
      ),
    [setOpen],
  );
  // Going somewhere closes the drawer; a route change is the signal.
  useEffect(() => setOpen(false), [route, setOpen]);
  // And so does a window widened past a phone's: the sidebar is there, and the drawer's hold on the page and the keys goes with it.
  useEffect(() => {
    if (!open || typeof window.matchMedia !== "function") return undefined;
    const phone = window.matchMedia(PHONE);
    const widened = (): void => {
      if (!phone.matches) setOpen(false);
    };
    phone.addEventListener?.("change", widened);
    return () => phone.removeEventListener?.("change", widened);
  }, [open, setOpen]);
  useRaise(drawer, open, useDrawn(drawer, open));
  // Back shuts it, as every sheet over the page, rather than leaving the page under it.
  useBackCloses(open, () => setOpen(false));
  // Escape closes the drawer; its backdrop takes the press away.
  useDismiss(open, () => setOpen(false), { away: false, scroll: false, resize: false, escape: "dialog" });
  // Open, the drawer holds the keys as a sheet does, and gives them back to Menu as it shuts.
  useFocusTrap(drawer, open, { onEscape: () => setOpen(false) });

  const failing = status?.unhealthy ?? 0;
  // A status read before KOS stopped answering says nothing about now.
  const healthClass = down ? "health--bad" : status?.halted ? "health--halted" : failing > 0 ? "health--bad" : "health--ok";
  const healthText = down ? "Can't reach KOS" : status?.halted ? "Halted" : failing > 0 ? `${failing} failing` : "All working";
  const actions: Record<MoreAction, () => void> = { ask: onAsk, browser: onBrowser, refresh: onRefresh, snapshot: onSnapshot, open: onOpenWorkspace, copy: onCopyWorkspace };
  const shown = NAV.filter((item) => !hidden?.has(item.route.name));
  const onHome = route.name === "home";
  const link = (item: (typeof NAV)[number]): ReactElement => {
    const active = navActive(item.route, route);
    return (
      <a key={item.label} href={hrefFor(item.route)} className={`side-link${active ? " is-active" : ""}`} aria-current={active ? "page" : undefined} title={item.label}>
        {item.route.name === "calendar" ? <CalendarIcon size={18} /> : <NavIcon name={item.route.name} />}
        <span className="side-label">{item.label}</span>
        {item.route.name === "inbox" && inboxCount > 0 && (
          <>
            <span className={`side-badge${railed ? " side-badge--dot" : ""}`} aria-hidden="true">{railed ? "" : inboxCount}</span>
            <span className="sr-only">, {inboxCount} waiting</span>
          </>
        )}
      </a>
    );
  };
  const section = (id: Exclude<NavSection, "home" | "daily">): ReactElement | null => {
    const items = shown.filter((item) => item.section === id);
    if (items.length === 0) return null;
    // Open while one of its pages is the page, so where you are is never folded away; and always in the rail, whose icons are its own fold.
    const here = items.some((item) => navActive(item.route, route));
    const key = `nav.${id}`;
    return (
      <div className={`side-section side-section--${id}`}>
        <RailGroup title={NAV_SECTIONS[id]} open={here || railed || folds.isOpen(key)} {...(here ? {} : { onToggle: () => folds.toggle(key) })}>
          <div className="side-section-links">{items.map(link)}</div>
        </RailGroup>
      </div>
    );
  };
  const model = status?.routes?.["reasoning"];

  return (
    <>
      <header className="phonebar" data-heads="" onClick={chosen}>
        <PhoneMenuButton inboxCount={inboxCount} open={open} onOpen={() => setOpen(true)} />
        <a className="brand" href={hrefFor({ name: "home" })} title="Overview">
          <Face seed={KOS_SEED} look={faceLookOf(kos)} size={20} mood={kosMood} label="" />
          <span>KOS</span>
        </a>
        {/* A touch screen has no ⌘K: the search is its mark. */}
        <IconButton className="phonebar-search" label="Search" onClick={onSearch}>
          <NavIcon name="search" />
        </IconButton>
      </header>
      <AnimatePresence>{open && <Leaves><m.div ref={topGround} className="side-backdrop" aria-hidden="true" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={ease} onClick={() => setOpen(false)} /></Leaves>}</AnimatePresence>
      <aside
        ref={drawerTop}
        id={DRAWER_ID}
        className={`side${open ? " is-open" : ""}`}
        aria-label={open ? "Menu" : "Sidebar"}
        {...(open ? { role: "dialog", "aria-modal": true } : {})}
        onClick={chosen}
        onTouchStart={(e) => {
          const t = e.touches[0];
          // One finger: a second coming down is a pinch, not a swipe.
          swipe.current = t && e.touches.length === 1 ? { x: t.clientX, y: t.clientY } : null;
        }}
        onTouchMove={(e) => {
          const from = swipe.current;
          const t = e.touches[0];
          if (!open || !from || !t) return;
          const dx = t.clientX - from.x;
          const dy = t.clientY - from.y;
          // Across and toward the edge, more than down: the drawer goes with the finger; a scroll down its list is left alone.
          if (from.across === undefined && Math.hypot(dx, dy) > 8) from.across = dx < 0 && Math.abs(dx) > 1.5 * Math.abs(dy);
          if (from.across) holdAcross(e.currentTarget, dx);
        }}
        onTouchEnd={(e) => {
          const from = swipe.current;
          const t = e.changedTouches[0];
          swipe.current = null;
          if (open && from && t && swipedShut(t.clientX - from.x, t.clientY - from.y)) setOpen(false);
          // Let go once the class says where it goes, so it slides on from the finger rather than back first.
          const el = e.currentTarget;
          if (from?.across) requestAnimationFrame(() => holdAcross(el, null));
        }}
        onTouchCancel={(e) => {
          if (swipe.current?.across) holdAcross(e.currentTarget, null);
          swipe.current = null;
        }}
      >
        <div className="side-brand-row">
          {/* KOS's mark is the home a logo is: the Overview, which says what needs you before you pick a chat. */}
          <a className={`brand side-brand${onHome ? " is-active" : ""}`} href={hrefFor({ name: "home" })} title="Overview" aria-label="KOS, Overview" aria-current={onHome ? "page" : undefined}>
            <Face seed={KOS_SEED} look={faceLookOf(kos)} size={22} mood={kosMood} label="" />
            <span>KOS</span>
          </a>
          {/* Collapse to a rail. Desktop only; on a phone the sidebar is a
              drawer and this button is hidden. */}
          <IconButton className="side-collapse" label={railed ? "Expand sidebar" : "Collapse sidebar"} aria-pressed={railed} title={railed ? "Expand" : "Collapse"} onClick={() => setRailed(!railed)}>
            {railed ? <ChevronRight size={16} /> : <ChevronLeft size={16} />}
          </IconButton>
        </div>
        <nav className="side-nav" aria-label="Main" ref={navRef}>
          <div className="side-section side-section--daily">{shown.filter((item) => item.section === "daily").map(link)}</div>
          {section("library")}
          {section("system")}
        </nav>
        <div className="side-foot">
          {/* The drawer shut first: the search opened under it, and its field never had the keys. */}
          <button
            type="button"
            className="side-link side-search"
            onClick={() => {
              setOpen(false);
              onSearch();
            }}
            title="Search chats, projects, files and memory, or run a command"
          >
            <NavIcon name="search" />
            <span className="side-label">Search</span>
            <kbd>⌘K</kbd>
          </button>
          {/* KOS's browser is in More; while KOS is browsing it is a row here, live, to watch. */}
          {browsing && (
            <button type="button" className="side-link side-search is-live" onClick={onBrowser} title="KOS is browsing: watch">
              <NavIcon name="browser" />
              <span className="side-label">KOS's browser</span>
              <span className="side-live" aria-label="live" />
            </button>
          )}
          <a
            href={hrefFor({ name: "settings" })}
            className={`side-link${route.name === "settings" ? " is-active" : ""}`}
            title="Settings"
          >
            <NavIcon name="settings" />
            <span className="side-label">Settings</span>
          </a>
          {/* On a touch screen only (touch.css), and in More everywhere: the
              pages update live, so there is no pull to refresh, and a finger
              should not need a menu inside the drawer to read them again. */}
          <button
            type="button"
            className="side-link side-search side-refresh"
            onClick={() => {
              setOpen(false);
              onRefresh();
            }}
          >
            <RetryIcon size={16} title="" />
            <span className="side-label">Refresh</span>
          </button>
          <button
            type="button"
            ref={moreRef}
            className="side-link side-more"
            title="More"
            aria-haspopup="menu"
            aria-expanded={moreOpen}
            onClick={() => setMoreOpen((v) => !v)}
          >
            <NavIcon name="more" />
            <span className="side-label">More…</span>
          </button>
          <Menu
            open={moreOpen}
            onClose={() => setMoreOpen(false)}
            anchor={moreRef}
            label="More"
            about={{ name: "KOS" }}
            side={railed ? "right" : "above"}
            align={railed ? "end" : "start"}
            items={[
              ...MORE_ITEMS.filter((item) => !(item.action === "refresh" && ownRefresh())).map((item) => ({ label: item.label, ...(item.hint ? { hint: item.hint } : {}), act: actions[item.action], ...(item.keys ? { keys: item.keys } : {}), ...(item.divided ? { divided: true } : {}) })),
              {
                label: status?.halted ? "Resume KOS" : "Halt KOS",
                ...(status?.halted ? {} : { hint: "Stops every schedule and chat until you resume" }),
                act: onToggleKill,
                danger: true,
                divided: true,
              },
            ]}
          />
          {/* Three states, in the order that matters: stopped, broken, fine.
              The old bar said "Running" regardless, so a job that had been
              failing for two days sat behind a green dot. */}
          <a
            className={`health side-health ${healthClass}`}
            href={hrefFor({ name: "home" })}
            title={failing > 0 ? "Something is failing. The overview says what and for how long." : "Opens the overview"}
          >
            <span className="health-dot" />
            <span className="side-health-text">
              {busy ? `${busy}…` : healthText}
              {/* Its line is kept before the status comes, so the block does not grow under the pointer as it loads. */}
              {status?.engine ? (
                <span className="side-model" title="Each chat's model is on the chip beside its send button; the default is in Settings, Models.">
                  Thinks on {status.engine}
                </span>
              ) : model ? (
                <span className="side-model" title="The model for thinking. Change it in Settings, Models.">
                  Thinks with {model.model}
                </span>
              ) : (
                <span className="side-model" aria-hidden="true">
                  {"\u00a0"}
                </span>
              )}
            </span>
          </a>
          {/* The commit KOS runs, on GitHub: what an update would move from. */}
          {status?.version && <VersionLine version={status.version} />}
        </div>
        {/* Its edge is the owner's to drag; pushed past its narrowest it is the rail, as by the button. */}
        <Gutter
          className="side-handle"
          label="the sidebar"
          value={column.width}
          min={spec.min}
          max={spec.max}
          fallback={spec.fallback}
          grows="right"
          {...column.handle}
          collapsed={railed}
          onCollapse={() => {
            column.fold();
            setRailed(true);
          }}
          onExpand={() => setRailed(false)}
        />
      </aside>
    </>
  );
}

/**
 * A page chosen from the menu: nothing sent you there, so its Back is its
 * parent's and the left edge is the menu's. One opened in a tab of its own is
 * the browser's.
 */
function chosen(e: MouseEvent<HTMLElement>): void {
  const link = e.target instanceof Element ? e.target.closest<HTMLAnchorElement>("a[href^='#']") : null;
  if (!link || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  e.preventDefault();
  openRoot(link.hash);
}

/**
 * The phone's menu button, which opens the sidebar as a drawer. The page bar
 * holds it (PageBarShell), so a phone has one bar; the slim phone bar holds
 * it only on a page with no bar of its own.
 */
export function PhoneMenuButton({ inboxCount, open, onOpen, className = "phonebar-menu" }: { inboxCount: number; open: boolean; onOpen: () => void; className?: string }): ReactElement {
  return (
    <button type="button" className={className} aria-label={inboxCount > 0 ? `Menu, ${inboxCount} waiting` : "Menu"} aria-expanded={open} aria-controls={DRAWER_ID} onClick={onOpen}>
      <span className="phonebar-menu-lines" aria-hidden="true" />
      {inboxCount > 0 && <span className="side-badge side-badge--dot" aria-hidden="true" />}
    </button>
  );
}

/** The footer's version: the short commit, linked when KOS knows where it lives, and its day. */
function VersionLine({ version }: { version: KosVersion }): ReactElement {
  const day = commitDay(version.date);
  const url = commitUrl(version, version.sha);
  const words = (
    <>
      <span className="side-version-sha">{version.short}</span>
      {day && <span> · {day}</span>}
    </>
  );
  const title = `KOS runs commit ${version.short}${version.branch ? ` of ${version.branch}` : ""}${day ? `, from ${day}` : ""}`;
  return url ? (
    <a className="side-version" href={url} target="_blank" rel="noreferrer" title={`${title}. Opens it on GitHub.`}>
      {words}
    </a>
  ) : (
    <span className="side-version" title={title}>
      {words}
    </span>
  );
}
