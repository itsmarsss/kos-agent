// @vitest-environment jsdom
import { act, cleanup, render } from "@testing-library/react";
import { domMax, LazyMotion } from "motion/react";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { App } from "./App.js";
import SHAPES from "./pagebar.routes.fixture.json";
import { hrefFor, NAV } from "./routes.js";

/**
 * Every page heads with the kit's PageBar: the dashboard is walked route by
 * route with a host that answers each read with nothing, and each page must
 * draw one bar with a title. A page that grew its own head again fails here.
 */

/** Each kind of route once, past the sidebar's own: a page that is one thing, a sub-page, an address that names none. */
const MORE: Array<[string, string]> = [
  ["#/artifacts/a1", "artifacts"],
  ["#/chats/c1", "chats"],
  ["#/project/bakery", "project"],
  ["#/blobs/recap", "blobs"],
  ["#/schedule", "crons"],
  ["#/builds", "builds"],
  ["#/settings", "settings"],
  ["#/settings/models", "settings"],
  ["#/page/w1", "page"],
  ["#/nowhere", "missing"],
];

/** What a read gets: the host's answer with nothing in it, drawn from a scratch host's (pagebar.routes.fixture.json). */
const ANSWERS = SHAPES as Record<string, unknown>;

beforeAll(() => {
  vi.stubGlobal("ResizeObserver", class { observe(): void {} unobserve(): void {} disconnect(): void {} });
  vi.stubGlobal("IntersectionObserver", class { observe(): void {} unobserve(): void {} disconnect(): void {} takeRecords(): [] { return []; } });
  vi.stubGlobal("matchMedia", (q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }));
  vi.stubGlobal("EventSource", class { close(): void {} addEventListener(): void {} });
  vi.stubGlobal("WebSocket", class { close(): void {} addEventListener(): void {} send(): void {} });
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    const path = new URL(String(input instanceof Request ? input.url : input), "http://kos.test").pathname;
    if (/\/api\/(pages|artifacts|conversations)\/[^/]+$/.test(path)) return new Response("{}", { status: 404, headers: { "content-type": "application/json" } });
    // An artifact's comments: none.
    if (/\/api\/artifacts\/[^/]+\/notes$/.test(path)) return new Response("[]", { headers: { "content-type": "application/json" } });
    return new Response(JSON.stringify(ANSWERS[path] ?? {}), { headers: { "content-type": "application/json" } });
  }));
  window.HTMLElement.prototype.scrollIntoView = () => undefined;
});
afterEach(cleanup);
afterAll(() => {
  vi.unstubAllGlobals();
});

describe("every page's head", () => {
  const routes: Array<[string, string]> = [...NAV.map((n): [string, string] => [hrefFor(n.route), n.label]), ...MORE];

  it.each(routes)("%s draws one PageBar", async (hash) => {
    window.history.replaceState(null, "", hash);
    render(
      <LazyMotion features={domMax} strict>
        <App />
      </LazyMotion>,
    );
    await act(async () => {
      for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
    });
    const bars = [...document.querySelectorAll(".ops-page .page-bar")];
    expect(bars.length).toBeGreaterThan(0);
    // The old heads are gone: no page draws its own title row beside the bar.
    expect(document.querySelector(".list-head, .chats-view-path, .ops-back, .set-back, .cal-toolbar")).toBeNull();
    for (const bar of bars) expect(bar.querySelector("h1.page-bar-title")).toBeTruthy();
  });
});
