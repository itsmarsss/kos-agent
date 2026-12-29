// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { toast } from "@kos/kit";
import { api, type UpdateStatus, type UpdateView } from "../api.js";
import { heldCommit, UpdatesCard } from "./Updates.js";

const OLD = "1111111111111111111111111111111111111111";
const NEW = "2222222222222222222222222222222222222222";
const BEFORE = "3333333333333333333333333333333333333333";
const REPO = "https://github.com/example/kos-agent";
const version = { sha: OLD, short: "1111111", date: "2026-12-16T09:00:00.000Z", branch: "main", repo: REPO };

const status = (extra: Partial<UpdateStatus> = {}): UpdateStatus => ({
  tick: Date.now() - 60_000,
  enabled: true,
  hour: 4,
  tz: "Europe/Berlin",
  branch: "main",
  problem: null,
  state: "idle",
  detail: null,
  checkedAt: Date.now() - 600_000,
  requested: null,
  checkProblem: null,
  available: null,
  last: null,
  ...extra,
});

const view = (extra: Partial<UpdateView> = {}): UpdateView => ({ version, installed: false, running: false, status: null, config: { enabled: true, hour: 4 }, requested: null, available: null, ...extra });

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

async function show(v: UpdateView, contained = true): Promise<void> {
  vi.spyOn(api, "update").mockResolvedValue(v);
  render(<UpdatesCard contained={contained} />);
  await screen.findByText("1111111");
}

describe("Settings, System's version and updates", () => {
  it("holds its card's place while it is read, so the cards under it do not move", () => {
    vi.spyOn(api, "update").mockImplementation(() => new Promise(() => undefined));
    render(<UpdatesCard contained={false} />);
    expect(screen.getByRole("heading", { name: "Version" })).toBeTruthy();
    expect(document.querySelectorAll(".settings-card > .setting-row[aria-hidden]")).toHaveLength(1);
  });

  it("shows a Mac its commit, linked, and nothing of the VM's updater", async () => {
    await show(view(), false);
    expect(screen.getByText("1111111").getAttribute("href")).toBe(`${REPO}/commit/${OLD}`);
    expect(screen.getByText(/on main/)).toBeTruthy();
    expect(screen.queryByText("Updates")).toBeNull();
    expect(screen.queryByText("Update every night")).toBeNull();
    expect(screen.queryByText("Nightly hour")).toBeNull();
  });

  it("tells a VM without the updater how to install it", async () => {
    await show(view());
    expect(screen.getByText(/setup\.sh --auto-update/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Update now|Check now/ })).toBeNull();
  });

  it("offers a passed update, what changed, and asks the VM for it", async () => {
    const available = view({ installed: true, running: true, status: status({ available: { sha: NEW, count: 3, ci: "success", held: [] } }), available: { sha: NEW, count: 3, held: [] } });
    await show(available);
    expect(screen.getByText("Update available: 3 commits")).toBeTruthy();
    expect(screen.getByText("What changed").getAttribute("href")).toBe(`${REPO}/compare/${OLD}...${NEW}`);
    const asked = vi.spyOn(api, "updateNow").mockResolvedValue({ ...available, requested: Date.now() });
    fireEvent.click(screen.getByRole("button", { name: "Update now" }));
    expect(asked).toHaveBeenCalledOnce();
    await waitFor(() => expect(screen.getByText("Asked for")).toBeTruthy());
    expect((screen.getByRole("button", { name: "Update now" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it.each([
    ["running", "pending", "Checks running"],
    ["not begun", "none", "No checks yet"],
    ["failed", "failure", "Checks failed"],
    ["resting on a full run that failed", "full-failure", "Last full run failed"],
    ["not known", "unreachable", "Checks not known"],
  ] as const)("does not call KOS up to date, nor offer the update, while a newer commit's checks are %s", async (_, ci, words) => {
    await show(view({ installed: true, running: true, status: status({ available: { sha: NEW, count: 1, ci, held: [] } }) }));
    expect(screen.getByText(words)).toBeTruthy();
    expect(screen.queryByText("Up to date")).toBeNull();
    expect(screen.queryByRole("button", { name: "Update now" })).toBeNull();
  });

  it("looks, and only looks, on Check now: with an update to take, and while one waits for a chat", async () => {
    const passed = { sha: NEW, count: 3, ci: "success" as const, held: [] };
    await show(view({ installed: true, running: true, status: status({ state: "waiting", detail: "1 chat or build mid-turn", requested: Date.now(), available: passed }), available: passed }));
    expect((screen.getByRole("button", { name: "Update now" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText("1 chat or build mid-turn.")).toBeTruthy();
    const looked = vi.spyOn(api, "checkUpdate").mockResolvedValue(view({ installed: true, running: true, status: status() }));
    const updated = vi.spyOn(api, "updateNow");
    fireEvent.click(screen.getByRole("button", { name: "Check now" }));
    await waitFor(() => expect(screen.getByText("Up to date")).toBeTruthy());
    expect(looked).toHaveBeenCalledOnce();
    expect(updated).not.toHaveBeenCalled();
  });

  it("lets a hold of the Compose project be tried again, as nothing in the commit is held", async () => {
    const passed = { sha: NEW, count: 3, ci: "success" as const, held: [] };
    const last = { result: "held" as const, from: OLD, to: NEW, started: 1, finished: Date.now(), error: "needs a hand update: the Compose project is not the one setup.sh deployed" };
    await show(view({ installed: true, running: true, status: status({ available: passed, last }), available: passed }));
    expect(screen.getByText("Needs a hand update")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Update now" }) as HTMLButtonElement).disabled).toBe(false);
  });

  const HOUR = 3_600_000;
  it.each<[string, Partial<UpdateView>, Partial<UpdateStatus>, RegExp | null]>([
    ["the first look failed", {}, { checkedAt: null, checkProblem: "GitHub could not be reached" }, /^Not checked: GitHub could not be reached\.$/],
    ["the checkout is detached", {}, { checkProblem: "/srv/kos/src is pinned to a tag or commit (a detached HEAD), not on a branch", problem: "the nightly setting is too long" }, /^Not checked: .*a detached HEAD/],
    ["the last look that saw is old, from an updater that does not say why", {}, { checkedAt: Date.now() - 3 * HOUR }, null],
    ["the updater stopped ticking", { running: false }, { tick: Date.now() - HOUR / 2 }, /has not checked in since/],
  ])("does not call KOS up to date when %s", async (_, of, extra, says) => {
    await show(view({ installed: true, running: true, ...of, status: status(extra) }));
    expect(screen.getByText("Not known")).toBeTruthy();
    expect(screen.queryByText("Up to date")).toBeNull();
    if (says) expect(screen.getByText(says)).toBeTruthy();
  });

  it("says up to date, and keeps the nightly switch and hour as they change", async () => {
    const quiet = view({ installed: true, running: true, status: status() });
    await show(quiet);
    expect(screen.getByText("Up to date")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Check now" })).toBeTruthy();
    expect(screen.getByText("Each update restarts KOS, which locks the vault.")).toBeTruthy();
    expect(screen.getByText("Europe/Berlin")).toBeTruthy();
    expect(screen.getByText("Version and updates")).toBeTruthy();
    const saved = vi.spyOn(api, "saveUpdateConfig").mockResolvedValue({ ...quiet, config: { enabled: false, hour: 4 } });
    fireEvent.click(screen.getByRole("switch", { name: "Update every night" }));
    await waitFor(() => expect(saved).toHaveBeenCalledWith({ enabled: false }));
  });

  it("shows an update under way, and the last one's result", async () => {
    await show(view({ installed: true, running: true, status: status({ state: "building", detail: "building 2222222", last: { result: "failed", from: OLD, to: NEW, started: 1, finished: Date.now(), error: "the build of 2222222 failed; KOS runs as it was" } }) }));
    expect(screen.getByText("Building")).toBeTruthy();
    expect(screen.getByText("Building 2222222. KOS restarts when it is built.")).toBeTruthy();
    expect(screen.getByText(/Failed, .*the build of 2222222 failed; KOS runs as it was/)).toBeTruthy();
    expect((screen.getByRole("button", { name: "Check now" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("holds an update that changes what runs as root, and gives the commands", async () => {
    const held = ["docker-compose.yml", "scripts/vm/update.sh"];
    await show(view({ installed: true, running: true, status: status({ available: { sha: NEW, count: 2, ci: "success", held } }), available: { sha: NEW, count: 2, held } }));
    expect(screen.getByText("Needs a hand update")).toBeTruthy();
    // Never offered as an update; the updater can still be asked to look again, for after the hand update.
    expect(screen.queryByRole("button", { name: "Update now" })).toBeNull();
    expect((screen.getByRole("button", { name: "Check now" }) as HTMLButtonElement).disabled).toBe(false);
    const steps = document.querySelector(".update-hand-steps")?.textContent ?? "";
    // Generic: no commit and no file from the status, which the container writes.
    expect(steps).not.toContain(NEW);
    expect(steps).not.toContain("update.sh");
    expect(steps).toContain('g log --stat --summary HEAD..origin/"$b"');
    expect(steps).toContain("g diff HEAD origin/\"$b\" -- scripts/vm docker '*Dockerfile*' '*compose*' .dockerignore .github");
    expect(steps).toContain('g merge --ff-only origin/"$b"');
    expect(steps).toContain("setup.sh --print-deploy");
    expect(steps).toMatch(/setup\.sh --auto-update\n/);
    expect(steps).not.toContain("--yes");
    expect(screen.getByText("Read the change on the VM first, not here.")).toBeTruthy();
  });

  const HELD = { sha: NEW, count: 2, ci: "success" as const, held: ["Dockerfile"] };
  const at = (iso: string): number => Date.parse(iso);
  // Held while KOS ran BEFORE; `version` (OLD) is what it runs since.
  const refused = { result: "held" as const, from: BEFORE, to: NEW, started: at("2026-12-16T04:00:00Z"), finished: at("2026-12-16T04:01:00Z"), error: "needs a hand update: it changes Dockerfile" };

  it("no longer asks for a hand once KOS runs a commit made after the updater looked, and says the check is old", async () => {
    // Version's commit is of 09:00; the updater last looked at 08:30 and held the head it saw.
    await show(view({ installed: true, running: true, status: status({ checkedAt: at("2026-12-16T08:30:00Z"), available: HELD, last: refused }), available: HELD }));
    expect(screen.queryByText("Needs a hand update")).toBeNull();
    expect(document.querySelector(".update-hand")).toBeNull();
    expect(screen.queryByText("Up to date")).toBeNull();
    expect(screen.getByText("Updated since the check")).toBeTruthy();
    const asked = vi.spyOn(api, "checkUpdate").mockResolvedValue(view({ installed: true, running: true, status: status() }));
    const said = vi.spyOn(toast, "success");
    fireEvent.click(screen.getByRole("button", { name: "Check now" }));
    await waitFor(() => expect(said).toHaveBeenCalledWith("Check asked for", {}));
    expect(asked).toHaveBeenCalledOnce();
  });

  it("still asks for a hand after KOS is put back on what it ran when the update was held", async () => {
    // Held at 04:01 over BEFORE, updated to by hand, a check at 11:00 that found nothing newer, then gone back: checks stop on a detached checkout.
    const back = { ...version, sha: BEFORE, date: "2026-12-15T09:00:00.000Z" };
    const stale = status({ checkedAt: at("2026-12-16T11:00:00Z"), last: refused });
    await show(view({ version: back, installed: true, running: true, status: stale }));
    expect(screen.getByText("Needs a hand update")).toBeTruthy();
    expect(screen.queryByText("Up to date")).toBeNull();
    // Whatever its date says.
    expect(heldCommit({ version: { ...back, date: "2026-12-16T12:00:00.000Z" }, status: stale, available: null })).toBe(NEW);
  });

  it("does not let a commit dated ahead of the clock hide an update", async () => {
    const ahead = { ...version, date: new Date(Date.now() + 86_400_000).toISOString() };
    expect(heldCommit({ version: ahead, status: status({ available: HELD }), available: HELD })).toBe(NEW);
    const plain = { ...HELD, held: [] };
    await show(view({ version: ahead, installed: true, running: true, status: status({ available: plain }), available: plain }));
    expect(screen.getByText("Update available: 2 commits")).toBeTruthy();
  });

  it("knows a held commit only as long as it can be ahead", () => {
    const held = (extra: Partial<UpdateStatus>, v: typeof version | null = version): string | null => heldCommit({ version: v, status: status(extra), available: extra.available ?? null });
    // Seen after the running commit was made: still ahead.
    expect(held({ checkedAt: at("2026-12-16T09:30:00Z"), available: HELD })).toBe(NEW);
    // Held in the night, and KOS runs what came later.
    expect(held({ checkedAt: null, last: refused })).toBeNull();
    // Held after the running commit: ahead until a later look finds nothing newer than what runs.
    const later = { ...refused, finished: at("2026-12-16T10:00:00Z") };
    expect(held({ checkedAt: at("2026-12-16T10:00:00Z"), last: later })).toBe(NEW);
    expect(held({ checkedAt: at("2026-12-16T11:00:00Z"), last: later })).toBeNull();
    // KOS runs the held commit itself.
    expect(held({ checkedAt: null, last: later }, { ...version, sha: NEW })).toBeNull();
    // Its date unknown: held, and Check now settles it.
    expect(held({ checkedAt: at("2026-12-16T08:30:00Z"), available: HELD }, { ...version, date: null as unknown as string })).toBe(NEW);
  });

  it("says when the updater has gone quiet", async () => {
    await show(view({ installed: true, running: false, status: status({ tick: Date.now() - 3_600_000 }) }));
    expect(screen.getByText(/has not checked in since/)).toBeTruthy();
  });
});
