import { useCallback, useEffect, useRef, useState, type ReactElement, type ReactNode } from "react";
import { Chips, Explain, Field, IconButton, Menu, type MenuItem, MoreIcon, Pill, SettingRow, SettingsCard, SettingsLoading, Switch, Tag, toast, type Tone, useSheetMode } from "@kos/kit";
import { adminConsentUrl, errorWords, googleSignInUrl, providerWord, signInUrlOf } from "@kos/shared";

import { ACCOUNT_COLORS, api, type AccountCapability, type AccountColor, type AccountPatch, type AccountProvider, type AccountRemoved, type AccountView, type ConnectionsView } from "./api.js";
import { FitName } from "./finder/names.js";
import { CommandLine } from "./kit.js";
import { socket } from "./socket.js";

/**
 * The owner's outside accounts (docs/connections.md): several Google and
 * Microsoft accounts, personal and work or school, each read only. Each is a
 * card with its state and switches; Add account picks the provider (and for
 * Microsoft, personal or work or school) and starts the sign-in on the
 * provider's own page; each provider's app registration is set up once,
 * folded under App setup. While a sign-in waits the page looks again every
 * two seconds, since the sign-in address and Microsoft's code arrive once
 * the account's server is up.
 */

const POLL_MS = 2000;
/** How long after a sign-in lands the poll waits for its server to come up. */
const START_WAIT_MS = 60_000;

/** Signed in, its server still coming up: "Starting" until it is. */
function starting(a: AccountView): boolean {
  return a.status === "connected" && a.jail !== "none" && !a.server?.connected && !a.server?.error;
}

const CAPABILITY_WORDS: Record<AccountCapability, string> = { mail: "Mail", calendar: "Calendar", files: "Files" };
const COLOR_WORDS: Record<AccountColor, string> = { blue: "Blue", green: "Green", orange: "Orange", purple: "Purple", red: "Red", teal: "Teal", yellow: "Yellow", gray: "Grey" };

/** Where the owner takes KOS's access away in the account itself, for a remove that could not revoke it. */
function revokeWhere(provider: AccountProvider, kind: AccountView["kind"]): string {
  if (provider === "google") return "myaccount.google.com/permissions";
  return kind === "work" ? "myapps.microsoft.com" : "account.microsoft.com/privacy/app-access";
}

const capital = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

/** An account's state in a word on its pill, and its tone. */
export function standing(a: AccountView): { tone: Tone; word: string } {
  switch (a.status) {
    case "connected":
      if (a.server?.error) return { tone: "warn", word: "Not running" };
      // No jail for its server here: it is never started, and the card says why.
      if (a.jail === "none" && !a.server?.connected) return { tone: "danger", word: "Not started" };
      return a.server?.connected ? { tone: "ok", word: "Connected" } : { tone: "muted", word: "Starting" };
    case "signing_in":
      return { tone: "accent", word: "Signing in" };
    case "needs_reconnect":
      return { tone: "danger", word: "Needs sign-in" };
    case "needs_admin":
      return { tone: "warn", word: "Needs admin approval" };
    case "off":
      return { tone: "muted", word: "Off" };
  }
}

/** What a remove says before it is confirmed: what goes, and what the owner does in the account too. */
export function removeWords(a: AccountView): string {
  const who = a.address ? `${a.label} (${a.address})` : a.label;
  const gone = `deletes its sign-in, downloads and cached calendar from this computer. Its mail, events and files stay in the account.`;
  return a.provider === "google"
    ? `Removes ${who}: KOS revokes its access at Google and ${gone}`
    : `Removes ${who}: KOS ${gone} Microsoft has no way for KOS to revoke its access: remove KOS at ${revokeWhere(a.provider, a.kind)} too.`;
}

/** What a remove did, said once it is done. */
function removedToast(a: AccountView, removed: AccountRemoved): void {
  if (removed.revoked === true) toast.success(`Removed ${a.label}`, { description: "Google revoked KOS's access" });
  else toast.warning(`Removed ${a.label}`, { description: `${removed.revoked === false ? "Google did not confirm the revoke" : "Microsoft keeps KOS's access until you take it away"}: remove KOS at ${revokeWhere(a.provider, a.kind)}`, duration: 12_000 });
}

export function ConnectionsPanel(): ReactElement {
  const [view, setView] = useState<ConnectionsView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState(false);
  const [setup, setSetup] = useState<Record<AccountProvider, boolean>>({ google: false, microsoft: false });
  /**
   * Google sign-ins this page started, each with the tab opened on the press
   * (a browser lets a tab open only on a press, not later from a poll): it
   * goes to Google's page once that arrives, and shuts if the sign-in ends
   * without one. The page's own link stays for a browser that blocked it.
   */
  const tabs = useRef(new Map<string, { tab: Window; sent: boolean }>());

  const load = useCallback(() => {
    void api.connections().then(
      (v) => {
        setView(v);
        setError(null);
      },
      (err: unknown) => setError(errorWords(err instanceof Error ? err.message : String(err))),
    );
  }, []);
  useEffect(load, [load]);
  // The host says when an account's standing changed (a sign-in landed or failed, a lapse, a server up): read again.
  useEffect(() => socket.watch("connections", {}, () => load()), [load]);
  /**
   * The poll is the fallback for a socket that is down: while a sign-in
   * waits, and for a while after one lands, until its server is up.
   */
  const waiting = view?.accounts.some((a) => a.status === "signing_in" || starting(a)) ?? false;
  const latest = useRef(view);
  latest.current = view;
  useEffect(() => {
    if (!waiting) return undefined;
    const since = Date.now();
    // Back on the page (from Google's tab): read now, not at the next tick.
    const back = (): void => {
      if (document.visibilityState === "visible") load();
    };
    const stop = (): void => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", back);
    };
    const timer = setInterval(() => {
      if (latest.current?.accounts.every((a) => a.status !== "signing_in") && Date.now() - since > START_WAIT_MS) return stop();
      if (document.visibilityState !== "hidden") load();
    }, POLL_MS);
    document.addEventListener("visibilitychange", back);
    return stop;
  }, [waiting, load]);
  useEffect(() => {
    for (const [id, { tab, sent }] of tabs.current) {
      // A read that lands before the sign-in was asked for says nothing of it yet.
      if (!sent) continue;
      if (tab.closed) {
        tabs.current.delete(id);
        continue;
      }
      const a = view?.accounts.find((x) => x.id === id);
      const url = a?.status === "signing_in" ? googleSignInUrl(a.signInUrl) : undefined;
      if (url) tab.location.replace(url);
      else if (a?.status === "signing_in") continue;
      else tab.close();
      tabs.current.delete(id);
    }
  }, [view]);
  /**
   * Each account's status at the last read: a sign-in that lands says which
   * address it landed as, so a sign-in as an account the owner did not mean
   * (someone else's return address pasted) is caught at once.
   */
  const was = useRef(new Map<string, AccountView["status"]>());
  useEffect(() => {
    for (const a of view?.accounts ?? []) {
      if (was.current.get(a.id) === "signing_in" && a.status === "connected" && a.address) toast.success(`${a.label} is signed in`, { description: a.address, duration: 10_000 });
      was.current.set(a.id, a.status);
    }
  }, [view]);
  // A tab still blank when the page goes is shut with it.
  useEffect(() => {
    const open = tabs.current;
    return () => {
      for (const { tab } of open.values()) if (!tab.closed) tab.close();
      open.clear();
    };
  }, []);

  /** A change sent; what comes back is the whole view. What failed may be stale, so the page reads again. */
  const run = <T extends ConnectionsView>(work: Promise<T>, after?: (next: T) => void, failed?: () => void): void => {
    setBusy(true);
    setError(null);
    void work
      .then(
        (next) => {
          setView(next);
          after?.(next);
        },
        (err: unknown) => {
          failed?.();
          setError(errorWords(err instanceof Error ? err.message : String(err)));
          load();
        },
      )
      .finally(() => setBusy(false));
  };

  if (!view) return error ? <p className="ops-alert ops-alert--err" role="alert">{error}</p> : <SettingsLoading strip={0} cards={[1, 2]} />;

  /** While the record cannot be read every change is refused: the controls say so by being off. */
  const held = busy || Boolean(view.problem);
  /** A blank tab of its own, opened on the press, with no handle back to this page. */
  const blankTab = (provider: AccountProvider): Window | null => {
    if (provider !== "google") return null;
    const tab = window.open("about:blank", "_blank");
    if (tab) tab.opener = null;
    return tab;
  };
  const signIn = (a: AccountView): void => {
    const tab = blankTab(a.provider);
    if (tab) tabs.current.set(a.id, { tab, sent: false });
    run(
      api.accountSignIn(a.id),
      () => {
        const entry = tabs.current.get(a.id);
        if (entry) entry.sent = true;
      },
      () => {
        tab?.close();
        tabs.current.delete(a.id);
      },
    );
  };
  const act = {
    patch: (a: AccountView, patch: AccountPatch) => run(api.updateAccount(a.id, patch)),
    signIn,
    cancel: (a: AccountView) => {
      tabs.current.get(a.id)?.tab.close();
      tabs.current.delete(a.id);
      run(api.cancelAccountSignIn(a.id));
    },
    returned: (a: AccountView, url: string, done: () => void) => run(api.returnAccountSignIn(a.id, url), done),
    primary: (a: AccountView) => run(api.setPrimaryAccount(a.id)),
    remove: (a: AccountView) => run(api.removeAccount(a.id), (next) => removedToast(a, next.removed)),
  };

  return (
    <>
      <SettingsCard
        title="Accounts"
        sub="Read only. KOS reads each account's mail, calendars and files, and never sends, changes or deletes anything in it. You sign in on Google's or Microsoft's own page; KOS never sees your password."
        action={
          adding ? undefined : (
            <button type="button" className="btn btn--sm" disabled={held} data-field="Add account" onClick={() => setAdding(true)}>
              Add account
            </button>
          )
        }
      >
        {(view.problem || (error && error !== view.problem)) && (
          <div className="settings-card-body">
            {view.problem && (
              <p className="ops-alert ops-alert--err" role="alert">
                KOS cannot read its record of your accounts: {view.problem}. {view.accounts.length ? "These are from its backup. " : ""}Nothing here can be changed until it is fixed.
              </p>
            )}
            {error && error !== view.problem && (
              <p className="ops-alert ops-alert--err" role="alert">
                {error}
              </p>
            )}
          </div>
        )}
        {view.accounts.length === 0 && !adding && <SettingRow label="No accounts yet" description={<Explain>Add your personal and school or work accounts, Google or Microsoft.</Explain>} />}
        {view.accounts.map((a) => (
          <AccountCard key={a.id} account={a} busy={held} act={act} msClient={"id" in view.clients.microsoft ? view.clients.microsoft.id : undefined} />
        ))}
        {adding && (
          <div className="settings-card-body">
            <AddAccount
              view={view}
              busy={held}
              onCancel={() => setAdding(false)}
              onSetup={(p) => setSetup((s) => ({ ...s, [p]: true }))}
              onAdd={(input) => {
                const tab = blankTab(input.provider);
                run(
                  api.addAccount(input),
                  (next) => {
                    if (tab) tabs.current.set(next.account.id, { tab, sent: true });
                    setAdding(false);
                  },
                  () => tab?.close(),
                );
              }}
            />
          </div>
        )}
      </SettingsCard>
      <SettingsCard title="App setup" sub={<Explain>Each provider's app registration, set up once, before its first account.</Explain>} field="App setup">
        <div className="settings-card-body conn-setup">
          {(["google", "microsoft"] as const).map((p) => (
            <AppSetup key={p} provider={p} view={view} busy={held} open={setup[p]} onToggle={(open) => setSetup((s) => ({ ...s, [p]: open }))} run={run} />
          ))}
        </div>
      </SettingsCard>
    </>
  );
}

interface CardActs {
  patch: (a: AccountView, patch: AccountPatch) => void;
  signIn: (a: AccountView) => void;
  cancel: (a: AccountView) => void;
  /** Hand KOS the address Google's page sent the browser back to; `done` once it was taken. */
  returned: (a: AccountView, url: string, done: () => void) => void;
  primary: (a: AccountView) => void;
  remove: (a: AccountView) => void;
}

/**
 * One account as an item row: its mark in its colour, its name, state and
 * address, what KOS reads of it, the on switch, and a ⋯ menu holding
 * Rename, Colour, what it reads, Make primary and Remove (asked first).
 */
function AccountCard({ account: a, busy, act, msClient }: { account: AccountView; busy: boolean; act: CardActs; msClient: string | undefined }): ReactElement {
  const [renaming, setRenaming] = useState<string | null>(null);
  const [colouring, setColouring] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [menu, setMenu] = useState(false);
  const more = useRef<HTMLButtonElement>(null);
  const face = useRef<HTMLButtonElement>(null);
  // A phone's row is a mark, a name, one line and a state: every verb is in the menu a tap or a long press opens.
  const narrow = useSheetMode();
  // Renamed, the row is its field and the desk's controls: a face over it would take the taps meant for the field.
  const phone = narrow && renaming === null;
  const state = standing(a);
  const kind = a.kind === "work" ? "Work or school" : a.kind === "personal" ? "Personal" : null;
  const saveName = (): void => {
    const next = renaming?.trim() ?? "";
    setRenaming(null);
    if (next && next !== a.label) act.patch(a, { label: next });
  };
  const waiting = a.status === "needs_reconnect" || a.status === "needs_admin";
  const canSignIn = a.status !== "signing_in" && a.status !== "off" && (waiting || !a.address);
  const items: MenuItem[] = [
    ...(phone && canSignIn ? [{ label: a.address ? "Reconnect" : "Sign in", act: () => act.signIn(a), disabled: busy }] : []),
    ...(phone ? [{ label: "Use this account", checked: a.status !== "off", toggle: true, disabled: busy, act: () => act.patch(a, { on: a.status === "off" }) }] : []),
    { label: "Rename", act: () => setRenaming(a.label), disabled: busy },
    { label: "Colour", act: () => setColouring(true), disabled: busy },
    ...(Object.keys(CAPABILITY_WORDS) as AccountCapability[]).map((c, i) => ({ label: `Read ${CAPABILITY_WORDS[c].toLowerCase()}`, checked: a.capabilities[c], divided: i === 0, disabled: busy, act: () => act.patch(a, { capabilities: { [c]: !a.capabilities[c] } }) })),
    // Signing in again on a healthy account grants what KOS reads now, after a change of scopes.
    ...(a.address && !waiting && a.status !== "signing_in" && a.status !== "off" ? [{ label: "Reconnect", act: () => act.signIn(a), disabled: busy, divided: true }] : []),
    ...(!a.primary && a.address ? [{ label: "Make primary", act: () => act.primary(a), disabled: busy }] : []),
    { label: "Remove", danger: true, divided: true, disabled: busy, act: () => setRemoving(true) },
  ];
  return (
    <article className={`conn-card setting-row setting-row--item cal-tone--${a.color}`} aria-label={`${a.label}, ${providerWord(a.provider)}, ${state.word}`} data-field="Accounts">
      <span className="setting-mark conn-mark" title={providerWord(a.provider)} aria-hidden="true">
        {a.provider === "google" ? "G" : "M"}
      </span>
      <div className="setting-text">
        {renaming !== null ? (
          <input
            className="kos-input conn-rename"
            aria-label={`New name for ${a.label}`}
            value={renaming}
            maxLength={40}
            autoFocus
            onChange={(e) => setRenaming(e.target.value)}
            onBlur={saveName}
            onKeyDown={(e) => {
              if (e.key === "Enter") saveName();
              if (e.key === "Escape") {
                e.stopPropagation();
                setRenaming(null);
              }
            }}
          />
        ) : (
          <div className="setting-label">
            <span className="setting-name">{a.label}</span>
            {a.primary && !phone && <Pill tone="accent">Primary</Pill>}
            <Pill tone={state.tone}>{state.word}</Pill>
            {kind && !phone && <Tag>{kind}</Tag>}
          </div>
        )}
        <p className="setting-desc conn-card-address">
          {providerWord(a.provider)} · {a.address ?? "not signed in yet"}
        </p>
        {!phone && (
          <div className="conn-reads" aria-label={`What KOS reads of ${a.label}`}>
            {(Object.keys(CAPABILITY_WORDS) as AccountCapability[]).map((c) => (
              <span key={c} className={`tag conn-read${a.capabilities[c] ? "" : " is-off"}`} title={a.capabilities[c] ? `KOS reads its ${CAPABILITY_WORDS[c].toLowerCase()}` : `KOS does not read its ${CAPABILITY_WORDS[c].toLowerCase()}`}>
                {CAPABILITY_WORDS[c]}
              </span>
            ))}
          </div>
        )}
      </div>
      {phone ? (
        <button type="button" ref={face} className="setting-face" aria-haspopup="menu" aria-expanded={menu} aria-label={`${a.label}, ${state.word}: actions`} onClick={() => setMenu(true)} onContextMenu={(e) => e.preventDefault()} />
      ) : (
        <div className="setting-ctl">
          {canSignIn && (
            <button type="button" className="btn btn--sm btn--primary" disabled={busy} onClick={() => act.signIn(a)}>
              {a.address ? "Reconnect" : "Sign in"}
            </button>
          )}
          <Switch label={`Use ${a.label}`} on={a.status !== "off"} disabled={busy} onChange={(on) => act.patch(a, { on })} />
          <IconButton tone="bare" ref={more} label={`More for ${a.label}`} aria-expanded={menu} onClick={() => setMenu((v) => !v)}>
            <MoreIcon size={14} title="" />
          </IconButton>
        </div>
      )}
      <Menu open={menu} onClose={() => setMenu(false)} anchor={phone ? face : more} label={`${a.label}'s actions`} items={items.map((item) => ({ ...item, act: () => { setMenu(false); item.act(); } }))} />
      <div className="setting-below">
        {colouring && (
          <div className="conn-colours" role="radiogroup" aria-label={`${a.label}'s colour`}>
            {ACCOUNT_COLORS.map((c) => (
              <button
                key={c}
                type="button"
                role="radio"
                aria-checked={c === a.color}
                aria-label={COLOR_WORDS[c]}
                title={COLOR_WORDS[c]}
                className={`conn-swatch conn-swatch--pick cal-tone--${c}`}
                disabled={busy}
                onClick={() => {
                  setColouring(false);
                  if (c !== a.color) act.patch(a, { color: c });
                }}
              />
            ))}
          </div>
        )}
        {removing && (
          <div className="conn-confirm" role="alertdialog" aria-label={`Remove ${a.label}`}>
            <p className="hint">{removeWords(a)}</p>
            <div className="set-inline">
              <button type="button" className="btn btn--sm btn--ghost" autoFocus onClick={() => setRemoving(false)}>
                Cancel
              </button>
              <button
                type="button"
                className="btn btn--sm btn--danger"
                disabled={busy}
                onClick={() => {
                  setRemoving(false);
                  act.remove(a);
                }}
              >
                Remove {a.label}
              </button>
            </div>
          </div>
        )}
        <AccountNotes account={a} busy={busy} act={act} msClient={msClient} />
      </div>
    </article>
  );
}

/** What an account's state asks of the owner: the sign-in step, the admin's approval, why it stopped, a missing jail. */
function AccountNotes({ account: a, busy, act, msClient }: { account: AccountView; busy: boolean; act: CardActs; msClient: string | undefined }): ReactElement | null {
  const notes: ReactNode[] = [];
  if (a.status === "signing_in") notes.push(<SignInStep key="signin" account={a} busy={busy} onCancel={() => act.cancel(a)} onReturned={(url, done) => act.returned(a, url, done)} />);
  if (a.status === "needs_admin") notes.push(<AdminStep key="admin" account={a} msClient={msClient} />);
  if (a.error && a.status !== "signing_in" && a.status !== "needs_admin")
    notes.push(
      <p key="error" className="ops-alert ops-alert--err" role="alert">
        {a.error}
      </p>,
    );
  if (a.status === "connected" && a.server?.error)
    notes.push(
      <p key="server" className="hint">
        Its server is not running: {a.server.error}
      </p>,
    );
  if (a.jail === "none")
    notes.push(
      <p key="jail" className="ops-alert ops-alert--err" role="alert">
        {a.server?.connected ? `Running without the jail: ${a.jailProblem ?? "this computer has none"}.` : `Not started. ${capital(a.jailProblem ?? "this computer has no jail for it")}.`}
      </p>,
    );
  return notes.length ? <div className="conn-notes">{notes}</div> : null;
}

/** A sign-in waiting: Google's consent page to open, or Microsoft's code and the page to type it at. */
function SignInStep({ account: a, busy, onCancel, onReturned }: { account: AccountView; busy: boolean; onCancel: () => void; onReturned: (url: string, done: () => void) => void }): ReactElement {
  const url = signInUrlOf(a.provider, a.signInUrl);
  const cancel = (
    <button type="button" className="btn btn--sm btn--ghost" disabled={busy} onClick={onCancel}>
      Cancel
    </button>
  );
  if (!url)
    return (
      <div className="conn-step">
        <p className="hint">Starting {a.label}'s server. The first time it downloads, which can take a few minutes.</p>
        {cancel}
      </div>
    );
  if (a.provider === "google")
    return (
      <div className="conn-step">
        <p className="hint">Finish signing in on Google's page, as the account you mean to add.</p>
        <span className="set-inline">
          <a className="btn btn--sm btn--primary" href={url} target="_blank" rel="noopener noreferrer">
            Open Google's sign-in
          </a>
          {cancel}
        </span>
        <ReturnAddress busy={busy} onReturned={onReturned} />
      </div>
    );
  return (
    <div className="conn-step">
      <p className="hint">
        Open{" "}
        <a className="link" href={url} target="_blank" rel="noopener noreferrer">
          {url.replace(/^https:\/\//, "")}
        </a>
        , type this code, and sign in as the account you mean to add. This page moves on by itself once you have.
      </p>
      {a.signInCode ? (
        <SignInCode code={a.signInCode} />
      ) : (
        <p className="hint">Waiting for Microsoft's code.</p>
      )}
      {cancel}
    </div>
  );
}

/** Whether this page is served from the machine the browser runs on, where Google's return to localhost reaches KOS by itself. */
export function servedLocally(hostname: string = window.location.hostname): boolean {
  return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]" || hostname === "::1";
}

/**
 * Google sends the browser back to localhost, which is KOS only when KOS runs
 * on this machine. From anywhere else that page fails to load, and its
 * address, pasted here, finishes the sign-in. Open when KOS is elsewhere,
 * folded on this machine, where it is needed only if the return fails.
 */
function ReturnAddress({ busy, onReturned }: { busy: boolean; onReturned: (url: string, done: () => void) => void }): ReactElement {
  const [text, setText] = useState("");
  const send = (): void => onReturned(text.trim(), () => setText(""));
  const form = (
    <div className="conn-return">
      <p className="hint">If the page after signing in fails to load, copy its address from your browser and paste it here.</p>
      <span className="set-inline">
        <input
          className="kos-input conn-client"
          type="url"
          spellCheck={false}
          autoComplete="off"
          aria-label="The address the page failed to load"
          placeholder="http://localhost:…/oauth2callback?state=…"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && text.trim() && !busy) send();
          }}
        />
        <button type="button" className="btn btn--sm" disabled={busy || !text.trim()} onClick={send}>
          Finish sign-in
        </button>
      </span>
    </div>
  );
  if (!servedLocally()) return form;
  return (
    <details className="settings-more">
      <summary>The page after signing in did not load?</summary>
      {form}
    </details>
  );
}

/** Microsoft's code, large enough to read across the room, and Copy beside it. */
function SignInCode({ code }: { code: string }): ReactElement {
  return (
    <CommandLine
      command={code}
      what="the sign-in code"
      className="conn-code"
      shown={
        <span className="device-code" aria-label="Sign-in code">
          {code}
        </span>
      }
    />
  );
}

/** A long address on one line, cut in the middle to fit, with Open and Copy; the whole of it folded under, to read. */
function AddressLine({ url, what }: { url: string; what: string }): ReactElement {
  return (
    <div className="conn-address">
      <CommandLine
        command={url}
        what={what}
        className="conn-address-line"
        shown={<FitName name={url} isFile={false} className="conn-address-text" />}
        actions={
          <a className="btn btn--sm" href={url} target="_blank" rel="noopener noreferrer">
            Open
          </a>
        }
      />
      <details className="settings-more conn-address-whole">
        <summary>Show the whole address</summary>
        <code>{url}</code>
      </details>
    </div>
  );
}

/** A work or school tenant whose admin must approve KOS: the address to forward, to copy. */
function AdminStep({ account: a, msClient }: { account: AccountView; msClient: string | undefined }): ReactElement {
  // Only Microsoft's own page for this app registration, asking the four read scopes: nothing else is shown or opened.
  const url = msClient ? adminConsentUrl(a.adminConsentUrl, msClient) : undefined;
  return (
    <div className="conn-step">
      <p className="hint">
        Your organization lets only its admin approve apps that read mail, calendars and files. Send this address to your school's or employer's IT admin; it asks them to allow KOS's four read-only permissions and nothing more. Once they have, press Reconnect.
      </p>
      {url ? <AddressLine url={url} what="the approval address" /> : <p className="hint">KOS has no approval address for it yet: add the Microsoft app under App setup.</p>}
      {a.error && <p className="hint">{a.error}</p>}
    </div>
  );
}

/** Add an account: the provider, for Microsoft personal or work or school, a name, then its sign-in. */
function AddAccount({
  view,
  busy,
  onAdd,
  onCancel,
  onSetup,
}: {
  view: ConnectionsView;
  busy: boolean;
  onAdd: (input: { provider: AccountProvider; kind?: "personal" | "work"; label?: string }) => void;
  onCancel: () => void;
  onSetup: (provider: AccountProvider) => void;
}): ReactElement {
  const [provider, setProvider] = useState<AccountProvider | null>(null);
  const [kind, setKind] = useState<"personal" | "work" | null>(null);
  const [label, setLabel] = useState("");
  const client = provider ? view.clients[provider] : undefined;
  const ready = provider !== null && client !== undefined && "id" in client && (provider === "google" || kind !== null);
  return (
    <section className="conn-add" aria-label="Add an account" data-field="Add account">
      <strong className="conn-add-title">Add an account</strong>
      <Field group className="set-field" label="Provider">
        <Chips label="Provider" small options={[["google", "Google"], ["microsoft", "Microsoft"]] as const} selected={provider} onChoose={setProvider} />
      </Field>
      {provider === "microsoft" && (
        <Field group className="set-field" label="Kind of account" hint="Personal: outlook.com, hotmail.com or live.com. Work or school: Microsoft 365 from your school or employer.">
          <Chips
            label="Kind of account"
            small
            options={[["personal", "Personal"], ["work", "Work or school"]] as const}
            selected={kind}
            onChoose={setKind}
          />
        </Field>
      )}
      {provider === "google" && <p className="hint">Personal or school is read from the address you sign in as.</p>}
      {provider && (
        <Field className="set-field" label="Name" hint="What KOS and the calendar call it. Leave it empty for the provider's name.">
          <input className="kos-input conn-name" maxLength={40} placeholder={kind === "work" ? "School" : "Personal"} value={label} onChange={(e) => setLabel(e.target.value)} />
        </Field>
      )}
      {provider && client && "problem" in client && (
        <p className="hint">
          Set up the {providerWord(provider)} app first: {client.problem}.{" "}
          <button type="button" className="link" onClick={() => onSetup(provider)}>
            Open {providerWord(provider)} app setup
          </button>
        </p>
      )}
      <span className="set-inline">
        <button
          type="button"
          className="btn btn--sm btn--primary"
          disabled={busy || !ready}
          onClick={() => provider && onAdd({ provider, ...(provider === "microsoft" && kind ? { kind } : {}), ...(label.trim() ? { label: label.trim() } : {}) })}
        >
          {provider ? `Sign in with ${providerWord(provider)}` : "Sign in"}
        </button>
        <button type="button" className="btn btn--sm btn--ghost" onClick={onCancel}>
          Cancel
        </button>
      </span>
    </section>
  );
}

/** Each provider's app registration, set up once for every account of it, folded away. */
function AppSetup({
  provider,
  view,
  busy,
  open,
  onToggle,
  run,
}: {
  provider: AccountProvider;
  view: ConnectionsView;
  busy: boolean;
  open: boolean;
  onToggle: (open: boolean) => void;
  run: (work: Promise<ConnectionsView>, after?: (next: ConnectionsView) => void) => void;
}): ReactElement {
  const client = view.clients[provider];
  const id = "id" in client ? client.id : null;
  const [text, setText] = useState("");
  const [replacing, setReplacing] = useState(false);
  const save = (): void => run(provider === "google" ? api.importGoogleClient(text) : api.setMicrosoftClient(text.trim()), () => {
    setText("");
    setReplacing(false);
  });
  const readFile = (file: File | undefined): void => {
    if (file) void file.text().then(setText);
  };
  return (
    <details className="settings-more conn-app" open={open} onToggle={(e) => onToggle(e.currentTarget.open)}>
      <summary>
        {providerWord(provider)} app <Pill tone={id ? "ok" : "muted"}>{id ? "Added" : "Not added"}</Pill>
      </summary>
      <div className="conn-app-body">
        {id && !replacing ? (
          <p className="hint">
            {provider === "google" ? "OAuth client" : "Application (client) ID"} <code>{id}</code>, kept in the vault.{" "}
            <button type="button" className="link" onClick={() => setReplacing(true)}>
              Replace
            </button>
          </p>
        ) : (
          <>
            {"problem" in client && <p className="hint">Now: {client.problem}.</p>}
            {provider === "google" ? (
              <Field label="OAuth client JSON" hint="The file Google Cloud downloads for a Desktop app client. It is kept in the vault, never in a file; delete the download once it is here.">
                <div className="set-install-json">
                  <textarea className="ops-textarea" rows={4} placeholder='{"installed": {"client_id": "….apps.googleusercontent.com", "client_secret": "…"}}' value={text} onChange={(e) => setText(e.target.value)} />
                  <input type="file" accept="application/json,.json" aria-label="Choose the client JSON file" onChange={(e) => readFile(e.target.files?.[0])} />
                </div>
              </Field>
            ) : (
              <Field label="Application (client) ID" hint="From the app registration's Overview in Azure. A public client: there is no secret to add.">
                <input className="kos-input conn-client" spellCheck={false} autoComplete="off" placeholder="00000000-0000-0000-0000-000000000000" value={text} onChange={(e) => setText(e.target.value)} />
              </Field>
            )}
            <span className="set-inline">
              <button type="button" className="btn btn--sm btn--primary" disabled={busy || !text.trim()} onClick={save}>
                {provider === "google" ? "Import" : "Save"}
              </button>
              {replacing && (
                <button type="button" className="btn btn--sm btn--ghost" onClick={() => setReplacing(false)}>
                  Cancel
                </button>
              )}
            </span>
          </>
        )}
        <Field group className="set-field" label="Redirect URI" hint={provider === "google" ? "Only a Web application client needs it listed; a Desktop app client does not." : "Under Authentication, as a Public client/native (mobile & desktop) platform."}>
          <CommandLine command={view.redirectUris[provider]} what="the redirect URI" />
        </Field>
        {provider === "google" ? <GoogleSteps /> : <AzureSteps />}
      </div>
    </details>
  );
}

function GoogleSteps(): ReactElement {
  return (
    <ol className="conn-steps hint">
      <li>In Google Cloud (console.cloud.google.com), make a project and enable the Gmail, Google Calendar, Google Drive and Google Docs APIs.</li>
      <li>OAuth consent screen: External, in Testing. Add every address you will connect, personal and school, as a test user. In Testing Google signs an account out after 7 days; reconnect it then.</li>
      <li>Credentials: Create OAuth client ID, Desktop app, and download its JSON. One client serves every Google account.</li>
      <li>Paste or choose the file above, then delete it. A school Google Workspace may block apps its admin has not allowed.</li>
    </ol>
  );
}

function AzureSteps(): ReactElement {
  return (
    <ol className="conn-steps hint">
      <li>At portal.azure.com, open Microsoft Entra ID, App registrations, New registration. Name it KOS.</li>
      <li>Supported account types: any organizational directory and personal Microsoft accounts (multitenant and personal).</li>
      <li>Redirect URI: Public client/native (mobile &amp; desktop), the address above. Register.</li>
      <li>Authentication: Allow public client flows, Yes. Add no client secret or certificate.</li>
      <li>API permissions, Microsoft Graph, Delegated: User.Read, Mail.Read, Calendars.Read, Files.Read, offline_access. Remove anything else, Mail.Send and every ReadWrite above all.</li>
      <li>Copy the Application (client) ID from Overview into the field above. One registration serves personal and every work or school account.</li>
    </ol>
  );
}
