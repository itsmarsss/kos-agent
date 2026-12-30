// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";

import { api, type Conversation, type CronJob, type PageSummary, type Project, type ProjectDetail } from "./api.js";
import { ProjectsPage } from "./ProjectsPage.js";

beforeAll(() => {
  // A wide window, which jsdom cannot say: the pane opens beside the cards, the list still there under the keys.
  window.matchMedia = ((q: string) => ({ matches: q.includes("min-width"), media: q, addEventListener: () => undefined, removeEventListener: () => undefined })) as unknown as typeof window.matchMedia;
});

const now = Date.now();
const PROJECTS: Project[] = [
  { slug: "garden", name: "Garden", type: "tracker", status: "active", description: "What grows where, and when to water it.", lastTouchedAt: now - 3 * 86_400_000, tableCount: 2 },
  { slug: "budget", name: "Household budget", type: "budget", status: "active", lastTouchedAt: now - 60_000 },
  { slug: "old", name: "Old notes", type: "notes", status: "archived", lastTouchedAt: now - 30 * 86_400_000 },
];
const MAINTENANCE: Project = { slug: "maintenance", name: "Maintenance", type: "system", status: "active", lastTouchedAt: now };
const WATER = { id: 7, name: "garden.water", schedule: "0 7 * * *", type: "self_prompt", enabled: true, projectSlug: "garden" } as CronJob;
const chat = (id: string, projectSlug: string, over: Partial<Conversation> = {}): Conversation =>
  ({ id, userId: "o", title: id, channel: null, createdAt: 0, updatedAt: now - 7 * 86_400_000, archived: false, brief: null, toolAllow: null, projectSlug, kind: "chat", ...over }) as Conversation;
const page = (id: string, projectSlug: string, over: Partial<PageSummary> = {}): PageSummary => ({ id, projectSlug, title: id, path: "", updatedAt: 0, kind: "html", artifactKind: "doc", ...over });
const detailOf = (slug: string): ProjectDetail => ({
  project: [...PROJECTS, MAINTENANCE].find((p) => p.slug === slug)!,
  tables: slug === "garden" ? [{ name: "garden_beds", rows: 12, columns: 4 }] : [],
  pages: [],
  crons: slug === "garden" ? [WATER] : [],
  sites: [],
  sitesBase: null,
  migrations: [],
  activity: [],
  folder: `projects/${slug}`,
  agents: [],
  files: [],
});

beforeEach(() => {
  vi.spyOn(api, "health").mockResolvedValue({ ok: false, failing: [{ key: "cron:7", label: "garden.water", streak: 2, error: "the pump is offline", since: 0, lastAt: 0 }], recent: { total: 0, errors: 0, rate: 0 } });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

interface Shown {
  onOpen: ReturnType<typeof vi.fn<(slug: string) => void>>;
  onDelete: ReturnType<typeof vi.fn<(slug: string) => Promise<void>>>;
  onEditCron: ReturnType<typeof vi.fn<(job?: CronJob, projectSlug?: string) => void>>;
  onChanged: ReturnType<typeof vi.fn<() => void>>;
  detail: MockInstance<typeof api.projectDetail>;
}

function show(over: Partial<Parameters<typeof ProjectsPage>[0]> = {}): Shown {
  const detail = vi.spyOn(api, "projectDetail").mockImplementation((slug) => Promise.resolve(detailOf(slug)));
  const h = { onOpen: vi.fn<(slug: string) => void>(), onDelete: vi.fn<(slug: string) => Promise<void>>().mockResolvedValue(undefined), onEditCron: vi.fn<(job?: CronJob, projectSlug?: string) => void>(), onChanged: vi.fn<() => void>() };
  render(
    <ProjectsPage
      projects={PROJECTS}
      pagesByProject={new Map([["garden", [page("plan", "garden"), page("gone", "garden", { trashedAt: now })]]])}
      conversations={[chat("a1", "garden"), chat("a2", "garden"), chat("b1", "budget", { activity: "needs-you" })]}
      crons={[WATER]}
      {...h}
      {...over}
    />,
  );
  return { ...h, detail };
}

const card = (name: string): HTMLElement => screen.getByRole("link", { name }).closest<HTMLElement>(".project-card")!;
const order = (): string[] => [...document.querySelectorAll(".project-card .card-name")].map((n) => n.textContent ?? "");
/** The pane beside the cards, by the project it is on. */
const pane = (name: string): HTMLElement => screen.getByRole("complementary", { name });
const noPane = (): boolean => screen.queryByRole("complementary") === null;
const details = (name: string): HTMLElement => screen.getByRole("button", { name: `Details of ${name}` });

describe("the Projects page", () => {
  it("says what each holds, what is for, and when it last moved, the trash left out, reading no project's detail", async () => {
    const { detail } = show();
    const garden = card("Garden");
    expect(within(garden).getByText("What grows where, and when to water it.")).toBeTruthy();
    expect(within(garden).getByText("Tracker")).toBeTruthy();
    await waitFor(() => expect(within(garden).getByText("2 chats · 2 tables · 1 artifact")).toBeTruthy());
    expect(within(card("Household budget")).getByText("1 chat")).toBeTruthy();
    expect(within(card("Old notes")).getByText("Empty")).toBeTruthy();
    expect(within(garden).getByText("3d ago").tagName).toBe("TIME");
    expect(detail).not.toHaveBeenCalled();
  });

  it("counts a project's chats, not its orchestrator, a blob's work for it or what is archived", () => {
    show({
      conversations: [chat("project:budget", "budget", { kind: "project" }), chat("b1", "budget"), chat("helper", "budget", { blob: "recap", role: "recap" }), chat("put-away", "budget", { archived: true })],
    });
    expect(within(card("Household budget")).getByText("1 chat")).toBeTruthy();
    expect(within(card("Garden")).getByText("2 tables · 1 artifact")).toBeTruthy();
  });

  it("flags what wants the owner: a failing schedule, then a chat waiting on them", async () => {
    show();
    expect(await within(card("Garden")).findByText("Schedule failing")).toBeTruthy();
    // Why, said on the card, for a keyboard and a finger as much as a pointer.
    expect(within(card("Garden")).getByText("garden.water: the pump is offline")).toBeTruthy();
    expect(within(card("Household budget")).getByText("Needs you")).toBeTruthy();
    // A state worth saying only when it is not the usual one.
    expect(within(card("Old notes")).getByText("Archived")).toBeTruthy();
    expect(within(card("Old notes")).queryByText("Active")).toBeNull();
    // The state at a card's corner is the kit's chip, as a row's is.
    expect(within(card("Old notes")).getByText("Archived").closest(".status-chip")).toBeTruthy();
  });

  it("groups by state only when there is more than one, by name as every project list is, and searches", () => {
    show();
    expect(screen.getByRole("region", { name: "Active" })).toBeTruthy();
    expect(screen.getByRole("region", { name: "Archived" })).toBeTruthy();
    expect(order()).toEqual(["Garden", "Household budget", "Old notes"]);
    fireEvent.change(screen.getByLabelText("Search projects"), { target: { value: "water" } });
    expect(order()).toEqual(["Garden"]);
    expect(screen.queryByRole("region", { name: "Archived" })).toBeNull();
    // One group left: it is the projects, under no status head.
    expect(screen.getByRole("region", { name: "Projects" })).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Search projects"), { target: { value: "zebra" } });
    expect(screen.getByText("No projects match these words and filters.")).toBeTruthy();
  });

  it("opens a project by its name, a real link over the card", () => {
    show();
    expect(screen.getByRole("link", { name: "Garden" }).getAttribute("href")).toBe("#/project/garden");
    // The card is no button of its own, so what is on it is read as itself.
    expect(screen.queryByRole("button", { name: /^Open / })).toBeNull();
    // Each card is an item of its group's list.
    expect(within(screen.getByRole("region", { name: "Active" })).getAllByRole("listitem")).toHaveLength(2);
  });

  it("opens a project's details in the pane beside the cards from Details, reading its detail only then", async () => {
    const { detail, onEditCron } = show();
    expect(noPane()).toBe(true);
    expect(details("Garden").getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(details("Garden"));
    expect(detail).toHaveBeenCalledTimes(1);
    expect(detail).toHaveBeenCalledWith("garden");
    // A pane beside the list, not a drawer over it.
    const open = pane("Garden");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(details("Garden").getAttribute("aria-expanded")).toBe("true");
    // What the card cannot say: its tables in words, its schedules, its folder.
    expect(await within(open).findByText("Beds")).toBeTruthy();
    expect(within(open).getByText("12 rows · 4 cols")).toBeTruthy();
    expect(within(open).getByRole("link", { name: "projects/garden" })).toBeTruthy();
    expect(within(open).getByRole("link", { name: "Open" }).getAttribute("href")).toBe("#/project/garden");
    fireEvent.click(within(open).getByRole("button", { name: /garden\.water/ }));
    expect(onEditCron).toHaveBeenCalledWith(WATER);
    // Another card's Details moves the pane to it; the same one again shuts it.
    fireEvent.click(details("Household budget"));
    expect(pane("Household budget")).toBeTruthy();
    expect(screen.getAllByRole("complementary")).toHaveLength(1);
    expect(detail).toHaveBeenLastCalledWith("budget");
    // One project's detail is never drawn on another's pane while its own is read.
    expect(within(pane("Household budget")).queryByText("Beds")).toBeNull();
    fireEvent.click(details("Household budget"));
    expect(noPane()).toBe(true);
  });

  it("walks the cards with j and k, opens one with Enter and its pane with Space, and shuts the pane with Escape", async () => {
    const { onOpen, detail } = show();
    const link = (name: string): HTMLElement => screen.getByRole("link", { name });
    const key = (k: string): boolean => fireEvent.keyDown(document.activeElement ?? document.body, { key: k });
    const stops = (): number[] => ["Garden", "Household budget", "Old notes"].map((n) => link(n).tabIndex);
    // One tab stop: the first card, until the keys are on another.
    expect(stops()).toEqual([0, -1, -1]);
    // With the keys on no card yet, Space and Enter have nothing to act on.
    key(" ");
    key("Enter");
    expect(noPane()).toBe(true);
    expect(onOpen).not.toHaveBeenCalled();
    // From the page itself, j steps into the list at its first card.
    key("j");
    expect(document.activeElement).toBe(link("Garden"));
    key("j");
    expect(document.activeElement).toBe(link("Household budget"));
    expect(stops()).toEqual([-1, 0, -1]);
    // The list's end is its end.
    key("j");
    key("j");
    expect(document.activeElement).toBe(link("Old notes"));
    key("k");
    expect(document.activeElement).toBe(link("Household budget"));

    key(" ");
    expect(pane("Household budget")).toBeTruthy();
    expect(detail).toHaveBeenCalledWith("budget");
    // The list is still there under the keys while the pane is beside it.
    key("k");
    expect(document.activeElement).toBe(link("Garden"));
    expect(pane("Household budget")).toBeTruthy();
    key(" ");
    expect(pane("Garden")).toBeTruthy();

    key("Escape");
    expect(noPane()).toBe(true);
    // Shut, the keys are back on the card it was on.
    await waitFor(() => expect(document.activeElement).toBe(link("Garden")));
    expect(onOpen).not.toHaveBeenCalled();
    key("Enter");
    expect(onOpen).toHaveBeenCalledWith("garden");
  });

  it("leaves the keys alone while words are typed into the search", () => {
    show();
    const search = screen.getByLabelText("Search projects");
    act(() => search.focus());
    fireEvent.keyDown(search, { key: "j" });
    fireEvent.keyDown(search, { key: " " });
    expect(document.activeElement).toBe(search);
    expect(noPane()).toBe(true);
  });

  it("deletes from the pane only after asking, and shuts the pane on the project that went", async () => {
    const { onDelete } = show();
    fireEvent.click(details("Garden"));
    fireEvent.click(within(pane("Garden")).getByRole("button", { name: "Delete" }));
    const ask = await screen.findByRole("alertdialog", { name: "Delete" });
    expect(ask.textContent).toContain("Delete Garden? Its tables, artifacts and files go for good. Its chats are kept, archived.");
    expect(onDelete).not.toHaveBeenCalled();
    fireEvent.click(within(ask).getByRole("button", { name: "Delete for good" }));
    await waitFor(() => expect(onDelete).toHaveBeenCalledWith("garden"));
    await waitFor(() => expect(noPane()).toBe(true));
  });

  it("keeps the pane on a project that could not be deleted", async () => {
    const onDelete = vi.fn<(slug: string) => Promise<void>>().mockRejectedValue(new Error("in use"));
    show({ onDelete });
    fireEvent.click(details("Garden"));
    fireEvent.click(within(pane("Garden")).getByRole("button", { name: "Delete" }));
    fireEvent.click(within(await screen.findByRole("alertdialog", { name: "Delete" })).getByRole("button", { name: "Delete for good" }));
    await waitFor(() => expect(onDelete).toHaveBeenCalledWith("garden"));
    // The refusal is said by whoever deletes; the pane stays, its Delete ready again.
    await waitFor(() => expect((within(pane("Garden")).getByRole("button", { name: "Delete" }) as HTMLButtonElement).disabled).toBe(false));
  });

  it("edits from the pane in a form that writes only what changed, and says the lists should be read again", async () => {
    const update = vi.spyOn(api, "updateProject").mockResolvedValue({ ...PROJECTS[0]!, name: "Kitchen garden" });
    const colour = vi.spyOn(api, "setProjectColour");
    const { onChanged } = show();
    fireEvent.click(details("Garden"));
    fireEvent.click(within(pane("Garden")).getByRole("button", { name: "Edit Garden" }));
    const form = await screen.findByRole("dialog", { name: "Edit Garden" });
    const save = within(form).getByRole("button", { name: "Save" }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    fireEvent.change(within(form).getByDisplayValue("Garden"), { target: { value: "Kitchen garden" } });
    expect(save.disabled).toBe(false);
    fireEvent.click(save);
    await waitFor(() => expect(update).toHaveBeenCalledWith("garden", { name: "Kitchen garden" }));
    expect(colour).not.toHaveBeenCalled();
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Edit Garden" })).toBeNull());
  });

  it("sets a status from the pane at once", async () => {
    const set = vi.spyOn(api, "setProjectStatus").mockResolvedValue({ ...PROJECTS[0]!, status: "dormant" } as never);
    const { onChanged } = show();
    fireEvent.click(details("Garden"));
    fireEvent.click(within(pane("Garden")).getByRole("button", { name: "Status" }));
    fireEvent.click(await screen.findByRole("option", { name: "Dormant" }));
    await waitFor(() => expect(set).toHaveBeenCalledWith("garden", "dormant"));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
  });

  it("says plainly when there are none, with the way to make one", () => {
    show({ projects: [], onCreate: () => Promise.resolve({ name: "Garden", slug: "garden" }) });
    expect(screen.getByText("No projects yet")).toBeTruthy();
    expect(screen.getByRole("button", { name: "New project" })).toBeTruthy();
  });

  it("keeps Maintenance out of the owner's count and cards, in a group of KOS's upkeep", () => {
    show({ projects: [...PROJECTS, MAINTENANCE] });
    const own = screen.getByRole("region", { name: "KOS's upkeep" });
    expect(within(own).getByRole("link", { name: "Maintenance" })).toBeTruthy();
    expect(order().at(-1)).toBe("Maintenance");
    expect(document.querySelector(".page-bar-title .count")?.textContent).toBe("3");
  });

  it("gives Maintenance's pane no Delete and no Edit, its status said and not set, and the e key no form", async () => {
    show({ projects: [...PROJECTS, MAINTENANCE] });
    fireEvent.click(details("Maintenance"));
    const open = pane("Maintenance");
    expect(await within(open).findByRole("link", { name: "projects/maintenance" })).toBeTruthy();
    expect(within(open).getByRole("link", { name: "Open" }).getAttribute("href")).toBe("#/project/maintenance");
    expect(within(open).queryByRole("button", { name: "Delete" })).toBeNull();
    expect(within(open).queryByRole("button", { name: /^Edit/ })).toBeNull();
    expect(within(open).queryByRole("button", { name: "Status" })).toBeNull();
    expect(within(open).getByText("Active")).toBeTruthy();
    // The owner's own, beside it, has all three.
    fireEvent.click(details("Garden"));
    expect(within(pane("Garden")).getByRole("button", { name: "Delete" })).toBeTruthy();
    expect(within(pane("Garden")).getByRole("button", { name: "Edit Garden" })).toBeTruthy();
    expect(within(pane("Garden")).getByRole("button", { name: "Status" })).toBeTruthy();

    // The list's e edits the card the keys are on, never KOS's own.
    const maintenance = screen.getByRole("link", { name: "Maintenance" });
    act(() => maintenance.focus());
    fireEvent.keyDown(maintenance, { key: "e" });
    expect(screen.queryByRole("dialog")).toBeNull();
    const garden = screen.getByRole("link", { name: "Garden" });
    act(() => garden.focus());
    fireEvent.keyDown(garden, { key: "e" });
    expect(await screen.findByRole("dialog", { name: "Edit Garden" })).toBeTruthy();
  });

  it("opens the pane of the project its address names, and gives the name back as it shuts", async () => {
    window.location.hash = "#/projects?details=garden";
    show();
    fireEvent.click(within(pane("Garden")).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(noPane()).toBe(true));
    expect(window.location.hash).toBe("#/projects");
    window.location.hash = "";
  });

  it("stays on the page once another project's pane was opened after the one its address named", async () => {
    window.location.hash = "#/projects?details=garden";
    show();
    fireEvent.click(details("Household budget"));
    expect(pane("Household budget")).toBeTruthy();
    await waitFor(() => expect(window.location.hash).toBe("#/projects"));
    fireEvent.click(details("Garden"));
    fireEvent.click(within(pane("Garden")).getByRole("button", { name: "Close" }));
    expect(noPane()).toBe(true);
    expect(window.location.hash).toBe("#/projects");
    window.location.hash = "";
  });
});
