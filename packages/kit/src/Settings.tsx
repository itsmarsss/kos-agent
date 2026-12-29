import { AnimatePresence, m, useReducedMotion } from "motion/react";
import { useId, useLayoutEffect, useState, type ReactElement, type ReactNode } from "react";

import { InfoIcon } from "./icons.js";
import { Collapse, Skeleton } from "./kit.js";
import { useLineBeside } from "./linebeside.js";
import { inPlace, spring } from "./motion.js";
import { useSheetMode } from "./sheetDrag.js";

/**
 * The pieces a page of settings is drawn with, the same on every surface
 * that has one: a row per setting, the card that holds a group of rows, the
 * strip of facts at the top of a tab, and the danger zone at its foot.
 *
 * A row is its words at the left (the label, any status pills, at most one
 * short line of fact) and its control at the right, every control one height. A
 * wide row (a select, a field, a set of chips) drops its control under the
 * words on a narrow window; a switch stays at the right. An item row (an
 * account, a device, a browser) leads with its mark on the same grid.
 */

/**
 * The door to how a thing works. Explanation is never drawn inline, at any
 * width: it waits behind an info mark beside the thing's name (a button, a
 * finger's box, `aria-expanded` over the words it opens), and most things
 * have none. What an owner decides or acts by (a state, a warning, what a
 * press does, what KOS does unasked, what 0 means, what to type) is not
 * explanation: that is the one short line a row or a card may show.
 */
function useAbout(name: ReactNode, about: ReactNode): { mark: ReactNode; open: boolean; id: string } {
  const [open, setOpen] = useState(false);
  const id = useId();
  const mark = about ? (
    <button type="button" className="setting-about" aria-label={typeof name === "string" ? `About ${name}` : "About this"} aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => setOpen((v) => !v)}>
      <InfoIcon size={15} />
    </button>
  ) : null;
  return { mark, open: open && Boolean(about), id };
}

/**
 * Steps a person follows somewhere else (a provider's console, an app's
 * install, a phone's Home Screen): one disclosure, shut until it is asked
 * for, never paragraphs in the row. What is typed or pasted here (a code, a
 * command, a field) stays outside it.
 */
export function HowTo({ label = "How to", children }: { label?: string; children: ReactNode }): ReactElement {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <div className="howto">
      <button type="button" className="howto-head" aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => setOpen((v) => !v)}>
        {label}
      </button>
      <Collapse open={open}>
        <div className="howto-body" id={id}>
          {children}
        </div>
      </Collapse>
    </div>
  );
}

export interface SettingRowProps {
  label: ReactNode;
  /** What a search names the row by, for the page to find and light it. */
  field?: string;
  /** Status pills after the label: Connected, Changed, Applies after restart, a scope. */
  pills?: ReactNode;
  /** One short line under the label, and only a fact to decide or act by: a state, a warning, what a press does, what to type. */
  description?: ReactNode;
  /** How it works, behind the info mark beside the label. */
  about?: ReactNode;
  /** An item's mark (a provider's letter, a device's kind), leading the row. */
  mark?: ReactNode;
  /** A control that wants room (a select, a field, chips): under the words on a narrow window. */
  wide?: boolean;
  /** A row KOS cannot act on where it runs: greyed, its control withheld. */
  off?: boolean;
  /** Under the words, the row's whole width: what an item reads, a command, a step. */
  below?: ReactNode;
  className?: string;
  /** A phone's item row as one press: a button laid over the row that opens its menu, drawn in place of its controls. */
  face?: ReactNode;
  /** The control, at the right. */
  children?: ReactNode;
}

export function SettingRow({ label, field, pills, description, about, mark, wide = false, off = false, below, className, face, children }: SettingRowProps): ReactElement {
  const door = useAbout(label, about);
  const row = useLineBeside();
  const classes = ["setting-row", wide && "setting-row--wide", mark !== undefined && "setting-row--item", off && "setting-row--off", className].filter(Boolean).join(" ");
  return (
    <div ref={row} className={classes} data-field={field ?? (typeof label === "string" ? label : undefined)}>
      {face}
      {mark !== undefined && <span className="setting-mark">{mark}</span>}
      <div className="setting-text">
        <div className="setting-label">
          <span className="setting-title">
            <span className="setting-name">{label}</span>
            {door.mark}
          </span>
          {/* One group: past the name's line they wrap together, never one by one. */}
          {pills && <span className="setting-pills">{pills}</span>}
        </div>
        {description && <p className="setting-desc">{description}</p>}
        <Collapse open={door.open}>
          <p className="setting-desc setting-desc--about" id={door.id}>
            {about}
          </p>
        </Collapse>
      </div>
      {children !== undefined && children !== null && children !== false && <div className="setting-ctl">{children}</div>}
      {below && <div className="setting-below">{below}</div>}
    </div>
  );
}

/** Where a setting means something, as its pill says it. */
export type ScopeKind = "mac-host" | "vm-config" | "this-browser";

export const SCOPE_WORDS: Readonly<Record<ScopeKind, string>> = {
  "mac-host": "Mac host only",
  "vm-config": "Set by the VM",
  "this-browser": "This browser",
};

/** A setting's reach in a word or two, on an outlined capsule: not a state, so not a Pill. */
export function ScopePill({ kind }: { kind: ScopeKind }): ReactElement {
  return <span className={`scope-pill scope-pill--${kind}`}>{SCOPE_WORDS[kind]}</span>;
}

export interface SettingsCardProps {
  title: ReactNode;
  /** One short line under the title, and only a fact to decide or act by: what KOS does unasked, a state, a warning. */
  sub?: ReactNode;
  /** How the group works, behind the info mark beside the title. */
  about?: ReactNode;
  /** At the head's right: Add, a state. */
  action?: ReactNode;
  /** A note under the rows: why a row is greyed, what is hidden here. */
  note?: ReactNode;
  /** A foot under the rows: Show all, a link. */
  foot?: ReactNode;
  /** The danger zone's red edge. */
  danger?: boolean;
  /** What a search names the card by. */
  field?: string;
  className?: string;
  children?: ReactNode;
}

/** A group of rows under its head, divided by hairlines. */
export function SettingsCard({ title, sub, about, action, note, foot, danger = false, field, className, children }: SettingsCardProps): ReactElement {
  const titleId = useId();
  const door = useAbout(title, about);
  return (
    <section className={`settings-card${danger ? " settings-card--danger" : ""}${className ? ` ${className}` : ""}`} aria-labelledby={titleId} data-field={field ?? (typeof title === "string" ? title : undefined)}>
      <header className="settings-card-head">
        <div className="settings-card-words">
          <div className="settings-card-name">
            <h2 className="settings-card-title" id={titleId}>
              {title}
            </h2>
            {door.mark}
          </div>
          {sub && <p className="settings-card-sub">{sub}</p>}
          <Collapse open={door.open}>
            <p className="settings-card-sub" id={door.id}>
              {about}
            </p>
          </Collapse>
        </div>
        {action && <div className="settings-card-action">{action}</div>}
      </header>
      {children}
      {note && <div className="settings-card-note">{note}</div>}
      {foot && <div className="settings-card-foot">{foot}</div>}
    </section>
  );
}

/** What cannot be taken back, last in its tab, each row behind its own confirm. */
export function DangerZone({ children, note }: { children: ReactNode; note?: ReactNode }): ReactElement {
  return (
    <SettingsCard title="Danger zone" danger {...(note ? { note } : {})}>
      {children}
    </SettingsCard>
  );
}

export interface StatusFact {
  label: string;
  value: ReactNode;
  detail?: ReactNode;
  /** A dot before the label: ok, or something waiting on the owner. */
  tone?: "ok" | "warn" | "danger";
  /** A card right under the strip lists the same things: a phone does not say it twice. */
  listed?: boolean;
}

/** How many tabs' skeletons stand where a strip will be: a strip that takes one's place has cards to move, so it opens to its height. */
let stripsWaiting = 0;

const waits = (f: StatusFact): boolean => (f.tone === "warn" || f.tone === "danger") && !f.listed;

/**
 * A tab's state at a glance: three facts or so, each a tile, at the top of
 * the tab. A phone's rows say their own state, so it keeps only the facts
 * that wait on the owner (warn, danger): a consequence is never left out.
 * What a phone keeps comes and goes by opening to its height, never by
 * moving the cards under it at once: when a read brings it after the tab's
 * skeleton, when a later read does, and when what waited is settled. Drawn
 * with the tab (from what was kept of an earlier visit), it is there from
 * the first frame.
 */
export function StatusStrip({ facts, label = "At a glance" }: { facts: readonly StatusFact[]; label?: string }): ReactElement {
  const phone = useSheetMode();
  const still = useReducedMotion();
  const [afterSkeleton] = useState(() => stripsWaiting > 0);
  const strip = (
    <dl className="status-strip" aria-label={label}>
      {facts.map((f) => (
        <div className={`status-tile${waits(f) ? " status-tile--waits" : ""}`} key={f.label}>
          <dt className="label status-tile-label">
            {f.tone && <span className={`status-tile-dot status-tile-dot--${f.tone}`} aria-hidden="true" />}
            {f.label}
          </dt>
          <dd className="status-tile-value">{f.value}</dd>
          {f.detail !== undefined && <dd className="status-tile-detail">{f.detail}</dd>}
        </div>
      ))}
    </dl>
  );
  if (!phone) return strip;
  return (
    <AnimatePresence initial={afterSkeleton}>
      {facts.some(waits) && (
        <m.div
          className="status-kept"
          // Cut to its height only while it travels: at rest nothing of it (a link's finger box) is clipped.
          initial={{ height: 0, opacity: 0, overflow: "hidden" }}
          animate={{ height: "auto", opacity: 1, transition: still ? { duration: 0 } : { height: spring, opacity: inPlace.enter }, transitionEnd: { overflow: "visible" } }}
          exit={{ height: 0, opacity: 0, overflow: "hidden", transition: still ? { duration: 0 } : { height: spring, opacity: inPlace.exit } }}
        >
          {strip}
        </m.div>
      )}
    </AnimatePresence>
  );
}

/** A line of words not read yet: a skeleton in the line, a space in the line's type holding its height. */
function Unread({ width }: { width: string }): ReactElement {
  return (
    <span className="setting-skel">
      <Skeleton className="setting-skel-line" width={width} />
      {"\u00a0"}
    </span>
  );
}

/** A card's rows while they are read: each a row's own box, its label a skeleton, and its line of fact too where the rows read will have one (`fact`). */
export function SettingRowsLoading({ rows = 3, fact = false }: { rows?: number; fact?: boolean }): ReactElement {
  return (
    <>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="setting-row" aria-hidden="true">
          <div className="setting-text">
            <div className="setting-label">
              <Unread width={`${28 - (i % 3) * 5}%`} />
            </div>
            {fact && (
              <p className="setting-desc">
                <Unread width={`${62 - (i % 3) * 9}%`} />
              </p>
            )}
          </div>
        </div>
      ))}
    </>
  );
}

/**
 * Where a tab's settings will be while they are read: the strip's tiles
 * and each card's frame in their own boxes, a card's rows at a row's
 * height, so the tab opens in place. `strip` is how many facts the tab's
 * strip holds (0 for a part of a tab under its own strip), `cards` how
 * many rows each card holds, `detail` whether the strip's tiles will have
 * a line under their value.
 */
export function SettingsLoading({ strip = 3, cards = [4, 3], label = "Loading", detail = true }: { strip?: number; cards?: readonly number[]; label?: string; detail?: boolean }): ReactElement {
  useLayoutEffect(() => {
    if (strip === 0) return;
    stripsWaiting += 1;
    return () => {
      stripsWaiting -= 1;
    };
  }, [strip]);
  return (
    <>
      {strip > 0 && (
        <dl className="status-strip" role="status" aria-label={label}>
          {Array.from({ length: strip }, (_, i) => (
            <div className="status-tile" key={i} aria-hidden="true">
              <dt className="label status-tile-label">
                <Unread width="45%" />
              </dt>
              <dd className="status-tile-value">
                <Unread width="60%" />
              </dd>
              {detail && (
                <dd className="status-tile-detail">
                  <Unread width="75%" />
                </dd>
              )}
            </div>
          ))}
        </dl>
      )}
      {cards.map((rows, i) => (
        <section key={i} className="settings-card" {...(strip === 0 && i === 0 ? { role: "status", "aria-label": label } : { "aria-hidden": true })}>
          {/* The head's box and type, but no heading: a card not read yet has none to say. */}
          <div className="settings-card-head">
            <div className="settings-card-words">
              <div className="settings-card-title">
                <Unread width="9rem" />
              </div>
            </div>
          </div>
          <SettingRowsLoading rows={rows} />
        </section>
      ))}
    </>
  );
}
