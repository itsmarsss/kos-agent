// What scripts/vm/update.sh does with an image: builds it, starts it in a throwaway container, moves KOS to it, rolls back,
// and keeps or drops the images before.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { KOSC, NEW, OLD, STORES, builtMark, busy, calls, config, fakeMachine, head, hostState, idle, passed, put, request, requestAgain, root, runnable, status, store, stub, tagged, thisHour, tick, untagged } from "./updatetest.mjs";

describe.skipIf(!runnable)("scripts/vm/update.sh", { timeout: 60_000 }, () => {
  fakeMachine();

  it("builds while a chat runs, then restarts once KOS is idle, without building again", () => {
    passed(NEW);
    busy();
    request();
    tick();
    expect(head()).toBe(NEW);
    expect(calls()).toContain("kosc build");
    expect(calls()).not.toContain("kosc up");
    expect(status()).toMatchObject({ state: "waiting", detail: "1 chat or build mid-turn" });

    idle();
    tick();
    expect(calls().match(/kosc build/g)).toHaveLength(1);
    expect(calls()).toContain("kosc up -d --no-build");
    expect(status().last).toMatchObject({ result: "updated", to: NEW });
  });

  it("keeps the running KOS when the build fails, and does not try that commit again at night", () => {
    passed(NEW);
    idle();
    put("build-fails", "");
    request();
    const failed = tick();
    expect(calls()).not.toContain("kosc up");
    expect(tagged("previous")).toBeNull();
    expect(tagged("before-build")).toBeNull();
    expect(tagged("local")).toBe("sha256:image-of-old");
    expect(readFileSync(stub("running-image"), "utf8").trim()).toBe("sha256:image-of-old");
    expect(readFileSync(join(root, "srv/kos/.built-commit"), "utf8").trim()).toBe(OLD);
    expect(status().last).toMatchObject({ result: "failed", to: NEW });
    expect(status().last.error).toContain("the build of 2222222 failed; KOS runs as it was");
    // journald gets the build's last lines; the status, KOS's to read, only the updater's own words.
    expect(failed.out).toContain("kosc build failed (1); its last lines:\n  | ERR_PNPM_LOCKFILE");
    expect(JSON.stringify(status())).not.toContain("ERR_PNPM");

    config({ v: 1, enabled: true, hour: thisHour() });
    tick();
    expect(calls().match(/kosc build/g)).toHaveLength(1);
    expect(status().last.error).toContain("failed to build or to start before");
    // Update now tries it again.
    rmSync(stub("build-fails"));
    request();
    tick();
    expect(status().last).toMatchObject({ result: "updated", to: NEW });
  });

  it.each(STORES)("builds but does not start KOS when it is stopped, and its container's image keeps a name (%s image store)", (kind) => {
    store(kind);
    passed(NEW);
    request();
    const { code, out } = tick();
    expect(code, out).toBe(0);
    expect(calls()).toContain("kosc build");
    expect(calls()).not.toContain("kosc up");
    expect(status().last).toMatchObject({ result: "built", to: NEW });
    // Docker refuses to take the last name of an image a container uses: it is never asked to.
    expect(tagged("in-use")).toBe("sha256:image-of-old");
    expect(tagged("before-build")).toBeNull();
    expect(tagged("previous")).toBeNull();
    // Asked again while it is stopped: nothing built, nothing failed.
    request({ v: 1, action: "update", at: Date.now() + 1, by: "dashboard" });
    const again = tick();
    expect(again.code, again.out).toBe(0);
    expect(calls().match(/kosc build/g)).toHaveLength(1);
    expect(hostState()).not.toContain("fail_");
  });

  it.each([
    ["stops at once", "boot-crashes"],
    ["stays up and never answers", "boot-silent"],
  ])("keeps KOS on the image it runs when the new build %s in the throwaway container", (_what, flag) => {
    put("tags/previous", "sha256:image-older\n");
    put(flag, "");
    passed(NEW);
    idle();
    request();
    const { code, out } = tick();
    expect(code, out).toBe(0);
    expect(calls()).toMatch(/kosc build\n[\s\S]*docker run -d [^\n]* kos:local\n/);
    expect(calls()).not.toContain("kosc up");
    // kos:local is the image before again, kos:previous as it was, and the build that does not start is gone.
    expect(tagged("local")).toBe("sha256:image-of-old");
    expect(tagged("previous")).toBe("sha256:image-older");
    expect(tagged("before-build")).toBeNull();
    expect(untagged()).toBe("");
    expect(readFileSync(stub("running-image"), "utf8").trim()).toBe("sha256:image-of-old");
    expect(builtMark()).toBe(OLD);
    // The throwaway container is removed whatever happened, before its image goes.
    expect(existsSync(stub("boot-image"))).toBe(false);
    expect(calls()).toMatch(/docker logs --tail 40 kos-boot-check\ndocker inspect --type container [^\n]*\ndocker rm -f -v kos-boot-check\n/);
    expect(status().last).toMatchObject({ result: "failed", to: NEW });
    expect(status().last.error).toBe("the new build does not start: 2222222 stopped or did not answer in a throwaway container; KOS runs as it was (journalctl -u kos-update)");
    // journald gets the container's last lines; the status, KOS's to read, only the updater's own words.
    expect(out).toContain("kos:local does not start in a throwaway container; its last lines:\n  | Error [ERR_MODULE_NOT_FOUND]: Cannot find package");
    expect(JSON.stringify(status())).not.toContain("ERR_MODULE");
    // The commit's fault, not this machine's: remembered by the commit, nothing counted.
    expect(hostState()).toMatch(/^failed_sha=2{40}$/m);
    expect(hostState()).not.toContain("fail_");
  });

  it("does not build a commit that did not start again at night, and builds a later commit as usual", () => {
    const state = join(root, "var/lib/kos-update/state");
    put("boot-crashes", "");
    passed(NEW);
    idle();
    request();
    tick();
    expect(status().last.error).toContain("the new build does not start");
    // Night after night: the same commit is not built, and nothing counts toward stopping the night.
    config({ v: 1, enabled: true, hour: thisHour() });
    for (let night = 0; night < 4; night++) {
      writeFileSync(state, readFileSync(state, "utf8").replace(/^nightly_done=.*\n/m, ""));
      tick();
      expect(status().last).toMatchObject({ result: "refused", to: NEW });
      expect(status().last.error).toBe("2222222 failed to build or to start before; Update now tries it again");
    }
    expect(calls().match(/kosc build/g)).toHaveLength(1);
    expect(hostState()).not.toContain("fail_");
    expect(calls()).not.toContain("kosc up");

    // A fix lands: the next night builds it, checks it and takes it.
    const NEXT = "3333333333333333333333333333333333333333";
    put("remote", `${NEXT}\n`);
    passed(NEXT);
    rmSync(stub("boot-crashes"));
    writeFileSync(state, readFileSync(state, "utf8").replace(/^nightly_done=.*\n/m, ""));
    const { code, out } = tick();
    expect(code, out).toBe(0);
    expect(calls().match(/kosc build/g)).toHaveLength(2);
    expect(status().last).toMatchObject({ result: "updated", to: NEXT });
    expect(hostState()).not.toContain("failed_sha");
  });

  it("never removes a container named kos-boot-check that is not its own, and says the build was not checked", () => {
    // Somebody else's on the shared daemon: the name, and no label of the updater's.
    put("boot-image", "sha256:somebody-elses\n");
    passed(NEW);
    idle();
    request();
    const { code, out } = tick();
    expect(code, out).toBe(0);
    expect(calls()).not.toMatch(/^docker (rm|run) /m);
    expect(readFileSync(stub("boot-image"), "utf8").trim()).toBe("sha256:somebody-elses");
    expect(out).toContain("a container named kos-boot-check is not the updater's (no kos.boot-check label): not removed");
    expect(calls()).not.toContain("kosc up");
    expect(tagged("local")).toBe("sha256:image-of-old");
    expect(status().last.error).toBe("the new build could not be checked: a container named kos-boot-check that is not the updater's is in the way; KOS runs as it was (journalctl -u kos-update)");
    // This machine's, so counted, and the commit is not blamed.
    expect(hostState()).toMatch(/^fail_count=1$/m);
    expect(hostState()).not.toContain("failed_sha");
    expect(tick("boot-check").code).toBe(4);
    const refused = tick("boot-remove");
    expect(refused.code).toBe(1);
    expect(refused.out).toContain("not removed");
    expect(calls()).not.toMatch(/^docker rm /m);
  });

  it("removes its own container left by a run that died, then checks", () => {
    put("boot-image", "sha256:image-of-old\n");
    put("boot-label", "1\n");
    put("boot-up", "");
    passed(NEW);
    idle();
    request();
    const { code, out } = tick();
    expect(code, out).toBe(0);
    expect(calls()).toMatch(/docker rm -f -v kos-boot-check\ndocker run -d [^\n]* kos:local\n/);
    expect(status().last).toMatchObject({ result: "updated", to: NEW });
    expect(existsSync(stub("boot-image"))).toBe(false);
  });

  it("leaves no container when it is stopped mid-check, in a tick and by hand", () => {
    put("boot-kills", "");
    const hand = tick("boot-check");
    expect(hand.code, hand.out).toBe(143);
    expect(existsSync(stub("boot-image"))).toBe(false);

    passed(NEW);
    idle();
    request();
    const killed = tick();
    expect(killed.code, killed.out).toBe(143);
    expect(existsSync(stub("boot-image"))).toBe(false);
    expect(status().last).toMatchObject({ result: "failed", to: NEW, error: "the updater stopped while checking that the new build starts (exit 143); see journalctl -u kos-update" });
    expect(calls()).not.toContain("kosc up");
    // The hold stays for the next update, which puts kos:local back and goes on.
    expect(tagged("before-build")).toBe("sha256:image-of-old");
    rmSync(stub("boot-kills"));
    requestAgain();
    tick();
    expect(status().last).toMatchObject({ result: "updated", to: NEW });
  });

  it("checks an image it did not build before it moves KOS to it", () => {
    // A hand build: the checkout, the mark and kos:local are on the new commit, KOS on the image before.
    put("head", `${NEW}\n`);
    writeFileSync(join(root, "srv/kos/.built-commit"), `${NEW}\n`);
    put("tags/local", `sha256:image-of-${NEW}\n`);
    put("boot-crashes", "");
    passed(NEW);
    idle();
    request();
    tick();
    expect(calls()).not.toMatch(/kosc (build|up)/);
    expect(status().last.error).toBe("the new build does not start: kos:local (2222222) stopped or did not answer in a throwaway container; KOS runs as it was (journalctl -u kos-update)");
    expect(readFileSync(stub("running-image"), "utf8").trim()).toBe("sha256:image-of-old");

    rmSync(stub("boot-crashes"));
    requestAgain();
    // The updater's own five seconds between the image's two answers, not the none these tests give it.
    const started = Date.now();
    tick("tick", { KOS_UPDATE_BOOT_SETTLE: "" });
    expect(Date.now() - started).toBeGreaterThanOrEqual(5_000);
    expect(calls()).toMatch(/docker run -d [^\n]* kos:local\n[\s\S]*kosc up -d --no-build/);
    expect(calls()).not.toContain("kosc build");
    expect(status().last).toMatchObject({ result: "updated", to: NEW });
  });

  it("builds again when kos:local is another commit's image, whatever the built mark says", () => {
    // The mark names the checkout's commit; kos:local was put back on the image before by hand.
    put("head", `${NEW}\n`);
    writeFileSync(join(root, "srv/kos/.built-commit"), `${NEW}\n`);
    put("tags/local", `sha256:image-of-${OLD}\n`);
    put("running-image", `sha256:image-of-${OLD}\n`);
    passed(NEW);
    idle();
    // A hand's doing (Going back, then main again): a night does not undo it.
    config({ v: 1, enabled: true, hour: thisHour() });
    const night = tick();
    expect(night.out).not.toContain("up to date");
    expect(calls()).not.toMatch(/kosc (build|up)/);
    expect(status().last).toMatchObject({ result: "refused", to: NEW, error: "2222222 was built before and kos:local put back on another commit's image by hand; Update now builds it again" });
    request();
    const { code, out } = tick();
    expect(code, out).toBe(0);
    expect(out).not.toContain("up to date");
    expect(calls()).toMatch(/kosc build[\s\S]*kosc up -d --no-build/);
    expect(status().last).toMatchObject({ result: "updated", to: NEW });
    expect(tagged("local")).toBe(`sha256:image-of-${NEW}`);
  });

  it.each(STORES)("rolls back to kos:previous when KOS does not answer on the image built, and says so (%s image store)", (kind) => {
    store(kind);
    put("tags/local", `sha256:image-of-${OLD}\n`);
    put("running-image", `sha256:image-of-${OLD}\n`);
    put("tags/previous", "sha256:image-older\n");
    put("unhealthy", `sha256:image-of-${NEW}\n`);
    passed(NEW);
    idle();
    request();
    const { code, out } = tick();
    expect(code, out).toBe(0);
    // No build for the way back: kos:local is put on kos:previous, and the image that failed keeps a name until KOS has left it.
    expect(calls().match(/kosc build/g)).toHaveLength(1);
    expect(calls()).toMatch(/kosc up -d --no-build\n[\s\S]*docker tag kos:local kos:in-use\ndocker tag kos:previous kos:local\n[\s\S]*kosc up -d --no-build\n/);
    expect(calls().match(/kosc up -d --no-build/g)).toHaveLength(2);
    expect(tagged("local")).toBe(`sha256:image-of-${OLD}`);
    expect(tagged("previous")).toBe(`sha256:image-of-${OLD}`);
    expect(tagged("in-use")).toBeNull();
    expect(readFileSync(stub("running-image"), "utf8").trim()).toBe(`sha256:image-of-${OLD}`);
    expect(existsSync(stub("kos-healthy"))).toBe(true);
    expect(builtMark()).toBe(OLD);
    const said = "rolled back to 1111111, the image KOS ran before: KOS did not answer within 0s of starting on 2222222";
    expect(status()).toMatchObject({ state: "idle", available: { sha: NEW, ci: "success" } });
    expect(status().last).toMatchObject({ result: "failed", from: OLD, to: NEW, error: said });
    // Said before the restart onto the image before, in the same words: that KOS reads it and tells the owner once.
    expect(JSON.parse(readFileSync(stub("status-at-up"), "utf8")).last).toMatchObject({ result: "failed", to: NEW, error: said });
    // What KOS said as it failed is in the journal, never in the status.
    expect(out).toContain("rolling back to kos:previous\n  | KOS: the vault could not be read");
    expect(JSON.stringify(status())).not.toContain("vault");
    expect(hostState()).toMatch(/^fail_count=1$/m);
    expect(hostState()).toMatch(/^fail_step=restarting KOS$/m);

    // Not tried again at night; Update now does, and the fixed image is taken.
    config({ v: 1, enabled: true, hour: thisHour() });
    tick();
    expect(calls().match(/kosc build/g)).toHaveLength(1);
    expect(status().last.error).toContain("failed to build or to start before");
    rmSync(stub("unhealthy"));
    requestAgain();
    tick();
    expect(status().last).toMatchObject({ result: "updated", to: NEW });
    expect(tagged("previous")).toBe(`sha256:image-of-${OLD}`);
    expect(hostState()).not.toContain("fail_");
  });

  it("rolls back when KOS runs and its port on the machine does not answer", () => {
    passed(NEW);
    idle();
    put("unpublished", "");
    request();
    expect(tick().code).toBe(0);
    expect(status().last.result).toBe("failed");
    expect(status().last.error).toContain("did not answer");
  });

  it("rolls back when kosc up -d fails on the image built", () => {
    put("up-fails-once", "");
    passed(NEW);
    idle();
    request();
    const { code, out } = tick();
    expect(code, out).toBe(0);
    expect(status().last).toMatchObject({ result: "failed", to: NEW, error: "rolled back to the image KOS ran before: kosc up -d failed on 2222222" });
    expect(readFileSync(stub("running-image"), "utf8").trim()).toBe("sha256:image-of-old");
    expect(tagged("local")).toBe("sha256:image-of-old");
    // The image before carries no commit: the mark goes, so the commit is built again when asked.
    expect(builtMark()).toBeNull();
  });

  it("starts KOS once more when it does not answer after a rollback, and says it is down when that fails too", () => {
    put("up-fails", "");
    passed(NEW);
    idle();
    request();
    const { code, out } = tick();
    expect(code, out).toBe(0);
    // The restart, the rollback, and the rollback once more with the container made anew.
    expect(calls().match(/^kosc up -d --no-build/gm)).toHaveLength(3);
    expect(calls()).toMatch(/kosc up -d --no-build\n[\s\S]*kosc up -d --no-build\n[\s\S]*kosc up -d --no-build --force-recreate\n/);
    const said = "KOS is down: rolled back and still not answering, after kosc up -d failed on 2222222 (journalctl -u kos-update; docs/vm.md, Updates, Going back)";
    expect(status().last).toMatchObject({ result: "failed", to: NEW, error: said });
    expect(tagged("local")).toBe("sha256:image-of-old");
    expect(hostState()).toMatch(/^fail_count=1$/m);
    expect(hostState()).toMatch(/^failed_sha=2{40}$/m);
    // Said once: the same words at the next tick, nothing tried again by itself.
    tick();
    expect(status().last.error).toBe(said);
    expect(calls().match(/^kosc up /gm)).toHaveLength(3);
  });

  it("is rolled back when the second start on kos:previous answers", () => {
    put("unhealthy", `sha256:image-of-${NEW}\n`);
    put("up-fails-nth", "2\n");
    passed(NEW);
    idle();
    request();
    const { code, out } = tick();
    expect(code, out).toBe(0);
    expect(calls()).toMatch(/kosc up -d --no-build --force-recreate\n/);
    expect(out).toContain("KOS does not answer on kos:previous; starting it once more");
    expect(status().last).toMatchObject({ result: "failed", to: NEW, error: "rolled back to the image KOS ran before: KOS did not answer within 0s of starting on 2222222" });
    expect(existsSync(stub("kos-healthy"))).toBe(true);
    expect(readFileSync(stub("running-image"), "utf8").trim()).toBe("sha256:image-of-old");
  });

  it("never rolls back to an image KOS was not running, and keeps counting until KOS answers on the image built", () => {
    // KOS answers its status and not its health check: the image it runs is no way back, and kos:previous is an older one.
    put("tags/previous", "sha256:image-older\n");
    put("kos-status", JSON.stringify({ restart: { supported: true, pending: false, busy: [] } }));
    put("unhealthy", `sha256:image-of-${NEW}\n`);
    passed(NEW);
    request();
    tick();
    expect(calls().match(/kosc up -d --no-build/g)).toHaveLength(1);
    expect(calls()).not.toContain("docker tag kos:previous kos:local");
    expect(tagged("previous")).toBe("sha256:image-older");
    expect(tagged("local")).toBe(`sha256:image-of-${NEW}`);
    expect(status().last).toMatchObject({ result: "failed", to: NEW });
    expect(status().last.error).toBe("KOS did not answer within 0s of starting on 2222222; not rolled back: kos:previous is not the image KOS ran before. KOS may be down; to go back, see docs/vm.md, Updates, Going back");
    expect(hostState()).toMatch(/^fail_count=1$/m);
    // The container is on the image built and KOS does not answer: up to date, and still counted.
    requestAgain();
    expect(tick().out).toContain("up to date");
    expect(hostState()).toMatch(/^fail_count=1$/m);
    put("kos-healthy", "");
    requestAgain();
    tick();
    expect(hostState()).not.toContain("fail_");
  });

  it("boot-check says whether an image starts, by its exit code, and leaves no container", () => {
    // By hand too with the updater's own five seconds between the image's two answers.
    const started = Date.now();
    const good = tick("boot-check", { KOS_UPDATE_BOOT_SETTLE: "" });
    expect(Date.now() - started).toBeGreaterThanOrEqual(5_000);
    expect(good.code, good.out).toBe(0);
    expect(good.out).toContain("kos:local starts");
    expect(calls()).toMatch(/^flock -w 120 9$/m);
    put("boot-crashes", "");
    const bad = tick("boot-check");
    expect(bad.code, bad.out).toBe(3);
    expect(bad.out).toContain("kos:local does not start in a throwaway container");
    expect(existsSync(stub("boot-image"))).toBe(false);
    // boot-remove with nothing there: nothing to do.
    expect(tick("boot-remove").code).toBe(0);
    put("locked", "");
    expect(tick("boot-check").code).toBe(4);
    expect(tick("boot-check", {}, "022").out).toContain("an update is running");
    rmSync(stub("locked"));
    expect(tick("boot-check; id").code).toBe(1);
  });

  it.each(STORES)("lets the image before kos:previous go once the update is good (%s image store)", (kind) => {
    store(kind);
    put("tags/previous", "sha256:image-older\n");
    passed(NEW);
    idle();
    request();
    const { code, out } = tick();
    expect(code, out).toBe(0);
    expect(status().last.result).toBe("updated");
    expect(tagged("previous")).toBe("sha256:image-of-old");
    // The classic store keeps it untagged until it is removed; the containerd store dropped it with its tag.
    expect(existsSync(stub("removed")) ? readFileSync(stub("removed"), "utf8").trim() : null).toBe(kind === "classic" ? "sha256:image-older" : null);
    expect(existsSync(stub("untagged")) ? readFileSync(stub("untagged"), "utf8") : "").toBe("");
    expect(hostState()).not.toContain("prune_image");
  });

  it.each(STORES)("keeps the image before kos:previous when any tag names it (%s image store)", (kind) => {
    store(kind);
    put("tags/previous", "sha256:image-older\n");
    put("tags/keep", "sha256:image-older\n");
    passed(NEW);
    idle();
    request();
    tick();
    expect(status().last.result).toBe("updated");
    expect(existsSync(stub("removed"))).toBe(false);
    expect(tagged("keep")).toBe("sha256:image-older");
  });

  it.each(STORES)("puts kos:local back on the image before when a build names its image and then fails (%s image store)", (kind) => {
    store(kind);
    put("tags/previous", "sha256:image-older\n");
    put("build-fails-late", "");
    passed(NEW);
    idle();
    request();
    const { code, out } = tick();
    expect(code, out).toBe(0);
    expect(status().last).toMatchObject({ result: "failed", to: NEW });
    expect(calls()).not.toContain("kosc up");
    expect(tagged("local")).toBe("sha256:image-of-old");
    expect(tagged("previous")).toBe("sha256:image-older");
    expect(tagged("before-build")).toBeNull();
  });

  it.each(STORES)("puts kos:local back on the image an update that died was holding (%s image store)", (kind) => {
    store(kind);
    // What a run killed after its build named kos:local leaves: the hold on the image KOS runs.
    put("tags/before-build", "sha256:image-of-old\n");
    put("tags/local", "sha256:image-built-by-the-dead-run\n");
    put("tags/previous", "sha256:image-older\n");
    passed(NEW);
    idle();
    request();
    const { code, out } = tick();
    expect(code, out).toBe(0);
    expect(out).toContain("an update that did not end left kos:before-build; kos:local is back on that image");
    expect(status().last.result).toBe("updated");
    expect(tagged("previous")).toBe("sha256:image-of-old");
    expect(tagged("local")).toBe(`sha256:image-of-${NEW}`);
    expect(tagged("before-build")).toBeNull();
    // The build nobody started is gone on both stores.
    expect(existsSync(stub("untagged")) ? readFileSync(stub("untagged"), "utf8") : "").toBe("");
  });

  it.each(STORES)("never makes an image that was built and not started the way back (%s image store)", (kind) => {
    store(kind);
    put("tags/previous", "sha256:image-older\n");
    passed(NEW);
    busy();
    request();
    tick();
    // Built, not started: a chat is mid-turn. The image KOS runs is the way back.
    expect(tagged("previous")).toBe("sha256:image-of-old");
    const NEXT = "3333333333333333333333333333333333333333";
    put("remote", `${NEXT}\n`);
    passed(NEXT);
    idle();
    request({ v: 1, action: "update", at: Date.now() + 1, by: "dashboard" });
    const { code, out } = tick();
    expect(code, out).toBe(0);
    expect(status().last).toMatchObject({ result: "updated", to: NEXT });
    expect(tagged("local")).toBe(`sha256:image-of-${NEXT}`);
    expect(tagged("previous")).toBe("sha256:image-of-old");
    expect(tagged("before-build")).toBeNull();
    // The build nobody started goes; the image before the one that ran goes only now.
    const removed = existsSync(stub("removed")) ? readFileSync(stub("removed"), "utf8").trim().split("\n").sort() : [];
    expect(removed).toEqual(kind === "classic" ? ["sha256:image-older"] : []);
    expect(existsSync(stub("untagged")) ? readFileSync(stub("untagged"), "utf8") : "").toBe("");
  });

  it("leaves kos:previous alone when KOS does not answer on the image it runs", () => {
    put("tags/previous", "sha256:image-older\n");
    passed(NEW);
    put("kos-status", JSON.stringify({ restart: { supported: true, pending: false, busy: [] } }));
    request();
    tick();
    expect(status().last.result).toBe("updated");
    expect(tagged("previous")).toBe("sha256:image-older");
    // It kept a name while KOS's container was on it, and went once the container had left it.
    expect(calls()).toMatch(/docker tag kos:before-build kos:in-use\n/);
    expect(tagged("in-use")).toBeNull();
    expect(existsSync(stub("untagged")) ? readFileSync(stub("untagged"), "utf8") : "").toBe("");
  });

  it("keeps the image KOS runs as the way back when KOS missed an answer after the build", () => {
    put("tags/previous", "sha256:image-older\n");
    put("misses-one", "");
    put("unhealthy", `sha256:image-of-${NEW}\n`);
    passed(NEW);
    idle();
    request();
    const { code, out } = tick();
    expect(code, out).toBe(0);
    expect(existsSync(stub("misses-one"))).toBe(false);
    expect(status().last.error).toContain("rolled back to the image KOS ran before");
    expect(tagged("previous")).toBe("sha256:image-of-old");
    expect(tagged("local")).toBe("sha256:image-of-old");
  });

  it("never keeps the image of a commit that failed as the way back, though KOS was left on it and answers", () => {
    put("tags/previous", "sha256:image-older\n");
    put("tags/local", `sha256:image-of-${OLD}\n`);
    put("running-image", `sha256:image-of-${OLD}\n`);
    put("running-rev", `${OLD}\n`);
    mkdirSync(join(root, "var/lib/kos-update"), { recursive: true });
    writeFileSync(join(root, "var/lib/kos-update/state"), `failed_sha=${OLD}\n`);
    passed(NEW);
    idle();
    request();
    const { code, out } = tick();
    expect(code, out).toBe(0);
    expect(status().last).toMatchObject({ result: "updated", to: NEW });
    expect(tagged("previous")).toBe("sha256:image-older");
    expect(hostState()).not.toContain("failed_sha");
  });

  it("knows the image KOS runs by its commit when a store names it another way in the container", () => {
    put("other-ids", "");
    put("tags/local", `sha256:image-of-${OLD}\n`);
    put("running-image", `sha256:image-of-${OLD}\n`);
    passed(NEW);
    idle();
    request();
    const { code, out } = tick();
    expect(code, out).toBe(0);
    expect(status().last).toMatchObject({ result: "updated", to: NEW });
    expect(tagged("previous")).toBe(`sha256:image-of-${OLD}`);
    // Up to date after that: no restart at every tick.
    request({ v: 1, action: "update", at: Date.now() + 1, by: "dashboard" });
    const again = tick();
    expect(again.out).toContain("up to date (2222222)");
    expect(calls().match(/kosc up/g)).toHaveLength(1);
  });

  it("never says updated while KOS's container is not on the image built", () => {
    passed(NEW);
    idle();
    // kosc up -d answers, KOS is healthy, and the container is the one from before.
    writeFileSync(join(root, "usr/local/bin/kosc"), KOSC.replace(/^ {2}up\) .*$/m, "  up) true"));
    request();
    const { code, out } = tick();
    expect(code, out).toBe(0);
    expect(calls()).toContain("kosc up -d --no-build");
    expect(readFileSync(stub("running-image"), "utf8").trim()).toBe("sha256:image-of-old");
    expect(status().last).toMatchObject({ result: "failed", to: NEW });
    expect(status().last.error).toContain("its container is not on the image built from 2222222");
    expect(out).not.toMatch(/kos-update: (updated|up to date)/);
  });
});
