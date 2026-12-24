// Where a run's time went, model call by model call, from the host's own log.
//
// A host started with KOS_STEP_TIMES=1 writes a "[steps] {...}" line for each model call of an
// SDK turn: when it was asked, when the answer began and ended, and each tool call it made.

import { existsSync, readFileSync } from "node:fs";

const median = (xs) => {
  const s = xs.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (!s.length) return null;
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/** A chat's model calls since a moment, oldest first. */
export function stepsOf(logFile, chat, since) {
  if (!existsSync(logFile)) return [];
  return readFileSync(logFile, "utf8")
    .split("\n")
    .filter((l) => l.startsWith("[steps] "))
    .map((l) => {
      try {
        return JSON.parse(l.slice(8));
      } catch {
        return undefined;
      }
    })
    .filter((s) => s && s.chat === chat && s.asked >= since - 50)
    .map(({ chat: _chat, ...s }) => s);
}

/**
 * One run's wall time, split. `wait` is from the model being asked to its answer beginning (the
 * engine's send and the model's wait, which the stream cannot split); `write` from there to the
 * message's end; `dispatch` from the message's end to its first tool starting; `tool` the tools
 * themselves, of which `gate` is KOS's own before and after the tool ran and `acting`/`capture` what the fake Mac spent answering;
 * `other` is the rest of the wall: before the first call is asked and after the last answers.
 */
export function split(run) {
  const steps = run.model ?? [];
  if (!steps.length || run.wall === null) return undefined;
  const sum = (f) => steps.reduce((n, s) => n + (f(s) ?? 0), 0) / 1000;
  const wait = sum((s) => s.began);
  const write = sum((s) => (s.ended ?? s.began) - s.began);
  const dispatch = sum((s) => (s.tools.length && s.ended !== undefined ? Math.max(0, s.tools[0].at - s.ended) : 0));
  const tool = sum((s) => s.tools.reduce((n, t) => n + t.ms, 0));
  // KOS's own part of a tool call: the gate before the tool runs, and what it keeps after.
  const gate = sum((s) => s.tools.reduce((n, t) => n + (t.ranMs === undefined ? 0 : t.ms - t.ranMs), 0));
  const device = (run.device ?? []).filter((c) => c.method !== "session.status");
  const capture = device.filter((c) => c.method === "screen.capture").reduce((n, c) => n + c.ms, 0) / 1000;
  const acting = device.filter((c) => c.method !== "screen.capture").reduce((n, c) => n + c.ms, 0) / 1000;
  return {
    calls: steps.length,
    tools: steps.reduce((n, s) => n + s.tools.length, 0),
    wait,
    write,
    dispatch,
    tool,
    gate,
    ...(device.length ? { capture, acting } : {}),
    other: Math.max(0, run.wall - wait - write - dispatch - tool),
    firstWait: steps[0].began / 1000,
    laterWait: median(steps.slice(1).map((s) => s.began / 1000)),
    firstToken: median(steps.map((s) => (s.firstToken ?? s.began) - s.began)) / 1000,
    // From the first tool call's arguments being whole to the message's end, and on to the tool starting: what an act started early would save.
    afterCall: median(steps.filter((s) => s.firstCall !== undefined && s.tools.length).map((s) => (s.tools[0].at - s.firstCall) / 1000)),
    input: steps.reduce((n, s) => n + (s.inputTokens ?? 0), 0),
    output: steps.reduce((n, s) => n + (s.outputTokens ?? 0), 0),
    pictureKb: median(steps.flatMap((s) => s.tools.filter((t) => t.pictureChars).map((t) => t.pictureChars / 1024))),
  };
}

const f = (x, d = 1) => (x === null || x === undefined ? "-" : Number(x).toFixed(d));

/** Every runner and task's split, the median over its passed runs, as a table. */
export function breakdown(files) {
  const runs = files.flatMap((x) => x.runs).filter((r) => r.ok && r.model?.length);
  const keys = [...new Set(runs.map((r) => `${r.runner} ${r.task}`))];
  const head = "| Runner, task | runs | wall s | model calls | tool calls | wait s | write s | dispatch s | tool s | of it gate s | of it device input, capture s | other s | first wait s | later wait s | first token s | call whole to tool start s | prompt tok/call | output tok/call | picture KB |";
  const rows = keys.map((key) => {
    const mine = runs.filter((r) => `${r.runner} ${r.task}` === key);
    const splits = mine.map(split).filter(Boolean);
    const m = (g) => median(splits.map(g));
    return `| ${key} | ${mine.length} | ${f(median(mine.map((r) => r.wall)))} | ${f(m((s) => s.calls), 0)} | ${f(m((s) => s.tools), 0)} | ${f(m((s) => s.wait))} | ${f(m((s) => s.write))} | ${f(m((s) => s.dispatch), 2)} | ${f(m((s) => s.tool))} | ${f(m((s) => s.gate), 2)} | ${splits[0]?.capture === undefined ? "-" : `${f(m((s) => s.acting), 2)}, ${f(m((s) => s.capture), 2)}`} | ${f(m((s) => s.other))} | ${f(m((s) => s.firstWait), 2)} | ${f(m((s) => s.laterWait), 2)} | ${f(m((s) => s.firstToken), 2)} | ${f(m((s) => s.afterCall), 2)} | ${f(m((s) => s.input / s.calls), 0)} | ${f(m((s) => s.output / s.calls), 0)} | ${f(m((s) => s.pictureKb), 0)} |`;
  });
  return [head, `|${" --- |".repeat(head.split("|").length - 2)}`, ...rows].join("\n");
}

/** One run's model calls, a line each. */
export function stepLines(run) {
  return (run.model ?? []).map((s) => {
    const tools = s.tools.map((t) => `${t.name} ${t.ms} ms${t.ranMs === undefined ? "" : ` (tool ${t.ranMs})`}${t.pictureChars ? ` (${Math.round(t.pictureChars / 1024)} KB)` : ""}`).join(", ");
    return `    call ${s.n}: wait ${s.began} ms, first token +${(s.firstToken ?? s.began) - s.began}, written +${(s.ended ?? s.began) - s.began}, ${s.inputTokens ?? "?"} in (${s.cachedTokens ?? "?"} cached), ${s.outputTokens ?? "?"} out${tools ? `; ${tools}, started +${s.tools[0].at - (s.ended ?? 0)} after the message` : ""}`;
  });
}
