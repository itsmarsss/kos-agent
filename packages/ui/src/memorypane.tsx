import { useEffect, useState, type ReactElement } from "react";
import { Chips, DetailPane, EditIcon, Facts, Field, HeartIcon, IconButton, PaneSection, Pill, PinIcon, QuoteIcon, Skeleton, TrashIcon, UnpinIcon, When, type RowTone } from "@kos/kit";
import { kindWord } from "@kos/shared";

import { api, type FactRow, type MemoryTrace } from "./api.js";
import { claimId, fromWords, lineOf, placeWords, speaker, subjectOf, trustOf, usedWords, wordDiff } from "./claims.js";
import { hrefFor } from "./routes.js";
import { Select } from "./Select.js";

/**
 * What a claim's row opens: the claim whole, its facts (its key, where it
 * applies, whose word it is, how often used, its tags), where it came from
 * (each log line by who said it and in which chat, outside text marked) and
 * what it said before; Edit, Pin, Forget. Its words are drawn as text.
 */

/** The kind as the lead's icon on its tone: a pinned claim by its pin, a preference by a heart, a fact by its lines. */
export function leadOf(f: FactRow): { icon: ReactElement; tone: RowTone } {
  if (f.pinned) return { icon: <PinIcon size={15} title="Pinned: in every conversation" />, tone: "accent" };
  if (f.kind === "preference") return { icon: <HeartIcon size={15} />, tone: "violet" };
  return { icon: <QuoteIcon size={15} />, tone: "muted" };
}

/** The pane's form, as typed. */
export interface PaneDraft {
  key: string;
  value: string;
  kind: "fact" | "preference";
  tags: string;
}

interface ClaimPaneProps {
  fact: FactRow;
  names: ReadonlyMap<string, string> | undefined;
  titles: ReadonlyMap<string, string>;
  /** Say the claim whole under the head: as the page, the bar holds only a line of it. */
  whole: boolean;
  busy: boolean;
  draft: PaneDraft | null;
  onDraft: (draft: PaneDraft | null) => void;
  /** Leave the form: its back, Escape, Cancel and the phone's Back alike; it asks first when something was typed. */
  onLeaveEdit: () => void;
  onSave: (draft: PaneDraft) => void;
  onClose: () => void;
  onPin: () => void;
  onForget: () => void;
  onTag: (tag: string) => void;
}

/** The form as a claim fills it before anything is typed. */
export function draftOf(f: FactRow): PaneDraft {
  return { key: f.key, value: f.value, kind: f.kind === "preference" ? "preference" : "fact", tags: (f.tags ?? []).join(", ") };
}

/** Whether what is typed differs from the claim: what leaving the form would throw away. */
export function draftChanged(d: PaneDraft, f: FactRow): boolean {
  const was = draftOf(f);
  const tags = (t: string): string => t.split(",").map((w) => w.trim()).filter(Boolean).join(",");
  return d.key.trim() !== was.key || d.value.trim() !== was.value.trim() || d.kind !== was.kind || tags(d.tags) !== tags(was.tags);
}

/** A pane title holds two lines of the claim; the rest is the section under it. */
const TITLE_MOST = 140;

/** What a row opens: the claim whole, its facts, where it came from, what it said before; Edit, Pin, Forget. */
export function ClaimPane({ fact: f, names, titles, whole, busy, draft, onDraft, onLeaveEdit, onSave, onClose, onPin, onForget, onTag }: ClaimPaneProps): ReactElement {
  const lead = leadOf(f);
  const trust = trustOf(f.trust);
  const subject = subjectOf(f, names);
  const edit = (): void => onDraft(draftOf(f));
  const used = usedWords(f.useCount);
  const facts = [
    { label: "Key", value: <code className="mem-key">{f.key}</code> },
    { label: "Applies", value: placeWords(f.scope, names) },
    {
      label: "Trust",
      value: (
        <Pill tone={trust.flagged ? "warn" : "muted"} title={trust.hint}>
          {trust.word}
        </Pill>
      ),
    },
    {
      label: "Used",
      value: used ? (
        <>
          {used.replace(/^used /, "")}
          {f.lastUsedAt ? (
            <>
              , last <When at={f.lastUsedAt} />
            </>
          ) : null}
        </>
      ) : (
        "Not yet"
      ),
    },
    {
      label: "Tags",
      value: (f.tags ?? []).length ? (
        <Chips small label="Show the claims tagged" options={f.tags!.map((t) => [t, t] as const)} onChoose={onTag} />
      ) : (
        <span className="ops-muted">None</span>
      ),
    },
  ];
  const sub = `${kindWord(f.kind)} · ${subject.title}`;
  if (draft) {
    return (
      <DetailPane
        title="Edit the claim"
        mark={lead.icon}
        sub={sub}
        backLabel="the claim"
        onClose={onLeaveEdit}
        primary={
          <>
            <button type="button" className="btn" onClick={onLeaveEdit}>
              Cancel
            </button>
            <button type="button" className="btn btn--primary" disabled={busy || !draft.key.trim() || !draft.value.trim()} onClick={() => onSave(draft)}>
              {busy ? "Saving…" : "Save"}
            </button>
          </>
        }
      >
        <PaneSection>
          <div className="mem-pane-form">
            <Field label="What it says" required>
              <textarea className="kos-input" rows={6} value={draft.value} onChange={(e) => onDraft({ ...draft, value: e.target.value })} />
            </Field>
            <Field label="Name" required hint="What KOS finds it by. A new name keeps it under that name and forgets the old one.">
              <input className="kos-input" value={draft.key} onChange={(e) => onDraft({ ...draft, key: e.target.value })} />
            </Field>
            <Field label="Kind">
              <Select
                className="settings-select"
                label="Kind"
                value={draft.kind}
                options={[
                  { value: "fact", label: "Fact", hint: "something that is so" },
                  { value: "preference", label: "Preference", hint: "how you want things done" },
                ]}
                onChange={(v) => onDraft({ ...draft, kind: v === "preference" ? "preference" : "fact" })}
              />
            </Field>
            <Field label="Tags" hint="Comma separated; the first is its subject. An app outside KOS reads the claims tagged as it was granted, so a tag can widen who reads this.">
              <input className="kos-input" value={draft.tags} onChange={(e) => onDraft({ ...draft, tags: e.target.value })} />
            </Field>
          </div>
        </PaneSection>
      </DetailPane>
    );
  }
  return (
    <DetailPane
      // As the page, the bar says what it is and the claim is said whole under the head.
      title={whole ? "Claim" : lineOf(f.value, TITLE_MOST)}
      mark={<span className="list-row-tile" data-tone={lead.tone}>{lead.icon}</span>}
      sub={sub}
      backLabel="Memory"
      onClose={onClose}
      // Edit in the head, as every pane has it; the claim's own verbs at the foot, at the thumb on a phone.
      headActs={
        <IconButton tone="bare" label="Edit the claim, its name, kind and tags" disabled={busy} onClick={edit}>
          <EditIcon size={14} title="" />
        </IconButton>
      }
      primary={
        <>
          <button type="button" className="btn" disabled={busy} onClick={onPin}>
            {f.pinned ? <UnpinIcon size={13} title="" /> : <PinIcon size={13} title="" />} {f.pinned ? "Unpin" : "Pin"}
          </button>
          <button type="button" className="btn" disabled={busy} onClick={onForget}>
            <TrashIcon size={13} /> Forget
          </button>
        </>
      }
    >
      {(whole || f.value.replace(/\s+/g, " ").trim().length > TITLE_MOST) && (
        <PaneSection {...(whole ? {} : { label: "The claim" })}>
          <p className="mem-whole">{f.value}</p>
        </PaneSection>
      )}
      <PaneSection>
        <Facts facts={facts} />
      </PaneSection>
      <Provenance fact={f} titles={titles} />
    </DetailPane>
  );
}

/** The most log lines a pane lists before "and N more". */
const SOURCES_MOST = 5;

/**
 * Where a claim came from, each line by who said it and in which chat, and
 * marked when it was outside text; then its changes, was and now. Read when
 * the pane opens, for that claim only.
 */
function Provenance({ fact: f, titles }: { fact: FactRow; titles: ReadonlyMap<string, string> }): ReactElement {
  const [trace, setTrace] = useState<{ id: string; trace: MemoryTrace | null } | null>(null);
  const id = claimId(f);
  useEffect(() => {
    let live = true;
    void api.memoryTrace(f.key, f.scope).then(
      (t) => live && setTrace({ id, trace: t }),
      () => live && setTrace({ id, trace: null }),
    );
    return () => {
      live = false;
    };
  }, [id, f.key, f.scope]);
  const t = trace?.id === id ? trace.trace : undefined;
  if (t === undefined) {
    return (
      <PaneSection label="Where it came from">
        <Skeleton width="70%" height={12} />
      </PaneSection>
    );
  }
  const evidence = t?.evidence ?? [];
  const before = t?.before ?? [];
  const merges = (t?.revisions ?? []).filter((r) => r.action === "merge" && r.detail);
  const chat = (conversation: string | null): ReactElement | string => {
    if (!conversation) return "a chat";
    // An outside app's conversation is its own: there is no chat here to open.
    if (conversation.startsWith("caller:")) return "its own conversation";
    return (
      <a className="link" href={hrefFor({ name: "chats", id: conversation })}>
        {titles.get(conversation) ?? "a chat"}
      </a>
    );
  };
  return (
    <>
      <PaneSection label="Where it came from">
        <ul className="mem-trail">
          {evidence.length === 0 && (
            <li>
              <span>{whoWrote(f, titles)}</span>
              {f.createdAt ? (
                <span className="mem-trail-when">
                  <When at={f.createdAt} />
                </span>
              ) : null}
            </li>
          )}
          {evidence.slice(0, SOURCES_MOST).map((e) => (
            <li key={e.id} className={e.trust === "external" ? "is-outside" : undefined}>
              <span>
                {e.trust === "external" ? `${e.caller} sent it` : `${speaker(e.role)} said it`} in {chat(e.conversationId)}, <When at={e.ts} />
                {e.trust === "external" && (
                  <>
                    {" "}
                    <Pill tone="warn" title="Text from outside KOS: read it with care">
                      Outside text
                    </Pill>
                  </>
                )}
              </span>
              <q className="mem-trail-quote">{lineOf(e.text, 160)}</q>
            </li>
          ))}
          {evidence.length > SOURCES_MOST && <li className="ops-muted">and {evidence.length - SOURCES_MOST} more</li>}
        </ul>
      </PaneSection>
      {(before.length > 0 || merges.length > 0) && (
        <PaneSection label="Changes">
          <ul className="mem-trail">
            {before.map((was, i) => {
              const now = i === 0 ? f : before[i - 1]!;
              const diff = wordDiff(was.value, now.value);
              return (
                <li key={was.id ?? i}>
                  <span className="mem-diff">
                    <del>{lineOf(diff.was, 120)}</del> → {lineOf(diff.now, 120)}
                  </span>
                  <span className="mem-trail-when">
                    {whoWrote(now, titles)}
                    {now.createdAt ? (
                      <>
                        , <When at={now.createdAt} />
                      </>
                    ) : null}
                  </span>
                </li>
              );
            })}
            {merges.map((r) => (
              <li key={`merge-${r.at}`}>
                <span className="mem-diff">Took in {lineOf(r.detail!.replace(/^absorbed [^:]*: /, ""), 120)}</span>
                <span className="mem-trail-when">
                  <When at={r.at} />
                </span>
              </li>
            ))}
          </ul>
        </PaneSection>
      )}
    </>
  );
}

/** Who wrote a claim, as a sentence's subject: "You", a chat by its title, KOS. */
function whoWrote(f: Pick<FactRow, "trust" | "source">, titles: ReadonlyMap<string, string>): string {
  const from = fromWords(f, titles).replace(/^from /, "");
  return from === "you" ? "You said it" : `From ${from}`;
}
