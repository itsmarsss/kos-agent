// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { ASK_SETTLE_MS } from "@kos/kit";
import type { ChatSettings } from "@kos/shared";
import { useState, type ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Conversation } from "./api.js";
import { ChatConfig } from "./ChatConfig.js";

const TOOLS = ["files.read", "search.grep", "http.fetch", "memory.recall", "shell.run", "danger.wipe"].map((name) => ({ name, description: "" }));
const ENGINE = { engine: "sdk", name: "Engine One", fallback: { model: "atlas-large", effort: "medium" }, models: [{ value: "atlas-large", label: "Atlas Large", efforts: ["low", "medium", "high"] }, { value: "swift-mini", label: "Swift Mini" }] };

const CHAT: Conversation = { id: "c:flour", userId: "owner", title: "Flour order", channel: "dashboard", createdAt: 1, updatedAt: 1, archived: false, brief: "Say the delivery date.", toolAllow: ["files", "search", "http"], projectSlug: null, kind: "chat", settingsVersion: 4, renamable: true };

type Sent = { id: string; expected: number; change: Record<string, unknown> };
/** What the stand-in host answers a change with: the settings after it, or a refusal. */
type Answer = { status: number; body: Record<string, unknown> };

let sent: Sent[];
let answers: Answer[];
let engine: "sdk" | "api";
let modelsFail: boolean;
let hold: Promise<void> | null;

const settings = (over: Partial<ChatSettings> = {}): ChatSettings => ({ version: 5, title: CHAT.title, brief: CHAT.brief, toolAllow: CHAT.toolAllow, modelPick: null, mode: { mode: "ask" }, renamable: true, setBy: null, ...over });
const json = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

beforeEach(() => {
  sent = [];
  answers = [];
  engine = "sdk";
  modelsFail = false;
  hold = null;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (path: string, init?: RequestInit) => {
      if (init?.method === "POST") {
        expect(path).toBe("/api/conversations/settings");
        sent.push(JSON.parse(String(init.body)) as Sent);
        if (hold) await hold;
        const answer = answers.shift() ?? { status: 200, body: { settings: settings() } };
        return json(answer.body, answer.status);
      }
      if (path === "/api/tools") return json(TOOLS);
      if (path === "/api/settings/behaviour") return json({ behaviour: { engine } });
      if (path.startsWith("/api/chat/models")) return modelsFail ? json({ error: "down" }, 500) : json(ENGINE);
      if (path === "/api/settings/models") return json({ routes: { reasoning: { model: "route-one" } } });
      if (path === "/api/models") return json({ models: ["route-one"], names: { "route-one": "Route One" } });
      return json({}, 404);
    }),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function Sheet({ chat = CHAT, current = true, onSaved = () => undefined }: { chat?: Conversation; current?: boolean; onSaved?: () => void }): ReactElement {
  const [open, setOpen] = useState(true);
  return (
    <>
      <ChatConfig open={open} conversation={chat} current={current} onSaved={onSaved} onClose={() => setOpen(false)} />
      <p>{open ? "open" : "shut"}</p>
    </>
  );
}

const sheet = (): HTMLElement => screen.getByRole("dialog", { name: "Configure" });
const section = (name: string): HTMLElement => within(sheet()).getByRole("region", { name });
const save = (): HTMLButtonElement => within(sheet()).getByRole("button", { name: /^(Save|Allow and save|Saving…)$/ });
const ready = (): Promise<HTMLElement> => within(sheet()).findByRole("switch", { name: "Files and folders" });
const note = (): string => sheet().querySelector(".sheet-foot-note")?.textContent ?? "";
const name = (): HTMLInputElement => within(sheet()).getByRole("textbox", { name: "Name" }) as HTMLInputElement;
const brief = (): HTMLTextAreaElement => within(sheet()).getByRole("textbox", { name: "Brief" }) as HTMLTextAreaElement;
const families = (): void => {
  fireEvent.click(within(sheet()).getByRole("button", { name: "Tool families" }));
};
/** Past the moment after a rebase in which a press does not count. */
const settle = (): Promise<void> =>
  act(async () => {
    await new Promise((r) => setTimeout(r, ASK_SETTLE_MS + 20));
  });

describe("a chat's Configure sheet", () => {
  it("shows what is in force in each section's head, with nothing to save", async () => {
    render(<Sheet />);
    await ready();
    await waitFor(() => expect(section("Model").textContent).toContain("Atlas Large · medium"));
    expect(name().value).toBe("Flour order");
    expect(section("Mode").textContent).toContain("Ask");
    expect(section("Brief").textContent).toContain("4 words");
    expect(section("Tools").textContent).toContain("2 of 4 groups");
    expect(section("Defaults").textContent).toContain("Set here: Brief, Tools");
    expect(save().disabled).toBe(true);
    expect(within(sheet()).queryByRole("button", { name: "Cancel" })).toBeNull();
    expect(sheet().querySelector("[data-changed]")).toBeNull();
    expect(within(sheet()).queryByText("Changed")).toBeNull();
    // Ask needs no line under it; Auto says what it does.
    expect(sheet().querySelector(".chatcfg-hint")).toBeNull();
  });

  it("keeps a change as a draft, says it at the foot, and writes it as one change over the version it was read at", async () => {
    const onSaved = vi.fn();
    render(<Sheet onSaved={onSaved} />);
    await ready();
    fireEvent.change(brief(), { target: { value: "Say the date first." } });
    fireEvent.click(within(sheet()).getByRole("switch", { name: "The web" }));
    expect(sent).toEqual([]);
    expect(sheet().querySelector("form[data-changed]")).not.toBeNull();
    expect(within(section("Brief")).getByText("Changed")).toBeTruthy();
    expect(note()).toBe("Brief changed; Tools: 1 of 4 groups");
    // Narrower: a plain Save.
    expect(save().textContent).toBe("Save");
    fireEvent.click(save());
    await screen.findByText("shut");
    expect(sent).toEqual([{ id: "c:flour", expected: 4, change: { brief: "Say the date first.", toolAllow: ["files", "search"] } }]);
    expect(onSaved).toHaveBeenCalledOnce();
  });

  it("reads Allow and save for every road to more tools, and names what is added", async () => {
    render(<Sheet />);
    await ready();
    // A group that was off.
    fireEvent.click(within(sheet()).getByRole("switch", { name: "Memory" }));
    expect(save().textContent).toBe("Allow and save");
    expect(note()).toBe("Tools: 3 of 4 groups, adds Memory");
    fireEvent.click(within(sheet()).getByRole("switch", { name: "Memory" }));
    expect(save().disabled).toBe(true);
    // The Everything chip.
    fireEvent.click(within(section("Tools")).getByRole("button", { name: "Everything" }));
    expect(save().textContent).toBe("Allow and save");
    expect(note()).toBe("Tools: Everything, adds Memory, Run code");
    fireEvent.click(within(section("Tools")).getByRole("button", { name: "None" }));
    expect(save().textContent).toBe("Save");
    // Reset the tools, and Reset all, are the full toolkit.
    fireEvent.click(within(sheet()).getByRole("button", { name: "Reset the tools" }));
    expect(save().textContent).toBe("Allow and save");
    expect(within(sheet()).queryByRole("button", { name: "Reset the tools" })).toBeNull();
    fireEvent.click(within(sheet()).getByRole("button", { name: "Reset all" }));
    expect(section("Defaults").textContent).toContain("All defaults");
    expect(save().textContent).toBe("Allow and save");
    expect(note()).toBe("Brief removed; Tools: Everything, adds Memory, Run code");
    expect(sent).toEqual([]);
  });

  it("says a family added inside a group that is already on, though the count of groups does not move", async () => {
    render(<Sheet chat={{ ...CHAT, toolAllow: ["files", "shell"] }} />);
    await ready();
    expect(section("Tools").textContent).toContain("2 of 4 groups");
    families();
    fireEvent.click(within(sheet()).getByRole("switch", { name: "danger" }));
    expect(section("Tools").textContent).toContain("2 of 4 groups");
    expect(save().textContent).toBe("Allow and save");
    expect(note()).toBe("Tools: 2 of 4 groups, adds danger in Run code");
    // A partly-on group's own switch, off then on, brings its other family in.
    fireEvent.click(within(sheet()).getByRole("switch", { name: "danger" }));
    fireEvent.click(within(sheet()).getByRole("switch", { name: "Files and folders" }));
    fireEvent.click(within(sheet()).getByRole("switch", { name: "Files and folders" }));
    expect(note()).toBe("Tools: 2 of 4 groups, adds search in Files and folders");
    expect(save().textContent).toBe("Allow and save");
  });

  it("asks to be allowed for Auto, a longer Auto and sessions, each said, and not for a shorter one", async () => {
    render(<Sheet />);
    await ready();
    fireEvent.click(within(section("Mode")).getByRole("button", { name: "Auto" }));
    expect(section("Mode").textContent).toContain("Goes ahead without asking");
    fireEvent.click(within(section("Mode")).getByRole("button", { name: "1 hour" }));
    expect(section("Mode").textContent).toContain("Auto · 1 hour");
    expect(save().textContent).toBe("Allow and save");
    expect(note()).toBe("Mode: Auto · 1 hour");
    fireEvent.click(within(sheet()).getByRole("switch", { name: "Start sessions too" }));
    expect(note()).toBe("Mode: Auto · 1 hour, Start sessions too");
    fireEvent.click(save());
    await screen.findByText("shut");
    expect(sent).toHaveLength(1);
    const mode = sent[0]!.change["mode"] as { mode: string; until: number; sessions: boolean };
    expect(mode).toMatchObject({ mode: "auto", sessions: true });
    expect(mode.until).toBeGreaterThan(Date.now() + 3_500_000);
    cleanup();

    // Over Auto until off: sessions alone is a widening and is said; a shorter span is not one.
    render(<Sheet chat={{ ...CHAT, mode: { mode: "auto" } }} />);
    await ready();
    fireEvent.click(within(sheet()).getByRole("switch", { name: "Start sessions too" }));
    expect(save().textContent).toBe("Allow and save");
    expect(note()).toBe("Mode: Auto · until off, Start sessions too");
    fireEvent.click(within(sheet()).getByRole("switch", { name: "Start sessions too" }));
    fireEvent.click(within(section("Mode")).getByRole("button", { name: "This task" }));
    expect(save().textContent).toBe("Save");
    expect(note()).toBe("Mode: Auto · this task");
  });

  it("saves a plain draft on Enter in the name, and never one that lets the chat do more", async () => {
    render(<Sheet />);
    await ready();
    fireEvent.click(within(section("Mode")).getByRole("button", { name: "Auto" }));
    fireEvent.change(name(), { target: { value: "Flour" } });
    expect(save().textContent).toBe("Allow and save");
    fireEvent.submit(name().closest("form")!);
    await act(async () => Promise.resolve());
    expect(sent).toEqual([]);
    expect(screen.getByText("open")).toBeTruthy();
    // The button is not the form's own: only a press on it allows.
    expect(save().getAttribute("type")).toBe("button");
    // Back to Ask, the name alone is a plain change: Enter saves it.
    fireEvent.click(within(section("Mode")).getByRole("button", { name: "Ask" }));
    expect(save().textContent).toBe("Save");
    fireEvent.submit(name().closest("form")!);
    await screen.findByText("shut");
    expect(sent).toEqual([{ id: "c:flour", expected: 4, change: { title: "Flour" } }]);
  });

  it("holds Save while the name is empty, and says why on the field", async () => {
    render(<Sheet />);
    await ready();
    fireEvent.change(name(), { target: { value: " " } });
    expect(save().disabled).toBe(true);
    const why = within(section("Name")).getByText("Give it a name first.");
    expect(name().getAttribute("aria-invalid")).toBe("true");
    expect(name().getAttribute("aria-describedby")).toBe(why.id);
    expect(save().getAttribute("aria-describedby")).toBe(why.id);
  });

  it("shows the name read-only where the host will not rename the thread, and still saves the rest", async () => {
    render(<Sheet chat={{ ...CHAT, id: "project:bakery", title: "Bakery", kind: "project", renamable: false }} />);
    await ready();
    expect(name().readOnly).toBe(true);
    expect(section("Name").textContent).toContain("Fixed");
    expect(brief().readOnly).toBe(false);
    fireEvent.change(brief(), { target: { value: "Keep the orders." } });
    fireEvent.click(save());
    await screen.findByText("shut");
    expect(sent).toEqual([{ id: "project:bakery", expected: 4, change: { brief: "Keep the orders." } }]);
  });

  it("holds the brief of KOS's own chat as KOS's own, with nowhere to send the owner, and leaves its tools the owner's", async () => {
    render(<Sheet chat={{ ...CHAT, id: "orchestrator:owner", title: "KOS", kind: "orchestrator", brief: "You are KOS.", toolAllow: null, renamable: false, setBy: { by: "kos", parts: ["brief"] } }} />);
    await ready();
    expect(section("Brief").textContent).toContain("KOS's own");
    expect(brief().readOnly).toBe(true);
    expect(within(sheet()).queryByRole("button", { name: "Reset the brief" })).toBeNull();
    expect(within(section("Brief")).queryByRole("button")).toBeNull();
    expect(section("Defaults").textContent).toContain("All defaults");
    // Its tools are not KOS's to set: switched here, and saved.
    expect((within(sheet()).getByRole("switch", { name: "Run code" }) as HTMLButtonElement).closest("fieldset:disabled")).toBeNull();
    fireEvent.click(within(sheet()).getByRole("switch", { name: "Run code" }));
    expect(section("Defaults").textContent).toContain("Set here: Tools");
    fireEvent.click(within(sheet()).getByRole("button", { name: "Reset all" }));
    expect(brief().value).toBe("You are KOS.");
    fireEvent.click(within(sheet()).getByRole("switch", { name: "Run code" }));
    fireEvent.click(save());
    await screen.findByText("shut");
    expect(sent).toEqual([{ id: "orchestrator:owner", expected: 4, change: { toolAllow: ["files", "http", "memory", "search"] } }]);
  });

  it("holds a guest room's brief and tools as its room's, with the way to its home chat while there is one", async () => {
    const room = { ...CHAT, id: "room:9001", title: "#orders room", renamable: false };
    render(<Sheet chat={{ ...room, setBy: { by: "room", parts: ["brief", "tools"], home: "c:home" } }} />);
    await ready();
    expect(section("Brief").textContent).toContain("Set by its room");
    expect(section("Tools").textContent).toContain("Set by its room");
    expect(brief().readOnly).toBe(true);
    expect((within(sheet()).getByRole("switch", { name: "The web" }) as HTMLButtonElement).closest("fieldset:disabled")).not.toBeNull();
    expect(within(sheet()).getAllByRole("button", { name: "Its home chat" })).toHaveLength(2);
    fireEvent.click(within(sheet()).getAllByRole("button", { name: "Its home chat" })[0]!);
    expect(window.location.hash).toBe("#/chats/c%3Ahome");
    // Its home gone: held all the same, with no link to nowhere.
    cleanup();
    render(<Sheet chat={{ ...room, setBy: { by: "room", parts: ["brief", "tools"] } }} />);
    await ready();
    expect(within(sheet()).queryByRole("button", { name: "Its home chat" })).toBeNull();
    expect(brief().readOnly).toBe(true);
  });

  it("shows a blob thread's brief and tools as its blob's: held, no Reset, the way to the blob, and the rest still saved", async () => {
    const onEditBlob = vi.fn();
    render(
      <ChatConfig open conversation={{ ...CHAT, id: "agent:price-watch", title: "Price watch", kind: "agent", role: "price-watch", brief: "You watch one listing.", toolAllow: ["http"], renamable: false, setBy: { by: "blob", parts: ["brief", "tools"], blob: "price-watch" } }} onEditBlob={onEditBlob} onSaved={() => undefined} onClose={() => undefined} />,
    );
    await ready();
    expect(section("Brief").textContent).toContain("Set by its blob");
    expect(section("Tools").textContent).toContain("Set by its blob");
    expect(brief().readOnly).toBe(true);
    expect((within(sheet()).getByRole("switch", { name: "The web" }) as HTMLButtonElement).closest("fieldset:disabled")).not.toBeNull();
    expect(within(sheet()).queryByRole("button", { name: "Reset the brief" })).toBeNull();
    expect(within(sheet()).queryByRole("button", { name: "Reset the tools" })).toBeNull();
    // Neither is this chat's setting: not counted as set here, nothing for Reset all to put back.
    expect(section("Defaults").textContent).toContain("All defaults");
    expect((within(sheet()).getByRole("button", { name: "Reset all" }) as HTMLButtonElement).disabled).toBe(true);
    // Its mode is its own, and a save sends that alone.
    fireEvent.click(within(section("Mode")).getByRole("button", { name: "Auto" }));
    fireEvent.click(within(sheet()).getByRole("button", { name: "Reset all" }));
    expect(save().disabled).toBe(true);
    fireEvent.click(within(section("Mode")).getByRole("button", { name: "Auto" }));
    fireEvent.click(save());
    await waitFor(() => expect(sent).toEqual([{ id: "agent:price-watch", expected: 4, change: { mode: { mode: "auto" } } }]));
  });

  it("opens the blob's editor from a blob thread's sheet, by both of its links", async () => {
    const onEditBlob = vi.fn();
    render(<ChatConfig open conversation={{ ...CHAT, setBy: { by: "blob", parts: ["brief", "tools"], blob: "price-watch" } }} onEditBlob={onEditBlob} onSaved={() => undefined} onClose={() => undefined} />);
    await ready();
    const links = within(sheet()).getAllByRole("button", { name: "Edit Price watch" });
    expect(links).toHaveLength(2);
    fireEvent.click(links[0]!);
    expect(onEditBlob).toHaveBeenCalledWith("price-watch");
  });

  it("says a refused change wrote nothing and which part it was about, keeps the draft, and still reads Allow for the retry", async () => {
    const onSaved = vi.fn();
    answers.push({ status: 400, body: { error: "a blob's own thread cannot be renamed.", reason: "refused", part: "title" } });
    render(<Sheet onSaved={onSaved} />);
    await ready();
    fireEvent.change(name(), { target: { value: "Flour" } });
    fireEvent.click(within(sheet()).getByRole("switch", { name: "Run code" }));
    fireEvent.click(within(section("Mode")).getByRole("button", { name: "Auto" }));
    expect(save().textContent).toBe("Allow and save");
    fireEvent.click(save());
    const said = await within(sheet()).findByRole("alert");
    expect(said.textContent).toBe("Nothing was saved. Name: A blob's own thread cannot be renamed.");
    expect(screen.getByText("open")).toBeTruthy();
    expect(onSaved).not.toHaveBeenCalled();
    // The whole draft is still to save, and still a widening.
    expect(note()).toBe("Name: Flour; Mode: Auto · until off; Tools: 3 of 4 groups, adds Run code");
    expect(save().textContent).toBe("Allow and save");
    fireEvent.click(save());
    await screen.findByText("shut");
    expect(sent).toHaveLength(2);
    expect(sent[1]).toEqual(sent[0]);
  });

  it("on a save made over settings written elsewhere, writes nothing, takes them in under the draft, and waits for another press", async () => {
    const onSaved = vi.fn();
    // Elsewhere the scope was cut to files alone and the chat renamed.
    answers.push({ status: 409, body: { error: "This chat's settings changed since they were read.", reason: "stale", settings: settings({ version: 7, title: "Flour, renamed", toolAllow: ["files"] }) } });
    render(<Sheet onSaved={onSaved} />);
    await ready();
    // The owner only takes The web away: a plain Save over what the sheet shows.
    fireEvent.click(within(sheet()).getByRole("switch", { name: "The web" }));
    expect(save().textContent).toBe("Save");
    fireEvent.click(save());
    const told = await within(sheet()).findByRole("status");
    expect(told.textContent).toBe("Not saved. Changed elsewhere: Name, Tools. Your changes are kept.");
    expect(screen.getByText("open")).toBeTruthy();
    expect(onSaved).toHaveBeenCalledOnce();
    // What was not touched follows; the draft's scope now adds search back, and says so.
    expect(name().value).toBe("Flour, renamed");
    expect(note()).toBe("Tools: 1 of 4 groups, adds search in Files and folders");
    expect(save().textContent).toBe("Allow and save");
    // A press in the same moment was aimed at the button as it read before.
    fireEvent.click(save());
    expect(sent).toHaveLength(1);
    await settle();
    fireEvent.click(save());
    await screen.findByText("shut");
    expect(sent[1]).toEqual({ id: "c:flour", expected: 7, change: { toolAllow: ["files", "search"] } });
  });

  it("says a stale save even when nothing it shows differs, rather than doing nothing", async () => {
    answers.push({ status: 409, body: { error: "stale", reason: "stale", settings: settings({ version: 6 }) } });
    render(<Sheet />);
    await ready();
    fireEvent.change(brief(), { target: { value: "Other" } });
    fireEvent.click(save());
    expect((await within(sheet()).findByRole("status")).textContent).toBe("Not saved. Written elsewhere meanwhile.");
    await settle();
    fireEvent.click(save());
    await screen.findByText("shut");
    expect(sent.map((s) => s.expected)).toEqual([4, 6]);
  });

  it("takes in what the page reads while it is open: untouched parts follow, a narrowing that became a widening flips the button with a note", async () => {
    const { rerender } = render(<Sheet />);
    await ready();
    fireEvent.click(within(sheet()).getByRole("switch", { name: "The web" }));
    fireEvent.change(brief(), { target: { value: "Mine" } });
    expect(save().textContent).toBe("Save");
    await act(async () => rerender(<Sheet chat={{ ...CHAT, title: "Renamed elsewhere", brief: "Theirs", toolAllow: ["files"], mode: { mode: "auto" }, settingsVersion: 6 }} />));
    expect(name().value).toBe("Renamed elsewhere");
    expect(brief().value).toBe("Mine");
    expect(section("Mode").textContent).toContain("Auto · until off");
    expect(within(sheet()).getByRole("status").textContent).toBe("Changed elsewhere: Name, Mode, Brief, Tools. Your changes are kept.");
    expect(note()).toBe("Brief changed; Tools: 1 of 4 groups, adds search in Files and folders");
    expect(save().textContent).toBe("Allow and save");
    // The flip does not land under a press already on its way.
    fireEvent.click(save());
    expect(sent).toEqual([]);
    await settle();
    fireEvent.click(save());
    await screen.findByText("shut");
    expect(sent).toEqual([{ id: "c:flour", expected: 6, change: { brief: "Mine", toolAllow: ["files", "search"] } }]);
  });

  it("holds a schedule thread's tools as its schedule's, with the way to the schedule, and leaves its brief the owner's", async () => {
    render(<Sheet chat={{ ...CHAT, id: "cron:7", title: "Invoice check", kind: "schedule", renamable: false, setBy: { by: "schedule", parts: ["tools"], schedule: "Invoice check" } }} />);
    await ready();
    expect(section("Tools").textContent).toContain("Set by its schedule");
    expect((within(sheet()).getByRole("switch", { name: "The web" }) as HTMLButtonElement).closest("fieldset:disabled")).not.toBeNull();
    expect(within(sheet()).queryByRole("button", { name: "Reset the tools" })).toBeNull();
    expect(brief().readOnly).toBe(false);
    expect(section("Defaults").textContent).toContain("Set here: Brief");
    expect(within(sheet()).getAllByRole("button", { name: "Its schedule" })).toHaveLength(1);
    fireEvent.click(within(sheet()).getByRole("button", { name: "Its schedule" }));
    expect(window.location.hash).toBe("#/schedule/Invoice%20check");
  });

  it("says KOS is halted when Auto is refused for it, and keeps the draft", async () => {
    answers.push({ status: 409, body: { error: "KOS is halted. Resume it, then set Auto.", reason: "refused", part: "mode" } });
    render(<Sheet />);
    await ready();
    fireEvent.click(within(section("Mode")).getByRole("button", { name: "Auto" }));
    fireEvent.click(save());
    expect((await within(sheet()).findByRole("alert")).textContent).toBe("Nothing was saved. Mode: KOS is halted. Resume it, then set Auto.");
    expect(screen.getByText("open")).toBeTruthy();
    expect(note()).toBe("Mode: Auto · until off");
    expect(save().textContent).toBe("Allow and save");
  });

  it("takes in settings that differ at the same version: Auto ended by a halt is not set again under a plain Save", async () => {
    // Auto, until off, with sessions. The owner switches sessions off: narrower, a plain Save.
    const on = { ...CHAT, mode: { mode: "auto" as const, sessions: true } };
    const { rerender } = render(<Sheet chat={on} />);
    await ready();
    fireEvent.click(within(sheet()).getByRole("switch", { name: "Start sessions too" }));
    expect(note()).toBe("Mode: Auto · until off, no sessions");
    expect(save().textContent).toBe("Save");
    // The list now says Ask, at the count the sheet already holds (a host that did not move it).
    const { mode: _ended, ...ask } = on;
    await act(async () => rerender(<Sheet chat={ask} />));
    expect(within(sheet()).getByRole("status").textContent).toBe("Changed elsewhere: Mode. Your changes are kept.");
    // The same draft now sets Auto over Ask: it says so, and asks.
    expect(note()).toBe("Mode: Auto · until off");
    expect(save().textContent).toBe("Allow and save");
    fireEvent.click(save());
    expect(sent).toEqual([]);
  });

  it("says a save was not made even when its newer settings were already taken in, and holds the next press a moment", async () => {
    let land!: () => void;
    hold = new Promise<void>((r) => (land = r));
    const fresh = { title: "Flour, renamed", toolAllow: ["files"] };
    answers.push({ status: 409, body: { error: "stale", reason: "stale", settings: settings({ version: 7, ...fresh }) } });
    const { rerender } = render(<Sheet />);
    await ready();
    fireEvent.click(within(sheet()).getByRole("switch", { name: "The web" }));
    fireEvent.click(save());
    await waitFor(() => expect(save().textContent).toBe("Saving…"));
    // The page's own read lands first, with the same settings the refusal will carry.
    await act(async () => rerender(<Sheet chat={{ ...CHAT, ...fresh, settingsVersion: 7 }} />));
    await act(async () => land());
    await waitFor(() => expect(within(sheet()).getByRole("status").textContent).toBe("Not saved. Written elsewhere meanwhile."));
    expect(save().textContent).toBe("Allow and save");
    // The button came back reading Allow: a press right then does not count.
    fireEvent.click(save());
    expect(sent).toHaveLength(1);
    await settle();
    fireEvent.click(save());
    await screen.findByText("shut");
    expect(sent[1]).toEqual({ id: "c:flour", expected: 7, change: { toolAllow: ["files", "search"] } });
  });

  it("holds its fields and stays open while a save is on its way, and shuts when it lands", async () => {
    let land!: () => void;
    hold = new Promise<void>((r) => (land = r));
    render(<Sheet />);
    await ready();
    fireEvent.change(brief(), { target: { value: "Other" } });
    fireEvent.click(save());
    await waitFor(() => expect(save().textContent).toBe("Saving…"));
    expect((sheet().querySelector("fieldset.chatcfg-fields") as HTMLFieldSetElement).disabled).toBe(true);
    // The ×, Cancel and Escape wait for the answer: no question, no shut.
    fireEvent.click(within(sheet()).getAllByRole("button", { name: "Close" })[0]!);
    fireEvent.click(within(sheet()).getByRole("button", { name: "Cancel" }));
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Discard changes?" })).toBeNull();
    expect(screen.getByText("open")).toBeTruthy();
    await act(async () => land());
    await screen.findByText("shut");
    expect(sent).toHaveLength(1);
  });

  it("asks before a changed draft is left, by the ×, Cancel or another chat opening under it", async () => {
    const { rerender } = render(<Sheet />);
    await ready();
    fireEvent.change(brief(), { target: { value: "Other" } });
    fireEvent.click(within(sheet()).getByRole("button", { name: "Cancel" }));
    const ask = await screen.findByRole("dialog", { name: "Discard changes?" });
    expect(ask.textContent).toContain("Brief changed");
    fireEvent.click(within(ask).getByRole("button", { name: "Keep editing" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Discard changes?" })).toBeNull());
    expect(screen.getByText("open")).toBeTruthy();
    // The page moved to another chat (a notification, a command): the draft is not dropped unasked.
    await act(async () => rerender(<Sheet current={false} />));
    expect(await screen.findByRole("dialog", { name: "Discard changes?" })).toBeTruthy();
    expect(brief().value).toBe("Other");
    fireEvent.click(within(screen.getByRole("dialog", { name: "Discard changes?" })).getByRole("button", { name: "Discard changes" }));
    await screen.findByText("shut");
    expect(sent).toEqual([]);
  });

  it("shuts at once when nothing changed, by its Close or its chat no longer being the one shown", async () => {
    const { rerender } = render(<Sheet />);
    await ready();
    await act(async () => rerender(<Sheet current={false} />));
    await screen.findByText("shut");
    expect(screen.queryByRole("dialog", { name: "Discard changes?" })).toBeNull();
    cleanup();
    render(<Sheet />);
    await ready();
    // The foot's Close: with nothing to save there is no Cancel.
    fireEvent.click(within(sheet()).getAllByRole("button", { name: "Close" }).at(-1)!);
    await screen.findByText("shut");
  });

  it("on the API loop shows the one model every chat runs on, and clears a pick the chat still carries, alone or with Reset all", async () => {
    engine = "api";
    render(<Sheet chat={{ ...CHAT, modelPick: { model: "left-over", effort: "high" } }} />);
    await ready();
    await waitFor(() => expect(section("Model").textContent).toContain("Route One"));
    expect(within(section("Model")).queryByRole("combobox")).toBeNull();
    expect(within(section("Model")).getByRole("button", { name: "Model settings" })).toBeTruthy();
    expect(section("Model").textContent).toContain("left-over · high");
    expect(section("Defaults").textContent).toContain("Set here: Model, Brief, Tools");
    fireEvent.click(within(section("Model")).getByRole("button", { name: "Clear" }));
    // Said as what is written, not as the route's model.
    expect(note()).toBe("Model: own pick cleared");
    expect(save().textContent).toBe("Save");
    fireEvent.click(within(sheet()).getByRole("button", { name: "Reset all" }));
    fireEvent.click(save());
    await screen.findByText("shut");
    // One change the host takes whole: the pick cleared with the rest, nothing left behind it.
    expect(sent).toEqual([{ id: "c:flour", expected: 4, change: { model: {}, brief: null, toolAllow: null } }]);
  });

  it("says the models could not be read, never the API loop's one model, and reads them again on Retry", async () => {
    modelsFail = true;
    render(<Sheet />);
    await ready();
    const said = await within(section("Model")).findByRole("alert");
    expect(said.textContent).toContain("The models could not be read.");
    expect(section("Model").textContent).not.toContain("One model for every chat");
    modelsFail = false;
    fireEvent.click(within(said).getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(section("Model").textContent).toContain("Atlas Large · medium"));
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

  it("reads Auto's kept time as Ask once it runs out under an open draft: no Allow beside a line that says Ask", async () => {
    const until = Date.now() + 60_000;
    const { rerender } = render(<Sheet chat={{ ...CHAT, mode: { mode: "auto", until } }} />);
    await ready();
    fireEvent.change(brief(), { target: { value: "Other" } });
    expect(section("Mode").textContent).toContain("Auto");
    vi.useFakeTimers({ now: until + 1000, toFake: ["Date"] });
    await act(async () => rerender(<Sheet chat={{ ...CHAT, mode: { mode: "auto", until } }} />));
    expect(section("Mode").textContent).toContain("Ask");
    expect(note()).toBe("Brief changed");
    expect(save().textContent).toBe("Save");
  });
});
