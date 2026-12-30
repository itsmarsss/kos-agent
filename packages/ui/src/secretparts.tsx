import { useEffect, useState, type ReactElement } from "react";
import { CardIcon, Chips, EmptyState, Field, hintWords, KeyIcon, LoginIcon, OriginList, PageIcon, PAYMENT_FRAMES, SecretField, Switch, Tag, type RowTone } from "@kos/kit";
import type { SecretFieldName, SecretKind, SecretServer, SecretSummary, SecretUse } from "@kos/shared";

import { api } from "./api.js";
import { ASK_WORDS, BILLING_PARTS, FIELD_LABEL, type SecretDraft } from "./secrets.js";
import { bareOrigin, serverPlace } from "./secretstate.js";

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

/** When KOS asks before using it, as the owner would choose: the choice, and what it means. */
export const ASK_CHOICES: Record<AskPolicy["ask"], readonly [string, string]> = {
  always: [ASK_WORDS.always, "KOS asks you before each use."],
  turn: ["Once per request", "One yes covers the rest of what you asked KOS to do."],
  site: ["Once per site", "One yes on a site is remembered for that site."],
};

/** The field a new secret of each kind cannot be made without. */
export const REQUIRED: Record<SecretKind, SecretFieldName> = { login: "password", card: "number", apikey: "token", note: "text" };

/** The field that carries a secret's hint. */
export const MAIN = new Set<SecretFieldName>(["password", "number", "token", "text"]);

/** The places a kind has, as `WhereFields` shows them: those picked while the sheet was another kind's are not this one's. */
export function ownPlaces(kind: SecretKind, use: SecretUse): SecretUse {
  const none = { web: { origins: [], frames: [] }, http: { hosts: [] } };
  return kind === "apikey" ? { ...use, web: none.web } : { web: use.web, http: none.http, apps: use.apps };
}

/** An API key's hosts go with the way it is sent; the chips show bearer until another is chosen, so bearer is what is saved. */
export function sentUse(kind: SecretKind, use: SecretUse): SecretUse {
  return kind === "apikey" && use.http.hosts.length && !use.http.as ? { ...use, http: { ...use.http, as: "bearer" } } : use;
}

/**
 * A secret's value fields, by its kind: blank, never drawn back. For one
 * kept already a blank field keeps its value, and the main one says its hint.
 * `few`, those a new one has rows for (FEW) are left to them.
 */
export function ValueFields({ kind, kept, missing, few = false, seedFor }: { kind: SecretKind; kept: SecretSummary | null; missing: boolean; few?: boolean; seedFor?: (field: SecretFieldName) => string | undefined }): ReactElement {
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
          {!few && field("name", { plain: true })}
          {!few && (
            <Field label={FIELD_LABEL.billing} group {...(set("billing") ? { hint: "Blank keeps the address; parts you type replace those parts." } : {})}>
              <BillingFields {...(kept ? { placeholder: "Unchanged" } : {})} />
            </Field>
          )}
        </>
      )}
      {kind === "apikey" && (
        <>
          {field("token", { required: true })}
          {!few && field("username", { plain: true, placeholder: set("username") ? "Unchanged" : "Only for basic auth" })}
        </>
      )}
      {kind === "note" && field("text", { required: true, multiline: true })}
    </div>
  );
}

/** The parts of a kind few secrets need: rows of their own in the sheet that adds one. */
export const FEW: Record<SecretKind, readonly SecretFieldName[]> = { login: [], card: ["name", "billing"], apikey: ["username"], note: [] };

/** A billing address, part by part. */
export function BillingFields({ placeholder }: { placeholder?: string }): ReactElement {
  return (
    <div className="secret-billing">
      {BILLING_PARTS.map((p) => (
        <SecretField key={p.key} label={p.label} name={`billing.${p.key}`} plain {...(placeholder ? { placeholder } : {})} />
      ))}
    </div>
  );
}

/** An API key with nowhere to go, and a secret used with nobody there. */
export const NO_HOST = "No host: the key can't be sent.";
export const UNATTENDED = "Nobody is there to say no.";

/** Where it may be used, as a row says it: each place by its short name. */
export function whereWords(kind: SecretKind, use: SecretUse): string[] {
  const web = kind === "apikey" ? [...use.http.hosts, ...(use.mcp?.servers ?? []).map((s) => s.name)] : [...use.web.origins, ...use.web.frames].map(bareOrigin);
  return [...new Set([...web, ...use.apps])];
}

/** Where it may be used: an API key's hosts and how it is sent, or the sites and payment boxes a form is filled on; then the Mac's apps. */
export function WhereFields({ kind, use, disabled = false, onChange }: { kind: SecretKind; use: SecretUse; disabled?: boolean; onChange: (use: SecretUse) => void }): ReactElement {
  return (
    <div className="secret-fields">
      {kind === "apikey" ? (
        <>
          <OriginList label="API hosts" mode="host" value={use.http.hosts} disabled={disabled} onChange={(hosts) => onChange({ ...use, http: { ...use.http, hosts } })} />
          {use.http.hosts.length === 0 && !use.mcp?.servers.length && !disabled && (
            <p className="secret-warn" role="note">
              {NO_HOST}
            </p>
          )}
          {use.http.hosts.length > 0 && (
            <Field label="Sent as" group>
              <Chips small options={[["bearer", "Bearer token"], ["basic", "Basic auth"]] as const} selected={use.http.as ?? "bearer"} onChoose={(as) => !disabled && onChange({ ...use, http: { ...use.http, as } })} label="Sent as" />
            </Field>
          )}
          <ServerPicks bound={use.mcp?.servers ?? []} disabled={disabled} onChange={(servers) => onChange(withServers(use, servers))} />
        </>
      ) : (
        <>
          <OriginList label="Sites" value={use.web.origins} disabled={disabled} onChange={(origins) => onChange({ ...use, web: { ...use.web, origins } })} />
          <OriginList label="Card forms" value={use.web.frames} disabled={disabled} {...(kind === "card" ? { presets: PAYMENT_FRAMES } : {})} onChange={(frames) => onChange({ ...use, web: { ...use.web, frames } })} />
        </>
      )}
      <OriginList label="Mac apps" mode="bundle" value={use.apps} disabled={disabled} onChange={(apps) => onChange({ ...use, apps })} />
    </div>
  );
}

/** The use with these MCP servers and no others; none is no `mcp` at all, as the host keeps it. */
function withServers({ mcp: _was, ...use }: SecretUse, servers: SecretServer[]): SecretUse {
  return servers.length ? { ...use, mcp: { servers } } : use;
}

/** The MCP servers a key may go to: those in mcp.json, each at the address it has now, and any it was bound to that is not there as it was. */
function ServerPicks({ bound, disabled, onChange }: { bound: SecretServer[]; disabled: boolean; onChange: (servers: SecretServer[]) => void }): ReactElement | null {
  const [listed, setListed] = useState<SecretServer[]>([]);
  useEffect(() => {
    let on = true;
    void api.mcpServers().then(
      ({ servers }) => on && setListed(servers.map((s) => ({ name: s.name.toLowerCase(), ...(s.at ? { at: s.at } : {}) }))),
      () => undefined,
    );
    return () => void (on = false);
  }, []);
  const same = (a: SecretServer, b: SecretServer): boolean => a.name === b.name && a.at === b.at;
  const gone = bound.filter((b) => !listed.some((s) => same(s, b)));
  if (listed.length === 0 && gone.length === 0) return null;
  return (
    <Field label="MCP servers" group>
      {listed.length > 0 && (
        <div className="origin-ticks">
          {listed.map((s) => (
            <label key={s.name} className="origin-tick">
              <input type="checkbox" className="kos-check" disabled={disabled} checked={bound.some((b) => same(b, s))} onChange={(e) => onChange([...bound.filter((b) => b.name !== s.name), ...(e.target.checked ? [s] : [])])} />
              <span>{s.name}</span>
              {s.at && <span className="origin-tick-origin">{bareOrigin(s.at)}</span>}
            </label>
          ))}
        </div>
      )}
      {gone.length > 0 && (
        <div className="origin-items">
          {gone.map((s) => (
            <Tag key={s.name} mono {...(disabled ? {} : { remove: { label: `Remove ${s.name}`, onRemove: () => onChange(bound.filter((b) => b !== s)) } })}>
              {serverPlace(s)}
            </Tag>
          ))}
        </div>
      )}
    </Field>
  );
}

/** The asks a kind is offered: an API key goes to hosts, not sites, so Once per site is only for the rest, unless it is already set. */
export function askOptions(kind: SecretKind, current: AskPolicy["ask"]): AskPolicy["ask"][] {
  return kind === "apikey" && current !== "site" ? ["always", "turn"] : ["always", "turn", "site"];
}

/** When KOS asks before it uses it, whether it may when nobody is there, and in which chats. */
export function AskFields({ kind, policy, conversations, disabled = false, onChange }: { kind: SecretKind; policy: AskPolicy; conversations: readonly { id: string; title: string }[]; disabled?: boolean; onChange: (policy: AskPolicy) => void }): ReactElement {
  return (
    <div className="secret-fields">
      <Field label="Ask" group>
        <Chips small options={askOptions(kind, policy.ask).map((a) => [a, ASK_CHOICES[a][0], ASK_CHOICES[a][1]] as const)} selected={policy.ask} onChoose={(ask) => !disabled && onChange({ ...policy, ask })} label="Ask" />
      </Field>
      <SwitchLine label="Use it when you're not there" hint="For schedules" on={policy.unattended} disabled={disabled} onChange={(unattended) => onChange({ ...policy, unattended })} />
      {policy.unattended && <p className="secret-warn" role="note">{UNATTENDED}</p>}
      <SwitchLine label="Only in some chats" on={policy.chats !== null} disabled={disabled} onChange={(on) => onChange({ ...policy, chats: on ? [] : null })} />
      {policy.chats !== null && <ChatPicks chosen={policy.chats} conversations={conversations} disabled={disabled} onChange={(chats) => onChange({ ...policy, chats })} />}
    </div>
  );
}

/** A switch with its words at the left, a line of a form. */
export function SwitchLine({ label, hint, on, disabled, onChange }: { label: string; hint?: string; on: boolean; disabled: boolean; onChange: (on: boolean) => void }): ReactElement {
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

export function ChatPicks({ chosen, conversations, disabled, onChange }: { chosen: string[]; conversations: readonly { id: string; title: string }[]; disabled: boolean; onChange: (chats: string[]) => void }): ReactElement {
  const known = new Set(conversations.map((c) => c.id));
  const others = chosen.filter((id) => !known.has(id));
  if (conversations.length === 0 && others.length === 0) return <EmptyState variant="inline">No chats yet.</EmptyState>;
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
