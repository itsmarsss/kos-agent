import type { CallFate } from "@kos/shared";
import { randomUUID } from "node:crypto";

import {
  createSdkMcpServer,
  query,
  tool,
  type CanUseTool,
  type SDKMessage,
  type SDKUserMessage,
} from "@anthropic-ai/claude-agent-sdk";

import type { LimitNews } from "../ops/usagelimit.js";
import { limitNews } from "./sdklimit.js";
import type { ToolBox } from "../agent/loop.js";
import { SCREEN_HANDOFF, SCREEN_PROMPT, forScreenAgent, isScreenTool } from "../agent/screen.js";
import { fenced, isShelved } from "../context/shelf.js";
import { heardWith, ownerLines, resultText, splitOwnerWords, type HeardWords } from "../models/heard.js";
import type { Effort } from "../models/provider.js";
import type { ModelMessage } from "../models/types.js";
import { ANSWER_VIA } from "../kernel/answers.js";
import { toolUse } from "../kernel/caller.js";
import { STOPPED_RESULT } from "../kernel/guarded.js";
import { beforeReply } from "../kernel/voice.js";
import { replyFrom, type SaidCall, type TurnEnd } from "../agent/reply.js";
import { claudeProgram } from "../builds/claudecode.js";
import { NO_CLAUDE_AI_MCP, ONLY_OWN_MCP, credentials } from "../builds/runner.js";
import { toZodShape } from "./schema.js";
import { StepClock, type StepTime } from "./steptimes.js";
import { turnUsed, UsedLedger, type TurnUsed } from "./turnused.js";

/**
 * A chat turn run by the Claude Agent SDK instead of the model API.
 *
 * The reason is money: builds already run on a Claude Code subscription, and
 * a chat turn is the same kind of work. This lets the owner spend the
 * subscription they already have rather than API credits.
 *
 * What must not change is containment. Claude Code brings its own Read,
 * Write, Edit and Bash, and none of them know about the workspace jail or
 * the risk tiers. So they are disallowed outright and KOS's own tools are
 * handed over as an in-process MCP server: the only way this turn can touch
 * anything is through the same guarded path a normal turn uses, with the same
 * approvals. If that list were ever to leak a built-in through, the jail
 * would be gone -- which is why the allow list is built by name from the
 * registry rather than left open.
 */

/** Claude Code's own tools. None of them go through KOS's gate. */
const BUILTINS = [
  "Bash",
  "Read",
  "Write",
  "Edit",
  "MultiEdit",
  "NotebookEdit",
  "NotebookRead",
  "Glob",
  "Grep",
  "WebFetch",
  "WebSearch",
  "Task",
  "TodoWrite",
  "KillShell",
  "BashOutput",
];

/** The MCP name the SDK exposes KOS's tools under. */
const SERVER = "kos";

/** One call the agent made, in the shape the transcript stores. */
export interface SdkToolCall {
  id: string;
  name: string;
  input: Record<string, unknown>;
  result: string;
  isError: boolean;
  /** What the owner said while the turn ran, heard with this result. */
  heard?: HeardWords;
  /** When it landed, epoch ms: kept on its messages, so a call moved to the end of the turn keeps its own time. */
  at?: number;
  /** What the model said before making it: narration, kept with the step rather than in the reply. */
  said?: string;
  /** What the guard knew became of it, and the ask it left in the Inbox. */
  fate?: CallFate;
  pendingId?: number;
}

/** A call as the transcript stores it, in the shape the other engine writes: its use, then its result. */
export function sdkCallMessages(c: SdkToolCall): ModelMessage[] {
  const at = c.at !== undefined ? { at: c.at } : {};
  return [
    {
      role: "assistant",
      // The words before the step are the reader's, like a thought: never sent back as the model's own.
      content: [...(c.said ? [{ type: "reasoning" as const, text: c.said }] : []), { type: "tool_use", id: c.id, name: c.name, input: c.input }],
      ...at,
    },
    {
      role: "user",
      ...at,
      content: [
        {
          type: "tool_result",
          toolUseId: c.id,
          content: c.result,
          ...(c.isError ? { isError: true } : {}),
          ...(c.heard ? { heard: c.heard } : {}),
          ...(c.fate ? { fate: c.fate } : {}),
          ...(c.pendingId !== undefined ? { pendingId: c.pendingId } : {}),
        },
      ],
    },
  ];
}

/** A chat without the calls of these ids, their uses and their results. */
export function withoutCalls(messages: ModelMessage[], ids: ReadonlySet<string>): ModelMessage[] {
  if (ids.size === 0) return messages;
  return messages.filter(
    (m) => !m.content.some((b) => (b.type === "tool_use" && ids.has(b.id)) || (b.type === "tool_result" && ids.has(b.toolUseId))),
  );
}

export interface SdkChatResult {
  text: string;
  /**
   * What it did on the way, so the transcript can hold it.
   *
   * The tools run inside the MCP bridge rather than through KOS's own loop,
   * so nothing was written down: the calls streamed live and then vanished
   * the moment the turn ended and the transcript reloaded.
   */
  calls: SdkToolCall[];
  usage: { inputTokens: number; outputTokens: number };
  /**
   * What each model actually did, as the SDK accounts for it.
   *
   * Summing the per-message usage counted the main loop only, and only the
   * uncached tokens: a turn that read 40k from the cache reported a few
   * hundred. The SDK's own totals cover subagents and sidechains too, name
   * the real model rather than "the SDK", and price it.
   */
  models: SdkModelUsage[];
  /** The SDK's own estimate for the whole call, in USD; absent when a stopped query never said what it cost, never a made-up 0. */
  costUSD?: number;
  /** True when the turn ended short of an answer: the owner's stop, an error, or the turn limit. */
  stopped: boolean;
}

export interface SdkModelUsage {
  /** The canonical model id, so spend is attributed to what actually ran. */
  model: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadInputTokens: number;
  cacheCreationInputTokens: number;
  /** What the SDK said these calls cost; absent where it said nothing (a stopped turn), never a made-up 0. */
  costUSD?: number;
}

export interface SdkChatOptions {
  prompt: string;
  /**
   * Pictures and files that came with the message.
   *
   * Sent as content blocks rather than folded into the prompt, because a
   * prompt is a string and a picture is not. Without this the SDK path saw
   * only text: an owner who attached a photo got an answer written as though
   * nothing had been attached.
   */
  attachments?: { mediaType: string; data: string }[];
  system: string;
  /** `system` is all the model is told: no preset of the engine's before it. */
  bare?: boolean;
  tools: ToolBox;
  cwd: string;
  /** The turn's model and effort; unset, the engine's own defaults. */
  model?: string;
  effort?: Effort;
  /** Each query's model round trips. */
  maxTurns?: number;
  /** The turn's round trips across every query it carries on in; `maxTurns` unless given. */
  turnSteps?: number;
  /** Streamed reasoning and text, for the live view. */
  onDelta?: (delta: { kind: "reasoning" | "text"; text: string }) => void;
  env?: NodeJS.ProcessEnv;
  /** Aborts the SDK query when the owner presses Stop. */
  signal?: AbortSignal;
  /**
   * After this many pictures in one query, the turn carries on in a fresh one.
   * Every picture a query has taken is sent again with each of its later
   * steps, and a step slowed from five seconds to seventeen over ten real
   * screens; a fresh query starts from the task, the steps so far and the
   * screen as it is now. Unset, one query runs the whole turn.
   */
  picturesPerQuery?: number;
  /** Told as the turn carries on in a fresh query, before it starts. */
  onFreshQuery?: () => void;
  /**
   * Each call as it lands, so the transcript holds the steps while the turn
   * runs. Never told after the turn has returned: a call stopped under it is
   * in the result as stopped, whenever it ends.
   */
  onCall?: (call: SdkToolCall) => void;
  /** Told as the turn hands screen work to a subagent, whose context has seen no picture, before it starts. */
  onScreenAgent?: () => void;
  /**
   * The model the screen steps run on, as a subagent the turn hands them to.
   * Unset, the turn does its screen work itself, as before.
   */
  screen?: { model: string; effort?: Effort };
  /** Each model call as it ends, with where its time went: for a host that logs them. */
  onStep?: (step: StepTime) => void;
  /** Told what the engine says of the account's usage limits as it answers. */
  onLimit?: (news: LimitNews) => void;
  /** What the turn has used so far, whole, as each of its model messages starts and ends. */
  onUsed?: (used: TurnUsed) => void;
}

/**
 * Where a turn had got to, for the fresh query that carries it on: what was
 * asked, and every step so far with what it answered, newest last. The screen
 * as it is now rides with it as a picture.
 */
export function carryOn(prompt: string, calls: SdkToolCall[]): string {
  const steps = calls.map((c, i) => {
    // The owner's words that rode in on a result are theirs, kept whole and outside the result's fence.
    const { content, said } = heardWith({ content: c.result, ...(c.heard ? { heard: c.heard } : {}) });
    // A screen step's answer is a line about what it did, and the screen is attached; any other result is kept whole (or its stub), since what it said may be what the rest of the turn needs.
    const answer = isScreenTool(c.name) ? content.replace(/\s+/g, " ").slice(0, 300) : content;
    const owner = said.map((w) => `\n   The owner said, while you worked: ${w.text}`).join("");
    return `${i + 1}. ${c.name} ${JSON.stringify(c.input).slice(0, 300)}\n${fenced(c.name, answer)}${owner}`;
  });
  return `${prompt}\n\n[You are partway through this turn. These steps are already done, newest last; the screen as it is now is attached. Carry on from here: do not repeat them or start over, and keep any session that is open.]\n${steps.join("\n")}`;
}

/**
 * What is asked of a tool the allow list did not approve: a screen tool is let
 * through for the screen agent alone, and everything else is refused.
 *
 * Refused by name as well as by absence. KOS's tools are all approved by the
 * allow list, so a call that reaches here is not one of them; one from another
 * MCP server (a claude.ai connector the account carries) would bypass the
 * guard, the risk tiers and the taint, and is never let through, whatever
 * isolation the CLI was asked for.
 */
export function toolGate(screenTools: readonly string[] = []): CanUseTool {
  return async (name, input, { agentID }) => {
    if (screenTools.includes(name) && agentID) return { behavior: "allow", updatedInput: input };
    if (screenTools.includes(name)) return { behavior: "deny", message: `Screen tools run in the screen agent: hand this to it with the Task tool, subagent_type "${SCREEN_AGENT}".` };
    if (foreignMcp(name)) return { behavior: "deny", message: `${name} is not a KOS tool. KOS reaches outside services through its own tools only.` };
    return { behavior: "deny", message: `${name} is not one of this chat's tools.` };
  };
}

/** A tool from an MCP server other than KOS's own. */
export function foreignMcp(name: string): boolean {
  return name.startsWith("mcp__") && !name.startsWith(`mcp__${SERVER}__`);
}

/** The subagent the turn hands screen work to, and the tool it is handed over with. */
const SCREEN_AGENT = "screen";
const HANDOFF_TOOLS = ["Task", "Agent"];

/**
 * How the turn's tools divide when screen work is handed on: the screen tools
 * go to the subagent alone, so their pictures stay in its context and are gone
 * when it reports back, and the turn keeps the rest and the means to hand on.
 */
export function screenSplit(names: string[], screen: SdkChatOptions["screen"]): {
  main: string[];
  agent?: { tools: string[]; model: string; effort?: Effort };
} {
  if (!screen || !names.some(isScreenTool)) return { main: names.map(sdkName) };
  return {
    main: [...names.filter((n) => !isScreenTool(n)).map(sdkName), ...HANDOFF_TOOLS],
    agent: { tools: names.filter(forScreenAgent).map(sdkName), model: screen.model, ...(screen.effort ? { effort: screen.effort } : {}) },
  };
}

/**
 * The conversation so far, in front of what was just said.
 *
 * The SDK keeps its own session, but KOS's transcript is the one the owner
 * edits, compacts and rewinds, so that is the one that must be authoritative.
 * Rendering it into the prompt each turn keeps a single source of truth at
 * the cost of re-sending it -- which on a subscription is the cheaper of the
 * two mistakes.
 */
export function priorForSdk(
  history: { role: string; content: unknown; origin?: { via: string } }[],
  text: string,
  /** Big results carried in words, whole or as stubs: only when setting them aside is on. */
  opts: { kept?: boolean } = {},
): string {
  const spoken = history
    .flatMap((m) => {
      const blocks = Array.isArray(m.content) ? m.content : [];
      // What the owner said while a turn ran, heard with a result: their words, carried as theirs.
      const heard = blocks.flatMap((b) => {
        const result = b as { type?: string; content?: unknown; heard?: HeardWords };
        if (result.type !== "tool_result" || typeof result.content !== "string") return [];
        return ownerLines({ content: result.content, ...(result.heard ? { heard: result.heard } : {}) });
      });
      /*
       * Text, plus a note where something was not text.
       *
       * Dropping non-text blocks silently made an earlier picture look like
       * it had never been sent, so a follow-up question about it read as the
       * owner asking about nothing.
       */
      const said = blocks
        .map((b) => {
          const block = b as { type?: string; text?: unknown; name?: unknown };
          if (block.type === "text" && typeof block.text === "string") {
            return block.text;
          }
          if (block.type === "image") {
            return `[a picture${typeof block.name === "string" ? `: ${block.name}` : ""}]`;
          }
          if (block.type === "file" && typeof block.text === "string") {
            return `[${typeof block.name === "string" ? block.name : "a file"}]\n${block.text}`;
          }
          // A big result is carried in words, whole while it is recent and as its stub after, so a follow-up need not read it again.
          const result = b as { type?: string; content?: unknown };
          if (opts.kept && result.type === "tool_result" && typeof result.content === "string") {
            const { content } = splitOwnerWords(result.content);
            if (isShelved(content)) return fenced("result", content);
          }
          return "";
        })
        .filter(Boolean)
        .join("\n")
        .trim();
      const fromTool = blocks.length > 0 && blocks.every((b) => (b as { type?: string }).type === "tool_result");
      // Another chat's answer, landed here, is that chat's words (quoted by the kernel), never this chat's own.
      const who = fromTool ? "A tool you called" : m.origin?.via === ANSWER_VIA ? "Another chat" : m.role === "user" ? "Owner" : "You";
      return [...(said ? [`${who}: ${said}`] : []), ...heard];
    })
    .filter(Boolean);

  if (spoken.length === 0) return text;
  return [
    "The conversation so far, oldest first:",
    "<<<history",
    ...spoken,
    "history>>>",
    "",
    "The owner now says:",
    text,
  ].join("\n");
}

/** Strip the MCP prefix the SDK adds, so callers see KOS's own tool names. */
export function plainName(name: string): string {
  const prefix = `mcp__${SERVER}__`;
  return name.startsWith(prefix) ? name.slice(prefix.length) : name;
}

/** The SDK's name for one of KOS's tools. */
/**
 * Glue two spoken pieces so a sentence end never runs into the next start.
 *
 * The SDK answers across several assistant messages, one per step around a
 * tool call, and they were concatenated with nothing between them: "Flagging
 * that first." and "Plan file exists" became "first.Plan file exists". A
 * single space is added only when neither side already has whitespace, so a
 * sentence split mid-word keeps its own spacing and a boundary gets one.
 */
export function joinSaid(before: string, piece: string): string {
  if (!before) return piece;
  if (!piece) return before;
  if (/\s$/.test(before) || /^\s/.test(piece)) return before + piece;
  return `${before} ${piece}`;
}

/**
 * A turn's words, split at its steps.
 *
 * Every text block of a turn used to be joined into the reply, so the line
 * the model wrote before a tool call ("I'll run the scanner.") became the
 * first sentence of the answer, on the dashboard and on Discord. What is said
 * before a call is that call's narration; which words are the reply is
 * replyFrom's to say, as on the API loop.
 */
export class TurnWords {
  /** Said since the last step. */
  private since = "";
  /** Said before a step and not yet kept with one of its calls. */
  private aside = "";
  /** The turn's calls in the order they started, each with the words said just before it. */
  private readonly calls: (SaidCall & { id?: string })[] = [];

  /** Words the model said. */
  say(piece: string): void {
    this.since = joinSaid(this.since, piece);
  }

  /** A step began: what was said so far was about it. */
  step(): void {
    this.aside = joinSaid(this.aside, this.since);
    this.since = "";
  }

  /** A call started, by KOS's name for it: the step's narration, given to the first call to start and then gone. */
  call(name: string, id?: string): string | undefined {
    this.step();
    const said = this.aside.trim();
    this.aside = "";
    this.calls.push({ name, ...(said ? { said } : {}), ...(id ? { id } : {}) });
    return said || undefined;
  }

  /** Whether the turn has said anything yet, or taken a step. */
  get said(): boolean {
    return this.since !== "" || this.aside !== "" || this.calls.length > 0;
  }

  /** What has been said since the last step, as it streams. */
  get spoken(): string {
    return this.since;
  }

  /** The turn's reply, by how it ended, and the call whose narration it took, by id. */
  answer(end: TurnEnd): { text: string; fromId?: string } {
    const { text, from } = replyFrom(this.calls, this.since, end);
    const fromId = from === undefined ? undefined : this.calls[from]!.id;
    return { text, ...(fromId ? { fromId } : {}) };
  }
}

export function sdkName(name: string): string {
  return `mcp__${SERVER}__${name.replace(/\./g, "_")}`;
}

/**
 * Wrap the guarded toolbox as an in-process MCP server.
 *
 * Names are flattened because MCP tool names may not contain dots, and
 * mapped back before execution so the registry still sees files.read.
 */
function serverFor(
  tools: ToolBox,
  record: (call: SdkToolCall, images: { data: string; mediaType: string }[]) => void,
  /** What the model said before this call, taken as it starts. */
  narration: (name: string, id: string) => string | undefined,
  clock?: StepClock,
) {
  // An id per call, unique across turns: it is the call's id in the stored
  // history, and what keeps the picture a step took with that step's card.
  const turn = randomUUID().slice(0, 8);
  let n = 0;
  /** Calls started and not yet answered, so a stopped turn still holds them. */
  const running = new Map<string, Pick<SdkToolCall, "name" | "input" | "said">>();
  const defined = tools.defs().map((spec) =>
    tool(
      spec.name.replace(/\./g, "_"),
      spec.description,
      toZodShape(spec.inputSchema),
      async (args: Record<string, unknown>) => {
        const id = `sdk-${turn}-${++n}`;
        const said = narration(spec.name, id);
        running.set(id, { name: spec.name, input: args ?? {}, ...(said ? { said } : {}) });
        clock?.toolStarted(id, spec.name);
        const result = await toolUse.run(id, () => tools.execute(spec.name, args ?? {})).catch((err: unknown) => {
          running.delete(id);
          clock?.toolEnded(id);
          throw err;
        });
        clock?.toolEnded(id, (result.images ?? []).reduce((n, i) => n + i.data.length, 0), result.ranMs);
        // Recorded and let go in one step, so a stop never finds it in neither.
        running.delete(id);
        record({
          id,
          name: spec.name,
          input: args ?? {},
          result: result.content,
          isError: result.isError === true,
          ...(result.heard ? { heard: result.heard } : {}),
          ...(result.fate ? { fate: result.fate } : {}),
          ...(result.pendingId !== undefined ? { pendingId: result.pendingId } : {}),
          ...(said ? { said } : {}),
        }, result.images ?? []);
        return {
          content: [
            { type: "text" as const, text: resultText(result) },
            ...(result.images ?? []).map((i) => ({ type: "image" as const, data: i.data, mimeType: i.mediaType })),
          ],
          ...(result.isError ? { isError: true } : {}),
        };
      },
    ),
  );
  return { server: createSdkMcpServer({ name: SERVER, tools: defined }), defined, running };
}

/**
 * A query's messages until the stop, and not one moment after it.
 *
 * Aborting a query does not end its stream at once: the SDK gives the Claude
 * Code process two seconds to exit before it is killed, and only then does
 * the stream end. A stopped turn read the whole of that grace. Here the
 * stream is left as soon as the stop lands; it settles on its own behind.
 */
export async function* untilStopped<T>(source: AsyncIterable<T>, signal?: AbortSignal): AsyncGenerator<T> {
  if (!signal) {
    yield* source;
    return;
  }
  const stopped = new Promise<"stopped">((resolve) => {
    if (signal.aborted) resolve("stopped");
    else signal.addEventListener("abort", () => resolve("stopped"), { once: true });
  });
  const messages = source[Symbol.asyncIterator]();
  let ended: "done" | "stopped" | undefined;
  try {
    for (;;) {
      const next = messages.next();
      // Left behind on a stop, where it rejects with the abort and nobody reads it.
      next.catch(() => undefined);
      const got = await Promise.race([next, stopped]);
      if (got === "stopped" || got.done) {
        ended = got === "stopped" ? "stopped" : "done";
        return;
      }
      yield got.value;
    }
  } finally {
    /*
     * Left early, the source is closed as for-await closes it: a query left
     * open keeps KOS's tool server connected to it, and the fresh query a
     * turn carries on in then has no tools. Waited for only until a stop,
     * which is the wait this is here to skip.
     */
    if (ended !== "done") {
      const closing = messages.return?.();
      closing?.catch(() => undefined);
      if (ended !== "stopped") await Promise.race([closing, stopped]);
    }
  }
}

/**
 * How long a stopped query is given to report what it spent. Interrupted, the
 * SDK answers with a result carrying the query's usage and cost, within 5 ms
 * mid-answer or under a call and within 170 ms while its process is still
 * starting; past this, the turn ends on what it has seen, since Stop has to
 * feel instant. A second here was a second the owner watched after pressing.
 */
export const STOP_ACCOUNT_MS = 400;

/** A stream event, told to the turn's clock. */
function timeStep(clock: StepClock, event: { type?: string; content_block?: { type?: string } }, usage: SdkModelUsage | undefined): void {
  const { type } = event;
  const used = usage
    ? { model: usage.model, inputTokens: usage.inputTokens + usage.cacheReadInputTokens + usage.cacheCreationInputTokens, cachedTokens: usage.cacheReadInputTokens, outputTokens: usage.outputTokens }
    : {};
  if (type === "message_start") clock.began(used);
  else if (type === "content_block_start") clock.blockBegan(event.content_block?.type === "tool_use");
  else if (type === "content_block_delta") clock.token();
  else if (type === "content_block_stop") clock.blockEnded();
  else if (type === "message_delta") clock.ended(used);
}

export async function runSdkChat(options: SdkChatOptions): Promise<SdkChatResult> {
  const { onCall } = options;
  /** The turn has returned or thrown: a call that ends after it is no longer the turn's to tell. */
  let over = false;
  try {
    return await runQueries({ ...options, ...(onCall ? { onCall: (call: SdkToolCall) => void (over || onCall(call)) } : {}) });
  } finally {
    over = true;
  }
}

async function runQueries(options: SdkChatOptions): Promise<SdkChatResult> {
  const calls: SdkToolCall[] = [];
  /** The newest picture a tool answered with, and how many this query has taken. */
  let lastPicture: { data: string; mediaType: string } | undefined;
  let pictured = 0;
  const split = screenSplit(options.tools.defs().map((d) => d.name), options.screen);
  /*
   * A query ends for its pictures only when the screen work is the turn's
   * own: handed to a subagent, the pictures are the subagent's, and ending
   * the turn's query under it would lose the subagent's report.
   */
  const cap = split.agent ? undefined : options.picturesPerQuery;
  /** What the turn has said, split at its steps: the reply is what follows the last. */
  const words = new TurnWords();
  const clock = options.onStep ? new StepClock(options.onStep) : undefined;
  const { server, running } = serverFor(options.tools, (done, images) => {
    const call = { ...done, at: Date.now() };
    calls.push(call);
    options.onCall?.(call);
    // A screen's picture, not a plot python drew or one an MCP tool returned.
    if (images.length && isScreenTool(call.name)) {
      lastPicture = images.at(-1);
      pictured += 1;
    }
  }, (name, id) => words.call(name, id), clock);
  const allowed = split.main;
  const { env, home } = credentials(options.cwd, options.env ?? process.env);
  const program = claudeProgram(options.env ?? process.env);

  /** What the reply in progress has said so far: kept if the turn is stopped before it is whole. */
  let streamed = "";
  /** The next piece of text starts a block, and is joined to what came before as the reply joins blocks. */
  let blockStart = true;
  const usage = { inputTokens: 0, outputTokens: 0 };
  const models: SdkModelUsage[] = [];
  /** What sub-agents used, and what the turn's own newest message was sent, across its queries. */
  let agents = 0;
  let context: TurnUsed["context"];
  let costUSD = 0;
  /** A stopped query left before it said what it spent: the turn's cost is then not known. */
  let unpriced = false;
  let stopped = false;

  /*
   * Sent as a message, which can carry a picture and lets a full query be
   * interrupted with its accounts still reported.
   */
  const asMessage = (words: string, pictures: { mediaType: string; data: string }[]) =>
    (async function* () {
          yield {
            type: "user" as const,
            parent_tool_use_id: null,
            message: {
              role: "user" as const,
              content: [
                { type: "text" as const, text: words },
                ...pictures.map((a) => ({
                  type: "image" as const,
                  source: { type: "base64" as const, media_type: a.mediaType as "image/png", data: a.data },
                })),
              ],
            },
          };
    })();
  let prompt: AsyncIterable<SDKUserMessage> = asMessage(
    options.prompt,
    (options.attachments ?? []).filter((a) => a.mediaType.startsWith("image/")),
  );

  /** Each query's model round trips, and the turn's across every query it runs in. */
  const budget = options.maxTurns ?? 24;
  const ceiling = Math.max(budget, options.turnSteps ?? budget);
  let used = 0;
  for (;;) {
    // A stop that landed before this query, or between two, starts no new one.
    if (options.signal?.aborted) {
      stopped = true;
      break;
    }
    const ac = new AbortController();
    pictured = 0;
    /** This query has taken its share of pictures: it ends once the last one is back, and the turn goes on in a new one. */
    let full = false;

    clock?.asked();
    const stream = query({
      prompt,
      options: {
        ...program.options,
        abortController: ac,
        cwd: options.cwd,
        additionalDirectories: [],
        permissionMode: "default",
        // No user, project or local settings: the same isolation a build gets,
        // for the same reason. A permissions.allow rule written months ago must
        // not widen what a chat turn can do.
        settingSources: [],
        // Nor the owner's claude.ai connectors: KOS's tools are the only ones.
        // Set as an option and in the env below, and refused by name in the gate.
        ...ONLY_OWN_MCP,
        /*
         * No transcript on disk. KOS keeps the chat itself, and never resumes
         * a query by its session; a transcript under .claude/projects (the
         * workspace's own, with an API key, which the workspace snapshot then
         * commits) is a second copy of every tool result, outside the
         * scrubber and the owner's retention.
         */
        persistSession: false,
        // Only KOS's tools exist. `tools` is the base set of built-ins, and is
        // empty but for the hand-on to the screen agent: an allow list only
        // approves, so a built-in a CLI update adds would be offered past it.
        // The allow list names KOS's tools exactly, and the built-ins are
        // also excluded by name, because a jail with one wall quietly opens.
        tools: split.agent ? HANDOFF_TOOLS : [],
        allowedTools: allowed,
        disallowedTools: split.agent ? BUILTINS.filter((b) => !HANDOFF_TOOLS.includes(b)) : BUILTINS,
        // The allow list is the session's, so the screen agent's own tools
        // cannot be on it without the turn having them too. They are let
        // through here instead, for the screen agent alone; the turn is told
        // to hand on. Anything else off the list is refused, another MCP
        // server's tools by name.
        canUseTool: toolGate(split.agent?.tools),
        mcpServers: { [SERVER]: server },
        maxTurns: Math.min(budget, ceiling - used),
        includePartialMessages: true,
        ...(options.model ? { model: options.model } : {}),
        ...(options.effort ? { effort: options.effort } : {}),
        ...(split.agent
          ? {
              agents: {
                [SCREEN_AGENT]: {
                  description: "Does work on a screen or in a browser tab (a computer, the owner's Chrome, KOS's own browser) and reports what it did and saw.",
                  prompt: SCREEN_PROMPT,
                  tools: split.agent.tools,
                  model: split.agent.model,
                  ...(split.agent.effort ? { effort: split.agent.effort } : {}),
                  maxTurns: options.maxTurns ?? 24,
                },
              },
            }
          : {}),
        // Every tool is loaded up front: with tool search on, each turn spent a
        // model call finding KOS's own tools before it could use one. No forks:
        // a full-context copy of the turn is never a helper KOS asked for.
        env: { ...env, ...program.env, ...NO_CLAUDE_AI_MCP, HOME: home, ENABLE_TOOL_SEARCH: "false", CLAUDE_CODE_FORK_SUBAGENT: "0" },
        // The hand-on goes in front of the closing reply rule, which stays the last thing said.
        // Named, so the engine asks no model for a name: two calls a turn, for a session that is not kept.
        title: "KOS",
        systemPrompt: options.bare ? options.system : { type: "preset", preset: "claude_code", append: split.agent ? beforeReply(options.system, SCREEN_HANDOFF) : options.system },
      },
    });
    /*
     * The caller's stop reaches the query: interrupted at once, so the model
     * stops, then read for at most a moment more, for the result that says
     * what the query spent, then left and aborted, so the Claude Code process
     * goes.
     */
    const leave = new AbortController();
    let grace: ReturnType<typeof setTimeout> | undefined;
    const onStop = (): void => {
      void stream.interrupt().catch(() => undefined);
      grace = setTimeout(() => leave.abort(), STOP_ACCOUNT_MS);
    };
    if (options.signal?.aborted) onStop();
    else options.signal?.addEventListener("abort", onStop, { once: true });
    /** What this query's model messages say they used: what is known until its result, and if none comes. */
    const seen = new UsedLedger();
    const tell = (): void => options.onUsed?.(turnUsed([...models, ...seen.models()], agents + seen.agents(), seen.context() ?? context));
    let accounted = false;
    /** What it wrote in all, by its account. */
    let wrote = 0;

    try {
      for await (const message of untilStopped(stream as AsyncIterable<SDKMessage>, leave.signal)) {
        const m = message as unknown as Record<string, unknown>;
        const limit = limitNews(m);
        if (limit) options.onLimit?.(limit);

        /** Whose message it is: the turn's own, or the call's that started a subagent. */
        const lane = typeof m["parent_tool_use_id"] === "string" ? m["parent_tool_use_id"] : "";
        // Usage as it streams, a subagent's included: the start's counts, the end's output, then the whole message's.
        if (m["type"] === "stream_event") {
          const event = m["event"] as { type?: string; message?: { id?: string; model?: string; usage?: Record<string, unknown> }; usage?: Record<string, unknown> };
          if (event?.type === "message_start" && event.message?.id) {
            seen.began(lane, event.message.id, event.message.model ?? "", event.message.usage);
            tell();
          } else if (event?.type === "message_delta" && seen.ended(lane, event.usage)) tell();
          // The turn's own calls are timed; a subagent's ride inside the tool call that started it.
          if (clock && !lane) timeStep(clock, event as { type?: string; content_block?: { type?: string } }, seen.now(lane));
        }
        const said = m["type"] === "assistant" ? (m["message"] as { id?: string; model?: string; usage?: Record<string, unknown>; content?: unknown[] } | undefined) : undefined;
        if (said?.id) {
          const before = seen.now(lane);
          seen.whole(lane, said.id, said.model ?? "", said.usage);
          // Heard of here first: a message that did not stream.
          if (seen.now(lane) === before) tell();
        }

        // Stopped: only the query's account is still wanted, and nothing more is said or shown.
        if (options.signal?.aborted && m["type"] !== "result") continue;

        // A subagent's frames carry the call that started it. Its words are its
        // report to the turn, not the turn's reply; its thinking still shows.
        const inSubagent = typeof m["parent_tool_use_id"] === "string";

        // The turn handing work to a subagent: told before the subagent's first call.
        if (!inSubagent && said?.content?.some((b) => typeof b === "object" && b !== null && (b as { type?: unknown }).type === "tool_use" && HANDOFF_TOOLS.includes(String((b as { name?: unknown }).name)))) {
          options.onScreenAgent?.();
        }

        // A tool's answer, back with the model: the moment a full query can end
        // without losing the step it just took.
        if (!full && m["type"] === "user" && !inSubagent && cap && pictured >= cap) {
          full = true;
          void stream.interrupt().catch(() => undefined);
          continue;
        }

        if (m["type"] === "stream_event") {
          const event = m["event"] as { type?: string; content_block?: { type?: string }; delta?: { type?: string; text?: string; thinking?: string } };
          if (event?.type === "content_block_start" && event.content_block?.type === "text" && !inSubagent) blockStart = true;
          const delta = event?.delta;
          if (delta?.text && !inSubagent) {
            // A block's first piece is joined to what came before as the
            // stored reply joins whole blocks, so the live text reads the same.
            const sofar = words.spoken + streamed;
            const piece = blockStart ? joinSaid(sofar, delta.text).slice(sofar.length) : delta.text;
            blockStart = false;
            streamed += piece;
            options.onDelta?.({ kind: "text", text: piece });
          }
          if (delta?.thinking) {
            options.onDelta?.({ kind: "reasoning", text: delta.thinking });
          }
          continue;
        }

        if (m["type"] === "assistant") {
          if (inSubagent) continue;
          streamed = "";
          blockStart = true;
          const content = said?.content ?? [];
          for (const block of content) {
            const b = block as { type?: string; text?: string; name?: string };
            if (b.type === "text" && b.text) words.say(b.text);
            // A step began. Before a hand-on to a subagent (a built-in, no call of KOS's), the words stay for the subagent's first call.
            else if (b.type === "tool_use") words.step();
          }
          continue;
        }

        if (m["type"] === "result") {
          accounted = true;
          // A result with no text of its own is the SDK stopping rather than
          // answering: an error, or the turn limit.
          if (m["subtype"] !== "success" && !full) stopped = true;
          used += typeof m["num_turns"] === "number" ? m["num_turns"] : 1;
          // The result's text stands in only for a turn that said nothing at all: after a step it may be words already placed.
          if (typeof m["result"] === "string" && !words.said && !options.signal?.aborted) words.say(m["result"]);
          /*
           * Accounting comes from here, not from adding up the assistant
           * messages. The result carries a running total for every model the
           * call used, and it is cumulative, so this is read rather than summed.
           */
          const perModel = m["modelUsage"] as
            | Record<string, Record<string, number | string>>
            | undefined;
          // An account that names no model accounts for nothing: what its messages said stands.
          if (Object.keys(perModel ?? {}).length === 0) models.push(...seen.models());
          for (const [name, raw] of Object.entries(perModel ?? {})) {
            wrote += Number(raw["outputTokens"] ?? 0);
            const canonical =
              typeof raw["canonicalModel"] === "string" ? raw["canonicalModel"] : name;
            models.push({
              model: canonical,
              inputTokens: Number(raw["inputTokens"] ?? 0),
              outputTokens: Number(raw["outputTokens"] ?? 0),
              cacheReadInputTokens: Number(raw["cacheReadInputTokens"] ?? 0),
              cacheCreationInputTokens: Number(raw["cacheCreationInputTokens"] ?? 0),
              // No figure where the SDK gives none: a 0 would read as a call that cost nothing.
              ...(raw["costUSD"] === undefined || raw["costUSD"] === null ? {} : { costUSD: Number(raw["costUSD"]) }),
            });
          }
          costUSD += Number(m["total_cost_usd"] ?? 0);
          break;
        }
      }
    } catch (err) {
      // An interrupted or aborted query can reject its stream; that is the
      // owner pressing Stop, a clean stop rather than a failure. Anything
      // else still throws.
      if (!options.signal?.aborted && !ac.signal.aborted) throw err;
    } finally {
      options.signal?.removeEventListener("abort", onStop);
      clearTimeout(grace);
      if (options.signal?.aborted) ac.abort();
    }

    agents += seen.agents(wrote);
    context = seen.context() ?? context;
    if (options.signal?.aborted) {
      stopped = true;
      // The guard answers each call at the stop, saying whether it had run: those answers land first.
      await new Promise((resolve) => setImmediate(resolve));
      // No result came in the moment allowed: what the stream showed is what is known, its cost not among it.
      if (!accounted) {
        unpriced = true;
        models.push(...seen.models());
      }
      // What was said, and what was under way: the half a reply the owner
      // watched arrive, and each call still running, as stopped.
      words.say(streamed);
      for (const [id, call] of running) calls.push({ id, ...call, result: STOPPED_RESULT, isError: true, fate: "ran", at: Date.now() });
      break;
    }
    if (!full || stopped) break;
    if (used >= ceiling) {
      stopped = true;
      break;
    }
    options.onFreshQuery?.();
    prompt = asMessage(carryOn(options.prompt, calls), lastPicture ? [lastPicture] : []);
  }
  // The accounts in place of what the stream said.
  options.onUsed?.(turnUsed(models, agents, context));
  /*
   * The headline pair, for callers that want one number.
   *
   * Cache reads and cache writes are input the model was given, so they are
   * counted as input. Leaving them out was most of why the old total read so
   * low on a long conversation, where nearly all the input is cached.
   */
  for (const m of models) {
    usage.inputTokens +=
      m.inputTokens + m.cacheReadInputTokens + m.cacheCreationInputTokens;
    usage.outputTokens += m.outputTokens;
  }

  // A copy: a call stopped under the turn still records itself when it ends, after this has gone.
  // The narration that became the reply is the reply's, not also its step's.
  clock?.flush();
  const { text, fromId } = words.answer(stopped ? "cut" : "done");
  const kept = calls.map(({ said, ...call }) => (said && call.id !== fromId ? { ...call, said } : call));
  return { text: text.trim(), calls: kept, usage, models, ...(unpriced ? {} : { costUSD }), stopped };
}
