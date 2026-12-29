// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useState } from "react";

import { openLayer } from "@kos/kit";

import type { Status } from "./api.js";
import { position, startHistory } from "./navhistory.js";
import { Sidebar } from "./Sidebar.js";
import { SideFrame } from "./sideframe.js";

beforeEach(() => vi.stubGlobal("ResizeObserver", class { observe(): void {} disconnect(): void {} }));
afterEach(() => {
  cleanup();
  localStorage.clear();
  delete document.documentElement.dataset["sidebar"];
});

/** The links the sidebar draws, by name, in order. */
const links = (): string[] => screen.queryAllByRole("link").map((a) => a.getAttribute("title") ?? a.textContent ?? "");

type Props = Parameters<typeof Sidebar>[0];

/** The sidebar with the drawer's state the shell keeps for it. */
function Shell(props: Omit<Props, "open" | "setOpen">) {
  const [open, setOpen] = useState(false);
  return (
    <SideFrame>
      <Sidebar {...props} open={open} setOpen={setOpen} />
    </SideFrame>
  );
}

function show(route: Props["route"], inboxCount = 0, halted = false, down = false, engine?: string, browsing = false, version?: Status["version"]) {
  render(
    <Shell
      route={route}
      status={{ halted, queueDepth: 0, crons: 0, pendingApprovals: 0, unhealthy: 0, routes: { reasoning: { provider: "openai", model: "gpt-5.5" } }, ...(engine ? { engine } : {}), ...(version ? { version } : {}) }}
      down={down}
      inboxCount={inboxCount}
      busy={null}
      onSearch={vi.fn()}
      onBrowser={vi.fn()} browsing={browsing} onAsk={vi.fn()}
      onRefresh={vi.fn()}
      onSnapshot={vi.fn()}
      onOpenWorkspace={vi.fn()}
      onCopyWorkspace={vi.fn()}
      onToggleKill={vi.fn()}
    />,
  );
}

describe("the sidebar", () => {
  it("marks where you are, and counts what waits in the inbox", () => {
    show({ name: "crons" }, 3);
    const runs = screen.getByRole("link", { name: "Runs" });
    expect(runs.getAttribute("aria-current")).toBe("page");
    expect(screen.getByRole("link", { name: "Chats" }).getAttribute("aria-current")).toBeNull();
    expect(screen.getByRole("link", { name: /Inbox/ }).textContent).toContain("3");
  });

  it("says plainly when KOS is halted, and which model answers", () => {
    show({ name: "chats" }, 0, true);
    expect(screen.getByText("Halted")).toBeTruthy();
    expect(screen.getByText("Thinks with gpt-5.5")).toBeTruthy();
    cleanup();
    // On the chat engine the reasoning route does not answer chats: the engine is named instead.
    show({ name: "chats" }, 0, false, false, "Claude Code");
    expect(screen.getByText("Thinks on Claude Code")).toBeTruthy();
    expect(screen.queryByText("Thinks with gpt-5.5")).toBeNull();
  });

  it("says only what a More item's name cannot, Halt apart from the rest", () => {
    show({ name: "chats" }, 0);
    fireEvent.click(screen.getByText("More…"));
    expect(screen.getByText("No restore here yet")).toBeTruthy();
    expect(screen.getByText("Stops every schedule and chat until you resume")).toBeTruthy();
    expect(document.querySelectorAll(".kos-menu-hint")).toHaveLength(2);
    const halt = screen.getByRole("menuitem", { name: /Halt KOS/ });
    expect(halt.classList.contains("is-divided")).toBe(true);
    expect(halt.classList.contains("is-danger")).toBe(true);
  });

  it("shuts the drawer before its Search opens the search, so the search is not under it", () => {
    const onSearch = vi.fn();
    render(<Shell route={{ name: "chats" }} status={null} down={false} inboxCount={0} busy={null} onSearch={onSearch} onBrowser={vi.fn()} browsing={false} onAsk={vi.fn()} onRefresh={vi.fn()} onSnapshot={vi.fn()} onOpenWorkspace={vi.fn()} onCopyWorkspace={vi.fn()} onToggleKill={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: /menu/i }));
    expect(document.querySelector(".side")?.classList.contains("is-open")).toBe(true);
    fireEvent.click(screen.getByText("Search", { selector: ".side-label" }));
    expect(onSearch).toHaveBeenCalledOnce();
    expect(document.querySelector(".side")?.classList.contains("is-open")).toBe(false);
  });

  it("says Refresh once where nothing hovers: the drawer's own row, not again in More", () => {
    vi.stubGlobal("matchMedia", (q: string) => ({ matches: q === "(hover: none)", media: q, addEventListener() {}, removeEventListener() {} }));
    try {
      show({ name: "chats" }, 0);
      fireEvent.click(screen.getByText("More…"));
      expect(screen.queryByRole("menuitem", { name: /^Refresh/ })).toBeNull();
    } finally {
      vi.unstubAllGlobals();
      vi.stubGlobal("ResizeObserver", class { observe(): void {} disconnect(): void {} });
    }
  });

  it("names the commit KOS runs under the health line, linked to it on GitHub", () => {
    const sha = "2222222222222222222222222222222222222222";
    show({ name: "chats" }, 0, false, false, undefined, false, { sha, short: "2222222", date: "2026-12-16T09:00:00.000Z", branch: "main", repo: "https://github.com/example/kos-agent" });
    const line = screen.getByTitle(/KOS runs commit 2222222 of main/);
    expect(line.tagName).toBe("A");
    expect(line.getAttribute("href")).toBe(`https://github.com/example/kos-agent/commit/${sha}`);
    expect(line.getAttribute("rel")).toBe("noreferrer");
    expect(line.textContent).toMatch(/^2222222 · Dec 1[56]/);
    // Its own element after the health line, never a link inside a link.
    expect(line.closest(".side-health")).toBeNull();
    cleanup();
    // Not on GitHub: the commit, unlinked.
    show({ name: "chats" }, 0, false, false, undefined, false, { sha, short: "2222222", date: null, branch: null, repo: null });
    expect(screen.getByTitle("KOS runs commit 2222222").tagName).toBe("SPAN");
    cleanup();
    show({ name: "chats" });
    expect(screen.queryByTitle(/KOS runs commit/)).toBeNull();
  });

  it("says KOS cannot be reached once it stops answering, whatever the last status said", () => {
    show({ name: "chats" }, 0, false, true);
    expect(screen.getByText("Can't reach KOS")).toBeTruthy();
    expect(screen.queryByText("All working")).toBeNull();
  });

  it("draws the everyday pages first, the library next, and folds System away", () => {
    show({ name: "inbox" }, 4);
    const nav = screen.getByRole("navigation", { name: "Main" });
    const names = [...nav.querySelectorAll("a")].map((a) => a.getAttribute("title"));
    expect(names).toEqual(["Chats", "Inbox", "Calendar", "Projects", "Artifacts", "Files", "Memory"]);
    expect(screen.getByRole("button", { name: /Library/ }).getAttribute("aria-expanded")).toBe("true");
    const system = screen.getByRole("button", { name: /System/ });
    expect(system.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(system);
    expect(links()).toEqual(expect.arrayContaining(["Blobs", "Runs", "Secrets"]));
    // Remembered: folded again, it stays folded on the next visit.
    fireEvent.click(system);
    cleanup();
    show({ name: "inbox" });
    expect(screen.queryByRole("link", { name: "Runs" })).toBeNull();
  });

  it("opens System by itself while one of its pages is the page, and keeps it open", () => {
    show({ name: "builds", id: 3 });
    const system = screen.getByRole("button", { name: /System/ });
    expect(system.getAttribute("aria-expanded")).toBe("true");
    expect(system.hasAttribute("disabled")).toBe(true);
    expect(screen.getByRole("link", { name: "Runs" }).getAttribute("aria-current")).toBe("page");
  });

  it("makes KOS's mark the Overview, marked as the page when it is", () => {
    show({ name: "home" });
    const marks = screen.getAllByRole("link", { name: /Overview/ });
    for (const mark of marks) expect(mark.getAttribute("href")).toBe("#/home");
    expect(marks.some((m) => m.getAttribute("aria-current") === "page")).toBe(true);
    expect(screen.queryByRole("navigation", { name: "Main" })!.querySelector('a[title="Overview"]')).toBeNull();
  });

  it("puts Quick ask and the browser in More, with their keys, and the browser in view while KOS browses", () => {
    show({ name: "chats" });
    expect(screen.queryByText("Quick ask")).toBeNull();
    expect(screen.queryByText("KOS's browser")).toBeNull();
    fireEvent.click(screen.getByText("More…"));
    expect(screen.getByRole("menuitem", { name: /Quick ask/ }).textContent).toContain("⌘⇧K");
    expect(screen.getByRole("menuitem", { name: /KOS's browser/ }).textContent).toContain("⌘⇧B");
    cleanup();
    show({ name: "chats" }, 0, false, false, undefined, true);
    expect(screen.getByRole("button", { name: /KOS's browser/ })).toBeTruthy();
  });

  it("shows every section open, with no heads, as a rail", () => {
    localStorage.setItem("kos.sidebar", "rail");
    show({ name: "chats" }, 2);
    expect(links()).toEqual(expect.arrayContaining(["Blobs", "Runs", "Secrets", "Artifacts"]));
    const inbox = screen.getByRole("link", { name: /Inbox/ });
    expect(inbox.querySelector(".side-badge--dot")).not.toBeNull();
    expect(inbox.textContent).toContain("2 waiting");
  });
});

describe("the menu drawer", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("shuts, and lets the page go, when the window widens past a phone's", async () => {
    let phone = true;
    const heard = new Set<() => void>();
    vi.stubGlobal("matchMedia", (query: string) => ({
      get matches() {
        return phone && query.includes("max-width");
      },
      media: query,
      addEventListener: (_: string, fn: () => void) => heard.add(fn),
      removeEventListener: (_: string, fn: () => void) => heard.delete(fn),
    }));
    show({ name: "crons" });
    fireEvent.click(screen.getByRole("button", { name: "Menu" }));
    expect(screen.getByRole("dialog", { name: "Menu" })).toBeTruthy();
    phone = false;
    await act(async () => heard.forEach((fn) => fn()));
    expect(screen.queryByRole("dialog", { name: "Menu" })).toBeNull();
    expect(document.documentElement.hasAttribute("data-scroll-lock")).toBe(false);
  });
});

describe("the menu drawer and what is over the page", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("does not come out from the edge over an open sheet, and comes out once it has shut", async () => {
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: query.includes("max-width"), media: query, addEventListener() {}, removeEventListener() {} }));
    show({ name: "crons" });
    const swipe = (): void => {
      const at = (x: number): Touch => ({ clientX: x, clientY: 300 }) as Touch;
      document.dispatchEvent(Object.assign(new Event("touchstart"), { touches: [at(4)] }));
      document.dispatchEvent(Object.assign(new Event("touchend"), { changedTouches: [at(160)] }));
    };
    const sheet = openLayer(() => null);
    swipe();
    await act(async () => undefined);
    expect(screen.queryByRole("dialog", { name: "Menu" })).toBeNull();
    sheet.close();
    swipe();
    await act(async () => undefined);
    expect(screen.getByRole("dialog", { name: "Menu" })).toBeTruthy();
  });

  it("takes a Back of its own: Back shuts it and leaves the page", async () => {
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: query.includes("max-width"), media: query, addEventListener() {}, removeEventListener() {} }));
    // What the tests before left to settle (a shut drawer's step off its entry) settles first.
    await act(() => new Promise<void>((r) => setTimeout(r, 60)));
    sessionStorage.clear();
    history.replaceState(null, "", "#/schedule");
    const stop = startHistory(window);
    show({ name: "crons" });
    const page = position();
    fireEvent.click(screen.getByRole("button", { name: "Menu" }));
    await act(() => new Promise<void>((r) => setTimeout(r, 30)));
    expect(screen.getByRole("dialog", { name: "Menu" })).toBeTruthy();
    expect(position()).toBe(page + 1);
    history.back();
    await act(() => new Promise<void>((r) => setTimeout(r, 60)));
    expect(screen.queryByRole("dialog", { name: "Menu" })).toBeNull();
    expect(position()).toBe(page);
    expect(location.hash).toBe("#/schedule");
    stop();
  });
});

describe("the menu's page in view", () => {
  it("is scrolled back into view once a section above it has opened and its height settled, and again as one shuts", () => {
    const heard: (() => void)[] = [];
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(fn: () => void) {
          heard.push(fn);
        }
        observe(): void {}
        disconnect(): void {}
      },
    );
    show({ name: "crons" });
    const nav = document.querySelector<HTMLElement>(".side-nav")!;
    const here = nav.querySelector<HTMLElement>('[aria-current="page"]')!;
    const rect = (top: number, bottom: number): DOMRect => ({ top, bottom, left: 0, right: 200, width: 200, height: bottom - top, x: 0, y: top, toJSON: () => ({}) }) as DOMRect;
    nav.getBoundingClientRect = () => rect(0, 400);
    // A section above opened: the page's row is pushed past the bottom.
    here.getBoundingClientRect = () => rect(430, 470);
    nav.scrollTop = 0;
    act(() => heard.forEach((fn) => fn()));
    expect(nav.scrollTop).toBe(70);
    // One shut above it: the row is above the top now.
    here.getBoundingClientRect = () => rect(-50, -10);
    act(() => heard.forEach((fn) => fn()));
    expect(nav.scrollTop).toBe(20);
    vi.unstubAllGlobals();
  });
});
