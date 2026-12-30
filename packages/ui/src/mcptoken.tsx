import { Chips, Field, readSecretValues, SecretField } from "@kos/kit";
import { sentInClear } from "@kos/shared";
import { useState, type ReactElement } from "react";

/**
 * A server's token as its two forms ask for it (adding one, and its sheet):
 * the value, write-only, and the header it goes in. The value is read from
 * the form as it is sent and is never in React state.
 */

const AUTHORIZATION = "Authorization";

/** The header a token goes in: Authorization as a bearer's, or another by its name. `now` is the server's as it stands, which it follows until the owner sets one here. */
export function useHeader(now?: string): { header: string; fields: (error?: string | null) => ReactElement; ready: boolean; touched: boolean } {
  const own = now !== undefined && now.toLowerCase() !== AUTHORIZATION.toLowerCase();
  const [chosen, setOther] = useState<boolean>();
  const [typed, setName] = useState<string>();
  const other = chosen ?? own;
  const name = typed ?? (own ? now : "");
  return {
    header: other ? name.trim() : AUTHORIZATION,
    ready: !other || name.trim() !== "",
    touched: chosen !== undefined || typed !== undefined,
    fields: (error) => (
      <>
        <Field label="Sent as" group>
          <Chips small label="Sent as" options={[["bearer", "Bearer token"], ["other", "Another header"]] as const} selected={other ? "other" : "bearer"} onChoose={(v) => setOther(v === "other")} />
        </Field>
        {other && (
          <Field label="Header" error={error ?? null}>
            <input className="kos-input kos-mono" value={name} placeholder="X-API-Key" autoComplete="off" autoCapitalize="off" spellCheck={false} onChange={(e) => setName(e.target.value)} />
          </Field>
        )}
      </>
    ),
  };
}

/** The token's field, with what the owner should see before they send one in the clear. */
export function TokenField({ url, set = false, optional = false }: { url: string; set?: boolean; optional?: boolean }): ReactElement {
  return (
    <>
      <SecretField label={optional ? "Token (optional)" : set ? "New token" : "Token"} name="token" set={set} {...(set ? {} : { placeholder: "" })} />
      {sentInClear(url) && (
        <p className="secret-warn" role="note">
          Sent unencrypted
        </p>
      )}
    </>
  );
}

/** The token typed in a form, if one is. */
export const typedToken = (form: HTMLFormElement): string | undefined => readSecretValues(form)["token"]?.trim() || undefined;
