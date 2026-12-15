import { request } from "node:http";

/**
 * A Google sign-in finished by hand, for a KOS on another machine (a VM,
 * a container reached over Tailscale): Google sends the owner's browser
 * back to `http://localhost:<port>/oauth2callback`, which on the owner's
 * own computer is nothing, so the page fails to load. The owner copies
 * that address from the browser and pastes it on Settings > Connections;
 * KOS checks it strictly and delivers it to the sign-in's own server, as
 * the browser would have.
 *
 * The pinned workspace-mcp (2.7.0, auth/oauth_callback_server.py) binds
 * its callback to the host of WORKSPACE_MCP_BASE_URI, `localhost` unless
 * set, which uvicorn binds as IPv4: 127.0.0.1 alone, never 0.0.0.0. It
 * pops the state it issued on the first callback that names it, and
 * exchanges the code with the PKCE verifier kept under that state; in
 * single-user mode it would take a callback with no state as the latest
 * one, so KOS demands the state and that it be this sign-in's.
 *
 * The code is a secret for as long as it can be exchanged: it is never
 * logged, never in an answer or an error, and reaches only that server.
 */

/** What Google puts on the address it sends the browser back to, and nothing else is taken. `hd` is a Workspace account's domain. */
const PARAMS = new Set(["code", "state", "scope", "authuser", "prompt", "iss", "hd"]);
/** The most a pasted address may be: Google's are some 600 characters. */
const MAX_PASTE = 4096;
/** Each parameter's value, as Google writes it. */
const VALUE: Record<string, RegExp> = {
  code: /^[A-Za-z0-9/_.~-]{10,512}$/,
  state: /^[A-Za-z0-9_-]{8,128}$/,
  scope: /^[A-Za-z0-9:/._ -]{1,1024}$/,
  authuser: /^\d{1,3}$/,
  prompt: /^[a-z_ ]{1,64}$/,
  iss: /^https:\/\/accounts\.google\.com$/,
  hd: /^[A-Za-z0-9.-]{1,253}$/,
};
/** How long the server may take to answer: it exchanges the code with Google first. */
export const DELIVER_TIMEOUT_MS = 30_000;

/** The state a sign-in's consent address carries, which Google hands back on the callback. */
export function stateOf(signInUrl: string): string | undefined {
  try {
    const state = new URL(signInUrl).searchParams.getAll("state");
    return state.length === 1 && VALUE.state!.test(state[0]!) ? state[0] : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The callback path to deliver, from what the owner pasted: Google's return
 * to this sign-in's own callback (`localhost` or `127.0.0.1`, its port,
 * `/oauth2callback`), Google's parameters alone, each once, carrying a code
 * and this sign-in's state. Throws in words that never repeat the address.
 */
export function callbackPath(pasted: unknown, port: number, signInUrl: string): string {
  if (typeof pasted !== "string" || !pasted.trim()) throw new Error("paste the address of the page Google sent you to");
  const text = pasted.trim();
  if (text.length > MAX_PASTE) throw new Error("that is longer than any address Google sends back");
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    throw new Error("that is not an address: copy the whole of it from the browser's address bar");
  }
  if (url.protocol !== "http:" || (url.hostname !== "localhost" && url.hostname !== "127.0.0.1") || url.port !== String(port) || url.username || url.password) {
    throw new Error(`that is not the sign-in's return address: it starts http://localhost:${port}/oauth2callback`);
  }
  if (url.pathname !== "/oauth2callback" || url.hash) throw new Error(`that is not the sign-in's return address: it starts http://localhost:${port}/oauth2callback`);
  const params = [...url.searchParams];
  const names = params.map(([name]) => name);
  if (names.includes("error")) throw new Error("Google did not sign you in (the address says so); start the sign-in again");
  const stray = names.filter((name) => !PARAMS.has(name));
  if (stray.length) throw new Error("that address carries what Google does not send; copy it again, as it is");
  if (new Set(names).size !== names.length) throw new Error("that address names a parameter twice; copy it again, as it is");
  for (const [name, value] of params) if (!VALUE[name]!.test(value)) throw new Error(`that address's ${name === "code" ? "code" : name} is not one Google gives; copy it again, as it is`);
  if (!url.searchParams.has("code")) throw new Error("that address has no sign-in code; copy it once Google has sent you back");
  const expected = stateOf(signInUrl);
  if (!expected) throw new Error("this sign-in's own address has no state to check against; start the sign-in again");
  if (url.searchParams.get("state") !== expected) throw new Error("that address is from another sign-in, not the one waiting; open this one's Google page and copy the address it ends on");
  const query = new URLSearchParams(params.filter(([name]) => PARAMS.has(name)));
  return `/oauth2callback?${query.toString()}`;
}

/**
 * Deliver the callback to the sign-in's server on 127.0.0.1, named as the
 * browser would have named it, and say whether it took it. Nothing of its
 * answer is passed on: its error page could repeat what was sent.
 */
export function deliverCallback(port: number, path: string, signal?: AbortSignal): Promise<{ ok: boolean; status: number }> {
  return new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, path, method: "GET", headers: { host: `localhost:${port}` }, timeout: DELIVER_TIMEOUT_MS, ...(signal ? { signal } : {}) }, (res) => {
      res.resume();
      const status = res.statusCode ?? 0;
      res.on("end", () => resolve({ ok: status >= 200 && status < 300, status }));
      res.on("error", () => resolve({ ok: false, status }));
    });
    let late = false;
    req.on("timeout", () => {
      late = true;
      req.destroy();
    });
    // The error's own words could carry the path: only what kind of failure it was goes on.
    req.on("error", (err: NodeJS.ErrnoException) =>
      reject(new Error(late ? "the sign-in's server did not answer in time" : signal?.aborted ? "the sign-in ended" : err.code === "ECONNREFUSED" ? "the sign-in's server is not listening; start the sign-in again" : "the sign-in's server could not be reached")),
    );
    req.end();
  });
}
