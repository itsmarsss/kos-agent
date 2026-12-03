import type { ReactElement } from "react";
import { SheetFoot, StatusPill } from "@kos/kit";

import type { CalendarItem } from "../api.js";
import { Drawer } from "../Drawer.js";
import { CommandLine } from "../kit.js";
import { googleLink, itemHref, kindWords, repeatWords, runState, SOURCES, whenWords } from "./items.js";

/**
 * Something on the calendar KOS does not keep, to read: a Google event, a
 * schedule's run, a task. Every word of it is drawn as plain text, never
 * as markup or a link: an invite's title, place, notes and meeting address
 * are whatever its author wrote. The one link made is Google's own to the
 * event, checked to be that; the meeting address is shown to copy.
 */
export function ItemSheet({ item, zone, onClose, onOpenRun }: { item: CalendarItem | null; zone: string; onClose: () => void; onOpenRun: (runId: number) => void }): ReactElement {
  const source = SOURCES.find((s) => s.id === item?.source)?.label ?? "";
  const link = item ? googleLink(item) : undefined;
  const href = item ? itemHref(item) : undefined;
  const state = item ? runState(item) : undefined;
  const facts: [string, string][] = item
    ? [
        ["When", whenWords(item, zone, true)],
        ...(item.source === "google" && item.calendarId ? ([["Calendar", item.calendarId === "primary" ? "Your own" : item.calendarId]] as [string, string][]) : []),
        ...(item.location ? ([["Where", item.location]] as [string, string][]) : []),
        ...(item.recurrence ? ([["Repeats", repeatWords(item.recurrence)]] as [string, string][]) : []),
        ...(item.source === "task" && item.list ? ([["List", item.list]] as [string, string][]) : []),
      ]
    : [];
  return (
    <Drawer
      open={item !== null}
      title={item?.title ?? ""}
      subtitle={item ? `${kindWords(item)}${item.source === "google" ? ` · ${source}` : ""}${item.cancelled ? " · cancelled" : ""}${item.done ? " · done" : ""}` : undefined}
      onClose={onClose}
      footer={
        <SheetFoot
          onCancel={onClose}
          cancelLabel="Close"
          primary={
            item && (
              <span className="cal-sheet-acts">
                {item.runId !== undefined && (
                  <button type="button" className="btn" onClick={() => onOpenRun(item.runId!)}>
                    Open run
                  </button>
                )}
                {href && (
                  <a className="btn btn--primary" href={href} onClick={onClose}>
                    {item.source === "task" ? "Open list" : "Open schedule"}
                  </a>
                )}
                {link && (
                  <a className="btn btn--primary" href={link} target="_blank" rel="noopener noreferrer">
                    Open in Google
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
              {item.error && <span className="cal-sheet-error">{item.error}</span>}
            </p>
          )}
          <dl className="insp-facts">
            {facts.map(([label, value]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
          {item.notes && <p className="cal-notes">{item.notes}</p>}
          {item.meeting && (
            // The invite author's choice of where to send the owner: text to copy, never a link.
            <div className="cal-meeting">
              <span className="label">Meeting</span>
              <CommandLine command={item.meeting} what="the meeting address" />
            </div>
          )}
          {item.trust === "external" && <p className="hint">Someone else wrote this: an invite says whatever its author put in it.</p>}
        </div>
      )}
    </Drawer>
  );
}
