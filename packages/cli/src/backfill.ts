/**
 * `kos memory backfill`: log the turns a window's transcripts hold that
 * memory never got, and read them, through the running host (which holds
 * the store and the model routes). --dry-run says what it would do.
 */

export const BACKFILL_USAGE = "usage: kos memory backfill --from YYYY-MM-DD --to YYYY-MM-DD [--dry-run] [--chat <id>] [--batches <n>]";

export interface BackfillHost {
  post<T>(path: string, body?: unknown, timeoutMs?: number): Promise<T>;
}

interface ChatLine {
  id: string;
  title: string | null;
  turns: number;
  estimated: number;
  outside: number;
  skipped: Record<string, number>;
}

export interface DryRun {
  route: { provider: string; model: string } | null;
  estimate: { turns: number; estimated: number; events: number; outside: number; calls: number; inputTokens: number; outputTokens: number; costUSD?: number | null };
  chats: ChatLine[];
}

interface Report {
  logged: { turns: number; events: number };
  read: { batches: number; events: number; added: number; superseded: number; rejected: number; error?: string };
  unread: number;
}

/** How long the CLI waits on a run: embedding every turn and twenty reads of the cheap model. */
const RUN_MS = 30 * 60_000;

function skippedLine(skipped: Record<string, number>): string {
  const parts = Object.entries(skipped).map(([why, n]) => `${n} ${why}`);
  return parts.length ? `; skipped ${parts.join(", ")}` : "";
}

/** The dry run, a line per chat and the totals. */
export function renderDryRun(dry: DryRun): string[] {
  const lines = dry.chats.map((c) => {
    const placed = c.estimated ? ` (${c.estimated} timed by placement)` : "";
    const outside = c.outside ? `, ${c.outside} answers as outside text's` : "";
    return `${c.id}${c.title ? ` "${c.title}"` : ""}: ${c.turns} to log${placed}${outside}${skippedLine(c.skipped)}`;
  });
  const e = dry.estimate;
  const route = dry.route ? `${dry.route.provider}:${dry.route.model}` : "the cheap route";
  const cost = typeof e.costUSD === "number" ? `about $${e.costUSD.toFixed(2)}` : "cost unknown (no rate set for this model in Settings, Spend)";
  lines.push(
    `total: ${e.turns} turns, ${e.events} events (${e.estimated} turns timed by placement, ${e.outside} answers as outside text's)`,
    `reading: ${e.calls} extractor calls on ${route}, about ${e.inputTokens} input and ${e.outputTokens} output tokens, ${cost}`,
    "dry run: nothing written",
  );
  return lines;
}

function renderRun(r: Report): string[] {
  const lines = [
    `logged ${r.logged.turns} turns as ${r.logged.events} events`,
    `read ${r.read.events} events in ${r.read.batches} batches: ${r.read.added} claims added, ${r.read.superseded} replaced, ${r.read.rejected} refused`,
  ];
  if (r.read.error) lines.push(`stopped: ${r.read.error}`);
  lines.push(r.unread ? `${r.unread} events still to read: run it again to go on` : "done: nothing left to read");
  return lines;
}

export async function runMemoryBackfill(host: BackfillHost, flags: Record<string, string | boolean>, say: (line: string) => void): Promise<number> {
  const from = typeof flags.from === "string" ? flags.from : undefined;
  const to = typeof flags.to === "string" ? flags.to : undefined;
  if (!from || !to) {
    say(BACKFILL_USAGE);
    return 1;
  }
  const chat = typeof flags.chat === "string" ? flags.chat : undefined;
  const batches = typeof flags.batches === "string" ? Number(flags.batches) : undefined;
  if (batches !== undefined && (!Number.isInteger(batches) || batches < 1)) {
    say("--batches takes a whole number above zero");
    return 1;
  }
  const body = { from, to, ...(chat ? { chat } : {}), ...(batches ? { maxBatches: batches } : {}) };
  if (flags["dry-run"] === true) {
    for (const line of renderDryRun(await host.post<DryRun>("/api/memory/backfill", { ...body, dryRun: true }))) say(line);
    return 0;
  }
  const report = await host.post<Report>("/api/memory/backfill", body, RUN_MS);
  for (const line of renderRun(report)) say(line);
  return report.read.error ? 1 : 0;
}
