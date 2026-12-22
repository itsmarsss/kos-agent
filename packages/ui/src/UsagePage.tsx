import { Chips, DetailPane, ListLayout, NavIcon, PageBar, PaneSection, Skeleton, toast, usePaneMode } from "@kos/kit";
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactElement } from "react";

import { api, type ModelRate, type SpendRead } from "./api.js";
import { SpendPanel } from "./SpendPanel.js";
import { draftErrors, draftOf, draftState, measureOf, RANGES, rankModels, rateModels, ratesFrom, sameRates, withoutRate, type Range, type RateDraft, type RateModel } from "./usage.js";

/** How long typing rests before a rate is saved. */
const SAVE_MS = 600;

/** The page's one state: reading the first time, what the host said, or why it could not. */
type Load = { state: "loading" } | { state: "ready"; read: SpendRead } | { state: "failed"; error: string };

/**
 * What KOS has spent: a report under System, in the artifact look. The
 * window is the bar's choice of days; the rates open in the pane beside it,
 * saved as they are typed, the page drawn again from what the host keeps.
 */
export function UsagePage({ ratesOpen, onRates }: { ratesOpen: boolean; onRates: (open: boolean) => void }): ReactElement {
  const [days, setDays] = useState<Range>(30);
  const [load, setLoad] = useState<Load>({ state: "loading" });
  /**
   * The rates pane is the address's (#/usage/rates), so Back, a link from
   * Home and a reload all agree with it; this keeps only the model whose
   * fields it opened at.
   */
  const [at, setAt] = useState<string | undefined>(undefined);
  useEffect(() => {
    if (!ratesOpen) setAt(undefined);
  }, [ratesOpen]);
  const openRates = (key?: string): void => {
    setAt(key);
    if (!ratesOpen) onRates(true);
  };
  const mode = usePaneMode();
  /** The latest read asked for: an answer to an older one, arriving late, is not shown. */
  const asked = useRef(0);

  const read = useCallback((range: Range): void => {
    const mine = ++asked.current;
    api.spend(range).then(
      (r) => {
        if (mine === asked.current) setLoad({ state: "ready", read: r });
      },
      (err: unknown) => {
        if (mine !== asked.current) return;
        // A page already drawn keeps its figures and says the read failed; a first read has nothing to keep.
        setLoad((was) => (was.state === "ready" ? was : { state: "failed", error: err instanceof Error ? err.message : String(err) }));
        toast.error(err);
      },
    );
  }, []);
  useEffect(() => read(days), [days, read]);
  const reread = useCallback(() => read(days), [days, read]);

  const shown = load.state === "ready" ? load.read : null;
  const models = useMemo(() => (shown ? rateModels(rankModels(shown.models, measureOf(shown.models)), shown.rates) : []), [shown]);

  const bar = (
    <PageBar
      title="Usage"
      actions={
        <>
          <Chips
            small
            options={RANGES.map(
              (d) =>
                [
                  d,
                  <>
                    {d}
                    <span className="usage-range-unit"> days</span>
                  </>,
                ] as const,
            )}
            selected={days}
            onChoose={setDays}
            label="Window"
          />
          <button type="button" className="btn btn--sm page-bar-wide" aria-pressed={ratesOpen} disabled={!shown} onClick={() => onRates(!ratesOpen)}>
            Rates
          </button>
        </>
      }
      menu={[{ label: "Rates", act: () => openRates(), narrow: true, disabled: !shown }]}
    />
  );

  return (
    <ListLayout className="usage-page" bar={bar} mode={mode} pane={ratesOpen && shown && <RatesPane models={models} kept={shown.rates} at={at} onSaved={reread} onClose={() => onRates(false)} />}>
      {load.state === "loading" && (
        <div className="usage-loading" aria-busy="true" aria-label="Usage">
          <Skeleton width="60%" height={28} />
          <div className="usage-figures" style={{ "--figures": 4 } as CSSProperties}>
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} height={78} />
            ))}
          </div>
          <Skeleton height={260} />
        </div>
      )}
      {load.state === "failed" && (
        <p className="ops-alert ops-alert--err" role="alert">
          Usage could not be read: {load.error}
        </p>
      )}
      {shown && <SpendPanel read={shown} phone={mode === "page"} onRates={openRates} />}
    </ListLayout>
  );
}

/** A failed save: which model's fields it was for, what the host said, and the same save again. */
type Failure = { key: string; message: string; again: () => void };

/**
 * The rates, in the pane: each model's price in and out per million
 * tokens, and its context window where KOS does not know it, in an order
 * typing never changes. A pair is saved once it is whole and typing rests
 * (and on closing), never twice; the page is drawn again from what the
 * host kept. A save that fails says why by the model's fields, with Retry.
 * A rate goes only by Remove, with an Undo.
 */
function RatesPane({ models, kept, at, onSaved, onClose }: { models: readonly RateModel[]; kept: Readonly<Record<string, ModelRate>>; at: string | undefined; onSaved: () => void; onClose: () => void }): ReactElement {
  const mode = usePaneMode();
  const [drafts, setDrafts] = useState<Record<string, RateDraft>>(() => Object.fromEntries(models.map((m) => [m.key, draftOf(kept[m.key])])));
  const [status, setStatus] = useState<"idle" | "saving" | "saved">("idle");
  const [failed, setFailed] = useState<Failure | null>(null);
  const latest = useRef({ kept, onSaved });
  latest.current = { kept, onSaved };
  const pending = useRef<{ drafts: Record<string, RateDraft>; key: string } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  /** What was last sent: the same rates are never sent twice running. */
  const sent = useRef<Record<string, ModelRate> | null>(null);
  const saves = useRef(0);
  const box = useRef<HTMLDivElement>(null);

  /** What is typed now, for a retry made later. */
  const typed = useRef(drafts);
  typed.current = drafts;

  /** Sends the rates `make` builds, from what is kept at the moment it is called: a Retry rebuilds them, never resends a stale map. */
  const write = useCallback((make: () => Record<string, ModelRate>, key: string, done?: () => void): void => {
    const rates = make();
    const again = (): void => write(make, key, done);
    sent.current = rates;
    const mine = ++saves.current;
    setStatus("saving");
    setFailed(null);
    api.saveRates(rates).then(
      () => {
        if (mine === saves.current) setStatus("saved");
        done?.();
        latest.current.onSaved();
      },
      (err: unknown) => {
        // Not sent, as far as the next try goes.
        sent.current = null;
        if (mine !== saves.current) return;
        setStatus("idle");
        setFailed({ key, message: err instanceof Error ? err.message : String(err), again });
      },
    );
  }, []);

  const flush = useCallback((): void => {
    clearTimeout(timer.current);
    const next = pending.current;
    if (!next) return;
    pending.current = null;
    const rates = ratesFrom(latest.current.kept, next.drafts);
    // Half typed changes nothing kept, and what was just sent is not sent again.
    if (sameRates(rates, latest.current.kept) || (sent.current && sameRates(rates, sent.current))) return;
    write(() => ratesFrom(latest.current.kept, typed.current), next.key);
  }, [write]);
  // Closing the pane saves what was typed in the last moment.
  useEffect(() => flush, [flush]);

  // Opened from a model's "Set a rate": its first field, in sight.
  useEffect(() => {
    if (!at) return;
    const field = box.current?.querySelector<HTMLInputElement>(`[data-rate="${models.findIndex((m) => m.key === at)}"] input`);
    field?.scrollIntoView({ block: "center" });
    field?.focus({ preventScroll: true });
  }, [at, models]);

  const change = (key: string, field: keyof RateDraft, value: string): void => {
    const next = { ...drafts, [key]: { ...(drafts[key] ?? draftOf(undefined)), [field]: value } };
    setDrafts(next);
    pending.current = { drafts: next, key };
    clearTimeout(timer.current);
    timer.current = setTimeout(flush, SAVE_MS);
  };

  const remove = (m: RateModel): void => {
    const rate = latest.current.kept[m.key];
    clearTimeout(timer.current);
    pending.current = null;
    write(() => withoutRate(latest.current.kept, m.key), m.key, () => {
      setDrafts((d) => ({ ...d, [m.key]: draftOf(undefined) }));
      toast.success(`Rate for ${m.name} removed`, {
        action: {
          label: "Undo",
          run: () => {
            if (!rate) return;
            // Only this model's rate goes back, onto the rates as they are now.
            setDrafts((d) => ({ ...d, [m.key]: draftOf(rate) }));
            write(() => ({ ...latest.current.kept, [m.key]: rate }), m.key);
          },
        },
      });
    });
  };

  const said = { idle: "In, then out, in dollars per million tokens; Window is the context window in tokens, where KOS does not know it, and optional. Saved as you type.", saving: "Saving…", saved: "Saved; the page is drawn again." }[status];
  const page = mode === "page";
  return (
    <DetailPane title="Rates" mark={page ? null : <NavIcon name="usage" />} {...(page ? {} : { sub: "Per million tokens, in dollars" })} backLabel="Usage" onClose={onClose}>
      <div ref={box} className="usage-rates">
        <PaneSection>
          <p className="hint usage-rates-note">Where a provider prices its calls itself, that figure is used. Anything else costs what you set here; with no price, a model shows its tokens and &ldquo;price unknown&rdquo;, never a guess.</p>
          <p className="hint usage-rates-note" aria-live="polite">
            {said}
          </p>
        </PaneSection>
        {models.length === 0 && (
          <PaneSection>
            <p className="hint usage-rates-note">No model has run in this window yet.</p>
          </PaneSection>
        )}
        {models.map((m, i) => {
          const d = drafts[m.key] ?? draftOf(undefined);
          const errors = draftErrors(d);
          // A rate kept from before the bounds shows as it is, wrong where it is wrong, with Remove beside it.
          const keptOut = kept[m.key] !== undefined && Object.keys(draftErrors(draftOf(kept[m.key]))).length > 0;
          const removable = kept[m.key] !== undefined && (draftState(d) === "none" || keptOut);
          const fields = [
            ["input", "In", "decimal", "0.00", `${m.name}: dollars per million tokens in`],
            ["output", "Out", "decimal", "0.00", `${m.name}: dollars per million tokens out`],
            ["window", "Window", "numeric", "optional", `${m.name}: context window, in tokens`],
          ] as const;
          const errorWords = [...new Set(Object.values(errors))];
          return (
            <PaneSection key={m.key}>
              <div className="usage-rate-name">
                <strong>{m.name}</strong>
                {m.provider && <span className="hint">{m.provider}</span>}
              </div>
              {m.priced && <p className="hint usage-rates-note">Priced by its provider per call; a rate here counts only where it says nothing.</p>}
              <div className="usage-rate-fields" data-rate={i}>
                {fields.map(([field, label, inputMode, placeholder, name]) => (
                  <label key={field} className="usage-rate-field">
                    <span>{label}</span>
                    <input
                      className="kos-input kos-input--num"
                      inputMode={inputMode}
                      value={d[field]}
                      placeholder={placeholder}
                      aria-label={name}
                      aria-invalid={errors[field] ? true : undefined}
                      {...(errors[field] ? { "aria-describedby": `usage-rate-error-${i}` } : {})}
                      onChange={(e) => change(m.key, field, e.target.value)}
                    />
                  </label>
                ))}
              </div>
              {errorWords.length > 0 && (
                <p id={`usage-rate-error-${i}`} className="field-error">
                  {errorWords.join(" ")}
                </p>
              )}
              {removable && (
                <p className="usage-rate-remove">
                  <span className="hint">{keptOut ? "Its kept rate is outside what a rate may be now; change it, or remove it." : "Its prices are empty; its rate is kept until you remove it."}</span>
                  <button type="button" className="btn btn--sm" onClick={() => remove(m)}>
                    Remove rate
                  </button>
                </p>
              )}
              {failed?.key === m.key && (
                <p className="field-error usage-rate-failed" role="alert">
                  <span>Not saved: {failed.message}</span>
                  <button type="button" className="btn btn--sm" onClick={failed.again}>
                    Retry
                  </button>
                </p>
              )}
            </PaneSection>
          );
        })}
      </div>
    </DetailPane>
  );
}
