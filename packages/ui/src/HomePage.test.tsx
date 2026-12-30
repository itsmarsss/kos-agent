// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { HomePanel } from "@kos/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { api, type HomeData } from "./api.js";
import { HomePage } from "./HomePage.js";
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
    expect(screen.getByText("Could not be read.")).toBeTruthy();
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
