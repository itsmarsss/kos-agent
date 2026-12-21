import type { ReactElement } from "react";
import { CardIcon, Chips, EmptyState, Field, hintWords, KeyIcon, LoginIcon, OriginList, PageIcon, PAYMENT_FRAMES, SecretField, Switch, Tag, type RowTone } from "@kos/kit";
import type { SecretFieldName, SecretKind, SecretSummary, SecretUse } from "@kos/shared";

import { ASK_WORDS, BILLING_PARTS, FIELD_LABEL, type SecretDraft } from "./secrets.js";

/**
 * The parts a secret is written with, the same in the sheet that adds one
 * and the pane that changes one: its values (write-only), where it may be
 * used, and when KOS asks.
 */

export type AskPolicy = SecretDraft["policy"];

/** Each kind's lead: its icon on its tone, the same in a row and a pane's head. */
export const KIND_LOOK: Record<SecretKind, { icon: ReactElement; tone: RowTone }> = {
  login: { icon: <LoginIcon />, tone: "accent" },
  card: { icon: <CardIcon />, tone: "violet" },
  apikey: { icon: <KeyIcon />, tone: "ok" },
  note: { icon: <PageIcon />, tone: "muted" },
};

/** A secret's kind as a pane's head marks it: the row's lead, on its tone. */
export function SecretMark({ kind }: { kind: SecretKind }): ReactElement {
  return (
    <span className="list-row-tile" data-tone={KIND_LOOK[kind].tone}>
      {KIND_LOOK[kind].icon}
    </span>
  );
}

/** When KOS asks before using it, as the owner would choose: the chip, and what it means. */
const ASK_CHOICES: Record<AskPolicy["ask"], readonly [string, string]> = {
  always: [ASK_WORDS.always, "KOS asks you before each use."],
  turn: ["Once per request", "One yes covers the rest of what you asked KOS to do."],
  site: ["Once per site", "One yes on a site is remembered for that site."],
};

/** The field a new secret of each kind cannot be made without. */
export const REQUIRED: Record<SecretKind, SecretFieldName> = { login: "password", card: "number", apikey: "token", note: "text" };

/** The field that carries a secret's hint. */
export const MAIN = new Set<SecretFieldName>(["password", "number", "token", "text"]);

/** An API key's hosts go with the way it is sent; the chips show bearer until another is chosen, so bearer is what is saved. */
export function sentUse(kind: SecretKind, use: SecretUse): SecretUse {
  return kind === "apikey" && use.http.hosts.length && !use.http.as ? { ...use, http: { ...use.http, as: "bearer" } } : use;
}

/**
 * A secret's value fields, by its kind: blank, never drawn back. For one
 * kept already a blank field keeps its value, and the main one says its hint.
 */
export function ValueFields({ kind, kept, missing, seedFor }: { kind: SecretKind; kept: SecretSummary | null; missing: boolean; seedFor?: (field: SecretFieldName) => string | undefined }): ReactElement {
  const set = (field: SecretFieldName): boolean => kept?.fields.includes(field) ?? false;
  const field = (name: SecretFieldName, extra: { plain?: boolean; multiline?: boolean; required?: boolean; inputMode?: "numeric"; placeholder?: string } = {}): ReactElement => {
    const seed = seedFor?.(name);
    const hint = kept && name === kept.fields.find((f) => MAIN.has(f)) ? hintWords(kept.hint) : undefined;
    const error = missing && name === REQUIRED[kind] ? `Type the ${FIELD_LABEL[name].toLowerCase()}.` : null;
    return <SecretField key={`${kind}-${name}`} label={FIELD_LABEL[name]} name={name} set={set(name)} error={error} {...extra} {...(hint ? { hint } : {})} {...(seed ? { seed } : {})} />;
  };
  return (
    <div className="secret-fields">
      {kind === "login" && (
        <>
          {field("username", { plain: true })}
          {field("password", { required: true })}
        </>
      )}
      {kind === "card" && (
        <>
          {field("number", { required: true, inputMode: "numeric" })}
          <div className="secret-pair">
            {field("expiry", { plain: true, placeholder: set("expiry") ? "Unchanged" : "MM/YY" })}
            {field("cvc", { inputMode: "numeric" })}
          </div>
          {field("name", { plain: true })}
          <Field label={FIELD_LABEL.billing} group {...(set("billing") ? { hint: "Leave it blank to keep the address. Parts you type replace those parts; the rest are kept." } : {})}>
            <div className="secret-billing">
              {BILLING_PARTS.map((p) => (
                <SecretField key={p.key} label={p.label} name={`billing.${p.key}`} plain {...(set("billing") ? { placeholder: "Unchanged" } : {})} />
              ))}
            </div>
          </Field>
        </>
      )}
      {kind === "apikey" && (
        <>
          {field("token", { required: true })}
          {field("username", { plain: true, placeholder: set("username") ? "Unchanged" : "Only for basic auth" })}
        </>
      )}
      {kind === "note" && field("text", { required: true, multiline: true })}
    </div>
  );
}

/** Where it may be used: an API key's hosts and how it is sent, or the sites and payment boxes a form is filled on; then the Mac's apps. */
export function WhereFields({ kind, use, disabled = false, onChange }: { kind: SecretKind; use: SecretUse; disabled?: boolean; onChange: (use: SecretUse) => void }): ReactElement {
  return (
    <div className="secret-fields">
      {kind === "apikey" ? (
        <>
          <OriginList label="API hosts" mode="host" value={use.http.hosts} disabled={disabled} hint="KOS sends the key only to these, such as api.openai.com." onChange={(hosts) => onChange({ ...use, http: { ...use.http, hosts } })} />
          {use.http.hosts.length === 0 && !disabled && (
            <p className="secret-warn" role="note">
              With no host, KOS can't send this key anywhere. Add the API's host above.
            </p>
          )}
          <Field label="Sent as" group>
            <Chips small options={[["bearer", "Bearer token"], ["basic", "Basic auth"]] as const} selected={use.http.as ?? "bearer"} onChoose={(as) => !disabled && onChange({ ...use, http: { ...use.http, as } })} label="Sent as" />
          </Field>
        </>
      ) : (
        <>
          <OriginList label="Sites" value={use.web.origins} disabled={disabled} hint="The sites KOS may fill it in on, such as https://github.com. https://*.example.com covers every part of a site." onChange={(origins) => onChange({ ...use, web: { ...use.web, origins } })} />
          <OriginList label="Payment boxes" value={use.web.frames} disabled={disabled} {...(kind === "card" ? { presets: PAYMENT_FRAMES } : {})} hint="A box from another company inside those sites, such as a card form from a payment provider." onChange={(frames) => onChange({ ...use, web: { ...use.web, frames } })} />
        </>
      )}
      <OriginList label="Mac apps" mode="bundle" value={use.apps} disabled={disabled} hint="Apps on a paired Mac it may be typed into, by the app's ID, such as com.apple.Safari." onChange={(apps) => onChange({ ...use, apps })} />
    </div>
  );
}

/** The asks a kind is offered: an API key goes to hosts, not sites, so Once per site is only for the rest, unless it is already set. */
function askOptions(kind: SecretKind, current: AskPolicy["ask"]): AskPolicy["ask"][] {
  return kind === "apikey" && current !== "site" ? ["always", "turn"] : ["always", "turn", "site"];
}

/** When KOS asks before it uses it, whether it may when nobody is there, and in which chats. */
export function AskFields({ kind, policy, conversations, disabled = false, onChange }: { kind: SecretKind; policy: AskPolicy; conversations: readonly { id: string; title: string }[]; disabled?: boolean; onChange: (policy: AskPolicy) => void }): ReactElement {
  return (
    <div className="secret-fields">
      <Field label="Ask" group>
        <Chips small options={askOptions(kind, policy.ask).map((a) => [a, ASK_CHOICES[a][0], ASK_CHOICES[a][1]] as const)} selected={policy.ask} onChoose={(ask) => !disabled && onChange({ ...policy, ask })} label="Ask" />
      </Field>
      <p className="hint secret-section-hint">{ASK_CHOICES[policy.ask][1]}</p>
      <SwitchLine label="Use it when you're not there" hint="For schedules and other work KOS does on its own." on={policy.unattended} disabled={disabled} onChange={(unattended) => onChange({ ...policy, unattended })} />
      {policy.unattended && <p className="secret-warn" role="note">A run with nobody watching can use this secret and nobody is there to say no. Turn it on only for one a schedule needs.</p>}
      <SwitchLine label="Only in some chats" on={policy.chats !== null} disabled={disabled} onChange={(on) => onChange({ ...policy, chats: on ? [] : null })} />
      {policy.chats !== null && <ChatPicks chosen={policy.chats} conversations={conversations} disabled={disabled} onChange={(chats) => onChange({ ...policy, chats })} />}
    </div>
  );
}

function SwitchLine({ label, hint, on, disabled, onChange }: { label: string; hint?: string; on: boolean; disabled: boolean; onChange: (on: boolean) => void }): ReactElement {
  return (
    <div className="secret-switch">
      <span className="secret-switch-text">
        <span>{label}</span>
        {hint && <span className="hint">{hint}</span>}
      </span>
      <Switch on={on} onChange={onChange} label={label} {...(disabled ? { disabled } : {})} />
    </div>
  );
}

function ChatPicks({ chosen, conversations, disabled, onChange }: { chosen: string[]; conversations: readonly { id: string; title: string }[]; disabled: boolean; onChange: (chats: string[]) => void }): ReactElement {
  const known = new Set(conversations.map((c) => c.id));
  const others = chosen.filter((id) => !known.has(id));
  if (conversations.length === 0 && others.length === 0) return <EmptyState variant="inline">No chats to choose from yet; until one is ticked, no chat can use it.</EmptyState>;
  return (
    <div className="origin-ticks">
      {conversations.map((c) => (
        <label key={c.id} className="origin-tick">
          <input type="checkbox" className="kos-check" disabled={disabled} checked={chosen.includes(c.id)} onChange={(e) => onChange(e.target.checked ? [...chosen, c.id] : chosen.filter((x) => x !== c.id))} />
          <span>{c.title}</span>
        </label>
      ))}
      {others.map((id) => (
        <Tag key={id} mono {...(disabled ? {} : { remove: { label: `Remove ${id}`, onRemove: () => onChange(chosen.filter((x) => x !== id)) } })}>
          {id}
        </Tag>
      ))}
    </div>
  );
}

/** Whether a new passphrase was typed the same twice, read without taking it from the form; on a mismatch the second is cleared to type again. */
export function typedTwice(form: HTMLFormElement, first: string, again: string): boolean {
  const a = form.elements.namedItem(first) as HTMLInputElement | null;
  const b = form.elements.namedItem(again) as HTMLInputElement | null;
  if (!a || !b || a.value === b.value) return true;
  b.value = "";
  b.focus();
  return false;
}

export const MISMATCH = "The two passphrases do not match. Type it again.";
