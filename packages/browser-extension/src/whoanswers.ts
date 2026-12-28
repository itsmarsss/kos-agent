/**
 * What is at an address where the device socket did not open.
 *
 * A browser keeps from a script why a WebSocket failed: a page's 404 and a
 * dead address close alike. A request beside it tells the two apart with no
 * new permission. KOS's pairing route answers any origin, a request with no
 * code in it with its own 400, before any code is counted. Anything else that
 * answers at all, readable or not, a redirect too, is something that is not
 * KOS; and a request that fails is nobody. A proxy's 502 for a KOS that is
 * starting cannot be read unless the proxy allows it, so it counts as
 * something else until KOS is back: the line is dialled on either way, and
 * says so only once it has held (link.ts).
 */
export type Answers = "kos" | "other" | "nobody";

const WITHIN_MS = 5_000;

export async function whoAnswers(url: string, ask: typeof fetch = fetch): Promise<Answers> {
  const signal = AbortSignal.timeout(WITHIN_MS);
  const asked = { cache: "no-store", credentials: "omit", signal } as const;
  try {
    const res = await ask(`${url}/api/devices/pair`, { ...asked, method: "POST", redirect: "manual", headers: { "content-type": "text/plain" }, body: "{}" });
    // KOS that is starting or not taking devices now, a proxy whose KOS is down, or either with too much asked of it.
    if (res.status >= 500 || res.status === 408 || res.status === 429) return "nobody";
    const body: unknown = await res.json().catch(() => undefined);
    return res.status === 400 && typeof (body as { error?: unknown } | undefined)?.error === "string" ? "kos" : "other";
  } catch {
    // Unreadable, or nobody there: a request that asks to read nothing says which. (Such a one may only follow a redirect: it has nothing in it.)
    return ask(url, { ...asked, mode: "no-cors" }).then(() => "other" as const, () => "nobody" as const);
  }
}
