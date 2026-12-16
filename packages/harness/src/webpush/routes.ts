import { browserLabel, type BrowserSession } from "../kernel/browsersessions.js";
import type { ApiExtension, ApiRequest, ApiResponse } from "../kernel/server.js";
import type { WebPush } from "./push.js";
import type { PushStore } from "./store.js";

/**
 * The dashboard's notification routes, under `/api/push`. None is open:
 * each sits behind the dashboard token like any route, and a change behind
 * the write key or the token too, so only the owner's own dashboard can
 * subscribe a browser, list them or revoke one.
 *
 * - `GET /api/push`: KOS's public key and the browsers, never an endpoint.
 * - `POST /api/push/subscribe { subscription, standalone? }`: keep this browser.
 * - `POST /api/push/lookup { endpoint }`: which kept browser this is, if any.
 * - `POST /api/push/unsubscribe { id } | { endpoint }`: forget one.
 * - `POST /api/push/test { id } | { endpoint }`: one notification to it.
 */
export const PUSH_PREFIX = "/api/push";

const ok = (body: unknown): ApiResponse => ({ status: 200, body });
const bad = (status: number, error: string): ApiResponse => ({ status, body: { error } });

const header = (req: ApiRequest, name: string): string | undefined => {
  const v = req.headers?.[name];
  return Array.isArray(v) ? v[0] : v;
};

/** The dashboard's origin as the browser named it, for the push's contact; empty when it named none. */
function originOf(req: ApiRequest): string {
  const origin = header(req, "origin");
  if (!origin) return "";
  try {
    const url = new URL(origin);
    return url.protocol === "https:" || url.protocol === "http:" ? url.origin : "";
  } catch {
    return "";
  }
}

const text = (v: unknown): string | undefined => (typeof v === "string" && v ? v : undefined);

/**
 * A browser by the name it is remembered by when it is one (setup.md,
 * remembered browsers), else by its user agent; an app on the Home Screen
 * says so.
 */
export function pushLabel(userAgent: string | undefined, standalone: boolean, session?: BrowserSession): string {
  const name = session?.label ?? browserLabel(userAgent);
  return standalone ? `${name}, Home Screen app` : name;
}

/**
 * `sessionOf` names the remembered browser a request comes from: a browser
 * subscribed from one is tied to it, and goes when it is revoked.
 */
export function webPushRoutes(push: WebPush, store: PushStore, sessionOf?: (req: ApiRequest) => BrowserSession | undefined): ApiExtension {
  return {
    prefix: PUSH_PREFIX,
    handle(req: ApiRequest): ApiResponse | Promise<ApiResponse> | undefined {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const which = { ...(text(body.id) ? { id: text(body.id) } : {}), ...(text(body.endpoint) ? { endpoint: text(body.endpoint) } : {}) };
      switch (`${req.method} ${req.path}`) {
        case `GET ${PUSH_PREFIX}`:
          // `remembers`: KOS keeps remembered browsers, so one not tied to any goes with the token, not with a browser.
          return ok({ publicKey: push.publicKey(), browsers: store.list(), remembers: sessionOf !== undefined });
        case `POST ${PUSH_PREFIX}/subscribe`: {
          const sub = (body.subscription ?? {}) as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } };
          try {
            const session = sessionOf?.(req);
            const browser = store.add(
              { endpoint: String(sub.endpoint ?? ""), p256dh: String(sub.keys?.p256dh ?? ""), auth: String(sub.keys?.auth ?? "") },
              pushLabel(header(req, "user-agent"), body.standalone === true, session),
              originOf(req),
              session?.id,
            );
            return ok({ browser });
          } catch (err) {
            return bad(400, err instanceof Error ? err.message : String(err));
          }
        }
        case `POST ${PUSH_PREFIX}/lookup`:
          return ok({ browser: which.endpoint ? (store.byEndpoint(which.endpoint) ?? null) : null });
        case `POST ${PUSH_PREFIX}/unsubscribe`:
          if (!which.id && !which.endpoint) return bad(400, "say which browser: id or endpoint");
          return ok({ removed: store.remove(which) });
        case `POST ${PUSH_PREFIX}/test`: {
          const id = which.id ?? (which.endpoint ? store.byEndpoint(which.endpoint)?.id : undefined);
          if (!id || !store.list().some((b) => b.id === id)) return bad(404, "that browser does not have KOS's notifications on");
          return push.send({ title: "KOS", body: "Notifications from KOS reach this device.", url: "/#/settings/devices", tag: "kos-test" }, id).then(ok);
        }
        default:
          return undefined;
      }
    },
  };
}
