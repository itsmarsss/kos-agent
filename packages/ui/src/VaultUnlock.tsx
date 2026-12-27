import { useEffect, useId, useState, type FormEvent, type ReactElement, type Ref } from "react";

import { clearSecretValues, LockIcon, PassphraseField, readSecretValues, SettingRow, toast } from "@kos/kit";
import type { VaultStatus } from "@kos/shared";

import { refusal, secretsApi, SecretsError, tooManyWords } from "./secrets.js";
import { lockedWords, opensByPassphrase, sentence } from "./secretstate.js";

/**
 * A locked vault opened, the one way everywhere: the passphrase, Unlock, and
 * one line under them only while there is something to say. The Secrets page
 * is it whole (`VaultLocked`); Settings has it under a row (`VaultRow`); a
 * new secret asks it first (NewSecret.tsx).
 */

/** The passphrase and Unlock. Sent once and cleared; one that did not open it stays, selected to type over. */
export function UnlockForm({ status, onDone, autoFocus = false }: { status: VaultStatus; /** Told what the vault is once open; the button waits for it. */ onDone: (s: VaultStatus) => void | Promise<void>; autoFocus?: boolean }): ReactElement {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const wait = useWait();
  const line = useId();
  const words = wait.left > 0 ? tooManyWords(wait.left) : (error ?? lockedWords(status));

  const submit = async (e: FormEvent<HTMLFormElement>): Promise<void> => {
    e.preventDefault();
    if (busy || wait.left > 0) return;
    const form = e.currentTarget;
    const { passphrase } = readSecretValues(form);
    if (!passphrase) return setError("Type the passphrase.");
    setBusy(true);
    try {
      const opened = await secretsApi.unlock(passphrase);
      clearSecretValues(form);
      setError(null);
      await onDone(opened);
    } catch (err) {
      // A spent budget is a wait, said while it lasts and gone with it.
      if (err instanceof SecretsError && err.retryMs) {
        setError(null);
        wait.start(err.retryMs);
      } else setError(sentence(refusal(err)));
      form.querySelector<HTMLInputElement>("[data-secret]")?.select();
    } finally {
      setBusy(false);
    }
  };

  const said = words && (
    <p className={`vault-unlock-line${error || wait.left > 0 ? " field-error" : ""}`} id={line} role="alert">
      {words}
    </p>
  );
  if (!opensByPassphrase(status)) return <div className="vault-unlock">{said}</div>;
  return (
    <form className="vault-unlock" aria-label="Unlock the vault" onSubmit={(e) => void submit(e)} onInput={() => setError(null)}>
      <div className="vault-unlock-row">
        <PassphraseField account="KOS vault" autoFocus={autoFocus} invalid={error !== null} {...(words ? { describedBy: line } : {})} />
        <button type="submit" className="btn btn--primary" disabled={busy || wait.left > 0}>
          Unlock
        </button>
      </div>
      {said}
    </form>
  );
}

/** A wait counted down, so its words and what it holds back end by themselves. */
function useWait(): { left: number; start: (ms: number) => void } {
  const [until, setUntil] = useState(0);
  const [now, setNow] = useState(0);
  const left = Math.max(0, until - now);
  useEffect(() => {
    if (left <= 0) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [left > 0]);
  return {
    left,
    start: (ms) => {
      setNow(Date.now());
      setUntil(Date.now() + ms);
    },
  };
}

/** The Secrets page while the vault is locked. */
export function VaultLocked({ status, onDone, autoFocus = false, boxRef }: { status: VaultStatus; onDone: (s: VaultStatus) => void | Promise<void>; autoFocus?: boolean; boxRef?: Ref<HTMLElement> }): ReactElement {
  return (
    <section className="vault-locked" aria-label="Vault locked" {...(boxRef ? { ref: boxRef } : {})}>
      <LockIcon size={26} title="" />
      <h2 className="vault-locked-title">Vault locked</h2>
      <UnlockForm status={status} onDone={onDone} autoFocus={autoFocus} />
    </section>
  );
}

/** A locked vault as a row of settings: Unlock opens the passphrase under it; one no passphrase opens says how it does. */
export function VaultRow({ status, onDone, label = "Vault locked", description }: { status: VaultStatus; onDone: (s: VaultStatus) => void; label?: string; description?: string }): ReactElement {
  const [open, setOpen] = useState(false);
  const opens = opensByPassphrase(status);
  const under = opens ? description : lockedWords(status);
  return (
    <SettingRow
      label={label}
      field="Vault locked"
      {...(under ? { description: under } : {})}
      {...(open
        ? {
            below: (
              <UnlockForm
                status={status}
                autoFocus
                onDone={(opened) => {
                  toast.success("Vault open");
                  onDone(opened);
                }}
              />
            ),
          }
        : {})}
    >
      {opens && (
        <button type="button" className="btn btn--sm" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
          {open ? "Cancel" : "Unlock"}
        </button>
      )}
    </SettingRow>
  );
}
