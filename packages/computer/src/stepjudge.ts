import type { SkippedHold } from "@kos/harness";

import type { Point, ScreenIndex } from "./protocol.js";
import { elementAt, elementOf, refOf } from "./screenindex.js";
import { byRef, factsOf, needsScreen, payGate, pointsOf, readTarget, stepGate, type ScreenFacts, type StepTarget } from "./targetrisk.js";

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
/**
 * What a step run on the owner's yes is told when KOS no longer has the screen that yes was given on (the host
 * restarted, the session ended, the same call was judged again since): they did approve it, and are asked again.
 */
export const movedText = (index: number): string => `Step ${index + 1} was not done: the screen has moved since the owner approved this, and KOS no longer has what they approved it on. Call it again: it asks them to approve it again.`;
export const notApprovedText = (index: number): string => `Step ${index + 1} was not done: what is there now is not what the owner approved.`;

/** Why opening an app that is not running is held. */
export const STARTS_APP = "starts an app that is not running";

const NOTHING_LISTED: StepTarget = { role: "none" };

const same = (a: StepTarget | undefined, b: StepTarget | undefined): boolean => a?.role === b?.role && (a?.name ?? "") === (b?.name ?? "");

/** How much of what a watching model was shown a chat keeps, in characters, for telling what it had seen: by weight, so a busy screen and a slow model still meet. */
const STREAM_BYTES = 512_000;
/** What a control is, as a step is held to it: its role and its name. */
const whatItIs = (e: { role: string; name?: string }): string => JSON.stringify([e.role, e.name ?? ""]);
const isStep = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

const stepsOf = (input: Record<string, unknown>): unknown[] => (Array.isArray(input.actions) ? (input.actions as unknown[]) : [input]);

const appKey = (name: unknown): string => (typeof name === "string" ? name.trim().toLowerCase() : "");

const spotKey = (p: Point): string => `${p.x},${p.y}`;

/**
 * Who answers for a call's steps. `judged`: Auto, or a session the owner
 * granted on the device: each step runs unasked unless held, and a held one
 * only on the owner's recorded yes. `asked`: a chat set to Ask, where every
 * step is the owner's to approve. `unheld`: neither, where the device's own
 * consent covers the session's steps and none is asked or judged. `whole`:
 * the owner has Whole screen on: each step is judged as under `judged`, so
 * it lands only on what is there now, and one that would be held goes,
 * with why it would have asked kept (`StepRun.skipped`); but one that pays,
 * by what it lands on, where the owner set payments to ask still.
 */
export type StepRegime = "judged" | "asked" | "unheld" | "whole";

/** How a call is run: its regime, and the id of the owner's approval it runs on, when the guard recorded one for this call. */
export interface RunUnder {
  regime: StepRegime;
  approval?: number;
  /** Where in the host's order that approval was asked for: the reading it was asked on is the last one made before it. Absent, it is before every reading. */
  askedOrder?: number;
  /** In Whole screen: a step that pays, by what it lands on, is the owner's to approve all the same. */
  paymentsAsk?: boolean;
}

/** The screen a call was judged on at the gate, kept for its run: its index then, and which reading of the chat's screen that was. */
interface Frozen {
  index: ScreenIndex | undefined;
  rev: number;
  /** Where in the host's order of calls and asks it was read: an ask raised for the call comes after it. */
  order: number;
}

/** How many readings of the very same call a chat keeps: one for each ask of it that may still be answered. */
const SAME_CALL_KEPT = 4;

/** How many calls' gate readings a chat keeps: one waits on the owner while others come and go. */
const FROZEN_KEPT = 16;

export class StepJudge {
  private readonly indexes = new Map<string, ScreenIndex>();
  /** How many times each chat's index was replaced: a call frozen at one count knows if the screen was read again since. */
  private readonly revs = new Map<string, number>();
  /** Each chat's calls as stamped, and the screen each was judged on. */
  private readonly frozen = new Map<string, Map<string, Frozen[]>>();
  /** The screen events a watching model had seen, per chat: what each ref read as at each (watch.ts). */
  private readonly streamed = new Map<string, Map<number, Map<string, string>>>();
  /** The stream event the model had seen when it decided the act now running, per chat, while a live session acts. */
  private readonly decidedAt = new Map<string, number>();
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
    this.replace(chat, index);
    this.current.add(chat);
  }

  private replace(chat: string, index: ScreenIndex | undefined): void {
    if (index) this.indexes.set(chat, index);
    else this.indexes.delete(chat);
    this.revs.set(chat, this.rev(chat) + 1);
  }

  private rev(chat: string): number {
    return this.revs.get(chat) ?? 0;
  }

  /**
   * The screen changed while it was watched (watch.ts): what the model was
   * shown is the chat's index from now. Never taken as current, since a
   * change may have been on its way when a step went: a step whose effect
   * depends on the screen reads it again before it goes, as after any step.
   */
  watched(chat: string, index: ScreenIndex | undefined): void {
    this.replace(chat, index);
    this.current.delete(chat);
  }

  /**
   * A stream event was passed on to the model: what each ref it has been
   * shown is, kept so an act decided on that event can be told from one
   * decided before it. `shown` is the refs the event's own words listed (a
   * screen cut to fit lists fewer than the index holds); a change adds to
   * what the model was shown before, and a whole screen replaces it.
   */
  passedOn(chat: string, seq: number, shown: readonly string[], whole: boolean): void {
    const events = this.streamed.get(chat) ?? new Map<number, Map<string, string>>();
    this.streamed.set(chat, events);
    const before = whole ? undefined : [...events.values()].at(-1);
    const refs = new Set([...(before?.keys() ?? []), ...shown]);
    const index = this.indexes.get(chat);
    const now = new Map<string, string>();
    for (const ref of refs) {
      const e = elementOf(index, ref);
      if (e) now.set(ref, whatItIs(e));
    }
    events.set(seq, now);
    const weight = (m: Map<string, string>): number => [...m].reduce((sum, [ref, what]) => sum + ref.length + what.length, 0);
    let kept = [...events.values()].reduce((sum, m) => sum + weight(m), 0);
    for (const [old, m] of events) {
      if (kept <= STREAM_BYTES || old === seq) break;
      events.delete(old);
      kept -= weight(m);
    }
  }

  /** A live session's act is about to run, decided on stream event `seq`; undefined once it has run, or the stream is over. */
  deciding(chat: string, seq: number | undefined): void {
    if (seq === undefined) this.decidedAt.delete(chat);
    else this.decidedAt.set(chat, seq);
  }

  /**
   * Whether a ref is now what it was on the screen the model decided on:
   * the same role and name, which is what the device checks a step against
   * (`expect`). Not its value or state: typing elsewhere moves focus and
   * fills fields without making a button another button. True outside a
   * live session's act. A ref the model had not been shown, one that is
   * something else since ("Mute" now "Unmute"), and a decision on an event
   * too old to be kept are all stale: the model acts on what it saw, never
   * on what the stream showed after.
   */
  asDecided(chat: string, ref: string): boolean {
    const seq = this.decidedAt.get(chat);
    if (seq === undefined) return true;
    const then = this.streamed.get(chat)?.get(seq)?.get(ref);
    const e = elementOf(this.indexes.get(chat), ref);
    return then !== undefined && e !== undefined && then === whatItIs(e);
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
    this.revs.delete(chat);
    this.frozen.delete(chat);
    this.unwatched(chat);
    this.acted(chat);
  }

  /** The chat's stream is over: nothing of what it showed is kept, and no act is a live session's. */
  unwatched(chat: string): void {
    this.streamed.delete(chat);
    this.decidedAt.delete(chat);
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

  /**
   * A call as it is judged, asked about and run: each step's target
   * stamped, and the screen it was stamped from frozen for it. The gate,
   * the owner's card and the run all read that one screen: a change that
   * arrives between them (a watched screen streams at any moment) can make
   * a step stale, and never one the owner is taken to have approved.
   */
  stamp(chat: string | undefined, input: Record<string, unknown>, order = 0): Record<string, unknown> {
    const stamped = Array.isArray(input.actions) ? { ...input, actions: (input.actions as unknown[]).map((a) => this.withTarget(chat, a)) } : (this.withTarget(chat, input) as Record<string, unknown>);
    if (chat) {
      const calls = this.frozen.get(chat) ?? new Map<string, Frozen[]>();
      this.frozen.set(chat, calls);
      const key = JSON.stringify(stamped);
      // The very same call judged again is judged on the screen as it is now. The readings before it are kept beside it,
      // each for the ask that may have been raised on it, so a yes is only ever taken as given on its own card's screen.
      const readings = [...(calls.get(key) ?? []), { index: this.indexes.get(chat), rev: this.rev(chat), order }].slice(-SAME_CALL_KEPT);
      calls.delete(key);
      calls.set(key, readings);
      for (const old of [...calls.keys()].slice(0, -FROZEN_KEPT)) calls.delete(old);
    }
    return stamped;
  }

  /** The screen a stamped call was judged on; undefined for one that was never stamped here. */
  private frozenFor(chat: string | undefined, input: Record<string, unknown>): Frozen | undefined {
    return chat ? this.frozen.get(chat)?.get(JSON.stringify(input))?.at(-1) : undefined;
  }

  /**
   * The screen a call was judged on, taken as its run begins. A run on the
   * owner's yes takes the reading its card was raised on: the last one made
   * before the approval was asked for, by the host's own count and not the clock. So a call the owner refused or let
   * lapse, or that was answered with a look, and that is made again and
   * approved, runs on the card it was approved on; and of two asks for the
   * very same call, each yes finds its own. That reading and the ones before
   * it are then done with. A run on no yes takes the newest.
   */
  private takeFrozen(chat: string, input: Record<string, unknown>, askedOrder: number | undefined): Frozen | undefined {
    const key = JSON.stringify(input);
    const calls = this.frozen.get(chat);
    const readings = calls?.get(key) ?? [];
    const at = askedOrder === undefined ? readings.length - 1 : readings.reduce((found, r, i) => (r.order < askedOrder ? i : found), -1);
    const left = readings.slice(at + 1);
    if (left.length) calls?.set(key, left);
    else calls?.delete(key);
    return readings[at];
  }

  /** Why a stamped call is beyond Auto, by its first step that is; false for one that is not. Judged on the screen it was stamped from. */
  gate(chat: string | undefined, input: Record<string, unknown>, intent: string | undefined): string | false {
    const at = this.frozenFor(chat, input);
    const facts = factsOf(at ? at.index : chat ? this.indexes.get(chat) : undefined);
    for (const step of stepsOf(input)) {
      const held = isStep(step) && this.held(chat, step, facts, intent);
      if (held) return held;
    }
    return false;
  }

  /** Why a stamped call pays, by what its steps land on and never what it says of itself; false for one that does not. */
  pays(chat: string, input: Record<string, unknown>): string | false {
    const at = this.frozenFor(chat, input);
    const facts = factsOf(at ? at.index : this.indexes.get(chat));
    for (const step of stepsOf(input)) {
      const held = isStep(step) && payGate(step, facts);
      if (held) return held;
    }
    return false;
  }

  /** Why one step is held: by what it acts on, or because it would start an app the computer said is not running. */
  private held(chat: string | undefined, step: Record<string, unknown>, facts: ScreenFacts | undefined, intent: string | undefined): string | false {
    if (step.action === "open" && chat && this.closed.get(chat)?.has(appKey(step.text))) return STARTS_APP;
    return stepGate(step, facts, intent);
  }

  /** The computer said an app is not running, so starting it is the owner's to approve; or it is open now. */
  notRunning(chat: string, app: unknown, closed: boolean): void {
    const apps = this.closed.get(chat) ?? new Set<string>();
    this.closed.set(chat, apps);
    if (closed) apps.add(appKey(app));
    else apps.delete(appKey(app));
  }

  /**
   * A run of steps about to start: `input` the call as stamped, `actions`
   * its steps that act.
   *
   * Which steps the owner approved is never read off the screen. A step is
   * approved only when the guard recorded the owner's yes for this very
   * call (`under.approval`), and then only the steps the card was raised
   * for: every step in a chat set to Ask, and under Auto or a grant the
   * ones held on the screen the call was judged on at the gate. With no
   * recorded yes nothing is approved, and each step is judged as it comes
   * up. Where no step is asked or judged at all (`unheld`), the first step
   * that acts is held to its stamps while the last look is current.
   */
  begin(chat: string, input: Record<string, unknown>, actions: readonly unknown[], intent: string | undefined, under: RunUnder): StepRun {
    const at = this.takeFrozen(chat, input, under.approval === undefined ? undefined : (under.askedOrder ?? 0));
    const yes = under.approval !== undefined && at !== undefined;
    // The owner did say yes, and what they said it on is gone: held steps are asked again, and told why.
    const lost = under.approval !== undefined && at === undefined && under.regime !== "unheld";
    const facts = factsOf(at?.index);
    const approved = new Set(
      under.regime === "unheld"
        ? actions
        : yes
          ? actions.filter((step) => under.regime === "asked" || (isStep(step) && this.held(chat, step, facts, intent) !== false))
          : [],
    );
    // The card's screen is the chat's still when nothing replaced the index since the gate and nothing was done since it was read.
    const card = yes ? { facts, unmoved: at.rev === this.rev(chat) && this.current.has(chat) } : undefined;
    // Where nothing is asked, the call was judged on the chat's last look: its facts, kept for the run while nothing was done since.
    const look = under.regime === "unheld" && this.current.has(chat) ? { facts: factsOf(this.indexes.get(chat)) } : undefined;
    return new StepRun(this, chat, actions, intent, approved, card, look, lost, under.regime === "whole" ? { paymentsAsk: under.paymentsAsk === true } : undefined);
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
    /** The screen the owner's card was raised on, for a run on their recorded yes: its facts, and whether the chat's screen is known to be that one still. */
    private readonly card: { facts: ScreenFacts | undefined; unmoved: boolean } | undefined,
    /** Where no step is asked or judged: what the call was judged on, when that was the screen as KOS last left it; undefined when something had been done since. */
    private readonly look: { facts: ScreenFacts | undefined } | undefined,
    /** Run on the owner's yes with the screen it was given on no longer kept. */
    private readonly lost = false,
    /** In Whole screen: nothing is held but, where the owner set it so, what pays; and what would have been is kept. */
    private readonly whole?: { paymentsAsk: boolean },
  ) {}

  /** Why each step that went in Whole screen would have asked, in the order they went. */
  readonly skipped: SkippedHold[] = [];

  /** What a step the gate holds is told; in Whole screen nothing, the hold kept as one skipped, unless it pays and payments still ask. */
  private holds(index: number, step: Record<string, unknown>, facts: ScreenFacts | undefined): string | undefined {
    const gate = stepGate(step, facts, this.intent);
    if (!gate) return undefined;
    if (!this.whole || (this.whole.paymentsAsk && payGate(step, facts) !== false)) return this.heldText(index);
    this.skip(index, gate);
    return undefined;
  }

  /** One more hold skipped, by a step only its doing could tell of (an app it started). */
  skip(index: number, hold: string): void {
    this.skipped.push({ step: index + 1, hold });
  }

  /** A step on a screen nobody could judge it by. */
  unjudged(index: number, why: string): void {
    this.skipped.push({ step: index + 1, hold: why, unjudged: true });
  }

  /** How many steps so far would have asked. */
  get wouldHaveAsked(): number {
    return new Set(this.skipped.filter((s) => !s.unjudged).map((s) => s.step)).size;
  }

  /** What a step that is the owner's to approve, and is not covered here, is told. */
  private heldText(index: number): string {
    return this.lost ? movedText(index) : heldNowText(index);
  }

  /** A read or a wait came before the run's first act: the screen may be another than the one the run began on. */
  private idled = false;

  /**
   * A reason not to start the step at `index`, checked just before it. A
   * click at a point is judged by what the device says is there now; a
   * step whose effect depends on the screen, on the screen as it is now.
   * One let through leaves what it was judged by for the device to check.
   */
  async before(index: number): Promise<string | undefined> {
    const raw = this.actions[index];
    if (!isStep(raw)) return undefined;
    // A step that does not act is never the run's first step: the act after it is still held to the card.
    if (IDLE.has(String(raw["action"] ?? ""))) {
      if (!this.acted) this.idled = true;
      return undefined;
    }
    const first = !this.acted;
    const held = !this.approved.has(raw) ? await this.judgedNow(index, raw) : this.card ? await this.heldToCard(index, raw, this.card, first) : await this.approvedStill(index, raw, first);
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
    // A step held by what it names (a press of "Send" by ref, a purchase in its intent) needs no screen to be judged: no yes, no press.
    if (!points.length && !onScreen) return this.holds(index, step, undefined);
    // What the device cannot check itself (what is beside a point, the default button under a field named by ref) is read again.
    const facts = onScreen ? await this.judge.factsNow(this.chat, points.length > 0 || byRef(raw)) : undefined;
    const held = this.holds(index, step, facts);
    if (held) return held;
    // Keys go where the keyboard is: what had it, and what Return would press, are checked again as they are pressed.
    if (facts && !points.length && !byRef(raw)) expect.keys = keysOf(facts);
    this.expects.set(raw, expect);
    return undefined;
  }

  /**
   * A step in a chat where no step is asked or judged, about to go. The
   * first step of the run that acts, when the call was judged on the
   * screen as KOS last left it, is held to that look: a point must still
   * hold what was stamped (where the look listed nothing there, nothing the
   * gate would hold), and keys go with what had the keyboard on the card's
   * look. A read or a wait before it changes none of that: the facts are
   * the card's, never a later look's. After an earlier step that acted the
   * stamp is known to be old, and the owner approved the run as it was
   * written.
   */
  private async approvedStill(index: number, raw: Record<string, unknown>, first: boolean): Promise<string | undefined> {
    if (!first || !this.look) return undefined;
    const { facts } = this.look;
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

  /**
   * A step run on the owner's recorded yes, about to go. The first thing
   * done on that yes is held to its card whatever happened meanwhile: the
   * owner may have taken minutes, and on a watched screen the stream was
   * off while they decided. Unless the chat's screen is known to be the
   * card's still, it is read again: a point must hold what was stamped,
   * and keys must go where the keyboard was and press what Return pressed
   * then. Anything else is not what the owner approved. A read or a wait
   * before it is not a step done: the act after it is still the first, and
   * the screen is read again for it. After an earlier step that acted the
   * screen is known to have moved, and the owner approved the run as it
   * was written.
   */
  private async heldToCard(index: number, raw: Record<string, unknown>, card: { facts: ScreenFacts | undefined; unmoved: boolean }, first: boolean): Promise<string | undefined> {
    if (!first) return undefined;
    const now = card.unmoved && !this.idled ? card.facts : await this.judge.factsNow(this.chat, true);
    const expect: StepExpect = {};
    for (const point of pointsOf(raw)) {
      const stamped = readTarget(raw[point.field]);
      const target = await this.judge.atNow(this.chat, point);
      if (stamped ? !same(stamped, target) : target !== undefined && stepGate({ ...raw, [point.field]: target }, now, this.intent) !== false) return notApprovedText(index);
      expect[point.field === "origin" ? "from" : "point"] = target ?? NOTHING_LISTED;
    }
    if (!byRef(raw) && !expect.point && !expect.from && needsScreen(raw)) {
      const then = card.facts ? keysOf(card.facts) : {};
      const keys = now ? keysOf(now) : {};
      if (!same(then.focused, keys.focused) || !same(then.default, keys.default)) return notApprovedText(index);
      expect.keys = then;
    }
    this.expects.set(raw, expect);
    return undefined;
  }

  /** Whether this step runs as approved: on the owner's recorded yes, or in a chat where the device's own consent covers every step. */
  wasApproved(step: unknown): boolean {
    return this.approved.has(step);
  }

  /** What the step was judged to act on, for the device to check; nothing for one that was not judged here. */
  expectOf(step: object): StepExpect {
    return this.expects.get(step) ?? {};
  }
}
