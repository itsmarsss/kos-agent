import { Chips, DetailPane, ListLayout, NavIcon, PageBar, PaneSection, Skeleton, toast, usePaneMode } from "@kos/kit";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from "react";

import { api, type ModelRate, type SpendRead } from "./api.js";
import { SpendPanel } from "./SpendPanel.js";
import { draftOf, draftState, measureOf, RANGES, rankModels, rateModels, ratesFrom, sameRates, type Range, type RateDraft, type RateModel } from "./usage.js";

/** How long typing rests before a rate is saved. */
const SAVE_MS = 600;

/** The page's one state: reading the first time, what the host said, or why it could not. */
type Load = { state: "loading" } | { state: "ready"; read: SpendRead } | { state: "failed"; error: string };

/**
 * What KOS has spent: a report under System, in the artifact look. The
 * window is the bar's choice of days; the rates open in the pane beside it,
 * saved as they are typed, the page drawn again from what the host keeps.
 */
export function UsagePage(): ReactElement {
  const [days, setDays] = useState<Range>(30);
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [ratesOpen, setRatesOpen] = useState(false);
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
          <Chips small options={RANGES.map((d) => [d, `${d} days`] as const)} selected={days} onChoose={setDays} label="Window" />
          <button type="button" className="btn btn--sm page-bar-wide" aria-pressed={ratesOpen} disabled={!shown} onClick={() => setRatesOpen((open) => !open)}>
            Rates
          </button>
        </>
      }
      menu={[{ label: "Rates", act: () => setRatesOpen(true), narrow: true, disabled: !shown }]}
    />
  );

  return (
    <ListLayout className="usage-page" bar={bar} mode={mode} pane={ratesOpen && shown && <RatesPane models={models} kept={shown.rates} onSaved={reread} onClose={() => setRatesOpen(false)} />}>
      {load.state === "loading" && (
        <div className="usage-loading" aria-busy="true" aria-label="Usage">
          <Skeleton width="60%" height={28} />
          <div className="usage-figures">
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
      {shown && <SpendPanel read={shown} phone={mode === "page"} onRates={() => setRatesOpen(true)} />}
    </ListLayout>
  );
}

/**
 * The rates, in the pane: each model's price in and out per million
 * tokens, and its window where KOS does not know it. Saved once typing
 * rests (and on closing), the page drawn again from what the host kept; a
 * save that fails says so and the typing stays, to be saved by the next.
 */
function RatesPane({ models, kept, onSaved, onClose }: { models: readonly RateModel[]; kept: Readonly<Record<string, ModelRate>>; onSaved: () => void; onClose: () => void }): ReactElement {
  const [drafts, setDrafts] = useState<Record<string, RateDraft>>(() => Object.fromEntries(models.map((m) => [m.key, draftOf(kept[m.key])])));
  const [status, setStatus] = useState<"idle" | "saving" | "saved" | "failed">("idle");
  const latest = useRef({ kept, onSaved });
  latest.current = { kept, onSaved };
  const pending = useRef<Record<string, RateDraft> | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const saves = useRef(0);

  const flush = useCallback((): void => {
    clearTimeout(timer.current);
    const next = pending.current;
    if (!next) return;
    pending.current = null;
    const rates = ratesFrom(latest.current.kept, next);
    // Half typed changes nothing kept, so nothing is written.
    if (sameRates(rates, latest.current.kept)) return;
    const mine = ++saves.current;
    setStatus("saving");
    api.saveRates(rates).then(
      () => {
        if (mine === saves.current) setStatus("saved");
        latest.current.onSaved();
      },
      (err: unknown) => {
        if (mine !== saves.current) return;
        setStatus("failed");
        toast.error(err);
      },
    );
  }, []);
  // Closing the pane saves what was typed in the last moment.
  useEffect(() => flush, [flush]);

  const change = (key: string, field: keyof RateDraft, value: string): void => {
    const next = { ...drafts, [key]: { ...(drafts[key] ?? draftOf(undefined)), [field]: value } };
    setDrafts(next);
    pending.current = next;
    clearTimeout(timer.current);
    timer.current = setTimeout(flush, SAVE_MS);
  };

  const said = { idle: "Saved as you type; the page is drawn again.", saving: "Saving…", saved: "Saved; the page is drawn again.", failed: "Not saved. Type again to try once more." }[status];
  return (
    <DetailPane title="Rates" mark={<NavIcon name="usage" />} sub="Per million tokens, in dollars" backLabel="Usage" onClose={onClose}>
      <PaneSection>
        <p className="hint usage-rates-note">Where a provider prices its calls itself, that figure is used. Anything else costs what you set here; left empty, a model shows its tokens and &ldquo;price unknown&rdquo;, never a guess.</p>
        <p className={`hint usage-rates-note usage-rates-status${status === "failed" ? " is-failed" : ""}`} aria-live="polite">
          {said}
        </p>
      </PaneSection>
      {models.length === 0 && (
        <PaneSection>
          <p className="hint usage-rates-note">No model has run in this window yet.</p>
        </PaneSection>
      )}
      {models.map((m) => {
        const d = drafts[m.key] ?? draftOf(undefined);
        const partial = draftState(d) === "partial";
        const hint = `usage-rate-hint-${m.key}`;
        return (
          <PaneSection key={m.key}>
            <div className="usage-rate-name">
              <strong>{m.name}</strong>
              {m.provider && <span className="hint">{m.provider}</span>}
            </div>
            {m.priced && <p className="hint usage-rates-note">Priced by its provider per call; a rate here counts only where it says nothing.</p>}
            <div className="usage-rate-fields">
              {(
                [
                  ["input", "In", "decimal", "0.00"],
                  ["output", "Out", "decimal", "0.00"],
                  ["window", "Window", "numeric", "tokens"],
                ] as const
              ).map(([field, label, mode, placeholder]) => (
                <label key={field} className="usage-rate-field">
                  <span>{label}</span>
                  <input
                    className="kos-input kos-input--num"
                    inputMode={mode}
                    value={d[field]}
                    placeholder={placeholder}
                    aria-label={`${m.name}: ${field === "window" ? "most tokens it reads at once" : `dollars per million tokens ${field === "input" ? "in" : "out"}`}`}
                    aria-invalid={partial || undefined}
                    {...(partial ? { "aria-describedby": hint } : {})}
                    onChange={(e) => change(m.key, field, e.target.value)}
                  />
                </label>
              ))}
            </div>
            {partial && (
              <p id={hint} className="field-error">
                Both prices, in and out, as figures, to price it.
              </p>
            )}
          </PaneSection>
        );
      })}
    </DetailPane>
  );
}
