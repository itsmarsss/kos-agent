import { KOS_SEED } from "@kos/shared";
import { Chips, Face, listItem, Section, spring, stagger } from "@kos/kit";
import { LazyMotion, MotionConfig, domMax, m, useReducedMotion } from "motion/react";
import { useEffect, useState, type ReactElement } from "react";
import { createRoot } from "react-dom/client";

import { ask, minutesWords } from "./pages.js";
import { SameCode } from "./samecode.js";
import type { ConsentRequest } from "./worker.js";

/**
 * The window the extension opens when KOS asks to work in this Chrome:
 * what for, which chat asks (and which KOS, when there are several), and
 * for how long, up to the owner's longest, with Allow and Deny. Closing it,
 * or leaving it the owner's wait, is Deny, and it counts that wait down.
 */

const CHOICES = [5, 15, 30, 60, 120, 240, 480];
const id = new URLSearchParams(location.search).get("id") ?? "";

function Consent(): ReactElement {
  const [request, setRequest] = useState<ConsentRequest | null>();
  const [minutes, setMinutes] = useState(15);
  useEffect(() => {
    void ask<ConsentRequest | null>({ type: "consent.request", id })
      .catch(() => null)
      .then((r) => {
        setRequest(r);
        if (r) setMinutes(r.minutes);
      });
  }, []);
  const decide = async (allowed: boolean): Promise<void> => {
    await chrome.runtime.sendMessage({ type: "consent.answer", id, allowed, minutes });
    window.close();
  };
  if (request === undefined) return <div className="ask" />;
  const choices = request ? [...new Set([...CHOICES.filter((v) => v <= Math.min(request.longest, Math.max(request.minutes, 5))), request.minutes])].sort((a, b) => a - b) : [];
  return (
    <m.div className="ask" variants={stagger} initial="hidden" animate="show">
      <m.div className="halo" initial={{ scale: 0.6, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={spring}>
        <Face seed={KOS_SEED} size={54} mood="needs-you" drawing={request?.face} label="KOS" />
      </m.div>
      <m.div className="title" variants={listItem}>
        <strong>KOS wants to use this Chrome</strong>
        {request && (
          <p className="hint">
            Asked from <strong>{request.requester}</strong>
            {request.kos ? ` on ${request.kos}` : ""}
          </p>
        )}
      </m.div>
      <m.p id="task" className="task-box" variants={listItem}>
        {request ? request.task : "This ask has lapsed."}
      </m.p>
      {request && (
        <>
          <Section label="For how long">
            <div id="minutes">
              <Chips options={choices.map((v) => [v, minutesWords(v)])} selected={minutes} onChoose={setMinutes} />
            </div>
          </Section>
          <m.p className="hint" variants={listItem}>
            KOS works in a window of its own and in tabs you give it, nowhere else. Click or type in one of its tabs to take over; Stop ends it.
          </m.p>
        </>
      )}
      <m.div className="decide" variants={listItem}>
        <div className={request ? "row row--between" : "row"}>
          {request ? (
            <>
              <button type="button" id="deny" className="btn" onClick={() => void decide(false)}>
                Deny
              </button>
              <button type="button" id="allow" className="btn btn--primary" onClick={() => void decide(true)}>
                Allow
              </button>
            </>
          ) : (
            <button type="button" id="deny" className="btn" onClick={() => window.close()}>
              Close
            </button>
          )}
        </div>
        {request && <Countdown waitMs={request.waitMs} expiresAt={request.expiresAt} />}
      </m.div>
    </m.div>
  );
}

/** The last seconds of the wait, when the bar and the words turn warn. */
const SOON_S = 10;

/**
 * A thin bar running down under the buttons, and the seconds until the ask
 * says no by itself, counted to when the worker will say it, however late
 * the window opened. With less motion asked for, the bar steps as it ticks.
 * Read out once, as the last seconds begin.
 */
function Countdown({ waitMs, expiresAt }: { waitMs: number; expiresAt: number }): ReactElement {
  const reduced = useReducedMotion();
  const [now, setNow] = useState(Date.now);
  const [opened] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(timer);
  }, []);
  const share = (at: number): number => (waitMs > 0 ? Math.min(1, Math.max(0, (expiresAt - at) / waitMs)) : 0);
  const left = Math.max(0, Math.ceil((expiresAt - now) / 1000));
  const soon = left <= SOON_S;
  const warn = soon ? { "data-soon": "" } : {};
  return (
    <div className="wait" role="timer" {...warn}>
      <span className="wait-bar">
        {reduced ? (
          <span style={{ transform: `scaleX(${share(now)})` }} />
        ) : (
          <m.span initial={{ scaleX: share(opened) }} animate={{ scaleX: 0 }} transition={{ duration: Math.max(0, expiresAt - opened) / 1000, ease: "linear" }} />
        )}
      </span>
      <span className="countdown" {...warn}>
        Says no in {left} s
      </span>
      <span className="sr-only" aria-live="polite">
        {soon ? `Says no by itself in ${SOON_S} seconds` : ""}
      </span>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(
  <LazyMotion features={domMax} strict>
    <MotionConfig reducedMotion="user">
      <SameCode ask>
        <Consent />
      </SameCode>
    </MotionConfig>
  </LazyMotion>,
);
