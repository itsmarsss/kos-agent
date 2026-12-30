import { useEffect, useState, type ReactElement } from "react";
import { Face, Field, ValueRows, type ValueRowSpec } from "@kos/kit";
import { checkName, momentWords, slugWords } from "@kos/shared";

import { api, fieldErrorOf, type AgentDraft, type AgentInfo, type FaceLook } from "./api.js";
import { DraftDrawer, useOpening, type SheetAction } from "./DraftDrawer.js";
import { FaceEditor } from "./FaceEditor.js";
import { cronProblem, scheduleWords } from "./schedule.js";
import { SchedulePicker } from "./SchedulePicker.js";
import { Select } from "./Select.js";
import { familiesOf, groupsOf, scopeWords, ToolPicker, useTools } from "./ToolPicker.js";
import { isCoarse } from "./touch.js";

/**
 * A blob's file as rows (docs/components.md, Rows first): what it is for,
 * its brief, what it may reach and when it runs, each opened by a press.
 * A new one is asked for its name, what it is for and its brief; the rest
 * stands as it is until pressed.
 */

/** "price-watch" as a title: "Price watch". */
export function titleOf(name: string): string {
  return slugWords(name);
}

interface Draft {
  name: string;
  description: string;
  brief: string;
  tools: string[] | null;
  memory: "own" | "shared";
  task: "reasoning" | "cheap";
  schedule: string;
  prompt: string;
  /** Whether each run's answer is sent to the owner, or only what the brief says. */
  report: "always" | "brief";
  face: FaceLook;
  /** Whose it is: carried along, so an edit does not hand a project's blob to the root. */
  project?: string;
}
type Part = Exclude<keyof Draft, "project">;

const PART_WORDS: Record<Part, string> = { name: "Name", description: "What it is for", brief: "Brief", tools: "Tools", schedule: "When", prompt: "On each run", report: "After each run", task: "Model", memory: "Memory", face: "Looks" };

const BLANK: Draft = { name: "", description: "", brief: "", tools: null, memory: "own", task: "reasoning", schedule: "", prompt: "", report: "brief", face: {} };
/** The longest name a blob takes: it names its folder and its thread. */
const BLOB_NAME_MAX = 64;

function toDraft(a: AgentInfo): Draft {
  return {
    name: a.name,
    description: a.description,
    brief: a.brief,
    tools: a.tools ?? null,
    memory: a.memory,
    ...(a.project ? { project: a.project } : {}),
    task: a.task ?? "reasoning",
    schedule: a.schedule ?? "",
    prompt: a.prompt ?? "",
    report: a.report ?? "brief",
    face: a.face ?? {},
  };
}

function fromDraft(d: Draft): AgentDraft {
  return {
    name: d.name.trim().toLowerCase(),
    description: d.description.trim(),
    brief: d.brief.trim(),
    memory: d.memory,
    task: d.task,
    // An empty list is None, null Everything: said each time, never left out.
    tools: d.tools,
    ...(d.project ? { project: d.project } : {}),
    ...(d.schedule.trim() ? { schedule: d.schedule.trim() } : {}),
    ...(d.prompt.trim() ? { prompt: d.prompt.trim() } : {}),
    ...(d.report === "always" ? { report: "always" as const } : {}),
    ...(Object.keys(d.face).length ? { face: d.face } : {}),
    ...(d.project ? { project: d.project } : {}),
  };
}

/** A part as it is compared: words trimmed, a list or a look whatever the order it was set in. */
const settled = (value: Draft[Part]): string => JSON.stringify(typeof value === "string" ? value.trim() : Array.isArray(value) ? [...value].sort() : value && typeof value === "object" ? Object.entries(value).sort() : value);
const differs = (a: Draft, b: Draft, part: Part): boolean => settled(a[part]) !== settled(b[part]);

export interface BlobSheetProps {
  /** The blob as it is now; none, the sheet is shut. */
  agent: AgentInfo | null | undefined;
  /** What else can be done with it: its ⋯. Asked of the one drawn, so it is there while the sheet goes. */
  actions: (agent: AgentInfo) => readonly SheetAction[];
  onSaved: (agent: AgentInfo) => void;
  onClose: () => void;
}

/** A blob opened: its rows, each changed in place, and one Save. */
export function BlobSheet({ agent, ...rest }: BlobSheetProps): ReactElement | null {
  const { thing, open, opening } = useOpening(agent, agent?.name);
  return thing && <EditBlob key={opening} open={open} agent={thing} {...rest} />;
}

export interface NewBlobSheetProps {
  open: boolean;
  onMade: (agent: AgentInfo) => void;
  onClose: () => void;
}

/** A new blob, opened by its address (#/blobs/new). */
export function NewBlobSheet({ open: wanted, ...rest }: NewBlobSheetProps): ReactElement | null {
  const { thing, open, opening, again } = useOpening(wanted ? BLANK : null, wanted ? "new" : undefined);
  return thing && <NewBlob key={opening} open={open} again={again} {...rest} />;
}

/** "On, next Mon 9:00 AM", "Off", "Only when asked". */
function whenLine(a: AgentInfo): string {
  if (!a.job) return "Only when asked";
  if (!a.job.enabled) return "Off";
  return a.job.nextRunAt ? `On, next ${momentWords(a.job.nextRunAt)}` : "On";
}

function EditBlob({ open, agent, actions, onSaved, onClose }: Omit<BlobSheetProps, "agent"> & { agent: AgentInfo; open: boolean }): ReactElement {
  /** As it was when the sheet opened: what the owner's changes are changes from. */
  const [opened] = useState(() => toDraft(agent));
  /** Only what the owner set; every other part shows the blob as it is now. */
  const [edits, setEdits] = useState<Partial<Draft>>({});
  const live = toDraft(agent);
  const draft = { ...live, ...edits };
  const touched = (Object.keys(PART_WORDS) as Part[]).filter((part) => edits[part] !== undefined && differs(draft, live, part));
  const sheet = useBlobDraft(draft, (next) => setEdits((was) => ({ ...was, ...next })), new Set(touched), false);
  return (
    <DraftDrawer
      open={open}
      title={titleOf(agent.name)}
      subtitle={whenLine(agent)}
      lead={<Face seed={agent.name} look={draft.face} size={36} label="" />}
      actions={actions(agent)}
      changed={touched.map((part) => PART_WORDS[part])}
      elsewhere={touched.filter((part) => differs(live, opened, part)).map((part) => PART_WORDS[part])}
      verbs={null}
      saving={sheet.saving}
      ready={sheet.held === null}
      {...(sheet.held ? { held: sheet.held } : {})}
      refused={Object.values(sheet.refused)[0] ?? null}
      error={sheet.error}
      onSave={() => sheet.save(onSaved)}
      onClose={onClose}
    >
      {sheet.rows}
    </DraftDrawer>
  );
}

function NewBlob({ open, again, onMade, onClose }: NewBlobSheetProps & { again: () => void }): ReactElement {
  const [draft, setDraft] = useState<Draft>(BLANK);
  const [made, setMade] = useState<AgentInfo | null>(null);
  /** The names already in use, so a new one is told it is taken before it is sent. */
  const [taken, setTaken] = useState<readonly string[]>([]);
  useEffect(() => {
    void api.agents().then((r) => setTaken([...r.agents.map((a) => a.name), ...r.invalid.map((i) => i.name)])).catch(() => undefined);
  }, []);
  const set = (next: Partial<Draft>): void => setDraft((was) => ({ ...was, ...next }));
  const sheet = useBlobDraft(draft, set, new Set(), true);
  // The one name check the server makes; nothing is said of an empty name.
  const name = draft.name.trim().toLowerCase();
  const nameError = (name !== "" ? checkName(name, { noun: "blob", plain: true, max: BLOB_NAME_MAX, taken })?.message : undefined) ?? sheet.refused.name;
  const filled = name !== "" && draft.description.trim() !== "" && draft.brief.trim() !== "";
  return (
    <DraftDrawer
      open={open}
      title="New blob"
      lead={<Face seed={draft.name || "new"} look={draft.face} size={36} label="" />}
      changed={(Object.keys(PART_WORDS) as Part[]).filter((part) => differs(draft, BLANK, part)).map((part) => PART_WORDS[part])}
      isNew
      saving={sheet.saving}
      ready={filled && !nameError && sheet.held === null}
      {...(filled && sheet.held ? { held: sheet.held } : {})}
      refused={Object.values(sheet.refused)[0] ?? null}
      error={sheet.error}
      onSave={() => sheet.save(setMade)}
      byAddress={again}
      after={made && (() => onMade(made))}
      onClose={onClose}
    >
      <div className="draft-new">
        <Field label="Name" required {...(nameError ? { error: nameError } : { hint: "Letters, digits, dashes; can't change later." })}>
          <input className="kos-input" value={draft.name} placeholder="price-watch" autoFocus={!isCoarse()} maxLength={BLOB_NAME_MAX + 16} onChange={(e) => sheet.set({ name: e.target.value })} />
        </Field>
        <Field label="What it is for" required>
          <input className="kos-input" value={draft.description} placeholder="Watches one listing and says when it drops" onChange={(e) => set({ description: e.target.value })} />
        </Field>
        <Field label="Brief" required>
          <textarea className="kos-input" rows={6} value={draft.brief} placeholder="You watch one listing for the owner…" onChange={(e) => set({ brief: e.target.value })} />
        </Field>
      </div>
      {sheet.rows}
    </DraftDrawer>
  );
}

interface BlobDraft {
  rows: ReactElement;
  /** Changes some parts, and takes back what was said of them. */
  set: (next: Partial<Draft>) => void;
  /** Sends the whole draft; a refusal is said by the field or the row it is about, or over the buttons. */
  save: (done: (agent: AgentInfo) => void) => void;
  saving: boolean;
  /** Why it cannot be sent yet. */
  held: string | null;
  refused: Partial<Record<Part, string>>;
  error: string | null;
}

/** What an edit and a new blob share: the rows, what holds a save, and the save. */
function useBlobDraft(draft: Draft, change: (next: Partial<Draft>) => void, changed: ReadonlySet<Part>, isNew: boolean): BlobDraft {
  const [row, setRow] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [refused, setRefused] = useState<Partial<Record<Part, string>>>({});
  const read = useTools();
  const set = (next: Partial<Draft>): void => {
    setRefused((was) => Object.fromEntries(Object.entries(was).filter(([part]) => !(part in next))));
    change(next);
  };
  const save = (done: (agent: AgentInfo) => void): void => {
    setSaving(true);
    setError(null);
    api
      .saveAgent(fromDraft(draft), { create: isNew })
      .then((r) => done(r.agent))
      .catch((err: unknown) => {
        const at = (["name", "schedule"] as const).find((part) => fieldErrorOf(err, part) !== null);
        if (!at) return setError(err instanceof Error ? err.message : String(err));
        setRefused({ [at]: fieldErrorOf(err, at)! });
      })
      .finally(() => setSaving(false));
  };

  const scheduled = draft.schedule.trim() !== "";
  const said = (part: "description" | "brief"): boolean => isNew || draft[part].trim() !== "";
  const held = !said("description")
    ? "Say what it is for."
    : !said("brief")
      ? "Give it a brief."
      : scheduled && cronProblem(draft.schedule)
        ? "Fix when it runs."
        : scheduled && !draft.prompt.trim()
          ? "On each run is empty."
          : null;

  const rowOf = (id: Part, spec: Omit<ValueRowSpec, "id" | "label" | "changed">): ValueRowSpec => ({ id, label: PART_WORDS[id], changed: changed.has(id), problem: refused[id] ?? null, ...spec });
  const words = (id: "description" | "brief" | "prompt", rows: number, placeholder?: string): ValueRowSpec =>
    rowOf(id, {
      value: draft[id].trim() || "Nothing yet",
      unset: draft[id].trim() === "",
      types: true,
      editor: <textarea className="kos-input" aria-label={PART_WORDS[id]} rows={rows} value={draft[id]} placeholder={placeholder} onChange={(e) => set({ [id]: e.target.value })} />,
    });
  const pick = <T extends string>(id: "report" | "task" | "memory", value: T, options: { value: T; label: string; hint?: string }[], rare = false): ValueRowSpec =>
    rowOf(id, { rare, control: <Select label={PART_WORDS[id]} value={value} options={options} onChange={(next) => set({ [id]: next })} /> });
  const groups = draft.tools ? groupsOf(draft.tools).map((g) => g.name) : [];
  const looks = Object.keys(draft.face).length > 0;
  const rows = [
    ...(isNew ? [] : [words("description", 2), words("brief", 10)]),
    rowOf("tools", {
      value: read.tools || !draft.tools?.length ? scopeWords(draft.tools, read.tools ? familiesOf(read.tools) : []) : `${groups.length} ${groups.length === 1 ? "group" : "groups"}`,
      ...(groups.length ? { detail: groups.map((g, i) => (i === 0 ? g : g.charAt(0).toLowerCase() + g.slice(1))).join(", ") } : {}),
      editor: <ToolPicker read={read} allow={draft.tools} onChange={(tools) => set({ tools })} />,
    }),
    rowOf("schedule", { value: scheduled ? scheduleWords(draft.schedule) : "Only when asked", unset: !scheduled, editor: <SchedulePicker value={draft.schedule} allowNone onChange={(schedule) => set({ schedule })} /> }),
    ...(scheduled
      ? [
          words("prompt", 4, "Look at the listing and compare with what you remember."),
          pick("report", draft.report, [
            { value: "brief", label: "As the brief says" },
            { value: "always", label: "Always tell me" },
          ]),
        ]
      : []),
    pick(
      "task",
      draft.task,
      [
        { value: "reasoning", label: "The model for thinking" },
        { value: "cheap", label: "The cheap model" },
      ],
      isNew,
    ),
    pick(
      "memory",
      draft.memory,
      [
        { value: "own", label: "Its own", hint: "Reads KOS's memory too" },
        { value: "shared", label: "Shared", hint: "Other chats read it" },
      ],
      draft.memory === "own",
    ),
    rowOf("face", { value: looks ? "Set by hand" : "From the name", unset: !looks, rare: !looks, editor: <FaceEditor seed={draft.name || "new"} value={draft.face} onChange={(face) => set({ face })} preview={false} /> }),
  ];
  return { rows: <ValueRows rows={rows} open={row} onOpen={setRow} />, set, save, saving, held, refused, error };
}
