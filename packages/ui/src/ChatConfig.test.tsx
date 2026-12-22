// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState, type ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Conversation } from "./api.js";
import { ChatConfig } from "./ChatConfig.js";

const TOOLS = ["files.read", "search.grep", "http.fetch", "memory.recall", "shell.run"].map((name) => ({ name, description: "" }));
const ENGINE = { engine: "sdk", name: "Engine One", fallback: { model: "atlas-large", effort: "medium" }, models: [{ value: "atlas-large", label: "Atlas Large", efforts: ["low", "medium", "high"] }, { value: "swift-mini", label: "Swift Mini" }] };

const CHAT: Conversation = { id: "c:flour", userId: "owner", title: "Flour order", channel: "dashboard", createdAt: 1, updatedAt: 1, archived: false, brief: "Say the delivery date.", toolAllow: ["files", "search", "http"], projectSlug: null, kind: "chat" };

let posts: Array<[string, Record<string, unknown>]>;
let refuse: string | null;
let engine: "sdk" | "api";

beforeEach(() => {
  posts = [];
  refuse = null;
  engine = "sdk";
  vi.stubGlobal(
    "fetch",
    vi.fn(async (path: string, init?: RequestInit) => {
      const json = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
      if (init?.method === "POST") {
        posts.push([path, JSON.parse(String(init.body)) as Record<string, unknown>]);
        return path === refuse ? json({ error: "KOS is restarting. Try again in a moment." }, 503) : json({});
      }
      if (path === "/api/tools") return json(TOOLS);
      if (path === "/api/settings/behaviour") return json({ behaviour: { engine } });
      if (path.startsWith("/api/chat/models")) return json(ENGINE);
      if (path === "/api/settings/models") return json({ routes: { reasoning: { model: "route-one" } } });
      if (path === "/api/models") return json({ models: ["route-one"], names: { "route-one": "Route One" } });
      return json({}, 404);
    }),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function Sheet({ chat = CHAT, kosOwn = false, onSaved = () => undefined }: { chat?: Conversation; kosOwn?: boolean; onSaved?: () => void }): ReactElement {
  const [open, setOpen] = useState(true);
  return (
    <>
      <ChatConfig open={open} conversation={chat} kosOwn={kosOwn} onSaved={onSaved} onClose={() => setOpen(false)} />
      <p>{open ? "open" : "shut"}</p>
    </>
  );
}

const sheet = (): HTMLElement => screen.getByRole("dialog", { name: "Configure" });
const section = (name: string): HTMLElement => within(sheet()).getByRole("region", { name });
const save = (): HTMLButtonElement => within(sheet()).getByRole("button", { name: /^(Save|Allow and save|Saving…)$/ });
const ready = (): Promise<HTMLElement> => within(sheet()).findByRole("switch", { name: "Files and folders" });

describe("a chat's Configure sheet", () => {
  it("shows what is in force in each section's head, with nothing to save", async () => {
    render(<Sheet />);
    await ready();
    await waitFor(() => expect(section("Model").textContent).toContain("Atlas Large · medium"));
    expect((within(sheet()).getByRole("textbox", { name: "Name" }) as HTMLInputElement).value).toBe("Flour order");
    expect(section("Mode").textContent).toContain("Ask");
    expect(section("Brief").textContent).toContain("4 words");
    expect(section("Tools").textContent).toContain("2 of 4 groups");
    expect(section("Defaults").textContent).toContain("Set here: Brief, Tools");
    expect(save().disabled).toBe(true);
    expect(within(sheet()).queryByRole("button", { name: "Cancel" })).toBeNull();
    expect(sheet().querySelector("[data-changed]")).toBeNull();
    expect(within(sheet()).queryByText("Changed")).toBeNull();
  });

  it("keeps a change as a draft, says it at the foot, and writes it on Save", async () => {
    const onSaved = vi.fn();
    render(<Sheet onSaved={onSaved} />);
    await ready();
    fireEvent.change(within(sheet()).getByRole("textbox", { name: "Brief" }), { target: { value: "Say the date first." } });
    fireEvent.click(within(sheet()).getByRole("switch", { name: "The web" }));
    expect(posts).toEqual([]);
    expect(sheet().querySelector("form[data-changed]")).not.toBeNull();
    expect(within(section("Brief")).getByText("Changed")).toBeTruthy();
    expect(sheet().querySelector(".sheet-foot-note")?.textContent).toBe("Brief changed; Tools: 1 of 4 groups");
    // Narrower: a plain Save.
    expect(save().textContent).toBe("Save");
    fireEvent.click(save());
    await screen.findByText("shut");
    expect(posts).toEqual([
      ["/api/conversations/configure", { id: "c:flour", brief: "Say the date first." }],
      ["/api/conversations/configure", { id: "c:flour", toolAllow: ["files", "search"] }],
    ]);
    expect(onSaved).toHaveBeenCalledOnce();
  });

  it("reads Allow and save when the change lets the chat do more", async () => {
    render(<Sheet />);
    await ready();
    fireEvent.click(within(sheet()).getByRole("switch", { name: "Run code" }));
    expect(save().textContent).toBe("Allow and save");
    fireEvent.click(within(sheet()).getByRole("switch", { name: "Run code" }));
    expect(save().disabled).toBe(true);
    fireEvent.click(within(section("Mode")).getByRole("button", { name: "Auto" }));
    fireEvent.click(within(section("Mode")).getByRole("button", { name: "1 hour" }));
    expect(section("Mode").textContent).toContain("Auto · 1 hour");
    expect(save().textContent).toBe("Allow and save");
    fireEvent.click(save());
    await screen.findByText("shut");
    expect(posts).toHaveLength(1);
    expect(posts[0]![0]).toBe("/api/conversations/mode");
    expect((posts[0]![1]["mode"] as { until: number }).until).toBeGreaterThan(Date.now() + 3_500_000);
  });

  it("puts a section, or all of them, back on the defaults, still to be saved", async () => {
    render(<Sheet />);
    await ready();
    fireEvent.click(within(sheet()).getByRole("button", { name: "Reset the tools" }));
    expect(section("Tools").textContent).toContain("Everything");
    expect(within(sheet()).queryByRole("button", { name: "Reset the tools" })).toBeNull();
    expect(section("Defaults").textContent).toContain("Set here: Brief");
    fireEvent.click(within(sheet()).getByRole("button", { name: "Reset all" }));
    expect(section("Defaults").textContent).toContain("All defaults");
    expect((within(sheet()).getByRole("button", { name: "Reset all" }) as HTMLButtonElement).disabled).toBe(true);
    expect(sheet().querySelector(".sheet-foot-note")?.textContent).toBe("Brief removed; Tools: Everything");
    expect(posts).toEqual([]);
  });

  it("holds Save while the name is empty, and says why", async () => {
    render(<Sheet />);
    await ready();
    fireEvent.change(within(sheet()).getByRole("textbox", { name: "Name" }), { target: { value: " " } });
    expect(save().disabled).toBe(true);
    expect(sheet().querySelector(".sheet-foot-note")?.textContent).toBe("Give it a name first.");
    expect(within(sheet()).getByRole("textbox", { name: "Name" }).getAttribute("aria-invalid")).toBe("true");
  });

  it("says which part a failed save stopped at, keeps the draft, and what was written stays written", async () => {
    const onSaved = vi.fn();
    refuse = "/api/conversations/configure";
    render(<Sheet onSaved={onSaved} />);
    await ready();
    fireEvent.change(within(sheet()).getByRole("textbox", { name: "Name" }), { target: { value: "Flour" } });
    fireEvent.change(within(sheet()).getByRole("textbox", { name: "Brief" }), { target: { value: "Other" } });
    fireEvent.click(save());
    const said = await within(sheet()).findByRole("alert");
    expect(said.textContent).toBe("Brief not saved. KOS is restarting. Try again in a moment.");
    expect(screen.getByText("open")).toBeTruthy();
    expect(onSaved).toHaveBeenCalledOnce();
    // The name went through: only the brief is still a change.
    expect(sheet().querySelector(".sheet-foot-note")?.textContent).toBe("Brief changed");
    expect((within(sheet()).getByRole("textbox", { name: "Brief" }) as HTMLTextAreaElement).value).toBe("Other");
    refuse = null;
    fireEvent.click(save());
    await screen.findByText("shut");
    expect(posts.map(([path]) => path)).toEqual(["/api/conversations/rename", "/api/conversations/configure", "/api/conversations/configure"]);
  });

  it("asks before a changed draft is left, by the ×, Cancel or Escape, and shuts at once with none", async () => {
    render(<Sheet />);
    await ready();
    fireEvent.change(within(sheet()).getByRole("textbox", { name: "Brief" }), { target: { value: "Other" } });
    fireEvent.click(within(sheet()).getByRole("button", { name: "Cancel" }));
    const ask = await screen.findByRole("dialog", { name: "Discard changes?" });
    expect(ask.textContent).toContain("Brief changed");
    fireEvent.click(within(ask).getByRole("button", { name: "Keep editing" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Discard changes?" })).toBeNull());
    expect(screen.getByText("open")).toBeTruthy();
    fireEvent.click(within(sheet()).getAllByRole("button", { name: "Close" })[0]!);
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Discard changes?" })).getByRole("button", { name: "Discard changes" }));
    await screen.findByText("shut");
    expect(posts).toEqual([]);
  });

  it("shuts at once when nothing changed", async () => {
    render(<Sheet />);
    await ready();
    // The foot's Close: with nothing to save there is no Cancel.
    fireEvent.click(within(sheet()).getAllByRole("button", { name: "Close" }).at(-1)!);
    await screen.findByText("shut");
    expect(screen.queryByRole("dialog", { name: "Discard changes?" })).toBeNull();
  });

  it("follows the chat where nothing was changed here, and keeps what was", async () => {
    const { rerender } = render(<Sheet />);
    await ready();
    fireEvent.change(within(sheet()).getByRole("textbox", { name: "Brief" }), { target: { value: "Mine" } });
    await act(async () => rerender(<Sheet chat={{ ...CHAT, title: "Renamed elsewhere", brief: "Theirs", mode: { mode: "auto" } }} />));
    expect((within(sheet()).getByRole("textbox", { name: "Name" }) as HTMLInputElement).value).toBe("Renamed elsewhere");
    expect((within(sheet()).getByRole("textbox", { name: "Brief" }) as HTMLTextAreaElement).value).toBe("Mine");
    expect(section("Mode").textContent).toContain("Auto");
    expect(sheet().querySelector(".sheet-foot-note")?.textContent).toBe("Brief changed");
  });

  it("in KOS's own chat shows the name and the brief read-only, with no Reset, and still saves the rest", async () => {
    render(<Sheet kosOwn chat={{ ...CHAT, id: "orchestrator:owner", title: "KOS", kind: "orchestrator", brief: "You are KOS." }} />);
    await ready();
    const name = within(sheet()).getByRole("textbox", { name: "Name" }) as HTMLInputElement;
    const brief = within(sheet()).getByRole("textbox", { name: "Brief" }) as HTMLTextAreaElement;
    expect([name.readOnly, brief.readOnly]).toEqual([true, true]);
    expect(section("Name").textContent).toContain("KOS's own");
    expect(section("Brief").textContent).toContain("KOS's own");
    expect(within(sheet()).queryByRole("button", { name: "Reset the brief" })).toBeNull();
    // Its brief is not the owner's setting: not listed as set here, and Reset all leaves it.
    expect(section("Defaults").textContent).toContain("Set here: Tools");
    fireEvent.click(within(sheet()).getByRole("button", { name: "Reset all" }));
    expect(brief.value).toBe("You are KOS.");
    expect(sheet().querySelector(".sheet-foot-note")?.textContent).toBe("Tools: Everything");
    fireEvent.click(save());
    await screen.findByText("shut");
    expect(posts).toEqual([["/api/conversations/configure", { id: "orchestrator:owner", toolAllow: null }]]);
  });

  it("on the API loop shows the one model every chat runs on, by its route's name, with no pick of its own", async () => {
    engine = "api";
    render(<Sheet />);
    await ready();
    await waitFor(() => expect(section("Model").textContent).toContain("Route One"));
    expect(within(section("Model")).queryByRole("combobox")).toBeNull();
    expect(within(section("Model")).getByRole("button", { name: "Model settings" })).toBeTruthy();
  });

  it("says the tools could not be read, and reads them again on Retry", async () => {
    const real = globalThis.fetch;
    let fail = true;
    vi.stubGlobal("fetch", vi.fn(async (path: string, init?: RequestInit) => (path === "/api/tools" && fail ? new Response("{}", { status: 500 }) : real(path, init))));
    render(<Sheet />);
    const said = await within(sheet()).findByText(/The tools could not be read/);
    fail = false;
    fireEvent.click(within(said.closest("p")!).getByRole("button", { name: "Retry" }));
    await ready();
  });
});
