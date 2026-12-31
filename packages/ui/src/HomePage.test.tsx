// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { HomePanel } from "@kos/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { api, type HomeData } from "./api.js";
import { HomePage, withUndrawn } from "./HomePage.js";
import { keep } from "./resource.js";

/** Overview's one column on a phone: only what has something to say, Failed back at once, and all of it in Arrange. A desk's grid draws every panel. */

const PANELS: HomePanel[] = [
  { id: "f", kind: "failures", span: "half" },
  { id: "c", kind: "chats", span: "half" },
  { id: "s", kind: "standing", span: "half" },
];
const answer = (over: Partial<HomeData> = {}): HomeData => ({
  layout: { panels: PANELS },
  approvals: [],
  agents: [],
  runs: [],
  health: { ok: true, failing: [], recent: { total: 4, errors: 0, rate: 0 } },
  activity: [],
  pulse: [],
  projects: [],
  map: [],
  chats: [{ id: "trains", title: "Trains", activity: "idle", updatedAt: Date.now() - 5 * 3_600_000 }] as HomeData["chats"],
  crons: [],
  upcoming: [],
  spend: { models: [], byDay: [], dates: [], zoneUnknown: false },
  memory: { claims: 0, unread: 0, extraction: true, decisions: 0, jobs: [] },
  modules: { modules: [], builtins: [] },
  ...over,
});
const FAILURE = { key: "cron:1", label: "Nightly", streak: 1, error: "boom", since: Date.now(), lastAt: Date.now() };

const was = window.matchMedia;
const width = (phone: boolean): void => {
  window.matchMedia = ((q: string) => ({ matches: q.includes("max-width") && phone, addEventListener() {}, removeEventListener() {} })) as never;
};
const heads = (): string[] => [...document.querySelectorAll(".home-cell .group-title")].map((e) => e.firstChild?.textContent ?? "");
const page = (): void => void render(<HomePage onOpenChat={() => undefined} onGo={() => undefined} onDecide={() => undefined} deciding={new Set()} onDismissFailure={() => undefined} onOpenFailure={() => undefined} onFixFailure={() => undefined} />);

beforeEach(() => {
  window.matchMedia = was;
  vi.spyOn(api, "calendar").mockRejectedValue(new Error("off"));
  vi.spyOn(api, "home").mockResolvedValue(answer());
  vi.spyOn(api, "saveHome").mockResolvedValue({ panels: PANELS } as never);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.matchMedia = was;
});

describe("Overview on a phone", () => {
  beforeEach(() => width(true));

  it("leaves out what has nothing to say, has it all in Arrange, and never saves an arrangement for it", async () => {
    page();
    await waitFor(() => expect(heads()).toEqual(["Chats"]));
    // A chat is the kit's row, its time as every phone list's.
    expect(document.querySelector(".home-cell .list-row--one .when")?.textContent).toMatch(/^5h/);
    fireEvent.click(screen.getByRole("button", { name: "Arrange" }));
    expect(heads()).toEqual(["Failed", "Chats", "Blobs"]);
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(heads()).toEqual(["Chats"]);
    expect(api.saveHome).not.toHaveBeenCalled();
  });

  it("has Failed back in its place the moment something fails", async () => {
    page();
    await waitFor(() => expect(heads()).toEqual(["Chats"]));
    act(() => keep("home", answer({ health: { ok: false, failing: [FAILURE], recent: { total: 4, errors: 1, rate: 0.25 } } })));
    await waitFor(() => expect(heads()).toEqual(["Failed", "Chats"]));
    expect(screen.getByText("Nightly")).toBeTruthy();
  });

  it("has it back where the read failed, and never says everything works then", async () => {
    keep("home", answer());
    vi.spyOn(api, "home").mockRejectedValue(new Error("unreachable"));
    page();
    await waitFor(() => expect(heads()).toContain("Failed"));
    expect(screen.queryByText("Everything is working.")).toBeNull();
    expect(screen.getByText("Not known")).toBeTruthy();
  });
});

describe("Overview on a phone, one panel carried in Arrange", () => {
  beforeEach(() => width(true));
  const cell = (id: string): HTMLElement => document.querySelector<HTMLElement>(`.home-cell[data-id="${id}"]`)!;
  const pointer = (at: Element | Window, type: string, x: number, y: number): void => void fireEvent(at, new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: x, clientY: y }));
  const saved = (): string[] => vi.mocked(api.saveHome).mock.lastCall![0].panels.map((p) => p.id);
  const lift = async (): Promise<void> => {
    page();
    fireEvent.click(await screen.findByRole("button", { name: "Arrange" }));
    pointer(cell("c"), "pointerdown", 100, 100);
    pointer(window, "pointermove", 100, 140);
  };

  it("keeps the panels a phone leaves out when Done is pressed before it is let go", async () => {
    await lift();
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(heads()).toEqual(["Chats"]);
    pointer(window, "pointerup", 100, 140);
    expect([...saved()].sort()).toEqual(["c", "f", "s"]);
  });

  it("does not bring back one removed before it is let go", async () => {
    await lift();
    fireEvent.click(cell("s").querySelector<HTMLElement>('[aria-label^="Remove"]')!);
    pointer(window, "pointerup", 100, 140);
    expect([...saved()].sort()).toEqual(["c", "f"]);
  });
});

describe("what was not drawn", () => {
  it("goes back behind the panel it followed", () => {
    const of = (ids: string): HomePanel[] => [...ids].map((id) => ({ id, kind: "note", span: "half" }));
    const put = (all: string, arranged: string): string => withUndrawn(of(all), of(arranged)).map((p) => p.id).join("");
    expect(put("abcde", "db")).toBe("adebc");
    expect(put("abc", "")).toBe("abc");
    expect(put("abc", "cab")).toBe("cab");
  });
});

describe("a phone's Overview with nothing on it and no Failed panel", () => {
  const bare = (over: Partial<HomeData> = {}): HomeData => answer({ layout: { panels: [{ id: "c", kind: "chats", span: "half" }] }, chats: [], ...over });
  beforeEach(() => width(true));

  it("says all is quiet only while it is", async () => {
    vi.mocked(api.home).mockResolvedValue(bare());
    page();
    expect(await screen.findByText("All quiet")).toBeTruthy();
    act(() => keep("home", bare({ health: { ok: false, failing: [FAILURE], recent: { total: 4, errors: 1, rate: 0.25 } } })));
    expect(await screen.findByText("Nothing here")).toBeTruthy();
    expect(screen.queryByText("All quiet")).toBeNull();
  });

  it("does not say so where the read failed", async () => {
    keep("home", bare());
    vi.mocked(api.home).mockRejectedValue(new Error("unreachable"));
    page();
    expect(await screen.findByText("Nothing here")).toBeTruthy();
    expect(screen.queryByText("All quiet")).toBeNull();
  });
});

describe("Overview at a desk", () => {
  it("draws every panel, an empty one saying so", async () => {
    width(false);
    page();
    await waitFor(() => expect(heads()).toEqual(["Failed", "Chats", "Blobs"]));
    expect(screen.getByText("Everything is working.")).toBeTruthy();
    expect(document.querySelector(".home-cell .panel-list")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Arrange" }).textContent).toBe("Arrange");
  });
});
