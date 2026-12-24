import type { Point, ScreenIndex } from "./protocol.js";
import { elementAt, elementOf, refOf } from "./screenindex.js";
import { byRef, factsOf, needsScreen, pointsOf, readTarget, stepGate, type ScreenFacts, type StepTarget } from "./targetrisk.js";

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
 * it still holds. A step the owner approved is not judged again, but one
 * that is the first thing done since the look it was approved on is held
 * to what its card said: the approval may have taken a while. The rules
 * themselves are targetrisk.ts.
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
  /** For a click at a point, and where a drag ends: what was judged to be there; role `none` for nothing listed. */
  point?: StepTarget;
  /** Where a drag starts, the same. */
  from?: StepTarget;
  keys?: KeysExpect;
}

/** What a step not done mid-run is told: nothing of the screen's own words, and nothing on how to get it done. */
export const heldNowText = (index: number): string => `Step ${index + 1} was not done: as the screen is now it is a step the owner approves first, and this call was not approved for it.`;

/** What an approved step that no longer lands on what its card said is told. */
export const notApprovedText = (index: number): string => `Step ${index + 1} was not done: what is there now is not what the owner approved.`;

const NOTHING_LISTED: StepTarget = { role: "none" };

const same = (a: StepTarget | undefined, b: StepTarget | undefined): boolean => a?.role === b?.role && (a?.name ?? "") === (b?.name ?? "");

const isStep = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

const stepsOf = (input: Record<string, unknown>): unknown[] => (Array.isArray(input.actions) ? (input.actions as unknown[]) : [input]);

const appKey = (name: unknown): string => (typeof name === "string" ? name.trim().toLowerCase() : "");

const spotKey = (p: Point): string => `${p.x},${p.y}`;

export class StepJudge {
  private readonly indexes = new Map<string, ScreenIndex>();
  /** Chats whose index is of the screen as KOS last left it: nothing was done there since it was read. */
  private readonly current = new Set<string>();
  /** What the device said is at a point, per chat, since the last step there: its word outranks the look's geometry. */
  private readonly spots = new Map<string, Map<string, StepTarget | undefined>>();

  /** Apps each chat's computer said are not running, by name as asked: opening one starts it, which the owner approves. */
  private readonly closed = new Map<string, Set<string>>();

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
    this.closed.delete(chat);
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
    delete step.origin;
    const ref = byRef(step) ? refOf(step.ref) : undefined;
    const spots = chat ? this.spots.get(chat) : undefined;
    if (ref) {
      const target = asTarget(elementOf(index, ref));
      return target ? { ...step, target } : step;
    }
    for (const point of pointsOf(step)) {
      const target = spots?.has(spotKey(point)) ? spots.get(spotKey(point)) : asTarget(elementAt(index, point));
      if (target) step[point.field] = target;
    }
    return step;
  }

  /** A call as it is judged, asked about and run: each step's target stamped. */
  stamp(chat: string | undefined, input: Record<string, unknown>): Record<string, unknown> {
    if (Array.isArray(input.actions)) return { ...input, actions: (input.actions as unknown[]).map((a) => this.withTarget(chat, a)) };
    return this.withTarget(chat, input) as Record<string, unknown>;
  }

  /** Why a stamped call is beyond Auto, by its first step that is; false for one that is not. */
  gate(chat: string | undefined, input: Record<string, unknown>, intent: string | undefined): string | false {
    const facts = factsOf(chat ? this.indexes.get(chat) : undefined);
    for (const step of stepsOf(input)) {
      const held = isStep(step) && this.held(chat, step, facts, intent);
      if (held) return held;
    }
    return false;
  }

  /** Why one step is held: by what it acts on, or because it would start an app the computer said is not running. */
  private held(chat: string | undefined, step: Record<string, unknown>, facts: ScreenFacts | undefined, intent: string | undefined): string | false {
    if (step.action === "open" && chat && this.closed.get(chat)?.has(appKey(step.text))) return "starts an app that is not running";
    return stepGate(step, facts, intent);
  }

  /** The computer said an app is not running, so starting it is the owner's to approve; or it is open now. */
  notRunning(chat: string, app: unknown, closed: boolean): void {
    const apps = this.closed.get(chat) ?? new Set<string>();
    this.closed.set(chat, apps);
    if (closed) apps.add(appKey(app));
    else apps.delete(appKey(app));
  }

  /** A run of steps about to start. `auto`: under Auto, where a step runs unasked unless held; elsewhere the owner approved every one. */
  begin(chat: string, actions: readonly unknown[], intent: string | undefined, auto: boolean): StepRun {
    const facts = factsOf(this.indexes.get(chat));
    // A step held on the look the call was judged by was the owner's to approve, and they did: it is not judged again.
    const approved = new Set(actions.filter((step) => !auto || (isStep(step) && this.held(chat, step, facts, intent) !== false)));
    // The card was written from the chat's last look: its facts, kept for the run while nothing was done since.
    return new StepRun(this, chat, actions, intent, approved, this.current.has(chat) ? { facts } : undefined);
  }

  /** Whether nothing was done on the chat's screen since its last look was read. */
  isCurrent(chat: string): boolean {
    return this.current.has(chat);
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

const keysOf = (facts: ScreenFacts): KeysExpect => ({ ...(facts.focused ? { focused: facts.focused } : {}), ...(facts.default ? { default: facts.default } : {}) });

/** Steps that do nothing to the screen: looking, waiting, moving the pointer. One of them before an act does not make that act a later step. */
const IDLE: ReadonlySet<string> = new Set(["read", "wait", "mouse_move"]);

/** One call's steps, each judged again as it comes up where its effect depends on the screen. */
export class StepRun {
  private readonly expects = new WeakMap<object, StepExpect>();
  /** Whether a step that acts has gone in this run: the one before it is the first, however many reads and waits came earlier. */
  private acted = false;

  constructor(
    private readonly judge: StepJudge,
    private readonly chat: string,
    private readonly actions: readonly unknown[],
    private readonly intent: string | undefined,
    private readonly approved: ReadonlySet<unknown>,
    /** What the call was judged and approved on, when that was the screen as KOS last left it; undefined when something had been done since. */
    private readonly card: { facts: ScreenFacts | undefined } | undefined,
  ) {}

  /**
   * A reason not to start the step at `index`, checked just before it. A
   * click at a point is judged by what the device says is there now; a
   * step whose effect depends on the screen, on the screen as it is now.
   * One let through leaves what it was judged by for the device to check.
   */
  async before(index: number): Promise<string | undefined> {
    const raw = this.actions[index];
    if (!isStep(raw)) return undefined;
    if (IDLE.has(String(raw["action"] ?? ""))) return undefined;
    const first = !this.acted;
    const held = this.approved.has(raw) ? await this.approvedStill(index, raw, first) : await this.judgedNow(index, raw);
    if (held === undefined) this.acted = true;
    return held;
  }

  /** A step nobody approved, judged as the screen is now. */
  private async judgedNow(index: number, raw: Record<string, unknown>): Promise<string | undefined> {
    const step = { ...raw };
    const expect: StepExpect = {};
    const points = pointsOf(raw);
    for (const point of points) {
      const target = await this.judge.atNow(this.chat, point);
      delete step[point.field];
      if (target) step[point.field] = target;
      expect[point.field === "origin" ? "from" : "point"] = target ?? NOTHING_LISTED;
    }
    const onScreen = needsScreen(step);
    if (!points.length && !onScreen) return undefined;
    // What the device cannot check itself (what is beside a point, the default button under a field named by ref) is read again.
    const facts = onScreen ? await this.judge.factsNow(this.chat, points.length > 0 || byRef(raw)) : undefined;
    if (stepGate(step, facts, this.intent)) return heldNowText(index);
    // Keys go where the keyboard is: what had it, and what Return would press, are checked again as they are pressed.
    if (facts && !points.length && !byRef(raw)) expect.keys = keysOf(facts);
    this.expects.set(raw, expect);
    return undefined;
  }

  /**
   * A step the owner approved, about to go. Approving takes time, so the
   * first step of the run that acts, when the card was written from the
   * screen as KOS last left it, is held to the card: a point must still
   * hold what was stamped (where the look listed nothing there, nothing the
   * gate would hold), and keys go with what had the keyboard on the card's
   * look. A read or a wait before it changes none of that: the facts are
   * the card's, never a later look's. After an earlier step that acted the
   * stamp is known to be old, and the owner approved the run as it was
   * written.
   */
  private async approvedStill(index: number, raw: Record<string, unknown>, first: boolean): Promise<string | undefined> {
    if (!first || !this.card) return undefined;
    const { facts } = this.card;
    const expect: StepExpect = {};
    for (const point of pointsOf(raw)) {
      const stamped = readTarget(raw[point.field]);
      const target = await this.judge.atNow(this.chat, point);
      const now = { ...raw, [point.field]: target };
      if (stamped ? !same(stamped, target) : target !== undefined && stepGate(now, facts, this.intent) !== false) return notApprovedText(index);
      expect[point.field === "origin" ? "from" : "point"] = target ?? NOTHING_LISTED;
    }
    if (facts && !byRef(raw) && !expect.point && !expect.from && needsScreen(raw)) expect.keys = keysOf(facts);
    this.expects.set(raw, expect);
    return undefined;
  }

  /** Whether the owner approved this step: asked about it and said yes, or, outside Auto, approved every step. */
  wasApproved(step: unknown): boolean {
    return this.approved.has(step);
  }

  /** What the step was judged to act on, for the device to check; nothing for one that was not judged here. */
  expectOf(step: object): StepExpect {
    return this.expects.get(step) ?? {};
  }
}
