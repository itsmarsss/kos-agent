import { useEffect, useState, type ReactElement } from "react";

import { errorWords } from "@kos/shared";
import { Field, Switch } from "@kos/kit";

import { api, type PostMark, type PostTemplate } from "./api.js";
import { ConfirmButton, FieldRow } from "./kit.js";

/** What the owner is typing: the stored template's fields, as text, and whether it trusts its rows. */
interface Draft {
  text: string;
  query: string;
  to: string;
  trustRows: boolean;
}

function draftOf(template: PostTemplate | null | undefined): Draft {
  return { text: template?.text ?? "", query: template?.query ?? "", to: template?.to ?? "", trustRows: template?.trustRows === true };
}

/** The draft as the host takes it, keeping the stored cap on each value. */
function templateOf(draft: Draft, stored: PostTemplate | null | undefined): PostTemplate {
  const { trustRows, ...words } = draft;
  return { ...words, ...(stored?.fieldMax ? { fieldMax: stored.fieldMax } : {}), ...(trustRows ? { trustRows: true } : {}) };
}

const TRUST_LABEL = "Posts without asking, even when its rows came from the web";

/**
 * A schedule's fixed post: words with {column} placeholders, the query over
 * its project's tables that fills them, and where it goes. Its runs send it
 * with notify({template: true}) without asking, even after reading what
 * guests wrote, because KOS fills it and escapes every value. Set here, by
 * the owner, apart from the job's Save: a chat cannot write it.
 */
export function CronPostTemplate({ jobId, stored, onSaved }: { jobId: number; stored: PostTemplate | null | undefined; onSaved?: (text: string) => void }): ReactElement {
  const [draft, setDraft] = useState<Draft>(draftOf(stored));
  const [preview, setPreview] = useState<{ text: string; to: string } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [kept, setKept] = useState<PostTemplate | null | undefined>(stored);
  const complete = Boolean(draft.text.trim() && draft.query.trim() && draft.to.trim());

  const show = (template?: PostTemplate): void => {
    void api.previewCronTemplate(jobId, template).then(
      (post) => {
        setPreview(post);
        setProblem(null);
      },
      (err: unknown) => {
        setPreview(null);
        setProblem(errorWords(err instanceof Error ? err.message : String(err)));
      },
    );
  };

  // The stored post, filled from the rows as they are now, when the sheet opens for a job.
  const hasStored = Boolean(stored);
  const [marks, setMarks] = useState<PostMark[]>([]);
  const readMarks = (): void => {
    void api.cronTemplateMarks(jobId).then(
      (r) => setMarks(r.marks),
      () => setMarks([]),
    );
  };
  useEffect(() => {
    if (!hasStored) return;
    show();
    readMarks();
  }, [jobId]);

  const clearMarks = (): void => {
    void api.clearCronTemplateMarks(jobId).then(
      (r) => {
        readMarks();
        onSaved?.(r.cleared ? `Cleared ${r.cleared}. Its posts of those rows stop asking.` : "There was nothing to clear.");
      },
      (err: unknown) => setProblem(errorWords(err instanceof Error ? err.message : String(err))),
    );
  };

  const keep = (template: PostTemplate | null): void => {
    setBusy(true);
    void api.setCronTemplate(jobId, template).then(
      (job) => {
        setKept(job.postTemplate);
        setDraft(draftOf(job.postTemplate));
        setProblem(null);
        if (job.postTemplate) show();
        else setPreview(null);
        onSaved?.(job.postTemplate ? "Fixed post saved." : "Fixed post removed.");
      },
      (err: unknown) => setProblem(errorWords(err instanceof Error ? err.message : String(err))),
    ).finally(() => setBusy(false));
  };

  const field = (key: Exclude<keyof Draft, "trustRows">) => (e: { target: { value: string } }) => setDraft({ ...draft, [key]: e.target.value });

  return (
    <section className="set-group cron-post" aria-label="Fixed post">
      <h3>Fixed post</h3>
      <p className="hint">
        Words its runs post with notify({"{"}template: true{"}"}), filled by KOS from the first row of the query. Each value is escaped, so a name a
        guest typed can never become a link, a ping or a code block, and the post goes out without asking even after a run reads what guests wrote.
        Sent anywhere else, or with other words, it asks as before.
      </p>
      <Field label="Words" hint="{column} stands for a value from the query's row.">
        <textarea className="kos-input" rows={4} value={draft.text} placeholder={"**Daily {day}**\n{title} · {difficulty}\n{url}"} onChange={field("text")} />
      </Field>
      <Field label="Filled from" hint="One SELECT over this schedule's project tables.">
        <textarea className="kos-input kos-mono" rows={3} value={draft.query} spellCheck={false} placeholder="SELECT day, title FROM project_posts WHERE day = date('now')" onChange={field("query")} />
      </Field>
      <Field label="Posts to" hint="As notify takes it, such as discord:channel:<id>.">
        <input className="kos-input kos-mono" value={draft.to} spellCheck={false} placeholder="discord:channel:<id>" onChange={field("to")} />
      </Field>
      <FieldRow
        label={TRUST_LABEL}
        hint="Off, a post of a row a run wrote after reading a page or a guest's words asks you first. On, it goes: its words, where it goes and the escaping of every value stay fixed, its links draw no preview, and each such post is in the audit log. A tampered page could still put a wrong title or link in it."
      >
        <Switch label={TRUST_LABEL} on={draft.trustRows} onChange={(on) => setDraft({ ...draft, trustRows: on })} />
      </FieldRow>
      {preview && (
        <div className="cron-post-preview">
          <p className="hint">As it would go now, to {preview.to}:</p>
          <pre>{preview.text}</pre>
        </div>
      )}
      {problem && (
        <p className="ops-alert ops-alert--err" role="alert">
          {problem}
        </p>
      )}
      <div className="cron-extra">
        <button type="button" className="btn btn--sm" disabled={!complete || busy} onClick={() => show(templateOf(draft, kept))}>
          Preview
        </button>
        <button type="button" className="btn btn--sm btn--primary" disabled={!complete || busy} onClick={() => keep(templateOf(draft, kept))}>
          Save fixed post
        </button>
        {kept && <ConfirmButton label="Remove" className="btn btn--sm" text="Remove this schedule's fixed post? Its runs ask before posting again." onConfirm={() => keep(null)} />}
      </div>
      {kept && marks.length > 0 && (
        <Field
          group
          label="Rows a run wrote"
          hint="Written by a run after it read text you did not write. A post of one of these asks first. Clear them once you have looked; a later edit of the row by you or a clean run clears it too."
        >
          <ul className="cron-post-marks">
            {marks.map((m) => (
              <li key={`${m.table}:${m.rowid}`}>
                <span className="kos-mono">{m.rowid === "*" ? `${m.table}, every row` : `${m.table} row ${m.rowid}`}</span>
                {m.rowid !== "*" && <span className="hint">{m.shows}</span>}
              </li>
            ))}
          </ul>
          <ConfirmButton label="Clear model-written marks" className="btn btn--sm" text="Clear these marks? Posts of these rows stop asking." onConfirm={clearMarks} />
        </Field>
      )}
    </section>
  );
}
