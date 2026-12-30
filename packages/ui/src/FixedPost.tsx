import { errorWords } from "@kos/shared";
import { Field, Switch, toast } from "@kos/kit";
import { useEffect, useRef, useState, type ReactElement } from "react";

import { api, type PostMark, type PostTemplate } from "./api.js";
import { ConfirmButton } from "./kit.js";

/** What the owner is typing: a template's fields, as text, and whether it trusts its rows. */
export interface PostDraft {
  text: string;
  query: string;
  to: string;
  trustRows: boolean;
}

export const NO_POST: PostDraft = { text: "", query: "", to: "", trustRows: false };

export function postDraftOf(template: PostTemplate | null | undefined): PostDraft {
  return template ? { text: template.text, query: template.query, to: template.to, trustRows: template.trustRows === true } : NO_POST;
}

/** "none" with nothing in it, "part" with a field still to fill, "whole". */
export function postState(draft: PostDraft): "none" | "part" | "whole" {
  const filled = [draft.text, draft.query, draft.to].filter((words) => words.trim() !== "").length;
  return filled === 3 ? "whole" : filled === 0 ? "none" : "part";
}

/** The draft as the host takes it, keeping the stored cap on each value; null clears it. */
export function templateOf(draft: PostDraft, stored: PostTemplate | null | undefined): PostTemplate | null {
  if (postState(draft) === "none") return null;
  const { trustRows, ...words } = draft;
  return { ...words, ...(stored?.fieldMax ? { fieldMax: stored.fieldMax } : {}), ...(trustRows ? { trustRows: true } : {}) };
}

const TRUST_LABEL = "Posts without asking, even when its rows came from the web";

export interface FixedPostProps {
  jobId: number;
  stored: PostTemplate | null | undefined;
  draft: PostDraft;
  onChange: (draft: PostDraft) => void;
}

/**
 * A schedule's fixed post: words with {column} placeholders, the query over
 * its project's tables that fills them, and where it goes. Its runs send it
 * with notify({template: true}) without asking, even after reading what
 * guests wrote, because KOS fills it and escapes every value. Only the owner
 * sets it: a chat cannot write it.
 */
export function FixedPost({ jobId, stored, draft, onChange }: FixedPostProps): ReactElement {
  const [preview, setPreview] = useState<{ text: string; to: string } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [marks, setMarks] = useState<PostMark[]>([]);
  const failed = (err: unknown): void => setProblem(errorWords(err instanceof Error ? err.message : String(err)));

  /** Which words the answer on its way is about: typed on since, it is not shown. */
  const asked = useRef(0);
  const show = (template?: PostTemplate): void => {
    const mine = ++asked.current;
    void api.previewCronTemplate(jobId, template).then(
      (post) => {
        if (mine !== asked.current) return;
        setPreview(post);
        setProblem(null);
      },
      (err: unknown) => {
        if (mine !== asked.current) return;
        setPreview(null);
        failed(err);
      },
    );
  };
  const readMarks = (): void => {
    void api.cronTemplateMarks(jobId).then(
      (r) => setMarks(r.marks),
      () => setMarks([]),
    );
  };
  // The stored post, filled from the rows as they are now, as its row is first opened.
  useEffect(() => {
    if (!stored) return;
    show();
    readMarks();
  }, [jobId]);

  const set = (next: Partial<PostDraft>): void => {
    // What it would say was said of other words.
    asked.current += 1;
    setPreview(null);
    setProblem(null);
    onChange({ ...draft, ...next });
  };
  const state = postState(draft);
  return (
    <>
      <p className="hint cron-post-rule">Posts without asking, even after reading what guests wrote. Where others read, other words or another place ask first.</p>
      <Field label="Words">
        <textarea className="kos-input" rows={4} value={draft.text} placeholder={"**Daily {day}**\n{title} · {difficulty}\n{url}"} onChange={(e) => set({ text: e.target.value })} />
      </Field>
      <Field label="Filled from">
        <textarea className="kos-input kos-mono" rows={3} value={draft.query} spellCheck={false} placeholder="SELECT day, title FROM project_posts WHERE day = date('now')" onChange={(e) => set({ query: e.target.value })} />
      </Field>
      <Field label="Posts to">
        <input className="kos-input kos-mono" value={draft.to} spellCheck={false} placeholder="discord:channel:<id>" onChange={(e) => set({ to: e.target.value })} />
      </Field>
      <label className="post-trust">
        <span>{TRUST_LABEL}</span>
        <Switch label={TRUST_LABEL} on={draft.trustRows} onChange={(trustRows) => set({ trustRows })} />
      </label>
      {draft.trustRows && (
        <p className="value-row-note" role="note">
          A tampered page could put a wrong title or link in it.
        </p>
      )}
      {preview && (
        <div className="cron-post-preview">
          <p className="hint">As it would go now, to {preview.to}:</p>
          <pre>{preview.text}</pre>
        </div>
      )}
      {problem && (
        <p className="field-error" role="alert">
          {problem}
        </p>
      )}
      {state !== "none" && (
        <div className="cron-extra">
          <button type="button" className="btn btn--sm" disabled={state !== "whole"} onClick={() => show(templateOf(draft, stored)!)}>
            Preview
          </button>
          <button type="button" className="btn btn--sm" onClick={() => set(NO_POST)}>
            Clear
          </button>
        </div>
      )}
      {stored && marks.length > 0 && (
        <Field group label="Rows a run wrote" hint="Written after reading text you did not write: posting one asks first.">
          <ul className="cron-post-marks">
            {marks.map((m) => (
              <li key={`${m.table}:${m.rowid}`}>
                <span className="kos-mono">{m.rowid === "*" ? `${m.table}, every row` : `${m.table} row ${m.rowid}`}</span>
                {m.rowid !== "*" && <span className="hint">{m.shows}</span>}
              </li>
            ))}
          </ul>
          <ConfirmButton
            label="Clear model-written marks"
            className="btn btn--sm"
            text="Clear these marks? Posts of these rows stop asking."
            onConfirm={() =>
              void api.clearCronTemplateMarks(jobId).then((r) => {
                readMarks();
                toast.success(r.cleared ? `Cleared ${r.cleared}. Its posts of those rows stop asking.` : "There was nothing to clear.");
              }, failed)
            }
          />
        </Field>
      )}
    </>
  );
}
