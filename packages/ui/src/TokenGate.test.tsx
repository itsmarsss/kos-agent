// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { api } from "./api.js";
import { chatKept } from "./chatkept.js";
import { clearBoot, DashboardAccess, TokenGate, rememberable, rememberedWords } from "./TokenGate.js";

/** A KOS started with KOS_DASHBOARD_TOKEN=s3cret: every route is 401 without it. */
function tokenKos(): ReturnType<typeof vi.fn> {
  return vi.fn(async (_path: string, init?: RequestInit) => {
    const headers = (init?.headers ?? {}) as Record<string, string>;
    if (headers["x-kos-token"] !== "s3cret") return new Response(JSON.stringify({ error: "unauthorized" }), { status: 401 });
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  });
}

let kos: ReturnType<typeof vi.fn>;
beforeEach(() => {
  kos = tokenKos();
  vi.stubGlobal("fetch", kos);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  sessionStorage.clear();
});

function enter(token: string): void {
  fireEvent.change(screen.getByPlaceholderText("not set"), { target: { value: token } });
  fireEvent.click(screen.getByRole("button", { name: "Hold" }));
}

describe("the page's loading bars", () => {
  const bars = (): HTMLElement => {
    const el = document.createElement("div");
    el.id = "boot";
    document.body.append(el);
    return el;
  };
  afterEach(() => document.getElementById("boot")?.remove());

  it("stay while KOS is asked whether it takes this tab, and go when it answers, open or locked", async () => {
    bars();
    render(<TokenGate><p>the app</p></TokenGate>);
    // Asked, not answered: the bars are what shows.
    expect(document.getElementById("boot")).not.toBeNull();
    await screen.findByText("KOS asks for its token");
    // Taken away once the answer is drawn, in the effect that follows it.
    await waitFor(() => expect(document.getElementById("boot")).toBeNull());
    cleanup();
    bars();
    kos.mockImplementation(async () => new Response("{}", { status: 200 }));
    render(<TokenGate><p>the app</p></TokenGate>);
    await screen.findByText("the app");
    // Taken away once the answer is drawn, in the effect that follows it.
    await waitFor(() => expect(document.getElementById("boot")).toBeNull());
  });

  it("go when the page refuses to draw inside another, with no gate to take them", () => {
    bars();
    clearBoot();
    expect(document.getElementById("boot")).toBeNull();
    // Nothing there: nothing to do.
    expect(() => clearBoot()).not.toThrow();
  });
});

describe("a KOS that asks for its token", () => {
  it("asks for it before the app draws, and opens once it is held", async () => {
    render(<TokenGate><p>the app</p></TokenGate>);
    await screen.findByText("KOS asks for its token");
    expect(screen.queryByText("the app")).toBeNull();
    enter("wrong");
    await screen.findByText(/did not take that token/);
    enter("s3cret");
    await screen.findByText("the app");
    const last = kos.mock.calls.at(-1)!;
    expect((last[1] as RequestInit).headers).toMatchObject({ "x-kos-token": "s3cret" });
  });

  it("asks again when a later request is refused", async () => {
    sessionStorage.setItem("kos.dashboardToken", "s3cret");
    render(<TokenGate><p>the app</p></TokenGate>);
    await screen.findByText("the app");
    sessionStorage.setItem("kos.dashboardToken", "rotated");
    await act(async () => {
      await api.tools().catch(() => undefined);
    });
    await waitFor(() => expect(screen.getByText("KOS asks for its token")).toBeTruthy());
  });
});

describe("the words kept in a browser", () => {
  const UNSENT = "kos.unsent";
  afterEach(() => localStorage.clear());

  it("go with a token that was held and is refused as the page opens, not with a tab that held none", async () => {
    for (const held of [undefined, "old"]) {
      if (held) sessionStorage.setItem("kos.dashboardToken", held);
      localStorage.setItem(UNSENT, "{}");
      const { unmount } = render(<TokenGate><p>the app</p></TokenGate>);
      await screen.findByText("KOS asks for its token");
      expect(localStorage.getItem(UNSENT)).toBe(held ? null : "{}");
      unmount();
    }
  });

  it("stay while the sign-in does", async () => {
    sessionStorage.setItem("kos.dashboardToken", "s3cret");
    localStorage.setItem(UNSENT, "{}");
    render(<TokenGate><p>the app</p></TokenGate>);
    await screen.findByText("the app");
    expect(localStorage.getItem(UNSENT)).toBe("{}");
  });

  it("go as the owner signs this browser out", async () => {
    const reload = vi.fn();
    vi.stubGlobal("location", { ...window.location, protocol: "https:", hostname: "kos.example", reload });
    vi.spyOn(api, "browserSessions").mockResolvedValue({ on: true, current: "b1", sessions: [{ id: "b1", label: "Safari", createdAt: 1, lastUsedAt: 1, expiresAt: 2 }] } as never);
    vi.spyOn(api, "signOutBrowser").mockResolvedValue({ ok: true } as never);
    const cleared = vi.spyOn(chatKept, "clear");
    render(<DashboardAccess />);
    fireEvent.click(await screen.findByRole("button", { name: "More for Safari" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Sign out this browser…" }));
    fireEvent.click(await screen.findByRole("button", { name: "Sign out" }));
    await waitFor(() => expect(reload).toHaveBeenCalled());
    expect(cleared).toHaveBeenCalled();
    vi.restoreAllMocks();
  });
});

describe("remember this browser", () => {
  const remembers = (): RequestInit[] => kos.mock.calls.filter(([path]) => path === "/api/browser-sessions").map(([, init]) => init as RequestInit);

  it("asks KOS to remember the browser with the token just typed, by default", async () => {
    render(<TokenGate><p>the app</p></TokenGate>);
    await screen.findByText("KOS asks for its token");
    expect((screen.getByRole("checkbox", { name: "Remember this browser" }) as HTMLInputElement).checked).toBe(true);
    enter("s3cret");
    await screen.findByText("the app");
    expect(remembers()).toHaveLength(1);
    expect(remembers()[0]).toMatchObject({ method: "POST", headers: { "x-kos-token": "s3cret" } });
  });

  it("asks nothing when unticked", async () => {
    render(<TokenGate><p>the app</p></TokenGate>);
    await screen.findByText("KOS asks for its token");
    fireEvent.click(screen.getByRole("checkbox", { name: "Remember this browser" }));
    enter("s3cret");
    await screen.findByText("the app");
    expect(remembers()).toHaveLength(0);
  });

  it("lists the browsers, this one with Sign out and the rest with Revoke", async () => {
    const now = Date.now();
    const at = { createdAt: now - 3 * 864e5, lastUsedAt: now - 7_200_000, expiresAt: now + 90 * 864e5 };
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ on: true, current: "aaa", sessions: [{ id: "aaa", label: "Chrome on macOS", ...at }, { id: "bbb", label: "Safari on iOS", ...at }] }))));
    render(<DashboardAccess />);
    await screen.findByText("Safari on iOS");
    expect(screen.getByText("remembered")).toBeTruthy();
    expect(screen.getByText("This browser")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "More for Chrome on macOS" }));
    expect(screen.getByRole("menuitem", { name: "Sign out this browser…" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "More for Safari on iOS" }));
    expect(screen.getByRole("menuitem", { name: "Revoke…" })).toBeTruthy();
    expect(rememberedWords({ id: "aaa", label: "x", ...at }, now)).toBe("Signed in 3d ago · last used 2h ago · expires in 90d unused · aaa");
    expect((screen.getByLabelText("Dashboard token") as HTMLInputElement).placeholder).toBe("Signed in on this browser");
    expect((screen.getByRole("button", { name: "Forget this tab's token" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getAllByRole("button", { name: /^More for / })).toHaveLength(2);
  });

  it("lists nothing when KOS has no token", async () => {
    const none = vi.fn(async () => new Response(JSON.stringify({ on: false, current: null, sessions: [] })));
    const kosCalls = (): number => none.mock.calls.length;
    vi.stubGlobal("fetch", none);
    render(<DashboardAccess />);
    await waitFor(() => expect(kosCalls()).toBeGreaterThan(0));
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(screen.queryByText("Remembered browsers")).toBeNull();
    expect(screen.getByText("Sign this browser in")).toBeTruthy();
  });

  it("offers to remember only over https or on this machine", () => {
    expect(rememberable({ protocol: "https:", hostname: "kos.example.ts.net" })).toBe(true);
    expect(rememberable({ protocol: "http:", hostname: "localhost" })).toBe(true);
    expect(rememberable({ protocol: "http:", hostname: "127.0.0.1" })).toBe(true);
    expect(rememberable({ protocol: "http:", hostname: "[::1]" })).toBe(true);
    expect(rememberable({ protocol: "http:", hostname: "kos.home" })).toBe(false);
    expect(rememberable({ protocol: "http:", hostname: "192.168.1.5" })).toBe(false);
  });
});
