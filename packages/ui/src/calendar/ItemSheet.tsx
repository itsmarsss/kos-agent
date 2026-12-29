import type { ReactElement } from "react";
import { SheetFoot, StatusPill } from "@kos/kit";
import { titleWords, type CalendarItem } from "@kos/shared/calendar";

import { Drawer } from "../Drawer.js";
import { CommandLine } from "../kit.js";
import { FactValue, fixedWords, itemFacts, kindLine, RecentRuns, trustWords, useItemMore } from "./facts.js";
import { accountLink, itemHref, runError, runState } from "./items.js";

/**
 * Something on the calendar KOS does not keep, to read: an account's event, a
 * schedule's run or a busy day of one, a task. What it is and everything
 * KOS knows of it (a run's schedule, what it does, how its last runs went,
 * when it runs next; a task's list), every word drawn as plain text, never
 * as markup or a link: an invite's title, place, notes and meeting address
 * are whatever its author wrote. The one link made is the provider's own
 * page for the event (Google Calendar's, Outlook on the web's), checked to
 * be that; the meeting address is shown to copy.
 */
export function ItemSheet({ item, zone, onClose, onOpenRun }: { item: CalendarItem | null; zone: string; onClose: () => void; onOpenRun: (runId: number) => void }): ReactElement {
  const more = useItemMore(item);
  const link = item ? accountLink(item) : undefined;
  const href = item ? itemHref(item) : undefined;
  const state = item ? runState(item) : undefined;
  // What a schedule does is a paragraph of its own, under the facts.
  const all = item ? itemFacts(item, zone, more, Date.now()) : [];
  // A past run's outcome is its badge over the facts; the hover card, which has no badge, keeps the line.
  const facts = all.filter((f) => f.label !== "Does" && !(state && f.label === "Outcome"));
  const does = all.find((f) => f.label === "Does")?.value;
  const runId = item?.runId ?? more.detail?.run?.runId;
  const error = item && runError(item, more.detail?.run);
  const recent = more.detail?.schedule?.recent ?? [];
  // A schedule's run has Open schedule in the foot, which says it.
  const fixed = item && item.source !== "cron" ? fixedWords(item) : undefined;
  const trust = item ? trustWords(item) : undefined;
  return (
    <Drawer
      open={item !== null}
      title={item ? titleWords(item) : ""}
      subtitle={item ? `${kindLine(item)}${item.cancelled ? " · cancelled" : ""}${item.done ? " · done" : ""}` : undefined}
      onClose={onClose}
      footer={
        <SheetFoot
          onCancel={onClose}
          cancelLabel="Close"
          primary={
            item && (
              <span className="cal-sheet-acts">
                {runId !== undefined && (
                  <button type="button" className="btn" onClick={() => onOpenRun(runId)}>
                    Open run
                  </button>
                )}
                {href && (
                  <a className="btn btn--primary" href={href} onClick={onClose}>
                    {item.source === "task" ? "Open list" : "Open schedule"}
                  </a>
                )}
                {link && (
                  <a className="btn btn--primary" href={link.href} target="_blank" rel="noopener noreferrer">
                    {link.words}
                  </a>
                )}
              </span>
            )
          }
        />
      }
    >
      {item && (
        <div className="cal-sheet">
          {state && (
            <p className="cal-sheet-state">
              <StatusPill state={state} />
            </p>
          )}
          <dl className="insp-facts">
            {facts.map((f) => (
              <div key={f.label}>
                <dt>{f.label}</dt>
                <dd className={f.tone ? `is-${f.tone}` : undefined}>
                  <FactValue fact={f} />
                </dd>
              </div>
            ))}
            {recent.length > 0 && (
              <div>
                <dt>Lately</dt>
                <dd>
                  <RecentRuns recent={recent} zone={zone} />
                </dd>
              </div>
            )}
          </dl>
          {does && (
            <div className="cal-sheet-does">
              <span className="label">What it does</span>
              <p className="cal-notes">{does}</p>
              {more.detail?.schedule?.instructions && (
                // The job's whole prompt, as KOS keeps it, masked: plain text to read, full width and scrolling.
                <details className="cal-sheet-instructions">
                  <summary>Show full instructions</summary>
                  <pre>{more.detail.schedule.instructions}</pre>
                </details>
              )}
            </div>
          )}
          {/* A run's error, its first lines as KOS keeps them, masked: plain text in a block of its own. */}
          {error && <pre className="cal-sheet-error-block">{error}</pre>}
          {item.notes && <p className="cal-notes">{item.notes}</p>}
          {item.meeting && (
            // The invite author's choice of where to send the owner: text to copy, never a link.
            <div className="cal-meeting">
              <span className="label">Meeting</span>
              <CommandLine command={item.meeting} what="the meeting address" />
            </div>
          )}
          {trust && <p className="hint">{trust.long}</p>}
          {fixed && <p className="hint">{fixed}</p>}
        </div>
      )}
    </Drawer>
  );
}
