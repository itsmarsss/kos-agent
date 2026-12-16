import { timeWords } from "@kos/shared";
import { EmptyState, Field, Pill } from "@kos/kit";
import { Fragment, useCallback, useEffect, useState, type ReactElement, type ReactNode } from "react";

import { api, dashboardToken, kosFetch, onUnauthorized, setDashboardToken, type BrowserSessions, type RememberedBrowser } from "./api.js";
import { ConfirmButton, FieldRow } from "./kit.js";

/**
 * The dashboard token, held by this tab: KOS set up with KOS_DASHBOARD_TOKEN
 * (in the container, where every change needs it) asks for it, and this tab
 * sends it with every request. Kept for the tab's life, never written to
 * disk. Remembered, KOS also gives the browser a cookie of its own (never
 * the token), so a new tab or a restarted browser is signed in already.
 */
export function DashboardTokenField({ onHeld, remembered = false }: { onHeld?: () => void; remembered?: boolean }): ReactElement {
  const [token, setToken] = useState(dashboardToken() ?? "");
  const [held, setHeld] = useState(dashboardToken() !== undefined);
  const [remember, setRemember] = useState(true);
  const offered = rememberable(location);
  return (
    <Field group className="set-field" label="Sign this browser in" hint="Only when a dashboard token is set under Providers: type it here. Remembered, this browser stays signed in until 90 days after its last use or until you revoke it; otherwise this tab forgets the token when it closes." badge={held || remembered ? <>{held && <Pill tone="ok">held</Pill>}{remembered && <Pill tone="ok">remembered</Pill>}</> : null}>
      <form
        className="set-token"
        onSubmit={(e) => {
          e.preventDefault();
          setDashboardToken(token);
          setHeld(token.trim() !== "");
          // KOS checks the token before it sets anything: a wrong one gets no cookie, and the prompt says so.
          const remembered = token.trim() && remember && offered ? api.rememberBrowser().catch(() => undefined) : Promise.resolve();
          void remembered.then(() => onHeld?.());
        }}
      >
        <input className="kos-input" type="password" autoComplete="off" aria-label="Dashboard token" value={token} placeholder={remembered && !held ? "Signed in on this browser" : "not set"} onChange={(e) => setToken(e.target.value)} />
        {/* Forgetting is this tab's token only; signing the browser out is its row's button below. */}
        <button type="submit" className="btn btn--sm" disabled={!token.trim() && !held}>
          {token.trim() ? "Hold" : "Forget this tab's token"}
        </button>
      </form>
      {offered && (
        <label className="set-remember">
          <input type="checkbox" className="kos-check" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
          Remember this browser
        </label>
      )}
    </Field>
  );
}

/**
 * Whether this page may remember the browser: over https, or on this
 * machine. Over plain http on a network name, anyone on the way could read
 * the cookie, so the tab keeps the token for itself and KOS refuses too.
 */
export function rememberable(at: Pick<Location, "protocol" | "hostname">): boolean {
  const host = at.hostname.replace(/^\[|\]$/g, "");
  return at.protocol === "https:" || host === "localhost" || host === "::1" || /^127\.\d+\.\d+\.\d+$/.test(host);
}

/** Settings' sign-in: the token for this tab, and the browsers KOS remembers, this one marked. */
export function DashboardAccess(): ReactElement {
  const [listed, setListed] = useState<BrowserSessions | null>(null);
  const load = useCallback(() => {
    void api.browserSessions().then(setListed, () => setListed(null));
  }, []);
  useEffect(load, [load]);
  return (
    <>
      <DashboardTokenField remembered={!!listed?.current} onHeld={load} />
      {listed && <RememberedBrowsers listed={listed} onChanged={load} />}
    </>
  );
}

/**
 * The browsers KOS keeps signed in, each with Revoke, and this one with Sign
 * out. Nothing when KOS has no token, since then it remembers none.
 */
export function RememberedBrowsers({ listed, onChanged }: { listed: BrowserSessions; onChanged: () => void }): ReactElement | null {
  if (!listed.on) return null;
  return (
    <Field group className="set-field" label="Remembered browsers" hint="Browsers kept signed in by a cookie of their own. A new dashboard token signs every one of them out.">
      {listed.sessions.length === 0 ? (
        <EmptyState variant="inline">No browser is remembered.</EmptyState>
      ) : (
        <div className="set-rows">
          {listed.sessions.map((s) => (
            <RememberedRow key={s.id} session={s} current={s.id === listed.current} onChanged={onChanged} />
          ))}
        </div>
      )}
    </Field>
  );
}

function RememberedRow({ session, current, onChanged }: { session: RememberedBrowser; current: boolean; onChanged: () => void }): ReactElement {
  const [name, setName] = useState<string | null>(null);
  const save = (): void => {
    const next = name?.trim();
    setName(null);
    if (next && next !== session.label) void api.renameBrowser(session.id, next).then(onChanged, onChanged);
  };
  return (
    <FieldRow label={session.label} badge={current ? <Pill tone="ok">this browser</Pill> : null} hint={rememberedWords(session)}>
      {name !== null ? (
        <input
          className="kos-input"
          value={name}
          autoFocus
          aria-label="Browser name"
          onChange={(e) => setName(e.target.value)}
          onBlur={save}
          onKeyDown={(e) => {
            if (e.key === "Enter") save();
            if (e.key === "Escape") setName(null);
          }}
        />
      ) : (
        <div className="set-inline">
          <button type="button" className="btn btn--sm btn--ghost" onClick={() => setName(session.label)}>
            Rename
          </button>
          {current ? (
            <ConfirmButton
              label="Sign out this browser"
              text="Sign this browser out? KOS forgets it, and this tab asks for the token again."
              onConfirm={() => void api.signOutBrowser().then(() => {
                setDashboardToken("");
                location.reload();
              }, onChanged)}
            />
          ) : (
            <ConfirmButton label="Revoke" text={`Revoke ${session.label}? It asks for the token on its next request.`} onConfirm={() => void api.revokeBrowser(session.id).then(onChanged, onChanged)} />
          )}
        </div>
      )}
    </FieldRow>
  );
}

/** When a remembered browser signed in, was last used, and lapses, and the start of its id, which tells two of one name apart. */
export function rememberedWords(s: RememberedBrowser, now = Date.now()): string {
  return `Signed in ${timeWords(s.createdAt, now)} · last used ${timeWords(s.lastUsedAt, now)} · lapses ${timeWords(s.expiresAt, now)} unused · ${s.id.slice(0, 6)}`;
}

type Gate = "checking" | "open" | "locked";

/**
 * Nothing of the dashboard until KOS takes this tab: a KOS that asks for a
 * token answers 401 to everything, so the prompt for it comes first, and
 * again whenever a request is refused for want of it. Once held, the app
 * starts over so every page loads with it.
 */
export function TokenGate({ children }: { children: ReactNode }): ReactElement | null {
  const [gate, setGate] = useState<Gate>("checking");
  const [tries, setTries] = useState(0);
  useEffect(() => onUnauthorized(() => setGate("locked")), []);
  useEffect(() => {
    if (gate !== "checking") return;
    let live = true;
    // KOS not reachable is the app's to say, not the gate's.
    void kosFetch("/api/health").then(
      (res) => live && setGate(res.status === 401 ? "locked" : "open"),
      () => live && setGate("open"),
    );
    return () => {
      live = false;
    };
  }, [gate]);
  if (gate === "checking") return null;
  if (gate === "locked") {
    return (
      <main className="token-gate">
        <div className="token-gate__card">
          <h1 className="token-gate__title">KOS asks for its token</h1>
          <p className="hint">{tries > 0 && dashboardToken() ? "KOS did not take that token. Check KOS_DASHBOARD_TOKEN and try again." : "This KOS was started with KOS_DASHBOARD_TOKEN. Enter it to open the dashboard."}</p>
          <DashboardTokenField
            onHeld={() => {
              setTries((n) => n + 1);
              setGate("checking");
            }}
          />
        </div>
      </main>
    );
  }
  return <Fragment key={tries}>{children}</Fragment>;
}
