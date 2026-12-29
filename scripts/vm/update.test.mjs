// When scripts/vm/update.sh updates and what it refuses: requests and the night, GitHub's checks, the checkout, the Compose
// project, its own files. What it does with the image is updateimages.test.mjs.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { GOOD_COMPOSE, NEW, OLD, REPO, STORES, STUBS, TOKEN, busy, calls, checks, config, fakeMachine, fullRun, head, hostState, idle, modeOf, passed, put, request, requestAgain, requestCheck, requestFile, root, runnable, status, store, stub, stubDir, tagged, thisHour, tick, updateDir } from "./updatetest.mjs";

describe.skipIf(!runnable)("scripts/vm/update.sh", { timeout: 60_000 }, () => {
  fakeMachine();

  it.each(STORES)("updates on a request once the checks passed and KOS is idle, and keeps the image before (%s image store)", (kind) => {
    store(kind);
    passed(NEW);
    idle();
    request();
    const { code, out } = tick();
    expect(code, out).toBe(0);
    expect(head()).toBe(NEW);
    expect(calls()).toMatch(/kosc build[\s\S]*kosc up -d --no-build/);
    // The image before is tagged before the build moves kos:local: the containerd store keeps no untagged image.
    expect(calls()).toMatch(/docker tag kos:local kos:before-build\n[\s\S]*kosc build/);
    expect(tagged("previous")).toBe("sha256:image-of-old");
    expect(tagged("local")).toBe(`sha256:image-of-${NEW}`);
    expect(tagged("before-build")).toBeNull();
    expect(readFileSync(stub("running-image"), "utf8").trim()).toBe(`sha256:image-of-${NEW}`);
    expect(readFileSync(join(root, "srv/kos/.built-commit"), "utf8").trim()).toBe(NEW);
    expect(existsSync(requestFile())).toBe(false);
    // Between the build and the restart the image is started in a throwaway container, removed by name before and after.
    expect(calls()).toMatch(/kosc build\n[\s\S]*docker inspect --type container [^\n]*kos\.boot-check[^\n]* kos-boot-check\ndocker run -d --pull never --name kos-boot-check --label kos\.boot-check=1 --network none --restart no [^\n]* -e KOS_DASHBOARD_TOKEN kos:local\n[\s\S]*docker exec kos-boot-check node -e [^\n]*\/api\/health[\s\S]*docker rm -f -v kos-boot-check\n[\s\S]*kosc up -d --no-build/);
    // Nothing was there to remove first: one removal, after.
    expect(calls().match(/^docker rm /gm)).toHaveLength(1);
    // No port, no volume, nothing of the host's; a token of its own, in no command line.
    const run = calls().split("\n").find((l) => l.startsWith("docker run "));
    expect(run).not.toMatch(/ (-p|--publish|-P|-v|--volume|--mount|--env-file|--privileged|--network host)\b/);
    expect(run).toContain("--cap-drop ALL --security-opt no-new-privileges:true");
    // Read-only but for memory, a small log, and the first to go when memory runs out (KOS is 300, its browser 500).
    for (const flag of ["--read-only", "--log-driver local --log-opt max-size=1m", "--oom-score-adj 800", "--tmpfs /home/kos:size=256m,mode=0700,uid=10001,gid=10001", "--memory 2g"]) expect(run).toContain(flag);
    // The probe is bounded: a server that accepts and never answers is cut off.
    expect(calls()).toMatch(/docker exec kos-boot-check node -e [^\n]*AbortSignal\.timeout\(5000\)/);
    const bootToken = readFileSync(stub("boot-token"), "utf8").trim();
    expect(bootToken).toMatch(/^[0-9a-f]{64}$/);
    expect(bootToken).not.toBe(TOKEN);
    expect(calls()).not.toContain(bootToken);
    expect(existsSync(stub("boot-image"))).toBe(false);
    // Only that container is ever removed, and no image by anything but KOS's own names.
    expect(calls().split("\n").filter((l) => /^docker (rm|stop|kill|container|system|volume|network) /.test(l)).every((l) => l === "docker rm -f -v kos-boot-check")).toBe(true);
    // Said before the restart, so the KOS that starts reads that it was updated.
    expect(JSON.parse(readFileSync(stub("status-at-up"), "utf8")).last).toMatchObject({ result: "updated", to: NEW });
    const s = status();
    expect(s).toMatchObject({ v: 1, state: "idle", enabled: false, hour: 4, tz: "UTC", branch: "main", available: null, requested: null });
    expect(s.last).toMatchObject({ result: "updated", from: OLD, to: NEW, error: null });
    expect(out).toContain("update asked for by dashboard");
    // KOS is asked in its own container, with the token already there: none is on a command line, or sent to a port of the machine's.
    expect(calls()).not.toContain(TOKEN);
    expect(calls()).not.toMatch(/^curl [^\n]*(Authorization: Bearer|-K)/m);
    // KOS's home is read and written as KOS.
    expect(calls()).toMatch(/setpriv --reuid=10001 --regid=10001 --clear-groups --inh-caps=-all --bounding-set=-all --no-new-privs --reset-env -- .*head -c 1025 -- .*requests\/request\.json/);
    // What KOS wrote is parsed as KOS too.
    expect(calls()).toMatch(/setpriv .* -- (timeout 10 )?env HOME=\/nonexistent jq -er --argjson now/);

    const again = tick();
    expect(again.code, again.out).toBe(0);
    expect(calls().match(/kosc build/g)).toHaveLength(1);
  });

  it("updates at the nightly hour without a request, once a night", () => {
    config({ v: 1, enabled: true, hour: thisHour() });
    passed(NEW);
    idle();
    expect(tick().code).toBe(0);
    expect(head()).toBe(NEW);
    expect(status().last.result).toBe("updated");
    // A newer commit the same night waits for the next one.
    put("remote", "3333333333333333333333333333333333333333\n");
    passed("3333333333333333333333333333333333333333");
    tick();
    expect(head()).toBe(NEW);
  });

  it("does not update at the hour when the nightly update is off, and says what is available", () => {
    config({ v: 1, enabled: false, hour: thisHour() });
    passed(NEW);
    idle();
    expect(tick().code).toBe(0);
    expect(head()).toBe(OLD);
    expect(calls()).not.toContain("kosc");
    expect(status().available).toEqual({ sha: NEW, count: 3, ci: "success", held: [] });
  });

  it.each([
    ["a failed check", () => checks(NEW, [["completed", "success"], ["completed", "failure"]]), "refused", "did not all pass"],
    ["a cancelled check", () => checks(NEW, [["completed", "cancelled"]]), "refused", "did not all pass"],
    ["a check still running", () => checks(NEW, [["completed", "success"], ["in_progress", null]]), "waiting", "still running"],
    ["no checks yet", () => checks(NEW, []), "waiting", "no checks have run"],
    ["GitHub's rate limit", () => checks(NEW, [], 403), "waiting", "rate limited"],
  ])("never moves the checkout on %s", (_what, arrange, outcome, words) => {
    arrange();
    idle();
    request();
    const { code, out } = tick();
    expect(code, out).toBe(0);
    expect(head()).toBe(OLD);
    expect(calls()).not.toMatch(/git -C \S+ merge |kosc/);
    const s = status();
    if (outcome === "waiting") {
      expect(s.state).toBe("waiting");
      expect(s.detail).toContain(words);
      expect(s.requested).not.toBeNull();
    } else {
      expect(s.last).toMatchObject({ result: "refused", to: NEW });
      expect(s.last.error).toContain(words);
      expect(s.requested).toBeNull();
    }
  });

  it("asks GitHub again only after a while when the checks were pending", () => {
    checks(NEW, [["queued", null]]);
    idle();
    request();
    tick();
    passed(NEW);
    tick();
    expect(head()).toBe(OLD);
    // The runs and the suites, once.
    expect(calls().match(/curl .*api\.github\.com/g)).toHaveLength(2);
  });

  it.each([
    ["dirty", "dirty", "has local changes"],
    ["detached", "detached", "detached HEAD"],
    ["diverged", "diverged", "not ahead of"],
  ])("refuses a %s checkout", (_what, file, words) => {
    put(file, "");
    passed(NEW);
    idle();
    request();
    const { code, out } = tick();
    expect(code, out).toBe(0);
    expect(head()).toBe(OLD);
    expect(calls()).not.toContain("kosc");
    expect(status().last.result).toBe("refused");
    expect(status().last.error).toContain(words);
  });

  it("refuses an origin that is not GitHub", () => {
    put("origin", "https://example.com/someone/kos.git");
    passed(NEW);
    request();
    tick();
    expect(status().last.error).toContain("not a GitHub https URL");
  });

  it("writes what git merges as a clone would, and keeps its own files private, under any umask", () => {
    for (const [i, umask] of ["077", "022"].entries()) {
      put("head", `${OLD}\n`);
      rmSync(join(root, "srv/kos/src/merged-dir"), { recursive: true, force: true });
      passed(NEW);
      idle();
      request({ v: 1, action: "update", at: Date.now() + i, by: "dashboard" });
      const { code, out } = tick("tick", {}, umask);
      expect(code, out).toBe(0);
      expect(head()).toBe(NEW);
      // The checkout: an image build copies these modes, and KOS runs as another uid.
      expect(modeOf("srv/kos/src/merged-dir")).toBe("755");
      expect(modeOf("srv/kos/src/merged-dir/file")).toBe("644");
      // Root's own state and, below, its seals; and the status, KOS's own.
      for (const file of ["var/lib/kos-update/state", "srv/kos/home/.kos/update/status.json"]) expect(modeOf(file), file).toBe("600");
    }
    expect(tick("seal", {}, "022").code).toBe(0);
    for (const file of ["srv/kos/deploy/config.json", "srv/kos/deploy/git.seal"]) expect(modeOf(file), file).toBe("600");
  });

  it.each([
    ["another key", { v: 1, action: "update", at: Date.now(), ref: "evil" }],
    ["another action", { v: 1, action: "run", at: Date.now() }],
    ["a day-old request", { v: 1, action: "update", at: Date.now() - 2 * 86_400_000 }],
    ["a name with markup", { v: 1, action: "update", at: Date.now(), by: "<b>x</b>" }],
    ["not JSON", "update please"],
    ["too long", JSON.stringify({ v: 1, action: "update", at: Date.now(), by: "x" }) + " ".repeat(2000)],
  ])("refuses and removes a request with %s", (_what, body) => {
    passed(NEW);
    idle();
    request(body);
    const { code, out } = tick();
    expect(code, out).toBe(0);
    expect(out).toContain("refused an update request");
    expect(existsSync(requestFile())).toBe(false);
    expect(head()).toBe(OLD);
  });

  it("turns the night off on a config file that is not KOS's", () => {
    config({ v: 1, enabled: true, hour: thisHour(), command: "rm -rf /" });
    passed(NEW);
    idle();
    tick();
    expect(head()).toBe(OLD);
    expect(status()).toMatchObject({ enabled: false });
    expect(status().problem).toContain("not one KOS writes");
  });

  it("defaults to on at 04:00 without a config file", () => {
    rmSync(join(updateDir(), "config.json"));
    tick();
    expect(status()).toMatchObject({ enabled: true, hour: 4, problem: null });
  });

  it("runs one at a time", () => {
    put("locked", "");
    request();
    const held = tick();
    expect(held.code, held.out).toBe(0);
    expect(calls()).not.toMatch(/^git /m);
    expect(existsSync(requestFile())).toBe(true);

    rmSync(stub("locked"));
    passed(NEW);
    idle();
    const took = tick();
    expect(took.code, took.out).toBe(0);
    expect(head()).toBe(NEW);
  });

  it.each([
    ["the Compose file", "docker-compose.yml"],
    ["an image", "docker/browser/Dockerfile"],
    ["the main image", "Dockerfile"],
    ["the build context's ignore list", ".dockerignore"],
    ["the updater", "scripts/vm/update.sh"],
    ["a workflow", ".github/workflows/ci.yml"],
    ["what CI leaves out", "scripts/ci/plan.mjs"],
  ])("never takes a change to %s unattended, and says so", (_what, file) => {
    put("changed", `packages/ui/src/App.tsx\n${file}\n`);
    passed(NEW);
    idle();
    request();
    tick();
    expect(head()).toBe(OLD);
    expect(calls()).not.toContain("kosc");
    expect(status().last).toMatchObject({ result: "held", to: NEW });
    expect(status().last.error).toBe(`needs a hand update: it changes ${file}`);
    // Settings says it before anything is asked, too.
    expect(status().available.held).toEqual([file]);
  });

  it.each([
    ["an override beside the Compose file", "docker-compose.override.yml"],
    ["a Compose file anywhere", "deploy/extra/compose.yaml"],
    ["a non-ASCII held path", "packages/ünïcode/Dockerfile.dev"],
    ["a name with a newline in it", "docker/a\nb", "docker/a?b"],
  ])("holds %s", (_what, file, shown = file) => {
    put("raw", `:100644 100644 0000000 0000000 M\0packages/ui/src/App.tsx\0:000000 100644 0000000 0000000 A\0${file}\0`);
    passed(NEW);
    idle();
    request();
    tick();
    expect(head()).toBe(OLD);
    expect(calls()).not.toContain("kosc build");
    // Control characters of a name never reach the journal or the status.
    expect(status().available.held).toEqual([shown]);
    expect(status().last.result).toBe("held");
  });

  it("holds the update when git cannot list the changes", () => {
    put("diff-fails", "");
    passed(NEW);
    idle();
    request();
    tick();
    expect(head()).toBe(OLD);
    expect(status().last).toMatchObject({ result: "held", error: "needs a hand update: it changes (git could not list the changes)" });
  });

  it("refuses a checkout whose git config includes another file", () => {
    for (const include of ["[include]\n\tpath = /tmp/x\n", '[includeIf "gitdir:/srv/"]\n\tpath = /tmp/x\n']) {
      writeFileSync(join(root, "srv/kos/src/.git/config"), `[core]\n\trepositoryformatversion = 0\n${include}`);
      expect(tick("seal").code).toBe(1);
      request({ v: 1, action: "update", at: Date.now() + Math.random(), by: "dashboard" });
      tick();
      expect(calls()).not.toMatch(/^git /m);
      expect(status().last.error).toContain("includes another file");
    }
  });

  it("reads every page of the checks, and fails on any of them", () => {
    const runs = (n, conclusion = "success") => Array.from({ length: n }, (_, i) => ({ name: `job${i}`, status: "completed", conclusion }));
    mkdirSync(stub("ci"), { recursive: true });
    put(`ci/${NEW}.check-runs`, JSON.stringify({ total_count: 150, check_runs: runs(100) }));
    put(`ci/${NEW}.check-runs.2`, JSON.stringify({ total_count: 150, check_runs: [...runs(49), ...runs(1, "failure")] }));
    put(`ci/${NEW}.check-suites`, JSON.stringify({ total_count: 1, check_suites: [{ status: "completed", conclusion: "success", latest_check_runs_count: 150 }] }));
    idle();
    request();
    tick();
    expect(readFileSync(stub("github"), "utf8")).toContain("check-runs?per_page=100&page=2");
    expect(head()).toBe(OLD);
    expect(status().last.error).toContain("did not all pass");
  });

  it("waits when GitHub lists fewer check runs or suites than it counts", () => {
    for (const kind of ["check-runs", "check-suites"]) {
      passed(NEW);
      idle();
      const list = JSON.parse(readFileSync(stub(`ci/${NEW}.${kind}`), "utf8"));
      const key = kind.replace("-", "_");
      // One of 1200: past the pages that are read, and the rest unseen.
      put(`ci/${NEW}.${kind}`, JSON.stringify({ total_count: 1200, [key]: list[key].slice(0, 1) }));
      requestAgain();
      tick();
      expect(head(), kind).toBe(OLD);
      expect(status().detail, kind).toContain("GitHub did not say");
      writeFileSync(join(root, "var/lib/kos-update/state"), "");
    }
  });

  describe("a job the run left out", () => {
    const skipped = ["completed", "skipped", "device-ios"];
    const passedCheck = ["completed", "success", "check"];
    const ask = (runs, suites) => {
      checks(NEW, runs, 200, suites);
      idle();
      request();
      tick();
    };

    it("is taken when Actions' own `check` passed on the commit", () => {
      ask([["completed", "success", "unit (1)"], skipped, passedCheck]);
      expect(head()).toBe(NEW);
    });

    it.each([
      ["there is no `check`", [["completed", "success", "plan"], skipped]],
      ["every job was skipped and there is no `check`", [skipped, ["completed", "skipped", "unit"]]],
      ["`check` itself was skipped", [skipped, ["completed", "skipped", "check"]]],
      ["`check` failed", [skipped, ["completed", "failure", "check"]]],
      ["`check` ran twice and failed once", [skipped, passedCheck, ["completed", "failure", "check"]]],
      ["`check` is another App's", [skipped, ["completed", "success", "check", 7]]],
      ["another App's run was skipped", [["completed", "skipped", "scan", 7], passedCheck]],
      ["another job failed", [skipped, passedCheck, ["completed", "failure"]]],
      ["another job was cancelled", [skipped, passedCheck, ["completed", "cancelled"]]],
      ["another job timed out", [skipped, passedCheck, ["completed", "timed_out"]]],
    ])("is refused when %s", (_, runs) => {
      ask(runs);
      expect(head()).toBe(OLD);
      expect(status().last.error).toContain("did not all pass");
    });

    describe("in a run that skipped every job", () => {
      const suites = [["completed", "success"], ["completed", "skipped"]];

      it("is taken when `check` passed on the commit, and the newest full run too", () => {
        ask([passedCheck, ["completed", "skipped", "some"]], suites);
        expect(head()).toBe(NEW);
      });

      it.each([
        ["there is no `check`", [["completed", "success", "plan"], ["completed", "skipped", "some"]], suites],
        ["`check` itself was skipped", [["completed", "skipped", "check"]], suites],
        ["`check` was skipped in it, and passed in another run", [passedCheck, ["completed", "skipped", "check"]], suites],
        ["`check` failed", [["completed", "failure", "check"], ["completed", "skipped", "some"]], suites],
        ["`check` is another App's", [["completed", "success", "check", 7]], suites],
        ["the suite is another App's", [passedCheck], [["completed", "success"], ["completed", "skipped", 7]]],
      ])("is refused when %s", (_, runs, on) => {
        ask(runs, on);
        expect(head()).toBe(OLD);
        expect(status().last.error).toContain("did not all pass");
      });

      it("is refused after a full run that failed, though no check run says skipped", () => {
        fullRun("failure");
        ask([passedCheck], suites);
        expect(head()).toBe(OLD);
        expect(status().last.error).toContain("the last full run of CI on main did not pass, and 2222222 rests on it");
      });
    });

    it.each([
      ["has not begun", [["completed", "success", "plan"], skipped]],
      ["is running", [skipped, ["in_progress", null, "check"]]],
      ["runs again", [skipped, passedCheck, ["queued", null, "check"]]],
    ])("waits while `check` %s", (_, runs) => {
      ask(runs, [["in_progress", null]]);
      expect(head()).toBe(OLD);
      expect(status().requested).not.toBeNull();
      expect(status().detail).toContain("still running");
    });
  });

  describe("the newest full run of CI", () => {
    const skipping = [["completed", "skipped", "device-ios"], ["completed", "success", "check"]];
    const ask = (runs) => {
      checks(NEW, runs);
      idle();
      request();
      tick();
    };

    it.each(["failure", "cancelled", "timed_out"])("refuses a commit that left a job out when it ended in %s", (conclusion) => {
      fullRun(conclusion);
      ask(skipping);
      expect(head()).toBe(OLD);
      expect(status().last.error).toContain("the last full run of CI on main did not pass, and 2222222 rests on it");
    });

    it("does not matter to a commit that ran every job", () => {
      fullRun("failure");
      ask([["completed", "success", "check"]]);
      expect(head()).toBe(NEW);
    });

    it("is the later of the night's and the one by hand", () => {
      fullRun("failure", "schedule", "2026-12-20T06:17:00Z");
      fullRun("success", "workflow_dispatch", "2026-12-20T09:00:00Z");
      ask(skipping);
      expect(head()).toBe(NEW);
    });

    it("is waited for when GitHub does not say", () => {
      mkdirSync(stub("ci"), { recursive: true });
      put("ci/full.code", "403");
      ask(skipping);
      expect(head()).toBe(OLD);
      expect(status().detail).toContain("GitHub did not say");
    });
  });

  /** Puts times the updater keeps this many seconds back. */
  const ago = (times) => {
    const path = join(root, "var/lib/kos-update/state");
    let kept = readFileSync(path, "utf8");
    for (const [name, seconds] of Object.entries(times)) kept = kept.replace(new RegExp(`^${name}=.*$`, "m"), `${name}=${Math.floor(Date.now() / 1000) - seconds}`);
    writeFileSync(path, kept);
  };
  /** As if the updater's last question to GitHub was a minute ago. */
  const aMinuteOn = () => ago({ ci_at: 60 });

  it("asks GitHub again before it takes a commit that had passed, and sees a run that failed since", () => {
    passed(NEW);
    idle();
    tick();
    expect(status().available).toMatchObject({ sha: NEW, ci: "success" });
    checks(NEW, [["completed", "success"], ["completed", "failure"]]);
    aMinuteOn();
    request();
    tick();
    expect(head()).toBe(OLD);
    expect(status().last.error).toContain("did not all pass");
  });

  it("sees at the hourly look that a commit which had passed has failed since", () => {
    passed(NEW);
    idle();
    tick();
    checks(NEW, [["completed", "success"], ["completed", "failure"]]);
    ago({ ci_at: 3700, checked_at: 3700 });
    tick();
    expect(status().available).toMatchObject({ sha: NEW, ci: "failure" });
  });

  it("says of the commit's checks what it refused the commit for", () => {
    passed(NEW);
    idle();
    tick();
    // The look before the update takes the success of a minute ago; the update asks again.
    checks(NEW, [["completed", "success"], ["completed", "failure"]]);
    aMinuteOn();
    request();
    tick();
    expect(status().last.result).toBe("refused");
    expect(status().available).toMatchObject({ sha: NEW, ci: "failure" });
  });

  describe("Check now", () => {
    const fetches = () => calls().match(/^git .* fetch /gm)?.length ?? 0;

    it("looks at once, and only looks", () => {
      put("remote", `${OLD}\n`);
      idle();
      tick();
      expect(status()).toMatchObject({ available: null, checkProblem: null });
      expect(status().checkedAt).not.toBeNull();
      put("remote", `${NEW}\n`);
      passed(NEW);
      tick();
      expect(status().available).toBeNull();
      requestCheck();
      const { code, out } = tick();
      expect(code, out).toBe(0);
      expect(existsSync(requestFile())).toBe(false);
      expect(status()).toMatchObject({ state: "idle", requested: null, last: null, available: { sha: NEW, ci: "success", held: [] } });
      expect(head()).toBe(OLD);
      expect(calls()).not.toMatch(/git -C \S+ merge |kosc|docker (run|tag|image rm)/);
      // Nor does a later tick take it for an update.
      tick();
      expect(head()).toBe(OLD);
    });

    it("looks while an update is held, and finds nothing held once it was applied by hand", () => {
      put("changed", "Dockerfile\n");
      passed(NEW);
      idle();
      request();
      tick();
      expect(status().available.held).toEqual(["Dockerfile"]);
      requestCheck();
      tick();
      expect(status().available.held).toEqual(["Dockerfile"]);
      expect(calls()).not.toContain("kosc");
      put("head", `${NEW}\n`);
      put("running-rev", `${NEW}\n`);
      requestCheck();
      tick();
      expect(status().available).toBeNull();
    });

    it.each([
      ["the checkout cannot be updated", "detached", "/srv/kos/src is pinned to a tag or commit"],
      ["GitHub is not reached", "offline", "GitHub could not be reached"],
    ])("says why it saw nothing when %s, until a look does", (_what, file, words) => {
      passed(NEW);
      idle();
      put(file, "");
      requestCheck();
      tick();
      expect(status().checkProblem).toContain(words);
      expect(status().checkedAt).toBeNull();
      rmSync(stub(file));
      tick();
      expect(status()).toMatchObject({ checkProblem: null, available: { sha: NEW } });
    });

    it("says that the look failed though the nightly setting is wrong too, and that an update's own look did", () => {
      config({ v: 1, enabled: true, hour: 4, command: "x" });
      put("detached", "");
      request();
      tick();
      expect(status().problem).toContain("not one KOS writes");
      expect(status().checkProblem).toContain("pinned to a tag or commit");
    });

    it("says so by itself once the checkout is not as sealed", () => {
      put("remote", `${OLD}\n`);
      idle();
      tick();
      expect(status().checkProblem).toBeNull();
      writeFileSync(join(root, "srv/kos/src/.git/config"), "[core]\n\tfsmonitor = x\n");
      tick();
      expect(status().checkProblem).toContain("changed since setup.sh sealed them");
    });

    it.each([
      ["running", () => checks(NEW, [["in_progress", null]]), "pending"],
      ["not begun", () => checks(NEW, []), "none"],
      ["not told", () => checks(NEW, [], 403), "unreachable"],
    ])("is not needed while the commit's checks are %s: asked again after five minutes, until they end", (_what, arrange, ci) => {
      arrange();
      idle();
      tick();
      expect(status().available.ci).toBe(ci);
      tick();
      expect(fetches()).toBe(1);
      passed(NEW);
      ago({ ci_at: 301 });
      tick();
      expect(status().available.ci).toBe("success");
      ago({ ci_at: 301 });
      tick();
      expect(fetches()).toBe(2);
    });

    it("is not needed after an update by hand: the next tick looks again, once", () => {
      put("changed", "Dockerfile\n");
      passed(NEW);
      idle();
      tick();
      expect(status().available.held).toEqual(["Dockerfile"]);
      tick();
      expect(fetches()).toBe(1);
      // The checkout first, then KOS on the image built from it.
      put("head", `${NEW}\n`);
      tick();
      expect(fetches()).toBe(2);
      put("running-rev", `${NEW}\n`);
      tick();
      expect(fetches()).toBe(3);
      expect(status().available).toBeNull();
      tick();
      expect(fetches()).toBe(3);
    });
  });

  it("takes twelve Check now requests an hour, and an update all the same", () => {
    idle();
    put("remote", `${OLD}\n`);
    tick();
    const now = Math.floor(Date.now() / 1000);
    const path = join(root, "var/lib/kos-update/state");
    writeFileSync(path, `${readFileSync(path, "utf8")}taken_check=${Array.from({ length: 11 }, (_, i) => now - 3000 + i).join(" ")}\n`);
    requestCheck();
    expect(tick().out).toContain("check asked for by dashboard");
    expect(status().nextCheck).toBe(now + 600);
    put("remote", `${NEW}\n`);
    passed(NEW);
    requestCheck();
    expect(tick().out).toContain("refused a request to check by dashboard");
    expect(existsSync(requestFile())).toBe(false);
    expect(status()).toMatchObject({ available: null, nextAsk: null });
    requestAgain();
    tick();
    expect(head()).toBe(NEW);
  });

  it("takes six Update now requests an hour, says when the next is taken, and looks all the same", () => {
    checks(NEW, [["completed", "failure"]]);
    idle();
    for (let i = 0; i < 6; i++) {
      expect(i === 0 ? null : status().nextAsk).toBeNull();
      requestAgain();
      expect(tick().out).toContain("update asked for by dashboard");
    }
    const { nextAsk } = status();
    expect(nextAsk).toBeGreaterThan(Date.now() / 1000 + 3500);
    passed(NEW);
    ago({ ci_at: 3700 });
    requestAgain();
    const seventh = tick();
    expect(seventh.out).toContain("refused a request to update by dashboard: too many were taken in the last hour");
    expect(existsSync(requestFile())).toBe(false);
    expect(head()).toBe(OLD);
    requestCheck();
    tick();
    expect(status().available).toMatchObject({ sha: NEW, ci: "success" });
    // An hour after the first of them, another is taken.
    const path = join(root, "var/lib/kos-update/state");
    writeFileSync(path, readFileSync(path, "utf8").replace(/^taken_update=\d+/m, `taken_update=${Math.floor(Date.now() / 1000) - 3601}`));
    requestAgain();
    tick();
    expect(head()).toBe(NEW);
  });

  it("asks GitHub once a tick, and for the finished full runs of its own branch", () => {
    checks(NEW, [["completed", "skipped", "device-ios"], ["completed", "success", "check"]]);
    idle();
    request();
    tick();
    expect(head()).toBe(NEW);
    const asked = readFileSync(stub("github"), "utf8").trim().split("\n").map((url) => url.replace(/^.*\/kos-agent\//, ""));
    const full = (event) => `actions/workflows/ci.yml/runs?branch=main&event=${event}&status=completed&per_page=1`;
    expect(asked).toEqual([`commits/${NEW}/check-suites?per_page=100&page=1`, `commits/${NEW}/check-runs?per_page=100&page=1`, full("schedule"), full("workflow_dispatch")]);
  });

  it("does not build a commit it moved to before, once a run on it failed", () => {
    put("head", NEW);
    checks(NEW, [["completed", "success"], ["completed", "failure"]]);
    idle();
    request();
    tick();
    expect(calls()).not.toContain("kosc build");
    expect(status().last.error).toContain("did not all pass");
  });

  it("reads the suites before the check runs, so runs of a suite that ended are all there", () => {
    passed(NEW);
    idle();
    request();
    tick();
    const asked = readFileSync(stub("github"), "utf8");
    expect(asked.indexOf("/check-suites?")).toBeGreaterThan(-1);
    expect(asked.indexOf("/check-suites?")).toBeLessThan(asked.indexOf("/check-runs?"));
  });

  it("leaves out a check suite of an App that ran nothing", () => {
    checks(NEW, [["completed", "success"]]);
    put(`ci/${NEW}.check-suites`, JSON.stringify({ total_count: 2, check_suites: [{ status: "completed", conclusion: "success", latest_check_runs_count: 1 }, { status: "queued", conclusion: null, latest_check_runs_count: 0 }] }));
    idle();
    request();
    tick();
    expect(head()).toBe(NEW);
  });

  it("does not fetch or build without room, and says how much", () => {
    passed(NEW);
    idle();
    request();
    tick("tick", { KOS_UPDATE_MIN_FREE_KB: String(1024 ** 4) });
    expect(calls()).not.toMatch(/^git .*fetch/m);
    expect(calls()).not.toContain("kosc build");
    expect(status().last.error).toMatch(/^only \d+ GB free under \/srv\/kos; an update needs 1048576 GB$/);
  });

  it("ends the update and says the step when it is killed, and leaves the hold for the next one", () => {
    put("build-killed", "");
    passed(NEW);
    idle();
    request();
    const killed = tick();
    expect(killed.code, killed.out).toBe(143);
    expect(status()).toMatchObject({ state: "idle" });
    expect(status().last).toMatchObject({ result: "failed", to: NEW, error: "the updater stopped while building (exit 143); see journalctl -u kos-update" });
    expect(tagged("before-build")).toBe("sha256:image-of-old");
    expect(calls()).not.toContain("kosc up");

    rmSync(stub("build-killed"));
    request({ v: 1, action: "update", at: Date.now() + 1, by: "dashboard" });
    const next = tick();
    expect(next.code, next.out).toBe(0);
    expect(status().last).toMatchObject({ result: "updated", to: NEW });
    expect(tagged("previous")).toBe("sha256:image-of-old");
  });

  it("seals one at a time with a tick", () => {
    put("locked", "");
    const sealed = tick("seal");
    expect(sealed.code, sealed.out).toBe(1);
    expect(sealed.out).toContain("an update is running; seal again once it ended");
    rmSync(stub("locked"));
    expect(tick("seal").code).toBe(0);
    expect(calls()).toMatch(/^flock -w 120 9$/m);
  });

  it("says where it stopped when a step fails unforeseen, and does not build again every five minutes", () => {
    config({ v: 1, enabled: true, hour: thisHour() });
    put("tag-fails", "");
    passed(NEW);
    idle();
    const first = tick();
    expect(first.code, first.out).toBe(1);
    expect(first.out).toContain("the image store is not answering");
    expect(status()).toMatchObject({ state: "idle", detail: null });
    expect(status().last).toMatchObject({ result: "failed", to: NEW, error: "the updater stopped while keeping the image before (exit 1); see journalctl -u kos-update" });
    expect(readFileSync(stub("running-image"), "utf8").trim()).toBe("sha256:image-of-old");
    // The next tick of the same night: nothing tagged, nothing built.
    const tags = calls().match(/^docker tag /gm).length;
    const next = tick();
    expect(next.code, next.out).toBe(0);
    expect(calls().match(/^docker tag /gm)).toHaveLength(tags);
    expect(calls()).not.toContain("kosc build");
    expect(status().last.result).toBe("failed");
  });

  it("stops trying at night after three failures at the same step, says so, and tries again when asked", () => {
    put("tag-fails", "");
    passed(NEW);
    idle();
    for (let i = 0; i < 3; i++) {
      request({ v: 1, action: "update", at: Date.now() + i, by: "dashboard" });
      expect(tick().code).toBe(1);
    }
    expect(hostState()).toMatch(/^fail_count=3$/m);
    const tags = calls().match(/^docker tag /gm).length;
    rmSync(stub("tag-fails"));
    config({ v: 1, enabled: true, hour: thisHour() });
    const night = tick();
    expect(night.code, night.out).toBe(0);
    expect(calls().match(/^docker tag /gm)).toHaveLength(tags);
    expect(calls()).not.toContain("kosc build");
    expect(status().last).toMatchObject({ result: "failed", to: NEW, error: "not tried: 3 updates in a row failed while keeping the image before; Update now tries again (journalctl -u kos-update)" });

    request({ v: 1, action: "update", at: Date.now() + 10, by: "dashboard" });
    const asked = tick();
    expect(asked.code, asked.out).toBe(0);
    expect(status().last).toMatchObject({ result: "updated", to: NEW });
    expect(hostState()).not.toContain("fail_");
  });

  it("counts failures afresh once setup.sh seals again, the owner's hand", () => {
    put("tag-fails", "");
    passed(NEW);
    idle();
    request();
    expect(tick().code).toBe(1);
    expect(hostState()).toMatch(/^fail_count=1$/m);
    expect(tick("seal").code).toBe(0);
    expect(hostState()).not.toContain("fail_");
  });

  it("holds a rename of a held file, read as a delete and an add", () => {
    // What git diff --no-renames says of Dockerfile renamed to notes.txt.
    put("raw", ":100644 000000 0000000 0000000 D\0Dockerfile\0:000000 100644 0000000 0000000 A\0notes.txt\0");
    passed(NEW);
    idle();
    request();
    tick();
    expect(calls()).toMatch(/^git .*diff --no-renames --no-ext-diff --no-textconv --raw -z /m);
    expect(status().last.error).toBe("needs a hand update: it changes Dockerfile");
  });

  it("holds a commit that adds or changes a symlink, wherever it is", () => {
    put("raw", ":000000 120000 0000000 0000000 A\0packages/ui/public/kos.pass\0");
    passed(NEW);
    idle();
    request();
    tick();
    expect(head()).toBe(OLD);
    expect(status().last.error).toBe("needs a hand update: it changes packages/ui/public/kos.pass (a symlink)");
  });

  it("refuses a Compose project that is not the one deployed, whatever changed in it", () => {
    const compose = structuredClone(GOOD_COMPOSE);
    compose.services.kos.user = "0:0";
    put("compose.json", JSON.stringify(compose));
    passed(NEW);
    idle();
    request();
    tick();
    expect(calls()).not.toMatch(/kosc (build|up)/);
    expect(status().last.result).toBe("held");
    expect(status().last.error).toContain("not the one setup.sh deployed");
  });

  it("takes a Compose project that differs only in its version and its environment", () => {
    const compose = structuredClone(GOOD_COMPOSE);
    compose.services.kos.build.args = { KOS_VERSION_SHA: NEW, KOS_VERSION_DATE: "2026-12-16T00:00:00Z", KOS_VERSION_BRANCH: "main", KOS_VERSION_REPO: REPO };
    compose.services.kos.environment = { OPENAI_API_KEY: "rotated" };
    put("compose.json", JSON.stringify(compose));
    passed(NEW);
    idle();
    request();
    tick();
    expect(status().last).toMatchObject({ result: "updated", to: NEW });
  });

  describe("the owner's own Compose file", () => {
    const local = () => join(root, "srv/kos/deploy/docker-compose.local.yml");
    const BODY = "services:\n  kos:\n    networks: [default, other-app]\n";
    let asks = 0;
    /** An Update now to a commit that passed, KOS idle. */
    const ask = () => {
      passed(NEW);
      idle();
      request({ v: 1, action: "update", at: Date.now() + ++asks, by: "dashboard" });
      const { code, out } = tick();
      expect(code, out).toBe(0);
    };
    const held = (words) => {
      expect(calls()).not.toMatch(/kosc (build|up)/);
      expect(status().last).toMatchObject({ result: "held", to: NEW });
      expect(status().last.error).toContain(words);
    };
    /** The owner's `kosc up -d`: KOS's container started with the file as it is. */
    const start = () => put("running-own", existsSync(local()) ? `${createHash("sha256").update(readFileSync(local())).digest("hex")}\n` : "\n");
    const UNSTARTED = "the running KOS was not started with /srv/kos/deploy/docker-compose.local.yml as it is now (added, changed or removed); run kosc up -d";
    /** The project as Compose resolves it with the file there. */
    const joined = () => {
      const compose = structuredClone(GOOD_COMPOSE);
      compose.services.kos.networks = { default: null, "other-app": null };
      compose.networks = { default: { name: "kos" }, "other-app": { name: "other-app", external: true } };
      put("compose.json", JSON.stringify(compose));
    };

    it("holds updates while it is added, changed or removed unsealed, and a seal takes each", () => {
      // The environment is left out of the resolved project: the file's own bytes are sealed, so this is seen too.
      for (const change of [
        () => writeFileSync(local(), BODY),
        () => writeFileSync(local(), `${BODY}    environment: { NODE_OPTIONS: --require=/x }\n`),
        () => rmSync(local()),
      ]) {
        change();
        ask();
        held("/srv/kos/deploy/docker-compose.local.yml was added, changed or removed since it was sealed; read it, then run kos-update seal");
        expect(tick("seal", {}).code).toBe(0);
      }
      ask();
      expect(status().last).toMatchObject({ result: "updated", to: NEW });
    });

    it("updates with it once it is sealed", () => {
      writeFileSync(local(), BODY);
      joined();
      put("networks", "bridge\nother-app\n");
      expect(tick("seal").code).toBe(0);
      start();
      expect(modeOf("srv/kos/deploy/local.seal")).toBe("600");
      ask();
      expect(status().last).toMatchObject({ result: "updated", to: NEW });
      expect(readFileSync(local(), "utf8")).toBe(BODY);
    });

    it("holds updates until KOS was started with it as sealed, and a seal says so too", () => {
      for (const change of [
        () => writeFileSync(local(), BODY),
        () => writeFileSync(local(), `${BODY}# changed\n`),
        () => rmSync(local()),
      ]) {
        change();
        const sealed = tick("seal");
        expect(sealed.code, sealed.out).toBe(0);
        expect(sealed.out).toContain(UNSTARTED);
        ask();
        held(UNSTARTED);
        start();
        expect(tick("seal").out).not.toContain("kosc up -d");
      }
      ask();
      expect(status().last).toMatchObject({ result: "updated", to: NEW });
    });

    it("does not hold for it while KOS is not there to start", () => {
      writeFileSync(local(), BODY);
      rmSync(stub("running-image"));
      expect(tick("seal").out).not.toContain("kosc up -d");
    });

    it("is not sealed while the installed kosc does not load it", () => {
      writeFileSync(local(), BODY);
      put("old-kosc", "");
      const { code, out } = tick("seal");
      expect(code).toBe(1);
      expect(out).toContain("the installed kosc does not load /srv/kos/deploy/docker-compose.local.yml; run setup.sh --auto-update");
      expect(existsSync(join(root, "srv/kos/deploy/local.seal"))).toBe(false);
    });

    it("is named by a rollback that had it in place", () => {
      writeFileSync(local(), BODY);
      expect(tick("seal").code).toBe(0);
      start();
      put("unhealthy", `sha256:image-of-${NEW}\n`);
      ask();
      expect(status().last).toMatchObject({ result: "failed", to: NEW });
      expect(status().last.error).toBe("rolled back to the image KOS ran before: KOS did not answer within 0s of starting on 2222222, with /srv/kos/deploy/docker-compose.local.yml in place");
    });

    it("says Docker does not answer, not that a network is gone, and holds when the networks cannot be read", () => {
      writeFileSync(local(), BODY);
      joined();
      expect(tick("seal").code).toBe(0);
      start();
      put("docker-down", "");
      ask();
      held("Docker did not say whether the network other-app exists");
      rmSync(stub("docker-down"));
      put("networks", "other-app\n");
      put("networks-unread", "");
      ask();
      held("the networks of the Compose project could not be read");
    });

    it("says why kosc refuses it, and seals nothing", () => {
      put("refused", "kosc: refusing the owner's Compose file: /srv/kos/deploy/docker-compose.local.yml is not root's\n");
      ask();
      held("refusing the owner's Compose file: /srv/kos/deploy/docker-compose.local.yml is not root's");
      const sealed = tick("seal");
      expect(sealed.code).toBe(1);
      expect(sealed.out).toContain("docker-compose.local.yml is not root's");
    });

    it("stops before the build when an external network it joins is gone", () => {
      writeFileSync(local(), BODY);
      joined();
      expect(tick("seal").code).toBe(0);
      ask();
      held("the Docker network other-app, which KOS joins, does not exist");
      expect(calls()).not.toMatch(/^docker (stop|rm|tag) /m);
      expect(readFileSync(stub("running-image"), "utf8").trim()).toBe("sha256:image-of-old");
      // Nothing of this machine's failed: a night does not count it.
      expect(hostState()).not.toContain("fail_count");
    });

    it("stops before the restart when the network went once the image was built", () => {
      writeFileSync(local(), BODY);
      joined();
      put("networks", "other-app\n");
      expect(tick("seal").code).toBe(0);
      start();
      passed(NEW);
      busy();
      request();
      tick();
      expect(calls()).toContain("kosc build");
      expect(status().state).toBe("waiting");
      put("networks", "bridge\n");
      ask();
      expect(calls()).not.toContain("kosc up");
      expect(status().last).toMatchObject({ result: "held", to: NEW });
      expect(status().last.error).toContain("other-app");
      // It is back: the image built is started, with no second build.
      put("networks", "other-app\n");
      ask();
      expect(status().last).toMatchObject({ result: "updated", to: NEW });
      expect(calls().match(/kosc build/g)).toHaveLength(1);
    });
  });

  it("runs no git as root once the checkout's config or hooks changed, and none of their code", () => {
    const marker = join(root, "fsmonitor-ran");
    writeFileSync(join(root, "srv/kos/src/.git/config"), `[core]\n\tfsmonitor = touch ${marker}\n`);
    passed(NEW);
    idle();
    request();
    tick();
    expect(calls()).not.toMatch(/^git /m);
    expect(status().last.error).toContain("changed since setup.sh sealed them");

    writeFileSync(join(root, "srv/kos/src/.git/config"), `[core]\n\trepositoryformatversion = 0\n[remote "origin"]\n\turl = ${REPO}\n`);
    writeFileSync(join(root, "srv/kos/src/.git/hooks/post-merge"), `#!/bin/sh\ntouch ${marker}\n`);
    request({ v: 1, action: "update", at: Date.now() + 1, by: "dashboard" });
    tick();
    expect(calls()).not.toMatch(/^git /m);
    expect(existsSync(marker)).toBe(false);
  });

  it("refuses a checkout whose .git is not root's", () => {
    passed(NEW);
    request();
    tick("tick", { KOS_UPDATE_OWNER_UID: "0" });
    expect(calls()).not.toMatch(/^git /m);
    expect(status().last.error).toContain("/srv/kos/src/.git is not root's");
  });

  it("runs git with no fsmonitor, hooks, filters, or system and global config", () => {
    passed(NEW);
    idle();
    request();
    tick();
    for (const line of calls().split("\n").filter((l) => l.startsWith("git "))) {
      expect(line).toContain("-c core.fsmonitor= -c core.hooksPath=/dev/null -c safe.directory=");
      expect(line).toContain("-c filter.lfs.process=");
    }
  });

  it("takes a request that cannot be removed once, and never again", () => {
    passed(NEW);
    busy();
    request();
    const requests = join(updateDir(), "requests");
    chmodSync(requests, 0o555);
    try {
      const first = tick();
      expect(first.out).toContain("ignored an update request: it could not be removed");
      expect(status().requested).toBeNull();
      tick();
      expect(calls().match(/kosc build/g)).toBeNull();
    } finally {
      chmodSync(requests, 0o755);
    }
  });

  it("refuses a commit whose check suite has not finished, or failed", () => {
    checks(NEW, [["completed", "success"]], 200, [["queued", null]]);
    idle();
    request();
    tick();
    expect(head()).toBe(OLD);
    expect(status().state).toBe("waiting");
    checks(NEW, [["completed", "success"]], 200, [["completed", "failure"]]);
    writeFileSync(join(root, "var/lib/kos-update/state"), "");
    request({ v: 1, action: "update", at: Date.now() + 1, by: "dashboard" });
    tick();
    expect(head()).toBe(OLD);
    expect(status().last.result).toBe("refused");
  });

  it("gives up a request after its window and says why", () => {
    checks(NEW, [["queued", null]]);
    request({ v: 1, action: "update", at: Date.now() });
    tick();
    // An hour later, as the host's state has it.
    const state = join(root, "var/lib/kos-update/state");
    writeFileSync(state, readFileSync(state, "utf8").replace(/^now_since=\d+$/m, `now_since=${Math.floor(Date.now() / 1000) - 3700}`));
    tick();
    expect(status().last.result).toBe("skipped");
    expect(status().last.error).toContain("still running");
    expect(status().state).toBe("idle");
  });

  it("never runs a planted fsmonitor, even one sealed with the config, with real git", () => {
    const git = spawnSync("git", ["--version"]);
    if (git.status !== 0) return;
    const src = join(root, "srv/kos/src");
    rmSync(src, { recursive: true, force: true });
    const run = (args, env = {}) => spawnSync("git", ["-C", src, ...args], { encoding: "utf8", env: { ...process.env, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null", ...env } });
    mkdirSync(src, { recursive: true });
    run(["init", "-q", "-b", "main"]);
    writeFileSync(join(src, "README.md"), "kos\n");
    run(["add", "README.md"]);
    run(["-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-q", "-m", "one"]);
    run(["remote", "add", "origin", REPO]);
    const marker = join(root, "fsmonitor-ran");
    // Git appends its own arguments; sh -c takes them as $1 and $2 and leaves them be.
    run(["config", "core.fsmonitor", `sh -c 'touch ${marker}' fsmonitor`]);
    // Plain git runs it: the plant is live.
    run(["status", "--porcelain"]);
    expect(existsSync(marker)).toBe(true);
    rmSync(marker);

    // Every stub but git, so the updater runs the real one; https off, so nothing reaches the network.
    const noGit = mkdtempSync(join(tmpdir(), "kos-vmupdate-nogit-"));
    try {
      for (const name of Object.keys(STUBS).filter((n) => n !== "git")) symlinkSync(join(stubDir, name), join(noGit, name));
      const env = { PATH: `${noGit}:/usr/bin:/bin:/usr/sbin:/sbin:/opt/homebrew/bin:/usr/local/bin`, GIT_ALLOW_PROTOCOL: "file" };
      expect(tick("seal", env).code).toBe(0);
      request();
      const out = tick("tick", env);
      expect(out.code, out.out).toBe(0);
      expect(existsSync(marker)).toBe(false);
      expect(status(), out.out).toMatchObject({ state: "waiting", detail: "GitHub could not be reached" });
    } finally {
      rmSync(noGit, { recursive: true, force: true });
    }
  });

  it("updates by hand with kos-update now", () => {
    passed(NEW);
    idle();
    const { code, out } = tick("now");
    expect(code, out).toBe(0);
    expect(head()).toBe(NEW);
  });
});
