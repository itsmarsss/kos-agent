// scripts/vm/update.sh against a fake machine: a temporary root
// (KOS_UPDATE_ROOT) and stubs on PATH for git, GitHub's API and KOS's own
// (curl), Docker, kosc and setpriv. The stubs keep their state under
// <root>/.stub, so a second tick sees what the first one did.
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), "update.sh");
const OLD = "1111111111111111111111111111111111111111";
const NEW = "2222222222222222222222222222222222222222";
const TOKEN = "f00dfeedf00dfeedf00dfeedf00dfeedf00dfeedf00dfeedf00dfeedf00dfeed";
const REPO = "https://github.com/example/kos-agent.git";
// KOS's own Compose project, as `docker compose config --format json` resolves it on the VM.
const GOOD_COMPOSE = {
  services: {
    kos: {
      build: { context: "/srv/kos/src" },
      cap_drop: ["ALL"],
      security_opt: ["no-new-privileges:true"],
      volumes: [
        { type: "bind", source: "/srv/kos/workspace", target: "/workspace" },
        { type: "bind", source: "/srv/kos/home", target: "/home/kos" },
      ],
      tmpfs: ["/tmp:size=1g"],
    },
    browser: {
      cap_add: ["NET_ADMIN", "SETUID", "SETGID", "SETPCAP"],
      volumes: [
        { type: "bind", source: "/srv/kos/browser", target: "/home/browser" },
        { type: "bind", source: "/srv/kos/src/.browser-viewer.pass", target: "/run/kos/viewer.pass", read_only: true },
      ],
    },
  },
};

const bashPath = spawnSync("sh", ["-c", "command -v bash"], { encoding: "utf8" }).stdout.trim();
const runnable = process.platform !== "win32" && bashPath !== "" && spawnSync("jq", ["--version"]).status === 0;

// Each stub: $state is <root>/.stub of the test that runs it; every call is logged to $state/calls.
const STUBS = {
  id: `[ "$1" = -u ] && echo 0 || /usr/bin/id "$@"`,
  // Runs what follows "--", as setpriv does once it has dropped to the uid.
  setpriv: `while [ $# -gt 0 ] && [ "$1" != -- ]; do shift; done; shift; exec "$@"`,
  // Held while <state>/locked exists, as flock -n is while another updater holds the file.
  flock: `[ ! -e "$state/locked" ]`,
  git: `[ "$1" = -C ] && shift 2
case "$1" in
  status) [ -e "$state/dirty" ] && echo " M package.json"; true ;;
  symbolic-ref) [ -e "$state/detached" ] || echo main ;;
  remote) echo "$(cat "$state/origin" 2>/dev/null || echo ${REPO})" ;;
  fetch) [ ! -e "$state/offline" ] ;;
  rev-parse) for a; do r="$a"; done
    case "$r" in HEAD) cat "$state/head" ;; refs/remotes/origin/*) cat "$state/remote" ;; *) exit 1 ;; esac ;;
  merge-base) [ ! -e "$state/diverged" ] ;;
  rev-list) echo 3 ;;
  merge) for a; do c="$a"; done; echo "$c" >"$state/head" ;;
  diff) cat "$state/changed" ;;
  *) exit 1 ;;
esac`,
  // GitHub: <state>/ci/<sha> is the answer, <sha>.code its status (200 unless said).
  // KOS: <state>/kos-status answers /api/status, <state>/kos-healthy /api/health; down without them.
  curl: `out=/dev/stdout; url=""; config=""
while [ $# -gt 0 ]; do case "$1" in -o) out="$2"; shift ;; -w|-H|-m) shift ;; -K) config=1; shift ;; http*) url="$1" ;; esac; shift; done
[ -n "$config" ] && cat >>"$state/curl-config"
case "$url" in
  https://api.github.com/*) kind=\${url##*/}; kind=\${kind%%[?]*}; sha=\${url%/check-*}; sha=\${sha##*/}
    code=$(cat "$state/ci/$sha.code" 2>/dev/null || echo 200)
    cat "$state/ci/$sha.$kind" >"$out" 2>/dev/null || echo '{}' >"$out"
    printf %s "$code" ;;
  http://127.0.0.1:4317/api/status) [ -e "$state/kos-status" ] || exit 7; cat "$state/kos-status" ;;
  http://127.0.0.1:4317/api/health) [ -e "$state/kos-healthy" ] || exit 22; echo '{"ok":true}' ;;
  *) exit 6 ;;
esac`,
  docker: `case "$1 $2" in
  "inspect -f") case "$3" in *Labels*) cat "$state/running-rev" 2>/dev/null ;; *) cat "$state/running-image" 2>/dev/null || exit 1 ;; esac ;;
  "image inspect") cat "$state/local-image" ;;
  "tag "*) echo "$2 $3" >"$state/tagged" ;;
  *) exit 1 ;;
esac`,
};

const KOSC = `#!/bin/sh
state="$KOS_STUB_STATE"
echo "kosc $*" >>"$state/calls"
case "$1" in
  config) cat "$state/compose.json" ;;
  build) [ -e "$state/build-fails" ] && { echo "ERR_PNPM_LOCKFILE: the lockfile is out of date"; exit 1; }; echo "sha256:image-of-$(cat "$state/head")" >"$state/local-image" ;;
  up) cp "$state/local-image" "$state/running-image"; cat "$state/head" >"$state/running-rev"; touch "$state/kos-healthy" ;;
esac
`;

let stubDir;
let root;

const stub = (name) => join(root, ".stub", name);
const put = (name, body) => writeFileSync(stub(name), body);
const updateDir = () => join(root, "srv/kos/home/.kos/update");
const requestFile = () => join(updateDir(), "requests/request.json");
const calls = () => (existsSync(stub("calls")) ? readFileSync(stub("calls"), "utf8") : "");
const status = () => JSON.parse(readFileSync(join(updateDir(), "status.json"), "utf8"));
const head = () => readFileSync(stub("head"), "utf8").trim();

function checks(sha, runs, code = 200, suites = [["completed", "success"]]) {
  mkdirSync(stub("ci"), { recursive: true });
  put(`ci/${sha}.check-runs`, JSON.stringify({ total_count: runs.length, check_runs: runs.map(([status, conclusion], i) => ({ name: `job${i}`, status, conclusion })) }));
  put(`ci/${sha}.check-suites`, JSON.stringify({ total_count: suites.length, check_suites: suites.map(([status, conclusion]) => ({ app: { slug: "github-actions" }, status, conclusion })) }));
  put(`ci/${sha}.code`, String(code));
}

const passed = (sha) => checks(sha, [["completed", "success"], ["completed", "success"]]);
const idle = () => put("kos-status", JSON.stringify({ restart: { supported: true, pending: false, busy: [] } }));
const busy = () => put("kos-status", JSON.stringify({ restart: { supported: true, pending: false, busy: ["A chat"] } }));

function request(body = { v: 1, action: "update", at: Date.now(), by: "dashboard" }) {
  mkdirSync(join(updateDir(), "requests"), { recursive: true });
  writeFileSync(requestFile(), typeof body === "string" ? body : JSON.stringify(body));
}

function config(body) {
  mkdirSync(updateDir(), { recursive: true });
  writeFileSync(join(updateDir(), "config.json"), typeof body === "string" ? body : JSON.stringify(body));
}

function tick(cmd = "tick", env = {}) {
  const res = spawnSync(bashPath, [SCRIPT, cmd], {
    encoding: "utf8",
    env: {
      PATH: `${stubDir}:/usr/bin:/bin:/usr/sbin:/sbin`,
      HOME: root,
      KOS_UPDATE_ROOT: root,
      KOS_STUB_STATE: join(root, ".stub"),
      KOS_UPDATE_HEALTH_WAIT: "0",
      ...env,
    },
  });
  return { code: res.status, out: `${res.stdout}${res.stderr}` };
}

/** The hour the nightly update is due now, in the zone the env file gives. */
const thisHour = () => new Date().getUTCHours();

describe.skipIf(!runnable)("scripts/vm/update.sh", { timeout: 60_000 }, () => {
  beforeAll(() => {
    stubDir = mkdtempSync(join(tmpdir(), "kos-vmupdate-stubs-"));
    for (const [name, body] of Object.entries(STUBS)) {
      const file = join(stubDir, name);
      writeFileSync(file, `#!/bin/sh\nstate="$KOS_STUB_STATE"\necho "${name} $*" >>"$state/calls"\n${body}\n`);
      chmodSync(file, 0o755);
    }
  });

  afterAll(() => {
    rmSync(stubDir, { recursive: true, force: true });
  });

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "kos-vmupdate-"));
    mkdirSync(join(root, ".stub"), { recursive: true });
    mkdirSync(join(root, "srv/kos/src/.git"), { recursive: true });
    mkdirSync(join(root, "srv/kos/home"), { recursive: true });
    mkdirSync(join(root, "usr/local/bin"), { recursive: true });
    writeFileSync(join(root, "srv/kos/env"), `KOS_DASHBOARD_TOKEN=${TOKEN}\nTZ=UTC\n`);
    writeFileSync(join(root, "srv/kos/compose.env"), "KOS_ENV_FILE=/srv/kos/env\nKOS_HOST_HOME=/srv/kos/home\n");
    writeFileSync(join(root, "srv/kos/.built-commit"), `${OLD}\n`);
    writeFileSync(join(root, "usr/local/bin/kosc"), KOSC);
    chmodSync(join(root, "usr/local/bin/kosc"), 0o755);
    put("head", `${OLD}\n`);
    put("remote", `${NEW}\n`);
    put("local-image", "sha256:image-of-old\n");
    put("running-image", "sha256:image-of-old\n");
    put("running-rev", `${OLD}\n`);
    put("compose.json", JSON.stringify(GOOD_COMPOSE));
    put("changed", "packages/ui/src/App.tsx\npackages/harness/src/index.ts\n");
    // Off by default here, so only a request starts an update unless a test turns the night on.
    config({ v: 1, enabled: false, hour: 4 });
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it("updates on a request once the checks passed and KOS is idle, and keeps the image before", () => {
    passed(NEW);
    idle();
    request();
    const { code, out } = tick();
    expect(code, out).toBe(0);
    expect(head()).toBe(NEW);
    expect(calls()).toMatch(/kosc build[\s\S]*kosc up -d --no-build/);
    expect(readFileSync(stub("tagged"), "utf8").trim()).toBe("sha256:image-of-old kos:previous");
    expect(readFileSync(join(root, "srv/kos/.built-commit"), "utf8").trim()).toBe(NEW);
    expect(existsSync(requestFile())).toBe(false);
    const s = status();
    expect(s).toMatchObject({ v: 1, state: "idle", enabled: false, hour: 4, tz: "UTC", branch: "main", available: null, requested: null });
    expect(s.last).toMatchObject({ result: "updated", from: OLD, to: NEW, error: null });
    expect(out).toContain("update asked for by dashboard");
    // The token goes to curl on its stdin, never on a command line.
    expect(calls()).not.toContain(TOKEN);
    expect(readFileSync(stub("curl-config"), "utf8")).toContain(`Authorization: Bearer ${TOKEN}`);
    // KOS's home is read and written as KOS.
    expect(calls()).toMatch(/setpriv --reuid=10001 --regid=10001 --clear-groups --inh-caps=-all --bounding-set=-all --no-new-privs --reset-env -- .*head -c 1025 -- .*requests\/request\.json/);
    // What KOS wrote is parsed as KOS too.
    expect(calls()).toMatch(/setpriv .* -- (timeout 10 )?jq -er --argjson now/);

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
    expect(existsSync(stub("tagged"))).toBe(false);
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
    expect(status().last.error).toContain("failed to build before");
    // Update now tries it again.
    rmSync(stub("build-fails"));
    request();
    tick();
    expect(status().last).toMatchObject({ result: "updated", to: NEW });
  });

  it("builds but does not start KOS when it is not running", () => {
    passed(NEW);
    request();
    tick();
    expect(calls()).toContain("kosc build");
    expect(calls()).not.toContain("kosc up");
    expect(status().last).toMatchObject({ result: "built", to: NEW });
  });

  it("says the update before the restart, for the KOS that starts to read", () => {
    passed(NEW);
    idle();
    // KOS never comes back healthy: the restart was still said first, then the failure.
    writeFileSync(join(root, "usr/local/bin/kosc"), KOSC.replace('touch "$state/kos-healthy"', "true"));
    rmSync(stub("kos-healthy"), { force: true });
    request();
    tick();
    expect(status().last).toMatchObject({ result: "failed", to: NEW });
    expect(status().last.error).toContain("Going back");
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
    ["a privileged service", (c) => (c.services.kos.privileged = true), "kos: privileged"],
    ["the host's process space", (c) => (c.services.kos.pid = "host"), "kos: pid: host"],
    ["the host's network", (c) => (c.services.kos.network_mode = "host"), "kos: network_mode: host"],
    ["a capability", (c) => (c.services.kos.cap_add = ["SYS_ADMIN"]), "kos: cap_add SYS_ADMIN"],
    ["a device", (c) => (c.services.kos.devices = [{ source: "/dev/sda" }]), "kos: devices"],
    ["the Docker socket", (c) => c.services.kos.volumes.push({ type: "bind", source: "/var/run/docker.sock", target: "/s" }), "kos: a mount of /var/run/docker.sock"],
    ["a named volume", (c) => c.services.kos.volumes.push({ type: "volume", source: "kos-home", target: "/h" }), "kos: named volume kos-home"],
    ["build entitlements", (c) => (c.services.kos.build.entitlements = ["security.insecure"]), "kos: build entitlements"],
    ["another build context", (c) => (c.services.kos.build.additional_contexts = { root: "/" }), "kos: build additional_contexts"],
    ["an unconfined profile", (c) => (c.services.kos.security_opt = ["seccomp=unconfined"]), "kos: security_opt seccomp=unconfined"],
  ])("refuses to build or start a Compose project with %s", (_what, change, words) => {
    const compose = structuredClone(GOOD_COMPOSE);
    change(compose);
    put("compose.json", JSON.stringify(compose));
    passed(NEW);
    idle();
    request();
    tick();
    expect(calls()).not.toMatch(/kosc (build|up)/);
    expect(status().last.result).toBe("held");
    expect(status().last.error).toContain(words);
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

  it("updates by hand with kos-update now", () => {
    passed(NEW);
    idle();
    const { code, out } = tick("now");
    expect(code, out).toBe(0);
    expect(head()).toBe(NEW);
  });
});
