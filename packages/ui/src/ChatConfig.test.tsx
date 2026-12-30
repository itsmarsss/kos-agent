// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { ASK_SETTLE_MS } from "@kos/kit";
import type { ChatSettings } from "@kos/shared";
import { useState, type ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Conversation } from "./api.js";
import { ChatConfig } from "./ChatConfig.js";
import { leaving } from "./navhistory.js";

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

function Sheet({ chat = CHAT, onSaved = () => undefined }: { chat?: Conversation; onSaved?: () => void }): ReactElement {
  const [open, setOpen] = useState(true);
  return (
    <>
      <ChatConfig open={open} conversation={chat} onSaved={onSaved} onClose={() => setOpen(false)} />
      <p>{open ? "open" : "shut"}</p>
    </>
  );
}

const sheet = (): HTMLElement => document.querySelector<HTMLElement>(".draft-drawer")!;
const row = (name: string): HTMLElement => sheet().querySelector<HTMLElement>(`.value-row[data-field="${name}"]`)!;
const rowNames = (): string[] => [...sheet().querySelectorAll(".value-row-name")].map((e) => e.textContent ?? "");
/** Opens a row where it is shut. */
const open = (name: string): HTMLElement => {
  const head = row(name).querySelector<HTMLElement>("button.value-row-head")!;
  if (head.getAttribute("aria-expanded") === "false") fireEvent.click(head);
  return row(name);
};
const foot = (): HTMLElement | null => sheet().querySelector<HTMLElement>(".sheet-foot");
const save = (): HTMLButtonElement => within(foot()!).getByRole("button", { name: /^(Save|Allow and save|Saving…)$/ });
const allows = (): string => foot()?.querySelector(".sheet-foot-note")?.textContent ?? "";
const press = (name: string, box: HTMLElement = sheet()): void => void fireEvent.click(within(box).getByRole("button", { name }));
const flip = (name: string): void => void fireEvent.click(within(sheet()).getByRole("switch", { name }));
/** The sheet once its tools and its model are read. */
const ready = (): Promise<void> => waitFor(() => (expect(row("Model")).not.toBeNull(), expect(row("Model").querySelector(".skeleton")).toBeNull()));
/** The tools' row open, its groups read. */
const tools = async (): Promise<void> => {
  await ready();
  open("Tools");
  await within(row("Tools")).findByRole("switch", { name: "Files and folders" });
};
const brief = (): HTMLTextAreaElement => within(open("Brief")).getByRole("textbox", { name: "Brief" }) as HTMLTextAreaElement;
const name = (): HTMLInputElement => within(sheet()).getByRole("textbox", { name: "Name" }) as HTMLInputElement;
const menu = async (item: string): Promise<HTMLButtonElement> => {
  fireEvent.click(within(sheet()).getByRole("button", { name: /'s actions$/ }));
  return (await screen.findByRole("menuitem", { name: item })) as HTMLButtonElement;
};
const pick = async (item: string): Promise<void> => void fireEvent.click(await menu(item));
/** Past the moment after a rebase in which a press does not count. */
const settle = (): Promise<void> =>
  act(async () => {
    await new Promise((r) => setTimeout(r, ASK_SETTLE_MS + 20));
  });

describe("a chat's Configure sheet", () => {
  it("is the chat's rows, each saying what is in force, with no foot until something is changed", async () => {
    render(<Sheet />);
    await ready();
    expect(sheet().querySelector(".sheet-title")!.textContent).toBe("Flour order");
    expect(rowNames()).toEqual(["Model", "Mode", "Brief", "Tools", "More"]);
    expect(row("Model").textContent).toContain("Default: Atlas Large");
    expect(row("Mode").textContent).toContain("Ask");
    expect(row("Brief").textContent).toContain("Say the delivery date.");
    await waitFor(() => expect(row("Tools").textContent).toContain("2 of 4 groups"));
    expect(row("Tools").textContent).toContain("Files and folders, the web");
    expect(foot()).toBeNull();
    expect(sheet().querySelector("[data-changed]")).toBeNull();
    // One row is open at a time.
    open("Mode");
    open("Brief");
    expect(sheet().querySelectorAll(".value-row.is-open")).toHaveLength(1);
  });

  it("keeps thinking and the full toolkit behind More, and gives them a row where they are set", async () => {
    render(<Sheet chat={{ ...CHAT, toolAllow: null }} />);
    await ready();
    expect(rowNames()).toEqual(["Model", "Mode", "Brief", "More"]);
    cleanup();
    render(<Sheet chat={{ ...CHAT, modelPick: { effort: "high" } }} />);
    await ready();
    expect(rowNames()).toEqual(["Model", "Thinking", "Mode", "Brief", "Tools"]);
    expect(row("Thinking").textContent).toContain("High");
  });

  it("keeps a change as a draft, marks its row, and writes it as one change over the version it was read at", async () => {
    const onSaved = vi.fn();
    render(<Sheet onSaved={onSaved} />);
    await tools();
    flip("The web");
    fireEvent.change(brief(), { target: { value: "Say the date first." } });
    expect(sent).toEqual([]);
    expect(sheet().querySelector("form[data-changed]")).not.toBeNull();
    expect(row("Brief").querySelector(".value-row-dot")).not.toBeNull();
    expect(row("Tools").querySelector(".value-row-dot")).not.toBeNull();
    expect(row("Mode").querySelector(".value-row-dot")).toBeNull();
    // Narrower: a plain Save.
    expect(save().textContent).toBe("Save");
    expect(allows()).toBe("");
    fireEvent.click(save());
    await screen.findByText("shut");
    expect(sent).toEqual([{ id: "c:flour", expected: 4, change: { brief: "Say the date first.", toolAllow: ["files", "search"] } }]);
    expect(onSaved).toHaveBeenCalledOnce();
  });

  it("reads Allow and save for every road to more tools, and names what is added", async () => {
    render(<Sheet />);
    await tools();
    // A group that was off.
    flip("Memory");
    expect(save().textContent).toBe("Allow and save");
    expect(allows()).toBe("Adds Memory");
    flip("Memory");
    expect(sheet().querySelector("[data-changed]")).toBeNull();
    press("Everything", row("Tools"));
    expect(save().textContent).toBe("Allow and save");
    expect(allows()).toBe("Adds Memory, Run code and what is added later");
    press("None", row("Tools"));
    expect(save().textContent).toBe("Save");
    // The defaults are the full toolkit.
    await pick("Reset to defaults");
    expect(row("Tools").textContent).toContain("Everything");
    expect(brief().value).toBe("");
    expect(save().textContent).toBe("Allow and save");
    expect(allows()).toBe("Adds Memory, Run code and what is added later");
    expect((await menu("Reset to defaults")).disabled).toBe(true);
    expect(sent).toEqual([]);
  });

  it("says a family added inside a group that is already on, though the count of groups does not move", async () => {
    render(<Sheet chat={{ ...CHAT, toolAllow: ["files", "shell"] }} />);
    await tools();
    press("Tool families");
    flip("danger");
    expect(save().textContent).toBe("Allow and save");
    expect(allows()).toBe("Adds danger in Run code");
    // A partly-on group's own switch, off then on, brings its other family in.
    flip("danger");
    flip("Files and folders");
    flip("Files and folders");
    expect(allows()).toBe("Adds search in Files and folders");
    expect(save().textContent).toBe("Allow and save");
  });

  it("asks to be allowed for Auto, a longer Auto and sessions, says what Auto does, and not for a shorter one", async () => {
    render(<Sheet />);
    await ready();
    press("Auto", open("Mode"));
    expect(allows()).toBe("Goes ahead without asking");
    press("1 hour", row("Mode"));
    expect(save().textContent).toBe("Allow and save");
    flip("Start sessions too");
    expect(allows()).toBe("Goes ahead without asking, Start sessions too");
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
    open("Mode");
    flip("Start sessions too");
    expect(save().textContent).toBe("Allow and save");
    expect(allows()).toBe("Start sessions too");
    flip("Start sessions too");
    press("This task", row("Mode"));
    expect(save().textContent).toBe("Save");
    expect(allows()).toBe("");
  });

  it("saves a plain draft on Enter in the name, and never one that lets the chat do more", async () => {
    render(<Sheet />);
    await ready();
    press("Auto", open("Mode"));
    await pick("Rename");
    fireEvent.change(name(), { target: { value: "Flour" } });
    expect(save().textContent).toBe("Allow and save");
    const form = name().closest("form")!;
    fireEvent.submit(form);
    fireEvent.keyDown(name(), { key: "Enter", metaKey: true });
    await act(async () => Promise.resolve());
    expect(sent).toEqual([]);
    expect(screen.getByText("open")).toBeTruthy();
    // The button is not the form's own: only a press on it allows.
    expect(save().getAttribute("type")).toBe("button");
    // Back to Ask, the name alone is a plain change: Enter saves it.
    press("Ask", open("Mode"));
    expect(save().textContent).toBe("Save");
    fireEvent.submit(form);
    await screen.findByText("shut");
    expect(sent).toEqual([{ id: "c:flour", expected: 4, change: { title: "Flour" } }]);
  });

  it("holds Save while the name is empty, and says why on its row", async () => {
    render(<Sheet />);
    await ready();
    await pick("Rename");
    fireEvent.change(name(), { target: { value: " " } });
    expect(save().disabled).toBe(true);
    expect(row("Name").textContent).toContain("Give it a name first.");
    expect(document.getElementById(save().getAttribute("aria-describedby")!)!.textContent).toBe("Give it a name first.");
  });

  it("offers no Rename where the host will not rename the thread, and still saves the rest", async () => {
    render(<Sheet chat={{ ...CHAT, id: "project:bakery", title: "Bakery", kind: "project", renamable: false }} />);
    await ready();
    fireEvent.change(brief(), { target: { value: "Keep the orders." } });
    await menu("Model settings");
    expect(screen.queryByRole("menuitem", { name: "Rename" })).toBeNull();
    fireEvent.click(save());
    await screen.findByText("shut");
    expect(sent).toEqual([{ id: "project:bakery", expected: 4, change: { brief: "Keep the orders." } }]);
  });

  it("holds the brief of KOS's own chat as KOS's own, with nowhere to send the owner, and leaves its tools the owner's", async () => {
    render(<Sheet chat={{ ...CHAT, id: "orchestrator:owner", title: "KOS", kind: "orchestrator", brief: "You are KOS.", toolAllow: ["files"], renamable: false, setBy: { by: "kos", parts: ["brief"] } }} />);
    await tools();
    expect(row("Brief").textContent).toContain("KOS's own");
    flip("Memory");
    expect(within(open("Brief")).queryByRole("textbox")).toBeNull();
    expect(within(row("Brief")).getAllByRole("button")).toHaveLength(1);
    // The defaults leave what is KOS's as it is.
    await pick("Reset to defaults");
    expect(row("Brief").textContent).toContain("You are KOS.");
    open("Tools");
    flip("Run code");
    fireEvent.click(save());
    await screen.findByText("shut");
    expect(sent).toEqual([{ id: "orchestrator:owner", expected: 4, change: { toolAllow: ["files", "http", "memory", "search"] } }]);
  });

  it("holds a guest room's brief and tools as its room's, with the way to its home chat while there is one", async () => {
    const room = { ...CHAT, id: "room:9001", title: "#orders room", renamable: false };
    render(<Sheet chat={{ ...room, setBy: { by: "room", parts: ["brief", "tools"], home: "c:home" } }} />);
    await ready();
    expect(row("Brief").textContent).toContain("Set by its room");
    expect(row("Tools").textContent).toContain("Set by its room");
    // Read here and not changed: a row with nothing to open.
    expect(within(row("Tools")).queryByRole("button")).toBeNull();
    expect(within(open("Brief")).queryByRole("textbox")).toBeNull();
    press("Its home chat", row("Brief"));
    await waitFor(() => expect(window.location.hash).toBe("#/chats/c%3Ahome"));
    // Its home gone: held all the same, with no link to nowhere.
    cleanup();
    render(<Sheet chat={{ ...room, setBy: { by: "room", parts: ["brief", "tools"] } }} />);
    await ready();
    expect(within(open("Brief")).queryByRole("button", { name: "Its home chat" })).toBeNull();
    await menu("Model settings");
    expect(screen.queryByRole("menuitem", { name: "Its home chat" })).toBeNull();
  });

  it("holds a blob thread's brief and tools as its blob's, nothing of them for the defaults to put back, and the rest still saved", async () => {
    render(<Sheet chat={{ ...CHAT, id: "agent:price-watch", title: "Price watch", kind: "agent", role: "price-watch", brief: "You watch one listing.", toolAllow: ["http"], renamable: false, setBy: { by: "blob", parts: ["brief", "tools"], blob: "price-watch" } }} />);
    await ready();
    expect(row("Brief").textContent).toContain("Set by its blob");
    expect(row("Tools").textContent).toContain("Set by its blob");
    // Neither is this chat's setting.
    expect((await menu("Reset to defaults")).disabled).toBe(true);
    // Its mode is its own, and a save sends that alone.
    press("Auto", open("Mode"));
    fireEvent.click(save());
    await waitFor(() => expect(sent).toEqual([{ id: "agent:price-watch", expected: 4, change: { mode: { mode: "auto" } } }]));
  });

  it("opens the blob's editor from a blob thread's brief and from its actions, asking first about a changed draft", async () => {
    const onEditBlob = vi.fn();
    const blob = <ChatConfig open conversation={{ ...CHAT, setBy: { by: "blob", parts: ["brief", "tools"], blob: "price-watch" } }} onEditBlob={onEditBlob} onSaved={() => undefined} onClose={() => undefined} />;
    render(blob);
    await ready();
    press("Edit Price watch", open("Brief"));
    await waitFor(() => expect(onEditBlob).toHaveBeenCalledWith("price-watch"));
    cleanup();
    onEditBlob.mockClear();
    render(blob);
    await ready();
    press("Auto", open("Mode"));
    await pick("Edit Price watch");
    const ask = await screen.findByRole("dialog", { name: "Discard changes?" });
    expect(onEditBlob).not.toHaveBeenCalled();
    press("Discard changes", ask);
    await waitFor(() => expect(onEditBlob).toHaveBeenCalledWith("price-watch"));
  });

  it("says a refused change on the row it was about, keeps the draft, and still reads Allow for the retry", async () => {
    const onSaved = vi.fn();
    answers.push({ status: 400, body: { error: "a blob's own thread cannot be renamed.", reason: "refused", part: "title" } });
    render(<Sheet onSaved={onSaved} />);
    await tools();
    flip("Run code");
    await pick("Rename");
    fireEvent.change(name(), { target: { value: "Flour" } });
    press("Auto", open("Mode"));
    fireEvent.click(save());
    await waitFor(() => expect(row("Name").textContent).toContain("A blob's own thread cannot be renamed."));
    // Said once: it is on its row, so not over the buttons too.
    expect(sheet().querySelector(".chatcfg-error")).toBeNull();
    expect(screen.getByText("open")).toBeTruthy();
    expect(onSaved).not.toHaveBeenCalled();
    // The whole draft is still to save, and still a widening.
    expect(allows()).toBe("Adds Run code, goes ahead without asking");
    expect(save().textContent).toBe("Allow and save");
    fireEvent.click(save());
    await screen.findByText("shut");
    expect(sent).toHaveLength(2);
    expect(sent[1]).toEqual(sent[0]);
  });

  it("says a refused model on its row", async () => {
    answers.push({ status: 400, body: { error: "That model is not listed.", reason: "refused", part: "model" } });
    render(<Sheet chat={{ ...CHAT, modelPick: { model: "swift-mini" } }} />);
    await ready();
    fireEvent.change(brief(), { target: { value: "Other" } });
    fireEvent.click(save());
    await waitFor(() => expect(row("Model").textContent).toContain("That model is not listed."));
    expect(sheet().querySelector(".chatcfg-error")).toBeNull();
  });

  it("names what lets it do more by the time of the press, though it did not when it was drawn, and waits for another", async () => {
    const start = Date.now();
    const clock = vi.spyOn(Date, "now").mockReturnValue(start);
    // Auto ends in seven hours: an hour from now is sooner.
    render(<Sheet chat={{ ...CHAT, mode: { mode: "auto", until: start + 7 * 3_600_000 } }} />);
    await ready();
    press("1 hour", open("Mode"));
    expect(save().textContent).toBe("Save");
    clock.mockReturnValue(start + 6.5 * 3_600_000);
    fireEvent.click(save());
    expect(sent).toEqual([]);
    expect(save().textContent).toBe("Allow and save");
    expect(allows()).toBe("Auto may last longer");
    expect(document.getElementById(save().getAttribute("aria-describedby")!)!.textContent).toBe("Auto may last longer");
    // Not by the same press, nor by a key held since: by the next.
    fireEvent.click(save());
    expect(sent).toEqual([]);
    clock.mockReturnValue(start + 6.5 * 3_600_000 + ASK_SETTLE_MS);
    expect(fireEvent.keyDown(save(), { key: "Enter", repeat: true })).toBe(false);
    expect(fireEvent.keyDown(save(), { key: "Enter" })).toBe(true);
    fireEvent.click(save());
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]!.change).toEqual({ mode: { mode: "auto", until: start + 7.5 * 3_600_000 + ASK_SETTLE_MS } });
    clock.mockRestore();
  });

  it("says a save was not made though what was wanted is so already, written elsewhere", async () => {
    answers.push({ status: 409, body: { error: "stale", reason: "stale", settings: settings({ version: 6, brief: "Other" }) } });
    render(<Sheet />);
    await ready();
    fireEvent.change(brief(), { target: { value: "Other" } });
    fireEvent.click(save());
    await waitFor(() => expect(sheet().querySelector(".chatcfg-error")?.textContent).toMatch(/^Not saved\. /));
    expect(sheet().querySelector("[data-changed]")).toBeNull();
    expect(save().disabled).toBe(true);
  });

  it("on a save made over settings written elsewhere, writes nothing, takes them in under the draft, and waits for another press", async () => {
    const onSaved = vi.fn();
    // Elsewhere the scope was cut to files alone and the chat renamed.
    answers.push({ status: 409, body: { error: "This chat's settings changed since they were read.", reason: "stale", settings: settings({ version: 7, brief: "Theirs", toolAllow: ["files"] }) } });
    render(<Sheet onSaved={onSaved} />);
    await tools();
    // The owner only takes The web away: a plain Save over what the sheet shows.
    flip("The web");
    expect(save().textContent).toBe("Save");
    fireEvent.click(save());
    await waitFor(() => expect(sheet().querySelector(".chatcfg-error")?.textContent).toBe("Not saved. Changed elsewhere: Brief, Tools. Your changes are kept."));
    expect(sheet().querySelector(".chatcfg-elsewhere")).toBeNull();
    expect(screen.getByText("open")).toBeTruthy();
    expect(onSaved).toHaveBeenCalledOnce();
    // What was not touched follows; the draft's scope now adds search back, and says so.
    expect(row("Brief").textContent).toContain("Theirs");
    expect(allows()).toBe("Adds search in Files and folders");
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
    await waitFor(() => expect(sheet().querySelector(".chatcfg-error")?.textContent).toBe("Not saved. Written elsewhere meanwhile."));
    await settle();
    fireEvent.click(save());
    await screen.findByText("shut");
    expect(sent.map((s) => s.expected)).toEqual([4, 6]);
  });

  it("takes in what the page reads while it is open: untouched rows follow, a narrowing that became a widening flips the button with a note", async () => {
    const { rerender } = render(<Sheet />);
    await tools();
    flip("The web");
    fireEvent.change(brief(), { target: { value: "Mine" } });
    expect(save().textContent).toBe("Save");
    await act(async () => rerender(<Sheet chat={{ ...CHAT, title: "Renamed elsewhere", brief: "Theirs", toolAllow: ["files"], mode: { mode: "auto" }, settingsVersion: 6 }} />));
    expect(sheet().querySelector(".sheet-title")!.textContent).toBe("Renamed elsewhere");
    expect(brief().value).toBe("Mine");
    expect(row("Mode").textContent).toContain("Auto · until off");
    // Of what changed elsewhere, what a save would write over.
    expect(sheet().querySelector(".chatcfg-elsewhere")!.textContent).toBe("Changed elsewhere: Brief, Tools. Save keeps yours.");
    expect(allows()).toBe("Adds search in Files and folders");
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
    expect(row("Tools").textContent).toContain("Set by its schedule");
    expect(within(row("Tools")).queryByRole("button")).toBeNull();
    expect(brief().readOnly).toBe(false);
    await pick("Its schedule");
    await waitFor(() => expect(window.location.hash).toBe("#/schedule/Invoice%20check"));
  });

  it("says KOS is halted when Auto is refused for it, and keeps the draft", async () => {
    answers.push({ status: 409, body: { error: "KOS is halted. Resume it, then set Auto.", reason: "refused", part: "mode" } });
    render(<Sheet />);
    await ready();
    press("Auto", open("Mode"));
    fireEvent.click(save());
    await waitFor(() => expect(row("Mode").textContent).toContain("KOS is halted. Resume it, then set Auto."));
    expect(screen.getByText("open")).toBeTruthy();
    expect(save().textContent).toBe("Allow and save");
  });

  it("takes in settings that differ at the same version: Auto ended by a halt is not set again under a plain Save", async () => {
    // Auto, until off, with sessions. The owner switches sessions off: narrower, a plain Save.
    const on = { ...CHAT, mode: { mode: "auto" as const, sessions: true } };
    const { rerender } = render(<Sheet chat={on} />);
    await ready();
    open("Mode");
    flip("Start sessions too");
    expect(save().textContent).toBe("Save");
    // The list now says Ask, at the count the sheet already holds (a host that did not move it).
    const { mode: _ended, ...ask } = on;
    await act(async () => rerender(<Sheet chat={ask} />));
    expect(sheet().querySelector(".chatcfg-elsewhere")!.textContent).toBe("Changed elsewhere: Mode. Save keeps yours.");
    // The same draft now sets Auto over Ask: it says so, and asks.
    expect(allows()).toBe("Goes ahead without asking");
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
    await tools();
    flip("The web");
    fireEvent.click(save());
    await waitFor(() => expect(save().textContent).toBe("Saving…"));
    // The page's own read lands first, with the same settings the refusal will carry.
    await act(async () => rerender(<Sheet chat={{ ...CHAT, ...fresh, settingsVersion: 7 }} />));
    await act(async () => land());
    await waitFor(() => expect(sheet().querySelector(".chatcfg-error")?.textContent).toBe("Not saved. Written elsewhere meanwhile."));
    expect(save().textContent).toBe("Allow and save");
    // The button came back reading Allow: a press right then does not count.
    fireEvent.click(save());
    expect(sent).toHaveLength(1);
    await settle();
    fireEvent.click(save());
    await screen.findByText("shut");
    expect(sent[1]).toEqual({ id: "c:flour", expected: 7, change: { toolAllow: ["files", "search"] } });
  });

  it("stays open while a save is on its way, and shuts when it lands", async () => {
    let land!: () => void;
    hold = new Promise<void>((r) => (land = r));
    render(<Sheet />);
    await ready();
    fireEvent.change(brief(), { target: { value: "Other" } });
    fireEvent.click(save());
    await waitFor(() => expect(save().textContent).toBe("Saving…"));
    // The ×, Cancel and Escape wait for the answer: no question, no shut.
    press("Close");
    press("Cancel");
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Discard changes?" })).toBeNull();
    expect(screen.getByText("open")).toBeTruthy();
    await act(async () => land());
    await screen.findByText("shut");
    expect(sent).toHaveLength(1);
  });

  it("asks before a changed draft is left, by Cancel or for another page", async () => {
    render(<Sheet />);
    await ready();
    fireEvent.change(brief(), { target: { value: "Other" } });
    press("Cancel");
    const ask = await screen.findByRole("dialog", { name: "Discard changes?" });
    expect(ask.querySelector(".modal-body")!.textContent).toBe("Brief");
    press("Keep editing", ask);
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Discard changes?" })).toBeNull());
    expect(screen.getByText("open")).toBeTruthy();
    // On to another chat (a notification, a command): the draft is not dropped unasked.
    const gone = vi.fn();
    act(() => leaving(gone));
    const again = await screen.findByRole("dialog", { name: "Discard changes?" });
    expect(brief().value).toBe("Other");
    expect(gone).not.toHaveBeenCalled();
    press("Discard changes", again);
    await screen.findByText("shut");
    await waitFor(() => expect(gone).toHaveBeenCalledOnce());
    expect(sent).toEqual([]);
  });

  it("shuts at once when nothing changed, by its Close or as the page is left", async () => {
    render(<Sheet />);
    await ready();
    const gone = vi.fn();
    act(() => leaving(gone));
    await screen.findByText("shut");
    expect(gone).toHaveBeenCalledOnce();
    expect(screen.queryByRole("dialog", { name: "Discard changes?" })).toBeNull();
    cleanup();
    render(<Sheet />);
    await ready();
    press("Close");
    await screen.findByText("shut");
  });

  it("on the API loop shows the one model every chat runs on, and clears a pick the chat still carries, alone or with the defaults", async () => {
    engine = "api";
    render(<Sheet chat={{ ...CHAT, modelPick: { model: "left-over", effort: "high" } }} />);
    await waitFor(() => expect(row("Model").textContent).toContain("Route One"));
    expect(within(sheet()).queryByRole("combobox")).toBeNull();
    expect(row("Model").textContent).toContain("Unused pick: left-over · High");
    press("Clear the pick", open("Model"));
    expect(row("Model").textContent).toContain("For every chat");
    expect(save().textContent).toBe("Save");
    await pick("Reset to defaults");
    fireEvent.click(save());
    await screen.findByText("shut");
    // One change the host takes whole: the pick cleared with the rest, nothing left behind it.
    expect(sent).toEqual([{ id: "c:flour", expected: 4, change: { model: {}, brief: null, toolAllow: null } }]);
  });

  it("says the models could not be read, never the API loop's one model, and reads them again on Retry", async () => {
    modelsFail = true;
    render(<Sheet />);
    await waitFor(() => expect(row("Model").textContent).toContain("Couldn't load"));
    expect(row("Model").textContent).not.toContain("For every chat");
    modelsFail = false;
    press("Retry", open("Model"));
    await waitFor(() => expect(row("Model").textContent).toContain("Default: Atlas Large"));
  });

  it("says the tools could not be read, and reads them again on Retry", async () => {
    const real = globalThis.fetch;
    let fail = true;
    vi.stubGlobal("fetch", vi.fn(async (path: string, init?: RequestInit) => (path === "/api/tools" && fail ? new Response("{}", { status: 500 }) : real(path, init))));
    render(<Sheet />);
    await ready();
    open("Tools");
    const said = await within(sheet()).findByText(/The tools could not be read/);
    fail = false;
    press("Retry", said.closest("p")!);
    await tools();
  });

  it("reads Auto's kept time as Ask once it runs out under an open draft: no Allow beside a row that says Ask", async () => {
    const until = Date.now() + 60_000;
    const { rerender } = render(<Sheet chat={{ ...CHAT, mode: { mode: "auto", until } }} />);
    await ready();
    fireEvent.change(brief(), { target: { value: "Other" } });
    expect(row("Mode").textContent).toContain("Auto");
    vi.useFakeTimers({ now: until + 1000, toFake: ["Date"] });
    await act(async () => rerender(<Sheet chat={{ ...CHAT, mode: { mode: "auto", until } }} />));
    expect(row("Mode").textContent).toContain("Ask");
    expect(allows()).toBe("");
    expect(save().textContent).toBe("Save");
  });
});
