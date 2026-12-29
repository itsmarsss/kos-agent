import { useImperativeHandle, useRef, type FocusEvent, type KeyboardEvent, type ReactElement, type ReactNode, type Ref } from "react";

import { CloseIcon, SearchIcon } from "./icons.js";
import { Count, IconButton } from "./kit.js";

/**
 * The head over a group of rows, or a section of a form: its name at the
 * title's size and weight, how many when it counts, an action at its right.
 * Inbox's Approvals, Memory's Everywhere, Projects' KOS's own, a sheet's
 * "When it runs" are this one head, not four.
 */
export function GroupHead({ title, count, said = false, action, as: Tag = "h2", id }: { title: ReactNode; count?: number; /** The page already says this same figure beside its title or on the chosen chip (Count's `said`). */ said?: boolean; action?: ReactNode; as?: "h2" | "h3"; id?: string }): ReactElement {
  return (
    <div className="group-head">
      <Tag className="group-title" id={id}>
        {title}
        {count !== undefined && <Count n={count} said={said} />}
      </Tag>
      {action && <span className="group-action">{action}</span>}
    </div>
  );
}

/**
 * A search box: the glass at its start, an × to clear once there are words,
 * Escape clears too. Its placeholder is "Search <what>", the one pattern,
 * so a page names only what it holds.
 */
export function SearchField({
  value,
  onChange,
  noun,
  label,
  className,
  autoFocus,
  inputRef,
  onKeyDown,
  onBlur,
}: {
  value: string;
  onChange: (v: string) => void;
  noun: string;
  label?: string;
  className?: string;
  autoFocus?: boolean;
  /** The field itself, for a page that focuses it on a key (Settings' /). */
  inputRef?: Ref<HTMLInputElement | null>;
  /** Keys a page reads first (arrows through results); Escape still clears unless it stops it. */
  onKeyDown?: (e: KeyboardEvent<HTMLInputElement>) => void;
  onBlur?: (e: FocusEvent<HTMLInputElement>) => void;
}): ReactElement {
  const input = useRef<HTMLInputElement>(null);
  useImperativeHandle(inputRef, () => input.current!, []);
  return (
    <label className={`search-field${className ? ` ${className}` : ""}`}>
      <SearchIcon />
      <input
        ref={input}
        className="kos-input search-field-input"
        type="search"
        value={value}
        placeholder={`Search ${noun}`}
        aria-label={label ?? `Search ${noun}`}
        autoFocus={autoFocus}
        onChange={(e) => onChange(e.target.value)}
        {...(onBlur ? { onBlur } : {})}
        onKeyDown={(e) => {
          onKeyDown?.(e);
          if (e.defaultPrevented) return;
          if (e.key === "Escape" && value) {
            e.stopPropagation();
            onChange("");
          }
        }}
      />
      {value && (
        <button
          type="button"
          className="search-field-clear"
          aria-label="Clear search"
          onClick={() => {
            onChange("");
            input.current?.focus();
          }}
        >
          <CloseIcon size={12} title="" />
        </button>
      )}
    </label>
  );
}

/**
 * What a page says when what it was asked to open is not there: a project,
 * an artifact, a blob, by the name it was asked for, and the way back. Never
 * the server's own words, and never a skeleton waiting for what will not come.
 */
export function NotFound({ what, name, back }: { what: string; name: string; back?: { label: string; href?: string; onClick?: () => void } }): ReactElement {
  return (
    <div className="not-found" role="status">
      <strong className="empty-title">No {what} called “{name}”</strong>
      {back &&
        (back.href ? (
          <a className="btn btn--sm" href={back.href}>
            {back.label}
          </a>
        ) : (
          <button type="button" className="btn btn--sm" onClick={back.onClick}>
            {back.label}
          </button>
        ))}
    </div>
  );
}

/**
 * The head of a pane beside a chat, a project's or a blob's alike: its mark
 * (a project's tile, a blob's face), its name over its kind, its state at the
 * right, what it is for under them, then whatever the pane adds (how much it
 * holds, its buttons). Over the chat, as a drawer, it has an × to close.
 */
export function PaneHead({ mark, title, sub, pill, tools, desc, onClose, children }: { mark?: ReactNode; title: string; sub?: ReactNode; pill?: ReactNode; tools?: ReactNode; desc?: ReactNode; onClose?: () => void; children?: ReactNode }): ReactElement {
  return (
    <header className="pane-head" data-heads="">
      <div className="pane-head-top">
        {mark && <span className="pane-head-mark">{mark}</span>}
        <div className="pane-head-titles">
          {title && <h2>{title}</h2>}
          {sub && <span className="pane-head-sub">{sub}</span>}
        </div>
        {pill}
        {/* Small verbs in the head's own row (Edit), so the head is not a tall stack. */}
        {(tools || onClose) && (
          <span className="pane-head-tools">
            {tools}
            {/* A pane drawn over the chat, as on a phone, shuts here as a sheet does. */}
            {onClose && (
              <IconButton className="pane-head-close" label="Close" title="Close" onClick={onClose}>
                <CloseIcon size={14} title="" />
              </IconButton>
            )}
          </span>
        )}
      </div>
      {desc && <p className="pane-head-desc">{desc}</p>}
      {children}
    </header>
  );
}
