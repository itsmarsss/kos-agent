import { useEffect, useLayoutEffect, useRef, useState, type ComponentPropsWithRef, type ReactElement, type ReactNode } from "react";

import { Field } from "./Field.js";
import { EyeIcon, EyeOffIcon } from "./icons.js";
import { Count, IconButton, Tag } from "./kit.js";
import { useSheetMode } from "./sheetDrag.js";

/**
 * The two pieces a secret is edited with. A secret's value goes one way:
 * typed into a SecretField, read from the form on submit, cleared. It is
 * never held in React state, never drawn back, never prefilled; what an
 * existing one shows is its hint ("•••• 4242").
 */

export interface SecretFieldProps {
  label: string;
  /** The form field's name: what `takeSecretValues` keys the value by. */
  name: string;
  /** What is kept already, said safely: "•••• 4242". */
  hint?: string;
  /** A value is kept already, so a blank means unchanged. */
  set?: boolean;
  /** Not a secret to look at (a username, an expiry): shown as typed, still write-only. */
  plain?: boolean;
  multiline?: boolean;
  required?: boolean;
  disabled?: boolean;
  placeholder?: string;
  inputMode?: "text" | "numeric";
  /** Put in the field once, on mount, from what the owner just typed elsewhere; never from the server. */
  seed?: string;
  autoFocus?: boolean;
  help?: ReactNode;
  /** A passphrase being set: told to the browser as a new password, so it is never offered back or filled in. */
  newPassword?: boolean;
  /** What is wrong with it, said under it in place of the help. */
  error?: string | null;
}

/**
 * Whether this browser masks a text field by CSS. Where it does, a masked
 * field is a text field: a password field is what a password manager offers
 * to save, and this is not the owner's login. Where it does not, it falls
 * back to a password field marked as a new password.
 */
export function masksText(): boolean {
  return typeof CSS !== "undefined" && typeof CSS.supports === "function" && CSS.supports("-webkit-text-security", "disc");
}

/** A hint as every field and row shows it: the dots, a space, then what may be shown ("•••• 4242"). */
export function hintWords(hint: string): string {
  return hint.replace(/^(•+)\s*(?=[^•\s])/, "$1 ");
}

/** Where a SecretField is in the DOM, so a form's values can be read and cleared without passing through state. */
const SECRET_ATTR = "data-secret";

/** Put on what is shown once or for a moment: an app's key, a pairing code, a secret revealed. */
export const SHOWN_ONCE = { "data-shown-once": "" } as const;

/** What a page that holds a secret has in it, typed or shown: no copy of such a page is taken. */
export const HOLDS_SECRET = `[${SECRET_ATTR}], [data-shown-once], input[type='password'], input[autocomplete='one-time-code']`;

/**
 * A secret's value, masked as it is typed. Blank means unchanged when one
 * is kept; paste works; the browser is told not to remember, fill or check
 * it. The eye in its end shows what was typed here for a moment (MaskedInput).
 */
export function SecretField({ label, name, hint, set = false, plain = false, multiline = false, required = false, disabled = false, placeholder, inputMode, seed, autoFocus, help, newPassword = false, error }: SecretFieldProps): ReactElement {
  const ref = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    if (seed && ref.current) ref.current.value = seed;
    // Once: the seed is a hand-off, not a binding.
  }, []);
  // The dots alone say nothing a blank field does not: "Unchanged", or "Unchanged · •••• 4242".
  const told = hint && /[^•\s]/.test(hint) ? hintWords(hint) : "";
  const shown = placeholder ?? (set ? (told ? `Unchanged · ${told}` : "Unchanged") : "");
  const type = plain || multiline || masksText() ? "text" : "password";
  const common = {
    ref,
    name,
    [SECRET_ATTR]: "",
    className: `kos-input secret-input${plain ? "" : " secret-input--masked"}`,
    autoComplete: newPassword || type === "password" ? "new-password" : "off",
    spellCheck: false,
    autoCapitalize: "off",
    autoCorrect: "off",
    "data-1p-ignore": "",
    "data-lpignore": "true",
    placeholder: shown,
    disabled,
    autoFocus,
    required: required && !set,
  } as const;
  return (
    <Field label={label} required={required && !set} hint={help} error={error}>
      {multiline ? <textarea rows={3} {...common} /> : plain ? <input type={type} inputMode={inputMode} {...common} /> : <MaskedInput label={label} type={type} inputMode={inputMode} {...common} />}
    </Field>
  );
}

/** How long the eye shows what was typed. */
const SHOWN_MS = 10_000;

export interface PassphraseFieldProps {
  label?: string;
  name?: string;
  /** What a password manager files it under. */
  account: string;
  autoFocus?: boolean;
  invalid?: boolean;
  /** The line that says what is wrong with it, or what it waits for. */
  describedBy?: string;
}

/**
 * The owner's own passphrase, typed to open something: unlike a value to
 * keep (SecretField), a password manager may fill it and offer to keep it.
 * Read, cleared and shown on its eye as a SecretField is.
 */
export function PassphraseField({ label = "Passphrase", name = "passphrase", account, autoFocus, invalid = false, describedBy }: PassphraseFieldProps): ReactElement {
  return (
    <>
      <input type="text" name="username" autoComplete="username" value={account} readOnly hidden />
      <MaskedInput
        label={label}
        className="kos-input"
        type="password"
        name={name}
        {...{ [SECRET_ATTR]: "" }}
        aria-label={label}
        placeholder={label}
        autoComplete="current-password"
        spellCheck={false}
        autoCapitalize="off"
        autoCorrect="off"
        autoFocus={autoFocus}
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
      />
    </>
  );
}

/**
 * A masked field and its eye. Shown, it is no password field to macOS, so
 * KOS for Mac's pictures do not black it out: it is masked again as its form
 * is sent, as the focus leaves it, and after ten seconds.
 */
function MaskedInput({ label, className = "", type, ref, ...input }: ComponentPropsWithRef<"input"> & { label: string }): ReactElement {
  const box = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const form = box.current?.closest("form");
    const mask = (): void => setShown(false);
    form?.addEventListener("submit", mask);
    return () => form?.removeEventListener("submit", mask);
  }, []);
  useEffect(() => {
    if (!shown) return;
    const timer = setTimeout(() => setShown(false), SHOWN_MS);
    return () => clearTimeout(timer);
  }, [shown]);
  return (
    <div className="secret-masked" ref={box} onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && setShown(false)}>
      <input ref={ref} {...input} type={shown ? "text" : type} className={shown ? className.replace(" secret-input--masked", "") : className} />
      {/* The press leaves the caret, and a phone's keyboard, where they are. */}
      <IconButton tone="bare" label={`${shown ? "Hide" : "Show"} ${label}`} disabled={input.disabled} onPointerDown={(e) => e.preventDefault()} onMouseDown={(e) => e.preventDefault()} onClick={() => setShown((s) => !s)}>
        {shown ? <EyeOffIcon size={17} title="" /> : <EyeIcon size={17} title="" />}
      </IconButton>
    </div>
  );
}

function secretInputs(form: HTMLFormElement): (HTMLInputElement | HTMLTextAreaElement)[] {
  return Array.from(form.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(`[${SECRET_ATTR}]`));
}

/** The values typed into a form's SecretFields, by name, the blank ones left out, left in the fields. A field on its way out (another kind's, `Leaves`) is no longer the form's. */
export function readSecretValues(form: HTMLFormElement): Record<string, string> {
  const out: Record<string, string> = {};
  for (const el of secretInputs(form)) if (el.value !== "" && !el.closest("[data-leaving]")) out[el.name] = el.value;
  return out;
}

/** Empty a form's SecretFields: once what they held is saved, it lives on only where it was sent. */
export function clearSecretValues(form: HTMLFormElement): void {
  for (const el of secretInputs(form)) el.value = "";
}

/**
 * The values typed into a form's SecretFields, by name, the blank ones
 * left out; the fields are cleared as they are read, so the value lives
 * only in the request it is sent in. A save that can fail and be tried
 * again reads them (readSecretValues) and clears them once it is through.
 */
export function takeSecretValues(form: HTMLFormElement): Record<string, string> {
  const out = readSecretValues(form);
  clearSecretValues(form);
  return out;
}

/** What an OriginList holds: web origins, bare API hosts, or Mac bundle ids. */
export type OriginMode = "origin" | "host" | "bundle";

const LABEL = "[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?";
const DOMAIN = new RegExp(`^(\\*\\.)?(${LABEL}(?:\\.${LABEL})*)$`);
const BUNDLE = /^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/;

function checkDomain(host: string): string | null {
  const m = DOMAIN.exec(host);
  if (!m) return "Not a host name.";
  if (m[1] && !m[2]!.includes(".")) return "A wildcard needs a domain under it: *.example.com.";
  return null;
}

/**
 * An origin, host or bundle id as kept, or why it cannot be. Origins are
 * https, exact or one wildcard label (https://*.example.com), with only
 * http://localhost let through plain; no path.
 */
export function checkOrigin(text: string, mode: OriginMode = "origin"): { ok: string } | { error: string } {
  const typed = text.trim();
  if (!typed) return { error: "Empty." };
  if (mode === "bundle") return BUNDLE.test(typed) ? { ok: typed } : { error: "A bundle id looks like com.example.app." };
  const lower = typed.toLowerCase().replace(/\/+$/, "");
  if (mode === "host") {
    const host = lower.replace(/^https?:\/\//, "");
    const bad = checkDomain(host);
    return bad ? { error: bad } : { ok: host };
  }
  const m = /^([a-z]+):\/\/([^/:?#]+)(:\d{1,5})?$/.exec(lower);
  if (!m) return { error: lower.includes("://") ? "An origin has no path: https://example.com." : "Start with https://." };
  const [, scheme, host, port = ""] = m;
  if (scheme === "http" && host !== "localhost") return { error: "Only https, or http://localhost." };
  if (scheme !== "https" && scheme !== "http") return { error: "Only https, or http://localhost." };
  const bad = checkDomain(host!);
  if (bad) return { error: bad };
  if (port && Number(port.slice(1)) > 65535) return { error: "No such port." };
  return { ok: `${scheme}://${host}${port}` };
}

/** Payment providers' card frames, offered as ticks under a card's frames. */
export const PAYMENT_FRAMES: readonly { origin: string; label: string }[] = [
  { origin: "https://js.stripe.com", label: "Stripe" },
  { origin: "https://checkout.stripe.com", label: "Stripe Checkout" },
  { origin: "https://www.paypal.com", label: "PayPal" },
  { origin: "https://*.braintreegateway.com", label: "Braintree" },
  { origin: "https://*.adyen.com", label: "Adyen" },
  { origin: "https://*.checkout.com", label: "Checkout.com" },
  { origin: "https://*.squareup.com", label: "Square" },
  { origin: "https://*.klarna.com", label: "Klarna" },
];

const PLACEHOLDER: Record<OriginMode, string> = {
  origin: "https://example.com",
  host: "api.example.com",
  bundle: "com.example.app",
};

export interface OriginListProps {
  label: string;
  value: readonly string[];
  onChange: (next: string[]) => void;
  mode?: OriginMode;
  /** Common ones to tick, each kept as its origin when ticked. */
  presets?: readonly { origin: string; label: string }[];
  hint?: ReactNode;
  disabled?: boolean;
}

/**
 * Where something may be used, as a list to add to and take from: each
 * entry a Tag with its ×, a field to add one checked as it is added, and
 * common ones as ticks: on a phone the ticked ones, and the rest a press
 * away.
 */
export function OriginList({ label, value, onChange, mode = "origin", presets = [], hint, disabled = false }: OriginListProps): ReactElement {
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const preset = new Set(presets.map((p) => p.origin));
  const own = value.filter((v) => !preset.has(v));
  const phone = useSheetMode();
  /** All of the common ones are drawn; folded, those ticked are, and one just unticked stays under the finger. */
  const [unfolded, setUnfolded] = useState(false);
  const [unticked, setUnticked] = useState<readonly string[]>([]);
  const ticks = phone && !unfolded ? presets.filter((p) => value.includes(p.origin) || unticked.includes(p.origin)) : presets;

  const add = (): void => {
    const checked = checkOrigin(draft, mode);
    if ("error" in checked) {
      setError(checked.error);
      return;
    }
    if (!value.includes(checked.ok)) onChange([...value, checked.ok]);
    setDraft("");
    setError(null);
  };
  const toggle = (origin: string, on: boolean): void => {
    if (!on) setUnticked((was) => [...was, origin]);
    onChange(on ? [...value, origin] : value.filter((v) => v !== origin));
  };

  return (
    <Field label={label} group hint={hint} error={error}>
      {ticks.length > 0 && (
        <div className="origin-ticks">
          {ticks.map((p) => (
            <label key={p.origin} className="origin-tick">
              <input type="checkbox" className="kos-check" checked={value.includes(p.origin)} disabled={disabled} onChange={(e) => toggle(p.origin, e.target.checked)} />
              <span>{p.label}</span>
              <span className="origin-tick-origin">{p.origin.replace(/^https:\/\//, "")}</span>
            </label>
          ))}
        </div>
      )}
      {ticks.length < presets.length && !disabled && (
        <button type="button" className="btn btn--sm origin-more" aria-expanded={false} onClick={() => setUnfolded(true)}>
          {ticks.length > 0 ? "All" : "Common ones"} <Count n={presets.length} />
        </button>
      )}
      {own.length > 0 && (
        <div className="origin-items">
          {own.map((v) => (
            <Tag key={v} mono {...(disabled ? {} : { remove: { label: `Remove ${v}`, onRemove: () => onChange(value.filter((x) => x !== v)) } })}>
              {v}
            </Tag>
          ))}
        </div>
      )}
      {!disabled && (
        <div className="origin-add">
          <input
            className="kos-input kos-mono"
            value={draft}
            placeholder={PLACEHOLDER[mode]}
            aria-label={`Add to ${label}`}
            aria-invalid={error ? true : undefined}
            autoComplete="off"
            spellCheck={false}
            autoCapitalize="off"
            onChange={(e) => {
              setDraft(e.target.value);
              setError(null);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                add();
              }
            }}
          />
          <button type="button" className="btn" disabled={!draft.trim()} onClick={add}>
            Add
          </button>
        </div>
      )}
    </Field>
  );
}
