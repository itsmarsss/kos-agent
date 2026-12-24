import { SettingRow, SettingsCard, toast } from "@kos/kit";
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactElement } from "react";

import { LOG_SHOWN, logLine, movingRows, readMoving, screenText, shortValue, watchMoving, type ScreenRow } from "./screenreadout.js";
import { onRecorded, recorded, startScreenRecorder } from "./screenrecorder.js";

const same = (a: readonly ScreenRow[], b: readonly ScreenRow[]): boolean => a.length === b.length && a.every((row, i) => row.label === b[i]!.label && row.value === b[i]!.value);

/**
 * What this device measures of its screen, live: the steady readings and
 * their log from the recorder, which has run since the app started, and
 * while the card is open what a scroll moves. Copy takes all of it; where
 * the browser has no clipboard, or refuses, the text is laid out to copy
 * by hand.
 */
export function ScreenCard(): ReactElement {
  const { rows: steady, log } = useSyncExternalStore(onRecorded, recorded);
  const [moving, setMoving] = useState<ScreenRow[]>([]);
  const [copied, setCopied] = useState(false);
  const [byHand, setByHand] = useState<string | null>(null);
  useLayoutEffect(() => startScreenRecorder(), []);
  useLayoutEffect(() => {
    const read = (): void => {
      const next = movingRows(readMoving(window), window.innerHeight);
      setMoving((was) => (same(was, next) ? was : next));
    };
    read();
    return watchMoving(window, read);
  }, []);
  const hand = useRef<HTMLTextAreaElement>(null);
  useEffect(() => hand.current?.select(), [byHand]);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 2_000);
    return () => clearTimeout(t);
  }, [copied]);
  const rows = [...steady, ...moving, { label: "User agent", value: navigator.userAgent }];
  const copy = (): void => {
    const text = screenText(rows, log);
    const wrote = navigator.clipboard?.writeText(text);
    if (!wrote) return setByHand(text);
    void wrote.then(
      () => setCopied(true),
      (err: unknown) => {
        toast.error(err);
        setByHand(text);
      },
    );
  };
  const shown = log.slice(-LOG_SHOWN);
  return (
    <SettingsCard
      title="Screen"
      action={
        <button type="button" className="btn btn--sm" onClick={copy} aria-label={copied ? "Copied" : "Copy the screen's figures"}>
          {copied ? "Copied" : "Copy"}
        </button>
      }
    >
      {byHand !== null && (
        <SettingRow
          label="Copy by hand"
          below={<textarea className="kos-input" style={{ height: "auto" }} readOnly rows={8} aria-label="The screen's figures" value={byHand} ref={hand} onFocus={(e) => e.currentTarget.select()} />}
        />
      )}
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
          shown.length > 0 ? (
            <>
              {shown.map((entry, i) => (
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
