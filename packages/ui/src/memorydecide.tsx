import { useEffect, useState, type ReactElement } from "react";

import { Pill, Row, RowGroup, Tag, toast, WarningIcon, When } from "@kos/kit";
import { timeWords } from "@kos/shared";

import { api, type MemoryChange, type ReviewClaim, type ReviewItem } from "./api.js";
import { keyWords, lineOf, placeWords, trustOf } from "./claims.js";

/**
 * The questions memory leaves for the owner: two claims that disagree, or
 * one that may be true everywhere. The Inbox lists them as cards
 * (MemoryDecision); the Memory page heads its claims with them
 * (DecisionBlock, in MemoryClaims).
 */

/** A decision's kind as its tag says it, in sentence case. */
export const DECISION_KIND: Record<ReviewItem["kind"], string> = { contradiction: "Disagreement", promotion: "Everywhere?", other: "Unsettled" };

/** What the question is, in the owner's terms rather than memory's. */
const HEADLINE: Record<ReviewItem["kind"], string> = {
  contradiction: "These claims disagree",
  promotion: "Is this true everywhere, not just in the project?",
  other: "KOS could not settle this on its own",
};

export type ReviewAction = "keep" | "both" | "promote" | "dismiss";

/** What KOS said it would do, in the owner's words and as the press that does it. */
export function leanOf(item: ReviewItem): { words: string; action: ReviewAction; key?: string } | null {
  const lean = item.lean?.trim();
  if (!lean) return null;
  const keep = /^keep\s+(\S+)$/i.exec(lean);
  if (keep && item.keys.includes(keep[1]!)) {
    const scope = keep[1]!.slice(0, keep[1]!.lastIndexOf("/"));
    return { words: `keep the ${scope === "global" ? "everywhere" : scope.replace(/^project:/, "")} one`, action: "keep", key: keep[1]! };
  }
  const plain = lean.toLowerCase();
  if (plain === "both") return { words: "leave them both", action: "both" };
  if (plain === "promote") return { words: "make it true everywhere", action: "promote" };
  if (plain === "dismiss") return { words: "keep it to the project", action: "dismiss" };
  return null;
}

/** How a claim is leaned on, for the hover: it was a line of its own and made every card a read. */
function metaOf(c: ReviewClaim): string {
  return [
    c.kind,
    c.trust && c.trust !== "owner" ? `from ${c.trust === "agent" ? "KOS" : c.trust}` : null,
    c.useCount ? `used ${c.useCount}×${c.lastUsedAt ? `, last ${timeWords(c.lastUsedAt)}` : ""}` : "never used",
    c.createdAt ? `written ${timeWords(c.createdAt)}` : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

/** The claims a question is about; an older item, or a payload without the lookup, still shows its keys. */
export function claimsOf(item: ReviewItem): ReviewClaim[] {
  return (
    item.claims ??
    item.keys.map((qualified): ReviewClaim => {
      const slash = qualified.lastIndexOf("/");
      return slash > 0 ? { qualified, scope: qualified.slice(0, slash), key: qualified.slice(slash + 1) } : { qualified, scope: "", key: qualified };
    })
  );
}

/** A long value shown short, with the rest a press away: a claim written as a report should not be the owner's whole screen. */
export function Clamp({ text, chars = 280 }: { text: string; chars?: number }): ReactElement {
  const [all, setAll] = useState(false);
  if (text.length <= chars) return <>{text}</>;
  return (
    <>
      {all ? text : `${text.slice(0, chars).trimEnd()}…`}{" "}
      <button type="button" className="mem-more" onClick={() => setAll((v) => !v)}>
        {all ? "less" : "more"}
      </button>
    </>
  );
}

/**
 * One open question from the dream job, with the choices that settle it, as
 * the Inbox lists it.
 *
 * Only what KOS was not sure enough to settle itself gets here, so the
 * card leads with what it leans to and a press that does that; the claims
 * follow as a row each, value first, with Keep on the row it keeps.
 */
export function MemoryDecision({ item, onResolved }: { item: ReviewItem; onResolved: () => void }): ReactElement {
  const [busy, setBusy] = useState(false);
  const decide = (action: ReviewAction, key?: string): void => {
    setBusy(true);
    void api
      .resolveMemoryReview(item.id, action, key)
      .then(onResolved, onResolved)
      .finally(() => setBusy(false));
  };
  const claims = claimsOf(item);
  const lean = leanOf(item);
  return (
    <div className="mem-decision">
      <div className="mem-decision-head">
        <Tag>{DECISION_KIND[item.kind]}</Tag>
        <strong>{HEADLINE[item.kind]}</strong>
      </div>
      {lean ? (
        <div className="mem-lean">
          <span>
            KOS leans <strong>{lean.words}</strong>
            {typeof item.sure === "number" ? `, ${Math.round(item.sure * 100)}% sure` : ""}
            {item.note ? (
              <>
                : <Clamp text={item.note} chars={220} />
              </>
            ) : (
              "."
            )}
          </span>
        </div>
      ) : (
        <p className="mem-decision-note">{item.note}</p>
      )}
      <ul className="mem-claims">
        {claims.map((c) => (
          <li key={c.qualified} className={`mem-claim ${c.value === undefined ? "is-gone" : ""}`} title={c.value === undefined ? undefined : metaOf(c)}>
            <div className="mem-claim-main">
              <div className="mem-claim-key">
                {c.scope && <span className="mem-scope">{c.scope}</span>}
                <code>{c.key}</code>
              </div>
              <div className="mem-claim-value">{c.value === undefined ? <em>No longer in memory.</em> : c.value ? <Clamp text={c.value} /> : <em>Empty.</em>}</div>
            </div>
            {item.kind !== "promotion" && c.value !== undefined && (
              <button
                type="button"
                className="btn btn--sm"
                disabled={busy}
                title={`Keep ${c.key}; the other${claims.length > 2 ? "s are" : " is"} archived`}
                onClick={() => decide("keep", c.qualified)}
              >
                Keep this
              </button>
            )}
          </li>
        ))}
      </ul>
      {/* One row of choices: what KOS leans to first, then the others it did not. */}
      <div className="mem-actions mem-decision-acts">
        {lean && (
          <button type="button" className="btn btn--sm btn--primary" disabled={busy} title="What KOS leans to" onClick={() => decide(lean.action, lean.key)}>
            {lean.words[0]!.toUpperCase() + lean.words.slice(1)}
          </button>
        )}
        {item.kind === "promotion" ? (
          <>
            {lean?.action !== "promote" && (
              <button type="button" className={`btn btn--sm ${lean ? "" : "btn--primary"}`} disabled={busy} onClick={() => decide("promote")}>
                Yes, make it true everywhere
              </button>
            )}
            {lean?.action !== "dismiss" && (
              <button type="button" className="btn btn--sm" disabled={busy} onClick={() => decide("dismiss")}>
                No, keep it to the project
              </button>
            )}
          </>
        ) : (
          lean?.action !== "both" && (
            <button type="button" className="btn btn--sm" disabled={busy} title="Leave every claim as it is" onClick={() => decide("both")}>
              {claims.length > 2 ? "All are right, leave them" : "Both are right, leave them"}
            </button>
          )
        )}
      </div>
    </div>
  );
}

const ORDINALS = ["first", "second", "third", "fourth", "fifth"];
const ordinal = (i: number): string => ORDINALS[i] ?? `number ${i + 1}`;

/** What a question is about, as its block's title: the claim by its name, and what is asked of it. */
export function decisionTitle(item: ReviewItem): string {
  const claims = claimsOf(item);
  const keys = [...new Set(claims.map((c) => c.key))];
  const name = keys.length === 1 ? keyWords(keys[0]!) : null;
  if (item.kind === "promotion") return name ? `${name}: true everywhere?` : HEADLINE.promotion;
  if (item.kind === "contradiction" && name) return `${name}: ${claims.length === 2 ? "two" : claims.length} answers`;
  return HEADLINE[item.kind];
}

interface Choice {
  label: string;
  action: ReviewAction;
  key?: string;
  /** What the toast says once it is done. */
  done: string;
}

function choicesOf(item: ReviewItem, live: readonly ReviewClaim[]): Choice[] {
  if (item.kind === "promotion") {
    return [
      { label: "Make it true everywhere", action: "promote", done: "Made it true everywhere" },
      { label: "Keep it to the project", action: "dismiss", done: "Kept it to the project" },
    ];
  }
  const all = live.length > 2 ? "all" : "both";
  return [
    ...live.map((c, i): Choice => ({ label: `Keep the ${ordinal(i)}`, action: "keep", key: c.qualified, done: `Kept the ${ordinal(i)}; put ${live.length > 2 ? "the others" : "the other"} away` })),
    { label: `Keep ${all}`, action: "both", done: `Kept ${all}` },
  ];
}

/**
 * A question at the head of the claims: what it is about and what KOS
 * leans to, the claims side by side with where each applies and whose word
 * it is, and a press for each way to settle it, the lean's the primary.
 * How it went is said in a toast; a refusal leaves the question as it was.
 */
export function DecisionBlock({ item, names, onResolved }: { item: ReviewItem; names?: ReadonlyMap<string, string>; onResolved: () => void }): ReactElement {
  const [busy, setBusy] = useState(false);
  const claims = claimsOf(item);
  const live = claims.filter((c) => c.value !== undefined);
  const lean = leanOf(item);
  const title = decisionTitle(item);
  const decide = (choice: Choice): void => {
    setBusy(true);
    void api
      .resolveMemoryReview(item.id, choice.action, choice.key)
      .then(
        () => {
          toast.success(choice.done);
          onResolved();
        },
        (err: unknown) => toast.error(err),
      )
      .finally(() => setBusy(false));
  };
  const leaned = (c: Choice): boolean => lean !== null && lean.action === c.action && (c.action !== "keep" || lean.key === c.key);
  return (
    <section className="mem-decide" aria-label={title}>
      <div className="mem-decide-head">
        <WarningIcon size={15} />
        <strong>{title}</strong>
        {lean && (
          <span className="mem-decide-lean">
            KOS would {lean.words}
            {typeof item.sure === "number" ? `, ${Math.round(item.sure * 100)}% sure` : ""}
          </span>
        )}
      </div>
      {item.note && (
        <p className="mem-decide-note">
          <Clamp text={item.note} chars={220} />
        </p>
      )}
      <div className="mem-decide-claims">
        {claims.map((c) => {
          const trust = trustOf(c.trust);
          return (
            <div key={c.qualified} className={`mem-decide-claim${c.value === undefined ? " is-gone" : ""}`}>
              <p className="mem-decide-value">{c.value === undefined ? <em>No longer in memory.</em> : c.value ? <Clamp text={c.value} chars={200} /> : <em>Empty.</em>}</p>
              <span className="mem-decide-meta">
                <span>{placeWords(c.scope, names)}</span>
                {trust.flagged ? (
                  <span>
                    <Pill tone="warn" title={trust.hint}>
                      {trust.word}
                    </Pill>
                  </span>
                ) : (
                  <span>from you</span>
                )}
                {c.createdAt ? (
                  <span>
                    <When at={c.createdAt} />
                  </span>
                ) : null}
              </span>
            </div>
          );
        })}
      </div>
      <div className="mem-decide-acts">
        {choicesOf(item, live).map((c) => (
          <button key={`${c.action}${c.key ?? ""}`} type="button" className={`btn btn--sm${leaned(c) ? " btn--primary" : ""}`} disabled={busy} {...(leaned(c) ? { title: "What KOS leans to" } : {})} onClick={() => decide(c)}>
            {c.label}
          </button>
        ))}
      </div>
    </section>
  );
}

/** Settled questions and changes shown before "Show all". */
const FIRST_SHOWN = 5;

/** What a change did, in a word. */
const CHANGE_WORD: Record<MemoryChange["action"], string> = { supersede: "Changed", merge: "Merged", archive: "Put away" };

/** Who made a change, as the owner reads it: their own edits are "you", never the page they were made on. */
export function byWords(by: string | null): string | null {
  if (by === null) return null;
  return by === "dashboard" || by === "owner" || /^[a-z]+:owner$/.test(by) ? "by you" : `by ${by}`;
}

/** A qualified key (`project:trip/city`) as its place and its name. */
function keyPlace(qualified: string, names?: ReadonlyMap<string, string>): string {
  const slash = qualified.lastIndexOf("/");
  const scope = slash > 0 ? qualified.slice(0, slash) : "global";
  return `${keyWords(qualified.slice(slash + 1))} (${placeWords(scope, names)})`;
}

/**
 * Under To decide, after what waits: the questions settled lately and every
 * change a job, a chat or the owner made to what memory believes, each with
 * what it said before. A wrong change is undone by saying the claim again.
 */
export function SettledAndChanges({ names }: { names?: ReadonlyMap<string, string> }): ReactElement | null {
  const [settled, setSettled] = useState<ReviewItem[]>([]);
  const [changes, setChanges] = useState<MemoryChange[]>([]);
  const [all, setAll] = useState({ settled: false, changes: false });
  useEffect(() => {
    void api.memoryReview().then((r) => setSettled(r.recent.filter((i) => i.resolvedAt !== null)), () => undefined);
    void api.memoryChanges().then((r) => setChanges(r.changes), () => undefined);
  }, []);
  const more = (which: "settled" | "changes", n: number): ReactElement | undefined =>
    n > FIRST_SHOWN ? (
      <button type="button" className="btn btn--sm btn--ghost" onClick={() => setAll((a) => ({ ...a, [which]: !a[which] }))}>
        {all[which] ? "Show fewer" : `Show all ${n}`}
      </button>
    ) : undefined;
  return (
    <>
      {settled.length > 0 && (
        <RowGroup title="Settled" count={settled.length} {...(more("settled", settled.length) ? { action: more("settled", settled.length) } : {})}>
          {(all.settled ? settled : settled.slice(0, FIRST_SHOWN)).map((item) => (
            <Row key={item.id} id={`settled-${item.id}`} title={item.keys.map((k) => keyPlace(k, names)).join(" or ")} meta={[DECISION_KIND[item.kind], item.resolution]} time={item.resolvedAt ? <When at={item.resolvedAt} /> : ""} />
          ))}
        </RowGroup>
      )}
      {changes.length > 0 && (
        <RowGroup title="Changes" count={changes.length} {...(more("changes", changes.length) ? { action: more("changes", changes.length) } : {})}>
          {(all.changes ? changes : changes.slice(0, FIRST_SHOWN)).map((c) => (
            <Row
              key={c.id}
              id={`change-${c.id}`}
              label={`${CHANGE_WORD[c.action]} ${keyWords(c.key)}`}
              title={
                <span className="mem-diff">
                  {c.action === "archive" ? (
                    <del>{lineOf(c.value, 120)}</del>
                  ) : (
                    <>
                      {c.was && (
                        <>
                          <del>{lineOf(c.was, 80)}</del> →{" "}
                        </>
                      )}
                      {lineOf(c.value, 120)}
                    </>
                  )}
                </span>
              }
              meta={[CHANGE_WORD[c.action], keyPlace(`${c.scope}/${c.key}`, names), byWords(c.by), c.reason]}
              time={<When at={c.at} />}
            />
          ))}
        </RowGroup>
      )}
    </>
  );
}
