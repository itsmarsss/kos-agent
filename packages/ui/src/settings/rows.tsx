import { IconButton, InfoIcon, Menu, MoreIcon, Pill, ScopePill, SettingRow, Switch, useLongPress, useSheetMode, type InstantControl, type SettingRowProps } from "@kos/kit";
import { useRef, useState, type FormEvent, type ReactElement, type ReactNode, type RefObject } from "react";

import type { RowScope } from "../settingsindex.js";
import { useScope } from "./data.js";
import { rowState } from "./scope.js";

/**
 * A setting row that knows where KOS runs: left out, greyed and explained,
 * or read-only as its scope says (scope.ts), with its scope's pill.
 */
export interface RowProps extends SettingRowProps {
  label: string;
  scope?: RowScope;
  onVm?: "hide" | "explain";
  /** What stands in its place on a VM, said instead of its description when it is greyed. */
  explain?: ReactNode;
  /** The value shown read-only where the VM sets it. */
  fixed?: ReactNode;
}

export function Row({ scope, onVm, explain, fixed, pills, description, children, ...rest }: RowProps): ReactElement | null {
  const { host, showHidden } = useScope();
  const state = rowState(scope, host, onVm, showHidden);
  if (state === "hidden") return null;
  const pill = scope === "this-browser" ? <ScopePill kind="this-browser" /> : state === "explained" ? <ScopePill kind="mac-host" /> : state === "read-only" ? <ScopePill kind="vm-config" /> : null;
  const allPills = pill || pills ? <>{pills}{pill}</> : undefined;
  // How it works is no use where it cannot: no info mark on a greyed row.
  if (state === "explained") return <SettingRow {...rest} about={undefined} off pills={allPills} description={explain ?? description} />;
  if (state === "read-only") return <SettingRow {...rest} pills={allPills} description={description}>{fixed}</SettingRow>;
  return (
    <SettingRow {...rest} pills={allPills} description={description}>
      {children}
    </SettingRow>
  );
}

/** A switch row, saved as it is flipped. */
export function SwitchRow({ control, label, ...rest }: Omit<RowProps, "children"> & { control: InstantControl<boolean> | null }): ReactElement | null {
  return (
    <Row label={label} {...rest}>
      <Switch label={label} on={control?.value ?? false} disabled={!control} onChange={(on) => control?.set(on)} />
    </Row>
  );
}

/**
 * A number, saved on blur or Enter. What is typed is sent as a whole
 * number; the host holds it to its range and the field shows what it kept.
 */
export function NumberRow({ control, label, unit, range, after, ...rest }: Omit<RowProps, "children"> & { control: InstantControl<number> | null; unit?: string; range?: readonly [number, number]; after?: ReactNode }): ReactElement | null {
  const [draft, setDraft] = useState<string | null>(null);
  const shown = draft ?? (control ? String(control.value) : "");
  const commit = (): void => {
    if (draft === null || !control) return;
    const n = Number(draft.trim());
    setDraft(null);
    if (draft.trim() === "" || !Number.isFinite(n)) return;
    control.set(Math.round(n));
  };
  return (
    <Row label={label} {...rest}>
      {/* One box on a phone, the unit inside it: a label, so a press on the unit is a press on the field. */}
      <label className="setting-numbox">
        <input
          className="kos-input setting-num"
          inputMode="numeric"
          aria-label={label}
          disabled={!control}
          value={shown}
          {...(range ? { min: range[0], max: range[1], title: `${range[0].toLocaleString("en")} to ${range[1].toLocaleString("en")}` } : {})}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              commit();
            }
            if (e.key === "Escape") setDraft(null);
          }}
        />
        {/* Always there, so a column of numbers lines up whether each has a unit or not. */}
        <span className="setting-unit" aria-hidden={unit ? undefined : true}>
          {unit}
        </span>
      </label>
      {after}
    </Row>
  );
}

/** A line of text, saved on blur or Enter; Escape puts back what is kept. */
export function TextRow({ control, label, placeholder, mono = false, ...rest }: Omit<RowProps, "children"> & { control: InstantControl<string> | null; placeholder?: string; mono?: boolean }): ReactElement | null {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = (): void => {
    if (draft === null || !control) return;
    setDraft(null);
    control.set(draft.trim());
  };
  return (
    <Row label={label} wide {...rest}>
      <input
        className={`kos-input${mono ? " setting-input--mono" : ""}`}
        aria-label={label}
        spellCheck={false}
        disabled={!control}
        placeholder={placeholder}
        value={draft ?? control?.value ?? ""}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            commit();
          }
          if (e.key === "Escape") setDraft(null);
        }}
      />
    </Row>
  );
}

/**
 * Fields and the buttons that send them, on one line: where it is too short
 * the fields go under one another, and the buttons stay together after them.
 */
export function FieldLine({ acts, problem, onSubmit, children }: { acts: ReactNode; problem?: string | null; onSubmit: (form: HTMLFormElement) => void; children: ReactNode }): ReactElement {
  return (
    <form
      className="setting-line"
      onSubmit={(e: FormEvent<HTMLFormElement>) => {
        e.preventDefault();
        onSubmit(e.currentTarget);
      }}
    >
      {children}
      <span className="setting-line-acts">{acts}</span>
      {problem && (
        <span className="field-error" role="alert">
          {problem}
        </span>
      )}
    </form>
  );
}

/** A key's state in its pill: its last four, or Not set. */
export function KeyPill({ masked }: { masked: string | null | undefined }): ReactElement {
  return masked ? <Pill tone="ok">{masked}</Pill> : <Pill>Not set</Pill>;
}

/**
 * A write-only secret: Replace opens a field with its own Save, and nothing
 * of it is ever held in the page, so there is no Undo. Clear sits beside it
 * when one is set, behind a confirm where losing it would lock the owner out.
 */
export function SecretRow({ label, masked, description, about, save, clear, placeholder, field }: { label: string; masked: string | null | undefined; description?: ReactNode; about?: ReactNode; save: (value: string) => Promise<unknown>; clear?: ReactNode; placeholder?: string; field?: string }): ReactElement {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  return (
    <SettingRow
      label={label}
      {...(field ? { field } : {})}
      pills={<KeyPill masked={masked} />}
      description={description}
      {...(about ? { about } : {})}
      wide={open}
      below={
        open ? (
          <FieldLine
            problem={problem}
            onSubmit={(form) => {
              const input = form.elements.namedItem("value") as HTMLInputElement;
              const value = input.value.trim();
              if (!value) return;
              setBusy(true);
              setProblem(null);
              void save(value).then(
                () => {
                  input.value = "";
                  setOpen(false);
                },
                (err: unknown) => setProblem(err instanceof Error ? err.message : String(err)),
              ).finally(() => setBusy(false));
            }}
            acts={
              <>
                <button type="button" className="btn btn--sm btn--ghost" onClick={() => setOpen(false)}>
                  Cancel
                </button>
                <button type="submit" className="btn btn--sm btn--primary" disabled={busy}>
                  {busy ? "Saving…" : "Save"}
                </button>
              </>
            }
          >
            <input name="value" className="kos-input" type="password" autoComplete="new-password" spellCheck={false} aria-label={`New ${label}`} placeholder={placeholder ?? "Paste it here"} autoFocus />
          </FieldLine>
        ) : undefined
      }
    >
      {!open && (
        <>
          <button type="button" className="btn btn--sm" onClick={() => setOpen(true)}>
            {masked ? "Replace" : "Set"}
          </button>
          {masked && clear}
        </>
      )}
    </SettingRow>
  );
}

/** A note under a card's rows: the VM rule, what is folded away. */
export function Note({ children }: { children: ReactNode }): ReactElement {
  return (
    <>
      <InfoIcon size={15} title="" />
      <span>{children}</span>
    </>
  );
}

/** One choice in a row's ⋯ menu; `confirm` asks in the row before it acts (a remove). */
export interface RowAction {
  label: string;
  /** Done, or an action to ask about first in the row, when only trying it could tell. `also` is what its confirm's tick was left at. */
  act: (also: boolean) => void | Promise<RowAction | void>;
  danger?: boolean;
  disabled?: boolean;
  /** `also`: a second thing it can do at once, off until ticked. */
  confirm?: { text: string; yes: string; also?: string };
}

/** A phone's form of a row: one meta line, at most one note line, and the verbs its controls would have been, first in its menu. */
export interface PhoneRow {
  meta?: ReactNode;
  note?: ReactNode;
  actions?: RowAction[];
}

/** Where a menu's press was, for one a finger still holds as it opens. */
export type Pressed = { x: number; y: number } | undefined;

/** A phone's item row as one press (kit's `SettingRow` `face`): a tap opens its verbs, and so does a finger held on it, as every list's row does. */
export function RowFace({ button, open, label, onOpen }: { button: RefObject<HTMLButtonElement | null>; open: boolean; label: string; onOpen: (at: Pressed) => void }): ReactElement {
  const down = useRef({ x: 0, y: 0 });
  const { by, ...press } = useLongPress(() => onOpen(down.current));
  return (
    <button
      type="button"
      ref={button}
      className="setting-face"
      aria-haspopup="menu"
      aria-expanded={open}
      aria-label={label}
      {...press}
      onPointerDown={(e) => {
        down.current = { x: e.clientX, y: e.clientY };
        press.onPointerDown(e);
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        if (by.current !== "touch") onOpen(undefined);
      }}
      onClick={() => onOpen(undefined)}
    />
  );
}

/**
 * A row of a list (a skill, a server, a module) with its control at the
 * right and the rest in a ⋯ menu. On a phone the row itself is the press for
 * its menu, a control that is not a verb (its switch) still at its end. What cannot be undone asks first, in the
 * row, with Cancel first and focused.
 */
export function MenuRow({ actions, children, below, phone, ...rest }: SettingRowProps & { label: string; actions: RowAction[]; phone?: PhoneRow }): ReactElement {
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState<Pressed>(undefined);
  const [asking, setAsking] = useState<RowAction | null>(null);
  const [also, setAlso] = useState(false);
  const more = useRef<HTMLButtonElement>(null);
  const face = useRef<HTMLButtonElement>(null);
  const label = rest.label;
  const run = (a: RowAction, ticked: boolean): void => void Promise.resolve(a.act(ticked)).then((next) => next && setAsking(next));
  const narrow = useSheetMode();
  // Said its own way on a phone, its controls are verbs in the menu; else they stay on the row.
  const lean = narrow ? phone : undefined;
  const verbs = [...(lean?.actions ?? []), ...actions];
  const menu = (
    <Menu
      open={open}
      onClose={() => setOpen(false)}
      anchor={narrow ? face : more}
      {...(narrow && at ? { at } : {})}
      label={`${label}'s actions`}
      about={{ name: label }}
      items={verbs.map((a, i) => ({
        label: a.confirm ? `${a.label}…` : a.label,
        ...(a.danger ? { danger: true, divided: true } : {}),
        ...(a.disabled ? { disabled: true } : {}),
        ...(lean && !a.danger && i === (lean.actions?.length ?? 0) && i > 0 ? { divided: true } : {}),
        act: () => {
          setOpen(false);
          setAlso(false);
          if (a.confirm) setAsking(a);
          else run(a, false);
        },
      }))}
    />
  );
  return (
    <SettingRow
      {...rest}
      {...(narrow
        ? {
            description: lean?.meta ?? rest.description,
            face: (
              <>
                <RowFace
                  button={face}
                  open={open}
                  label={`${label}: actions`}
                  onOpen={(from) => {
                    setAt(from);
                    setOpen(true);
                  }}
                />
                {menu}
              </>
            ),
          }
        : {})}
      below={
        asking || (lean ? lean.note : below) ? (
          <>
            {lean ? lean.note && <p className="setting-note">{lean.note}</p> : below}
            {asking?.confirm && (
              <div className="setting-confirm" role="alertdialog" aria-label={asking.label}>
                <p className="hint">{asking.confirm.text}</p>
                {asking.confirm.also && (
                  <label className="origin-tick">
                    <input type="checkbox" className="kos-check" checked={also} onChange={(e) => setAlso(e.target.checked)} />
                    <span>{asking.confirm.also}</span>
                  </label>
                )}
                <div className="setting-confirm-acts">
                  <button type="button" className="btn btn--sm btn--ghost" autoFocus onClick={() => setAsking(null)}>
                    Cancel
                  </button>
                  <button
                    type="button"
                    className="btn btn--sm btn--danger"
                    onClick={() => {
                      setAsking(null);
                      run(asking, also);
                    }}
                  >
                    {asking.confirm.yes}
                  </button>
                </div>
              </div>
            )}
          </>
        ) : undefined
      }
    >
      {narrow ? (
        !lean && children
      ) : (
        <>
          {children}
          <IconButton tone="bare" ref={more} label={`More for ${label}`} aria-expanded={open} onClick={() => setOpen((v) => !v)}>
            <MoreIcon size={14} title="" />
          </IconButton>
          {menu}
        </>
      )}
    </SettingRow>
  );
}
