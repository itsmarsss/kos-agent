// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { position, startHistory } from "./navhistory.js";
import { RunsTabs } from "./RunsTabs.js";

// jsdom has no ResizeObserver; the tab row watches its width with one.
beforeEach(() => vi.stubGlobal("ResizeObserver", class { observe(): void {} disconnect(): void {} }));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("Runs' sub-pages", () => {
  it("are links to their pages, the open one marked as the page", () => {
    render(<RunsTabs current="crons" />);
    const tabs = screen.getAllByRole("link");
    expect(tabs.map((a) => [a.textContent, a.getAttribute("href"), a.getAttribute("aria-current")])).toEqual([
      ["History", "#/history", null],
      ["Schedules", "#/schedule", "page"],
      ["Builds", "#/builds", null],
    ]);
    expect(screen.getByRole("navigation", { name: "Runs" }).className).toBe("list-pages");
  });
});

describe("a sub-page link", () => {
  it("take the entry's place, so Back leaves the page rather than walking its tabs", () => {
    history.replaceState(null, "", "#/history");
    const stop = startHistory(window);
    const at = position();
    render(<RunsTabs current="history" />);
    fireEvent.click(screen.getByRole("link", { name: "Schedules" }));
    expect(window.location.hash).toBe("#/schedule");
    expect(position()).toBe(at);
    stop();
  });
});
