import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { Inference } from "../agent/loop.js";
import { Kernel } from "../kernel/kernel.js";
import { handleApiRequest } from "../kernel/server.js";
import { SecretsRegistry } from "../secrets/secrets.js";
import { availableUpdate, failedNotice, heldNotice, readUpdateConfig, readUpdateStatus, requestUpdate, saveUpdateConfig, updateNotice, updateView, UPDATER_STALE_MS } from "./files.js";
import { updateRoutes } from "./routes.js";
import { githubRepo, readVersion, versionFromCheckout, versionFromEnv, type KosVersion } from "./version.js";
import { linesOf } from "../ops/notice.fixture.js";

const OLD = "1111111111111111111111111111111111111111";
const NEW = "2222222222222222222222222222222222222222";
const NOW = 1_800_000_000_000;

const version: KosVersion = { sha: OLD, short: "1111111", date: "2026-12-16T09:00:00.000Z", branch: "main", repo: "https://github.com/example/kos-agent" };

let dir: string;

/** A status as the host writes it: times in seconds. */
function hostStatus(extra: Record<string, unknown> = {}): void {
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, "status.json"),
    JSON.stringify({ v: 1, tick: NOW / 1000 - 60, enabled: true, hour: 4, tz: "Europe/Berlin", branch: "main", problem: null, state: "idle", detail: null, checkedAt: NOW / 1000 - 600, requested: null, available: null, last: null, ...extra }),
  );
}

beforeEach(() => {
  dir = join(mkdtempSync(join(tmpdir(), "kos-update-")), "update");
});

afterEach(() => {
  rmSync(join(dir, ".."), { recursive: true, force: true });
});

describe("the version KOS runs", () => {
  it("is the image's, from its build arguments", () => {
    expect(versionFromEnv({ KOS_VERSION_SHA: NEW.toUpperCase(), KOS_VERSION_DATE: "2026-12-16T10:11:12+01:00", KOS_VERSION_BRANCH: "main", KOS_VERSION_REPO: "https://github.com/example/kos-agent.git" })).toEqual({
      sha: NEW,
      short: "2222222",
      date: "2026-12-16T09:11:12.000Z",
      branch: "main",
      repo: "https://github.com/example/kos-agent",
    });
  });

  it("is nothing from an image built without one, and keeps only what it can trust of the rest", () => {
    expect(versionFromEnv({ KOS_VERSION_SHA: "" })).toBeNull();
    expect(versionFromEnv({ KOS_VERSION_SHA: "abc" })).toBeNull();
    expect(versionFromEnv({ KOS_VERSION_SHA: NEW, KOS_VERSION_DATE: "yesterday", KOS_VERSION_BRANCH: "a b", KOS_VERSION_REPO: "https://example.com/x/y" })).toMatchObject({ date: null, branch: null, repo: null });
  });

  it("is the checkout's on a Mac, when the image says nothing", () => {
    const answers: Record<string, string> = {
      "rev-parse -q --verify HEAD": OLD,
      "log -1 --format=%cI": "2026-12-16T09:00:00Z",
      "symbolic-ref -q --short HEAD": "main",
      "remote get-url origin": "git@github.com:example/kos-agent.git",
    };
    const git = (_dir: string, args: string[]): string | undefined => answers[args.join(" ")];
    expect(versionFromCheckout("/repo", git)).toEqual(version);
    expect(readVersion({ KOS_VERSION_SHA: NEW }, "/repo", git)?.sha).toBe(NEW);
    expect(readVersion({}, undefined, git)).toBeNull();
    expect(versionFromCheckout("/repo", () => undefined)).toBeNull();
  });

  it("links only to GitHub", () => {
    expect(githubRepo("https://github.com/example/kos-agent")).toBe("https://github.com/example/kos-agent");
    expect(githubRepo("https://github.com/example/kos-agent/")).toBe("https://github.com/example/kos-agent");
    expect(githubRepo("https://github.com.evil.example/x/y")).toBeNull();
    expect(githubRepo("javascript:alert(1)")).toBeNull();
  });
});

describe("the updater's files, on KOS's side", () => {
  it("reads the host's status, its times in ms, and drops what is not its shape", () => {
    hostStatus({ available: { sha: NEW, count: 3, ci: "success" }, last: { result: "updated", from: "x", to: NEW, started: 100, finished: 160, error: "line‮one\nline two" } });
    const s = readUpdateStatus(dir);
    expect(s).toMatchObject({ tick: NOW - 60_000, enabled: true, hour: 4, tz: "Europe/Berlin", state: "idle", available: { sha: NEW, count: 3, ci: "success", held: [] } });
    expect(s?.last).toEqual({ result: "updated", from: null, to: NEW, started: 100_000, finished: 160_000, error: "line one line two" });

    // An updater from before the fields says nothing of them.
    expect(s).toMatchObject({ checkProblem: null, nextAsk: null, nextCheck: null });
    hostStatus({ checkProblem: "GitHub could not be reached", available: { sha: NEW, count: 1, ci: "full-failure" } });
    expect(readUpdateStatus(dir)).toMatchObject({ checkProblem: "GitHub could not be reached", available: { ci: "full-failure" } });

    hostStatus({ state: "rm -rf" });
    expect(readUpdateStatus(dir)).toBeNull();
    writeFileSync(join(dir, "status.json"), "null");
    expect(readUpdateStatus(dir)).toBeNull();
    writeFileSync(join(dir, "status.json"), `{"v":1,"tick":1,"state":"idle","pad":"${"x".repeat(20_000)}"}`);
    expect(readUpdateStatus(dir)).toBeNull();
    rmSync(join(dir, "status.json"));
    expect(readUpdateStatus(dir)).toBeNull();
  });

  it("writes a request of one shape, whole, owner-only", () => {
    requestUpdate(dir, "update", NOW);
    // In a folder of its own, the one the host's path unit watches.
    const file = join(dir, "requests", "request.json");
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({ v: 1, action: "update", at: NOW, by: "dashboard" });
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(statSync(dir).mode & 0o777).toBe(0o700);
    expect(updateView(version, dir, NOW).requested).toBe(NOW);
    // A check does not take the place of an update the host has not read yet.
    requestUpdate(dir, "check", NOW + 1);
    expect(JSON.parse(readFileSync(file, "utf8"))).toMatchObject({ action: "update", at: NOW });
    rmSync(file);
    requestUpdate(dir, "check", NOW + 1);
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({ v: 1, action: "check", at: NOW + 1, by: "dashboard" });
  });

  it("keeps the nightly setting in the host's shape, on at 04:00 until set", () => {
    expect(readUpdateConfig(dir)).toEqual({ enabled: true, hour: 4 });
    expect(saveUpdateConfig(dir, { hour: 23 })).toEqual({ enabled: true, hour: 23 });
    expect(saveUpdateConfig(dir, { enabled: false })).toEqual({ enabled: false, hour: 23 });
    expect(JSON.parse(readFileSync(join(dir, "config.json"), "utf8"))).toEqual({ v: 1, enabled: false, hour: 23 });
    expect(() => saveUpdateConfig(dir, { hour: 24 })).toThrow("0 to 23");
    expect(() => saveUpdateConfig(dir, { hour: 3.5 })).toThrow("0 to 23");
    expect(() => saveUpdateConfig(dir, { enabled: "yes" })).toThrow("true or false");
    expect(readUpdateConfig(dir)).toEqual({ enabled: false, hour: 23 });
  });

  it("offers a newer commit only once its checks passed", () => {
    hostStatus({ available: { sha: NEW, count: 2, ci: "pending" } });
    expect(availableUpdate(version, readUpdateStatus(dir))).toBeNull();
    hostStatus({ available: { sha: NEW, count: 2, ci: "success" } });
    expect(availableUpdate(version, readUpdateStatus(dir))).toEqual({ sha: NEW, count: 2, held: [] });
    expect(availableUpdate({ ...version, sha: NEW }, readUpdateStatus(dir))).toBeNull();
  });

  it("knows a host with an updater, and one gone quiet", () => {
    expect(updateView(version, dir, NOW)).toMatchObject({ installed: false, running: false, status: null });
    hostStatus();
    expect(updateView(version, dir, NOW)).toMatchObject({ installed: true, running: true });
    expect(updateView(version, dir, NOW + UPDATER_STALE_MS)).toMatchObject({ installed: true, running: false });
  });

  it("tells the owner of an update once, and of the locked vault", () => {
    const updated = { last: { result: "updated", from: OLD, to: NEW, started: NOW / 1000 - 300, finished: NOW / 1000 - 30, error: null } };
    hostStatus(updated);
    const now = { ...version, sha: NEW, short: "2222222" };
    expect(updateNotice(version, readUpdateStatus(dir), dir, true, NOW)).toBeNull();
    expect(linesOf(updateNotice(now, readUpdateStatus(dir), dir, true, NOW)!)).toEqual(["KOS updated, vault locked", "Version: 2222222", "Unlock the vault #/secrets"]);
    expect(updateNotice(now, readUpdateStatus(dir), dir, true, NOW)).toBeNull();
    rmSync(join(dir, "announced"));
    expect(linesOf(updateNotice(now, readUpdateStatus(dir), dir, false, NOW)!)).toEqual(["KOS updated", "Version: 2222222", "Open updates #/settings/system/updates"]);
    rmSync(join(dir, "announced"));
    // Old news is not told at a later restart.
    expect(updateNotice(now, readUpdateStatus(dir), dir, true, NOW + 7 * 3_600_000)).toBeNull();
    hostStatus({ last: { ...updated.last, result: "failed" } });
    expect(updateNotice(now, readUpdateStatus(dir), dir, true, NOW)).toBeNull();
  });
});

describe("an update that failed", () => {
  const stopped = "not tried: 3 updates in a row failed while keeping the image before; Update now tries again (journalctl -u kos-update)";
  const failed = (error: string, to: string | null = NEW): void => hostStatus({ last: { result: "failed", from: OLD, to, started: 1, finished: 2, error } });

  it("is told once, in the host's words, and again only after something else happened", () => {
    failed("the updater stopped while keeping the image before (exit 1); see journalctl -u kos-update");
    expect(linesOf(failedNotice(readUpdateStatus(dir), dir)!)).toEqual(["Update failed", "Version: 2222222", "Stopped at: Keeping the image before", "Open updates #/settings/system/updates"]);
    expect(failedNotice(readUpdateStatus(dir), dir)).toBeNull();
    // The night it stops trying is another thing to hear, once, however many nights say it.
    failed(stopped);
    expect(linesOf(failedNotice(readUpdateStatus(dir), dir)!)).toEqual(["Update failed", "Version: 2222222", "Stopped at: Keeping the image before", "Failed: 3 in a row", "Open updates #/settings/system/updates"]);
    hostStatus({ tick: NOW / 1000 + 86_400, last: { result: "failed", from: OLD, to: NEW, started: 3, finished: 4, error: stopped } });
    expect(failedNotice(readUpdateStatus(dir), dir)).toBeNull();
    // An update in between, and the same failure is news again.
    hostStatus({ last: { result: "updated", from: OLD, to: NEW, started: 5, finished: 6, error: null } });
    expect(failedNotice(readUpdateStatus(dir), dir)).toBeNull();
    failed(stopped);
    expect(failedNotice(readUpdateStatus(dir), dir)).not.toBeNull();
  });

  it("says the step the updater's sentence names, and what runs, else its own words", () => {
    const says = (error: string): string[] => {
      failed(error);
      return linesOf(failedNotice(readUpdateStatus(dir), dir)!).slice(2, -1);
    };
    expect(says("the build of 4c1e9d2 failed; KOS runs as it was (journalctl -u kos-update)")).toEqual(["Stopped at: The build", `Running: ${OLD.slice(0, 7)}`]);
    expect(says("the new build does not start: kos-boot stopped or did not answer in a throwaway container; KOS runs as it was (journalctl -u kos-update)")).toEqual(["Stopped at: The start check", `Running: ${OLD.slice(0, 7)}`, "Error: Kos-boot stopped or did not answer in a throwaway container"]);
    expect(says("the new build could not be checked: a container named kos-boot that is not the updater's is in the way; KOS runs as it was (journalctl -u kos-update)")).toEqual([`Running: ${OLD.slice(0, 7)}`, "Error: The new build could not be checked: a container named kos-boot that is not the updater's is in the way"]);
    expect(says("something new")).toEqual(["Error: Something new"]);
  });

  it("says nothing of other results, a failure with no commit plainly, and forgets nothing on a status it cannot read", () => {
    hostStatus({ last: { result: "refused", from: OLD, to: NEW, started: 1, finished: 2, error: "the checks did not all pass" } });
    expect(failedNotice(readUpdateStatus(dir), dir)).toBeNull();
    failed("the updater stopped while reading the checkout (exit 1); see journalctl -u kos-update", null);
    expect(linesOf(failedNotice(readUpdateStatus(dir), dir)!)).toEqual(["Update failed", "Stopped at: Reading the checkout", "Open updates #/settings/system/updates"]);
    expect(failedNotice(null, dir)).toBeNull();
    expect(failedNotice(readUpdateStatus(dir), dir)).toBeNull();
  });
});

describe("an update that waits for the owner's hand", () => {
  it("is told once a commit, with the files it changes", () => {
    hostStatus({ available: { sha: NEW, count: 2, ci: "success", held: ["docker-compose.yml", "docker/brö\nwser", "scripts/vm/update.sh", "kos.pass (a symlink)"] } });
    expect(readUpdateStatus(dir)?.available?.held).toEqual(["docker-compose.yml", "(a file with an unusual name)", "scripts/vm/update.sh", "kos.pass (a symlink)"]);
    expect(linesOf(heldNotice(readUpdateStatus(dir), dir)!)).toEqual(["Update needs you", "Version: 2222222", "Changes: docker-compose.yml, (a file with an unusual name), scripts/vm/update.sh and 1 more", "Open the steps #/settings/system/updates"]);
    expect(heldNotice(readUpdateStatus(dir), dir)).toBeNull();
  });

  it("is told when the host refused the Compose project, and not for a commit whose checks did not pass", () => {
    hostStatus({ available: { sha: NEW, count: 2, ci: "pending", held: ["Dockerfile"] } });
    expect(heldNotice(readUpdateStatus(dir), dir)).toBeNull();
    hostStatus({ last: { result: "held", from: OLD, to: NEW, started: 1, finished: 2, error: "needs a hand update: its Compose project asks for more than KOS's (kos: privileged)" } });
    expect(linesOf(heldNotice(readUpdateStatus(dir), dir)!)).toEqual(["Update needs you", "Version: 2222222", "Reason: Its Compose project asks for more than KOS's (kos: privileged)", "Open the steps #/settings/system/updates"]);
  });
});

describe("/api/update", () => {
  const call = (method: string, path: string, body?: unknown) => updateRoutes(version, dir, () => NOW).handle({ method, path, ...(body ? { body } : {}) });

  it("answers the version, and refuses Update now where no updater is", () => {
    expect(call("GET", "/api/update")).toMatchObject({ status: 200, body: { version, installed: false } });
    expect(call("POST", "/api/update/now")).toMatchObject({ status: 409 });
    expect(call("POST", "/api/update/check")).toMatchObject({ status: 409 });
    expect(existsSync(join(dir, "requests", "request.json"))).toBe(false);
  });

  it("asks for no update while the host takes none, and still for a look", () => {
    hostStatus({ nextAsk: NOW / 1000 + 90 });
    expect(call("POST", "/api/update/now")).toEqual({ status: 429, body: { error: "asked for too often in the last hour; again in 2 min" } });
    expect(existsSync(join(dir, "requests", "request.json"))).toBe(false);
    expect(call("POST", "/api/update/check")).toMatchObject({ status: 200, body: { requested: NOW } });
    rmSync(join(dir, "requests", "request.json"));
    hostStatus({ nextAsk: NOW / 1000 - 1, nextCheck: NOW / 1000 + 600 });
    expect(call("POST", "/api/update/check")).toMatchObject({ status: 429 });
    expect(existsSync(join(dir, "requests", "request.json"))).toBe(false);
    expect(call("POST", "/api/update/now")).toMatchObject({ status: 200, body: { requested: NOW } });
  });

  it("asks the host to update, and keeps the nightly setting", () => {
    hostStatus();
    expect(call("POST", "/api/update/now")).toMatchObject({ status: 200, body: { requested: NOW } });
    expect(call("POST", "/api/update/config", { hour: 2 })).toMatchObject({ status: 200, body: { config: { enabled: true, hour: 2 } } });
    expect(call("POST", "/api/update/config", { hour: "2; reboot" })).toMatchObject({ status: 400 });
    expect(call("GET", "/api/elsewhere")).toBeUndefined();
  });
});

describe("/api/status's version", () => {
  const stub: Inference = {
    async generate() {
      return { content: [{ type: "text", text: "hi" }], stopReason: "end_turn", usage: { inputTokens: 0, outputTokens: 0 }, model: "stub" };
    },
  };
  let root: string;
  let kernel: Kernel;

  beforeEach(async () => {
    root = mkdtempSync(join(tmpdir(), "kos-update-ws-"));
    kernel = await Kernel.boot({ rootDir: root, secrets: new SecretsRegistry(), inference: stub, chrome: { exists: () => false } });
  });

  afterEach(() => {
    kernel.close();
    rmSync(root, { recursive: true, force: true });
  });

  it("carries the commit and a newer one waiting, and nothing when none is known", async () => {
    const withUpdate = { ...version, available: { sha: NEW, count: 2, held: [] } };
    expect((await handleApiRequest(kernel, { method: "GET", path: "/api/status" }, { version: () => withUpdate })).body).toMatchObject({ version: withUpdate });
    expect((await handleApiRequest(kernel, { method: "GET", path: "/api/status" }, { version: () => null })).body).not.toHaveProperty("version");
  });
});
