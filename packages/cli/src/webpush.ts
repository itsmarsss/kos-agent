import { createHash } from "node:crypto";
import { homedir } from "node:os";
import { join } from "node:path";

import { askPush } from "@kos/computer";
import { loadVapidKey, PushStore, pushStorePath, tokenTag, vapidSubject, WebPush, webPushRoutes, type ApiExtension, type ApiRequest, type ApprovalRequest, type BrowserSession, type OwnerNotice, type PushNote } from "@kos/harness";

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
  /** Something the owner is told: its words, opening what its button does, or the chat it is about. */
  told(notice: OwnerNotice): void;
}

export function createHostWebPush(options: {
  port: number;
  scrub: (text: string) => string;
  timezone: () => string | undefined;
  /** The remembered browser a request comes from; none when KOS remembers no browsers (no token). */
  sessionOf?: (req: ApiRequest) => BrowserSession | undefined;
  /** The remembered browsers alive now: a subscription made in one goes when it lapses, is revoked or its token rotates. */
  liveSessions: () => readonly BrowserSession[];
  /** The dashboard token, when there is one: a subscription made under another is dropped. */
  token: string | undefined;
  log?: (line: string) => void;
}): HostWebPush {
  const tag = tokenTag(options.token);
  // The contact push services are given; unset, the dashboard's own address (docs/pwa.md).
  const subject = vapidSubject(process.env.KOS_WEBPUSH_SUBJECT);
  if (process.env.KOS_WEBPUSH_SUBJECT?.trim() && !subject) (options.log ?? console.error)("push: KOS_WEBPUSH_SUBJECT is not a mailto: or https: address; the dashboard's own is sent");
  const store = new PushStore(pushStorePath(options.port), {
    live: () => ({ sessions: new Set(options.liveSessions().map((s) => s.id)), token: tag }),
    log: options.log ?? ((line) => console.error(line)),
  });
  const push = new WebPush({
    store,
    key: () =>
      loadVapidKey({
        path: process.env.KOS_WEBPUSH_KEY_FILE?.trim() || join(homedir(), ".kos", "webpush-vapid.key"),
        ...(process.env.KOS_WEBPUSH_KEY ? { env: process.env.KOS_WEBPUSH_KEY } : {}),
      }),
    scrub: options.scrub,
    timeZone: options.timezone,
    ...(subject ? { subject } : {}),
    ...(options.log ? { log: options.log } : {}),
  });
  const send = (note: PushNote): void => {
    if (push.reaches) void push.send(note).catch(() => undefined);
  };
  return {
    routes: webPushRoutes(push, store, options.sessionOf),
    asked(req) {
      const alert = askPush(req, options.scrub).payload.aps as { alert: { title: string; body: string } };
      const ttl = req.expiresAt !== undefined ? Math.max(60, Math.ceil((req.expiresAt - Date.now()) / 1000)) : undefined;
      send({ title: alert.alert.title, body: alert.alert.body, url: `/#/inbox/${encodeURIComponent(req.id)}`, tag: `ask-${req.id}`, urgency: "high", ...(ttl ? { ttl } : {}) });
    },
    told(notice) {
      send(noticePush(notice));
    },
  };
}


/** One thing the owner is told, as a notification: it opens what its button does, else the chat it is about. */
export const noticePush = (notice: OwnerNotice): PushNote => ({
  title: noticeTitle(notice),
  body: notice.text,
  url: notice.open ? `/${notice.open}` : notice.place ? `/#/chats/${encodeURIComponent(notice.place)}` : "/#/chats",
  // The same words twice (a reminder tried again) replace one notification rather than stack.
  tag: `${notice.kind}-${createHash("sha256").update(`${notice.text}${notice.open ?? ""}`).digest("base64url").slice(0, 16)}`,
});

/** Who a notification says it is from: a reminder is one; words a turn wrote after reading outside text are its speaker's, never KOS's own. */
export function noticeTitle(notice: OwnerNotice): string {
  // Outside words never go out under KOS's own label, a reminder's included.
  if (notice.outside) return `${notice.from && notice.from !== "KOS" ? notice.from : notice.kind === "reminder" ? "A reminder" : "A chat"} says`;
  if (notice.kind === "reminder") return "Reminder";
  return notice.from ?? "KOS";
}
