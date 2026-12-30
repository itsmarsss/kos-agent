import { Chips, Field, StatusPill, Switch, toast, ValueRows, When, type ValueRowSpec } from "@kos/kit";
import { checkName, errorWords, stateOfRun, SYSTEM_SCHEDULE_ABOUT, toolWords } from "@kos/shared";
import { useEffect, useState, type ReactElement, type ReactNode } from "react";

import { api, fieldErrorOf, type CronJob, type SkillInfo } from "./api.js";
import { scriptIn, withScript } from "./cronscript.js";
import { DraftDrawer, useOpening, type SheetAction } from "./DraftDrawer.js";
import { FixedPost, NO_POST, postDraftOf, postState, templateOf, type PostDraft } from "./FixedPost.js";
import { checkedWords } from "./runview.js";
import { cronProblem, describeCron, scheduleWords } from "./schedule.js";
import { SchedulePicker } from "./SchedulePicker.js";
import { JobRuns, runWhy } from "./scheduleruns.js";
import { TEMPLATES } from "./scheduletemplates.js";
import { jobTitle, nextRunWords } from "./schedulewords.js";
import { Select } from "./Select.js";
import { isCoarse } from "./touch.js";

/**
 * A schedule as rows (docs/components.md, Rows first): how its last run
 * went, what it does and when, each opened by a press, one Save under them.
 * A new one is asked for its name and what to do.
 *
 * A schedule is the one thing that runs while nobody is watching, so what
 * will happen can be read here and changed by hand. The owner's edits skip
 * the approval queue: that is for what the agent proposes.
 */

interface Draft {
  name: string;
  schedule: string;
  type: "self_prompt" | "actions";
  prompt: string;
  /** The fixed steps, as the text they are typed as. */
  actions: string;
  task: "reasoning" | "cheap";
  project: string;
  /** The script that checks first; "" for none. */
  check: string;
  post: PostDraft;
}
/** What a row changes, and is named by where a change is said. */
type Part = "name" | "what" | "schedule" | "check" | "task" | "project" | "post";

const PART_WORDS: Record<Part, string> = { name: "Name", what: "What to do", schedule: "When", check: "Check first", task: "Model", project: "Project", post: "Fixed post" };
const PARTS = Object.keys(PART_WORDS) as Part[];

const steps = (actions: unknown): string => JSON.stringify(actions, null, 2);
const blank = (project: string): Draft => ({ name: "", schedule: "0 9 * * *", type: "self_prompt", prompt: "", actions: steps([{ tool: "notify", args: { text: "" } }]), task: "reasoning", project, check: "", post: NO_POST });

function toDraft(job: CronJob): Draft {
  return {
    name: job.name,
    schedule: job.schedule,
    type: job.type === "actions" ? "actions" : "self_prompt",
    prompt: job.prompt ?? "",
    actions: job.actions ? steps(job.actions) : blank("").actions,
    task: job.task === "cheap" ? "cheap" : "reasoning",
    project: job.projectSlug ?? "",
    check: job.check ?? "",
    post: postDraftOf(job.postTemplate),
  };
}

/** A part as it is compared: of what it does, only what its kind uses. */
function settled(d: Draft, part: Part): string {
  if (part === "what") return `${d.type} ${(d.type === "actions" ? d.actions : d.prompt).trim()}`;
  if (part === "post") return postState(d.post) === "none" ? "" : JSON.stringify([d.post.text, d.post.query, d.post.to, d.post.trustRows]);
  return d[part].trim();
}
const differs = (a: Draft, b: Draft, part: Part): boolean => settled(a, part) !== settled(b, part);

/** What goes with a job's own save; its check and its fixed post have a call each. */
const OWN: readonly Part[] = ["name", "what", "schedule", "task", "project"];
/** What a schedule of fixed steps has no row for. */
const ASK_ONLY: readonly Part[] = ["check", "task"];
const FIELDS: Record<Part, readonly (keyof Draft)[]> = { name: ["name"], what: ["type", "prompt", "actions"], schedule: ["schedule"], check: ["check"], task: ["task"], project: ["project"], post: ["post"] };

const bodyOf = (d: Draft, system: boolean): Record<string, unknown> => ({
  name: d.name.trim(),
  schedule: d.schedule,
  type: d.type,
  ...(d.type === "actions" ? { actions: JSON.parse(d.actions) as unknown } : { prompt: d.prompt, task: d.task }),
  // Left out rather than sent empty: the route reads a missing one as "no project", which is also how a job goes back to the root.
  ...(d.project && !system ? { projectSlug: d.project } : {}),
});

const readsAsSteps = (text: string): boolean => {
  try {
    return Array.isArray(JSON.parse(text));
  } catch {
    return false;
  }
};

/** Why it cannot be saved yet, beside the button. */
function heldBy(d: Draft): string | null {
  if (cronProblem(d.schedule)) return "Fix when it runs.";
  if (d.type === "self_prompt" && !d.prompt.trim()) return "Say what to do.";
  if (d.type === "actions" && !readsAsSteps(d.actions)) return "The steps are not valid JSON.";
  if (postState(d.post) === "part") return "Finish the fixed post, or clear it.";
  return null;
}

const wordsOf = (err: unknown): string => errorWords(err instanceof Error ? err.message : String(err));

/** The schedule a sheet is open on: one there is, or a new one, in a project's name where it was asked for there. */
export interface OpenSchedule {
  job?: CronJob;
  projectSlug?: string;
  /** Opened by its address, which its shutting goes back from. */
  fromRoute?: boolean;
}

export interface ScheduleSheetProps {
  /** None, the sheet is shut. */
  editing: OpenSchedule | null;
  /** The projects a job can belong to. */
  projects: readonly { slug: string; name: string }[];
  /** The other schedules' names, so a taken one is said as it is typed. */
  taken: readonly string[];
  /** Whether the host takes inbound hooks, so the job's address can be copied. */
  hooks: boolean;
  /** Its run by hand is on its way. */
  running: boolean;
  onClose: () => void;
  /** Something of it changed: read again, and drawn once that is done. */
  onChanged: () => Promise<unknown>;
  onRunNow: (job: CronJob) => void;
  onToggle: (job: CronJob, enabled: boolean) => Promise<unknown>;
  /** Removes it, and says whether it went. */
  onDelete: (job: CronJob) => Promise<boolean>;
  onOpenChat: (conversationId: string) => void;
}

export function ScheduleSheet({ editing, ...rest }: ScheduleSheetProps): ReactElement | null {
  const { thing, open, opening, again } = useOpening(editing, editing ? String(editing.job?.id ?? "new") : undefined);
  if (!thing) return null;
  return thing.job ? <EditSchedule key={opening} open={open} job={thing.job} {...(thing.fromRoute ? { byAddress: again } : {})} {...rest} /> : <NewSchedule key={opening} open={open} project={thing.projectSlug ?? ""} {...rest} />;
}

/** The scripts a job may run without asking: promoted and on. None known until they are read. */
function useScripts(): SkillInfo[] | undefined {
  const [found, setFound] = useState<SkillInfo[]>();
  useEffect(() => {
    let gone = false;
    void api.skills().then(
      (r) => {
        if (!gone) setFound(r.skills.filter((s) => s.kind === "script" && s.promoted === true && s.enabled));
      },
      () => undefined,
    );
    return () => {
      gone = true;
    };
  }, []);
  return found;
}

const CHANNEL = "discord:channel:";
/** Where a post goes as a list says a place: "#puzzle-club" once the server's channels are read, and until then as it is stored. */
function usePlaceWords(to: string): string {
  const [names, setNames] = useState<ReadonlyMap<string, string>>(new Map());
  const channel = to.startsWith(CHANNEL);
  useEffect(() => {
    if (!channel) return undefined;
    let gone = false;
    void api.discordChannels().then(
      (r) => {
        if (!gone) setNames(new Map(r.channels.map((c) => [c.id, c.name])));
      },
      () => undefined,
    );
    return () => {
      gone = true;
    };
  }, [channel]);
  const name = channel ? names.get(to.slice(CHANNEL.length)) : undefined;
  return name ? `#${name}` : to;
}

/** The steps in a few words: "Run the script board, send a message". */
function stepWords(text: string): string {
  try {
    const list = JSON.parse(text) as { tool?: unknown; args?: unknown }[];
    const words = list.flatMap((a) => (typeof a.tool === "string" ? [toolWords(a.tool, a.args)] : []));
    return words.length > 0 ? words.join(", ") : "Nothing yet";
  } catch {
    return "Not valid JSON";
  }
}

interface RowsOf {
  draft: Draft;
  set: (next: Partial<Draft>) => void;
  changed: ReadonlySet<Part>;
  problems: Partial<Record<Part, string>>;
  scripts: SkillInfo[] | undefined;
  projects: ScheduleSheetProps["projects"];
  /** The job as it is kept; none for a new one. */
  job?: CronJob;
}

type RowOf = (id: Part, spec: Omit<ValueRowSpec, "id" | "label" | "changed">) => ValueRowSpec;
const rowsFrom =
  ({ changed, problems }: Pick<RowsOf, "changed" | "problems">): RowOf =>
  (id, spec) => ({ id, label: PART_WORDS[id], changed: changed.has(id), problem: problems[id] ?? null, ...spec });

function Prompt({ draft, set }: Pick<RowsOf, "draft" | "set">): ReactElement {
  return <textarea className="kos-input" aria-label={PART_WORDS.what} rows={5} value={draft.prompt} placeholder="Look at this week's expenses and message me anything unusual." onChange={(e) => set({ prompt: e.target.value })} />;
}

/** Fixed steps: the promoted script they run, picked, and the calls as they are. */
function Steps({ draft, set, scripts = [] }: Pick<RowsOf, "draft" | "set" | "scripts">): ReactElement {
  const script = scriptIn(draft.actions);
  return (
    <>
      {scripts.length > 0 && (
        <Field label="Script">
          <Select label="Script to run" value={scripts.some((s) => s.name === script) ? script : ""} options={[{ value: "", label: "None" }, ...scripts.map((s) => ({ value: s.name, label: s.name, hint: s.description }))]} onChange={(name) => set({ actions: withScript(draft.actions, name) })} />
        </Field>
      )}
      <Field label="Steps" hint="A command asks the first time; Always on that ask stops it asking.">
        <textarea className="kos-input kos-mono" rows={7} value={draft.actions} spellCheck={false} onChange={(e) => set({ actions: e.target.value })} />
      </Field>
    </>
  );
}

/** The rows one there is and a new one share: when it runs, what checks first, its model and its project. */
function commonRows(of: RowsOf, system: boolean): ValueRowSpec[] {
  const { draft, set, scripts, projects, job } = of;
  const row = rowsFrom(of);
  const asks = draft.type === "self_prompt";
  const usable = scripts?.some((s) => s.name === draft.check) === true;
  const checked = job && draft.check === (job.check ?? "") ? checkedWords(job) : null;
  const missing = draft.check !== "" && scripts !== undefined && !usable;
  return [
    row("schedule", { value: scheduleWords(draft.schedule), editor: <SchedulePicker value={draft.schedule} onChange={(schedule) => set({ schedule })} /> }),
    ...(asks && (draft.check !== "" || (scripts?.length ?? 0) > 0)
      ? [
          row("check", {
            rare: draft.check === "",
            unset: draft.check === "",
            ...(missing ? { detail: "Not usable" } : checked ? { detail: checked } : {}),
            control: (
              <Select
                label={PART_WORDS.check}
                value={draft.check}
                options={[
                  { value: "", label: "None" },
                  ...(scripts ?? []).map((s) => ({ value: s.name, label: s.name, hint: s.description })),
                  ...(draft.check && !usable ? [{ value: draft.check, label: draft.check, ...(missing ? { hint: "not usable" } : {}) }] : []),
                ]}
                onChange={(check) => set({ check })}
              />
            ),
          }),
        ]
      : []),
    ...(asks
      ? [
          row("task", {
            rare: !job,
            control: (
              <Select
                label={PART_WORDS.task}
                value={draft.task}
                options={[
                  { value: "reasoning", label: "The model for thinking" },
                  { value: "cheap", label: "The cheap model" },
                ]}
                onChange={(task) => set({ task: task === "cheap" ? "cheap" : "reasoning" })}
              />
            ),
          }),
        ]
      : []),
    ...(system
      ? []
      : [
          row("project", {
            ...(job?.query && draft.project !== (job.projectSlug ?? "") ? { note: "Its query may name the old project's tables." } : {}),
            rare: draft.project === "",
            unset: draft.project === "",
            control: (
              <Select
                label={PART_WORDS.project}
                value={draft.project}
                options={[
                  { value: "", label: "None" },
                  ...projects.map((p) => ({ value: p.slug, label: p.name })),
                  // One archived or gone keeps its job, and is named by its slug.
                  ...(draft.project && !projects.some((p) => p.slug === draft.project) ? [{ value: draft.project, label: draft.project }] : []),
                ]}
                onChange={(project) => set({ project })}
              />
            ),
          }),
        ]),
  ];
}

/** "On, next at 6:00 PM", "Off". */
function stateLine(job: CronJob): string {
  if (!job.enabled) return "Off";
  if (!job.nextRunAt) return "On";
  const next = nextRunWords(job.nextRunAt);
  return `On, ${next.charAt(0).toLowerCase()}${next.slice(1)}`;
}

/** Its last run in its row, the reason in red under one that failed; opened, those before it. */
function lastRunRow(job: CronJob, running: boolean, onOpenChat: ScheduleSheetProps["onOpenChat"]): ValueRowSpec {
  const last = job.lastRuns?.[0];
  const state = running ? "running" : last && stateOfRun(last.status, last.error);
  const why = last && !running ? runWhy(last) : null;
  let value: ReactNode = "Not run yet";
  if (state) {
    value = (
      <span className="cron-last">
        <StatusPill state={state} />
        {last && !running && <When at={last.startedAt} />}
      </span>
    );
  }
  return {
    id: "last",
    label: "Last run",
    value,
    unset: !state,
    ...(why ? { detail: state === "failed" ? <span className="cron-failed">{why}</span> : why } : {}),
    ...(last ? { editor: <JobRuns job={job} onOpenChat={onOpenChat} /> } : {}),
  };
}

type SheetProps<More> = Omit<ScheduleSheetProps, "editing"> & { open: boolean } & More;

function EditSchedule({ open, job, byAddress, projects, taken, hooks, running, onClose, onChanged, onRunNow, onToggle, onDelete, onOpenChat }: SheetProps<{ job: CronJob; byAddress?: () => void }>): ReactElement {
  // KOS's own is read, not changed: its brief is KOS's. A blob's is named by its blob.
  const system = job.name.startsWith("kos.");
  const named = !system && !job.name.startsWith("blob.");
  /** As it was when the sheet opened: what the owner's changes are changes from. */
  const [opened, setOpened] = useState(() => toDraft(job));
  /** Only what the owner set; every other part shows the schedule as it is now. */
  const [edits, setEdits] = useState<Partial<Draft>>({});
  const [row, setRow] = useState<string | null>(null);
  const [naming, setNaming] = useState(false);
  const [flipping, setFlipping] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [problems, setProblems] = useState<Partial<Record<Part, string>>>({});
  const [error, setError] = useState<string | null>(null);
  const scripts = useScripts();

  const live = toDraft(job);
  const draft = { ...live, ...edits };
  // Of what only Ask KOS has, nothing is sent while the steps are fixed: no row says it.
  const touched = PARTS.filter((part) => (draft.type === "self_prompt" || !ASK_ONLY.includes(part)) && FIELDS[part].some((f) => edits[f] !== undefined) && differs(draft, live, part));
  const set = (next: Partial<Draft>): void => {
    setEdits((was) => ({ ...was, ...next }));
    setProblems((was) => Object.fromEntries(Object.entries(was).filter(([part]) => !FIELDS[part as Part].some((f) => f in next))));
  };
  const postsTo = usePlaceWords(draft.post.to.trim());
  // An old name past today's rules holds no other row's save.
  const nameProblem = touched.includes("name") ? checkName(draft.name, { noun: "schedule", taken })?.message : undefined;
  const held = nameProblem ? "Fix its name." : heldBy(draft);

  /** Each part by its own call. One refused keeps its row as it was typed, and says why; what was taken before it is saved. */
  const save = async (): Promise<void> => {
    setSaving(true);
    setError(null);
    setProblems({});
    const kept: Part[] = [];
    let at: Part | undefined;
    try {
      const own = touched.filter((part) => OWN.includes(part));
      if (own.length > 0) await api.updateCron({ id: job.id, ...bodyOf(draft, system) });
      kept.push(...own);
      if (touched.includes("check")) {
        at = "check";
        await api.setCronCheck(job.id, draft.check || null);
        kept.push("check");
      }
      if (touched.includes("post")) {
        at = "post";
        await api.setCronTemplate(job.id, templateOf(draft.post, job.postTemplate));
      }
      toast.success(`Saved ${jobTitle(draft.name.trim())}`);
      setSaved(true);
      void onChanged();
    } catch (err) {
      if (kept.length > 0) {
        await onChanged();
        const done = new Set<string>(kept.flatMap((part) => FIELDS[part]));
        setOpened((was) => ({ ...was, ...Object.fromEntries([...done].map((field) => [field, draft[field as keyof Draft]])) }));
        setEdits((was) => Object.fromEntries(Object.entries(was).filter(([field]) => !done.has(field))));
      }
      const refused = at ?? (["name", "schedule"] as const).find((part) => fieldErrorOf(err, part) !== null);
      if (refused === "name") setNaming(true);
      if (refused) setProblems({ [refused]: wordsOf(err) });
      else setError(wordsOf(err));
    } finally {
      setSaving(false);
    }
  };

  const { conversationId } = job;
  const actions: SheetAction[] = [
    ...(named
      ? [
          {
            label: "Rename",
            act: () => {
              setNaming(true);
              setRow("name");
            },
          },
        ]
      : []),
    ...(conversationId ? [{ label: "Open its chat", leaves: true, act: () => onOpenChat(conversationId) }] : []),
    ...(hooks
      ? [
          {
            label: "Copy its hook address",
            act: () => {
              const address = `${window.location.origin}/api/hooks/${encodeURIComponent(job.name)}`;
              void navigator.clipboard.writeText(address).then(() => toast.success("Copied its hook address", { description: `POST ${address}` }), toast.error);
            },
          },
        ]
      : []),
    ...(system
      ? []
      : [
          {
            label: "Clear saved permissions",
            confirm: { text: `Clear every yes saved for “${jobTitle(job.name)}”? Its runs ask again.`, yes: "Clear" },
            act: () => void api.forgetCronPermissions(job.id).then((r) => toast.success(r.cleared ? `Cleared ${r.cleared}. Its runs ask again.` : "There was nothing saved."), toast.error),
          },
          { label: "Delete", danger: true, confirm: { text: `Delete “${jobTitle(job.name)}” and its runs?`, yes: "Delete" }, act: () => onDelete(job), gone: onClose },
        ]),
  ];

  const of: RowsOf = { draft, set, changed: new Set(touched), problems, scripts, projects, job };
  const partRow = rowsFrom(of);
  const fixed = draft.type === "actions";
  const posts = postState(draft.post) !== "none";
  const rows: ValueRowSpec[] = [
    ...(naming || edits.name !== undefined
      ? [partRow("name", { value: draft.name, types: true, problem: problems.name ?? nameProblem ?? null, editor: <input className="kos-input" aria-label={PART_WORDS.name} value={draft.name} onChange={(e) => set({ name: e.target.value })} /> })]
      : []),
    lastRunRow(job, running, onOpenChat),
    ...(system
      ? [{ id: "about", label: "What it does", value: SYSTEM_SCHEDULE_ABOUT[job.name] ?? "KOS's own upkeep" }, { id: "schedule", label: PART_WORDS.schedule, value: scheduleWords(job.schedule) }]
      : [
          partRow("what", {
            value: fixed ? stepWords(draft.actions) : draft.prompt.trim() || "Nothing yet",
            unset: !fixed && !draft.prompt.trim(),
            ...(fixed ? { detail: "Fixed steps" } : {}),
            types: !fixed,
            editor: (
              <>
                <Chips
                  small
                  label="How it runs"
                  options={[
                    ["self_prompt", "Ask KOS"],
                    ["actions", "Fixed steps", "No model"],
                  ]}
                  selected={draft.type}
                  onChoose={(type) => set({ type })}
                />
                {fixed ? <Steps draft={draft} set={set} scripts={scripts} /> : <Prompt draft={draft} set={set} />}
              </>
            ),
          }),
          ...commonRows(of, system),
          partRow("post", {
            rare: !posts,
            unset: !posts,
            value: posts ? draft.post.text.trim() || "No words yet" : "None",
            ...(posts && postsTo ? { detail: `To ${postsTo}${draft.post.trustRows ? ", never asks" : ""}` } : {}),
            types: true,
            editor: <FixedPost jobId={job.id} stored={job.postTemplate} draft={draft.post} onChange={(post) => set({ post })} />,
          }),
        ]),
  ];

  return (
    <DraftDrawer
      open={open}
      title={jobTitle(job.name)}
      subtitle={stateLine(job)}
      actions={actions}
      changed={touched.map((part) => PART_WORDS[part])}
      elsewhere={touched.filter((part) => differs(live, opened, part)).map((part) => PART_WORDS[part])}
      verbs={
        <>
          <button
            type="button"
            className="btn"
            disabled={flipping}
            onClick={() => {
              setFlipping(true);
              void onToggle(job, !job.enabled).finally(() => setFlipping(false));
            }}
          >
            {job.enabled ? "Pause" : "Resume"}
          </button>
          <button type="button" className="btn" disabled={running} onClick={() => onRunNow(job)}>
            {running ? "Running…" : "Run now"}
          </button>
        </>
      }
      saving={saving}
      ready={held === null}
      {...(held ? { held } : {})}
      refused={Object.values(problems)[0] ?? null}
      error={error}
      onSave={() => void save()}
      after={saved ? onClose : null}
      byAddress={byAddress}
      onClose={onClose}
    >
      <ValueRows rows={rows} open={row} onOpen={setRow} />
    </DraftDrawer>
  );
}

function NewSchedule({ open, project, projects, taken, onClose, onChanged }: SheetProps<{ project: string }>): ReactElement {
  const [start] = useState(() => blank(project));
  const [draft, setDraft] = useState(start);
  const [from, setFrom] = useState("");
  const [row, setRow] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [made, setMade] = useState(false);
  const [problems, setProblems] = useState<Partial<Record<Part, string>>>({});
  const [error, setError] = useState<string | null>(null);
  const scripts = useScripts();
  const set = (next: Partial<Draft>): void => {
    setDraft((was) => ({ ...was, ...next }));
    setProblems((was) => Object.fromEntries(Object.entries(was).filter(([part]) => !FIELDS[part as Part].some((f) => f in next))));
  };
  const fixed = draft.type === "actions";
  const named = draft.name.trim() !== "";
  const nameProblem = problems.name ?? (named ? checkName(draft.name, { noun: "schedule", taken })?.message : undefined);
  const filled = named && (fixed || draft.prompt.trim() !== "");
  const held = heldBy(draft);

  const startFrom = (id: string): void => {
    setFrom(id);
    const t = TEMPLATES.find((x) => x.id === id);
    if (t) set({ name: t.name, schedule: t.schedule, ...(t.actions ? { type: "actions", actions: steps(t.actions) } : { type: "self_prompt", task: "reasoning", prompt: t.prompt ?? "" }) });
  };
  const save = async (): Promise<void> => {
    setSaving(true);
    setError(null);
    try {
      const job = await api.createCron(bodyOf(draft, false));
      const title = jobTitle(draft.name.trim());
      if (draft.check && !fixed) {
        // It is there now, without its check: said, as Create again would make a second.
        await api.setCronCheck(job.id, draft.check).then(
          () => toast.success(`Made ${title}`),
          (err: unknown) => toast.warning(`Made ${title}, without its check`, { description: wordsOf(err) }),
        );
      } else toast.success(`Made ${title}`);
      setMade(true);
      void onChanged();
    } catch (err) {
      const refused = (["name", "schedule"] as const).find((part) => fieldErrorOf(err, part) !== null);
      if (refused) setProblems({ [refused]: wordsOf(err) });
      else setError(wordsOf(err));
    } finally {
      setSaving(false);
    }
  };

  const rows: ValueRowSpec[] = [
    ...commonRows({ draft, set, changed: new Set(), problems, scripts, projects }, false),
    { id: "fixed", label: "Fixed steps", rare: true, toggle: <Switch label="Fixed steps" on={fixed} onChange={(on) => set({ type: on ? "actions" : "self_prompt" })} /> },
  ];
  return (
    <DraftDrawer
      open={open}
      title="New schedule"
      changed={PARTS.filter((part) => differs(draft, start, part)).map((part) => PART_WORDS[part])}
      isNew
      saving={saving}
      ready={filled && !nameProblem && held === null}
      {...(filled && held ? { held } : {})}
      refused={Object.values(problems)[0] ?? null}
      error={error}
      onSave={() => void save()}
      after={made ? onClose : null}
      onClose={onClose}
    >
      <ValueRows
        rows={[{ id: "from", label: "Start from", control: <Select label="Start from" value={from} options={[{ value: "", label: "Blank" }, ...TEMPLATES.map((t) => ({ value: t.id, label: t.label, hint: describeCron(t.schedule) ?? t.schedule }))]} onChange={startFrom} /> }]}
        open={null}
        onOpen={() => undefined}
      />
      <div className="draft-new">
        <Field label={PART_WORDS.name} required {...(nameProblem ? { error: nameProblem } : {})}>
          <input className="kos-input" value={draft.name} placeholder="Morning summary" autoFocus={!isCoarse()} onChange={(e) => set({ name: e.target.value })} />
        </Field>
        <Field label={PART_WORDS.what} required group>
          {fixed ? <Steps draft={draft} set={set} scripts={scripts} /> : <Prompt draft={draft} set={set} />}
        </Field>
      </div>
      <ValueRows rows={rows} open={row} onOpen={setRow} />
    </DraftDrawer>
  );
}
