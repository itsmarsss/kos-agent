// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { formatElapsed, KosLink } from "@kos/kit";

import { TurnSteps } from "./TurnSteps.js";
import type { CongregationMember, Live } from "./progress.js";
import { congregationHead, LiveFoot, LiveTurn as Steps } from "./LiveTurn.js";

/** A turn as the chat draws it: its steps and words, and the working line until it ends. */
function LiveTurn({ live, ...foot }: Parameters<typeof LiveFoot>[0] & { live: Live }) {
  return (
    <>
      <Steps live={live} placeOf={(said) => `t${test}:${said}`} />
      {!live.ended && <LiveFoot live={live} {...foot} />}
    </>
  );
}


/** A place of its own for each test: a chip left open in one is open for as long as the page is. */
let test = 0;
beforeEach(() => void (test += 1));

const base: Live = { steps: [], text: "", since: Date.now() };

describe("LiveTurn states", () => {
  afterEach(cleanup);

  it("says it is thinking when nothing else is happening", () => {
    render(<LiveTurn live={base} />);
    expect(screen.getByText("Thinking")).toBeTruthy();
  });

  it("stands still out of KOS's reach, and goes on once it answers again", () => {
    vi.useFakeTimers();
    try {
      const live: Live = { ...base, text: "On it", since: Date.now() - 36_000 };
      const at = (link: "on" | "away") => (
        <KosLink.Provider value={link}>
          <LiveTurn live={live} />
        </KosLink.Provider>
      );
      const { container, rerender } = render(at("on"));
      const now = (): (string | undefined)[] => [container.querySelector(".live-what")?.textContent ?? "", container.querySelector(".live-elapsed")?.textContent ?? "", container.querySelector<HTMLElement>(".live-dots")?.dataset.still];
      expect(now()).toEqual(["Working", "36s", undefined]);
      rerender(at("away"));
      act(() => void vi.advanceTimersByTime(20_000));
      expect(now()).toEqual(["Working", "36s", "true"]);
      rerender(at("on"));
      act(() => void vi.advanceTimersByTime(1_000));
      expect(now()).toEqual(["Working", "57s", undefined]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("names the step at work on its chip, and only that it works at its foot", () => {
    render(
      <LiveTurn
        live={{
          ...base,
          steps: [
            {
              kind: "tool",
              tool: "pages.list",
              summary: "List pages",
              done: false,
              isError: false,
            },
          ],
        }}
      />,
    );
    expect(screen.getByRole("button", { name: "Steps, now: List pages" })).toBeTruthy();
    expect(screen.getByText("Working")).toBeTruthy();
  });

  it("shows the owner's mid-turn words between the steps, where the turn took them in", () => {
    const tool = (tool: string, summary: string) => ({ kind: "tool" as const, tool, summary, done: true, isError: false });
    const { container } = render(
      <LiveTurn live={{ ...base, steps: [tool("chrome.start", "Start in Chrome"), { kind: "said", text: "skip the ebooks", from: "discord" }, tool("chrome.act", "Search")] }} />,
    );
    const said = container.querySelector(".turn--you");
    expect(said?.textContent).toContain("skip the ebooks");
    expect(said?.textContent).toContain("via Discord");
    const text = container.textContent ?? "";
    // The chip before them is over, and the one after them is the turn's now.
    expect(text.indexOf("1 step")).toBeLessThan(text.indexOf("skip the ebooks"));
    expect(text.indexOf("skip the ebooks")).toBeLessThan(text.indexOf("Search"));
  });

  it("stops saying thinking once the reply is arriving", () => {
    // Streaming prose under a "thinking" label says something untrue about
    // what the model is doing.
    const { container } = render(
      <LiveTurn live={{ ...base, text: "Here is the answer" }} />,
    );
    expect(screen.queryByText("Thinking")).toBeNull();
    expect(container.textContent).toContain("Here is the answer");
  });

  /*
   * Words after steps, the turn still going: "Building page 1 now." and then
   * minutes of work. With the foot dropped once text arrived, the turn looked
   * finished for all of them.
   */
  it("keeps working at the foot after text, until the turn ends", () => {
    const live: Live = {
      ...base,
      steps: [
        { kind: "tool", tool: "shell.run", summary: "count books", done: true, isError: false },
        { kind: "tool", tool: "sql", summary: "SELECT 17", done: true, isError: false },
      ],
      text: "Data check first: 17 books. Building page 1 now.",
    };
    const { container, rerender } = render(<LiveTurn live={live} />);
    const children = [...container.children];
    const foot = children.at(-1);
    expect(foot?.querySelector(".live-dots")).toBeTruthy();
    expect(foot?.querySelector(".live-what")?.textContent).toBe("Working");
    expect(foot?.querySelector(".live-elapsed")).toBeTruthy();
    expect(children.at(-2)?.textContent).toContain("Building page 1 now.");

    rerender(
      <LiveTurn
        live={{
          ...live,
          steps: [
            ...live.steps,
            { kind: "tool", tool: "pages.write", summary: "page 1", done: false, isError: false },
          ],
        }}
      />,
    );
    expect(container.lastElementChild?.querySelector(".live-what")?.textContent).toBe("Working");

    rerender(<LiveTurn live={{ ...live, ended: true }} />);
    expect(container.querySelector(".live-dots")).toBeNull();
    expect(container.textContent).toContain("Building page 1 now.");
  });

  it("says Stopping once Stop is pressed, with no dots or clock, and that KOS has not answered when it is late", () => {
    const live: Live = { ...base, text: "Half an essay", steps: [{ kind: "tool", tool: "shell.run", summary: "sleep 60", done: false, isError: false }] };
    const { container, rerender } = render(<LiveTurn live={live} stopping="pressed" />);
    const foot = (): Element | null | undefined => container.lastElementChild?.querySelector(".live-head");
    expect(foot()?.textContent).toBe("Stopping");
    expect(foot()?.children).toHaveLength(1);
    // What it had said and done stays on screen.
    expect(container.textContent).toContain("Half an essay");
    rerender(<LiveTurn live={live} stopping="late" />);
    expect(foot()?.textContent).toBe("Stopping, no answer from KOS yet");
    // Over the wait on the owner too: they pressed Stop on it.
    rerender(<LiveTurn live={live} waiting stopping="pressed" />);
    expect(foot()?.textContent).toBe("Stopping");
  });

  it("says it waits on the owner, with no dots or clock, while held on them", () => {
    // Suspended on an approval the turn is not running: a counting clock
    // under "Running ..." says KOS is busy when it is the owner's move.
    const live: Live = {
      ...base,
      steps: [{ kind: "tool", tool: "shell.run", summary: "rm build", done: false, isError: false }],
    };
    const { container, rerender } = render(<LiveTurn live={live} waiting />);
    const foot = container.lastElementChild;
    expect(foot?.querySelector(".live-what")?.textContent).toBe("Waiting on you");
    expect(foot?.querySelector(".live-dots")).toBeNull();
    expect(foot?.querySelector(".live-elapsed")).toBeNull();
    // Its card is in the thread, and says it.
    rerender(<LiveTurn live={live} waiting card />);
    expect(container.querySelector(".live-what")).toBeNull();

    rerender(<LiveTurn live={live} />);
    expect(container.lastElementChild?.querySelector(".live-what")?.textContent).toBe("Working");
    expect(container.querySelector(".live-dots")).toBeTruthy();
  });

  it("keeps finished tool calls visible while it thinks about the result", () => {
    const { container } = render(
      <LiveTurn
        live={{
          ...base,
          steps: [
            {
              kind: "tool",
              tool: "sql",
              summary: "SELECT 1",
              done: true,
              isError: false,
            },
          ],
        }}
      />,
    );
    expect(container.querySelector(".steps")?.textContent).toContain("SELECT 1");
    expect(screen.getByText("Thinking")).toBeTruthy();
  });

  /*
   * The same component the finished transcript uses. A running call that could
   * only be read as one line meant waiting for the turn to end to find out
   * what the agent had actually asked for.
   */
  it("lets a call still running be opened for its arguments", () => {
    const { container } = render(
      <LiveTurn
        live={{
          ...base,
          steps: [
            {
              kind: "tool",
              tool: "files.write",
              summary: "notes.md",
              done: false,
              isError: false,
              input: { path: "notes.md", content: "hello" },
            },
          ],
        }}
      />,
    );
    fireEvent.click(container.querySelector<HTMLElement>(".steps-chip")!);
    fireEvent.click(container.querySelector<HTMLElement>(".steps-row")!);
    expect(container.querySelector(".steps")?.textContent).toContain("notes.md");
    expect(container.querySelector(".steps")?.textContent).toContain("hello");
  });

  it("shows what a finished call returned", () => {
    const { container } = render(
      <LiveTurn
        live={{
          ...base,
          steps: [
            {
              kind: "tool",
              tool: "sql",
              summary: "SELECT 1",
              done: true,
              isError: false,
              input: { query: "SELECT 1" },
              result: "1 row",
            },
          ],
        }}
      />,
    );
    fireEvent.click(container.querySelector<HTMLElement>(".steps-chip")!);
    fireEvent.click(container.querySelector<HTMLElement>(".steps-row")!);
    expect(container.querySelector(".steps")?.textContent).toContain("1 row");
  });

  it("shows a thought as it streams", () => {
    const { container } = render(
      <LiveTurn
        live={{ ...base, steps: [{ kind: "reasoning", text: "Working it out" }] }}
      />,
    );
    expect(container.querySelector(".thinking")?.textContent).toContain(
      "Working it out",
    );
  });
});

describe("a turn's chip", () => {
  afterEach(cleanup);
  const tool = (over: object) => ({ kind: "tool" as const, tool: "shell.run", summary: "Run the checks", done: true, isError: false, ...over });

  it("leaves out a call the owner has not decided, and says one they refused did not run", () => {
    const at = (over: object): Live => ({ ...base, steps: [tool({ summary: "Read notes" }), tool(over)] });
    const { rerender } = render(<LiveTurn live={at({ done: false, held: true })} />);
    expect(screen.getByRole("button", { name: "1 step" })).toBeTruthy();
    rerender(<LiveTurn live={at({ result: "x", outcome: "denied" })} />);
    expect(screen.getByRole("button", { name: "2 steps, 1 denied" }).hasAttribute("data-lit")).toBe(false);
    // Left in the Inbox, it is still only asked for.
    rerender(<LiveTurn live={at({ result: "x", pendingId: "4" })} />);
    expect(screen.getByRole("button", { name: "1 step" })).toBeTruthy();
  });

  it("holds what KOS thought between its steps, stays open as the turn ends, and as its kept copy takes its place", () => {
    const steps = [{ kind: "reasoning" as const, text: "**Two** files to read" }, tool({ result: "ok" }), { kind: "reasoning" as const, text: "Now the checks" }, tool({ done: false })];
    const { container, rerender } = render(<LiveTurn live={{ ...base, steps }} />);
    expect(container.querySelector(".thinking")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Steps, now: Run the checks" }));
    const rows = (): (string | null)[] => [...container.querySelectorAll(".steps-row")].map((r) => r.textContent);
    const all = ["ThoughtTwo files to read", "Run the checks", "ThoughtNow the checks", "Run the checks"];
    expect(rows()).toEqual(all);
    rerender(<LiveTurn live={{ ...base, steps, ended: true }} />);
    expect(rows()).toEqual(all);
    cleanup();
    const kept = render(<TurnSteps place={`t${test}:0`} items={[{ kind: "tool", name: "shell.run", summary: "Run the checks", args: {}, result: "ok" }]} />);
    expect(kept.container.querySelector(".steps-chip")?.getAttribute("aria-expanded")).toBe("true");
  });
});

describe("joining a turn already in progress", () => {
  afterEach(cleanup);

  it("says it is still working rather than claiming to think", () => {
    render(<LiveTurn live={{ ...base, resumed: true }} />);
    expect(screen.getByText("Still working")).toBeTruthy();
  });

  it("withholds a reply it only has the middle of", () => {
    // After a reload the earlier deltas are gone, so showing what arrives next
    // would start the answer mid-sentence.
    const { container } = render(
      <LiveTurn live={{ ...base, resumed: true, text: "sentence" }} />,
    );
    expect(container.textContent).not.toContain("sentence");
    expect(screen.getByText("Still working")).toBeTruthy();
  });

  it("keeps its steps but stops saying it is working once the turn ends", () => {
    // The steps stay until the transcript that contains them arrives, so the
    // end of a turn does not flash an empty gap. What must go is the claim
    // that anything is still happening.
    const { container } = render(
      <LiveTurn
        live={{
          ...base,
          ended: true,
          steps: [
            {
              kind: "tool",
              tool: "sql",
              summary: "SELECT 1",
              done: true,
              isError: false,
            },
          ],
        }}
      />,
    );
    expect(screen.getByRole("button", { name: "1 step" })).toBeTruthy();
    expect(screen.queryByText("Thinking")).toBeNull();
    expect(container.querySelector(".live-dots")).toBeNull();
  });

  it("still shows tool calls it did see", () => {
    const { container } = render(
      <LiveTurn
        live={{
          ...base,
          resumed: true,
          steps: [
            { kind: "tool", tool: "sql", summary: "SELECT 1", done: true, isError: false },
          ],
        }}
      />,
    );
    expect(container.querySelector(".steps")?.textContent).toContain("SELECT 1");
  });
});

describe("a congregation", () => {
  afterEach(cleanup);

  const members: CongregationMember[] = [
    { id: "a", title: "Cost Angle", status: "done" },
    { id: "b", title: "Risk Angle", status: "working" },
  ];

  it("counts who is done and who is still working", () => {
    expect(congregationHead(members)).toBe("Gathering from 2 chats, 1 done, 1 working");
    expect(congregationHead([{ id: "a", title: "A", status: "done" }])).toBe(
      "Gathered from 1 chat",
    );
    expect(
      congregationHead([
        { id: "a", title: "A", status: "done" },
        { id: "b", title: "B", status: "failed" },
      ]),
    ).toBe("Gathered from 2 chats, 1 failed");
    expect(
      congregationHead([
        { id: "a", title: "A", status: "working" },
        { id: "b", title: "B", status: "failed" },
      ]),
    ).toBe("Gathering from 2 chats, 0 done, 1 working, 1 failed");
  });

  it("lists each member with a link to its chat, above the reply", () => {
    const { container } = render(
      <LiveTurn live={{ ...base, congregation: { members }, text: "Combined answer" }} />,
    );
    expect(screen.getByText("Gathering from 2 chats, 1 done, 1 working")).toBeTruthy();
    const link = screen.getByText("Risk Angle").closest("a");
    expect(link?.getAttribute("href")).toBe("#/chats/b");
    expect(container.querySelector(".pill--accent")?.textContent).toBe("working");
    expect(container.querySelector(".pill--ok")?.textContent).toBe("done");

    // The roster sits above the streaming reply, not in place of it.
    const roster = container.querySelector(".congregation")!;
    const bubble = container.querySelector(".bubble--kos")!;
    expect(bubble.textContent).toContain("Combined answer");
    expect(roster.compareDocumentPosition(bubble) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("marks a member that failed without hiding the others", () => {
    const { container } = render(
      <LiveTurn
        live={{
          ...base,
          congregation: {
            members: [
              { id: "a", title: "A", status: "done" },
              { id: "b", title: "B", status: "failed" },
            ],
          },
        }}
      />,
    );
    expect(container.querySelector(".pill--warn")?.textContent).toBe("failed");
    expect(screen.getByText("Gathered from 2 chats, 1 failed")).toBeTruthy();
  });
});

describe("elapsed formatting", () => {
  it("rolls seconds into minutes and hours", () => {
    // It counted up in seconds forever, so a long turn read as "312s".
    expect(formatElapsed(45_000)).toBe("45s");
    expect(formatElapsed(200_000)).toBe("3m 20s");
    expect(formatElapsed(3_840_000)).toBe("1h 4m");
  });
});
