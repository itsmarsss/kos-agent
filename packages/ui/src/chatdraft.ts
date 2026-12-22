import { ASK, liveMode, modeLabel, untilOf, type AutoSpan, type ChatMode, type ModelPick } from "@kos/shared";

import type { Conversation } from "./api.js";

/**
 * A chat's configuration as one draft: its name, its brief, the tools it may
 * reach, its own model and its mode. Nothing is written until Save, which
 * says what it changes and asks to be allowed when the change lets the chat
 * do more (a tool family added, Auto). What the owner did not touch follows
 * the chat as it changes elsewhere; what they did stays theirs.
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

/** In the order they are written: what lets the chat do more goes last, so a failure before it has widened nothing. */
const WRITE_ORDER: readonly ConfigPart[] = ["title", "brief", "model", "tools", "mode"];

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

/** The chat as a draft, its mode as it stands at `now`. */
export function draftOf(chat: Pick<Conversation, "title" | "brief" | "toolAllow" | "modelPick" | "mode">, now: number): ConfigDraft {
  return { title: chat.title, brief: chat.brief ?? "", tools: chat.toolAllow, model: chat.modelPick ?? {}, mode: draftMode(chat.mode, now) };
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

/**
 * Whether saving lets the chat do more than it may now: a tool family it did
 * not have (the full toolkit over any scope), or Auto set, lengthened or
 * given sessions. Such a save says Allow.
 */
export function widens(base: ConfigDraft, draft: ConfigDraft): boolean {
  const tools = draft.tools === null ? base.tools !== null : base.tools !== null && draft.tools.some((f) => !base.tools!.includes(f));
  return tools || (draft.mode.mode === "auto" && !sameMode(base.mode, draft.mode));
}

/** How the parts that take naming are said: a scope against the toolkit, a pick by its model's name. */
export interface ConfigSay {
  tools: (allow: string[] | null) => string;
  model: (pick: ModelPick) => string;
}

/** What a Save would change, in a line: "Name: Flour order; Mode: Auto · 1 hour; Brief removed; Tools: 4 of 9 groups". */
export function changeWords(base: ConfigDraft, draft: ConfigDraft, say: ConfigSay, now: number): string {
  const words: Record<ConfigPart, () => string> = {
    title: () => `Name: ${draft.title.trim()}`,
    brief: () => (draft.brief.trim() === "" ? "Brief removed" : base.brief.trim() === "" ? "Brief added" : "Brief changed"),
    tools: () => `Tools: ${say.tools(draft.tools)}`,
    model: () => `Model: ${say.model(draft.model)}`,
    mode: () => `Mode: ${modeWords(draft.mode, now)}`,
  };
  return changedParts(base, draft).map((p) => words[p]()).join("; ");
}

/**
 * The draft over the chat as it is now: a part the owner left as it was
 * follows the chat, a part they changed stays as they made it.
 */
export function rebase(base: ConfigDraft, draft: ConfigDraft, fresh: ConfigDraft): ConfigDraft {
  const next = { ...draft };
  for (const part of CONFIG_PARTS) if (samePart(part, draft, base)) Object.assign(next, { [part]: fresh[part] });
  return next;
}

/** Why a draft cannot be saved yet, as the sheet's foot says it. */
export function heldWords(draft: ConfigDraft): string | undefined {
  return draft.title.trim() === "" ? "Give it a name first." : undefined;
}

/** The writes a save is made of, as the dashboard's API has them. */
export interface ConfigWrites {
  rename: (id: string, title: string) => Promise<unknown>;
  configure: (id: string, config: { brief?: string | null; toolAllow?: string[] | null }) => Promise<unknown>;
  setModel: (id: string, pick: ModelPick) => Promise<unknown>;
  setMode: (id: string, mode: ChatMode) => Promise<unknown>;
}

export interface ConfigSaved {
  /** The chat as it is kept now: `base` with every part that was written. */
  kept: ConfigDraft;
  /** The part whose write failed, with what was thrown; the parts after it were not sent. */
  failed?: { part: ConfigPart; error: unknown };
}

/**
 * Writes what changed, a part at a time in `WRITE_ORDER`, the brief
 * and the scope each in a write of their own so a refusal names one. A
 * failure stops there: what was written before it is kept and said.
 */
export async function saveConfig(writes: ConfigWrites, id: string, base: ConfigDraft, draft: ConfigDraft, now: number): Promise<ConfigSaved> {
  let kept = base;
  const write: Record<ConfigPart, () => Promise<unknown>> = {
    title: () => writes.rename(id, draft.title.trim()),
    brief: () => writes.configure(id, { brief: draft.brief.trim() === "" ? null : draft.brief }),
    tools: () => writes.configure(id, { toolAllow: draft.tools }),
    model: () => writes.setModel(id, draft.model),
    mode: () => writes.setMode(id, modeOf(draft.mode, now)),
  };
  const changed = changedParts(base, draft);
  for (const part of WRITE_ORDER.filter((p) => changed.includes(p))) {
    try {
      await write[part]();
    } catch (error) {
      return { kept, failed: { part, error } };
    }
    kept = { ...kept, [part]: draft[part] };
  }
  return { kept };
}
