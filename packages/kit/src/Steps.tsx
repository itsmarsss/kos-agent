import { formatDuration, stepsChip, stepsShown, STEP_WORDS, type StepSaid } from "@kos/shared";
import { AnimatePresence, m } from "motion/react";
import { useContext, type ReactElement, type ReactNode } from "react";

import { ChevronDown, ChevronRight, StepsIcon } from "./icons.js";
import { Collapse, KosLink, useNow } from "./kit.js";
import { inPlace, spring } from "./motion.js";

/** A row the chip opens to: a step, or a thought between two of them. */
export interface StepsRow extends StepSaid {
  /** Its own in the turn, and the same once the turn is kept. */
  key: string;
  /** How long it took, in words; at work, when it began instead, epoch ms. */
  took?: string | null | undefined;
  since?: number | undefined;
  /** What KOS thought or said between its steps: no step, so not counted. */
  thought?: boolean;
  /** Its words drawn another way than plainly, a path in them a link. */
  words?: ReactNode;
  /** What stands under its pointer. */
  title?: string;
  /** What it opens to; a row with none is only read, and its long words wrap. */
  detail?: ReactNode;
}

/** Which rows are open, where the surface keeps it. */
export interface OpenRows {
  has: (key: string) => boolean;
  toggle: (key: string) => void;
}

const NONE_OPEN: OpenRows = { has: () => false, toggle: () => undefined };

/**
 * A turn's steps, one capsule chip that opens to their rows, on every
 * surface (`steps` in shared's chatpieces.json): while the turn `runs`, the
 * step it is on, in the accent; over, how many, and how many did not end
 * well. A step that waits on the owner is on neither until it is decided:
 * its ask says it. `children` is what the steps left to see (pictures, an
 * artifact), under the chip whether it is open or not.
 */
export function Steps({ rows, runs = false, open, onOpen, opened = NONE_OPEN, children }: { rows: readonly StepsRow[]; runs?: boolean; open: boolean; onOpen: () => void; opened?: OpenRows; children?: ReactNode }): ReactElement | null {
  const chip = stepsChip(rows.filter((r) => !r.thought), { runs, open });
  if (!chip) return null;
  const says = chip.parts.map((p) => p.text).join(", ");
  return (
    <div className="steps">
      <m.button type="button" className="steps-chip" data-lit={chip.lit || undefined} aria-expanded={open} aria-label={chip.lit && !open ? `Steps, now: ${says}` : says} onClick={onOpen} layout="size" transition={spring} style={{ borderRadius: 999 }}>
        <m.span className="steps-icon" layout="position" transition={spring}>
          <StepsIcon size={12} title="" />
        </m.span>
        <AnimatePresence mode="popLayout" initial={false}>
          <m.span key={says} className="steps-says" layout="position" initial={{ opacity: 0 }} animate={{ opacity: 1, transition: inPlace.enter }} exit={{ opacity: 0, transition: inPlace.exit }} transition={spring}>
            {chip.parts.map((p, i) => (
              <span key={p.text} data-tone={p.tone}>
                {i > 0 && " · "}
                {p.text}
              </span>
            ))}
          </m.span>
        </AnimatePresence>
        <m.span className="steps-icon" layout="position" initial={false} animate={{ rotate: open ? 180 : 0 }} transition={spring}>
          <ChevronDown size={12} title="" />
        </m.span>
      </m.button>
      <Collapse open={open}>
        {/* The role said again: with its numbers drawn off, Safari reads a list as none. */}
        <ol className="steps-rows" role="list" aria-label="Steps">
          {stepsShown(rows).map((r) => (
            <Row key={r.key} row={r} open={opened.has(r.key)} onToggle={() => opened.toggle(r.key)} />
          ))}
        </ol>
      </Collapse>
      {children}
    </div>
  );
}

/** How long a step has run, counting in whole seconds, from its first; out of KOS's reach it stands still, as the turn's own clock does. */
function Running({ since }: { since: number }): ReactElement | null {
  const now = useNow(useContext(KosLink) === "on");
  return now - since >= 1_000 ? <span className="steps-row-time">{formatDuration(now - since, true)}</span> : null;
}

function Row({ row, open, onToggle }: { row: StepsRow; open: boolean; onToggle: () => void }): ReactElement {
  const line = (
    <>
      <span className="steps-row-words">{row.words ?? row.what}</span>
      {row.running ? row.since !== undefined && <Running since={row.since} /> : row.took && <span className="steps-row-time">{row.took}</span>}
      {row.end && (
        <span className="steps-row-end" data-tone={row.end === "failed" ? "danger" : "muted"}>
          {STEP_WORDS[row.end]}
        </span>
      )}
    </>
  );
  const look = { className: "steps-row", "data-running": row.running || undefined, "data-thought": row.thought || undefined, title: row.title };
  if (row.detail === undefined) return <li {...look}>{line}</li>;
  return (
    <li>
      <button type="button" {...look} aria-expanded={open} onClick={onToggle}>
        {line}
        <m.span className="steps-icon" initial={false} animate={{ rotate: open ? 90 : 0 }} transition={spring}>
          <ChevronRight size={12} title="" />
        </m.span>
      </button>
      <Collapse open={open}>{row.detail}</Collapse>
    </li>
  );
}
