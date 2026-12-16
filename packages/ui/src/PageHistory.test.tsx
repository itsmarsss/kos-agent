// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { api, versionWords, type PageSummary } from "./api.js";
import { PageHistory, VersionList } from "./PageHistory.js";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const record: PageSummary = { id: "budget", projectSlug: "budget", title: "Budget", path: "x", updatedAt: 1, kind: "html", artifactKind: "page" };
const versions = [
  { version: 1, title: "Budget", kind: "html" as const, at: 1000 },
  { version: 2, title: "Budget", kind: "html" as const, at: 2000 },
];

/** A rollback that fails, or a history that will not load, says so instead of doing nothing. */
describe("a page's history", () => {
  it("says when its versions cannot be read", async () => {
    vi.spyOn(api, "pageHistory").mockRejectedValue(new Error("history unavailable"));
    render(<PageHistory record={record} onRolledBack={async () => undefined} />);
    expect((await screen.findByRole("alert")).textContent).toMatch(/history unavailable/);
  });

  it("says when a rollback fails, and when the page cannot be loaded after one", async () => {
    vi.spyOn(api, "pageHistory").mockResolvedValue(versions);
    const rollback = vi.spyOn(api, "pageRollback").mockRejectedValueOnce(new Error("no version 1"));
    const reload = vi.fn().mockRejectedValue(new Error("page not found"));
    render(<PageHistory record={record} onRolledBack={reload} />);
    const roll = async (): Promise<void> => {
      fireEvent.click(await screen.findByRole("button", { name: "Roll back" }));
      fireEvent.click(within(await screen.findByRole("alertdialog", { name: "Roll back" })).getByRole("button", { name: "Roll back" }));
    };
    await roll();
    expect((await screen.findByRole("alert")).textContent).toMatch(/no version 1/);
    expect(reload).not.toHaveBeenCalled();
    rollback.mockResolvedValueOnce(record);
    await roll();
    await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/page not found/));
  });
});

describe("who made each version, and what", () => {
  it("says who and which parts, in words", () => {
    expect(versionWords({ by: { kind: "kos", chat: "c1", title: "Garden plan" }, parts: ["Slide 3", "Background"] })).toBe("KOS in Garden plan: Slide 3, Background");
    expect(versionWords({ by: { kind: "owner" }, parts: ["Tab Budget"] })).toBe("You: Tab Budget");
    expect(versionWords({ by: { kind: "restore", from: 4 } })).toBe("Restored from version 4");
    expect(versionWords({ parts: ["a", "b", "c", "d", "e", "f"] })).toBe("a, b, c, d and 2 more");
    expect(versionWords({})).toBe("");
  });

  it("shows it on each row of the list", async () => {
    vi.spyOn(api, "pageHistory").mockResolvedValue([...versions, { version: 3, title: "Budget", kind: "html", at: 3000, parts: ["Slide 2"], by: { kind: "kos", title: "Q3 deck" } }]);
    render(<VersionList record={record} onRolledBack={() => Promise.resolve()} />);
    expect(await screen.findByText("KOS in Q3 deck: Slide 2")).toBeTruthy();
  });
});
