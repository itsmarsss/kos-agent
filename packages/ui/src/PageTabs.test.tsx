// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { position, startHistory } from "./navhistory.js";
import { PageTabs } from "./PageTabs.js";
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

describe("Settings' inner tabs", () => {
  const tabs = [
    { id: "accounts", label: "Accounts", href: "#/settings/connections/accounts" },
    { id: "channels", label: "Channels", href: "#/settings/connections/channels" },
  ];
  const at = (phone: boolean): void => void vi.stubGlobal("matchMedia", (media: string) => ({ matches: phone && /max-width: 640px/.test(media), media, addEventListener: () => undefined, removeEventListener: () => undefined }));

  it("are the kit's segmented row on a phone and the underlined links at a desk, the same links either way", () => {
    for (const phone of [true, false]) {
      at(phone);
      render(<PageTabs label="Connections" current="channels" tabs={tabs} />);
      expect(screen.getByRole("navigation", { name: "Connections" }).className).toBe(phone ? "list-pages" : "page-tabs");
      expect(screen.getAllByRole("link").map((a) => [a.textContent, a.getAttribute("href"), a.getAttribute("aria-current")])).toEqual([
        ["Accounts", tabs[0]!.href, null],
        ["Channels", tabs[1]!.href, "page"],
      ]);
      cleanup();
    }
  });
});
