import { useEffect, useRef, useState, type FormEvent, type MutableRefObject, type ReactElement } from "react";
import { Chips, Countdown, DetailPane, EditIcon, EmptyState, Facts, Field, hintWords, IconButton, PaneSection, Pill, RowGroup, SecretField, SHOWN_ONCE, toast, When, clearSecretValues, readSecretValues, takeSecretValues, type Tone } from "@kos/kit";
import { checkName, type SecretFieldName, type SecretSummary, type SecretUse, type SecretUseRow, type VaultStatus } from "@kos/shared";

import { fieldErrorOf } from "./api.js";
import { ConfirmButton } from "./kit.js";
import { AskFields, MAIN, SecretMark, sentUse, ValueFields, WhereFields, type AskPolicy } from "./secretparts.js";
import { FIELD_LABEL, KINDS, refusal, secretsApi, SecretsError, SURFACE_WORDS, valuesOf, type SecretDraft } from "./secrets.js";
import { askChangeWords, askWidens, inUse, placeChangeWords, placesAdded } from "./secretstate.js";

/** Deletes a secret for good and says so: its pane's Delete, and a phone's row's. */
export function deleteSecret(secret: Pick<SecretSummary, "handle" | "label">, onDeleted: (handle: string) => void): void {
  void secretsApi.remove(secret.handle).then(
    () => {
      onDeleted(secret.handle);
      toast.success(`Deleted ${secret.label}`);
    },
    (err: unknown) => toast.error(refusal(err)),
  );
}
/** What each of them asks first. */
export const deleteWords = (secret: Pick<SecretSummary, "label">): string => `Delete ${secret.label}? This cannot be undone.`;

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
  /**
   * A change made from the version it was made over: the page keeps the
   * answer. Refused (409) once the secret has changed since; the page has
   * read it again before the refusal comes back.
   */
  patch: (handle: string, change: Partial<Omit<SecretDraft, "kind">>, expected: number | undefined) => Promise<SecretSummary>;
  /** Read the secrets again (after a refusal as stale whose own re-read failed). */
  reread: () => Promise<boolean>;
  onDeleted: (handle: string) => void;
  /**
   * Where the pane says whether leaving it loses something: the page asks it
   * before it shuts the pane or opens another row. True takes the leaving
   * over, to be done by `then` once the owner says to discard.
   */
  leaving: MutableRefObject<((then: () => void) => boolean) | null>;
  /** Opened on its label and values to change (a row's Edit). */
  edit?: boolean;
}

/**
 * A secret, opened from its row: what it holds as hints, with Reveal behind
 * the step-up; where KOS may use it and when it asks, a form of its own
 * saved by Save (Allow and save when it lets it do more); the sites it
 * remembers; what used it last; Delete at the foot. Edit (the head's pencil) changes its label and values in the pane's
 * place. One from the env file is read here and changed there.
 */
export function SecretPane(props: SecretPaneProps): ReactElement {
  const [editing, setEditing] = useState(props.edit === true);
  if (editing) return <EditPane {...props} onDone={() => setEditing(false)} />;
  return <ViewPane {...props} onEdit={() => setEditing(true)} />;
}

function ViewPane({ secret, status, conversations, onClose, onChanged, onDeleted, onEdit, patch, leaving, reread }: SecretPaneProps & { onEdit: () => void }): ReactElement {
  const env = secret.source === "env";
  const where = useRef<HTMLDivElement>(null);
  // One that KOS may use nowhere opens on where it may: what it lacks.
  useEffect(() => {
    if (!inUse(secret)) scrollInPane(where.current);
    // On opening only: adding a place keeps the pane where the owner is.
  }, [secret.handle]);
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
        ? { desc: `Set in the env file as ${secret.handle}.` }
        : {
            headActs: (
              // Through the same question as shutting the pane: changes to where and when are not left unsaid.
              <IconButton tone="bare" label="Edit its label and values" onClick={() => leaving.current?.(onEdit) || onEdit()}>
                <EditIcon size={14} />
              </IconButton>
            ),
            danger: (
              <>
                <span>Removes it for good.</span>
                <ConfirmButton label="Delete" confirmLabel="Delete for good" text={deleteWords(secret)} onConfirm={() => deleteSecret(secret, onDeleted)} />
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
        {env ? (
          <PaneSection label="Where KOS may use it">
            <EnvWhere use={secret.use} />
          </PaneSection>
        ) : (
          <AccessForm secret={secret} conversations={conversations} patch={patch} leaving={leaving} reread={reread} />
        )}
      </div>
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
  const facts = [
    { label: "API hosts", value: use.http.hosts.join(", ") },
    { label: "MCP servers", value: (use.mcp?.servers ?? []).map((s) => s.name).join(", ") },
  ].filter((f) => f.value);
  return facts.length ? <Facts facts={facts} /> : <EmptyState variant="inline">None.</EmptyState>;
}

const ruleOf = (s: SecretSummary): AskPolicy => ({ ask: s.policy.ask, unattended: s.policy.unattended, chats: s.policy.chats });
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/** Where it may be used and when KOS asks, from `before` to `after`, in words: what a Save would change. */
function accessWords(label: string, before: SecretSummary, use: SecretUse, rule: AskPolicy): string {
  const parts = [...(same(before.use, use) ? [] : [placeChangeWords(before.use, use)]), ...(same(ruleOf(before), rule) ? [] : [askChangeWords(ruleOf(before), rule)])];
  return `${label}: ${parts.join("; ")}`;
}

/**
 * Where KOS may use it and when it asks, as one form: changes stay here
 * until Save, which says what it changes, and reads Allow and save when the
 * change lets KOS do more (a place added, unattended, more chats, a looser
 * ask). Cancel puts it back. Saved from the version it was opened over: one
 * changed elsewhere since is refused, read again, and said, the owner's
 * changes kept to save again over it.
 */
function AccessForm({ secret, conversations, patch, leaving, reread }: { secret: SecretSummary; conversations: readonly { id: string; title: string }[] } & Pick<SecretPaneProps, "patch" | "leaving" | "reread">): ReactElement {
  /** The secret these changes are made over: the one opened, or as it came to be since. */
  const [base, setBase] = useState(secret);
  const [use, setUse] = useState(secret.use);
  const [rule, setRule] = useState(ruleOf(secret));
  const [saving, setSaving] = useState(false);
  const [elsewhere, setElsewhere] = useState<string | null>(null);
  const [unread, setUnread] = useState(false);
  const [retryFailed, setRetryFailed] = useState(false);
  /** A refusal not yet read again: what the refused change was made over, so the read that comes later still says what changed. */
  const unreadOver = useRef<SecretSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const dirty = !same(use, base.use) || !same(rule, ruleOf(base));
  const widens = placesAdded(base.use, use).length > 0 || askWidens(ruleOf(base), rule);
  /**
   * The secret as it is now taken in. Nothing waiting, the form follows it.
   * With changes waiting, what the owner did not touch follows it and what
   * they changed stays theirs; a change elsewhere to where or when is said.
   * Refused as stale (`refused`), something is always said; taken in by the
   * effect (a site revoked here, a grant added elsewhere that the list of
   * remembered sites shows), only a change to where or when is.
   */
  const rebase = (fresh: SecretSummary, from: SecretSummary = base, refused = false): void => {
    setUnread(false);
    setRetryFailed(false);
    if (!dirty) {
      setBase(fresh);
      setUse(fresh.use);
      setRule(ruleOf(fresh));
      return;
    }
    const was = ruleOf(from);
    const there = same(from.use, fresh.use) && same(was, ruleOf(fresh)) ? null : accessWords(secret.label, from, fresh.use, ruleOf(fresh)).slice(secret.label.length + 2);
    if (there) setElsewhere(`Changed elsewhere: ${there}. Your changes are kept.`);
    else if (refused) setElsewhere("Changed elsewhere: its label, values or remembered sites. Your changes are kept.");
    else setElsewhere(null);
    if (same(use, from.use)) setUse(fresh.use);
    setRule({
      ask: rule.ask === was.ask ? fresh.policy.ask : rule.ask,
      unattended: rule.unattended === was.unattended ? fresh.policy.unattended : rule.unattended,
      chats: same(rule.chats, was.chats) ? fresh.policy.chats : rule.chats,
    });
    setBase(fresh);
  };
  const latestRebase = useRef(rebase);
  latestRebase.current = rebase;
  // A change made elsewhere (a site revoked here, another tab, a save of this one) comes in as a newer version.
  useEffect(() => {
    if (secret.version === undefined || base.version === undefined || secret.version <= base.version) return;
    const over = unreadOver.current;
    unreadOver.current = null;
    if (over) latestRebase.current(secret, over, true);
    else latestRebase.current(secret);
  }, [secret, base.version]);
  const reset = (): void => {
    setUse(base.use);
    setRule(ruleOf(base));
    setElsewhere(null);
    setError(null);
  };
  const guard = useDiscardGuard(leaving, () => dirty, reset);
  const save = async (): Promise<void> => {
    if (!dirty || saving) return;
    setSaving(true);
    setError(null);
    const said = accessWords(secret.label, base, use, rule);
    // What the change was made over, for what to say if it is refused: the page may take the fresh one in first.
    const sentOver = base;
    try {
      const saved = await patch(secret.handle, { use: sentUse(secret.kind, use), policy: { ...rule, grants: base.policy.grants } }, base.version);
      setBase(saved);
      setUse(saved.use);
      setRule(ruleOf(saved));
      setElsewhere(null);
      toast.success(said);
    } catch (err) {
      if (err instanceof SecretsError && err.status === 409) {
        // Changed elsewhere since it was opened: made over the secret as it is now, or, not read again, said so with a retry.
        if (err.fresh) rebase(err.fresh, sentOver, true);
        else {
          unreadOver.current = sentOver;
          setUnread(true);
        }
      } else setError(refusal(err));
    } finally {
      setSaving(false);
    }
  };
  return (
    <>
      {guard.prompt}
      <PaneSection label="Where KOS may use it">
        <WhereFields kind={secret.kind} use={use} disabled={saving} onChange={setUse} />
      </PaneSection>
      <PaneSection label="When to ask">
        <AskFields kind={secret.kind} policy={rule} conversations={conversations} disabled={saving} onChange={setRule} />
      </PaneSection>
      {(dirty || elsewhere || error || unread) && (
        <div className={`secret-access-save${widens ? " is-wider" : ""}`} role="group" aria-label="Save where and when">
          {elsewhere && <p className="secret-warn">{elsewhere}</p>}
          {unread && (
            <p className="secret-warn">
              Changed elsewhere; reading it again failed.{" "}
              <button type="button" className="link" onClick={() => {
                  setRetryFailed(false);
                  void reread().then((ok) => setRetryFailed(!ok));
                }}>
                Retry reading
              </button>
              {retryFailed && " It failed again."}
            </p>
          )}
          {dirty && <p className="secret-allow-words">{accessWords(secret.label, base, use, rule)}</p>}
          {error && (
            <p className="field-error" role="alert">
              {error}
            </p>
          )}
          {dirty && (
            <div className="secret-allow-acts">
              <button type="button" className="btn btn--sm" disabled={saving} onClick={reset}>
                Cancel
              </button>
              <button type="button" className="btn btn--sm btn--primary" disabled={saving || unread} onClick={() => void save()}>
                {widens ? "Allow and save" : "Save"}
              </button>
            </div>
          )}
        </div>
      )}
    </>
  );
}

/**
 * What a step away from unsaved changes asks: the page asks the pane before
 * it shuts or opens another row (`leaving`), and the pane's own Cancel
 * asks the same. `prompt` is the question, Keep editing or Discard.
 */
function useDiscardGuard(leaving: SecretPaneProps["leaving"], dirty: () => boolean, discard: () => void): { ask: (then: () => void) => boolean; prompt: ReactElement | null } {
  const [then, setThen] = useState<(() => void) | null>(null);
  const keep = useRef<HTMLButtonElement>(null);
  const ask = (next: () => void): boolean => {
    if (!dirty()) return false;
    setThen(() => next);
    return true;
  };
  const latest = useRef(ask);
  latest.current = ask;
  useEffect(() => {
    const mine = (next: () => void): boolean => latest.current(next);
    leaving.current = mine;
    return () => {
      if (leaving.current === mine) leaving.current = null;
    };
  }, [leaving]);
  useEffect(() => {
    if (then) keep.current?.focus();
  }, [then]);
  const prompt = then && (
    <div className="secret-allow" role="alertdialog" aria-label="Discard the changes">
      <p className="secret-allow-words">Discard your changes?</p>
      <div className="secret-allow-acts">
        <button ref={keep} type="button" className="btn btn--sm" onClick={() => setThen(null)}>
          Keep editing
        </button>
        <button
          type="button"
          className="btn btn--sm btn--danger"
          onClick={() => {
            const go = then;
            discard();
            setThen(null);
            go();
          }}
        >
          Discard
        </button>
      </div>
    </div>
  );
  return { ask, prompt };
}

/** Its label and values, changed in the pane's place: a blank value keeps what is kept. */
function EditPane({ secret, taken, onClose, onDone, leaving, patch }: SecretPaneProps & { onDone: () => void }): ReactElement {
  const [label, setLabel] = useState(secret.label);
  const [labelRefused, setLabelRefused] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const labelCheck = checkName(label, { noun: "secret", taken });
  // Something typed that a step away would lose: a new label, or any value.
  const dirty = (): boolean => label.trim() !== secret.label || (form.current !== null && Object.keys(readSecretValues(form.current)).length > 0);
  const guard = useDiscardGuard(leaving, dirty, () => {
    if (form.current) clearSecretValues(form.current);
  });
  const cancel = (): void => {
    if (!guard.ask(onDone)) onDone();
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
      const saved = await patch(secret.handle, { label: label.trim(), ...(Object.keys(values).length ? { values } : {}) }, secret.version);
      clearSecretValues(box);
      const changed = Object.keys(values).length;
      toast.success(`Saved ${saved.label}`, { description: changed ? `${changed} ${changed === 1 ? "value" : "values"} replaced.` : "Its values are as they were." });
      onDone();
    } catch (err) {
      const onLabel = fieldErrorOf(err, "label");
      if (onLabel) setLabelRefused(onLabel);
      // Changed elsewhere: read again, what was typed kept, to save again over it.
      else setError(err instanceof SecretsError && err.status === 409 ? `${refusal(err)}. It is read again; what you typed is kept: save again to apply it.` : refusal(err));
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
        {guard.prompt}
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
          <p className="hint secret-section-hint">Blank keeps the value.</p>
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
        <RowGroup bare label="Remembered sites" empty="None yet" />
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
      <div className="secret-revealed" {...SHOWN_ONCE}>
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
