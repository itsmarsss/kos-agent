import type { AskSecret, AskTargets, CallFate, TaintSource } from "@kos/shared";

import type { ToolDef } from "../models/types.js";
import type { HeardWords } from "../models/heard.js";
import type { ToolImage } from "../models/types.js";
import { classifyRisk, SAFE, type RiskAssessment, type ToolRisk } from "../risk/tiers.js";
import type { ReadContext } from "../risk/untrusted.js";
import type { SecretSlots } from "../secrets/inject.js";

/**
 * Executes a tool call. Receives the parsed input object and returns a string
 * result (the content fed back to the model). Throwing is allowed; the registry
 * converts a throw into an error tool result so the agent can recover.
 */
/** What a handler hands back: words, or words with pictures. */
export interface ToolOutput {
  text: string;
  images?: ToolImage[];
  /** The call ended somewhere its last picture is not of: a visit whose last page had none. */
  endUnseen?: boolean;
  /** A browser call's page: where it ended, and the elements its look listed by ref. */
  page?: PageSeen;
}

/** Where a browser call left its tab, and the elements a look there listed by ref, from the page's tree. */
export interface PageSeen {
  url?: string;
  refs?: AskTargets;
  /** The document the tab held: a reload or a submit to the same address is another, with other refs. */
  document?: string;
}

export type ToolHandler = (
  input: Record<string, unknown>,
) => Promise<string | ToolOutput> | string | ToolOutput;

/** Optional registration metadata, e.g. scope tags for tool scoping. */
export interface ToolMeta {
  /**
   * Scope tags. A tool with no tags is "global" (always offered). A tagged tool
   * is offered only when one of its tags is in the active scope, so the agent
   * is not flooded with every tool every turn.
   */
  tags?: string[];
  /**
   * Withheld unless a caller explicitly grants it. Scope tags are advisory
   * (they only decide what is *surfaced*); this is a lock. Use it for tools
   * that must not be reachable from an ordinary conversation at all.
   */
  restricted?: boolean;
  /** Where the call's arguments may carry a `{{secret:name}}` reference; none when absent. */
  secretSlots?: SecretSlots;
  /** What the tool is, as a hash, for one somebody else can change while KOS is up: a yes to it is a yes to it as it was. */
  is?: string;
  /** Its server says that it changes nothing: a server's word, which lets nothing by itself. */
  readOnly?: boolean;
}

export interface RegisteredTool {
  def: ToolDef;
  handler: ToolHandler;
  risk: ToolRisk;
  tags: string[];
  restricted: boolean;
  secretSlots?: SecretSlots;
  is?: string;
  readOnly: boolean;
}

export interface ToolExecution {
  content: string;
  isError: boolean;
  /** Pictures that came with the result, kept apart from the words. */
  images?: ToolImage[];
  /** The call ended somewhere its last picture is not of. */
  endUnseen?: boolean;
  /** A browser call's page, as its handler gave it. */
  page?: PageSeen;
  /** What the owner said while the turn ran, heard with this result. */
  heard?: HeardWords;
  /** How long the tool itself ran, ms, set only by a guard asked to time tools (KOS_STEP_TIMES): the rest of the call was the gate before it and the keeping after. */
  ranMs?: number;
  /** The turn's Stop ended what the call waited on, too: nothing is left to tell of it. */
  stopped?: true;
  /** What the guard knows became of the call. */
  fate?: CallFate;
  /** The ask it left in the Inbox, when that is its fate. */
  pendingId?: number;
}

/** Thrown by a tool whose work the turn's Stop ended with it. */
export class StoppedWithTurn extends Error {}


/**
 * The set of tools the agent can call. Tools are primitives the agent composes;
 * the registry is the contract everything (built-in tools, agent-written
 * skills) registers against.
 */
export class ToolRegistry {
  private readonly tools = new Map<string, RegisteredTool>();
  private whyOff: (name: string) => string | undefined = () => undefined;

  /** Who knows of tools that are not here because the owner turned them off, and what a call of one is told. */
  offBy(why: (name: string) => string | undefined): void {
    this.whyOff = why;
  }

  /** What a call of a tool the owner turned off is told; nothing for one that is here, or that nobody knows. */
  off(name: string): string | undefined {
    return this.tools.has(name) ? undefined : this.whyOff(name);
  }

  register(
    def: ToolDef,
    handler: ToolHandler,
    risk: ToolRisk = SAFE,
    meta: ToolMeta = {},
  ): void {
    if (this.tools.has(def.name)) {
      throw new Error(`tool already registered: ${def.name}`);
    }
    this.tools.set(def.name, {
      def,
      handler,
      risk,
      tags: meta.tags ?? [],
      restricted: meta.restricted === true,
      ...(meta.secretSlots ? { secretSlots: meta.secretSlots } : {}),
      ...(meta.is !== undefined ? { is: meta.is } : {}),
      readOnly: meta.readOnly === true,
    });
  }

  /**
   * Compute the risk tier for a prospective tool call. Unknown tools are risky
   * by default, so an unrecognized call never runs unguarded.
   */
  classify(name: string, input: Record<string, unknown>): RiskAssessment {
    const tool = this.tools.get(name);
    if (!tool) return { tier: "risky", escalated: false };
    return classifyRisk(tool.risk, this.shaped(name, input));
  }

  /**
   * The call in the one form its tool's rules read (ToolRisk.shape); as it
   * came for a tool with one spelling. The guard shapes a call once at its
   * door; the tier, the stamp, the refusal and the run shape it here as well,
   * so no caller of this registry can judge a spelling the rules do not read.
   */
  shaped(name: string, input: Record<string, unknown>): Record<string, unknown> {
    return this.tools.get(name)?.risk.shape?.(input) ?? input;
  }

  /** The call as it is judged and asked about: with whatever the tool's stamp sets on it. */
  async stamp(name: string, input: Record<string, unknown>): Promise<Record<string, unknown>> {
    const stamp = this.tools.get(name)?.risk.stamp;
    return stamp ? stamp(this.shaped(name, input)) : this.shaped(name, input);
  }

  /** Runs a call's work in its turn, where its tool's calls take turns (ToolRisk.turn); one whose turn never came did not run, and says why. */
  async inTurn<T>(name: string, input: Record<string, unknown>, work: () => Promise<T>): Promise<T | ToolExecution> {
    const turn = this.tools.get(name)?.risk.turn;
    if (!turn) return work();
    let came = false;
    try {
      return await turn(this.shaped(name, input), () => {
        came = true;
        return work();
      });
    } catch (err) {
      if (came) throw err;
      return { content: `tool error: ${err instanceof Error ? err.message : String(err)}`, isError: true };
    }
  }

  /** Why a call is refused outright, before its tier is judged; nothing for a call that may be judged. */
  async refusal(name: string, input: Record<string, unknown>): Promise<string | undefined> {
    const off = this.off(name);
    if (off) return off;
    const refused = await this.tools.get(name)?.risk.refuse?.(this.shaped(name, input));
    return refused || undefined;
  }

  /** Whether a call that asks every time runs on a yes its tool keeps itself; see ToolRisk.granted. */
  granted(name: string, input: Record<string, unknown>): boolean {
    return this.tools.get(name)?.risk.granted?.(input) === true;
  }

  /** The secret block an ask about this call carries, for a tool that places one. */
  secretAsk(name: string, input: Record<string, unknown>): AskSecret | undefined {
    return this.tools.get(name)?.risk.secret?.(input);
  }

  /** A yes-and-remember kept by the tool itself; false for a tool that keeps none. */
  keeps(name: string, input: Record<string, unknown>): boolean {
    return this.tools.get(name)?.risk.keep?.(input) === true;
  }

  /** What outside text a call's result carries, as its tool alone can say; see ToolRisk.untrusted. */
  untrusted(name: string, input: Record<string, unknown>, result: { content: string; isError: boolean }, context: ReadContext): TaintSource | undefined {
    return this.tools.get(name)?.risk.untrusted?.(input, result, context);
  }

  /** What the audit keeps of a call: all of it, unless its tool keeps less (ToolRisk.audited). */
  audited(name: string, input: Record<string, unknown>, result: { content: string; isError: boolean }): { args: Record<string, unknown>; result: string } {
    const audited = this.tools.get(name)?.risk.audited;
    return audited ? audited(input, result) : { args: input, result: result.content };
  }

  /** What of a result tells one outcome of a call from another, for a tool whose same call is not the same act (ToolRisk.outcome); undefined for the rest. */
  outcome(name: string, result: ToolExecution): string | undefined {
    return this.tools.get(name)?.risk.outcome?.(result);
  }

  /** Whether the audit keeps less of a tool's calls than they carried (ToolRisk.audited). */
  keepsLess(name: string): boolean {
    return this.tools.get(name)?.risk.audited !== undefined;
  }

  /** What a tool's ask becomes once no turn waits on it (ToolRisk.detached). */
  detached(name: string): ToolRisk["detached"] {
    return this.tools.get(name)?.risk.detached;
  }

  /** Where a tool's arguments may carry a secret reference; undefined for a tool that takes none. */
  secretSlots(name: string): SecretSlots | undefined {
    return this.tools.get(name)?.secretSlots;
  }

  /** Whether a server's tool is said by it to change nothing (ToolMeta.readOnly); false for one not here. */
  saysReadOnly(name: string): boolean {
    return this.tools.get(name)?.readOnly === true;
  }

  /** What a tool is now (ToolMeta.is); undefined for KOS's own, and for one not here. */
  whatIs(name: string): string | undefined {
    return this.tools.get(name)?.is;
  }

  /** Whether a tool is another than the one asked about. One that is not here is not: calling it says so. */
  changedSince(name: string, was: string | undefined): boolean {
    const now = this.whatIs(name);
    return was !== undefined && now !== undefined && now !== was;
  }

  has(name: string): boolean {
    return this.tools.has(name);
  }

  /** Take a tool back, for a module the owner switched off. True if it was there. */
  unregister(name: string): boolean {
    return this.tools.delete(name);
  }

  get(name: string): RegisteredTool | undefined {
    return this.tools.get(name);
  }

  /** How many tools are registered. */
  get size(): number {
    return this.tools.size;
  }

  /** All unrestricted tool definitions, for passing to the model. */
  defs(): ToolDef[] {
    return [...this.tools.values()].filter((t) => !t.restricted).map((t) => t.def);
  }

  /** Definitions for named restricted tools, granted explicitly by a caller. */
  restrictedDefs(names: string[]): ToolDef[] {
    const wanted = new Set(names);
    return [...this.tools.values()]
      .filter((t) => t.restricted && wanted.has(t.def.name))
      .map((t) => t.def);
  }

  /** The scope tags a tool was registered with. */
  tagsOf(name: string): string[] {
    return this.tools.get(name)?.tags ?? [];
  }

  isRestricted(name: string): boolean {
    return this.tools.get(name)?.restricted === true;
  }



  /**
   * Run a tool by name. Unknown tools and handler throws both come back as
   * error results rather than exceptions, so the agent loop stays alive and the
   * model can adapt.
   */
  async execute(
    name: string,
    input: Record<string, unknown>,
  ): Promise<ToolExecution> {
    const tool = this.tools.get(name);
    if (!tool) {
      return { content: this.off(name) ?? `unknown tool: ${name}`, isError: true };
    }
    try {
      const out = await tool.handler(this.shaped(name, input));
      if (typeof out === "string") return { content: out, isError: false };
      return { content: out.text, isError: false, ...(out.images?.length ? { images: out.images } : {}), ...(out.endUnseen ? { endUnseen: true } : {}), ...(out.page ? { page: out.page } : {}) };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return { content: `tool error: ${message}`, isError: true, ...(err instanceof StoppedWithTurn ? { stopped: true as const } : {}) };
    }
  }
}
