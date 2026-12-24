import { SettingRow, SettingsCard } from "@kos/kit";
import { useLayoutEffect, useRef, useState, type ReactElement } from "react";

import { logChanges, logLine, mountProbe, readScreen, screenChanges, screenRows, screenText, shortValue, watchScreen, type ScreenLogEntry, type ScreenProbe, type ScreenRow } from "./screenreadout.js";

interface Shown {
  rows: ScreenRow[];
  log: ScreenLogEntry[];
}

/** What this device measures of its screen, live, the last changes under it, and all of it to copy. */
export function ScreenCard(): ReactElement {
  const [{ rows, log }, setShown] = useState<Shown>({ rows: [], log: [] });
  const [copied, setCopied] = useState(false);
  const probe = useRef<ScreenProbe | null>(null);
  useLayoutEffect(() => {
    const boxes = mountProbe(document);
    probe.current = boxes;
    let first = true;
    const read = (): void => {
      const next = screenRows(readScreen(window, boxes));
      const start = first;
      first = false;
      const at = Date.now();
      setShown((was) => {
        if (start) return { rows: next, log: [] };
        const changes = screenChanges(was.rows, next);
        return changes.length === 0 ? was : { rows: next, log: logChanges(was.log, at, changes) };
      });
    };
    read();
    const stop = watchScreen(window, read);
    return () => {
      stop();
      boxes.remove();
      probe.current = null;
    };
  }, []);
  // The log growing moves the page under it: that is read at once and kept unlogged, so the log never logs itself.
  useLayoutEffect(() => {
    const boxes = probe.current;
    if (!boxes || log.length === 0) return;
    const next = screenRows(readScreen(window, boxes));
    setShown((was) => (screenChanges(was.rows, next).length === 0 ? was : { rows: next, log: was.log }));
  }, [log]);
  const copy = (): void => {
    void navigator.clipboard.writeText(screenText(rows, log)).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2_000);
    });
  };
  return (
    <SettingsCard
      title="Screen"
      action={
        <button type="button" className="btn btn--sm" onClick={copy} aria-label={copied ? "Copied" : "Copy the screen's figures"}>
          {copied ? "Copied" : "Copy"}
        </button>
      }
    >
      {rows.map((row) => (
        <SettingRow key={row.label} label={row.label}>
          <span className="setting-value" title={row.value}>
            {shortValue(row.value)}
          </span>
        </SettingRow>
      ))}
      <SettingRow
        label="Changes"
        below={
          log.length > 0 ? (
            <>
              {log.map((entry, i) => (
                <p key={`${i}:${entry.at}`} className="setting-desc" data-screen-change>
                  {logLine(entry)}
                </p>
              ))}
            </>
          ) : undefined
        }
      >
        <span className="setting-value">{log.length === 0 ? "none" : log.length}</span>
      </SettingRow>
    </SettingsCard>
  );
}
