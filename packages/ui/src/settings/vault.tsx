import { useState, type FormEvent, type ReactElement, type ReactNode } from "react";
import { Field, Pill, SecretField, SettingRow, SettingsCard, takeSecretValues, toast } from "@kos/kit";
import type { VaultStatus } from "@kos/shared";

import { hrefFor } from "../routes.js";
import { MISMATCH, typedTwice } from "../secretparts.js";
import { refusal, secretsApi } from "../secrets.js";
import { scrubbedWords, unlocksWords } from "../secretstate.js";
import { Row } from "./rows.js";

/**
 * The vault itself, in Settings, Security: how it opens, what was masked
 * since boot, its key, its passphrase, unlock at login with KOS for Mac,
 * and Wipe in the danger zone. The secrets in it are the Secrets page's;
 * this is the same vault management that page held, reached from here.
 * Every change is a step the owner takes with the passphrase where the
 * vault has one; each says what came of it.
 */

const SECRETS = hrefFor({ name: "secrets" });

type Open = "passphrase" | "key" | null;

export function vaultWord(vault: VaultStatus | null): string {
  return vault?.state === "locked" ? "Locked" : vault?.state === "ready" ? "Open" : "None yet";
}

/** The one action in progress, its error, and the run that sends it: a change goes through here and says what came of it. */
function useVaultStep(onChanged: () => void): { busy: boolean; error: string | null; setError: (e: string | null) => void; run: (op: () => Promise<VaultStatus>, done: string, after?: string) => Promise<boolean> } {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (op: () => Promise<VaultStatus>, done: string, after?: string): Promise<boolean> => {
    setError(null);
    setBusy(true);
    try {
      await op();
      toast.success(done, after ? { description: after } : undefined);
      onChanged();
      return true;
    } catch (err) {
      setError(refusal(err));
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, setError, run };
}

export function VaultCard({ vault, onChanged }: { vault: VaultStatus | null; onChanged: () => void }): ReactElement {
  const pill = <Pill tone={vault?.state === "locked" ? "warn" : vault?.state === "ready" ? "ok" : "muted"}>{vaultWord(vault)}</Pill>;
  return (
    <SettingsCard title="Vault" sub="Where the logins, cards and keys on the Secrets page are kept, encrypted, outside the workspace." action={pill}>
      {vault?.state === "ready" ? (
        <OpenVault vault={vault} onChanged={onChanged} />
      ) : (
        <>
        <SettingRow
          label={vault?.state === "locked" ? "Locked" : "No vault yet"}
          description={vault?.state === "locked" ? `It opens ${unlocksWords(vault).replace(/^./, (c) => c.toLowerCase())}. Unlock it on the Secrets page to change its key or passphrase.` : "Made on the Secrets page, with a passphrase or a key file."}
        >
          <a className={`btn btn--sm${vault?.state === "locked" ? " btn--primary" : ""}`} href={SECRETS}>
            {vault?.state === "locked" ? "Unlock" : "Set up"}
          </a>
        </SettingRow>
        {vault?.state === "locked" && <LoginUnlock vault={vault} onChanged={onChanged} />}
        </>
      )}
    </SettingsCard>
  );
}

function OpenVault({ vault, onChanged }: { vault: VaultStatus; onChanged: () => void }): ReactElement {
  const hasPassphrase = vault.slots.includes("passphrase");
  const devices = vault.devices ?? [];
  const [open, setOpen] = useState<Open>(null);
  const step = useVaultStep(onChanged);
  const toggle = (which: Open): void => {
    setOpen((o) => (o === which ? null : which));
    step.setError(null);
  };
  /** A fresh key, asked first, with the passphrase where there is one, as a wipe takes it. */
  const rotate = (form: HTMLFormElement): void => {
    const { passphrase } = takeSecretValues(form);
    if (hasPassphrase && !passphrase) return step.setError("Type the passphrase.");
    void step.run(() => secretsApi.rotate(passphrase), "Vault key changed", "Every secret is re-sealed under a fresh key.").then(ran);
  };
  const ran = (ok: boolean): void => {
    if (ok) setOpen(null);
  };

  const changePassphrase = (form: HTMLFormElement, remove: boolean): void => {
    if (!remove && !typedTwice(form, "next", "again")) return step.setError(MISMATCH);
    const { current, next } = takeSecretValues(form);
    if (hasPassphrase && !current) return step.setError("Type the current passphrase.");
    if (!remove && !next) return step.setError("Type the new passphrase.");
    void step
      .run(
        () => secretsApi.passphrase({ ...(current ? { current } : {}), ...(remove ? {} : { passphrase: next }) }),
        remove ? "Passphrase removed" : hasPassphrase ? "Passphrase changed" : "Passphrase set",
        remove ? "The key file opens the vault again." : hasPassphrase ? undefined : "The key file is gone: the vault locks after each start until you type it.",
      )
      .then(ran);
  };

  return (
    <>
      <SettingRow label="Opens" description={unlocksWords(vault)} />
      <SettingRow label="Hidden from what KOS writes" description={`${scrubbedWords(vault.scrubbed)}; each time one does, it is blanked out before anyone sees it or it is kept.`} />
      <SettingRow
        label="Vault key"
        description="Encrypt every secret again under a fresh key; nothing else changes."
        {...(open === "key"
          ? {
              below: (
                <VaultForm
                  label="Change the key"
                  hint={`Change the key? Every secret is re-sealed under a fresh one.${hasPassphrase ? " Type the passphrase to say so." : ""}`}
                  error={step.error}
                  onSubmit={rotate}
                  onCancel={() => setOpen(null)}
                  acts={
                    <button type="submit" className="btn btn--primary" disabled={step.busy}>
                      Change the key
                    </button>
                  }
                >
                  {hasPassphrase && <SecretField label="Passphrase" name="passphrase" autoFocus />}
                </VaultForm>
              ),
            }
          : {})}
      >
        <button type="button" className="btn btn--sm" aria-expanded={open === "key"} onClick={() => toggle("key")}>
          Change the key
        </button>
      </SettingRow>
      <SettingRow
        label="Passphrase"
        field="Vault passphrase"
        description={hasPassphrase ? "Set: the vault locks after each start until it is typed, and reveals and Wipe ask for it." : "None: a key file beside the vault opens it when KOS starts."}
        {...(open === "passphrase"
          ? {
              below: (
                <VaultForm
                  label="The vault's passphrase"
                  hint={
                    devices.length
                      ? "Change it; it stays the way back in. To go back to the key file, turn off unlock at login first."
                      : hasPassphrase
                        ? "Change it, or remove it to go back to the key file. Either needs the current one."
                        : "With a passphrase the key file is erased: the vault is locked after each start until you type it, and a forgotten passphrase loses every secret."
                  }
                  error={step.error}
                  onSubmit={(form) => changePassphrase(form, false)}
                  onCancel={() => setOpen(null)}
                  acts={
                    <>
                      {hasPassphrase && !devices.length && (
                        <button type="button" className="btn" disabled={step.busy} onClick={(e) => changePassphrase(e.currentTarget.form!, true)}>
                          Remove passphrase
                        </button>
                      )}
                      <button type="submit" className="btn btn--primary" disabled={step.busy}>
                        {hasPassphrase ? "Change passphrase" : "Set passphrase"}
                      </button>
                    </>
                  }
                >
                  {hasPassphrase && <SecretField label="Current passphrase" name="current" />}
                  <SecretField label={hasPassphrase ? "New passphrase" : "Passphrase"} name="next" newPassword />
                  <SecretField label="Type it again" name="again" newPassword />
                </VaultForm>
              ),
            }
          : {})}
      >
        <button type="button" className="btn btn--sm" aria-expanded={open === "passphrase"} onClick={() => toggle("passphrase")}>
          {hasPassphrase ? "Change" : "Add passphrase"}
        </button>
      </SettingRow>
      <LoginUnlock vault={vault} onChanged={onChanged} />
    </>
  );
}

/**
 * Unlock at login with KOS for Mac: on, the Mac on this computer opens the
 * vault whenever it connects, from a key in its Secure Enclave; off, the
 * passphrase after each start. Offered beside a passphrase only, which stays
 * the way back in.
 */
function LoginUnlock({ vault, onChanged }: { vault: VaultStatus; onChanged: () => void }): ReactElement | null {
  const [open, setOpen] = useState(false);
  const step = useVaultStep(onChanged);
  const toggle = (): void => {
    setOpen((o) => !o);
    step.setError(null);
  };
  const onDone = (ok: boolean): void => {
    if (ok) setOpen(false);
  };
  const locked = vault.state !== "ready";
  const device = vault.devices?.[0];
  const why = device ? undefined : !vault.mac ? "This KOS has no computer use, so no Mac can hold the key that opens it." : !vault.slots.includes("passphrase") ? "Set a passphrase first: it is the way back in if the Mac cannot open the vault." : "reason" in vault.mac ? vault.mac.reason : undefined;
  const form = (which: "login-on" | "login-off"): ReactNode => (
      <VaultForm
        label={which === "login-on" ? "Unlock at login" : "Turn off unlock at login"}
        hint={which === "login-on" ? "From now on the vault opens whenever KOS for Mac on this computer connects while you are logged in, with nothing typed. Type the passphrase to say so." : "After this the vault waits for the passphrase after each start. The vault gets a new key, so this Mac opens no copy of it either."}
        error={step.error}
        onSubmit={(f) => {
          const { passphrase } = takeSecretValues(f);
          if (!passphrase) return step.setError("Type the passphrase.");
          void (
            which === "login-on"
              ? step.run(() => secretsApi.addDevice(passphrase), "KOS for Mac now opens the vault at login")
              : step.run(() => secretsApi.removeDevice(device!.id, passphrase), "KOS for Mac no longer opens the vault", "It waits for the passphrase after each start.")
          ).then(onDone);
        }}
        onCancel={() => setOpen(false)}
        acts={
          <button type="submit" className="btn btn--primary" disabled={step.busy}>
            {which === "login-on" ? "Turn on" : "Turn off"}
          </button>
        }
      >
        <SecretField label="Passphrase" name="passphrase" autoFocus />
      </VaultForm>
    );
  return (
    <Row
      label="Unlock at login"
      scope="mac-host"
      onVm="explain"
      description={device ? `On, with KOS for Mac on ${device.name}; the passphrase stays the way back in.` : (why ?? `KOS for Mac on ${vault.mac && "name" in vault.mac ? vault.mac.name : "this Mac"} opens the vault while you are logged in; the passphrase stays the way back in.`)}
      explain="KOS for Mac on the host opens the vault while you are logged in. On this VM it opens with its passphrase."
      {...(open && !locked ? { below: form(device ? "login-off" : "login-on") } : {})}
    >
      <button type="button" className="btn btn--sm" disabled={locked || step.busy || (!device && why !== undefined)} {...(locked ? { title: "Unlock the vault first" } : {})} aria-expanded={open} onClick={toggle}>
        {device ? "Turn off" : "Turn on"}
      </button>
    </Row>
  );
}

/** Wipe, the danger zone's row: only once wipe is typed, and the passphrase where there is one. */
export function WipeRow({ vault, onChanged }: { vault: VaultStatus; onChanged: () => void }): ReactElement {
  const hasPassphrase = vault.slots.includes("passphrase");
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  /** Whether the passphrase field holds anything: its value stays in the field. */
  const [passTyped, setPassTyped] = useState(false);
  const step = useVaultStep(onChanged);
  const ready = typed === "wipe" && (!hasPassphrase || passTyped);
  return (
    <SettingRow
      label="Wipe the vault"
      field="Wipe vault"
      description="Erase the vault and every secret in it, for good."
      {...(open
        ? {
            below: (
              <VaultForm
                label="Wipe vault"
                hint={`Every secret goes, for good: the vault and its key are overwritten. Type wipe to confirm${hasPassphrase ? ", and the passphrase" : ""}.`}
                error={step.error}
                onSubmit={(form) => {
                  // Enter in a field submits past the disabled button: the word is checked here as well.
                  if (typed !== "wipe") return step.setError("Type wipe to confirm.");
                  if (hasPassphrase && !passTyped) return step.setError("Type the passphrase.");
                  const { passphrase } = takeSecretValues(form);
                  setPassTyped(false);
                  void step.run(() => secretsApi.wipe(passphrase), "Vault wiped", "Every secret in it is gone.").then((ok) => ok && setOpen(false));
                }}
                onCancel={() => setOpen(false)}
                acts={
                  <button type="submit" className="btn btn--danger" disabled={!ready || step.busy}>
                    Wipe everything
                  </button>
                }
              >
                <Field label="Type wipe">
                  <input className="kos-input kos-mono" placeholder="wipe" value={typed} autoComplete="off" spellCheck={false} onChange={(e) => setTyped(e.target.value)} />
                </Field>
                {hasPassphrase && (
                  <div className="vault-form-field" onInput={(e) => setPassTyped((e.target as HTMLInputElement).value !== "")}>
                    <SecretField label="Passphrase" name="passphrase" />
                  </div>
                )}
              </VaultForm>
            ),
          }
        : {})}
    >
      <button
        type="button"
        className="btn btn--sm btn--danger"
        aria-expanded={open}
        onClick={() => {
          setOpen((o) => !o);
          setTyped("");
          setPassTyped(false);
          step.setError(null);
        }}
      >
        Wipe vault
      </button>
    </SettingRow>
  );
}

/** A step under its row: what it does, its fields, then Cancel and what it confirms, last at the right. */
function VaultForm({ label, hint, error, onSubmit, onCancel, acts, children }: { label: string; hint: string; error: string | null; onSubmit: (form: HTMLFormElement) => void; onCancel: () => void; acts: ReactNode; children: ReactNode }): ReactElement {
  return (
    <form
      className="vault-form"
      aria-label={label}
      autoComplete="off"
      onSubmit={(e: FormEvent<HTMLFormElement>) => {
        e.preventDefault();
        onSubmit(e.currentTarget);
      }}
    >
      <p className="hint">{hint}</p>
      <div className="secret-gate-row">{children}</div>
      {error && (
        <p className="field-error" role="alert">
          {error}
        </p>
      )}
      <div className="vault-form-acts">
        <button type="button" className="btn" onClick={onCancel}>
          Cancel
        </button>
        {acts}
      </div>
    </form>
  );
}
