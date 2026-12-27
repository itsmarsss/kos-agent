import { useState, type FormEvent, type ReactElement, type ReactNode } from "react";
import { Field, Pill, SecretField, SettingRow, SettingsCard, takeSecretValues, toast } from "@kos/kit";
import type { VaultStatus } from "@kos/shared";

import { hrefFor } from "../routes.js";
import { MISMATCH, typedTwice } from "../secretparts.js";
import { refusal, secretsApi } from "../secrets.js";
import { maskingWords, scrubbedWords, unlocksWords } from "../secretstate.js";
import { UnlockForm, VaultRow } from "../VaultUnlock.js";
import { useSettings } from "./data.js";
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
function useVaultStep(onChanged: () => void): { busy: boolean; error: string | null; setError: (e: string | null) => void; run: (op: () => Promise<VaultStatus>, done: string) => Promise<boolean> } {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (op: () => Promise<VaultStatus>, done: string): Promise<boolean> => {
    setError(null);
    setBusy(true);
    try {
      await op();
      toast.success(done);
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
    <SettingsCard title="Vault" action={pill}>
      {vault?.state === "ready" ? (
        <OpenVault vault={vault} onChanged={onChanged} />
      ) : vault?.state === "locked" ? (
        <>
          <div className="settings-card-body">
            <UnlockForm status={vault} onDone={onChanged} />
          </div>
          <LoginUnlock vault={vault} onChanged={onChanged} />
        </>
      ) : (
        <SettingRow label="No vault yet">
          <a className="btn btn--sm" href={SECRETS}>
            Set up
          </a>
        </SettingRow>
      )}
    </SettingsCard>
  );
}

/** Where a tab keeps something in the vault and it is locked: opened there, and the tab read again. */
export function VaultNeeded({ label, description }: { label?: string; description?: string }): ReactElement | null {
  const { vault, reload, reloadVault } = useSettings();
  if (vault?.state !== "locked") return null;
  return (
    <VaultRow
      status={vault}
      {...(label ? { label } : {})}
      {...(description ? { description } : {})}
      onDone={() => {
        reloadVault();
        reload();
      }}
    />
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
    void step.run(() => secretsApi.rotate(passphrase), "Vault key changed").then(ran);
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
      )
      .then(ran);
  };

  return (
    <>
      <SettingRow label="Opens" description={unlocksWords(vault)} />
      <SettingRow label="Hidden from what KOS writes" description={maskingWords(vault) ?? scrubbedWords(vault.scrubbed)} />
      <SettingRow
        label="Vault key"
        {...(open === "key"
          ? {
              below: (
                <VaultForm
                  label="Change the key"
                  hint="Re-seal every secret under a fresh key?"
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
        description={hasPassphrase ? "Set; asked after each start." : "None; a key file opens it."}
        {...(open === "passphrase"
          ? {
              below: (
                <VaultForm
                  label="The vault's passphrase"
                  hint={
                    devices.length
                      ? "To remove it, turn off unlock at login first."
                      : hasPassphrase
                        ? "Needs the current one."
                        : "Forget it and the secrets are gone."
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

/** A Mac's key to the vault taken away: its slot goes and the vault's own key is changed, so a copy it kept opens nothing new. */
export function LoginOff({ slot, locked = false, hint, onChanged, onClose }: { slot: string; /** Shut now: the same passphrase opens it first. */ locked?: boolean; hint: string; onChanged: () => void; onClose: () => void }): ReactElement {
  const step = useVaultStep(onChanged);
  return (
    <VaultForm
      label="Turn off unlock at login"
      hint={hint}
      error={step.error}
      onSubmit={(f) => {
        const { passphrase } = takeSecretValues(f);
        if (!passphrase) return step.setError("Type the passphrase.");
        void step.run(async () => {
          if (locked) await secretsApi.unlock(passphrase);
          return secretsApi.removeDevice(slot, passphrase);
        }, "KOS for Mac no longer opens the vault").then((ok) => ok && onClose());
      }}
      onCancel={onClose}
      acts={
        <button type="submit" className="btn btn--primary" disabled={step.busy}>
          Turn off
        </button>
      }
    >
      <SecretField label="Passphrase" name="passphrase" autoFocus />
    </VaultForm>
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
  const locked = vault.state !== "ready";
  const device = vault.devices?.find((d) => !d.standing) ?? vault.devices?.[0];
  const why = device ? undefined : !vault.mac ? "No computer use here." : !vault.slots.includes("passphrase") ? "Set a passphrase first." : "reason" in vault.mac ? vault.mac.reason : undefined;
  const form = device ? (
    <LoginOff slot={device.id} hint="Passphrase after each start." onChanged={onChanged} onClose={() => setOpen(false)} />
  ) : (
    <VaultForm
      label="Unlock at login"
      hint="Opens at login on this Mac."
      error={step.error}
      onSubmit={(f) => {
        const { passphrase } = takeSecretValues(f);
        if (!passphrase) return step.setError("Type the passphrase.");
        void step.run(() => secretsApi.addDevice(passphrase), "KOS for Mac now opens the vault at login").then((ok) => ok && setOpen(false));
      }}
      onCancel={() => setOpen(false)}
      acts={
        <button type="submit" className="btn btn--primary" disabled={step.busy}>
          Turn on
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
      description={device ? (device.standing ? `${device.name}, ${device.standing === "unpaired" ? "not paired" : "not seen yet"}` : `On, ${device.name}`) : (why ?? `Off; KOS for Mac on ${vault.mac && "name" in vault.mac ? vault.mac.name : "this Mac"} can open it`)}
      explain="On this VM it opens with its passphrase."
      {...(open && !locked ? { below: form } : {})}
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
      description="Erases every secret."
      {...(open
        ? {
            below: (
              <VaultForm
                label="Wipe vault"
                hint={`Type wipe${hasPassphrase ? " and the passphrase" : ""}.`}
                error={step.error}
                onSubmit={(form) => {
                  // Enter in a field submits past the disabled button: the word is checked here as well.
                  if (typed !== "wipe") return step.setError("Type wipe to confirm.");
                  if (hasPassphrase && !passTyped) return step.setError("Type the passphrase.");
                  const { passphrase } = takeSecretValues(form);
                  setPassTyped(false);
                  void step.run(() => secretsApi.wipe(passphrase), "Vault wiped").then((ok) => ok && setOpen(false));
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
