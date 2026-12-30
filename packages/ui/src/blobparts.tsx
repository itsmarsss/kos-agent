import { useCallback, useEffect, useRef, useState, type ReactElement, type ReactNode } from "react";
import { Tag, toast, When } from "@kos/kit";

import { titleOf } from "./AgentEditor.js";
import { api } from "./api.js";
import { capWords, type LastRun } from "./blobstate.js";
import { lastRunWords } from "./schedulewords.js";
import { groupsOf } from "./ToolPicker.js";

/**
 * What the Blobs list and a blob's own page share beyond its state: the Last
 * run fact, and Run now, with the one toast that says how the run went.
 */

/** What a blob's Delete asks. */
export const deleteAsks = (title: string): string => `Delete ${title}? Its thread stays as a chat.`;

/** The Last run fact: when, and that it failed when it did. */
export function lastRunFact(last: LastRun | null): ReactNode {
  if (!last || last.at === null) return last?.failed ? "Failed" : lastRunWords(null);
  return last.failed ? (
    <>
      <When at={last.at} /> · failed
    </>
  ) : (
    <When at={last.at} />
  );
}

/** What a blob may reach, as tags. No list is every tool; an empty one is none. */
export function ReachTags({ tools }: { tools: string[] | undefined }): ReactElement {
  if (!tools) return <Tag title="Every tool KOS has">Everything KOS can do</Tag>;
  if (tools.length === 0) return <Tag title="It can talk, and nothing else">No tools</Tag>;
  return (
    <>
      {groupsOf(tools).map((g) => (
        <Tag key={g.name} title={`${g.line} (${g.families.join(", ")})`}>
          {g.name}
        </Tag>
      ))}
    </>
  );
}

/** How soon after asking the list is read again, so a row turns Working while the run goes on. */
const SOON_MS = 600;

/**
 * Run a blob's schedule now. The run route answers once the run is done, so
 * the toast is a progress one that becomes how it went, never "is running"
 * over a run that failed at once. Which blobs are running from here is
 * kept, so their Run now and Delete wait.
 */
export function useRunNow(reload: () => void): { running: ReadonlySet<string>; run: (name: string) => void } {
  const [running, setRunning] = useState<ReadonlySet<string>>(new Set());
  const timers = useRef(new Set<number>());
  const live = useRef(true);
  const latest = useRef(reload);
  latest.current = reload;
  useEffect(() => {
    live.current = true;
    const pending = timers.current;
    return () => {
      live.current = false;
      for (const t of pending) window.clearTimeout(t);
      pending.clear();
    };
  }, []);

  const run = useCallback((name: string): void => {
    const title = titleOf(name);
    setRunning((was) => new Set([...was, name]));
    const work = api.runAgent(name).then(
      (r) => {
        if (!r.ok) throw new Error(capWords(r.error ?? "the run did not finish"));
        return r;
      },
      (err: unknown) => {
        throw new Error(capWords(err instanceof Error ? err.message : String(err)));
      },
    );
    const soon = window.setTimeout(() => {
      timers.current.delete(soon);
      latest.current();
    }, SOON_MS);
    timers.current.add(soon);
    void toast
      .promise(work, { pending: `Running ${title}`, success: `${title} ran`, error: `${title} failed` })
      .catch(() => undefined)
      .finally(() => {
        if (!live.current) return;
        setRunning((was) => new Set([...was].filter((n) => n !== name)));
        latest.current();
      });
  }, []);
  return { running, run };
}
