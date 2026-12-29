import { timeWords } from "@kos/shared";
import { Field, Pill, SettingRow } from "@kos/kit";
import { Fragment, useCallback, useEffect, useState, type ReactElement, type ReactNode } from "react";

import { chatKept } from "./chatkept.js";
import { api, dashboardToken, kosFetch, onUnauthorized, setDashboardToken, type BrowserSessions, type RememberedBrowser } from "./api.js";
import { MenuRow } from "./settings/rows.js";

/**
 * The dashboard token, held by this tab: KOS set up with KOS_DASHBOARD_TOKEN
 * (in the container, where every change needs it) asks for it, and this tab
 * sends it with every request. Kept for the tab's life, never written to
 * disk. Remembered, KOS also gives the browser a cookie of its own (never
 * the token), so a new tab or a restarted browser is signed in already.
 */
export function DashboardTokenField({ onHeld, remembered = false }: { onHeld?: () => void; remembered?: boolean }): ReactElement {
  const [held, setHeld] = useState(dashboardToken() !== undefined);
  return (
    <Field group className="set-field" label="Sign this browser in" hint={SIGN_IN_HINT} badge={<HeldPills held={held} remembered={remembered} />}>
      <TokenForm remembered={remembered} onHeld={onHeld} onHold={setHeld} />
    </Field>
  );
}

const SIGN_IN_HINT = "Remembered for 90 days after its last use; otherwise until this tab closes.";

function HeldPills({ held, remembered }: { held: boolean; remembered: boolean }): ReactElement | null {
  if (!held && !remembered) return null;
  return (
    <>
      {held && <Pill tone="ok">held</Pill>}
      {remembered && <Pill tone="ok">remembered</Pill>}
    </>
  );
}

/** The token for this tab, and whether KOS remembers the browser by a cookie of its own. */
function TokenForm({ onHeld, onHold, remembered }: { onHeld?: (() => void) | undefined; onHold: (held: boolean) => void; remembered: boolean }): ReactElement {
  const [token, setToken] = useState(dashboardToken() ?? "");
  const held = dashboardToken() !== undefined;
  const [remember, setRemember] = useState(true);
  const offered = rememberable(location);
  return (
    <>
      <form
        className="set-token"
        onSubmit={(e) => {
          e.preventDefault();
          setDashboardToken(token);
          onHold(token.trim() !== "");
          // KOS checks the token before it sets anything: a wrong one gets no cookie, and the prompt says so.
          const remembering = token.trim() && remember && offered ? api.rememberBrowser().catch(() => undefined) : Promise.resolve();
          void remembering.then(() => onHeld?.());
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
    </>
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

/**
 * Settings' sign-in, as rows of Security's "Who can open KOS": the token for
 * this tab, and each browser KOS remembers, this one marked. `onRead` tells
 * the tab what was listed, for its strip.
 */
export function DashboardAccess({ onRead }: { onRead?: (listed: BrowserSessions | null) => void }): ReactElement {
  const [listed, setListed] = useState<BrowserSessions | null>(null);
  const [held, setHeld] = useState(dashboardToken() !== undefined);
  const load = useCallback(() => {
    void api.browserSessions().then(
      (l) => {
        setListed(l);
        onRead?.(l);
      },
      () => {
        setListed(null);
        onRead?.(null);
      },
    );
  }, [onRead]);
  useEffect(load, [load]);
  const remembered = !!listed?.current;
  return (
    <>
      <SettingRow label="Sign this browser in" pills={<HeldPills held={held} remembered={remembered} />} description={SIGN_IN_HINT} below={<TokenForm remembered={remembered} onHeld={load} onHold={setHeld} />} />
      {listed?.on && listed.sessions.length === 0 && <SettingRow label="Remembered browsers" description="None." />}
      {listed?.on && listed.sessions.map((s) => <RememberedRow key={s.id} session={s} current={s.id === listed.current} onChanged={load} />)}
    </>
  );
}

function RememberedRow({ session, current, onChanged }: { session: RememberedBrowser; current: boolean; onChanged: () => void }): ReactElement {
  const [name, setName] = useState<string | null>(null);
  const save = (): void => {
    const next = name?.trim();
    setName(null);
    if (next && next !== session.label) void api.renameBrowser(session.id, next).then(onChanged, onChanged);
  };
  // Every action in the row's menu, so a long name keeps its line on a phone; the one that signs out asks first.
  const leave = current
    ? {
        label: "Sign out this browser",
        danger: true,
        act: () =>
          void api.signOutBrowser().then(() => {
            setDashboardToken("");
            chatKept.clear();
            location.reload();
          }, onChanged),
        confirm: { text: "Sign this browser out? KOS forgets it, and this tab asks for the token again.", yes: "Sign out" },
      }
    : { label: "Revoke", danger: true, act: () => void api.revokeBrowser(session.id).then(onChanged, onChanged), confirm: { text: `Revoke ${session.label}? It asks for the token on its next request.`, yes: "Revoke" } };
  return (
    <MenuRow label={session.label} field="Remembered browsers" actions={[{ label: "Rename", act: () => setName(session.label) }, leave]} mark={session.label.charAt(0).toUpperCase()} pills={current ? <Pill tone="accent">This browser</Pill> : undefined} description={rememberedWords(session)}>
      {name !== null && (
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
      )}
    </MenuRow>
  );
}

/** When a remembered browser signed in, was last used, and lapses, and the start of its id, which tells two of one name apart. */
export function rememberedWords(s: RememberedBrowser, now = Date.now()): string {
  return `Signed in ${timeWords(s.createdAt, now)} · last used ${timeWords(s.lastUsedAt, now)} · expires ${timeWords(s.expiresAt, now)} unused · ${s.id.slice(0, 6)}`;
}

type Gate = "checking" | "open" | "locked";

/** Take away the bars the page itself draws while it loads (index.html, #boot): whatever draws in their place calls this. */
export function clearBoot(): void {
  document.getElementById("boot")?.remove();
}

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
      (res) => {
        if (!live) return;
        // The token it held is refused: the words kept go with the sign-in. One that held none says nothing of another's.
        if (res.status === 401 && tries === 0 && dashboardToken() !== undefined) chatKept.clear();
        setGate(res.status === 401 ? "locked" : "open");
      },
      () => live && setGate("open"),
    );
    return () => {
      live = false;
    };
  }, [gate]);
  // The page's own bars (index.html) stay until the gate has its answer, so the wait for it is not a bare page.
  useEffect(() => {
    if (gate !== "checking") clearBoot();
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
