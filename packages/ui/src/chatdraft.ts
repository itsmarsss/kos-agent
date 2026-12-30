import { ASK, AUTO_SESSIONS, liveMode, modeLabel, untilOf, type AutoSpan, type ChatMode, type ChatSettingsChange, type ModelPick } from "@kos/shared";

/**
 * A chat's configuration as one draft: its name, its brief, the tools it may
 * reach, its own model and its mode. Nothing is written until Save, which
 * sends only what changed, as one change the host makes whole or not at
 * all, over the version the draft was made over. The line beside Save says
 * what it changes and names each thing that lets the chat do more (a tool
 * family added, Auto set, lengthened or given sessions); such a save says
 * Allow. What the owner did not touch follows the chat as it changes
 * elsewhere; what they did stays theirs.
 */

/** How long Auto is set for in a draft: one of the spans, or the time it already has ("kept"). */
export type DraftSpan = AutoSpan["id"] | "kept";

export type DraftMode = { mode: "ask" } | { mode: "auto"; span: DraftSpan; until?: number; sessions: boolean };

export interface ConfigDraft {
  title: string;
  brief: string;
  /** null is the full toolkit; a list is an exact scope, empty included. */
  tools: string[] | null;
  model: ModelPick;
  mode: DraftMode;
}

export type ConfigPart = keyof ConfigDraft;

/** In the order the sheet shows them, and says them. */
export const CONFIG_PARTS: readonly ConfigPart[] = ["title", "model", "mode", "brief", "tools"];

/** What a chat has before anything is set on it; a name has no default. */
export const CONFIG_DEFAULTS: Omit<ConfigDraft, "title"> = { brief: "", tools: null, model: {}, mode: { mode: "ask" } };

export const PART_WORDS: Readonly<Record<ConfigPart, string>> = { title: "Name", brief: "Brief", tools: "Tools", model: "Model", mode: "Mode" };

function draftMode(mode: ChatMode | undefined, now: number): DraftMode {
  const live = liveMode(mode, now);
  if (live.mode !== "auto") return { mode: "ask" };
  const sessions = live.sessions === true;
  if (typeof live.until === "number") return { mode: "auto", span: "kept", until: live.until, sessions };
  return { mode: "auto", span: live.until === "task" ? "task" : "off", sessions };
}

/** What a draft is made from: a chat as the list has it, or its settings as the host answers them. */
export interface DraftSource {
  title: string;
  brief: string | null;
  toolAllow: string[] | null;
  modelPick?: ModelPick | null | undefined;
  mode?: ChatMode | undefined;
}

/** The chat as a draft, its mode as it stands at `now`. */
export function draftOf(chat: DraftSource, now: number): ConfigDraft {
  return { title: chat.title, brief: chat.brief ?? "", tools: chat.toolAllow, model: chat.modelPick ?? {}, mode: draftMode(chat.mode, now) };
}

/** The draft as it stands at `now`: time Auto was keeping that has since run out is Ask, as the chat's own is. */
export function settled(draft: ConfigDraft, now: number): ConfigDraft {
  const { mode } = draft;
  return mode.mode === "auto" && mode.span === "kept" && (mode.until ?? 0) <= now ? { ...draft, mode: { mode: "ask" } } : draft;
}

/** The mode a draft's would set at `now`. */
export function modeOf(mode: DraftMode, now: number): ChatMode {
  if (mode.mode === "ask") return ASK;
  const until = mode.span === "kept" ? mode.until : untilOf(mode.span, now);
  return { mode: "auto", ...(until !== undefined ? { until } : {}), ...(mode.sessions ? { sessions: true } : {}) };
}

const SPAN_WORDS: Readonly<Record<AutoSpan["id"], string>> = { off: "Auto · until off", task: "Auto · this task", "1h": "Auto · 1 hour", "8h": "Auto · 8 hours" };

/** A draft's mode with how long it lasts, always said: "Ask", "Auto · until off", "Auto · 1 hour" (from the save), "Auto · 45m" for time it already has. */
export function modeWords(mode: DraftMode, now: number): string {
  if (mode.mode === "ask") return "Ask";
  return mode.span === "kept" ? modeLabel(modeOf(mode, now), now) : SPAN_WORDS[mode.span];
}

type AutoMode = Extract<DraftMode, { mode: "auto" }>;

/** When a span that ends by the clock ends. */
const clockEnd = (mode: AutoMode, now: number): number => (mode.span === "kept" ? (mode.until ?? 0) : (untilOf(mode.span as "1h" | "8h", now) as number));

/**
 * Whether Auto as `next` may last longer than as `was`. Until off is longer
 * than anything, and nothing is longer than it. Two clock times are told
 * apart by when they end. This task against a clock time cannot be told: a
 * task may outlast the hour or end in a minute, so either way round it may
 * last longer, and is not counted as shorter.
 */
function lastsLonger(was: AutoMode, next: AutoMode, now: number): boolean {
  if (was.span === next.span && was.until === next.until) return false;
  if (was.span === "off") return false;
  if (next.span === "off") return true;
  if (was.span === "task" || next.span === "task") return true;
  return clockEnd(next, now) > clockEnd(was, now);
}

const sameList = (a: readonly string[] | null, b: readonly string[] | null): boolean => (a === null || b === null ? a === b : a.length === b.length && [...a].sort().join("\n") === [...b].sort().join("\n"));

const sameMode = (a: DraftMode, b: DraftMode): boolean => (a.mode === "ask" || b.mode === "ask" ? a.mode === b.mode : a.span === b.span && a.until === b.until && a.sessions === b.sessions);

/** Whether one part of two drafts is the same: a name and a brief by their words, a scope by its families in any order. */
export function samePart(part: ConfigPart, a: ConfigDraft, b: Pick<ConfigDraft, typeof part>): boolean {
  const other = b as ConfigDraft;
  if (part === "title") return a.title.trim() === other.title.trim();
  if (part === "brief") return a.brief.trim() === other.brief.trim();
  if (part === "tools") return sameList(a.tools, other.tools);
  if (part === "model") return a.model.model === other.model.model && a.model.effort === other.model.effort;
  return sameMode(a.mode, other.mode);
}

/** The parts of `draft` that differ from `base`: what a Save would write. */
export function changedParts(base: ConfigDraft, draft: ConfigDraft): ConfigPart[] {
  return CONFIG_PARTS.filter((p) => !samePart(p, draft, base));
}

/** The parts set on this chat, away from what every chat starts with. */
export function offDefault(draft: ConfigDraft): Exclude<ConfigPart, "title">[] {
  return CONFIG_PARTS.filter((p): p is Exclude<ConfigPart, "title"> => p !== "title" && !samePart(p, draft, CONFIG_DEFAULTS as ConfigDraft));
}

/** The draft with one part, or every part but the name, back on its default. */
export function resetParts(draft: ConfigDraft, part?: Exclude<ConfigPart, "title">): ConfigDraft {
  return part ? { ...draft, [part]: CONFIG_DEFAULTS[part] } : { ...CONFIG_DEFAULTS, title: draft.title };
}

/** How the parts that take naming are said: a scope against the toolkit, what a scope adds, a pick by its model's name. */
export interface ConfigSay {
  tools: (allow: string[] | null) => string;
  /** What `next` lets the chat reach that `base` did not, by group ("Run code") or family in a group already on ("danger in Run code"). */
  adds: (base: string[] | null, next: string[] | null) => string[];
  model: (pick: ModelPick) => string;
}

/**
 * Each thing a save would let the chat do that it may not now, in words:
 * tool groups or families added, Auto set, Auto that may last longer
 * (`lastsLonger`), sessions started too. None, and the save only narrows or
 * changes words: a clock time sooner than the one before, anything after
 * until off, sessions off, tools taken away, a name, a brief, a model. A
 * save with any says Allow.
 */
export function widenings(base: ConfigDraft, draft: ConfigDraft, say: Pick<ConfigSay, "adds">, now: number): string[] {
  const out: string[] = [];
  const more = draft.tools === null ? base.tools !== null : base.tools !== null && draft.tools.some((f) => !base.tools!.includes(f));
  if (more) {
    const named = say.adds(base.tools, draft.tools);
    // Named where the toolkit is read; widening all the same where it is not.
    const names = named.length ? named.join(", ") : "tools";
    // Everything is not a list of today's: a tool that comes later is in it too.
    out.push(`adds ${draft.tools === null ? `${names} and ${LATER}` : names}`);
  }
  if (draft.mode.mode === "auto") {
    if (base.mode.mode === "ask") out.push("goes ahead without asking");
    else if (lastsLonger(base.mode, draft.mode, now)) out.push("Auto may last longer");
    if (draft.mode.sessions && !(base.mode.mode === "auto" && base.mode.sessions)) out.push(AUTO_SESSIONS.label);
  }
  return out;
}

const LATER = "what is added later";

/** Whether saving lets the chat do more than it may now. */
export function widens(base: ConfigDraft, draft: ConfigDraft, now: number): boolean {
  return widenings(base, draft, { adds: () => [] }, now).length > 0;
}

/** The mode a save would set, with what of it is more than before: "Auto · 8 hours (may last longer), Start sessions too". */
function modeChangeWords(base: ConfigDraft, draft: ConfigDraft, now: number): string {
  const { mode } = draft;
  if (mode.mode === "ask") return "Ask";
  const longer = base.mode.mode === "auto" && lastsLonger(base.mode, mode, now);
  const was = base.mode.mode === "auto" && base.mode.sessions;
  const sessions = mode.sessions ? `, ${AUTO_SESSIONS.label}` : was ? ", no sessions" : "";
  return `${modeWords(mode, now)}${longer ? " (may last longer)" : ""}${sessions}`;
}

/** What a Save would change, in a line, each thing it adds named: "Name: Flour order; Mode: Auto · 1 hour; Tools: 5 of 9 groups, adds Run code". */
export function changeWords(base: ConfigDraft, draft: ConfigDraft, say: ConfigSay, now: number): string {
  const adds = (): string => {
    const named = widenings({ ...draft, tools: base.tools }, draft, say, now);
    return named.length ? `, ${named[0]}` : "";
  };
  const words: Record<ConfigPart, () => string> = {
    // An emptied name is no change to say: the field says it needs one, and Save is held.
    title: () => (draft.title.trim() ? `Name: ${draft.title.trim()}` : ""),
    brief: () => (draft.brief.trim() === "" ? "Brief removed" : base.brief.trim() === "" ? "Brief added" : "Brief changed"),
    tools: () => `Tools: ${say.tools(draft.tools)}${adds()}`,
    model: () => `Model: ${say.model(draft.model)}`,
    mode: () => `Mode: ${modeChangeWords(base, draft, now)}`,
  };
  return changedParts(base, draft).map((p) => words[p]()).filter(Boolean).join("; ");
}

/** The change a Save sends: only the parts that differ, Auto's end counted from `now`. */
export function changeOf(base: ConfigDraft, draft: ConfigDraft, now: number): ChatSettingsChange {
  const parts: Record<ConfigPart, () => ChatSettingsChange> = {
    title: () => ({ title: draft.title.trim() }),
    brief: () => ({ brief: draft.brief.trim() === "" ? null : draft.brief }),
    tools: () => ({ toolAllow: draft.tools }),
    model: () => ({ model: draft.model }),
    mode: () => ({ mode: modeOf(draft.mode, now) }),
  };
  return Object.assign({}, ...changedParts(base, draft).map((p) => parts[p]())) as ChatSettingsChange;
}

export interface Rebased {
  draft: ConfigDraft;
  /** The parts that changed elsewhere, in the sheet's order. */
  elsewhere: ConfigPart[];
}

/**
 * The draft over the chat as it is now: a part the owner left as it was
 * follows the chat, a part they changed stays as they made it; and which
 * parts changed elsewhere, to be said.
 */
export function rebase(base: ConfigDraft, draft: ConfigDraft, fresh: ConfigDraft): Rebased {
  const next = { ...draft };
  for (const part of CONFIG_PARTS) if (samePart(part, draft, base)) Object.assign(next, { [part]: fresh[part] });
  return { draft: next, elsewhere: changedParts(base, fresh) };
}

/** What a rebase says: "Changed elsewhere: Mode, Tools. Your changes are kept." */
export function elsewhereWords(parts: readonly ConfigPart[], kept: boolean): string {
  return `Changed elsewhere: ${parts.map((p) => PART_WORDS[p]).join(", ")}.${kept ? " Your changes are kept." : ""}`;
}

/** Why a draft cannot be saved yet. */
export function heldWords(draft: ConfigDraft): string | undefined {
  return draft.title.trim() === "" ? "Give it a name first." : undefined;
}
