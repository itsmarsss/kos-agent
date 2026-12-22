import { hasActions } from "@kos/shared";

import type { Point, ScreenIndex } from "./protocol.js";
import { elementAt, elementOf, refOf } from "./screenindex.js";
import { clicksPoint, factsOf, needsScreen, stepGate, type ScreenFacts, type StepTarget } from "./targetrisk.js";

/**
 * How computer.act's steps are judged under Auto, from what each acts on.
 *
 * Three moments. When a call arrives each step is stamped with its target
 * as the chat's last look named it (`stamp`), and the call is judged from
 * the stamps (`gate`). When the call runs, a step whose effect depends on
 * the screen (a Return, a Space, a Command-Delete, a submit, a click at a
 * point) is judged again just before it goes (`Run.before`), on the screen
 * as it is then: a fresh index where the last look is no longer current,
 * and the device's own word for what is at a point. And what was judged
 * goes with the step to the device (`Run.expectOf`), which acts only while
 * it still holds. The rules themselves are targetrisk.ts.
 */

/** What the judge asks of the device and keeps per chat. */
export interface JudgeDeps {
  /** The device's index of the screen now, with no picture; undefined where it gives none. */
  fresh(chat: string): Promise<ScreenIndex | undefined>;
  /** What the device's index would list at a point; undefined for nothing. */
  at(chat: string, point: Point): Promise<StepTarget | undefined>;
}

/** What KOS judged a key to act on, as the device checks it (`keys.press` `expect`). */
export interface KeysExpect {
  focused?: StepTarget;
  default?: StepTarget;
}

/** What goes to the device with a step: what it was judged to act on. */
export interface StepExpect {
  /** For a click at a point: what was judged to be there; role `none` for nothing listed. */
  point?: StepTarget;
  keys?: KeysExpect;
}

/** What a step not done mid-run is told: nothing of the screen's own words, and nothing on how to get it done. */
export const heldNowText = (index: number): string => `Step ${index + 1} was not done: as the screen is now it is a step the owner approves first, and this call was not approved for it.`;

const NOTHING_LISTED: StepTarget = { role: "none" };

const isStep = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

const stepsOf = (input: Record<string, unknown>): unknown[] => (hasActions(input) && Array.isArray(input.actions) ? (input.actions as unknown[]) : [input]);

function pointOf(step: Record<string, unknown>): Point | undefined {
  const c = step.coordinate;
  return String(step.action).endsWith("_click") && Array.isArray(c) && c.length === 2 && c.every((n) => typeof n === "number") ? { x: c[0] as number, y: c[1] as number } : undefined;
}

const spotKey = (p: Point): string => `${p.x},${p.y}`;

export class StepJudge {
  private readonly indexes = new Map<string, ScreenIndex>();
  /** Chats whose index is of the screen as KOS last left it: nothing was done there since it was read. */
  private readonly current = new Set<string>();
  /** What the device said is at a point, per chat, since the last step there: its word outranks the look's geometry. */
  private readonly spots = new Map<string, Map<string, StepTarget | undefined>>();

  constructor(private readonly deps: JudgeDeps) {}

  /** The chat's last index. */
  indexOf(chat: string): ScreenIndex | undefined {
    return this.indexes.get(chat);
  }

  /** A look came back: its index, or none, is the chat's from now. */
  saw(chat: string, index: ScreenIndex | undefined): void {
    if (index) this.indexes.set(chat, index);
    else this.indexes.delete(chat);
    this.current.add(chat);
  }

  /** A step went to the device: the screen is no longer known to be as the last look left it. */
  acted(chat: string): void {
    this.current.delete(chat);
    this.spots.delete(chat);
  }

  /** The chat's session is over. */
  forget(chat: string): void {
    this.indexes.delete(chat);
    this.acted(chat);
  }

  /**
   * One step with its target stamped: the element its ref names in the
   * chat's last look, or for a click at a point what the device said is
   * there, else the element the look drew there. Whatever the model put
   * there itself is dropped, so a target is only ever the device's word.
   */
  private withTarget(chat: string | undefined, raw: unknown): unknown {
    if (!isStep(raw)) return raw;
    const step = { ...raw };
    delete step.target;
    const index = chat ? this.indexes.get(chat) : undefined;
    const ref = refOf(step.ref);
    const point = pointOf(step);
    const spots = chat ? this.spots.get(chat) : undefined;
    let target: StepTarget | undefined;
    if (ref) target = asTarget(elementOf(index, ref));
    else if (point && spots?.has(spotKey(point))) target = spots.get(spotKey(point));
    else if (point) target = asTarget(elementAt(index, point));
    return target ? { ...step, target } : step;
  }

  /** A call as it is judged, asked about and run: each step's target stamped. */
  stamp(chat: string | undefined, input: Record<string, unknown>): Record<string, unknown> {
    if (hasActions(input) && Array.isArray(input.actions)) return { ...input, actions: (input.actions as unknown[]).map((a) => this.withTarget(chat, a)) };
    return this.withTarget(chat, input) as Record<string, unknown>;
  }

  /** Why a stamped call is beyond Auto, by its first step that is; false for one that is not. */
  gate(chat: string | undefined, input: Record<string, unknown>, intent: string | undefined): string | false {
    const facts = factsOf(chat ? this.indexes.get(chat) : undefined);
    for (const step of stepsOf(input)) {
      const held = isStep(step) && stepGate(step, facts, intent);
      if (held) return held;
    }
    return false;
  }

  /** A run of steps about to start under Auto. */
  begin(chat: string, actions: readonly unknown[], intent: string | undefined): StepRun {
    const facts = factsOf(this.indexes.get(chat));
    // A step held on the look the call was judged by was the owner's to approve, and they did: it is not judged again.
    const approved = new Set(actions.filter((step) => isStep(step) && stepGate(step, facts, intent) !== false));
    return new StepRun(this, chat, actions, intent, approved);
  }

  /**
   * The screen's facts for a step about to go: the last look's while
   * nothing was done since, else a fresh index's, kept. `reread` for a step
   * the device cannot check the facts of itself (a click judged by what
   * else is on the screen): the app may have changed it with nothing done.
   */
  async factsNow(chat: string, reread: boolean): Promise<ScreenFacts | undefined> {
    if (reread || !this.current.has(chat)) {
      const spots = this.spots.get(chat);
      this.saw(chat, await this.deps.fresh(chat));
      if (spots) this.spots.set(chat, spots);
    }
    return factsOf(this.indexes.get(chat));
  }

  /** What the device says is at a point, kept so the same click judged again is judged by it. */
  async atNow(chat: string, point: Point): Promise<StepTarget | undefined> {
    const target = await this.deps.at(chat, point);
    const spots = this.spots.get(chat) ?? new Map<string, StepTarget | undefined>();
    this.spots.set(chat, spots);
    spots.set(spotKey(point), target);
    return target;
  }
}

function asTarget(e: { role: string; name?: string } | undefined): StepTarget | undefined {
  return e ? { role: e.role, ...(e.name ? { name: e.name } : {}) } : undefined;
}

/** One call's steps under Auto, each judged again as it comes up where its effect depends on the screen. */
export class StepRun {
  private readonly expects = new WeakMap<object, StepExpect>();

  constructor(
    private readonly judge: StepJudge,
    private readonly chat: string,
    private readonly actions: readonly unknown[],
    private readonly intent: string | undefined,
    private readonly approved: ReadonlySet<unknown>,
  ) {}

  /**
   * A reason not to start the step at `index`, checked just before it. A
   * click at a point is judged by what the device says is there now; a
   * step whose effect depends on the screen, on the screen as it is now.
   * One let through leaves what it was judged by for the device to check.
   */
  async before(index: number): Promise<string | undefined> {
    const raw = this.actions[index];
    if (!isStep(raw) || this.approved.has(raw)) return undefined;
    let step = raw;
    const expect: StepExpect = {};
    const point = clicksPoint(raw) ? pointOf(raw) : undefined;
    if (point) {
      const target = await this.judge.atNow(this.chat, point);
      step = { ...raw };
      delete step.target;
      if (target) step.target = target;
      expect.point = target ?? NOTHING_LISTED;
    }
    const onScreen = needsScreen(step);
    if (!point && !onScreen) return undefined;
    const facts = onScreen ? await this.judge.factsNow(this.chat, point !== undefined) : undefined;
    if (stepGate(step, facts, this.intent)) return heldNowText(index);
    // Keys go where the keyboard is: what had it, and what Return would press, are checked again as they are pressed.
    if (facts && !point && raw.ref === undefined) expect.keys = { ...(facts.focused ? { focused: facts.focused } : {}), ...(facts.default ? { default: facts.default } : {}) };
    if (expect.point || expect.keys) this.expects.set(raw, expect);
    return undefined;
  }

  /** What the step was judged to act on, for the device to check; nothing for one that was not judged here. */
  expectOf(step: object): StepExpect {
    return this.expects.get(step) ?? {};
  }
}
