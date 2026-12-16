import { createHash } from "node:crypto";
import { homedir } from "node:os";
import { join } from "node:path";

import { askPush } from "@kos/computer";
import { loadVapidKey, PushStore, pushStorePath, WebPush, webPushRoutes, type ApiExtension, type ApiRequest, type ApprovalRequest, type BrowserSession, type OwnerNotice, type PushNote } from "@kos/harness";

/**
 * The dashboard's own notifications (docs/pwa.md): KOS's asks and what it
 * tells the owner, pushed to each browser that turned them on, beside
 * whatever Discord, SMS or KOS for iPhone are sent. The routes subscribe
 * and revoke; the rest maps an event to one short notification.
 */
export interface HostWebPush {
  routes: ApiExtension;
  /** A new ask: "Garden asks", its card's line, opening it in the Inbox. */
  asked(req: ApprovalRequest): void;
  /** Something the owner is told: its words, opening the chat it is about. */
  told(notice: OwnerNotice): void;
  /** Remembered browsers revoked: their notifications stop. */
  revoked(sessions: readonly string[]): void;
}

export function createHostWebPush(options: {
  port: number;
  scrub: (text: string) => string;
  timezone: () => string | undefined;
  /** The remembered browser a request comes from, once the server has them. */
  sessionOf: (req: ApiRequest) => BrowserSession | undefined;
  log?: (line: string) => void;
}): HostWebPush {
  const store = new PushStore(pushStorePath(options.port));
  const push = new WebPush({
    store,
    key: () =>
      loadVapidKey({
        path: process.env.KOS_WEBPUSH_KEY_FILE?.trim() || join(homedir(), ".kos", "webpush-vapid.key"),
        ...(process.env.KOS_WEBPUSH_KEY ? { env: process.env.KOS_WEBPUSH_KEY } : {}),
      }),
    scrub: options.scrub,
    timeZone: options.timezone,
    ...(options.log ? { log: options.log } : {}),
  });
  const send = (note: PushNote): void => {
    if (push.reaches) void push.send(note).catch(() => undefined);
  };
  return {
    routes: webPushRoutes(push, store, options.sessionOf),
    revoked(sessions) {
      store.removeSessions(sessions);
    },
    asked(req) {
      const alert = askPush(req, options.scrub).payload.aps as { alert: { title: string; body: string } };
      const ttl = req.expiresAt !== undefined ? Math.max(60, Math.ceil((req.expiresAt - Date.now()) / 1000)) : undefined;
      send({ title: alert.alert.title, body: alert.alert.body, url: `/#/inbox/${encodeURIComponent(req.id)}`, tag: `ask-${req.id}`, urgency: "high", ...(ttl ? { ttl } : {}) });
    },
    told(notice) {
      // The same words twice (a reminder tried again) replace one notification rather than stack.
      const tag = `${notice.kind}-${createHash("sha256").update(notice.text).digest("base64url").slice(0, 16)}`;
      send({
        title: notice.kind === "reminder" ? "Reminder" : (notice.from ?? "KOS"),
        body: notice.text,
        url: notice.place ? `/#/chats/${encodeURIComponent(notice.place)}` : "/#/chats",
        tag,
      });
    },
  };
}

