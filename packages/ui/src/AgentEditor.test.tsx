// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AgentEditor } from "./AgentEditor.js";
import type { AgentInfo } from "./api.js";
import { ReachTags } from "./blobparts.js";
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
    render(<AgentEditor onSaved={() => undefined} onCancel={() => undefined} />);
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

  it("saves None as no tools and not as every tool, and says whose the blob is", async () => {
    const sent: Record<string, unknown>[] = [];
    saved = (body) => (sent.push(body), new Response(JSON.stringify({ agent: { name: "beds" } })));
    const beds = { name: "beds", description: "Plans", brief: "You plan.", memory: "own", project: "garden", tools: ["memory"] } as unknown as AgentInfo;
    const press = async (preset: string): Promise<void> => {
      fireEvent.click(await screen.findByRole("button", { name: preset }));
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
    };
    const first = render(<AgentEditor initial={beds} onSaved={() => undefined} onCancel={() => undefined} />);
    await press("None");
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({ tools: [], project: "garden" });
    first.unmount();
    // Opened again it is still None, and Everything is said, not left out.
    render(<AgentEditor initial={{ ...beds, tools: [] }} onSaved={() => undefined} onCancel={() => undefined} />);
    expect((await screen.findByRole("button", { name: "None" })).getAttribute("aria-pressed")).toBe("true");
    await press("Everything");
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(sent[1]).toMatchObject({ tools: null });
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
    render(<AgentEditor onSaved={() => undefined} onCancel={() => undefined} />);
    fill("Name", "ghost");
    fill("What it is for", "Haunts");
    fireEvent.change(screen.getByPlaceholderText(/You watch one listing/), { target: { value: "You haunt." } });
    fireEvent.submit(screen.getByLabelText(/^Name/).closest("form")!);
    const said = await screen.findByRole("alert");
    expect(said.textContent).toBe("There is already a blob called “ghost”. Pick another name.");
    expect(said.closest("[data-field]")?.getAttribute("data-field")).toBe("Name");
  });

  it("keeps its looks folded away until asked", () => {
    render(<AgentEditor onSaved={() => undefined} onCancel={() => undefined} />);
    expect(screen.queryByText(/Eyes/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Change its looks/ }));
    expect(screen.queryAllByText(/Eyes/).length).toBeGreaterThan(0);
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
