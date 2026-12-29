import { useCallback, useEffect, useRef, useState, type ReactElement } from "react";

import { pathsIn, stepAsked, stepEnd, stepLine, stepMechanics, stepTime, waitWords } from "@kos/shared";
import { StepPicture, Steps, type StepsRow, useEdgeFade } from "@kos/kit";

import type { ChatEvent } from "./api.js";
import { ArtifactStep, writtenArtifact } from "./ArtifactStep.js";
import { viewerKeys } from "./PendingAsk.js";
import { useNear } from "./near.js";
import { hrefFor } from "./routes.js";
import { useSignedUrl } from "./signed.js";
import { socket } from "./socket.js";
import { Thinking, ThoughtLines, thoughtPeek } from "./Thinking.js";

/**
 * A step's summary with the file it names openable: "Read blobs/verity/blob.md"
 * goes to the file, as it does from the Discord story. The row is a button,
 * so the path is a link in all but markup: it opens on its own click without
 * opening the row.
 */
function Summary({ text }: { text: string }): ReactElement {
  return (
    <>
      {pathsIn(text).map((run, i) =>
        run.path ? (
          <span
            key={i}
            role="link"
            tabIndex={0}
            className="step-path"
            title={`Open ${run.path}`}
            onClick={(e) => {
              e.stopPropagation();
              window.location.hash = hrefFor({ name: "files", path: run.path! });
            }}
            onKeyDown={(e) => {
              if (e.key !== "Enter") return;
              e.stopPropagation();
              window.location.hash = hrefFor({ name: "files", path: run.path! });
            }}
          >
            {run.text}
          </span>
        ) : (
          run.text
        ),
      )}
    </>
  );
}

/** A call as the transcript keeps it, or one still at work: with no result yet, `held` while it waits on the owner, and `cut` where its turn was over first and the kept copy, which says how it ended, is on its way. */
export type StepEvent = Extract<ChatEvent, { kind: "tool" }> & { kind: "tool"; held?: boolean; cut?: boolean };

/** Whether a call waits on the owner, or is not known to have run since it asked: on no chip. */
const isHeld = (e: StepEvent): boolean => e.held === true || stepAsked(e);

/**
 * A step's line: its summary where the summary says what it did ("Read
 * notes/todo.md"), and the tool's words with what it was done to where the
 * summary is only the tool's name and its arguments ("secrets.write:
 * handle=...").
 */
export function headline(event: Pick<StepEvent, "name" | "summary" | "args">): string {
  if (event.summary.trim() && !event.summary.startsWith(event.name)) return event.summary;
  const line = stepLine(event.name, event.args);
  return line.detail ? `${line.title}: ${line.detail}` : line.title;
}

type KeptItem = Extract<ChatEvent, { kind: "tool" | "reasoning" }>;

/** What a turn did and thought between two things said: its steps and the thoughts among them. */
export type TurnItem = StepEvent | Extract<ChatEvent, { kind: "reasoning" }>;

export const isTurnItem = (e: ChatEvent): e is KeptItem => e.kind === "tool" || e.kind === "reasoning";

/** Whether an event is the owner's own words, which start another count of chips. */
const isOwners = (e: ChatEvent): boolean => e.kind === "message" && e.role === "you" && e.unsent === undefined;

/**
 * A chat's events with each run of steps and thoughts as one stretch, by the
 * index of its first; and the place the next one takes, which is the running
 * turn's, `said` of the owner's messages later. A place counts from the
 * owner's words before it, so it is the same drawn live and once kept.
 */
export function stretchesOf(events: readonly ChatEvent[], chat: string, ownerAbove: number): { at: ReadonlyMap<number, { items: TurnItem[]; place: string }>; next: (said: number) => string } {
  const at = new Map<number, { items: TurnItem[]; place: string }>();
  let owner = ownerAbove;
  let chip = 0;
  let open: TurnItem[] | undefined;
  events.forEach((e, i) => {
    if (isTurnItem(e)) {
      if (!open) at.set(i, { items: (open = []), place: `${chat}:${owner}:${chip}` });
      if (e.kind === "tool" && !open.some((x) => x.kind === "tool")) chip += 1;
      open.push(e);
      return;
    }
    open = undefined;
    if (isOwners(e)) {
      owner += 1;
      chip = 0;
    }
  });
  return { at, next: (said) => `${chat}:${owner + said}:${said ? 0 : chip}` };
}

/** What a step's row opens to: the tool, what it was called with and what came back. */
function StepDetail({ event }: { event: StepEvent }): ReactElement {
  // A step said by what it is for keeps how it did it here, under the line.
  const mechanics = stepMechanics(event.name, event.args, viewerKeys());
  const parts: [string, string][] = [
    ["Tool", event.name],
    ...(mechanics ? [["Steps", mechanics] as [string, string]] : []),
    ["Arguments", JSON.stringify(event.args, null, 2)],
    ...(event.result !== undefined ? [[event.isError ? "Error" : "Result", event.result] as [string, string]] : []),
  ];
  return (
    <div className="step-detail">
      {event.waitedMs !== undefined && event.waitedMs >= 1_000 && <p className="step-waited">{waitWords(event.waitedMs)}</p>}
      {parts.map(([label, text]) => (
        <div key={label} className="step-part">
          <span className="step-label">{label}</span>
          <pre>{text}</pre>
        </div>
      ))}
    </div>
  );
}

/** A row as it was last made of an event, kept while the event is: events are never changed in place, so the same one makes the same row. */
const made = new WeakMap<TurnItem, { key: string; runs: boolean; row: StepsRow }>();
function rowOf(event: TurnItem, key: string, runs: boolean): StepsRow {
  const last = made.get(event);
  if (last?.key === key && last.runs === runs) return last.row;
  const row = event.kind === "tool" ? stepRow(event, key, runs) : thoughtRow(event.text, key);
  made.set(event, { key, runs, row });
  return row;
}

const thoughtRow = (text: string, key: string): StepsRow => ({
  key,
  what: text,
  thought: true,
  words: (
    <>
      Thought<span className="step-peek">{thoughtPeek(text)}</span>
    </>
  ),
  detail: <ThoughtLines text={text} />,
});

/** What a step saw, asked of KOS as it comes near the window. */
function StepShot({ id, caption, at }: { id: number; caption: string; at: number | undefined }): ReactElement {
  const frame = useRef<HTMLButtonElement>(null);
  const address = `/api/frames/${id}`;
  const [loaded, setLoaded] = useState(false);
  /** The address that failed: not drawn while a fresh one is asked for. */
  const [failed, setFailed] = useState<string>();
  const [lost, setLost] = useState(false);
  // Once it is here its address may lapse: one drawn again later asks for its own.
  const { src, again, refused, afresh } = useSignedUrl(address, !loaded && !lost, useNear(frame, "600px"));
  const drawn = src === failed ? undefined : src;
  const gone = lost || (refused && drawn === undefined);
  const onError = (): void => {
    setFailed(src);
    setLost(!again());
  };
  // KOS may only have been away, as through a restart: asked again once it is back, whether or not it was said to be gone by then.
  useEffect(() => {
    if (loaded) return;
    let up: boolean | undefined;
    return socket.onState((now) => {
      const back = now && up === false;
      up = now;
      if (!back) return;
      setFailed(undefined);
      setLost(false);
      afresh();
    });
  }, [loaded, afresh]);
  return <StepPicture ref={frame} src={drawn} gone={gone} address={address} caption={caption} at={at} onLoad={() => setLoaded(true)} onError={onError} />;
}

/** Every picture of a turn's: rows of them on a desk, one row on a phone, which scrolls and fades where there are more. */
function StepShots({ of }: { of: readonly StepEvent[] }): ReactElement {
  const row = useEdgeFade<HTMLDivElement>();
  return (
    <div ref={row} className="step-pictures">
      {of.map((e) => (
        <StepShot key={e.frameId} id={e.frameId!} caption={e.summary} at={e.startedAt} />
      ))}
    </div>
  );
}

/**
 * A step as its row says it: how it ended from what came back, and never
 * from a hope. KOS.md: a held call must never look as if it ran, so one the
 * owner has not decided is `held`, on no chip.
 */
function stepRow(event: StepEvent, key: string, runs: boolean): StepsRow {
  const running = event.result === undefined && (runs || event.cut === true);
  const end = running ? undefined : stepEnd(event);
  const what = headline(event);
  return {
    key,
    what,
    words: <Summary text={what} />,
    title: event.name,
    held: isHeld(event),
    ...(end ? { end } : {}),
    ...(running ? { running, since: event.startedAt } : { took: stepTime(event.ms) }),
    detail: <StepDetail event={event} />,
  };
}

/** The chips and rows opened in this page, by place, kept while it is open: a chip left open stays so as its turn ends and the kept one takes its place. */
const opened = new Set<string>();

/**
 * What a turn did between two things said, as one chip (the kit's Steps):
 * its steps, and among them what KOS thought or said on the way. A thought
 * with no step beside it is its own line. What the steps saw and the
 * artifacts they wrote stand under the chip, open or not: the first is the
 * evidence for the reply, the second is what the owner came for.
 *
 * `place` is the chip's own in its chat, the same while the turn runs and
 * once it is kept.
 */
export function TurnSteps({ items, place, runs = false }: { items: readonly TurnItem[]; place: string; runs?: boolean }): ReactElement {
  const [, draw] = useState(0);
  const toggle = useCallback((key: string): void => {
    if (!opened.delete(key)) opened.add(key);
    draw((n) => n + 1);
  }, []);
  const shown = items.filter((e): e is StepEvent => e.kind === "tool" && !isHeld(e));
  if (!shown.length) {
    return (
      <>
        {items.map((e, i) => e.kind === "reasoning" && <Thinking key={i} text={e.text} />)}
      </>
    );
  }
  let step = 0;
  let thought = 0;
  const rows = items.map((e) => rowOf(e, e.kind === "tool" ? `${place}/${step++}` : `${place}/${step}t${thought++}`, runs));
  const pictures = shown.filter((e) => e.frameId !== undefined);
  return (
    <Steps rows={rows} runs={runs} open={opened.has(place)} onOpen={() => toggle(place)} opened={{ has: (key) => opened.has(key), toggle }}>
      {pictures.length > 0 && <StepShots of={pictures} />}
      {shown.map((e, i) => {
        const art = writtenArtifact(e);
        return art && <ArtifactStep key={i} art={art} />;
      })}
    </Steps>
  );
}
