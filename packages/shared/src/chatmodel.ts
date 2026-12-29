/**
 * Which model answers a chat on an engine that runs models of its own (the
 * Claude Agent SDK today), and how hard it thinks.
 *
 * The engine names its models itself: the list is read from it at run time,
 * never kept here, so a model it adds or retires shows up or goes without a
 * release. A chat may pick one; unpicked, the owner's default for the engine
 * answers, and with none of those, the engine's own default.
 */

/** How hard a model thinks, where the model lets that be chosen. */
export type ModelEffort = "low" | "medium" | "high" | "xhigh" | "max";

export const MODEL_EFFORTS: readonly ModelEffort[] = ["low", "medium", "high", "xhigh", "max"];

/** Each as a surface says it. */
export const EFFORT_WORDS: Record<ModelEffort, string> = { low: "Low", medium: "Medium", high: "High", xhigh: "Extra high", max: "Max" };

/** A model an engine runs, as the engine names it. */
export interface EngineModel {
  /** What the engine is given to run it. */
  value: string;
  label: string;
  description?: string;
  /** The thinking levels it takes; none, and it takes no choice of one. */
  efforts?: ModelEffort[];
}

/** A choice of model, of thinking, of both, or of neither: what is not chosen falls to the default. */
export interface ModelPick {
  model?: string;
  effort?: ModelEffort;
}

/** What a chat's model chip offers on an engine with models of its own. */
export interface EngineChoice {
  /** The engine's id, as Behaviour names it. */
  engine: string;
  /** Its name for the owner. */
  name: string;
  /** What it can run on the login it has, in the order it lists them. */
  models: EngineModel[];
  /** What it runs when given no model: its own default, as it describes it. */
  standard?: EngineModel;
  /** The owner's default for the engine (Settings, Models), under any chat's own pick. */
  fallback: ModelPick;
  /** Why the list could not be read; the chip still offers the default and what is picked. */
  error?: string;
}

/** What the chat engine says when no one is signed in to it. */
export const ENGINE_SIGNED_OUT = "Claude Code is signed out: run claude and log in";

/** The Claude Code program the chat engine and builds run, and whether it can be run. */
export interface ClaudeCodeStatus {
  /** The Agent SDK's own copy, or the one KOS_CLAUDE_BIN names (the host's shared copy, in the container). */
  source: "bundled" | "shared";
  /** Where the shared copy is. */
  path?: string;
  /** Its version, as `claude --version` says it; the SDK's own for the bundled copy. */
  version?: string;
  /** Why it cannot be run; nothing falls back to another copy. */
  unavailable?: string;
  /** Runs, but is older than the Agent SDK was tested with, or is not the version the host's folder says it holds. */
  warning?: string;
}

/** Whether a string can be a model's id as an engine names it: short, and only the marks ids use (`claude-x-5[1m]`, `model:tag`). */
export function isModelId(value: string): boolean {
  return value.length > 0 && value.length <= 100 && /^[\w.\-:[\]]+$/.test(value);
}

/** A pick said on the wire or kept, checked: undefined when it picks nothing. A model that cannot be an id is not picked. */
export function parseModelPick(raw: unknown): ModelPick | undefined {
  if (typeof raw !== "object" || raw === null) return undefined;
  const r = raw as Record<string, unknown>;
  const given = typeof r["model"] === "string" ? r["model"].trim() : "";
  const model = isModelId(given) ? given : "";
  const effort = MODEL_EFFORTS.find((e) => e === r["effort"]);
  if (!model && !effort) return undefined;
  return { ...(model ? { model } : {}), ...(effort ? { effort } : {}) };
}

/** The model a value names in the engine's list, or its own default for none. */
export function engineModel(choice: Pick<EngineChoice, "models" | "standard">, value: string | undefined): EngineModel | undefined {
  return value ? choice.models.find((m) => m.value === value) : choice.standard;
}

/**
 * What runs: the chat's own pick over the owner's default, field by field.
 * A thinking level the model does not take is dropped rather than sent, when
 * the engine has said which ones it takes; a model it did not list keeps it.
 */
export function effectivePick(chat: ModelPick | undefined, fallback: ModelPick, choice?: Pick<EngineChoice, "models" | "standard">): ModelPick {
  const model = chat?.model ?? fallback.model;
  const effort = chat?.effort ?? fallback.effort;
  const known = choice ? engineModel(choice, model) : undefined;
  const takes = !known || (known.efforts ?? []).includes(effort as ModelEffort);
  return { ...(model ? { model } : {}), ...(effort && takes ? { effort } : {}) };
}

/** The chip's word for what runs: the engine's name for the model, its own default's first words, or the id it was given. */
export function pickLabel(choice: Pick<EngineChoice, "models" | "standard">, model: string | undefined): string {
  if (model) return engineModel(choice, model)?.label ?? model;
  return choice.standard?.description?.split(" · ")[0]?.trim() || "Engine default";
}

/**
 * A model's name without what it adds, where a chip has little room: after
 * a name, its notes ("Opus 5 with 1M context" is "Opus 5", "Sonnet 5 (new)"
 * is "Sonnet 5"); after an id, its date stamp ("gpt-4o-2024-08-06" is
 * "gpt-4o"). Nothing else: an id's words are its maker's to choose, and what
 * is still too long is cut at its end by the chip.
 */
export function briefModel(label: string): string {
  const named = label.replace(/\s*\(.*\)\s*$/, "").replace(/\s+(?:with|·|-)\s.*$/i, "").trim() || label;
  if (/\s/.test(named)) return named;
  return named.replace(/-(?:\d{8}|\d{4}-\d{2}-\d{2})$/, "");
}
