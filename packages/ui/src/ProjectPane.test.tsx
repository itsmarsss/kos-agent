// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import type { CronJob, Project, ProjectDetail } from "./api.js";
import { deleteWords, ProjectPane, type ProjectPaneProps } from "./ProjectPane.js";
import { hrefFor } from "./routes.js";

/**
 * A project's details as the Projects list opens them: what it is and where
 * it stands, what it holds, Open and Edit, and Delete at its foot.
 */

beforeAll(() => {
  // A wide window, which jsdom cannot say: the pane as it is beside the list.
  window.matchMedia = ((q: string) => ({ matches: q.includes("min-width"), media: q, addEventListener: () => undefined, removeEventListener: () => undefined })) as unknown as typeof window.matchMedia;
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const now = Date.now();
const GARDEN: Project = { slug: "garden", name: "Garden", type: "tracker", status: "active", description: "What grows where, and when to water it.", createdAt: now - 40 * 86_400_000, lastTouchedAt: now - 2 * 3_600_000 };
const MAINTENANCE: Project = { slug: "maintenance", name: "Maintenance", type: "system", status: "active", lastTouchedAt: now };
const WATER: CronJob = { id: 7, name: "Water the beds", schedule: "0 7 * * *", type: "self_prompt", enabled: true, projectSlug: "garden" };
const FROST: CronJob = { id: 8, name: "Frost watch", schedule: "0 18 * * *", type: "self_prompt", enabled: false, projectSlug: "garden" };

function detail(over: Partial<ProjectDetail> = {}): ProjectDetail {
  return {
    project: GARDEN,
    tables: [
      { name: "garden_beds", rows: 12, columns: 4 },
      { name: "garden_seed_orders", rows: 1, columns: 6 },
    ],
    pages: [],
    crons: [WATER, FROST],
    sites: [],
    sitesBase: null,
    migrations: [],
    activity: [],
    folder: "projects/garden",
    agents: [],
    files: [],
    ...over,
  };
}

type Handlers = { [K in "onClose" | "onEdit" | "onStatus" | "onDelete" | "onEditCron"]: ReturnType<typeof vi.fn> };

function show(over: Partial<ProjectPaneProps> = {}): Handlers {
  const h: Handlers = { onClose: vi.fn(), onEdit: vi.fn(), onStatus: vi.fn(), onDelete: vi.fn(), onEditCron: vi.fn() };
  render(<ProjectPane project={GARDEN} detail={detail()} crons={[WATER, FROST]} failing={new Map()} attention={null} busy={false} {...h} {...over} />);
  return h;
}

/** A fact's value, by its word. */
const fact = (label: string): HTMLElement => screen.getByText(label, { selector: "dt" }).nextElementSibling as HTMLElement;
const section = (name: string): HTMLElement => screen.getByRole("region", { name });

describe("a project's details in the pane", () => {
  it("says what it is, what it is for and where it stands", () => {
    show();
    expect(screen.getByRole("heading", { name: "Garden" })).toBeTruthy();
    expect(screen.getByText("What grows where, and when to water it.")).toBeTruthy();
    expect(fact("Kind").textContent).toBe("Tracker");
    expect(within(fact("Folder")).getByRole("link", { name: "projects/garden" }).getAttribute("href")).toBe(hrefFor({ name: "files", path: "projects/garden" }));
    expect(within(fact("Created")).getByText("40d ago").tagName).toBe("TIME");
    expect(within(fact("Last touched")).getByText("2h ago").tagName).toBe("TIME");
    // Its slug is an id, never a line of its own.
    expect(screen.queryByText("garden")).toBeNull();
  });

  it("says the module a project came from under its name", () => {
    show({ project: { ...GARDEN, module: "tasks" } });
    expect(screen.getByText("Tracker · from tasks")).toBeTruthy();
  });

  it("shows what the card knows while the rest is read, and the folder once it has been", () => {
    show({ detail: null });
    expect(screen.getByRole("heading", { name: "Garden" })).toBeTruthy();
    expect(fact("Kind").textContent).toBe("Tracker");
    expect(screen.queryByText("Folder")).toBeNull();
    expect(screen.queryByRole("region", { name: "Tables" })).toBeNull();
    // Its schedules are the page's own list, so they are there before the rest is read.
    expect(within(section("Schedules")).getAllByRole("listitem")).toHaveLength(2);
  });

  it("lists its tables by their names in words, with what each holds", () => {
    show();
    const rows = within(section("Tables")).getAllByRole("listitem");
    expect(rows.map((r) => r.textContent)).toEqual(["Beds12 rows · 4 cols", "Seed orders1 row · 6 cols"]);
    // The name as stored is there for a pointer.
    expect(within(rows[0]!).getByText("Beds").getAttribute("title")).toBe("garden_beds");
  });

  it("lists its artifacts, each opening it, the trash left out", () => {
    show({
      detail: detail({
        pages: [
          { id: "planting", projectSlug: "garden", title: "Planting plan", path: "", updatedAt: now - 3_600_000, kind: "html", artifactKind: "doc" },
          { id: "gone", projectSlug: "garden", title: "Last year's plan", path: "", updatedAt: now, kind: "html", artifactKind: "doc", trashedAt: now },
        ],
      }),
    });
    const rows = within(section("Artifacts")).getAllByRole("listitem");
    expect(rows).toHaveLength(1);
    fireEvent.click(within(rows[0]!).getByRole("button", { name: /Planting plan/ }));
    expect(window.location.hash).toBe(hrefFor({ name: "artifacts", id: "planting" }));
    expect(within(rows[0]!).getByText("1h ago").tagName).toBe("TIME");
    cleanup();
    // Only trash: no section at all.
    show({ detail: detail({ pages: [{ id: "gone", projectSlug: "garden", title: "Last year's plan", path: "", updatedAt: now, kind: "html", artifactKind: "doc", trashedAt: now }] }) });
    expect(screen.queryByRole("region", { name: "Artifacts" })).toBeNull();
  });

  it("lists its schedules, each opening the editor on it, one that is off said so", () => {
    const h = show();
    const rows = within(section("Schedules")).getAllByRole("listitem");
    expect(rows).toHaveLength(2);
    expect(within(rows[0]!).queryByText("Off")).toBeNull();
    expect(within(rows[1]!).getByText("Off")).toBeTruthy();
    fireEvent.click(within(rows[0]!).getByRole("button", { name: /Water the beds/ }));
    expect(h.onEditCron).toHaveBeenLastCalledWith(WATER);
    fireEvent.click(within(rows[1]!).getByRole("button", { name: /Frost watch/ }));
    expect(h.onEditCron).toHaveBeenLastCalledWith(FROST);
  });

  it("reads its schedules from the live list, not from what it read as it opened: one paused since says Off, one running or failing says so", () => {
    show({ detail: detail({ crons: [] }), crons: [{ ...WATER, enabled: false }, { ...FROST, enabled: true, running: true }, { ...WATER, id: 99, name: "Other project's", projectSlug: "bakery" }], failing: new Map() });
    const rows = within(section("Schedules")).getAllByRole("listitem");
    expect(rows).toHaveLength(2);
    expect(within(rows[0]!).getByText("Off")).toBeTruthy();
    expect(within(rows[1]!).getByText("Running")).toBeTruthy();
    cleanup();
    show({ failing: new Map([[WATER.id, "the pump is offline"]]) });
    expect(within(within(section("Schedules")).getAllByRole("listitem")[0]!).getByText("Failed")).toBeTruthy();
  });

  it("leaves out a section for what the project has none of", () => {
    show({ detail: detail({ tables: [], crons: [] }), crons: [] });
    for (const name of ["Tables", "Artifacts", "Schedules", "Sites", "Skills", "Schema", "Recent", "Now"]) expect(screen.queryByRole("region", { name })).toBeNull();
  });

  it("shows its sites, its skills, its schema's history and what was last done in it", () => {
    show({
      detail: detail({
        sitesBase: "https://sites.example",
        sites: [
          { name: "plot map", project: "garden", path: "projects/garden/sites/plot map", hasIndex: true, modifiedAt: 0 },
          { name: "draft", project: "garden", path: "projects/garden/sites/draft", hasIndex: false, modifiedAt: 0 },
        ],
        skills: [
          { name: "prune", kind: "script", description: "Trims the log.", file: "projects/garden/skills/prune.ts", enabled: true, promoted: false },
          { name: "plan-beds", kind: "prompt", description: "Plans a season.", file: "projects/garden/skills/plan-beds.md", enabled: false, promoted: false },
        ],
        migrations: [{ id: 1, version: 2, op: "add column beds.sun" }],
        activity: [
          { id: 1, tool: "files.write", args: '{"path":"projects/garden/notes.md"}', result: "", isError: false, createdAt: now - 3_600_000 },
          { id: 2, tool: "files.read", args: '{"path":"projects/garden/gone.md"}', result: "ENOENT", isError: true, createdAt: now - 2 * 3_600_000 },
        ] as ProjectDetail["activity"],
      }),
    });
    expect(within(section("Sites")).getByRole("link", { name: "Live" }).getAttribute("href")).toBe("https://sites.example/garden/plot%20map/");
    expect(within(section("Sites")).getByText("Not live yet")).toBeTruthy();
    expect(within(section("Skills")).getByRole("link", { name: "Script · not promoted" }).getAttribute("title")).toBe("Trims the log.");
    expect(within(section("Skills")).getByRole("link", { name: "Prompt · off" })).toBeTruthy();
    expect(within(section("Schema")).getByText("v2")).toBeTruthy();
    expect(within(section("Schema")).getByText("add column beds.sun")).toBeTruthy();
    // By what was done; the tool's own name is not the row's words.
    const recent = within(section("Recent")).getAllByRole("listitem");
    expect(within(recent[0]!).getByText("Write a file")).toBeTruthy();
    expect(within(recent[0]!).getByText("1h ago")).toBeTruthy();
    expect(within(recent[0]!).queryByText("Failed")).toBeNull();
    expect(within(recent[1]!).getByText("Failed")).toBeTruthy();
    expect(screen.queryByText("files.write")).toBeNull();
  });

  it("says what the project wants of the owner, and why", () => {
    show({ attention: { tone: "failed", word: "Schedule failing", why: "Water the beds: the pump is offline" } });
    expect(screen.getByText("Schedule failing")).toBeTruthy();
    expect(within(section("Now")).getByText("Water the beds: the pump is offline")).toBeTruthy();
    cleanup();
    // A word that says it all has no Now under it.
    show({ attention: { tone: "needs", word: "Needs you" } });
    expect(screen.getByText("Needs you")).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Now" })).toBeNull();
  });

  it("opens the project by a real link to its page, edits it, and shuts", () => {
    const h = show();
    expect(screen.getByRole("link", { name: "Open" }).getAttribute("href")).toBe("#/project/garden");
    fireEvent.click(screen.getByRole("button", { name: "Edit Garden" }));
    expect(h.onEdit).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(h.onClose).toHaveBeenCalledOnce();
  });

  it("sets the status from its fact", async () => {
    const h = show();
    const status = within(fact("Status")).getByRole("button", { name: "Status" });
    expect(status.textContent).toBe("Active");
    fireEvent.click(status);
    // In the order a project lives through them.
    const options = await screen.findAllByRole("option");
    expect(options.map((o) => o.textContent)).toEqual(["New", "Active", "Dormant", "Finished", "Archived"]);
    fireEvent.click(screen.getByRole("option", { name: "Dormant" }));
    expect(h.onStatus).toHaveBeenCalledWith("dormant");
  });

  it("asks before deleting, saying what goes and what is kept", async () => {
    const h = show();
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    const ask = await screen.findByRole("alertdialog", { name: "Delete" });
    expect(within(ask).getByText(deleteWords("Garden"))).toBeTruthy();
    expect(deleteWords("Garden")).toBe("Delete Garden? Its tables, artifacts and files go for good. Its chats are kept, archived.");
    expect(h.onDelete).not.toHaveBeenCalled();
    // Cancel leaves it be.
    fireEvent.click(within(ask).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(h.onDelete).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    fireEvent.click(within(await screen.findByRole("alertdialog", { name: "Delete" })).getByRole("button", { name: "Delete for good" }));
    await waitFor(() => expect(h.onDelete).toHaveBeenCalledOnce());
  });

  it("holds its verbs while something is being written", () => {
    show({ busy: true });
    for (const name of ["Edit Garden", "Status", "Delete"]) expect((screen.getByRole("button", { name }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("gives KOS's own project no Edit and no Delete, and says its status rather than setting it", () => {
    const { onDelete: _, ...rest } = { onClose: vi.fn(), onEdit: vi.fn(), onStatus: vi.fn(), onDelete: vi.fn(), onEditCron: vi.fn() };
    render(<ProjectPane project={MAINTENANCE} detail={detail({ project: MAINTENANCE, tables: [], crons: [], folder: "projects/maintenance" })} crons={[]} failing={new Map()} attention={null} busy={false} {...rest} />);
    expect(screen.getByRole("heading", { name: "Maintenance" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Edit/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Delete" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Status" })).toBeNull();
    expect(fact("Status").textContent).toBe("Active");
    // It is still a place to go.
    expect(screen.getByRole("link", { name: "Open" }).getAttribute("href")).toBe("#/project/maintenance");
  });
});
