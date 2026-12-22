import { useEffect, useRef, useState, type FormEvent, type MutableRefObject, type ReactElement } from "react";
import { Chips, Countdown, DetailPane, EditIcon, EmptyState, Facts, Field, hintWords, IconButton, PaneSection, Pill, SecretField, toast, useInstantSetting, When, clearSecretValues, readSecretValues, takeSecretValues, type Tone } from "@kos/kit";
import { checkName, type SecretFieldName, type SecretSummary, type SecretUse, type SecretUseRow, type VaultStatus } from "@kos/shared";

import { fieldErrorOf } from "./api.js";
import { ConfirmButton } from "./kit.js";
import { AskFields, MAIN, SecretMark, sentUse, ValueFields, WhereFields, type AskPolicy } from "./secretparts.js";
import { FIELD_LABEL, KINDS, refusal, secretsApi, SURFACE_WORDS, valuesOf, type SecretDraft } from "./secrets.js";
import { askChangeWords, askMerged, askUndone, askWidens, inUse, placeChangeWords, placesAdded, placesMerged, placesUndone } from "./secretstate.js";

/** How long a revealed value stays on screen. */
export const REVEAL_MS = 30_000;
/** The uses a pane reads: the latest, enough to see a pattern. */
const USES_MOST = 20;

const OUTCOME_TONE = (outcome: string): Tone => (outcome === "filled" ? "ok" : outcome === "expired" ? "muted" : outcome === "failed" ? "warn" : "danger");

export interface SecretPaneProps {
  secret: SecretSummary;
  status: VaultStatus;
  /** Chats a secret can be limited to. */
  conversations: readonly { id: string; title: string }[];
  /** The labels other secrets have. */
  taken: readonly string[];
  onClose: () => void;
  /** The host's answer to a change made elsewhere (a grant revoked): the one state the row, the pane and the page read. */
  onChanged: (secret: SecretSummary) => void;
  /** A change sent from what the page read last, one at a time; the page keeps the answer. Refused once the secret changed since. */
  patch: (handle: string, change: Partial<Omit<SecretDraft, "kind">>) => Promise<SecretSummary>;
  /** The secret as the page holds it now: what an Undo from an earlier pane is put onto. */
  read: (handle: string) => SecretSummary | undefined;
  onDeleted: (handle: string) => void;
  /**
   * Where the pane says whether leaving it loses something: the page asks it
   * before it shuts the pane or opens another row. True takes the leaving
   * over, to be done by `then` once the owner says to discard.
   */
  leaving: MutableRefObject<((then: () => void) => boolean) | null>;
}

/**
 * A secret, opened from its row: what it holds as hints, with Reveal behind
 * the step-up; where KOS may use it and when it asks, each change kept at
 * once with Undo; the sites it remembers; what used it last; Delete at the
 * foot. Edit (the head's pencil) changes its label and values in the pane's
 * place. One from the env file is read here and changed there.
 */
export function SecretPane(props: SecretPaneProps): ReactElement {
  const [editing, setEditing] = useState(false);
  if (editing) return <EditPane {...props} onDone={() => setEditing(false)} />;
  return <ViewPane {...props} onEdit={() => setEditing(true)} />;
}

function ViewPane({ secret, status, conversations, onClose, onChanged, onDeleted, onEdit, patch, read }: SecretPaneProps & { onEdit: () => void }): ReactElement {
  const env = secret.source === "env";
  const where = useRef<HTMLDivElement>(null);
  // One that KOS may use nowhere opens on where it may: what it lacks.
  useEffect(() => {
    if (!inUse(secret)) scrollInPane(where.current);
    // On opening only: adding a place keeps the pane where the owner is.
  }, [secret.handle]);
  const remove = (): void => {
    void secretsApi.remove(secret.handle).then(
      () => {
        onDeleted(secret.handle);
        toast.success(`Deleted ${secret.label}`, { description: "KOS can no longer use it." });
      },
      (err: unknown) => toast.error(refusal(err)),
    );
  };
  return (
    <DetailPane
      title={secret.label}
      mark={<SecretMark kind={secret.kind} />}
      sub={
        env ? (
          `${KINDS[secret.kind].label} · from the env file`
        ) : (
          <>
            {KINDS[secret.kind].label} · added <When at={secret.createdAt} />
          </>
        )
      }
      backLabel="Secrets"
      onClose={onClose}
      {...(env
        ? { desc: `Set in the env file as ${secret.handle}. Change it where KOS is started; it cannot be changed here.` }
        : {
            headActs: (
              <IconButton tone="bare" label="Edit its label and values" onClick={onEdit}>
                <EditIcon size={14} />
              </IconButton>
            ),
            danger: (
              <>
                <span>Delete takes it out of the vault for good.</span>
                <ConfirmButton label="Delete" confirmLabel="Delete for good" text={`Delete ${secret.label}? KOS can no longer use it, and this cannot be undone.`} onConfirm={remove} />
              </>
            ),
          })}
    >
      <PaneSection label="Values">
        <Facts facts={KINDS[secret.kind].fields.filter((f) => secret.fields.includes(f)).map((f) => ({ label: FIELD_LABEL[f], value: <span className="kos-mono">{keptWords(secret, f)}</span> }))} />
        {/* Drawn again when the secret changes: an old refusal is not left under a change since. */}
        {!env && <Reveal key={secret.updatedAt} secret={secret} status={status} />}
      </PaneSection>
      <div ref={where} className="secret-pane-where">
        <PaneSection label="Where KOS may use it">
          {env ? <EnvWhere use={secret.use} /> : <InstantWhere secret={secret} patch={patch} read={read} />}
        </PaneSection>
      </div>
      {!env && (
        <PaneSection label="When to ask">
          <InstantAsk secret={secret} conversations={conversations} patch={patch} read={read} />
        </PaneSection>
      )}
      {!env && (secret.policy.ask === "site" || secret.policy.grants.length > 0) && <Grants secret={secret} onChanged={onChanged} />}
      <Uses handle={secret.handle} />
    </DetailPane>
  );
}

/**
 * The pane's own scroller brought to a section, and nothing else: beside the
 * list or as a sheet the pane scrolls inside itself, so the page under it
 * stays where it was. As the page on a phone it is the page that scrolls.
 */
function scrollInPane(el: HTMLElement | null): void {
  const scroller = el?.closest<HTMLElement>(".list-pane-body");
  if (!el || !scroller) return;
  if (scroller.scrollHeight > scroller.clientHeight) {
    scroller.scrollTop += el.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
    return;
  }
  if (el.closest(".list-pane--page")) el.scrollIntoView?.({ block: "start" });
}

/** What a field holds, said safely: the hint for the main one, the row's eight dots for the rest. */
function keptWords(secret: SecretSummary, field: SecretFieldName): string {
  if (field === "billing") return "An address is kept";
  return field === secret.fields.find((f) => MAIN.has(f)) && secret.hint ? hintWords(secret.hint) : "••••••••";
}

/** An env secret's places, as the env file sets them: read here. */
function EnvWhere({ use }: { use: SecretUse }): ReactElement {
  const hosts = use.http.hosts;
  return hosts.length ? <Facts facts={[{ label: "API hosts", value: hosts.join(", ") }]} /> : <EmptyState variant="inline">Nowhere yet: the env file names its hosts.</EmptyState>;
}

/** The question before a change that lets a secret do more: Allow sends it, Cancel leaves it as kept. */
function AllowLine({ words, asking }: { words: string; asking: { allow: () => void; cancel: () => void } }): ReactElement {
  return (
    <div className="secret-allow" role="group" aria-label="Allow this change">
      <p className="secret-allow-words">{words}. Allow it?</p>
      <div className="secret-allow-acts">
        <button type="button" className="btn btn--sm" onClick={asking.cancel}>
          Cancel
        </button>
        <button type="button" className="btn btn--sm btn--primary" onClick={asking.allow}>
          Allow
        </button>
      </div>
    </div>
  );
}

type Writes = Pick<SecretPaneProps, "patch" | "read">;

function InstantWhere({ secret, patch, read }: { secret: SecretSummary } & Writes): ReactElement {
  const control = useInstantSetting<SecretUse>({
    value: secret.use,
    save: (use) => patch(secret.handle, { use: sentUse(secret.kind, use) }).then((saved) => saved.use),
    words: (kept, _asked, before) => `${secret.label}: ${placeChangeWords(before, kept)}`,
    // A place added lets KOS fill it somewhere new: asked first. One taken away is at once, with Undo.
    widens: (next, before) => placesAdded(before, next).length > 0,
    gone: `Open ${secret.label} to allow it again`,
    // An Undo is its own change alone, onto the secret as it is now: a toast from a pane since shut never puts back what was taken away there.
    current: () => read(secret.handle)?.use ?? secret.use,
    undo: placesUndone,
    merge: placesMerged,
    same: (a, b) => JSON.stringify(a) === JSON.stringify(b),
  });
  const { asking } = control;
  return (
    <>
      <WhereFields kind={secret.kind} use={control.value} onChange={control.set} />
      {asking && <AllowLine words={`${secret.label} may be used on ${placesAdded(asking.before, asking.next).join(", ")}`} asking={asking} />}
    </>
  );
}

const ruleOf = (s: SecretSummary): AskPolicy => ({ ask: s.policy.ask, unattended: s.policy.unattended, chats: s.policy.chats });

function InstantAsk({ secret, conversations, patch, read }: { secret: SecretSummary; conversations: readonly { id: string; title: string }[] } & Writes): ReactElement {
  const control = useInstantSetting<AskPolicy>({
    value: ruleOf(secret),
    // The grants as the page holds them now, sent back as they are: a change of when to ask keeps the sites remembered.
    save: (policy) => patch(secret.handle, { policy: { ...policy, grants: (read(secret.handle) ?? secret).policy.grants } }).then(ruleOf),
    words: (kept, _asked, before) => `${secret.label}: ${askChangeWords(before, kept)}`,
    // Unattended, more chats, or a looser ask lets KOS use it with less said: asked first. A tighter one is at once.
    widens: (next, before) => askWidens(before, next),
    gone: `Open ${secret.label} to allow it again`,
    current: () => ruleOf(read(secret.handle) ?? secret),
    undo: askUndone,
    merge: askMerged,
    same: (a, b) => JSON.stringify(a) === JSON.stringify(b),
  });
  const { asking } = control;
  return (
    <>
      <AskFields kind={secret.kind} policy={control.value} conversations={conversations} onChange={control.set} />
      {asking && <AllowLine words={`${secret.label}: ${askChangeWords(asking.before, asking.next)}`} asking={asking} />}
    </>
  );
}

/** Its label and values, changed in the pane's place: a blank value keeps what is kept. */
function EditPane({ secret, taken, onClose, onDone, leaving, patch }: SecretPaneProps & { onDone: () => void }): ReactElement {
  const [label, setLabel] = useState(secret.label);
  /** What waits on the owner's word to throw the changes away: shutting the pane, another row, Cancel. */
  const [discarding, setDiscarding] = useState<(() => void) | null>(null);
  const keep = useRef<HTMLButtonElement>(null);
  const [labelRefused, setLabelRefused] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const labelCheck = checkName(label, { noun: "secret", taken });
  // Something typed that a step away would lose: a new label, or any value.
  const dirty = (): boolean => label.trim() !== secret.label || (form.current !== null && Object.keys(readSecretValues(form.current)).length > 0);
  const ask = (then: () => void): boolean => {
    if (!dirty()) return false;
    setDiscarding(() => then);
    return true;
  };
  const latestAsk = useRef(ask);
  latestAsk.current = ask;
  useEffect(() => {
    leaving.current = (then) => latestAsk.current(then);
    return () => {
      leaving.current = null;
    };
  }, [leaving]);
  useEffect(() => {
    if (discarding) keep.current?.focus();
  }, [discarding]);
  const cancel = (): void => {
    if (!ask(onDone)) onDone();
  };
  const labelError = labelRefused ?? labelCheck?.message ?? null;
  const submit = async (e?: FormEvent<HTMLFormElement>): Promise<void> => {
    e?.preventDefault();
    const box = form.current;
    if (!box || saving || labelCheck) return;
    // Read, and cleared only once saved: a refused save keeps what was typed for the retry.
    const values = valuesOf(readSecretValues(box));
    setSaving(true);
    setError(null);
    try {
      const saved = await patch(secret.handle, { label: label.trim(), ...(Object.keys(values).length ? { values } : {}) });
      clearSecretValues(box);
      const changed = Object.keys(values).length;
      toast.success(`Saved ${saved.label}`, { description: changed ? `${changed} ${changed === 1 ? "value" : "values"} replaced.` : "Its values are as they were." });
      onDone();
    } catch (err) {
      const onLabel = fieldErrorOf(err, "label");
      if (onLabel) setLabelRefused(onLabel);
      else setError(refusal(err));
    } finally {
      setSaving(false);
    }
  };
  return (
    <DetailPane
      title={`Edit ${secret.label}`}
      mark={<SecretMark kind={secret.kind} />}
      sub={KINDS[secret.kind].label}
      backLabel="Secrets"
      onClose={onClose}
      primary={
        <>
          <button type="button" className="btn" onClick={cancel}>
            Cancel
          </button>
          <button type="button" className="btn btn--primary" disabled={saving || labelCheck !== null} onClick={() => void submit()}>
            Save
          </button>
        </>
      }
    >
      <form
        ref={form}
        className="secret-form"
        autoComplete="off"
        noValidate
        onSubmit={(e) => void submit(e)}
        onKeyDown={(e) => {
          // Enter in a one-line field saves, as Save at the pane's foot does; a note's lines keep their Enter.
          if (e.key === "Enter" && !e.nativeEvent.isComposing && e.target instanceof HTMLInputElement) {
            e.preventDefault();
            void submit();
          }
        }}
      >
        {discarding && (
          <div className="secret-allow" role="alertdialog" aria-label="Discard the changes">
            <p className="secret-allow-words">Discard what you typed? The secret stays as it is kept.</p>
            <div className="secret-allow-acts">
              <button ref={keep} type="button" className="btn btn--sm" onClick={() => setDiscarding(null)}>
                Keep editing
              </button>
              <button
                type="button"
                className="btn btn--sm btn--danger"
                onClick={() => {
                  const then = discarding;
                  if (form.current) clearSecretValues(form.current);
                  setDiscarding(null);
                  then();
                }}
              >
                Discard
              </button>
            </div>
          </div>
        )}
        <PaneSection>
          <Field label="Label" required error={labelError}>
            <input
              className="kos-input"
              value={label}
              autoComplete="off"
              aria-invalid={labelError !== null}
              onChange={(e) => {
                setLabelRefused(null);
                setLabel(e.target.value);
              }}
            />
          </Field>
        </PaneSection>
        <PaneSection label="Values">
          <p className="hint secret-section-hint">What is kept is never shown here. A blank field keeps it; type to replace it.</p>
          <ValueFields kind={secret.kind} kept={secret} missing={false} />
        </PaneSection>
        {error && (
          <p className="ops-alert ops-alert--err" role="alert">
            {error}
          </p>
        )}
      </form>
    </DetailPane>
  );
}

function Grants({ secret, onChanged }: { secret: SecretSummary; onChanged: (s: SecretSummary) => void }): ReactElement {
  const revoke = (origin: string): void => {
    void secretsApi.revokeGrant(secret.handle, origin).then(
      (saved) => {
        onChanged(saved);
        toast.success(`KOS asks again on ${origin.replace(/^https:\/\//, "")}`);
      },
      (err: unknown) => toast.error(refusal(err)),
    );
  };
  return (
    <PaneSection label="Remembered sites">
      {secret.policy.grants.length === 0 ? (
        <EmptyState variant="inline">None yet. A yes you ask KOS to remember shows here.</EmptyState>
      ) : (
        <ul className="secret-lines">
          {secret.policy.grants.map((g) => (
            <li key={g.origin} className="secret-line">
              <span className="secret-line-main">{g.origin}</span>
              <span className="secret-line-meta">
                <When at={g.at} />
              </span>
              <button type="button" className="btn btn--sm" onClick={() => revoke(g.origin)}>
                Revoke
              </button>
            </li>
          ))}
        </ul>
      )}
    </PaneSection>
  );
}

function Uses({ handle }: { handle: string }): ReactElement {
  const [uses, setUses] = useState<SecretUseRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    secretsApi.uses(handle, USES_MOST).then(
      (u) => live && setUses(u),
      (err: unknown) => live && setError(refusal(err)),
    );
    return () => {
      live = false;
    };
  }, [handle]);
  return (
    <PaneSection label="Last used">
      {error ? (
        <p className="field-error">{error}</p>
      ) : uses === null ? (
        <EmptyState variant="inline">Reading…</EmptyState>
      ) : uses.length === 0 ? (
        <EmptyState variant="inline">Not used yet.</EmptyState>
      ) : (
        <ul className="secret-lines">
          {uses.map((u) => (
            <li key={u.id} className="secret-line">
              <span className="secret-line-main">
                <span>{u.frameOrigin ?? u.origin ?? u.app ?? u.tool}</span>
                <span className="secret-line-meta">
                  {SURFACE_WORDS[u.surface]} · {u.fields.join(", ")}
                  {u.decidedBy ? ` · ${u.decidedBy}` : ""}
                </span>
              </span>
              <span className="secret-line-meta">
                <When at={u.at} />
              </span>
              <Pill tone={OUTCOME_TONE(u.outcome)}>{u.outcome}</Pill>
            </li>
          ))}
        </ul>
      )}
    </PaneSection>
  );
}

/**
 * A value shown on purpose: a step-up first (the passphrase, or the label
 * typed when there is none), then the value for 30 s. The value is written
 * into the page directly and wiped, never kept in state.
 *
 * There is no Copy. A page writes the clipboard as plain text alone, with
 * no way to mark it concealed or transient, so a clipboard history app
 * would keep the value for good and another device's Universal Clipboard
 * would get it; nor can a page clear it once it loses focus. The owner's
 * password manager is the place to copy a secret from.
 */
function Reveal({ secret, status }: { secret: SecretSummary; status: VaultStatus }): ReactElement {
  const fields = secret.fields.filter((f): f is Exclude<SecretFieldName, "billing"> => f !== "billing");
  const [field, setField] = useState<Exclude<SecretFieldName, "billing">>(fields.find((f) => MAIN.has(f)) ?? fields[0] ?? "password");
  const [until, setUntil] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const out = useRef<HTMLElement>(null);
  const value = useRef("");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const live = useRef(true);
  const byPassphrase = status.slots.includes("passphrase");

  const clear = (): void => {
    value.current = "";
    if (out.current) out.current.textContent = "";
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    if (!live.current) return;
    setUntil(null);
  };
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
      clear();
    };
  }, []);

  const reveal = async (e: FormEvent<HTMLFormElement>): Promise<void> => {
    e.preventDefault();
    const proof = takeSecretValues(e.currentTarget).proof ?? "";
    if (!proof) {
      setError(byPassphrase ? "Type the vault's passphrase." : `Type ${secret.label} to confirm.`);
      return;
    }
    setError(null);
    try {
      const shown = await secretsApi.reveal(secret.handle, field, byPassphrase ? { passphrase: proof } : { label: proof });
      // The pane closed while it was asked for: the answer is dropped, not drawn.
      if (!live.current) return;
      clear();
      value.current = shown;
      setUntil(Date.now() + REVEAL_MS);
      timer.current = setTimeout(clear, REVEAL_MS);
    } catch (err) {
      if (live.current) setError(refusal(err));
    }
  };
  // Written once the box is drawn, so the value goes from the answer to the page and nowhere else.
  useEffect(() => {
    if (until && out.current) out.current.textContent = value.current;
  }, [until]);

  if (until) {
    return (
      <div className="secret-revealed">
        <code ref={out} className="secret-revealed-value" aria-label={`${FIELD_LABEL[field]}, shown for 30 seconds`} />
        <div className="secret-revealed-acts">
          <span className="secret-line-meta">
            <Countdown until={until} lead="Hidden in" />
          </span>
          <button type="button" className="btn btn--sm" onClick={clear}>
            Hide
          </button>
        </div>
      </div>
    );
  }
  return (
    <form className="secret-reveal" aria-label="Reveal a value" onSubmit={(e) => void reveal(e)} autoComplete="off">
      {fields.length > 1 && <Chips small options={fields.map((f) => [f, FIELD_LABEL[f]] as const)} selected={field} onChoose={setField} label="Field to reveal" />}
      <div className="secret-reveal-row">
        {byPassphrase ? <SecretField label="Vault passphrase" name="proof" /> : <SecretField label={`Type “${secret.label}” to confirm`} name="proof" plain />}
        <button type="submit" className="btn">
          Reveal
        </button>
      </div>
      {error && (
        <p className="field-error" role="alert">
          {error}
        </p>
      )}
    </form>
  );
}
