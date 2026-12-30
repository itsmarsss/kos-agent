// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { AgentInfo } from "./api.js";
import { BlobSheet, NewBlobSheet } from "./AgentEditor.js";
import { ReachTags } from "./blobparts.js";
import type { SheetAction } from "./DraftDrawer.js";
import { groupsOf, scopeWords, ToolPicker, type ToolsRead } from "./ToolPicker.js";

const TOOLS = [
  { name: "files.read", description: "" },
  { name: "files.ls", description: "" },
  { name: "search.grep", description: "" },
  { name: "browser.visit", description: "" },
  { name: "memory.recall", description: "" },
  { name: "mcp.gmail.send_email", description: "" },
];

let saved: (body: Record<string, unknown>) => Response;

beforeEach(() => {
  saved = () => new Response(JSON.stringify({ agent: { name: "x" } }));
  vi.stubGlobal(
    "fetch",
    vi.fn(async (path: string, init?: RequestInit) => {
      if (path === "/api/tools") return new Response(JSON.stringify(TOOLS));
      if (path === "/api/agents") return new Response(JSON.stringify({ agents: [{ name: "recap" }], invalid: [] }));
      if (path === "/api/agents/save") return saved(JSON.parse(String(init?.body)) as Record<string, unknown>);
      return new Response("{}", { status: 404 });
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const fill = (label: string, value: string): void => {
  fireEvent.change(screen.getByLabelText(new RegExp(`^${label}`)), { target: { value } });
};

describe("the new blob form", () => {
  it("says a taken or odd name under the field, and keeps Create off", async () => {
    render(<NewBlobSheet open onMade={() => undefined} onClose={() => undefined} />);
    await waitFor(() => expect(vi.mocked(fetch)).toHaveBeenCalledWith("/api/agents", expect.anything()));
    fill("What it is for", "Writes a recap");
    fireEvent.change(screen.getByPlaceholderText(/You watch one listing/), { target: { value: "You recap." } });
    fill("Name", "Recap");
    await screen.findByText("There is already a blob called “recap”. Pick another name.");
    expect((screen.getByRole("button", { name: "Create" }) as HTMLButtonElement).disabled).toBe(true);
    fill("Name", "price watch");
    expect(screen.getByRole("alert").textContent).toMatch(/letters, digits and dashes/);
    fill("Name", "price-watch");
    expect(screen.queryByRole("alert")).toBeNull();
    expect((screen.getByRole("button", { name: "Create" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("shows no tools as none, and only no list as everything", () => {
    const { container, rerender } = render(<ReachTags tools={[]} />);
    expect(container.textContent).toBe("No tools");
    rerender(<ReachTags tools={undefined} />);
    expect(container.textContent).toBe("Everything KOS can do");
    rerender(<ReachTags tools={["memory"]} />);
    expect(container.textContent).toBe("Memory");
  });

  it("puts the server's refusal of the name on the name, and submits on Enter", async () => {
    saved = () => new Response(JSON.stringify({ error: "There is already a blob called “ghost”. Pick another name.", field: "name", problem: "taken" }), { status: 409 });
    render(<NewBlobSheet open onMade={() => undefined} onClose={() => undefined} />);
    fill("Name", "ghost");
    fill("What it is for", "Haunts");
    fireEvent.change(screen.getByPlaceholderText(/You watch one listing/), { target: { value: "You haunt." } });
    fireEvent.submit(screen.getByLabelText(/^Name/).closest("form")!);
    const said = await screen.findByRole("alert");
    expect(said.textContent).toBe("There is already a blob called “ghost”. Pick another name.");
    expect(said.closest("[data-field]")?.getAttribute("data-field")).toBe("Name");
  });

  it("keeps its looks folded away until asked", () => {
    render(<NewBlobSheet open onMade={() => undefined} onClose={() => undefined} />);
    expect(screen.queryByText(/Eyes/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "More Model, memory, looks" }));
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Model");
    fireEvent.click(screen.getByRole("button", { name: "Looks From the name" }));
    expect(screen.queryAllByText(/Eyes/).length).toBeGreaterThan(0);
  });
});

describe("a blob opened", () => {
  const blob = (over: Partial<AgentInfo> = {}): AgentInfo => ({ name: "price-watch", description: "Flags a jump", brief: "You watch.", memory: "own", tools: ["files", "memory"], project: "garden", path: "blobs/price-watch/blob.md", folder: "blobs/price-watch", updatedAt: 0, conversationId: "c1", ...over });
  const sheet = (agent: AgentInfo, over: { onClose?: () => void; onSaved?: () => void; actions?: SheetAction[] } = {}) => <BlobSheet agent={agent} actions={() => over.actions ?? []} onSaved={over.onSaved ?? (() => undefined)} onClose={over.onClose ?? (() => undefined)} />;
  const row = (name: RegExp): HTMLElement => screen.getByRole("button", { name });
  const brief = (words: string): void => {
    fireEvent.click(row(/^Brief/));
    fireEvent.change(screen.getByRole("textbox", { name: "Brief" }), { target: { value: words } });
  };

  it("is rows, with nothing to fill in and no foot, and no Save until something differs", () => {
    render(sheet(blob()));
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    row(/^Brief You watch\.$/);
    row(/^When Only when asked$/);
    fireEvent.click(row(/^Brief/));
    fireEvent.change(screen.getByRole("textbox", { name: "Brief" }), { target: { value: "You watch closely." } });
    expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(false);
    fireEvent.change(screen.getByRole("textbox", { name: "Brief" }), { target: { value: "You watch." } });
    expect(document.querySelector("form")!.hasAttribute("data-changed")).toBe(false);
  });

  it("saves over what became of the rest meanwhile, and keeps whose it is", async () => {
    const sent = vi.fn();
    saved = (body) => (sent(body), new Response(JSON.stringify({ agent: { name: "price-watch" } })));
    const { rerender } = render(sheet(blob()));
    fireEvent.click(row(/^Brief/));
    fireEvent.change(screen.getByRole("textbox", { name: "Brief" }), { target: { value: "Mine." } });
    rerender(sheet(blob({ brief: "Theirs.", description: "Flags a drop" })));
    expect((screen.getByRole("textbox", { name: "Brief" }) as HTMLTextAreaElement).value).toBe("Mine.");
    row(/^What it is for Flags a drop$/);
    expect(screen.getByRole("status").textContent).toBe("Changed elsewhere: Brief. Save keeps yours.");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(sent).toHaveBeenCalledWith(expect.objectContaining({ brief: "Mine.", description: "Flags a drop", project: "garden", tools: ["files", "memory"] })));
  });

  it("opens the row a refusal is about, with all that was typed", async () => {
    saved = () => new Response(JSON.stringify({ error: "That isn't a schedule.", field: "schedule", problem: "invalid" }), { status: 400 });
    render(sheet(blob({ schedule: "0 9 * * *", prompt: "Look." })));
    fireEvent.click(row(/^Brief/));
    fireEvent.change(screen.getByRole("textbox", { name: "Brief" }), { target: { value: "Mine." } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect((await screen.findByRole("alert")).textContent).toBe("That isn't a schedule.");
    expect(row(/^When/).getAttribute("aria-expanded")).toBe("true");
    row(/^Brief, changed Mine\.$/);
  });

  it("says a refused name over the buttons, there being no field for it", async () => {
    saved = () => new Response(JSON.stringify({ error: "There is no blob called “price-watch”.", field: "name", problem: "invalid" }), { status: 400 });
    render(sheet(blob()));
    brief("Mine.");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect((await screen.findByRole("alert")).closest(".chatcfg-foot")).not.toBeNull();
  });

  it("takes nothing typed while it is saved, and all of it again once refused", async () => {
    let answer = (_: Response): void => undefined;
    const waits = new Promise<Response>((done) => (answer = done));
    vi.mocked(fetch).mockImplementation(async (path) => (path === "/api/agents/save" ? waits : new Response("[]")));
    render(sheet(blob()));
    brief("Mine.");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(document.querySelector("form")!.hasAttribute("inert")).toBe(true);
    // Nor is it left meanwhile.
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog", { name: "Discard changes?" })).toBeNull();
    answer(new Response(JSON.stringify({ error: "no" }), { status: 500 }));
    await waitFor(() => expect(document.querySelector("form")!.hasAttribute("inert")).toBe(false));
    expect(screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Brief" }).value).toBe("Mine.");
  });

  it("stays, with what was typed, where its Delete is refused", async () => {
    const gone = vi.fn();
    const act = vi.fn(async () => false);
    render(sheet(blob(), { actions: [{ label: "Delete", danger: true, confirm: { text: "Delete it?", yes: "Delete for good" }, act, gone }] }));
    brief("Mine.");
    const remove = (): void => {
      fireEvent.click(screen.getByRole("button", { name: "Price watch's actions" }));
      fireEvent.click(screen.getByRole("menuitem", { name: "Delete…" }));
      fireEvent.click(screen.getByRole("button", { name: "Delete for good" }));
    };
    remove();
    await waitFor(() => expect(act).toHaveBeenCalledTimes(1));
    await new Promise((r) => setTimeout(r, 20));
    expect(gone).not.toHaveBeenCalled();
    expect(screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Brief" }).value).toBe("Mine.");
    act.mockResolvedValue(true);
    remove();
    await waitFor(() => expect(gone).toHaveBeenCalledTimes(1));
  });

  it.each(["Cancel", "Escape"])("asks before %s loses a change", (way) => {
    const onClose = vi.fn();
    render(sheet(blob(), { onClose }));
    brief("Mine.");
    if (way === "Cancel") fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    else fireEvent.keyDown(screen.getByRole("textbox", { name: "Brief" }), { key: "Escape" });
    screen.getByRole("dialog", { name: "Discard changes?" });
    expect(onClose).not.toHaveBeenCalled();
  });

  it("asks before a changed draft is lost, naming what changed", () => {
    const onClose = vi.fn();
    render(sheet(blob(), { onClose }));
    fireEvent.click(row(/^Brief/));
    fireEvent.change(screen.getByRole("textbox", { name: "Brief" }), { target: { value: "Mine." } });
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    const asks = screen.getByRole("dialog", { name: "Discard changes?" });
    expect(asks.querySelector(".modal-body")!.textContent).toBe("Brief");
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Discard changes" }));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("saves None as no tools and Everything as every tool, and shows each as it is kept", async () => {
    const sent: Record<string, unknown>[] = [];
    saved = (body) => (sent.push(body), new Response(JSON.stringify({ agent: { name: "price-watch" } })));
    const press = async (preset: string): Promise<void> => {
      fireEvent.click(row(/^Tools/));
      fireEvent.click(await screen.findByRole("button", { name: preset }));
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
    };
    const first = render(sheet(blob()));
    await press("None");
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({ tools: [], project: "garden" });
    first.unmount();
    render(sheet(blob({ tools: [] })));
    row(/^Tools None/);
    await press("Everything");
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(sent[1]).toMatchObject({ tools: null });
  });
});

describe("the tool picker", () => {
  it("groups families into plain groups, the rest as Everything else", () => {
    expect(groupsOf(["browser", "files", "memory", "mcp", "search"]).map((g) => [g.name, g.families])).toEqual([
      ["Files and folders", ["files", "search"]],
      ["The web", ["browser"]],
      ["Memory", ["memory"]],
      ["Everything else", ["mcp"]],
    ]);
  });

  const read = (over: Partial<ToolsRead> = {}): ToolsRead => ({ tools: TOOLS, failed: false, retry: () => undefined, ...over });

  it("says a scope in a word or two", () => {
    const families = ["browser", "files", "memory", "mcp", "search"];
    expect(scopeWords(null, families)).toBe("Everything");
    expect(scopeWords([], families)).toBe("None");
    expect(scopeWords(["files", "memory"], families)).toBe("2 of 4 groups");
  });

  it("switches a whole group off from the full toolkit, and shows the families only under Tool families", () => {
    const onChange = vi.fn();
    render(<ToolPicker read={read()} allow={null} onChange={onChange} />);
    expect(screen.queryByText("files")).toBeNull();
    fireEvent.click(screen.getByRole("switch", { name: "Files and folders" }));
    expect(onChange).toHaveBeenCalledWith(["browser", "mcp", "memory"]);
    fireEvent.click(screen.getByRole("button", { name: "Tool families" }));
    expect(screen.getByText("files")).toBeTruthy();
    expect(screen.getByText("Read a file, List files")).toBeTruthy();
  });

  it("offers the two named scopes, the one in force pressed, and says a group that is partly on", () => {
    const onChange = vi.fn();
    const { rerender } = render(<ToolPicker read={read()} allow={null} onChange={onChange} />);
    expect(screen.getByRole("button", { name: "Everything" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "None" }));
    expect(onChange).toHaveBeenLastCalledWith([]);
    rerender(<ToolPicker read={read()} allow={["files"]} onChange={onChange} />);
    expect(screen.getByRole("button", { name: "Everything" }).getAttribute("aria-pressed")).toBe("false");
    expect(screen.getByRole("button", { name: "None" }).getAttribute("aria-pressed")).toBe("false");
    expect(screen.getByText("1 of 2")).toBeTruthy();
    expect(screen.getByRole("switch", { name: "Files and folders" }).getAttribute("aria-checked")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Everything" }));
    expect(onChange).toHaveBeenLastCalledWith(null);
  });

  it("holds the rows' room while the tools are read, and offers a retry when the read fails", () => {
    const retry = vi.fn();
    const { rerender } = render(<ToolPicker read={read({ tools: null })} allow={null} onChange={() => undefined} />);
    expect(screen.queryByRole("switch")).toBeNull();
    expect(screen.getByLabelText("Reading the tools").getAttribute("aria-busy")).toBe("true");
    rerender(<ToolPicker read={read({ tools: null, failed: true, retry })} allow={null} onChange={() => undefined} />);
    expect(screen.getByRole("alert").textContent).toContain("The tools could not be read.");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(retry).toHaveBeenCalledOnce();
  });
});
