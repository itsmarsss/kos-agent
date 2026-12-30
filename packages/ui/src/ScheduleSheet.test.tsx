// @vitest-environment jsdom
import { clearToasts, ToastHost } from "@kos/kit";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { api, FieldError, type CronJob, type PostTemplate, type RunRecord } from "./api.js";
import { ScheduleSheet, type OpenSchedule, type ScheduleSheetProps } from "./ScheduleSheet.js";

const run = (over: Partial<RunRecord>): RunRecord => ({ id: 1, kind: "cron", status: "ok", error: null, startedAt: Date.now() - 60_000, durationMs: 1200, ...over });
const JOB: CronJob = { id: 4, name: "Kettle stock", schedule: "0 */6 * * *", type: "self_prompt", enabled: true, prompt: "Read the kettle's page.", task: "reasoning", conversationId: "cron:4", lastRuns: [run({})] };
const POST: PostTemplate = { text: "**Daily {day}**", query: "SELECT day FROM board_posts", to: "discord:channel:42", fieldMax: 200 };
const PROJECTS = [
  { slug: "garden", name: "Garden" },
  { slug: "books", name: "Books" },
];
const skill = (name: string, over = {}): unknown => ({ name, description: `Reads ${name}`, kind: "script", promoted: true, enabled: true, ...over });
let scripts: unknown[];

beforeEach(() => {
  scripts = [];
  vi.spyOn(api, "skills").mockImplementation(async () => ({ skills: scripts }) as unknown as Awaited<ReturnType<typeof api.skills>>);
  vi.spyOn(api, "discordChannels").mockResolvedValue({ channels: [{ id: "42", name: "puzzle-club" }] });
  vi.spyOn(api, "cronTemplateMarks").mockResolvedValue({ marks: [] });
  vi.spyOn(api, "previewCronTemplate").mockResolvedValue({ text: "Daily 12", to: "discord:channel:42" });
});
afterEach(() => {
  cleanup();
  clearToasts();
  vi.restoreAllMocks();
});

const noop = (): void => undefined;
const at = (editing: OpenSchedule | null, over: Partial<ScheduleSheetProps> = {}) => (
  <>
    <ScheduleSheet editing={editing} projects={PROJECTS} taken={["Morning brief"]} hooks={false} running={false} onClose={noop} onChanged={async () => undefined} onRunNow={noop} onToggle={async () => undefined} onDelete={async () => true} onOpenChat={noop} {...over} />
    <ToastHost />
  </>
);
const show = async (editing: OpenSchedule, over: Partial<ScheduleSheetProps> = {}) => {
  const view = render(at(editing, over));
  await act(async () => undefined);
  return view;
};
const heads = (): string[] => [...document.querySelectorAll(".value-row-head > .value-row-name")].map((e) => e.textContent ?? "");
const row = (name: string): HTMLElement => document.querySelector<HTMLElement>(`[data-value-row][data-field="${name}"]`)!;
const open = (name: string): boolean => fireEvent.click(row(name).querySelector("button.value-row-head")!);
const button = (name: string | RegExp): HTMLButtonElement => screen.getByRole("button", { name });
const more = (): boolean => fireEvent.click(button(/^More /));
const box = (label: string): HTMLTextAreaElement => screen.getByRole("textbox", { name: label });
const type = (label: string, value: string): boolean => fireEvent.change(box(label), { target: { value } });
const pick = async (name: string, option: RegExp): Promise<void> => {
  fireEvent.click(row(name).querySelector("button")!);
  fireEvent.click(await screen.findByRole("option", { name: option }));
};
const choose = (item: string): void => {
  fireEvent.click(button("Kettle stock's actions"));
  fireEvent.click(screen.getByRole("menuitem", { name: item }));
};

describe("a schedule opened", () => {
  it("is rows with nothing to fill in, the unset and rare behind More, and its own verbs in the foot", async () => {
    scripts = [skill("shelf")];
    const onRunNow = vi.fn();
    let flipped = (): void => undefined;
    const onToggle = vi.fn(() => new Promise<void>((done) => (flipped = done)));
    await show({ job: JOB }, { onRunNow, onToggle });
    expect(heads()).toEqual(["Last run", "What to do", "When", "Model", "More"]);
    expect(button("More Check first, project, fixed post")).toBeTruthy();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    fireEvent.click(button("Pause"));
    expect(onToggle).toHaveBeenCalledWith(JOB, false);
    // Pressed again before that is through, it does nothing.
    fireEvent.click(button("Pause"));
    expect(onToggle).toHaveBeenCalledTimes(1);
    await act(async () => flipped());
    expect(button("Pause").disabled).toBe(false);
    fireEvent.click(button("Run now"));
    expect(onRunNow).toHaveBeenCalledWith(JOB);
  });

  it("gives what is set a row of its own, in its place", async () => {
    await show({ job: { ...JOB, check: "shelf", projectSlug: "garden", postTemplate: { ...POST, trustRows: true } } });
    expect(heads()).toEqual(["Last run", "What to do", "When", "Check first", "Model", "Project", "Fixed post"]);
    expect(row("Fixed post").textContent).toContain("To #puzzle-club, never asks");
  });

  it("swaps its verbs for Cancel and Save once something differs, and back", async () => {
    await show({ job: JOB });
    open("What to do");
    type("What to do", "Other.");
    await waitFor(() => expect(screen.queryByRole("button", { name: "Pause" })).toBeNull());
    expect(button("Save").disabled).toBe(false);
    type("What to do", JOB.prompt!);
    await waitFor(() => expect(screen.queryByRole("button", { name: "Save" })).toBeNull());
    expect(button("Pause")).toBeTruthy();
  });

  it("says why its last run failed, in its row, and lists those before it once pressed", async () => {
    const onOpenChat = vi.fn();
    await show({ job: { ...JOB, spend: { runs: 2, calls: 0, inputTokens: 0, outputTokens: 0 }, lastRuns: [run({ id: 2, status: "error", error: "Its one step failed. sql: no such table: notes" }), run({ id: 1, status: "partial", error: "1 of 3 steps failed." })] } }, { onOpenChat });
    expect(row("Last run").textContent).toContain("Failed");
    expect(row("Last run").querySelector(".cron-failed")!.textContent).toBe("There is no table called “notes”.");
    open("Last run");
    const runs = screen.getByRole("group", { name: "Last run" });
    expect(runs.textContent).toContain("With errors");
    expect(runs.textContent).toContain("1 of 3 steps failed.");
    expect(runs.textContent).toContain("2 runs, no model use on record.");
    fireEvent.click(within(runs).getByRole("button", { name: "Open its chat" }));
    await waitFor(() => expect(onOpenChat).toHaveBeenCalledWith("cron:4"));
  });

  it("has nothing to open for one that has not run, and says it is off", async () => {
    await show({ job: { ...JOB, enabled: false, lastRuns: [], conversationId: undefined } as unknown as CronJob });
    expect(row("Last run").textContent).toContain("Not run yet");
    expect(row("Last run").querySelector("button")).toBeNull();
    expect(screen.getByRole("dialog").textContent).toContain("Off");
    expect(button("Resume")).toBeTruthy();
  });

  it("shows KOS's own read-only, saying what it does", async () => {
    await show({ job: { ...JOB, name: "kos.improve", prompt: "You are looking at your own work" } });
    expect(heads()).toEqual(["Last run", "What it does", "When"]);
    expect(row("What it does").textContent).toMatch(/never makes one itself/);
    expect(document.querySelectorAll("button.value-row-head")).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: /'s actions$/ }));
    expect(screen.getAllByRole("menuitem").map((e) => e.textContent)).toEqual(["Open its chat"]);
  });

  it("leaves a blob's name to its blob", async () => {
    await show({ job: { ...JOB, name: "blob.recap" } });
    expect(screen.getByRole("dialog", { name: "Recap" })).toBeTruthy();
    fireEvent.click(button("Recap's actions"));
    expect(screen.queryByRole("menuitem", { name: "Rename" })).toBeNull();
  });
});

describe("a schedule's Save", () => {
  it("sends the schedule, its check and its fixed post, each by its call and only what changed", async () => {
    scripts = [skill("shelf"), skill("draft", { promoted: false })];
    const update = vi.spyOn(api, "updateCron").mockResolvedValue(JOB);
    const check = vi.spyOn(api, "setCronCheck").mockResolvedValue({ id: 4, check: "shelf" });
    const post = vi.spyOn(api, "setCronTemplate").mockResolvedValue(JOB);
    const onClose = vi.fn();
    await show({ job: JOB }, { onClose });
    more();
    await pick("Check first", /^shelf/);
    fireEvent.click(button("Save"));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(check).toHaveBeenCalledWith(4, "shelf");
    expect(update).not.toHaveBeenCalled();
    expect(post).not.toHaveBeenCalled();
    expect(screen.getByText("Saved Kettle stock")).toBeTruthy();
  });

  it("keeps the row a refusal is about as typed and says so, with what went before it saved", async () => {
    const update = vi.spyOn(api, "updateCron").mockResolvedValue(JOB);
    const save = vi.spyOn(api, "setCronTemplate").mockRejectedValue(new Error("the template names {streak}, which its query does not return"));
    const onClose = vi.fn();
    let job = JOB;
    const view = await show({ job }, { onClose, onChanged: async () => view.rerender(at({ job: (job = { ...JOB, prompt: "Other." }) }, { onClose })) });
    open("What to do");
    type("What to do", "Other.");
    more();
    open("Fixed post");
    type("Words", "{streak}");
    expect(screen.getByText("Finish the fixed post, or clear it.")).toBeTruthy();
    type("Filled from", POST.query);
    type("Posts to", POST.to);
    fireEvent.click(button("Save"));
    await waitFor(() => expect(row("Fixed post").textContent).toContain("streak}, which its query"));
    expect(update).toHaveBeenCalledWith({ id: 4, name: "Kettle stock", schedule: "0 */6 * * *", type: "self_prompt", prompt: "Other.", task: "reasoning" });
    expect(save).toHaveBeenCalledWith(4, { text: "{streak}", query: POST.query, to: POST.to });
    expect(onClose).not.toHaveBeenCalled();
    expect(box("Words").value).toBe("{streak}");
    // Of the two, the post alone is still to save.
    expect(heads().filter((h) => h.includes("changed"))).toEqual(["Fixed post, changed"]);
    save.mockResolvedValue(JOB);
    fireEvent.click(button("Save"));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(update).toHaveBeenCalledTimes(1);
  });

  it("sends no check with fixed steps, which have none", async () => {
    scripts = [skill("shelf")];
    const update = vi.spyOn(api, "updateCron").mockResolvedValue(JOB);
    const check = vi.spyOn(api, "setCronCheck").mockResolvedValue({ id: 4, check: "shelf" });
    const onClose = vi.fn();
    await show({ job: JOB }, { onClose });
    more();
    await pick("Check first", /^shelf/);
    open("What to do");
    fireEvent.click(button("Fixed steps"));
    fireEvent.click(button("Save"));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(update).toHaveBeenCalledWith(expect.objectContaining({ type: "actions" }));
    expect(check).not.toHaveBeenCalled();
  });

  it("never leaves a refusal unsaid: over the buttons once its row is not drawn", async () => {
    scripts = [skill("shelf")];
    vi.spyOn(api, "setCronCheck").mockRejectedValue(new Error("shelf is not promoted"));
    await show({ job: JOB });
    more();
    await pick("Check first", /^shelf/);
    fireEvent.click(button("Save"));
    await waitFor(() => expect(row("Check first").textContent).toMatch(/shelf is n/i));
    expect(document.querySelector(".chatcfg-error")).toBeNull();
    open("What to do");
    fireEvent.click(button("Fixed steps"));
    expect(document.querySelector(".chatcfg-error")!.textContent).toMatch(/shelf is n/i);
  });

  it("says nothing was changed elsewhere of what it saved itself", async () => {
    vi.spyOn(api, "updateCron").mockResolvedValue(JOB);
    scripts = [skill("shelf")];
    vi.spyOn(api, "setCronCheck").mockRejectedValue(new Error("no"));
    const view = await show({ job: JOB }, { onChanged: async () => view.rerender(at({ job: { ...JOB, prompt: "First." } })) });
    open("What to do");
    type("What to do", "First.");
    more();
    await pick("Check first", /^shelf/);
    fireEvent.click(button("Save"));
    await waitFor(() => expect(heads()).toContain("What to do"));
    type("What to do", "Second.");
    expect(screen.queryByText(/Changed elsewhere/)).toBeNull();
  });

  it("warns that a kept query reads the old project's tables once another is picked", async () => {
    await show({ job: { ...JOB, projectSlug: "garden", query: "SELECT 1 FROM garden_beds" } });
    expect(screen.queryByRole("note")).toBeNull();
    await pick("Project", /^Books/);
    expect(screen.getByRole("note").textContent).toBe("Its query may name the old project's tables.");
  });

  it("renames from its ⋯, a taken name said there and the host's refusal too", async () => {
    vi.spyOn(api, "updateCron").mockRejectedValue(new FieldError("There is already a schedule called “Beds”. Pick another name.", "name", "taken"));
    await show({ job: JOB });
    choose("Rename");
    type("Name", "morning brief");
    expect(row("Name").textContent).toContain("already a schedule called “Morning brief”");
    expect(button("Save").disabled).toBe(true);
    type("Name", "Beds");
    // Another row open meanwhile: the refusal opens the name's again.
    open("When");
    fireEvent.click(button("Save"));
    await waitFor(() => expect(row("Name").textContent).toContain("called “Beds”"));
    expect(row("Name").querySelector("button")!.getAttribute("aria-expanded")).toBe("true");
  });

  it("asks before what is typed is lost by going to its chat", async () => {
    const onOpenChat = vi.fn();
    await show({ job: JOB }, { onOpenChat });
    open("What to do");
    type("What to do", "Other.");
    choose("Open its chat");
    expect(onOpenChat).not.toHaveBeenCalled();
    expect(within(screen.getByRole("dialog", { name: "Discard changes?" })).getByText("What to do")).toBeTruthy();
    fireEvent.click(button("Discard changes"));
    await waitFor(() => expect(onOpenChat).toHaveBeenCalledWith("cron:4"));
  });

  it("shows a change from elsewhere on a row not touched, and keeps what is typed on one that is", async () => {
    const view = await show({ job: JOB });
    open("What to do");
    type("What to do", "Mine.");
    view.rerender(at({ job: { ...JOB, prompt: "Theirs.", schedule: "0 9 * * *" } }));
    expect(box("What to do").value).toBe("Mine.");
    expect(row("When").textContent).toContain("Every day at");
    expect(screen.getByText("Changed elsewhere: What to do. Save keeps yours.")).toBeTruthy();
  });
});

describe("a schedule's ⋯", () => {
  it("asks before Delete, and a refused one keeps the sheet and what is typed", async () => {
    const onDelete = vi.fn(async () => false);
    const onClose = vi.fn();
    await show({ job: JOB }, { onDelete, onClose });
    open("What to do");
    type("What to do", "Mine.");
    choose("Delete…");
    expect(onDelete).not.toHaveBeenCalled();
    fireEvent.click(button("Delete"));
    await waitFor(() => expect(onDelete).toHaveBeenCalledTimes(1));
    await act(async () => undefined);
    expect(onClose).not.toHaveBeenCalled();
    expect(box("What to do").value).toBe("Mine.");
    onDelete.mockResolvedValue(true);
    choose("Delete…");
    fireEvent.click(button("Delete"));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it("clears the yeses saved for its runs, once asked", async () => {
    const forget = vi.spyOn(api, "forgetCronPermissions").mockResolvedValue({ cleared: 2 } as Awaited<ReturnType<typeof api.forgetCronPermissions>>);
    await show({ job: JOB });
    choose("Clear saved permissions…");
    expect(forget).not.toHaveBeenCalled();
    fireEvent.click(button("Clear"));
    await waitFor(() => expect(forget).toHaveBeenCalledWith(4));
    expect(await screen.findByText("Cleared 2. Its runs ask again.")).toBeTruthy();
  });

  it("copies the address a service posts to, only where the host takes hooks", async () => {
    const writeText = vi.fn(async (_: string) => undefined);
    vi.stubGlobal("navigator", Object.assign(Object.create(navigator) as Navigator, { clipboard: { writeText } }));
    const view = await show({ job: JOB });
    fireEvent.click(button("Kettle stock's actions"));
    expect(screen.queryByRole("menuitem", { name: "Copy its hook address" })).toBeNull();
    view.unmount();
    await show({ job: JOB }, { hooks: true });
    choose("Copy its hook address");
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(`${location.origin}/api/hooks/Kettle%20stock`));
    vi.unstubAllGlobals();
  });
});

describe("a schedule's check", () => {
  it("says how it has gone as the lists do, and is not usable only once the scripts are known", async () => {
    let known = (_: unknown): void => undefined;
    vi.mocked(api.skills).mockReturnValue(new Promise((done) => (known = done as typeof known)) as ReturnType<typeof api.skills>);
    await show({ job: { ...JOB, check: "gone", checked: { lookedAt: Date.now(), foundAt: null, inARow: 0 } } });
    expect(row("Check first").textContent).toMatch(/Checked .*, no news yet/);
    await act(async () => known({ skills: [skill("shelf")] }));
    expect(row("Check first").textContent).toContain("Not usable");
    fireEvent.click(row("Check first").querySelector("button")!);
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual(["None", "shelfReads shelf", "gonenot usable"]);
  });
});

describe("a schedule's fixed post", () => {
  it("fills the stored one as its row is opened, and warns only once it trusts its rows", async () => {
    vi.mocked(api.cronTemplateMarks).mockResolvedValue({ marks: [{ table: "board_posts", rowid: 7, columns: ["title"], shows: "title: hi" }] });
    await show({ job: { ...JOB, postTemplate: POST } });
    expect(api.previewCronTemplate).not.toHaveBeenCalled();
    open("Fixed post");
    await waitFor(() => expect(screen.getByText("Daily 12")).toBeTruthy());
    expect(screen.getByText("board_posts row 7")).toBeTruthy();
    expect(screen.queryByRole("note")).toBeNull();
    fireEvent.click(screen.getByRole("switch"));
    expect(screen.getByRole("note").textContent).toBe("A tampered page could put a wrong title or link in it.");
    const save = vi.spyOn(api, "setCronTemplate").mockResolvedValue(JOB);
    fireEvent.click(button("Save"));
    await waitFor(() => expect(save).toHaveBeenCalledWith(4, { ...POST, trustRows: true }));
  });

  it("clears the marks of rows a run wrote, once asked", async () => {
    vi.mocked(api.cronTemplateMarks).mockResolvedValue({ marks: [{ table: "board_posts", rowid: 7, columns: ["title"], shows: "title: hi" }] });
    const clear = vi.spyOn(api, "clearCronTemplateMarks").mockResolvedValue({ cleared: 1 });
    await show({ job: { ...JOB, postTemplate: POST } });
    open("Fixed post");
    await screen.findByText("board_posts row 7");
    vi.mocked(api.cronTemplateMarks).mockResolvedValue({ marks: [] });
    fireEvent.click(button("Clear model-written marks"));
    expect(clear).not.toHaveBeenCalled();
    fireEvent.click(screen.getAllByRole("button", { name: "Clear model-written marks" }).at(-1)!);
    await waitFor(() => expect(clear).toHaveBeenCalledWith(4));
    await waitFor(() => expect(screen.queryByText("board_posts row 7")).toBeNull());
  });

  it("shows no preview of words typed over since it was asked for", async () => {
    let answer = (_: { text: string; to: string }): void => undefined;
    vi.mocked(api.previewCronTemplate).mockReturnValue(new Promise((done) => (answer = done)));
    await show({ job: { ...JOB, postTemplate: POST } });
    open("Fixed post");
    type("Words", "Other.");
    await act(async () => answer({ text: "Daily 12", to: "discord:channel:42" }));
    expect(screen.queryByText("Daily 12")).toBeNull();
  });

  it("is taken off by clearing it, once saved", async () => {
    const save = vi.spyOn(api, "setCronTemplate").mockResolvedValue(JOB);
    await show({ job: { ...JOB, postTemplate: POST } });
    open("Fixed post");
    fireEvent.click(button("Clear"));
    fireEvent.click(button("Save"));
    await waitFor(() => expect(save).toHaveBeenCalledWith(4, null));
  });

  it("previews a draft, and says why one cannot fill", async () => {
    await show({ job: JOB });
    more();
    open("Fixed post");
    type("Words", "{streak}");
    type("Filled from", POST.query);
    type("Posts to", POST.to);
    vi.mocked(api.previewCronTemplate).mockRejectedValue(new Error("the template names {streak}, which its query does not return"));
    fireEvent.click(button("Preview"));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/streak/));
    expect(api.previewCronTemplate).toHaveBeenLastCalledWith(4, { text: "{streak}", query: POST.query, to: POST.to });
  });
});

describe("a new schedule", () => {
  const name = (value: string): boolean => fireEvent.change(screen.getByPlaceholderText("Morning summary"), { target: { value } });
  const what = (value: string): boolean => fireEvent.change(screen.getByPlaceholderText(/this week's expenses/), { target: { value } });

  it("asks for its name and what to do, and makes it", async () => {
    scripts = [skill("shelf")];
    const make = vi.spyOn(api, "createCron").mockResolvedValue(JOB);
    const onClose = vi.fn();
    await show({ projectSlug: "books" }, { onClose });
    expect(heads()).toEqual(["Start from", "When", "Project", "More"]);
    expect(button("More Check first, model, fixed steps")).toBeTruthy();
    expect(button("Create").disabled).toBe(true);
    name("Garden check");
    what("Check the beds.");
    fireEvent.keyDown(screen.getByPlaceholderText(/this week's expenses/), { key: "Enter" });
    expect(make).not.toHaveBeenCalled();
    fireEvent.keyDown(screen.getByPlaceholderText(/this week's expenses/), { key: "Enter", metaKey: true });
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(make).toHaveBeenCalledWith({ name: "Garden check", schedule: "0 9 * * *", type: "self_prompt", prompt: "Check the beds.", task: "reasoning", projectSlug: "books" });
  });

  it("says a taken name on its field, and the host's refusal of one", async () => {
    vi.spyOn(api, "createCron").mockRejectedValue(new FieldError("There is already a schedule called “Beds”. Pick another name.", "name", "taken"));
    await show({});
    name("morning brief");
    what("Check.");
    expect(screen.getByRole("alert").textContent).toContain("already a schedule called “Morning brief”");
    expect(button("Create").disabled).toBe(true);
    name("Beds");
    fireEvent.click(button("Create"));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("“Beds”"));
    expect(document.activeElement).toBe(screen.getByPlaceholderText("Morning summary"));
  });

  it("is made by Enter in its name, once, and is not made with a line that is no schedule", async () => {
    const make = vi.spyOn(api, "createCron").mockResolvedValue(JOB);
    await show({});
    name("Garden check");
    what("Check the beds.");
    open("When");
    fireEvent.click(button("Advanced: write the line"));
    type("The cron line", "0 99 * * *");
    expect(screen.getByRole("alert").textContent).toBe("The hour must be 0 to 23, *, or a range such as 0-2.");
    expect(button("Create").disabled).toBe(true);
    type("The cron line", "0 9 * * *");
    const field = screen.getByPlaceholderText("Morning summary");
    fireEvent.submit(field.closest("form")!);
    await waitFor(() => expect(screen.getByText("Made Garden check")).toBeTruthy());
    // Pressed again as it goes, nothing is sent.
    fireEvent.submit(field.closest("form")!);
    expect(make).toHaveBeenCalledTimes(1);
  });

  it("offers the projects with None first, and the scripts of fixed steps", async () => {
    scripts = [skill("shelf")];
    await show({ projectSlug: "books" });
    fireEvent.click(row("Project").querySelector("button")!);
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual(["None", "Garden", "Books"]);
    fireEvent.click(screen.getByRole("option", { name: "Books" }));
    await pick("Start from", /^Run a script/);
    fireEvent.click(button(/^Script to run/));
    fireEvent.click(await screen.findByRole("option", { name: /^shelf/ }));
    expect(box("Steps").value).toContain('"shelf"');
  });

  it("starts from a template, with fixed steps where it has them", async () => {
    await show({});
    await pick("Start from", /^Watch a page/);
    expect(box("Steps").value).toContain("browser.watch");
    expect(button("Create").disabled).toBe(false);
    fireEvent.change(box("Steps"), { target: { value: "[" } });
    expect(button("Create").disabled).toBe(true);
    expect(screen.getByText("The steps are not valid JSON.")).toBeTruthy();
  });

  it("is made once, and says so, when its check is refused", async () => {
    scripts = [skill("shelf")];
    const make = vi.spyOn(api, "createCron").mockResolvedValue(JOB);
    vi.spyOn(api, "setCronCheck").mockRejectedValue(new Error("shelf is not promoted"));
    const onClose = vi.fn();
    await show({}, { onClose });
    name("Stock");
    what("Look.");
    more();
    await pick("Check first", /^shelf/);
    fireEvent.click(button("Create"));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(make).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Made Stock, without its check")).toBeTruthy();
  });
});
