// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { api, type CronJob, type ProjectDetail } from "./api.js";
import { ArtifactRail } from "./ArtifactRail.js";
import { ProjectPanel } from "./ProjectPanel.js";

/**
 * The column beside a project's chat: the project's own page, compact. Its
 * artifacts, its schedules, its tables, its folder and its sites, each in
 * the same rows as that page, with the page itself one link away.
 */

const slug = "kitchen_redo";
const now = Date.now();

function detail(over: Partial<ProjectDetail> = {}): ProjectDetail {
  return {
    project: {
      slug,
      name: "Kitchen redo",
      type: "tasks",
      status: "active",
      lastTouchedAt: 1_700_000_000_000,
      createdAt: 1_700_000_000_000,
    },
    tables: [{ name: "kitchen_redo_items", rows: 5, columns: 4 }],
    pages: [{ id: "tasks_kitchen_redo", projectSlug: slug, title: "Kitchen board", path: "x", updatedAt: 0, kind: "spec", artifactKind: "page" }],
    crons: [],
    sites: [],
    sitesBase: null,
    migrations: [],
    activity: [],
    folder: `projects/${slug}`,
    agents: [],
    files: [],
    ...over,
  };
}

const job = (id: number, name: string, over: Partial<CronJob> = {}): CronJob => ({ id, name, schedule: "0 9 * * *", type: "self_prompt", enabled: true, projectSlug: slug, ...over });

type Handlers = {
  onOpen: ReturnType<typeof vi.fn>;
  onOpenFile: ReturnType<typeof vi.fn<(path: string) => void>>;
  onChanged: ReturnType<typeof vi.fn<() => void>>;
  onEditCron: ReturnType<typeof vi.fn<(job?: CronJob) => void>>;
};

interface Opened {
  crons?: CronJob[];
  files?: { name: string; size: number }[];
  drawer?: { onClose: () => void };
}

function open(over: Partial<ProjectDetail> = {}, { crons = [], files = [{ name: "plan.md", size: 2048 }], drawer }: Opened = {}): Handlers {
  vi.spyOn(api, "projectDetail").mockResolvedValue(detail(over));
  vi.spyOn(api, "files").mockResolvedValue({
    path: `projects/${slug}`,
    entries: files.map((f) => ({ name: f.name, path: `projects/${slug}/${f.name}`, kind: "file" as const, size: f.size, modifiedAt: 0 })),
  });
  const h: Handlers = { onOpen: vi.fn(), onOpenFile: vi.fn<(path: string) => void>(), onChanged: vi.fn<() => void>(), onEditCron: vi.fn<(job?: CronJob) => void>() };
  const { onOpen, ...rest } = h;
  const d = detail(over);
  render(<ProjectPanel slug={slug} crons={crons} {...rest} {...(drawer ? { modal: true, onClose: drawer.onClose } : {})} rail={<ArtifactRail items={d.pages} onOpen={(a) => onOpen(a.id)} />} />);
  return h;
}

/** A section of the panel, by its heading. */
const section = (name: string): HTMLElement => screen.getByRole("region", { name });

beforeEach(() => {
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      observe(): void {}
      disconnect(): void {}
    },
  );
  vi.spyOn(api, "health").mockResolvedValue({ ok: true, failing: [], recent: { total: 0, errors: 0, rate: 0 } });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("the project panel", () => {
  it("heads with the project's name and the way to its own page, and nothing the page says better", async () => {
    open();
    expect(await screen.findByRole("heading", { name: "Kitchen redo" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Overview" }).getAttribute("href")).toBe(`#/project/${slug}`);
    // An active project says nothing of its status.
    expect(screen.queryByText("Active")).toBeNull();
    // No tiles of figures, no colour to set, no button to the Files page: those are the project's page's.
    expect(screen.queryByRole("list", { name: "What it holds" })).toBeNull();
    expect(screen.queryByText("Colour")).toBeNull();
    expect(screen.queryByRole("button", { name: "Open in Files" })).toBeNull();
  });

  it("says a status other than active beside the name", async () => {
    open({ project: { ...detail().project, status: "archived" } });
    await screen.findByRole("heading", { name: "Kitchen redo" });
    expect(screen.getByText("Archived")).toBeTruthy();
  });

  it("shows its artifacts, its tables in words and its folder, an artifact opening in place", async () => {
    const h = open();
    await screen.findByRole("heading", { name: "Kitchen redo" });
    expect(await screen.findByText("plan.md")).toBeTruthy();
    // A table by its name in words, its project's prefix left off, the rows it holds at the row's end.
    const tables = within(section("Tables")).getAllByRole("listitem");
    expect(tables).toHaveLength(1);
    expect(within(tables[0]!).getByText("Items").getAttribute("title")).toBe("kitchen_redo_items");
    expect(within(tables[0]!).getByText("5").getAttribute("title")).toBe("5 rows");

    fireEvent.click(within(section("Artifacts")).getByRole("button", { name: /Kitchen board/ }));
    expect(h.onOpen).toHaveBeenCalledWith("tasks_kitchen_redo");
  });

  it("counts a table that cannot be read as a dash, said in words", async () => {
    open({ tables: [{ name: "kitchen_redo_items", rows: 12_345, columns: 4 }, { name: "broken", rows: -1, columns: 0 }] });
    await screen.findByRole("heading", { name: "Kitchen redo" });
    const [items, broken] = within(section("Tables")).getAllByRole("listitem");
    expect(within(items!).getByText("12,345").getAttribute("title")).toBe("12,345 rows");
    expect(within(broken!).getByText("Broken")).toBeTruthy();
    expect(within(broken!).getByText("–").getAttribute("title")).toBe("Can't be read");
  });

  it("lists the project's own schedules, each opening the editor on it, with New for another", async () => {
    const water = job(1, "Order tiles", { nextRunAt: now + 3 * 3_600_000 + 60_000 });
    const off = job(2, "Chase the plumber", { enabled: false, nextRunAt: now + 3_600_000 });
    const elsewhere = job(3, "Bake at dawn", { projectSlug: "bakery" });
    const h = open({}, { crons: [water, off, elsewhere] });
    await screen.findByRole("heading", { name: "Kitchen redo" });
    const rows = within(section("Schedules")).getAllByRole("listitem");
    expect(rows.map((r) => within(r).getByRole("button").textContent)).toEqual(["Order tiles", "Chase the plumber"]);
    // When it next runs, for one that is on; Off, and no time, for one that is not.
    expect(within(rows[0]!).getByText("in 3h").tagName).toBe("TIME");
    expect(within(rows[1]!).getByText("Off")).toBeTruthy();
    expect(rows[1]!.querySelector("time")).toBeNull();

    fireEvent.click(within(rows[1]!).getByRole("button", { name: "Chase the plumber" }));
    expect(h.onEditCron).toHaveBeenLastCalledWith(off);
    fireEvent.click(within(section("Schedules")).getByRole("button", { name: "New" }));
    expect(h.onEditCron).toHaveBeenLastCalledWith();
  });

  it("marks a schedule that is failing, in place of when it next runs", async () => {
    vi.spyOn(api, "health").mockResolvedValue({ ok: false, failing: [{ key: "cron:1", label: "Order tiles", streak: 2, error: "the shop is shut", since: 0, lastAt: 0 }], recent: { total: 0, errors: 0, rate: 0 } });
    open({}, { crons: [job(1, "Order tiles", { nextRunAt: now + 3_600_000 }), job(2, "Chase the plumber")] });
    await screen.findByRole("heading", { name: "Kitchen redo" });
    const [failing, fine] = within(section("Schedules")).getAllByRole("listitem");
    expect(await within(failing!).findByText("Failed")).toBeTruthy();
    expect(failing!.querySelector("time")).toBeNull();
    expect(within(fine!).queryByText("Failed")).toBeNull();
  });

  it("shuts by its own × when drawn as a drawer over the chat, and has none as a column", async () => {
    const onClose = vi.fn();
    open({}, { drawer: { onClose } });
    await screen.findByRole("heading", { name: "Kitchen redo" });
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalledOnce();
    cleanup();
    open();
    await screen.findByRole("heading", { name: "Kitchen redo" });
    expect(screen.queryByRole("button", { name: "Close" })).toBeNull();
  });

  it("says None yet for what the project has none of, and leaves Sites out", async () => {
    open({ pages: [], tables: [] }, { files: [] });
    await screen.findByRole("heading", { name: "Kitchen redo" });
    expect(await screen.findByText("Drop files here, or use Upload.")).toBeTruthy();
    for (const name of ["Artifacts", "Schedules", "Tables"]) expect(within(section(name)).getByText("None yet")).toBeTruthy();
    // New is there to make the first schedule.
    expect(within(section("Schedules")).getByRole("button", { name: "New" })).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Sites" })).toBeNull();
  });

  it("links a site that is live, and says of one that is not", async () => {
    open({
      sitesBase: "https://sites.example",
      sites: [
        { name: "menu", project: slug, path: `projects/${slug}/sites/menu`, hasIndex: true, modifiedAt: 0 },
        { name: "draft", project: slug, path: `projects/${slug}/sites/draft`, hasIndex: false, modifiedAt: 0 },
      ],
    });
    await screen.findByRole("heading", { name: "Kitchen redo" });
    const [live, draft] = within(section("Sites")).getAllByRole("listitem");
    expect(within(live!).getByRole("link", { name: "menu" }).getAttribute("href")).toBe(`https://sites.example/${slug}/menu/`);
    expect(within(draft!).queryByRole("link")).toBeNull();
    expect(within(draft!).getByText("Not live")).toBeTruthy();
  });

  it("shows the server's sentence when the project cannot be read", async () => {
    vi.spyOn(api, "projectDetail").mockRejectedValue(new Error("project not found"));
    render(<ProjectPanel slug="nope" crons={[]} rail={null} onEditCron={() => {}} onOpenFile={() => {}} onChanged={() => {}} />);
    expect(await screen.findByRole("alert")).toHaveProperty("textContent", "project not found");
  });

  it("fetches nothing while slid shut, and is out of the tab order", () => {
    const read = vi.spyOn(api, "projectDetail").mockResolvedValue(detail());
    render(<ProjectPanel slug={slug} crons={[]} hidden rail={null} onEditCron={() => {}} onOpenFile={() => {}} onChanged={() => {}} />);
    expect(read).not.toHaveBeenCalled();
    expect(document.querySelector("aside.project-panel")?.hasAttribute("inert")).toBe(true);
  });

  it("is in reach once open", async () => {
    vi.spyOn(api, "projectDetail").mockResolvedValue(detail());
    vi.spyOn(api, "files").mockResolvedValue({ path: `projects/${slug}`, entries: [] });
    render(<ProjectPanel slug={slug} crons={[]} rail={null} onEditCron={() => {}} onOpenFile={() => {}} onChanged={() => {}} />);
    await screen.findByRole("link", { name: "Overview" });
    expect(document.querySelector("aside.project-panel")?.hasAttribute("inert")).toBe(false);
  });
});
