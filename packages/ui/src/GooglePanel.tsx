import { useCallback, useEffect, useRef, useState, type ReactElement } from "react";
import { Field, Pill, Switch, Tag } from "@kos/kit";
import { googleSignInUrl } from "@kos/shared";

import { api, type GoogleInfo } from "./api.js";
import { ConfirmButton, FieldRow } from "./kit.js";

/**
 * The owner's Google account: Calendar, Gmail, Drive and Docs.
 *
 * Three steps, each shown once the one before is done: the OAuth client's
 * JSON from Google Cloud goes into the vault, the owner signs in with Google
 * in their browser, and the switches say how far KOS may go. Read-only
 * until changes are allowed, and sending mail is a switch of its own. While
 * a sign-in starts and waits in the browser the page looks again every few
 * seconds: Google's address arrives once the server is up, which the first
 * time waits on its download.
 */

const POLL_MS = 2000;
const SCOPE_PREFIX = "https://www.googleapis.com/auth/";

function scopeWord(scope: string): string {
  return scope.startsWith(SCOPE_PREFIX) ? scope.slice(SCOPE_PREFIX.length) : scope;
}

function serverWords(info: GoogleInfo): { tone: "ok" | "warn" | "muted"; word: string; hint: string } {
  if (!info.settings.on) return { tone: "muted", word: "Off", hint: "KOS does not use the account while this is off. The sign-in is kept." };
  if (info.signingIn) return { tone: "warn", word: "Signing in", hint: googleSignInUrl(info.signInUrl) ? "Waiting for you to finish in the browser." : "Starting the Google server." };
  if (info.server?.error) return { tone: "warn", word: "Not running", hint: info.server.error };
  if (info.server?.connected) return { tone: "ok", word: "Connected", hint: `${info.server.tools} tools, ${info.settings.changes ? "reading and changing" : "reading only"}.` };
  return { tone: "muted", word: "Starting", hint: "The Google server is starting." };
}

export function GooglePanel(): ReactElement {
  const [info, setInfo] = useState<GoogleInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [json, setJson] = useState("");
  const [address, setAddress] = useState("");
  const [replacing, setReplacing] = useState(false);
  /** Open Google's address once it arrives, for the sign-in this page started. */
  const openWhenReady = useRef(false);

  const load = useCallback(() => {
    void api.google().then(setInfo, (err: unknown) => setError(err instanceof Error ? err.message : String(err)));
  }, []);
  useEffect(load, [load]);
  useEffect(() => {
    if (!info?.signingIn) return;
    const timer = setInterval(load, POLL_MS);
    return () => clearInterval(timer);
  }, [info?.signingIn, load]);
  /** Only an https address on accounts.google.com is opened or linked, whatever the host said. */
  const signInUrl = googleSignInUrl(info?.signInUrl);
  useEffect(() => {
    if (!signInUrl || !openWhenReady.current) return;
    openWhenReady.current = false;
    window.open(signInUrl, "_blank", "noopener,noreferrer");
  }, [signInUrl]);

  const run = (work: Promise<GoogleInfo>, after?: (next: GoogleInfo) => void): void => {
    setBusy(true);
    setError(null);
    void work
      .then((next) => {
        setInfo(next);
        after?.(next);
      }, (err: unknown) => {
        // What failed may be stale: another surface may have started or ended a sign-in.
        openWhenReady.current = false;
        setError(err instanceof Error ? err.message : String(err));
        load();
      })
      .finally(() => setBusy(false));
  };

  const importClient = (): void =>
    run(api.importGoogleClient(json), () => {
      setJson("");
      setReplacing(false);
    });

  /** Google's page opens in a tab of its own once the server gives it, with no handle back to this one; the link stays for a browser that blocks it. */
  const signIn = (): void => {
    openWhenReady.current = true;
    run(api.googleSignIn(info?.email ?? address.trim()));
  };

  const cancelSignIn = (): void => {
    openWhenReady.current = false;
    run(api.cancelGoogleSignIn());
  };

  const readFile = (file: File | undefined): void => {
    if (file) void file.text().then(setJson);
  };

  if (!info) return <p className="hint">{error ?? "Loading…"}</p>;
  const state = serverWords(info);
  const showImport = !info.client || replacing;

  return (
    <>
      {error && (
        <p className="ops-alert ops-alert--err" role="alert">
          {error}
        </p>
      )}
      {info.vault && !info.client && <p className="hint">The OAuth client is kept in the vault, and {info.vault}.</p>}
      {showImport ? (
        <Field
          label="OAuth client"
          hint={`The JSON Google Cloud downloads for a Desktop app client (Clients > Download JSON). It is kept in the vault, never in a file; delete the download once it is here. A Web application client needs ${info.redirectUri} as a redirect URI.`}
        >
          <div className="set-install-json">
            <textarea className="ops-textarea" rows={4} placeholder='{"installed": {"client_id": "….apps.googleusercontent.com", "client_secret": "…"}}' value={json} onChange={(e) => setJson(e.target.value)} />
            <div className="set-inline">
              <input type="file" accept="application/json,.json" aria-label="Choose the client JSON file" onChange={(e) => readFile(e.target.files?.[0])} />
              <button type="button" className="btn btn--sm btn--primary" disabled={busy || !json.trim()} onClick={importClient}>
                Import
              </button>
              {replacing && (
                <button type="button" className="btn btn--sm" onClick={() => setReplacing(false)}>
                  Cancel
                </button>
              )}
            </div>
          </div>
        </Field>
      ) : (
        <div className="set-rows">
          <FieldRow label="OAuth client" hint={<code>{info.client!.id}</code>}>
            <button type="button" className="link" onClick={() => setReplacing(true)}>
              Replace
            </button>
          </FieldRow>
        </div>
      )}

      {info.client && (
        <div className="set-rows">
          <FieldRow
            label={info.account ? info.account.email : "Google account"}
            badge={info.account ? <Pill tone={state.tone}>{state.word}</Pill> : undefined}
            hint={info.account ? state.hint : "Not signed in. Sign in opens Google in your browser; KOS never sees your password, and refuses any account but the address you give."}
            meta={
              info.account && (
                <span className="set-origin">
                  {info.account.scopes.map((s) => (
                    <Tag key={s} mono>
                      {scopeWord(s)}
                    </Tag>
                  ))}
                </span>
              )
            }
          >
            {!info.email && (
              <input className="kos-input" type="email" placeholder="you@gmail.com" aria-label="Your Google address" value={address} onChange={(e) => setAddress(e.target.value)} />
            )}
            <button type="button" className="btn btn--sm" disabled={busy || info.signingIn || (!info.email && !address.trim())} onClick={signIn}>
              {info.account ? "Sign in again" : "Sign in with Google"}
            </button>
            {info.account && (
              <ConfirmButton
                label="Disconnect"
                text="Revokes KOS's access at Google and deletes the sign-in from this computer. The client stays in the vault."
                disabled={busy}
                onConfirm={() => run(api.disconnectGoogle())}
              />
            )}
          </FieldRow>
        </div>
      )}
      {info.signingIn && (
        <p className="hint">
          {signInUrl ? (
            <>
              Finish signing in in the browser.{" "}
              <a href={signInUrl} target="_blank" rel="noopener noreferrer">
                Open the Google sign-in
              </a>
            </>
          ) : (
            "Starting the Google server. The first time it downloads, which can take a few minutes."
          )}{" "}
          <button type="button" className="link" disabled={busy} onClick={cancelSignIn}>
            Cancel
          </button>
        </p>
      )}
      {info.jail === "none" && (
        <p className="ops-alert ops-alert--err" role="alert">
          {info.server?.connected ? "Running without the jail" : "Not started: no jail"}: {info.jailProblem ?? "this computer has none"}.
        </p>
      )}
      {info.error && (
        <p className="ops-alert ops-alert--err" role="alert">
          {info.error}
        </p>
      )}
      {info.account && info.missing.length > 0 && !info.signingIn && (
        <p className="hint">Sign in again to grant what this mode needs: {info.missing.map(scopeWord).join(", ")}.</p>
      )}

      {info.account && (
        <div className="set-rows">
          <FieldRow label="Use Google" hint="Calendar, Gmail, Drive and Docs. Reading runs without asking; anything a guest starts never reaches it.">
            <Switch label="Use Google" on={info.settings.on} disabled={busy} onChange={(on) => run(api.setGoogle({ on }))} />
          </FieldRow>
          <FieldRow label="Allow changes" hint="Creating, editing and deleting events, Drive files and Docs; mail stays read-only. Each change asks you, every time: no quick repeat, schedule or Auto lets one through.">
            <Switch label="Allow changes" on={info.settings.changes} disabled={busy} onChange={(changes) => run(api.setGoogle({ changes }))} />
          </FieldRow>
          <FieldRow label="Allow mail changes and sending" hint="Drafts, labels and sending, together: Google has no permission that drafts without also allowing a send. Each email asks you, every time: nothing you saved covers a send.">
            <Switch label="Allow mail changes and sending" on={info.settings.send} disabled={busy || !info.settings.changes} onChange={(send) => run(api.setGoogle({ send }))} />
          </FieldRow>
        </div>
      )}
    </>
  );
}
