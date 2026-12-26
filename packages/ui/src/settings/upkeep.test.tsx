// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { api, type CronJob } from "../api.js";
import { charsWords, OtherAppsCard, UpkeepCard } from "./upkeep.js";

/** Memory's upkeep and the apps that share it, in Settings, Memory: what they did on the Memory page, where its settings are. */

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const job = (id: number, name: string, enabled = true): CronJob => ({ id, name, schedule: "0 4 * * *", type: "self_prompt", enabled }) as CronJob;

describe("Upkeep", () => {
  it("lists memory's schedules in the order they work, each switched and run on its own, saying what a run said", async () => {
    vi.spyOn(api, "crons").mockResolvedValue([job(2, "kos.dream"), job(1, "kos.memory"), job(3, "blob.recap")]);
    vi.spyOn(api, "memoryExtractStatus").mockResolvedValue({ enabled: true, everyChars: 8000, pending: { count: 12, chars: 9400 }, lastEventId: 1, running: false });
    const enable = vi.spyOn(api, "setCronEnabled").mockResolvedValue(undefined as never);
    vi.spyOn(api, "runCron").mockResolvedValue({ outcome: { result: { finalText: "Merged 2 claims." } } } as never);
    render(<UpkeepCard />);
    await screen.findByText("Memory: Tidy");
    const card = screen.getByRole("region", { name: "Upkeep" });
    expect([...card.querySelectorAll(".setting-name")].map((n) => n.textContent)).toEqual(["Memory: Read", "Memory: Tidy"]);
    expect(within(card).getByText(/Unread by memory: 12 messages, about 9k characters/)).toBeTruthy();
    fireEvent.click(within(card).getByRole("switch", { name: "Memory: Tidy on" }));
    expect(enable).toHaveBeenCalledWith(2, false);
    fireEvent.click(within(card).getAllByRole("button", { name: "Run now" })[1]!);
    expect(await within(card).findByText("Merged 2 claims.")).toBeTruthy();
  });

  it("says a few hundred unread characters as such, never 0k", () => {
    expect([420, 9400, 1_250_000].map(charsWords)).toEqual(["420 characters", "about 9k characters", "about 1,250k characters"]);
  });
});

describe("Other apps", () => {
  it("makes an app with a grant to act, within a daily budget, and says what each app may do", async () => {
    vi.spyOn(api, "connections").mockResolvedValue({ accounts: [{ id: "acc_1", label: "Work" }] } as never);
    vi.spyOn(api, "callers").mockResolvedValue({ callers: [{ id: 3, name: "helper", readTags: [], writeGlobal: false, lastSeenAt: null, grant: { mode: "act", accounts: ["acc_1"], dailyJobs: 20, dailyUsd: 5 } } as never] });
    const create = vi.spyOn(api, "createCaller").mockResolvedValue({ caller: { id: 5, name: "notes-app" } as never, token: "kos_made_up_token" });
    render(<OtherAppsCard />);
    expect(await screen.findByText(/reads chats and files, runs jobs · 20 jobs or \$5 a day · Work/)).toBeTruthy();
    fireEvent.change(screen.getByRole("textbox", { name: "Its name" }), { target: { value: "notes-app" } });
    // Memory only until said otherwise: no budget to set.
    expect(screen.queryByRole("spinbutton", { name: "Jobs a day" })).toBeNull();
    expect(screen.queryByText(/are withheld/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Read and run jobs" }));
    // What reading shows is said before the key is made.
    expect(screen.getByText(/Reads every chat, project file, artifact and run/)).toBeTruthy();
    fireEvent.change(screen.getByRole("spinbutton", { name: "Jobs a day" }), { target: { value: "8" } });
    fireEvent.change(screen.getByRole("spinbutton", { name: "Dollars a day" }), { target: { value: "2.5" } });
    fireEvent.click(screen.getByRole("switch", { name: "Its jobs may read Work" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Your folders it may open" }), { target: { value: "notes, papers" } });
    fireEvent.click(screen.getByRole("button", { name: "Create" }));
    await waitFor(() => expect(create).toHaveBeenCalledWith("notes-app", [], false, { mode: "act", accounts: ["acc_1"], folders: ["notes", "papers"], dailyJobs: 8, dailyUsd: 2.5 }));
    // Revoking an app with a grant says what ends with its key.
    fireEvent.click(screen.getAllByRole("button", { name: "Revoke" })[0]!);
    expect(within(screen.getByRole("alertdialog")).getByText("Revoke helper's key? Its jobs stop, its schedules pause and its asks lapse.")).toBeTruthy();
  });

  it("puts a shown key away when its app is revoked", async () => {
    vi.spyOn(api, "callers").mockResolvedValue({ callers: [] });
    vi.spyOn(api, "createCaller").mockResolvedValue({ caller: { id: 5, name: "notes-app" } as never, token: "kos_made_up_token" });
    vi.spyOn(api, "revokeCaller").mockResolvedValue({ id: 5, revoked: true });
    render(<OtherAppsCard />);
    fireEvent.change(await screen.findByRole("textbox", { name: "Its name" }), { target: { value: "notes-app" } });
    vi.mocked(api.callers).mockResolvedValue({ callers: [{ id: 5, name: "notes-app", readTags: [], writeGlobal: false, lastSeenAt: null } as never] });
    fireEvent.click(screen.getByRole("button", { name: "Create" }));
    expect(await screen.findByText("kos_made_up_token")).toBeTruthy();
    fireEvent.click(await screen.findByRole("button", { name: "Revoke" }));
    fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Revoke its key" }));
    await waitFor(() => expect(screen.queryByText("kos_made_up_token")).toBeNull());
  });

  it("shows a new app's key once, and revokes one only once asked", async () => {
    vi.spyOn(api, "callers").mockResolvedValue({ callers: [{ id: 4, name: "resume-ops", readTags: ["career", "<old>"], oddTags: ["<old>"], writeGlobal: false, lastSeenAt: null } as never] });
    vi.spyOn(api, "createCaller").mockResolvedValue({ caller: { id: 5, name: "notes-app" } as never, token: "kos_made_up_token" });
    const revoke = vi.spyOn(api, "revokeCaller").mockResolvedValue({ id: 4, revoked: true });
    render(<OtherAppsCard />);
    await screen.findByText("resume-ops");
    expect(screen.getByText(/Its grant names <old>, which no claim can carry now/)).toBeTruthy();
    fireEvent.change(screen.getByRole("textbox", { name: "Its name" }), { target: { value: "notes-app" } });
    fireEvent.click(screen.getByRole("button", { name: "Create" }));
    expect(await screen.findByText("kos_made_up_token")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Revoke" }));
    expect(revoke).not.toHaveBeenCalled();
    fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Revoke its key" }));
    await waitFor(() => expect(revoke).toHaveBeenCalledWith(4));
  });
});
