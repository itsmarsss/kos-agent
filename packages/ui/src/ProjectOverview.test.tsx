// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";

import { api, type ArtifactSummary, type Conversation, type CronJob, type Project, type ProjectDetail } from "./api.js";
import { jobTitle } from "./schedulewords.js";
import { ProjectOverview, type ProjectOverviewProps } from "./ProjectOverview.js";

/**
 * A project's own page: what its orchestrator last said and a box to ask it
 * for more, then what the project holds, each row opening what it names.
 */

/** A window of a width, which jsdom cannot say: wide, where the page has its whole bar; or a phone's. */
function windowIs(width: "wide" | "phone"): void {
  const wide = width === "wide";
  window.matchMedia = ((q: string) => ({ matches: q.includes("min-width") ? wide : !wide, media: q, addEventListener: () => undefined, removeEventListener: () => undefined })) as unknown as typeof window.matchMedia;
}

const now = Date.now();
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

const GARDEN: Project = { slug: "garden", name: "Garden", type: "tracker", status: "active", description: "What grows where, and when to water it.", lastTouchedAt: now - HOUR };
const BAKERY: Project = { slug: "bakery", name: "Bakery", type: "orders", status: "active", lastTouchedAt: now };
const MAINTENANCE: Project = { slug: "maintenance", name: "Maintenance", type: "system", status: "active", lastTouchedAt: now };

const chat = (id: string, title: string, over: Partial<Conversation> = {}): Conversation => ({ id, userId: "owner", title, channel: null, createdAt: 0, updatedAt: now, archived: false, brief: null, toolAllow: null, projectSlug: "garden", kind: "chat", ...over });
const ORCHESTRATOR = chat("project:garden", "Garden", { kind: "project", updatedAt: now - 5 * MIN });
const CONVERSATIONS: Conversation[] = [
  chat("c-old", "Seed order", { updatedAt: now - 2 * DAY }),
  ORCHESTRATOR,
  chat("c-new", "Raised beds", { updatedAt: now - HOUR, activity: "needs-you" }),
  chat("c-put-away", "Last year's beds", { archived: true }),
  chat("c-helper", "Follow ups", { blob: "follow-ups", role: "follow-ups", updatedAt: now - 3 * HOUR }),
  chat("cron:7", "Water the beds", { kind: "schedule" }),
  chat("c-loaves", "Loaves", { projectSlug: "bakery" }),
];

const WATER: CronJob = { id: 7, name: "Water the beds", schedule: "0 7 * * *", type: "self_prompt", enabled: true, projectSlug: "garden", nextRunAt: now + 3 * HOUR + MIN };
const FROST: CronJob = { id: 8, name: "Frost watch", schedule: "0 18 * * *", type: "self_prompt", enabled: false, projectSlug: "garden" };
const DAWN: CronJob = { id: 9, name: "Bake at dawn", schedule: "0 5 * * *", type: "self_prompt", enabled: true, projectSlug: "bakery" };

const detailOf = (project: Project): ProjectDetail => ({
  project,
  tables: project.slug === "garden" ? [{ name: "garden_beds", rows: 12, columns: 4 }] : [],
  pages: [],
  crons: [],
  sites: [],
  sitesBase: null,
  migrations: [],
  activity: [],
  folder: `projects/${project.slug}`,
  agents: [],
  files:
    project.slug === "garden"
      ? [
          { name: "plan.md", path: "projects/garden/plan.md", kind: "file", size: 2048, modifiedAt: now - 2 * HOUR },
          { name: "photos", path: "projects/garden/photos", kind: "dir", size: 0, modifiedAt: now - 10 * MIN },
        ]
      : [],
});

const ARTIFACTS: ArtifactSummary[] = [
  { id: "planting", projectSlug: "garden", title: "Planting plan", path: "", updatedAt: now - HOUR, kind: "html", artifactKind: "doc" },
  { id: "prices", projectSlug: "bakery", title: "Price list", path: "", updatedAt: now, kind: "html", artifactKind: "sheet" },
];

type Handlers = { [K in "onOpenChat" | "onOpenFile" | "onOpenArtifact" | "onEditCron" | "onRunCron" | "onDelete" | "onBack" | "onChanged" | "onError"]: ReturnType<typeof vi.fn> };

function show(over: Partial<ProjectOverviewProps> = {}): Handlers & { rerender: () => void } {
  const h: Handlers = { onOpenChat: vi.fn(), onOpenFile: vi.fn(), onOpenArtifact: vi.fn(), onEditCron: vi.fn(), onRunCron: vi.fn(), onDelete: vi.fn().mockResolvedValue(undefined), onBack: vi.fn(), onChanged: vi.fn(), onError: vi.fn() };
  const page = <ProjectOverview project={GARDEN} projects={[GARDEN, BAKERY, MAINTENANCE]} conversations={CONVERSATIONS} crons={[WATER, FROST, DAWN]} {...h} {...over} />;
  const view = render(page);
  return { ...h, rerender: () => view.rerender(page) };
}

/** A group's rows, by its head. */
const rows = (group: string): HTMLElement[] => within(screen.getByRole("list", { name: group })).getAllByRole("listitem");
const opens = (group: string): string[] => within(screen.getByRole("list", { name: group })).getAllByRole("button").map((b) => b.textContent ?? "");
const menuItems = (): string[] => {
  fireEvent.click(screen.getByRole("button", { name: "More" }));
  return within(screen.getByRole("menu", { name: "More" })).getAllByRole("menuitem").map((i) => i.textContent ?? "");
};

let detail: MockInstance<typeof api.projectDetail>;
let stoodUp: MockInstance<typeof api.projectChat>;

beforeEach(() => {
  windowIs("wide");
  detail = vi.spyOn(api, "projectDetail").mockImplementation((slug) => Promise.resolve(detailOf([GARDEN, BAKERY, MAINTENANCE].find((p) => p.slug === slug)!)));
  stoodUp = vi.spyOn(api, "projectChat").mockResolvedValue(ORCHESTRATOR);
  vi.spyOn(api, "health").mockResolvedValue({ ok: false, failing: [{ key: "cron:7", label: "Water the beds", streak: 2, error: "the pump is offline", since: 0, lastAt: 0 }], recent: { total: 0, errors: 0, rate: 0 } });
  vi.spyOn(api, "artifacts").mockResolvedValue(ARTIFACTS);
  vi.spyOn(api, "conversation").mockResolvedValue({
    id: "project:garden",
    messages: [],
    pending: [],
    events: [
      { kind: "message", role: "owner", text: "How are the beds?" },
      { kind: "message", role: "kos", text: "Watered the beds; the tomatoes want staking.", at: now - 5 * MIN },
      { kind: "message", role: "kos", text: "   " },
    ],
  } as never);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("a project's own page", () => {
  it("lists the orchestrator first, then the project's chats newest first, each saying when it wants the owner", async () => {
    show();
    expect(opens("Chats")).toEqual(["Orchestrator", "Raised beds", "Seed order"]);
    const [orchestrator, beds, seeds] = rows("Chats");
    expect(within(beds!).getByText("Needs you")).toBeTruthy();
    expect(within(beds!).getByText("1h ago").tagName).toBe("TIME");
    expect(within(orchestrator!).queryByText("Needs you")).toBeNull();
    expect(within(seeds!).getByText("2d ago")).toBeTruthy();
    // The count is of the rows under it, the orchestrator's among them.
    expect(screen.getByRole("heading", { name: /^Chats\s*3$/ })).toBeTruthy();
    expect(detail).toHaveBeenCalledWith("garden");
    expect(await screen.findByText("Beds")).toBeTruthy();
  });

  it("lists a blob's work for the project under Blobs, not among its chats", () => {
    show();
    expect(opens("Blobs")).toEqual(["Follow ups"]);
    expect(opens("Chats")).not.toContain("Follow ups");
    // An archived chat, a schedule's thread and another project's are in neither.
    for (const title of ["Last year's beds", "Loaves"]) expect(screen.queryByText(title)).toBeNull();
  });

  it("has no Blobs group while none works for it", () => {
    show({ conversations: [ORCHESTRATOR] });
    expect(screen.queryByRole("list", { name: "Blobs" })).toBeNull();
    expect(opens("Chats")).toEqual(["Orchestrator"]);
  });

  it("lists its own schedules, a failing one marked with what went wrong, one that is off said so", async () => {
    show();
    const [water, frost] = rows("Schedules");
    expect(rows("Schedules")).toHaveLength(2);
    expect(within(water!).getByText("Water the beds")).toBeTruthy();
    expect(await within(water!).findByText("the pump is offline")).toBeTruthy();
    expect(within(water!).getByText("Failed")).toBeTruthy();
    expect(within(frost!).getByText("Frost watch")).toBeTruthy();
    expect(within(frost!).getByText("Off")).toBeTruthy();
    expect(within(frost!).queryByText("Failed")).toBeNull();
    expect(screen.queryByText("Bake at dawn")).toBeNull();
    // The page's own state says the same first.
    expect(screen.getByText("Schedule failing")).toBeTruthy();
  });

  it("says a schedule's hours while it is running well, and when it next runs", async () => {
    vi.spyOn(api, "health").mockResolvedValue({ ok: true, failing: [], recent: { total: 0, errors: 0, rate: 0 } });
    show({ conversations: [ORCHESTRATOR] });
    const [water] = rows("Schedules");
    expect(within(water!).queryByText("Failed")).toBeNull();
    expect(within(water!).queryByText("the pump is offline")).toBeNull();
    expect(within(water!).getByText("in 3h").tagName).toBe("TIME");
    await waitFor(() => expect(detail).toHaveBeenCalled());
    expect(screen.queryByText("Schedule failing")).toBeNull();
  });

  it("lists its tables by their names in words, and its files newest first", async () => {
    show();
    const [beds] = await waitFor(() => rows("Tables"));
    expect(within(beds!).getByText("Beds").getAttribute("title")).toBe("garden_beds");
    expect(within(beds!).getByText("12 rows")).toBeTruthy();
    expect(within(beds!).getByText("4 columns")).toBeTruthy();
    expect(opens("Files")).toEqual(["photos", "plan.md"]);
    const [photos, plan] = rows("Files");
    // A file says its size; a folder has none to say.
    expect(within(plan!).getByText("2 KB")).toBeTruthy();
    expect(within(photos!).queryByText(/KB|bytes/)).toBeNull();
    expect(within(photos!).getByText("10m ago")).toBeTruthy();
  });

  it("says of a folder with nothing in it, and has no Tables group for a project with none", async () => {
    show({ project: BAKERY, conversations: [chat("project:bakery", "Bakery", { kind: "project", projectSlug: "bakery" })], crons: [] });
    expect(await screen.findByText("Empty")).toBeTruthy();
    expect(screen.queryByRole("list", { name: "Tables" })).toBeNull();
    expect(within(screen.getByRole("list", { name: "Schedules" })).getByText("None yet")).toBeTruthy();
  });

  it("opens what a row names: a chat by its id, a schedule in its editor, a file by its path", async () => {
    const h = show();
    const press = (group: string, name: RegExp): boolean => fireEvent.click(within(screen.getByRole("list", { name: group })).getByRole("button", { name }));
    press("Chats", /^Orchestrator$/);
    expect(h.onOpenChat).toHaveBeenLastCalledWith("project:garden");
    press("Chats", /^Raised beds$/);
    expect(h.onOpenChat).toHaveBeenLastCalledWith("c-new");
    press("Blobs", /^Follow ups$/);
    expect(h.onOpenChat).toHaveBeenLastCalledWith("c-helper");
    expect(h.onOpenChat).toHaveBeenCalledTimes(3);

    press("Schedules", /^Frost watch/);
    expect(h.onEditCron).toHaveBeenLastCalledWith(FROST);
    press("Schedules", /^Water the beds/);
    expect(h.onEditCron).toHaveBeenLastCalledWith(WATER);
    // New, at the group's head, is the editor on no job.
    fireEvent.click(screen.getByRole("button", { name: "New" }));
    expect(h.onEditCron).toHaveBeenLastCalledWith();

    await waitFor(() => rows("Files"));
    press("Files", /^plan\.md$/);
    expect(h.onOpenFile).toHaveBeenLastCalledWith("projects/garden/plan.md");
    press("Files", /^photos$/);
    expect(h.onOpenFile).toHaveBeenLastCalledWith("projects/garden/photos");
  });

  it("shows its own artifacts as cards, each opening the artifact", async () => {
    const h = show();
    const artifacts = await screen.findByRole("region", { name: "Artifacts" });
    fireEvent.click(within(artifacts).getByRole("button", { name: /Planting plan/ }));
    expect(h.onOpenArtifact).toHaveBeenCalledWith("planting");
    expect(screen.queryByText("Price list")).toBeNull();
  });

  it("walks every row that opens with the list's keys, in the page's order", async () => {
    const h = show();
    await waitFor(() => rows("Files"));
    const key = (k: string): boolean => fireEvent.keyDown(document.activeElement ?? document.body, { key: k });
    const at = (): string => document.activeElement?.textContent ?? "";
    // From the page itself, j steps into the list at its first row.
    key("j");
    expect(at()).toBe("Orchestrator");
    key("j");
    expect(at()).toBe("Raised beds");
    key("Enter");
    expect(h.onOpenChat).toHaveBeenLastCalledWith("c-new");
    // Chats, then schedules, then the blobs' work, then files.
    const walked: string[] = [];
    for (let i = 0; i < 6; i++) {
      key("j");
      walked.push(at());
    }
    expect(walked.map((w) => (/^(Water the beds|Frost watch)/.exec(w)?.[1] ?? w))).toEqual(["Seed order", "Water the beds", "Frost watch", "Follow ups", "photos", "plan.md"]);
    key("k");
    expect(at()).toBe("photos");
    key("j");
    key("Enter");
    expect(h.onOpenFile).toHaveBeenLastCalledWith("projects/garden/plan.md");
  });

  it("shows the five newest chats under the orchestrator, and the rest on All", () => {
    const many = Array.from({ length: 7 }, (_, i) => chat(`c${i}`, `Bed ${i}`, { updatedAt: now - i * HOUR }));
    show({ conversations: [ORCHESTRATOR, ...many] });
    expect(opens("Chats")).toEqual(["Orchestrator", "Bed 0", "Bed 1", "Bed 2", "Bed 3", "Bed 4"]);
    fireEvent.click(screen.getByRole("button", { name: "All" }));
    expect(opens("Chats")).toHaveLength(8);
    expect(opens("Chats").at(-1)).toBe("Bed 6");
    expect(screen.queryByRole("button", { name: "All" })).toBeNull();
  });

  it("shows six schedules, and the rest on All, counting every one", () => {
    const many = Array.from({ length: 8 }, (_, i): CronJob => ({ id: 20 + i, name: `Bed ${i} check`, schedule: "0 7 * * *", type: "self_prompt", enabled: true, projectSlug: "garden" }));
    show({ conversations: [ORCHESTRATOR], crons: many });
    expect(rows("Schedules")).toHaveLength(6);
    expect(screen.getByRole("heading", { name: /^Schedules\s*8$/ })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "All" }));
    expect(rows("Schedules")).toHaveLength(8);
    expect(screen.queryByRole("button", { name: "All" })).toBeNull();
  });

  it("says what its orchestrator last said, with the way to that chat", async () => {
    show();
    expect(await screen.findByText("Watered the beds; the tomatoes want staking.")).toBeTruthy();
    expect(api.conversation).toHaveBeenCalledWith("project:garden", 20);
    const top = screen.getByRole("region", { name: "Orchestrator" });
    expect(within(top).getByRole("link", { name: "Orchestrator" }).getAttribute("href")).toBe("#/project/garden/project%3Agarden");
    expect(within(top).getByText("5m ago")).toBeTruthy();
    // What the owner said is not the orchestrator's word.
    expect(screen.queryByText("How are the beds?")).toBeNull();
  });

  it("starts a chat from New chat, reads the lists again, then opens it", async () => {
    const made = vi.spyOn(api, "createProjectAgent").mockResolvedValue({ ...chat("c-made", "New chat"), started: false });
    const h = show();
    fireEvent.click(screen.getByRole("button", { name: "New chat" }));
    expect(made).toHaveBeenCalledTimes(1);
    expect(made.mock.calls[0]![0]).toBe("garden");
    // Held while it is made: a second press makes no second chat.
    expect((screen.getByRole("button", { name: "New chat" }) as HTMLButtonElement).disabled).toBe(true);
    await waitFor(() => expect(h.onOpenChat).toHaveBeenCalledWith("c-made"));
    expect(h.onChanged).toHaveBeenCalled();
    expect(h.onChanged.mock.invocationCallOrder[0]!).toBeLessThan(h.onOpenChat.mock.invocationCallOrder[0]!);
    expect((screen.getByRole("button", { name: "New chat" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("says why a chat could not be started, and opens nothing", async () => {
    vi.spyOn(api, "createProjectAgent").mockRejectedValue(new Error("KOS is not answering"));
    const h = show();
    fireEvent.click(screen.getByRole("button", { name: "New chat" }));
    await waitFor(() => expect(h.onError).toHaveBeenCalledWith("KOS is not answering"));
    expect(h.onOpenChat).not.toHaveBeenCalled();
  });

  it("sends what is asked to the project's orchestrator and opens its chat on the turn", () => {
    const sent = vi.spyOn(api, "message").mockResolvedValue(undefined as never);
    const h = show();
    const box = screen.getByRole("textbox", { name: "Ask Garden" }) as HTMLInputElement;
    const send = screen.getByRole("button", { name: "Send" }) as HTMLButtonElement;
    // Nothing to send, nothing sent.
    expect(send.disabled).toBe(true);
    fireEvent.change(box, { target: { value: "   " } });
    expect(send.disabled).toBe(true);
    fireEvent.submit(box.form!);
    expect(sent).not.toHaveBeenCalled();

    fireEvent.change(box, { target: { value: "  When do the peas go in?  " } });
    expect(send.disabled).toBe(false);
    fireEvent.click(send);
    expect(sent).toHaveBeenCalledTimes(1);
    expect(sent).toHaveBeenCalledWith("When do the peas go in?", "project:garden");
    expect(h.onOpenChat).toHaveBeenCalledWith("project:garden");
    expect(box.value).toBe("");
  });

  it("puts what was asked back in the box when it did not reach the orchestrator, here and when the page is opened again", async () => {
    vi.spyOn(api, "message").mockRejectedValue(new Error("KOS is halted."));
    const h = show();
    const box = screen.getByRole("textbox", { name: "Ask Garden" }) as HTMLInputElement;
    fireEvent.change(box, { target: { value: "When do the peas go in?" } });
    fireEvent.submit(box.form!);
    await waitFor(() => expect(h.onError).toHaveBeenCalledWith("KOS is halted."));
    await waitFor(() => expect(box.value).toBe("When do the peas go in?"));
    cleanup();
    show();
    expect((screen.getByRole("textbox", { name: "Ask Garden" }) as HTMLInputElement).value).toBe("When do the peas go in?");
    // Sent again, and this time taken: nothing is kept for the box.
    vi.spyOn(api, "message").mockResolvedValue(undefined as never);
    fireEvent.submit((screen.getByRole("textbox", { name: "Ask Garden" }) as HTMLInputElement).form!);
    cleanup();
    show();
    expect((screen.getByRole("textbox", { name: "Ask Garden" }) as HTMLInputElement).value).toBe("");
  });

  it("stands the orchestrator up once for a project that has none, and holds the Ask box until it is", async () => {
    const sent = vi.spyOn(api, "message").mockResolvedValue(undefined as never);
    const h = show({ conversations: CONVERSATIONS.filter((c) => c.id !== "project:garden") });
    expect(stoodUp).toHaveBeenCalledTimes(1);
    expect(stoodUp).toHaveBeenCalledWith("garden");
    await waitFor(() => expect(h.onChanged).toHaveBeenCalled());
    // No row for a chat that is not there, and nothing sent to it.
    expect(opens("Chats")).toEqual(["Raised beds", "Seed order"]);
    const box = screen.getByRole("textbox", { name: "Ask Garden" });
    fireEvent.change(box, { target: { value: "When do the peas go in?" } });
    expect((screen.getByRole("button", { name: "Send" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.submit((box as HTMLInputElement).form!);
    expect(sent).not.toHaveBeenCalled();
    expect(api.conversation).not.toHaveBeenCalled();
    // Drawn again with the same lists, it does not ask again.
    h.rerender();
    expect(stoodUp).toHaveBeenCalledTimes(1);
  });

  it("does not take the orchestrator for missing while the chats have not been read", () => {
    const view = render(<ProjectOverview project={GARDEN} projects={[GARDEN]} conversations={[]} loading crons={[]} onOpenChat={() => undefined} onOpenFile={() => undefined} onOpenArtifact={() => undefined} onEditCron={() => undefined} onRunCron={() => undefined} onDelete={() => Promise.resolve()} onBack={() => undefined} onChanged={() => undefined} onError={() => undefined} />);
    expect(stoodUp).not.toHaveBeenCalled();
    // Read, and it is there: nothing to stand up.
    view.rerender(<ProjectOverview project={GARDEN} projects={[GARDEN]} conversations={[ORCHESTRATOR]} crons={[]} onOpenChat={() => undefined} onOpenFile={() => undefined} onOpenArtifact={() => undefined} onEditCron={() => undefined} onRunCron={() => undefined} onDelete={() => Promise.resolve()} onBack={() => undefined} onChanged={() => undefined} onError={() => undefined} />);
    expect(stoodUp).not.toHaveBeenCalled();
    cleanup();
    // Read, and there is none: then it is asked for.
    const empty = render(<ProjectOverview project={GARDEN} projects={[GARDEN]} conversations={[]} loading crons={[]} onOpenChat={() => undefined} onOpenFile={() => undefined} onOpenArtifact={() => undefined} onEditCron={() => undefined} onRunCron={() => undefined} onDelete={() => Promise.resolve()} onBack={() => undefined} onChanged={() => undefined} onError={() => undefined} />);
    empty.rerender(<ProjectOverview project={GARDEN} projects={[GARDEN]} conversations={[]} crons={[]} onOpenChat={() => undefined} onOpenFile={() => undefined} onOpenArtifact={() => undefined} onEditCron={() => undefined} onRunCron={() => undefined} onDelete={() => Promise.resolve()} onBack={() => undefined} onChanged={() => undefined} onError={() => undefined} />);
    expect(stoodUp).toHaveBeenCalledTimes(1);
  });

  it("asks for no orchestrator where one stands", async () => {
    show();
    await screen.findByText("Watered the beds; the tomatoes want staking.");
    expect(stoodUp).not.toHaveBeenCalled();
  });

  it("says None yet for a project with no chat at all", () => {
    show({ conversations: [], crons: [] });
    expect(within(screen.getByRole("list", { name: "Chats" })).getByText("None yet")).toBeTruthy();
  });

  it("says when the project cannot be read", async () => {
    const orchard: Project = { slug: "orchard", name: "Orchard", type: "tracker", status: "active", lastTouchedAt: now };
    detail.mockRejectedValue(new Error("project not found"));
    const h = show({ project: orchard, conversations: [chat("project:orchard", "Orchard", { kind: "project", projectSlug: "orchard" })], crons: [] });
    await waitFor(() => expect(h.onError).toHaveBeenCalledWith("project not found"));
  });
});

describe("the page's bar", () => {
  it("is under Projects, with the project's verbs in its menu", async () => {
    const h = show();
    expect(screen.getByRole("link", { name: "Projects" }).getAttribute("href")).toBe("#/projects");
    expect(menuItems()).toEqual(["Rename", "Edit", "New schedule", "Archive", "Delete project"]);
    fireEvent.click(screen.getByRole("menuitem", { name: "New schedule" }));
    expect(h.onEditCron).toHaveBeenCalledWith();
  });

  it("edits the project in its form from the menu", async () => {
    show();
    menuItems();
    fireEvent.click(screen.getByRole("menuitem", { name: "Edit" }));
    expect(await screen.findByRole("dialog", { name: "Edit Garden" })).toBeTruthy();
  });

  it("archives at once from the menu, and offers Unarchive for one that is", async () => {
    const set = vi.spyOn(api, "setProjectStatus").mockResolvedValue(GARDEN as never);
    const h = show();
    menuItems();
    fireEvent.click(screen.getByRole("menuitem", { name: "Archive" }));
    await waitFor(() => expect(set).toHaveBeenCalledWith("garden", "archived"));
    await waitFor(() => expect(h.onChanged).toHaveBeenCalled());
    cleanup();
    show({ project: { ...GARDEN, status: "archived" }, conversations: [ORCHESTRATOR], crons: [] });
    // With nothing wanting the owner, its state is what is said beside its name.
    expect(screen.getByRole("status").textContent).toBe("Archived");
    expect(menuItems()).toContain("Unarchive");
    fireEvent.click(screen.getByRole("menuitem", { name: "Unarchive" }));
    await waitFor(() => expect(set).toHaveBeenLastCalledWith("garden", "active"));
  });

  it("deletes from the menu only after asking", async () => {
    const h = show();
    menuItems();
    fireEvent.click(screen.getByRole("menuitem", { name: "Delete project" }));
    const ask = await screen.findByRole("alertdialog", { name: "Delete project" });
    expect(ask.textContent).toContain("Delete Garden? Its tables, artifacts and files go for good. Its chats are kept, archived.");
    expect(h.onDelete).not.toHaveBeenCalled();
    fireEvent.click(within(ask).getByRole("button", { name: "Delete for good" }));
    await waitFor(() => expect(h.onDelete).toHaveBeenCalledWith("garden"));
  });

  it("gives KOS's own project no Edit, Archive or Delete, and no place under Projects", () => {
    show({ project: MAINTENANCE, conversations: [chat("project:maintenance", "Maintenance", { kind: "project", projectSlug: "maintenance" })], crons: [] });
    expect(screen.queryByRole("link", { name: "Projects" })).toBeNull();
    const items = menuItems();
    expect(items).toEqual(["New schedule"]);
    for (const verb of ["Edit", "Archive", "Unarchive", "Delete project"]) expect(items).not.toContain(verb);
    expect(screen.queryByRole("menuitem", { name: /Delete/ })).toBeNull();
    // It is still a project to work in.
    expect(screen.getByRole("button", { name: "New chat" })).toBeTruthy();
    expect(screen.getByRole("textbox", { name: "Ask Maintenance" })).toBeTruthy();
  });

  it("on a phone keeps the name whole: a back to Projects, and New chat in the menu", async () => {
    windowIs("phone");
    const made = vi.spyOn(api, "createProjectAgent").mockResolvedValue({ ...chat("c-made", "New chat"), started: false });
    const h = show();
    expect(screen.queryByRole("button", { name: "New chat" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Back to Projects" }));
    expect(h.onBack).toHaveBeenCalledOnce();
    // Its bar says the state in one word; which schedule and why is in its row below.
    await within(rows("Schedules")[0]!).findByText("the pump is offline");
    expect(screen.queryByText("Schedule failing")).toBeNull();
    expect(menuItems()).toContain("New chat");
    fireEvent.click(screen.getByRole("menuitem", { name: "New chat" }));
    await waitFor(() => expect(h.onOpenChat).toHaveBeenCalledWith("c-made"));
    expect(made).toHaveBeenCalledTimes(1);
  });
});

describe("a long press on a project's page, on a phone", () => {
  const items = (): string[] => screen.getAllByRole("menuitem").map((i) => i.textContent ?? "");
  const hold = (name: string): void => void fireEvent.click(screen.getByRole("button", { name: `More for ${name}` }));

  it("holds what each row can do, and none on the orchestrator, which is only opened", async () => {
    windowIs("phone");
    const h = show();
    await screen.findByText("Planting plan");
    expect(screen.queryByRole("button", { name: "More for Orchestrator" })).toBeNull();
    hold(jobTitle(WATER.name));
    expect(items().slice(0, 2)).toEqual(["Open", "Run now"]);
    fireEvent.click(screen.getByRole("menuitem", { name: "Run now" }));
    expect(h.onRunCron).toHaveBeenCalledWith(WATER);
    hold("Planting plan");
    expect(items()).toEqual(expect.arrayContaining(["Open", "Rename…", "Move to trash"]));
  });

  it("archives a chat, with Undo, by the same call the chats' own list makes", async () => {
    windowIs("phone");
    const archive = vi.spyOn(api, "archiveConversation").mockResolvedValue({} as never);
    show();
    const row = document.querySelector<HTMLElement>('.list-row[data-row-hold][data-row-id^="chat:"]')!;
    fireEvent.click(row.querySelector(".list-row-more")!);
    expect(items()).toEqual(["Open", "Archive"]);
    await act(async () => void fireEvent.click(screen.getByRole("menuitem", { name: "Archive" })));
    expect(archive).toHaveBeenCalledWith(row.dataset.rowId!.slice("chat:".length), true);
  });
});
