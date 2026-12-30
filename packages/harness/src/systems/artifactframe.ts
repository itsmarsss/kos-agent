import type { CdpClient } from "@kos/browser";

/**
 * The artifact's own frame, as the check and the exports find it in a tab
 * that holds hostDocument: the page's document, two frames down, which the
 * shared document starts with window.kos and its kind. Until that document
 * has loaded, its absence says only that the machine is slow; "malformed" is
 * for one that has loaded and holds no bridge.
 */

/** A script context of the tab, by the session it is reached through. */
export interface FrameContext {
  sessionId: string;
  id: number;
}

export interface StartedFrame {
  at: FrameContext;
  /** Its document is complete, with the bridge and the runtime in it. */
  loaded: boolean;
  /** Calls its bridge holds, out or queued: each by its id (0 for one still queued) and what it asks, as KOS keys a read. */
  pending: { id: number; key: string }[];
  /** Calls its bridge gave up on unanswered. */
  dropped: number;
}

/** One look: the frame, or why there is none to read: loaded with no bridge, a context too busy to say, or nothing there yet. */
export type FrameLook = StartedFrame | "malformed" | "busy" | "absent";

/** No frame to read, in words for whoever asked; `busy` when its tab stopped answering. */
export class NoFrame extends Error {
  constructor(
    message: string,
    readonly busy = false,
  ) {
    super(message);
  }
}

export const MALFORMED = "the artifact's frame loaded without KOS's bridge: its document may be malformed";

/** How long a context has to answer one question about itself. */
export const ANSWER_MS = 3000;
/** The longest a frame is waited for: only one that never comes is waited for this long. */
export const FRAME_MS = 30_000;
const LOOK_MS = 50;

/** A frame by its own word for how it stands; nothing for a context that is not the artifact's. */
const frameOf = (at: FrameContext, value: unknown): StartedFrame | undefined => (value && typeof value === "object" ? { at, ...(value as Omit<StartedFrame, "at">) } : undefined);

/** Asked in every context. A frame the artifact holds itself is a level further down. The frame's first, empty document and the page Chrome shows for a refused one are not at about:srcdoc. */
const LOOK = `(function(){
if(typeof window.kos==="object"&&window.kos&&document.documentElement.dataset.kind)return {loaded:document.readyState==="complete",pending:window.kos.pending||[],dropped:Number(window.kos.dropped)||0};
return parent!==top&&parent.parent===top&&/^about:srcdoc(#|$)/.test(location.href)&&document.readyState==="complete"?"malformed":null})()`;

export async function lookAtFrame(cdp: Pick<CdpClient, "send">, contexts: readonly FrameContext[]): Promise<FrameLook> {
  const answers = await Promise.all(
    contexts.map(async (at): Promise<FrameLook> => {
      try {
        const got = (await cdp.send("Runtime.evaluate", { expression: LOOK, contextId: at.id, returnByValue: true }, at.sessionId, ANSWER_MS)) as { result?: { value?: unknown } };
        const value = got.result?.value;
        if (value === "malformed") return value;
        return frameOf(at, value) ?? "absent";
      } catch (err) {
        // A context that has gone is refused at once; only one that is still there runs out of time.
        return /timed out/.test(String(err)) ? "busy" : "absent";
      }
    }),
  );
  // One that did not answer may yet be the artifact's own.
  return answers.find((a) => typeof a === "object") ?? (["busy", "malformed"] as const).find((a) => answers.includes(a)) ?? "absent";
}

/**
 * The frame after `quietMs` of its own time: asked by a timer in the frame,
 * so every timer the artifact had set to run before then has run, in order,
 * however slow the machine or busy the page. Undefined when the frame has
 * gone, or its timer has not come within `ms`.
 */
export async function frameAfter(cdp: Pick<CdpClient, "send">, at: FrameContext, quietMs: number, ms: number): Promise<StartedFrame | undefined> {
  const expression = `new Promise(function(done){setTimeout(function(){done(${LOOK})},${quietMs})})`;
  const got = await cdp.send("Runtime.evaluate", { expression, contextId: at.id, awaitPromise: true, returnByValue: true }, at.sessionId, ms).catch(() => undefined);
  return frameOf(at, (got as { result?: { value?: unknown } } | undefined)?.result?.value);
}

/**
 * The frame once it has loaded, or as it stands after `ms`; undefined once
 * `left` says the artifact left it. A frame Chrome has emptied is waited on
 * until that word comes, since it travels apart from the contexts.
 */
export async function startedFrame(cdp: Pick<CdpClient, "send" | "open">, contexts: readonly FrameContext[], left: () => boolean, ms = FRAME_MS): Promise<StartedFrame | undefined> {
  const start = Date.now();
  for (;;) {
    if (left()) return undefined;
    // Its Chrome has gone, which every context refuses alike: nothing will come.
    if (!cdp.open) throw new Error("the browser hung up");
    const look = await lookAtFrame(cdp, contexts);
    if (left()) return undefined;
    if (look === "malformed") throw new NoFrame(MALFORMED);
    const over = Date.now() - start >= ms;
    if (typeof look === "object" && (look.loaded || over)) return look;
    if (over && look === "busy") throw new NoFrame("the artifact kept its frame too busy to finish drawing", true);
    if (over) throw new NoFrame(`the artifact's frame had not started after ${Math.round(ms / 1000)} s, as on a machine too busy to draw it; try again`);
    await new Promise((r) => setTimeout(r, LOOK_MS));
  }
}
