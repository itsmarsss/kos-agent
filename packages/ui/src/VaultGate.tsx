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
 * Work that keeps a secret, sent again as it was pressed once the vault it
 * found shut is open: `gate` is the vault's own form, drawn while it waits.
 * It stands over the button that was pressed, and never inside that button's
 * form, as it is one itself: the button names its form (`form=`). What the
 * work sends is read at the press; `edited` puts it away once anything it
 * was made from changes, so nothing goes to an address since corrected.
 */
export function useVaultGate(failed: (err: unknown) => void, button: string): { gate: ReactElement | null; run: (work: () => Promise<unknown>) => Promise<void>; edited: () => void } {
  const [waiting, setWaiting] = useState<{ again: () => Promise<void>; status: VaultStatus } | null>(null);
  const [dropped, setDropped] = useState(false);
  /** The press whose work is under way or waits; none once it was edited. */
  const press = useRef<symbol | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const run = useCallback(
    async (work: () => Promise<unknown>): Promise<void> => {
      const mine = (press.current = Symbol("press"));
      setWaiting(null);
      setDropped(false);
      try {
        await work();
        if (press.current === mine) press.current = null;
      } catch (err) {
        if (!(err instanceof VaultShutError)) return failed(err);
        const status = await secretsApi.status().catch(failed);
        if (press.current === null) setDropped(true);
        else if (status && press.current === mine) setWaiting({ status, again: async () => (press.current === mine ? run(work) : undefined) });
      }
    },
    [failed],
  );
  const edited = useCallback(() => {
    if (press.current === null) return;
    press.current = null;
    setWaiting((was) => {
      if (was) setDropped(true);
      return null;
    });
  }, []);
  useEffect(() => {
    if (!waiting) return;
    box.current?.scrollIntoView?.({ block: "center" });
    box.current?.querySelector<HTMLInputElement>("[data-secret]")?.focus({ preventScroll: true });
  }, [waiting]);
  const gate = waiting ? (
    <div className="vault-gate" ref={box} role="group" aria-label={waiting.status.state === "locked" ? "Vault locked" : "No vault yet"}>
      <strong>{waiting.status.state === "locked" ? "Vault locked" : "No vault yet"}</strong>
      {waiting.status.state === "locked" ? <UnlockForm status={waiting.status} onDone={waiting.again} /> : <SetupForm onDone={() => void waiting.again()} />}
    </div>
  ) : dropped ? (
    <p className="hint" role="status">
      Changed. Press {button} again.
    </p>
  ) : null;
  return { gate, run, edited };
}
