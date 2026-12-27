import { useEffect, useState, type ReactElement } from "react";

import type { VaultStatus } from "@kos/shared";

import { Drawer } from "./Drawer.js";
import { secretsApi } from "./secrets.js";
import { SecretSheet, type SecretSheetProps } from "./SecretSheet.js";
import { UnlockForm } from "./VaultUnlock.js";

/**
 * A new secret added away from the Secrets page: a request for one, a draft
 * that holds one. The vault is opened first where it is locked, in the sheet's
 * own place, so what is typed is never refused at the end for a locked vault.
 */
export function NewSecret({ open, onClose, ...sheet }: SecretSheetProps): ReactElement {
  /** The vault as read when this opened: null until it has answered, "open" also where it could not be read, as the sheet says why itself. */
  const [vault, setVault] = useState<VaultStatus | "open" | null>(null);
  useEffect(() => {
    if (!open) return setVault(null);
    let live = true;
    secretsApi.status().then(
      (s) => live && setVault(s.state === "locked" ? s : "open"),
      () => live && setVault("open"),
    );
    return () => {
      live = false;
    };
  }, [open]);
  const locked = open && vault !== null && vault !== "open" ? vault : null;
  return (
    // Drawn at the body, and still inside what opened it: a composer can be a form, and these forms' Enter is not its Send.
    <div className="new-secret" onSubmit={(e) => e.stopPropagation()}>
      <Drawer open={locked !== null} title="Vault locked" onClose={onClose}>
        {locked && <UnlockForm status={locked} onDone={() => setVault("open")} />}
      </Drawer>
      <SecretSheet {...sheet} open={open && vault === "open"} onClose={onClose} />
    </div>
  );
}
