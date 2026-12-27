import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactElement } from "react";
import { SecretField, takeSecretValues, toast } from "@kos/kit";
import type { VaultStatus } from "@kos/shared";

import { VaultShutError } from "./api.js";
import { MISMATCH, typedTwice } from "./secretparts.js";
import { refusal, secretsApi } from "./secrets.js";
import { UnlockForm } from "./VaultUnlock.js";

/**
 * The vault made, on the Secrets page, and made or opened (VaultUnlock.tsx)
 * in place where something needs it open (a server's token to keep).
 */

/** No vault yet: made here, with a passphrase or a key file. */
export function SetupForm({ onDone }: { onDone: (s: VaultStatus) => void }): ReactElement {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent<HTMLFormElement>): Promise<void> => {
    e.preventDefault();
    if (!typedTwice(e.currentTarget, "passphrase", "again")) return setError(MISMATCH);
    const { passphrase } = takeSecretValues(e.currentTarget);
    setError(null);
    setBusy(true);
    try {
      const made = await secretsApi.init(passphrase);
      toast.success("Vault made");
      onDone(made);
    } catch (err) {
      setError(refusal(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="secret-gate-form" onSubmit={(e) => void submit(e)} autoComplete="off">
      <p className="hint">With a passphrase it locks after each start; forget it and the secrets are gone.</p>
      <div className="secret-gate-row">
        <SecretField label="Passphrase (optional)" name="passphrase" newPassword />
        <SecretField label="Type it again" name="again" newPassword />
        <button type="submit" className="btn btn--primary" disabled={busy}>
          Create vault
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

/**
 * Work that keeps a secret, tried again once the vault it found shut is
 * open: `gate` is the vault's own form, drawn while it waits. It stands over
 * the button that was pressed, and never inside that button's form, as it is
 * one itself: the button names its form (`form=`).
 */
export function useVaultGate(failed: (err: unknown) => void): { gate: ReactElement | null; run: (work: () => Promise<unknown>) => Promise<void> } {
  const [waiting, setWaiting] = useState<{ work: () => Promise<unknown>; status: VaultStatus } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const run = useCallback(
    async (work: () => Promise<unknown>): Promise<void> => {
      setWaiting(null);
      try {
        await work();
      } catch (err) {
        if (!(err instanceof VaultShutError)) return failed(err);
        await secretsApi.status().then((status) => setWaiting({ work, status }), failed);
      }
    },
    [failed],
  );
  useEffect(() => {
    if (!waiting) return;
    box.current?.scrollIntoView?.({ block: "center" });
    box.current?.querySelector<HTMLInputElement>("[data-secret]")?.focus({ preventScroll: true });
  }, [waiting]);
  const gate = waiting && (
    <div className="vault-gate" ref={box} role="group" aria-label={waiting.status.state === "locked" ? "Vault locked" : "No vault yet"}>
      <strong>{waiting.status.state === "locked" ? "Vault locked" : "No vault yet"}</strong>
      {waiting.status.state === "locked" ? <UnlockForm status={waiting.status} onDone={() => run(waiting.work)} /> : <SetupForm onDone={() => void run(waiting.work)} />}
    </div>
  );
  return { gate, run };
}
