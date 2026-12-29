import { type ReactElement, useContext } from "react";
import { AnimatePresence, m } from "motion/react";

import { turnFoot, workingLine } from "@kos/shared";
import { Elapsed, KosLink, listItem, Markdown, Pill, stoppingWords, type Stopping, TurnTokens, WorkingDots } from "@kos/kit";
import { OriginLine } from "./OriginLine.js";
import { hrefFor } from "./routes.js";
import { TurnSteps, type TurnItem } from "./TurnSteps.js";
import type { CongregationMember, Live, LiveStep } from "./progress.js";

/**
 * A turn while it is still happening.
 *
 * Its steps and thoughts are one chip, and each thing the owner says
 * meanwhile stands where it was heard, in the same shapes the finished
 * transcript uses, so the turn does not rearrange itself when it lands. The
 * reply streams in underneath.
 */

/** The one-line account of a roster: who is done, who is still at it. */
export function congregationHead(members: CongregationMember[]): string {
  const done = members.filter((m) => m.status === "done").length;
  const failed = members.filter((m) => m.status === "failed").length;
  const working = members.length - done - failed;
  const noun = members.length === 1 ? "chat" : "chats";
  const tail = failed > 0 ? `, ${failed} failed` : "";
  if (working === 0) return `Gathered from ${members.length} ${noun}${tail}`;
  return `Gathering from ${members.length} ${noun}, ${done} done, ${working} working${tail}`;
}

/**
 * Who this turn is waiting on. Each row links to the member's own chat, so
 * the owner can watch any one of them rather than only the count.
 */
function Congregation({ members }: { members: CongregationMember[] }): ReactElement {
  return (
    <div className="congregation">
      <div className="congregation-head">{congregationHead(members)}</div>
      {members.map((member) => (
        <div className="congregation-row" key={member.id}>
          <a className="congregation-title" href={hrefFor({ name: "chats", id: member.id })}>
            {member.title}
          </a>
          <Pill tone={member.status === "done" ? "ok" : member.status === "failed" ? "warn" : "accent"}>{member.status}</Pill>
        </div>
      ))}
    </div>
  );
}

/** The reply as it streams: words of a turn joined midway are a fragment, and not drawn as one. */
const answeringNow = (live: Live): boolean => live.text !== "" && !live.resumed;

type Said = Extract<LiveStep, { kind: "said" }>;

/** What each step at work was last made into: progress makes a step anew when it has news, so the rest keep their rows. */
const items = new WeakMap<LiveStep, { over: boolean; item: TurnItem }>();
function itemOf(step: Exclude<LiveStep, Said>, over: boolean): TurnItem {
  const last = items.get(step);
  if (last?.over === over) return last.item;
  const item = keptAs(step, over);
  items.set(step, { over, item });
  return item;
}

/** A step at work as the transcript will keep it. A turn that is over has its kept copy on the way: a step it had not ended by then stays as it was, for that to say. */
function keptAs(step: Exclude<LiveStep, Said>, over: boolean): TurnItem {
  if (step.kind === "reasoning") return step;
  const { done, tool, input, isError, summary, result, frameId, startedAt, ms, waitedMs, held, outcome, pendingId } = step;
  return {
    kind: "tool",
    name: tool,
    summary,
    args: input ?? {},
    ...(done ? { result: result ?? "" } : over ? { cut: true } : {}),
    ...(outcome !== undefined ? { outcome } : {}),
    ...(pendingId !== undefined ? { pendingId } : {}),
    ...(isError ? { isError } : {}),
    ...(frameId !== undefined ? { frameId } : {}),
    ...(startedAt !== undefined ? { startedAt } : {}),
    ...(ms !== undefined ? { ms } : {}),
    ...(waitedMs !== undefined ? { waitedMs } : {}),
    ...(held ? { held } : {}),
  };
}

/**
 * `placeOf` names each stretch of steps by its place in the chat: the first
 * is the turn's own, and each thing the owner said on the way starts another.
 */
export function LiveTurn({ live, placeOf }: { live: Live; placeOf: (saidBefore: number) => string }): ReactElement {
  const answering = answeringNow(live);
  // One chip a turn; the owner's words stand where the turn took them in, the place the transcript keeps them, so nothing moves when the turn lands.
  const over = live.ended === true;
  const stretches: (Said | { kind: "steps"; items: TurnItem[]; place: string })[] = [];
  let said = 0;
  for (const step of live.steps) {
    const last = stretches.at(-1);
    if (step.kind === "said") {
      said += 1;
      stretches.push(step);
    } else if (last?.kind === "steps") last.items.push(itemOf(step, over));
    else stretches.push({ kind: "steps", items: [itemOf(step, over)], place: placeOf(said) });
  }
  // The newest is the turn at work, and so is one before it with a step still going.
  const newest = stretches.reduce((at, s, i) => (s.kind === "steps" ? i : at), -1);
  const runs = (items: readonly TurnItem[], i: number): boolean => !over && (i === newest || items.some((e) => e.kind === "tool" && e.result === undefined));
  return (
    <>
      <AnimatePresence initial={false}>
        {stretches.map((s, i) => (
          <m.div key={i} className={s.kind === "steps" ? "turn-steps" : "turn turn--you"} variants={listItem} initial="hidden" animate="show" layout="position">
            {s.kind === "steps" ? (
              <TurnSteps items={s.items} place={s.place} runs={runs(s.items, i)} />
            ) : (
              <>
                <div className="bubble bubble--you">
                  <Markdown text={s.text} />
                </div>
                {/* The line the kept message carries too, from the surface stored with it. */}
                {s.from && s.from !== "dashboard" && <OriginLine origin={{ via: s.from }} />}
              </>
            )}
          </m.div>
        ))}
      </AnimatePresence>

      {/* Above the reply, and kept while it streams: the combined answer is
          written from these, so the reader can see what it was made of. */}
      {live.congregation && <Congregation members={live.congregation.members} />}

      {answering && (
        // The reply as it is written, in the shape it will keep once it lands. Muted until the turn ends: words
        // a step follows are that step's narration, and move up to the steps rather than stay the reply.
        <div className="bubble bubble--kos">
          <Markdown text={live.text} />
        </div>
      )}
    </>
  );
}

/** What a running turn is at, in a word: its chip says the step. A turn joined midway may have said and done more than this page saw. */
function atNow(live: Live, waiting: boolean, card: boolean): string | null {
  const step = live.steps.some((s) => s.kind === "tool" && !s.done && !s.held);
  const words = answeringNow(live);
  return live.resumed && !step && !waiting ? "Still working" : turnFoot({ step, words, waiting, card });
}

/**
 * The working line: what the turn is at and for how long, until it ends.
 * Taken away as soon as words arrived, a turn that said "checking now" and
 * went on working looked finished for as long as the work took. In a chat it
 * stands under the messages that wait, just over the box (`CHAT_END`), and
 * how it stands is `workingLine`'s. With no turn yet, the words are on their way.
 * None while the ask it waits on is on its card.
 */
export function LiveFoot({
  live,
  waiting = false,
  card = false,
  stopping,
}: {
  live?: Live | undefined;
  /** The turn is held on the owner: an approval or a question is up. */
  waiting?: boolean;
  /** What it waits on is on a card in the thread. */
  card?: boolean;
  /** Stop was pressed here: said at once, until the turn ends. */
  stopping?: Stopping | undefined;
}): ReactElement | null {
  const line = workingLine({ link: useContext(KosLink), waiting, stopping: stopping !== undefined });
  const what = stopping ? stoppingWords(stopping) : live ? atNow(live, waiting, card) : waiting ? turnFoot({ step: false, words: false, waiting, card }) : "Sending";
  if (what === null) return null;
  return (
    <div className="bubble bubble--kos live live--foot">
      <div className="live-head" data-stopping={stopping}>
        {line !== "words" && <WorkingDots still={line === "still"} />}
        <span className="live-what">{what}</span>
        {line !== "words" && live && (
          <span className="live-end">
            <Elapsed since={live.since} still={line === "still"} />
            <TurnTokens use={live.tokens} />
          </span>
        )}
      </div>
    </div>
  );
}
