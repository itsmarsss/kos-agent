import { useId, useState, type ReactElement, type ReactNode } from "react";

/**
 * The pieces a page of settings is drawn with, the same on every surface
 * that has one: a row per setting, the card that holds a group of rows, the
 * strip of facts at the top of a tab, and the danger zone at its foot.
 *
 * A row is its words at the left (the label, any status pills, one line of
 * description) and its control at the right, every control one height. A
 * wide row (a select, a field, a set of chips) drops its control under the
 * words on a narrow window; a switch stays at the right. An item row (an
 * account, a device, a browser) leads with its mark on the same grid.
 */

export interface SettingRowProps {
  label: ReactNode;
  /** What a search names the row by, for the page to find and light it. */
  field?: string;
  /** Status pills after the label: Connected, Changed, Applies after restart, a scope. */
  pills?: ReactNode;
  /** One line under the label. */
  description?: ReactNode;
  /** A longer hint, behind More. */
  more?: ReactNode;
  /** An item's mark (a provider's letter, a device's kind), leading the row. */
  mark?: ReactNode;
  /** A control that wants room (a select, a field, chips): under the words on a narrow window. */
  wide?: boolean;
  /** A row KOS cannot act on where it runs: greyed, its control withheld. */
  off?: boolean;
  /** Under the words, the row's whole width: what an item reads, a command, a step. */
  below?: ReactNode;
  className?: string;
  /** The control, at the right. */
  children?: ReactNode;
}

export function SettingRow({ label, field, pills, description, more, mark, wide = false, off = false, below, className, children }: SettingRowProps): ReactElement {
  const [open, setOpen] = useState(false);
  const moreId = useId();
  const classes = ["setting-row", wide && "setting-row--wide", mark !== undefined && "setting-row--item", off && "setting-row--off", className].filter(Boolean).join(" ");
  return (
    <div className={classes} data-field={field ?? (typeof label === "string" ? label : undefined)}>
      {mark !== undefined && <span className="setting-mark">{mark}</span>}
      <div className="setting-text">
        <div className="setting-label">
          <span className="setting-name">{label}</span>
          {/* One group: past the name's line they wrap together, never one by one. */}
          {pills && <span className="setting-pills">{pills}</span>}
        </div>
        {description && (
          <p className="setting-desc">
            {description}
            {more && (
              <>
                {" "}
                <button type="button" className="setting-more" aria-expanded={open} aria-controls={moreId} onClick={() => setOpen((v) => !v)}>
                  {open ? "Less" : "More"}
                </button>
              </>
            )}
          </p>
        )}
        {more && open && (
          <p className="setting-desc setting-desc--more" id={moreId}>
            {more}
          </p>
        )}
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
  /** A line under the title. */
  sub?: ReactNode;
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
export function SettingsCard({ title, sub, action, note, foot, danger = false, field, className, children }: SettingsCardProps): ReactElement {
  const titleId = useId();
  return (
    <section className={`settings-card${danger ? " settings-card--danger" : ""}${className ? ` ${className}` : ""}`} aria-labelledby={titleId} data-field={field ?? (typeof title === "string" ? title : undefined)}>
      <header className="settings-card-head">
        <div className="settings-card-words">
          <h2 className="settings-card-title" id={titleId}>
            {title}
          </h2>
          {sub && <p className="settings-card-sub">{sub}</p>}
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
}

/** A tab's state at a glance: three facts or so, each a tile, at the top of the tab. */
export function StatusStrip({ facts, label = "At a glance" }: { facts: readonly StatusFact[]; label?: string }): ReactElement {
  return (
    <dl className="status-strip" aria-label={label}>
      {facts.map((f) => (
        <div className="status-tile" key={f.label}>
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
}
