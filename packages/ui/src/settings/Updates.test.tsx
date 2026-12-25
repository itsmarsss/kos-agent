// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { api, type UpdateStatus, type UpdateView } from "../api.js";
import { UpdatesCard } from "./Updates.js";

const OLD = "1111111111111111111111111111111111111111";
const NEW = "2222222222222222222222222222222222222222";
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
    expect(screen.getByText(/Updating: building 2222222/)).toBeTruthy();
    expect(screen.getByText(/Failed, .*the build of 2222222 failed; KOS runs as it was/)).toBeTruthy();
    expect((screen.getByRole("button", { name: "Check now" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("holds an update that changes what runs as root, and gives the commands", async () => {
    const held = ["docker-compose.yml", "scripts/vm/update.sh"];
    await show(view({ installed: true, running: true, status: status({ available: { sha: NEW, count: 2, ci: "success", held } }), available: { sha: NEW, count: 2, held } }));
    expect(screen.getByText("Needs a hand update")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Update now" }) as HTMLButtonElement).disabled).toBe(true);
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
    expect(screen.getByText(/not on this page, which KOS itself serves/)).toBeTruthy();
  });

  it("says when the updater has gone quiet", async () => {
    await show(view({ installed: true, running: false, status: status({ tick: Date.now() - 3_600_000 }) }));
    expect(screen.getByText(/has not checked in since/)).toBeTruthy();
  });
});
