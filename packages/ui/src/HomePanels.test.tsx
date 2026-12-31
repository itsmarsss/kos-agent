// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { AgentInfo, HomeData } from "./api.js";
import { Unconfirmed } from "@kos/kit";
import type { PanelKind } from "@kos/shared";

import { agentSide, memoryNote, Panel, panelQuiet, runTick } from "./HomePanels.js";

/**
 * The memory and modules panels, and the decisions line in Needs you.
 *
 * A panel's job is to answer its question even when the answer is nothing,
 * so the empty states are tested as carefully as the full ones.
 */

function data(over: Partial<HomeData> = {}): HomeData {
  return {
    layout: { panels: [] },
    approvals: [],
    agents: [],
    runs: [],
    health: { checks: [] } as unknown as HomeData["health"],
    activity: [],
    pulse: [],
    projects: [],
    map: [],
    chats: [],
    crons: [],
    upcoming: [],
    spend: { models: [], byDay: [], dates: [], zoneUnknown: false },
    memory: { claims: 0, unread: 0, extraction: true, decisions: 0, jobs: [] },
    modules: { modules: [], builtins: [{ name: "tasks", description: "", enabled: true }] },
    ...over,
  };
}

function show(kind: "memory" | "modules" | "approvals" | "pulse" | "map" | "failures" | "schedule" | "spend" | "standing", d: HomeData, onGo = vi.fn()) {
  render(
    <Panel
      panel={{ id: kind, kind, span: "half" }}
      data={d}
      editing={false}
      onChange={() => {}}
      onOpenChat={() => {}}
      onGo={onGo}
      onDecide={() => {}}
      deciding={new Set()}
      onDismissFailure={() => {}}
      onOpenFailure={() => {}}
      onFixFailure={() => {}}
    />,
  );
  return onGo;
}

afterEach(cleanup);

describe("the blobs panel", () => {
  const agent = (over: Partial<AgentInfo>): AgentInfo => ({
    name: "price-watch",
    description: "Watches one listing",
    brief: "Watch it.",
    memory: "own",
    path: "agents/price-watch/agent.md",
    folder: "agents/price-watch",
    updatedAt: 1,
    conversationId: "agent:price-watch",
    thread: { id: "agent:price-watch", activity: "idle", unread: false, updatedAt: Date.now() - 120_000, lastSaid: null },
    ...over,
  });

  it("says there are none, and where they come from", () => {
    show("standing", data());
    expect(screen.getByText(/No blobs yet/)).toBeTruthy();
  });

  it("lists each with its face, what it is for and what it is up to, and opens its page", () => {
    show(
      "standing",
      data({
        standing: [
          agent({}),
          agent({ name: "recap", description: "Weekly recap", thread: { id: "agent:recap", activity: "working", unread: true, updatedAt: 1, lastSaid: "On it" } }),
          agent({ name: "saturdays", description: "Plans the evening", job: { id: 3, schedule: "0 9 * * 6", enabled: false, lastRunAt: null, nextRunAt: null } }),
        ],
      }),
    );
    expect(screen.getByText("Price watch").closest("a")?.getAttribute("href")).toBe("#/blobs/price-watch");
    expect(screen.getByText("on request")).toBeTruthy();
    expect(screen.getByText("working")).toBeTruthy();
    expect(screen.getByText("off")).toBeTruthy();
    expect(screen.getByRole("img", { name: /recap/i })).toBeTruthy();
    expect(screen.getByText("1")).toBeTruthy();
  });

  it("tells needs-you and a next run apart", () => {
    expect(agentSide(agent({ thread: { id: "a", activity: "needs-you", unread: true, updatedAt: 1, lastSaid: null } }))).toBe("needs you");
    expect(agentSide(agent({ job: { id: 1, schedule: "0 9 * * 1", enabled: true, lastRunAt: null, nextRunAt: Date.now() + 3_600_000 } }))).toMatch(/^next /);
    expect(agentSide(agent({ thread: { id: "a", activity: "idle", unread: false, updatedAt: Date.now() - 120_000, lastSaid: "Done" } }))).toBe("2m ago");
  });
});

describe("the memory panel", () => {
  it("says what memory holds and that its jobs are off", () => {
    show("memory", data({ memory: { claims: 12, unread: 3, extraction: true, decisions: 0, jobs: [{ id: 2, name: "kos.memory", enabled: false, lastRunAt: null }] } }));
    expect(screen.getByText("12")).toBeTruthy();
    expect(screen.getByText("claims")).toBeTruthy();
    expect(screen.getByText("Its schedules are off.")).toBeTruthy();
  });

  it("never says reading beside a background read that keeps failing", () => {
    const mem = { claims: 0, unread: 64, extraction: true, decisions: 0, jobs: [], lastRead: { at: 1, failed: true } };
    expect(memoryNote(mem, [], null)).toBe("Its schedules are off. The background read failed last time, so those messages stay unread; see Runs.");
    expect(memoryNote({ ...mem, extraction: false }, [], null)).toBe("Its schedules are off, and nothing reads what was said.");
  });

  it("names the jobs that are on and when one last ran", () => {
    show("memory", data({ memory: { claims: 1, unread: 0, extraction: false, decisions: 0, jobs: [
      { id: 2, name: "kos.memory", enabled: true, lastRunAt: Date.now() - 120_000 },
      { id: 3, name: "kos.dream", enabled: true, lastRunAt: null },
    ] } }));
    expect(screen.getByText(/Memory: Read, Memory: Tidy on, last ran 2m ago/)).toBeTruthy();
  });

  it("goes to the Memory page from its link", () => {
    const go = show("memory", data());
    screen.getByText("All").click();
    expect(go).toHaveBeenCalledWith("memory");
  });
});

describe("the modules panel", () => {
  it("names the built-ins when there are no workspace modules", () => {
    show("modules", data());
    expect(screen.getByText(/No workspace modules. Built in: tasks/)).toBeTruthy();
  });

  it("shows each module's state, and marks one that did not come up", () => {
    show("modules", data({ modules: { builtins: [], modules: [
      { name: "browser", description: "", dir: "modules/browser", enabled: true, connected: true, tools: ["a", "b"] },
      { name: "mail", description: "", dir: "modules/mail", enabled: true, connected: false, error: "spawn failed" },
      { name: "old", description: "", dir: "modules/old", enabled: false },
    ] } }));
    expect(screen.getByText("2 tools")).toBeTruthy();
    expect(screen.getByText("not connected")).toBeTruthy();
    expect(screen.getByText("off")).toBeTruthy();
  });
});

/*
 * The chart panels. Each must say when there is nothing to draw, and when
 * there is, carry its numbers somewhere a reader can get at them.
 */
describe("the charts", () => {
  it("draws the day as bars with the figures behind them, or says the day was quiet", () => {
    show("pulse", data());
    expect(screen.getByText("Nothing ran in the last day.")).toBeTruthy();
    cleanup();
    const hour = Math.floor(Date.now() / 3_600_000) * 3_600_000;
    show("pulse", data({ pulse: [{ hour, calls: 4, errors: 1 }] }));
    expect(screen.getByText("4 steps, 1 failed")).toBeTruthy();
    expect(screen.getByTitle(/4 steps, 1 failed/)).toBeTruthy();
    expect(document.querySelectorAll(".chart-col")).toHaveLength(24);
  });

  it("offers to open the chat KOS already has on a failure instead of starting another", () => {
    const failure = { key: "cron:1", label: "Nightly", streak: 2, error: "boom", since: Date.now(), lastAt: Date.now() };
    show("failures", data({ health: { ok: false, failing: [failure], recent: { total: 2, errors: 2, rate: 1 } } }));
    expect(screen.getByText("Fix")).toBeTruthy();
    cleanup();
    show("failures", data({ health: { ok: false, failing: [{ ...failure, fixing: { conversationId: "c9", activity: "working" } }], recent: { total: 2, errors: 2, rate: 1 } } }));
    expect(screen.queryByText("Fix")).toBeNull();
    expect(screen.getByText("Open").getAttribute("title")).toBe("KOS is on it");
    expect(screen.getByRole("img", { name: "working" })).toBeTruthy();
  });

  it("draws a failure as the kit's row: the name over the reason, then how long, then the one thing to do, last", () => {
    const onOpenFailure = vi.fn();
    const failure = { key: "cron:1", label: "Nightly", streak: 2, error: "boom", since: Date.now() - 3_600_000, lastAt: Date.now() };
    render(
      <Panel
        panel={{ id: "failures", kind: "failures", span: "half" }}
        data={data({ health: { ok: false, failing: [failure], recent: { total: 2, errors: 2, rate: 1 } } })}
        editing={false}
        onChange={() => {}}
        onOpenChat={() => {}}
        onGo={() => {}}
        onDecide={() => {}}
        deciding={new Set()}
        onDismissFailure={() => {}}
        onOpenFailure={onOpenFailure}
        onFixFailure={() => {}}
      />,
    );
    const row = document.querySelector<HTMLElement>(".list-rows--bare > .list-row")!;
    expect(row.querySelector(".list-row-title")?.textContent).toBe("Nightly");
    expect(row.querySelector(".list-row-meta")?.textContent).toBe("Boom");
    const trail = [...row.querySelector(".list-row-trail")!.children].map((e) => e.className);
    expect(trail).toEqual(["list-row-end", "list-row-action"]);
    expect(row.querySelector(".list-row-time")?.textContent).toMatch(/^2x · /);
    expect(row.querySelector(".list-row-action button")?.textContent).toBe("Fix");
    // Dismiss takes the time's place under a pointer: no column of its own is kept empty for it.
    expect(row.querySelector(".list-row-acts [aria-label='Dismiss']")).toBeTruthy();
    fireEvent.click(row.querySelector("[data-row-main]")!);
    expect(onOpenFailure).toHaveBeenCalledWith("cron:1");
  });

  it("keeps Dismiss in reach of a finger: a long press on a failure opens its menu, with no column of icons on the row", () => {
    vi.useFakeTimers();
    try {
      const onDismissFailure = vi.fn();
      const failure = { key: "cron:1", label: "Nightly", streak: 2, error: "boom", since: Date.now() - 3_600_000, lastAt: Date.now() };
      render(
        <Panel
          panel={{ id: "failures", kind: "failures", span: "half" }}
          data={data({ health: { ok: false, failing: [failure], recent: { total: 2, errors: 2, rate: 1 } } })}
          editing={false}
          onChange={() => {}}
          onOpenChat={() => {}}
          onGo={() => {}}
          onDecide={() => {}}
          deciding={new Set()}
          onDismissFailure={onDismissFailure}
          onOpenFailure={() => {}}
          onFixFailure={() => {}}
        />,
      );
      expect(screen.queryByRole("menu")).toBeNull();
      fireEvent.pointerDown(document.querySelector("[data-row-main]")!, { pointerType: "touch", clientX: 40, clientY: 60 });
      act(() => void vi.advanceTimersByTime(600));
      const menu = screen.getByRole("menu");
      fireEvent.click(within(menu).getByRole("menuitem", { name: "Dismiss" }));
      expect(onDismissFailure).toHaveBeenCalledWith("cron:1");
    } finally {
      vi.useRealTimers();
    }
  });

  it("titles a run's tick in Runs' words, never its stored status", () => {
    const at = Date.now();
    expect(runTick({ id: 1, kind: "chat", ref: "c1", status: "ok", error: null, startedAt: at, finishedAt: at, durationMs: 1 }).title).toMatch(/^Chat · Done · /);
    const tick = runTick({ id: 2, kind: "cron", ref: "3", status: "partial", error: "1 of 2 steps failed.", startedAt: at, finishedAt: at, durationMs: 1 });
    expect(tick).toMatchObject({ tone: "warn" });
    expect(tick.title).toMatch(/^Schedule · With errors: 1 of 2 steps failed\. · /);
  });

  it("counts nothing under the ticks when nothing failed", () => {
    show("failures", data({ health: { ok: true, failing: [], recent: { total: 20, errors: 0, rate: 0 } }, pulse: [] }), vi.fn());
    expect(screen.queryByText(/of the last 20 failed/)).toBeNull();
    cleanup();
  });

  it("never says everything is working beside steps that failed, and says what each figure counts", () => {
    const hour = Math.floor(Date.now() / 3_600_000) * 3_600_000;
    const onGo = vi.fn();
    show("failures", data({ health: { ok: true, failing: [], recent: { total: 20, errors: 0, rate: 0 } }, pulse: [{ hour, calls: 28, errors: 4 }] }), onGo);
    expect(screen.queryByText("Everything is working.")).toBeNull();
    expect(screen.queryByText(/Nothing is failing/)).toBeNull();
    expect(screen.getByText("Nothing failing now.")).toBeTruthy();
    // The figures and what each counts, no sentence round them.
    expect(document.querySelector(".panel-foot")?.textContent).toBe("0 of last 20 runs failed · 4 of 28 steps, 24h · Runs");
    fireEvent.click(screen.getByRole("button", { name: "Runs" }));
    expect(onGo).toHaveBeenCalledWith("history");
    cleanup();
    show("failures", data({ health: { ok: true, failing: [], recent: { total: 20, errors: 0, rate: 0 } }, pulse: [{ hour, calls: 28, errors: 0 }] }));
    expect(screen.getByText("Everything is working.")).toBeTruthy();
  });

  it("puts every recent run on the strip, coloured by how it went", () => {
    show("failures", data({
      health: { ok: true, failing: [], recent: { total: 2, errors: 1, rate: 0.5 } },
      runs: [
        { id: 2, kind: "cron", ref: "digest", status: "error", error: "timed out", startedAt: Date.now() },
        { id: 1, kind: "cron", ref: "digest", status: "ok", error: null, startedAt: Date.now() - 60_000 },
      ],
    }));
    const ticks = document.querySelectorAll(".chart-tick");
    expect(ticks).toHaveLength(2);
    // Oldest on the left.
    expect(ticks[0]?.className).toContain("chart-tick--ok");
    expect(ticks[1]?.className).toContain("chart-tick--danger");
    expect(ticks[1]?.getAttribute("title")).toContain("It took too long");
  });

  it("maps modules on one side of KOS and projects on the other, each with its state", () => {
    const go = show("map", data({
      projects: [{ slug: "garden", name: "Garden", type: "tracker", status: "active", lastTouchedAt: 0 }, { slug: "old", name: "Old", type: "tracker", status: "archived", lastTouchedAt: 0 }],
      map: [{ slug: "garden", threads: 2, working: 1, needsYou: 0, jobs: 1 }],
      modules: { builtins: [], modules: [{ name: "mail", description: "", dir: "m", enabled: true, connected: false, error: "down" }] },
    }));
    expect(screen.getByText("Garden")).toBeTruthy();
    expect(screen.queryByText("Old")).toBeNull();
    expect(screen.getByText("2 chats · 1 schedule · 1 working")).toBeTruthy();
    expect(screen.getByText("not connected")).toBeTruthy();
    expect(screen.getByText("1 working")).toBeTruthy();
    screen.getByText("mail").closest("g")?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(go).toHaveBeenCalledWith("settings", "modules");
    expect(screen.getByText("Garden").closest("a")?.getAttribute("href")).toBe("#/project/garden");
  });

  it("marks on the day line when each job is due, and says so on its row", () => {
    const at = Date.now() + 2 * 3_600_000;
    show("schedule", data({
      crons: [{ id: 7, name: "Digest", schedule: "0 9 * * *", type: "self_prompt", enabled: true }],
      upcoming: [{ id: 7, name: "Digest", at }],
    }));
    expect(document.querySelectorAll(".chart-dayline-run")).toHaveLength(1);
    expect(screen.queryByText("0 9 * * *")).toBeNull();
    expect(document.querySelector(".chart-dayline-run")?.getAttribute("title")).toContain("Digest at");
  });

  it("splits spend by day and by model, and leads with the cost", () => {
    show("spend", data({ spend: {
      models: [
        { provider: "anthropic", model: "big", inputTokens: 300, outputTokens: 100, cacheReadTokens: 0, reportedCostUSD: 0, reportedCalls: 0, unpricedCalls: 0, calls: 2, cost: 1.25 },
        { provider: "anthropic", model: "small", inputTokens: 50, outputTokens: 50, cacheReadTokens: 0, reportedCostUSD: 0, reportedCalls: 0, unpricedCalls: 0, calls: 9, cost: 0.25 },
      ],
      byDay: [{ day: "2026-12-16", inputTokens: 350, outputTokens: 150 }],
      dates: ["2026-12-10", "2026-12-11", "2026-12-12", "2026-12-13", "2026-12-14", "2026-12-15", "2026-12-16"], zoneUnknown: false,
    } }));
    // The host's seven days, the last one drawn with its tokens, whatever day the reader's clock says it is.
    expect(document.querySelectorAll(".chart-col")).toHaveLength(7);
    expect(document.querySelector('[title^="2026-12-16: 350 in"]')).not.toBeNull();
    expect(document.querySelector('[title^="2026-12-10: 0 in"]')).not.toBeNull();
    expect(screen.getByText("big")).toBeTruthy();
    expect(screen.getByText("80%")).toBeTruthy();
    expect(screen.getByText("20%")).toBeTruthy();
    expect(screen.getByText("$1.50")).toBeTruthy();
  });

  it("says the days are UTC's when the profile names no time zone", () => {
    show("spend", data({ spend: { models: [{ provider: "anthropic", model: "big", inputTokens: 300, outputTokens: 100, cacheReadTokens: 0, reportedCostUSD: 0, reportedCalls: 0, unpricedCalls: 0, calls: 2, cost: 1 }], byDay: [], dates: ["2026-12-16"], zoneUnknown: true } }));
    expect(screen.getByText(/Days in UTC/)).toBeTruthy();
  });

  it("offers to set rates when no model is priced, and opens Usage's Rates pane", () => {
    const go = show("spend", data({ spend: {
      models: [{ provider: "anthropic", model: "big", inputTokens: 300, outputTokens: 100, cacheReadTokens: 0, reportedCostUSD: 0, reportedCalls: 0, unpricedCalls: 2, calls: 2 }],
      byDay: [],
      dates: ["2026-12-10", "2026-12-11", "2026-12-12", "2026-12-13", "2026-12-14", "2026-12-15", "2026-12-16"], zoneUnknown: false,
    } }));
    screen.getByText("Set rates").click();
    expect(go).toHaveBeenCalledWith("usage", "rates");
    screen.getByText("All").click();
    expect(go).toHaveBeenLastCalledWith("usage");
  });
});

describe("Needs you", () => {
  it("counts memory decisions beside approvals and sends you to decide", () => {
    const go = show("approvals", data({ memory: { claims: 0, unread: 0, extraction: true, decisions: 2, jobs: [] } }));
    expect(screen.getByText("2")).toBeTruthy();
    screen.getByText(/2 memory decisions/).click();
    expect(go).toHaveBeenCalledWith("memory");
    expect(screen.queryByText("Nothing is waiting on you.")).toBeNull();
  });
});

describe("panels drawn from what an earlier visit kept", () => {
  const failure = { key: "cron:1", label: "Nightly", streak: 2, error: "boom", since: Date.now() - 3_600_000, lastAt: Date.now() };
  const ask = { id: 7, tool: "sql", args: { sql: "DELETE FROM notes" }, conversationId: "c1", createdAt: Date.now(), tier: "write" } as unknown as HomeData["approvals"][number];
  const panels = (stale: boolean): React.ReactElement => (
    <Unconfirmed when={stale}>
      {(["approvals", "failures"] as const).map((kind) => (
        <Panel
          key={kind}
          panel={{ id: kind, kind, span: "half" }}
          data={data({ approvals: [ask], health: { ok: false, failing: [failure], recent: { total: 2, errors: 2, rate: 1 } } })}
          editing={false}
          onChange={() => {}}
          onOpenChat={() => {}}
          onGo={() => {}}
          onDecide={() => {}}
          deciding={new Set()}
          onDismissFailure={() => {}}
          onOpenFailure={() => {}}
          onFixFailure={() => {}}
        />
      ))}
    </Unconfirmed>
  );
  const deciders = (): HTMLButtonElement[] => [/^Approve/, /^Deny/, "Fix", "Dismiss"].map((name) => screen.getByRole("button", { name }) as HTMLButtonElement);

  it("hold an ask's Approve and Deny and a failure's Fix and Dismiss until KOS has answered, then let them go", () => {
    const view = render(panels(true));
    for (const button of deciders()) {
      expect(button.disabled, button.textContent ?? "").toBe(true);
      expect(button.getAttribute("aria-busy")).toBe("true");
    }
    view.rerender(panels(false));
    for (const button of deciders()) {
      expect(button.disabled, button.textContent ?? "").toBe(false);
      expect(button.hasAttribute("aria-busy")).toBe(false);
    }
  });
});

describe("a panel with nothing to say", () => {
  const quiet = (kind: PanelKind, d: HomeData, unread = false): boolean => panelQuiet({ id: kind, kind, span: "half" }, d, unread);
  const calm = data({ health: { ok: true, failing: [], recent: { total: 4, errors: 0, rate: 0 } } });

  it("is quiet for every kind but Memory's counts, and says so for no kind that has something", () => {
    for (const kind of ["approvals", "agents", "standing", "failures", "pulse", "activity", "projects", "chats", "schedule", "spend", "modules", "note"] as const) expect(quiet(kind, calm), kind).toBe(true);
    expect(quiet("memory", calm)).toBe(false);
    expect(quiet("approvals", { ...calm, memory: { ...calm.memory, decisions: 1 } })).toBe(false);
    expect(quiet("chats", { ...calm, chats: [{ id: "a" }] as HomeData["chats"] })).toBe(false);
  });

  it("never holds Failed back while anything failed, a job, a run or one step, or while it is not known", () => {
    const hour = Math.floor(Date.now() / 3_600_000) * 3_600_000;
    const failure = { key: "cron:1", label: "Nightly", streak: 1, error: "boom", since: 0, lastAt: 0 };
    expect(quiet("failures", { ...calm, health: { ...calm.health, failing: [failure] } })).toBe(false);
    expect(quiet("failures", { ...calm, health: { ...calm.health, recent: { total: 4, errors: 1, rate: 0.25 } } })).toBe(false);
    expect(quiet("failures", { ...calm, pulse: [{ hour, calls: 3, errors: 1 }] })).toBe(false);
    expect(quiet("failures", calm, true)).toBe(false);
  });
});
