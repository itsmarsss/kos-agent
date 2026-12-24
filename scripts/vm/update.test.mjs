// scripts/vm/update.sh against a fake machine: a temporary root
// (KOS_UPDATE_ROOT) and stubs on PATH for git, GitHub's API and KOS's own
// (curl), Docker, kosc and setpriv. The stubs keep their state under
// <root>/.stub, so a second tick sees what the first one did.
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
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

// The image store Docker and kosc share: <state>/tags/<name> holds the id
// kos:<name> names. An image whose last tag moves away stays, untagged, on
// the classic store (<state>/untagged) and is gone at once on the containerd
// image store (<state>/containerd), as on a VM whose Docker uses it. An
// image's commit label is read off its id: sha256:image-of-<commit>. An image
// is in use while KOS's container (<state>/running-image) or the boot check's
// throwaway one (<state>/boot-image) is on it.
const STORE = `in_use() { [ "$(cat "$state/running-image" 2>/dev/null)" = "$1" ] || [ "$(cat "$state/boot-image" 2>/dev/null)" = "$1" ]; }
named() { cat "$state"/tags/* 2>/dev/null | grep -qx "$1"; }
exists() { named "$1" || grep -qx "$1" "$state/untagged" 2>/dev/null; }
forget() { grep -vx "$1" "$state/untagged" >"$state/untagged.new" 2>/dev/null; mv -f "$state/untagged.new" "$state/untagged"; }
image_id() { case "$1" in sha256:*) exists "$1" && echo "$1" ;; *) cat "$state/tags/\${1#kos:}" 2>/dev/null ;; esac; }
orphan() { [ -z "$1" ] || named "$1" || [ -e "$state/containerd" ] || echo "$1" >>"$state/untagged"; }
set_tag() { was=$(cat "$state/tags/$1" 2>/dev/null); echo "$2" >"$state/tags/$1"; forget "$2"; orphan "$was"; }
no_image() { echo "Error response from daemon: No such image: $1" >&2; exit 1; }`;

// Each stub: $state is <root>/.stub of the test that runs it; every call is logged to $state/calls.
const STUBS = {
  id: `[ "$1" = -u ] && echo 0 || /usr/bin/id "$@"`,
  // Runs what follows "--", as setpriv does once it has dropped to the uid.
  setpriv: `while [ $# -gt 0 ] && [ "$1" != -- ]; do shift; done; shift; exec "$@"`,
  // Held while <state>/locked exists, as flock -n is while another updater holds the file.
  flock: `[ ! -e "$state/locked" ]`,
  // Options before the command (-c, -C) are taken as given; the test checks them in the calls.
  git: `while [ $# -gt 0 ]; do case "$1" in -c) shift 2 ;; -C) src="$2"; shift 2 ;; *) break ;; esac; done
case "$1" in
  status) [ -e "$state/dirty" ] && echo " M package.json"; true ;;
  symbolic-ref) [ -e "$state/detached" ] || echo main ;;
  remote) echo "$(cat "$state/origin" 2>/dev/null || echo ${REPO})" ;;
  fetch) [ ! -e "$state/offline" ] ;;
  rev-parse) for a; do r="$a"; done
    case "$r" in HEAD) cat "$state/head" ;; refs/remotes/origin/*) cat "$state/remote" ;; *) exit 1 ;; esac ;;
  merge-base) [ ! -e "$state/diverged" ] ;;
  rev-list) echo 3 ;;
  # A merge writes the working tree, under whatever umask git was run with.
  merge) for a; do c="$a"; done; echo "$c" >"$state/head"; mkdir -p "$src/merged-dir"; echo merged >"$src/merged-dir/file" ;;
  # --raw -z: <state>/raw as it is, else a plain change of each line of <state>/changed.
  diff) [ -e "$state/diff-fails" ] && exit 128
    if [ -e "$state/raw" ]; then cat "$state/raw"; else while IFS= read -r f; do printf ':100644 100644 0000000 0000000 M\\0%s\\0' "$f"; done <"$state/changed"; fi ;;
  *) exit 1 ;;
esac`,
  // GitHub: <state>/ci/<sha> is the answer, <sha>.code its status (200 unless said).
  // KOS: <state>/kos-status answers /api/status, <state>/kos-healthy /api/health; down without them.
  curl: `out=/dev/stdout; url=""; config=""
while [ $# -gt 0 ]; do case "$1" in -o) out="$2"; shift ;; -w|-H|-m) shift ;; -K) config=1; shift ;; http*) url="$1" ;; esac; shift; done
[ -n "$config" ] && cat >>"$state/curl-config"
case "$url" in
  https://api.github.com/*) kind=\${url##*/}; kind=\${kind%%[?]*}; sha=\${url%/check-*}; sha=\${sha##*/}; page=\${url##*page=}
    echo "$url" >>"$state/github"
    code=$(cat "$state/ci/$sha.code" 2>/dev/null || echo 200)
    # <sha>.<kind>.<page> for a later page; <sha>.<kind> is the first.
    if [ -e "$state/ci/$sha.$kind.$page" ]; then cat "$state/ci/$sha.$kind.$page" >"$out"
    elif [ "$page" = 1 ]; then cat "$state/ci/$sha.$kind" >"$out" 2>/dev/null || echo '{}' >"$out"
    else echo '{}' >"$out"; fi
    printf %s "$code" ;;
  http://127.0.0.1:4317/api/status) [ -e "$state/kos-status" ] || exit 7; cat "$state/kos-status" ;;
  http://127.0.0.1:4317/api/health) [ -e "$state/kos-healthy" ] || exit 22; echo '{"ok":true}' ;;
  *) exit 6 ;;
esac`,
  docker: `. "$(dirname "$0")/store.sh"
case "$1 $2" in
  # <state>/other-ids: a store that names an image one way in a container and another under its tag.
  # The boot check's throwaway container: it runs the image until removed, unless <state>/boot-crashes;
  # it answers unless <state>/boot-silent. Its token comes in docker's environment, never in argv.
  # <state>/boot-label is the label it was made with: a container of that name without one is somebody else's.
  "inspect --type") [ -e "$state/boot-image" ] || exit 1; cat "$state/boot-label" 2>/dev/null; true ;;
  "rm -f") rm -f "$state/boot-image" "$state/boot-up" "$state/boot-label" ;;
  "run -d") for a; do t="$a"; done
    [ ! -e "$state/boot-image" ] || { echo "Error response from daemon: Conflict. The container name is already in use" >&2; exit 125; }
    id=$(image_id "$t") || no_image "$t"
    echo "$id" >"$state/boot-image"; printenv KOS_DASHBOARD_TOKEN >"$state/boot-token"
    case " $* " in *" --label kos.boot-check=1 "*) echo 1 >"$state/boot-label" ;; esac
    [ -e "$state/boot-crashes" ] || touch "$state/boot-up"
    # A stop of the updater while the container is up.
    [ ! -e "$state/boot-kills" ] || kill -TERM "$PPID"
    echo c0ffee ;;
  "exec kos-boot-check") [ -e "$state/boot-up" ] && [ ! -e "$state/boot-silent" ] ;;
  "logs --tail") if [ "$4" = kos ]; then echo "KOS: the vault could not be read"; else echo "Error [ERR_MODULE_NOT_FOUND]: Cannot find package '/app/packages/harness/node_modules/@kos/browser/index.js'"; fi ;;
  "inspect -f") case "$3" in *State.Running*) [ -e "$state/boot-up" ] && echo true || echo false ;;
      *Labels*) cat "$state/running-rev" 2>/dev/null ;;
      *) [ -e "$state/running-image" ] || exit 1
        if [ -e "$state/other-ids" ]; then sed 's/image-of/manifest-of/' "$state/running-image"; else cat "$state/running-image"; fi ;;
    esac ;;
  "image inspect") for a; do t="$a"; done
    id=$(image_id "$t") || no_image "$t"
    case "$*" in *Labels*) echo "\${id#sha256:image-of-}"; exit 0 ;; esac
    case "$*" in *RepoTags*) cat "$state"/tags/* | grep -cx "$id"; exit 0 ;; esac
    echo "$id" ;;
  # By id: an untagged image, or one a single tag names, unless a container uses it. By name: the tag, and the image with its last one.
  "image rm") case "$3" in
      sha256:*) exists "$3" || no_image "$3"
        ! in_use "$3" || exit 1
        for f in "$state"/tags/*; do [ "$(cat "$f")" != "$3" ] || rm "$f"; done
        forget "$3"; echo "$3" >>"$state/removed" ;;
      *) was=$(image_id "$3") || no_image "$3"
        # The last name of an image a container uses (running or stopped) is refused without force, on both stores; else the image goes with it.
        if [ "$(cat "$state"/tags/* | grep -cx "$was")" = 1 ] && in_use "$was"; then
          echo "Error response from daemon: conflict: unable to remove repository reference \"$3\" (must force) - container c0ffee is using its referenced image" >&2; exit 1
        fi
        rm "$state/tags/\${3#kos:}" ;;
    esac ;;
  "tag "*) [ ! -e "$state/tag-fails" ] || { echo "Error response from daemon: the image store is not answering" >&2; exit 1; }
    id=$(image_id "$2") || no_image "$2"; set_tag "\${3#kos:}" "$id" ;;
  *) exit 1 ;;
esac`,
};

const KOSC = `#!/bin/sh
state="$KOS_STUB_STATE"
echo "kosc $*" >>"$state/calls"
case "$1" in
  config) cat "$state/compose.json" ;;
  build) . "$KOS_STUB_STORE"
    [ -e "$state/build-killed" ] && { set_tag local "sha256:image-of-$(cat "$state/head")"; kill -TERM "$PPID"; exit 143; }
    [ -e "$state/build-fails" ] && { echo "ERR_PNPM_LOCKFILE: the lockfile is out of date"; exit 1; }
    set_tag local "sha256:image-of-$(cat "$state/head")"
    # A build that names its image and then fails, as one of two services' can.
    [ -e "$state/build-fails-late" ] && { echo "ERR: the second image did not build"; exit 1; }; true ;;
  up) id=$(cat "$state/tags/local"); echo "$id" >"$state/running-image"; rev=\${id#sha256:image-of-}; [ "$rev" != old ] || rev=${OLD}; echo "$rev" >"$state/running-rev"
    # What KOS's home said as the container was made: the KOS that starts reads it.
    cp "$KOS_UPDATE_ROOT/srv/kos/home/.kos/update/status.json" "$state/status-at-up" 2>/dev/null
    [ -e "$state/up-fails-once" ] && { rm "$state/up-fails-once"; echo "ERR: the container was made and did not start"; exit 1; }
    # <state>/up-fails-nth: the one call of these that fails, counted from 1.
    n=$(( $(cat "$state/up-count" 2>/dev/null || echo 0) + 1 )); echo "$n" >"$state/up-count"
    [ "$(cat "$state/up-fails-nth" 2>/dev/null)" != "$n" ] || { echo "ERR: the container was made and did not start"; exit 1; }
    [ -e "$state/up-fails" ] && { echo "ERR: the container was made and did not start"; exit 1; }
    # KOS answers on every image but those <state>/unhealthy lists.
    if grep -qx "$id" "$state/unhealthy" 2>/dev/null; then rm -f "$state/kos-healthy"; else touch "$state/kos-healthy"; fi ;;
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
/** The id kos:<name> names in the fake image store, or null. */
const tagged = (name) => (existsSync(stub(`tags/${name}`)) ? readFileSync(stub(`tags/${name}`), "utf8").trim() : null);
const hostState = () => readFileSync(join(root, "var/lib/kos-update/state"), "utf8");
const modeOf = (p) => (statSync(join(root, p)).mode & 0o777).toString(8);
const untagged = () => (existsSync(stub("untagged")) ? readFileSync(stub("untagged"), "utf8") : "");
const builtMark = () => (existsSync(join(root, "srv/kos/.built-commit")) ? readFileSync(join(root, "srv/kos/.built-commit"), "utf8").trim() : null);
let asked = 0;
/** Another Update now: a request the updater has not taken before. */
const requestAgain = () => request({ v: 1, action: "update", at: Date.now() + ++asked, by: "dashboard" });
const STORES = ["classic", "containerd"];
/** The image store of the fake Docker: classic unless said. */
const store = (kind) => kind === "containerd" && put("containerd", "");

function checks(sha, runs, code = 200, suites = [["completed", "success"]]) {
  mkdirSync(stub("ci"), { recursive: true });
  put(`ci/${sha}.check-runs`, JSON.stringify({ total_count: runs.length, check_runs: runs.map(([status, conclusion], i) => ({ name: `job${i}`, status, conclusion })) }));
  put(`ci/${sha}.check-suites`, JSON.stringify({ total_count: suites.length, check_suites: suites.map(([status, conclusion]) => ({ app: { slug: "github-actions" }, status, conclusion })) }));
  put(`ci/${sha}.code`, String(code));
}

const passed = (sha) => checks(sha, [["completed", "success"], ["completed", "success"]]);
/** KOS answers, with these chats mid-turn. */
function answering(chats) {
  put("kos-status", JSON.stringify({ restart: { supported: true, pending: false, busy: chats } }));
  put("kos-healthy", "");
}
const idle = () => answering([]);
const busy = () => answering(["A chat"]);

function request(body = { v: 1, action: "update", at: Date.now(), by: "dashboard" }) {
  mkdirSync(join(updateDir(), "requests"), { recursive: true });
  writeFileSync(requestFile(), typeof body === "string" ? body : JSON.stringify(body));
}

function config(body) {
  mkdirSync(updateDir(), { recursive: true });
  writeFileSync(join(updateDir(), "config.json"), typeof body === "string" ? body : JSON.stringify(body));
}

/** One run of the updater; `umask` is the one it is started under, as a systemd unit's UMask= sets it. */
function tick(cmd = "tick", env = {}, umask = "022") {
  const res = spawnSync("sh", ["-c", `umask ${umask}; exec "$@"`, "sh", bashPath, SCRIPT, cmd], {
    encoding: "utf8",
    env: {
      PATH: `${stubDir}:/usr/bin:/bin:/usr/sbin:/sbin`,
      HOME: root,
      KOS_UPDATE_ROOT: root,
      KOS_STUB_STATE: join(root, ".stub"),
      KOS_STUB_STORE: join(stubDir, "store.sh"),
      KOS_UPDATE_HEALTH_WAIT: "0",
      // The room an update needs is its own test's: the others pass on a machine with a full disk.
      KOS_UPDATE_MIN_FREE_KB: "0",
      KOS_UPDATE_BOOT_WAIT: "0",
      KOS_UPDATE_BOOT_SETTLE: "0",
      KOS_UPDATE_OWNER_UID: String(process.getuid()),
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
    writeFileSync(join(stubDir, "store.sh"), `${STORE}\n`);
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
    mkdirSync(join(root, ".stub/tags"), { recursive: true });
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
    put("tags/local", "sha256:image-of-old\n");
    put("running-image", "sha256:image-of-old\n");
    put("running-rev", `${OLD}\n`);
    put("compose.json", JSON.stringify(GOOD_COMPOSE));
    put("changed", "packages/ui/src/App.tsx\npackages/harness/src/index.ts\n");
    // What setup.sh deploys and seals by hand: the Compose file kosc runs, and the checkout's git config and hooks.
    mkdirSync(join(root, "srv/kos/deploy"), { recursive: true });
    writeFileSync(join(root, "srv/kos/deploy/docker-compose.yml"), "services: {}\n");
    mkdirSync(join(root, "srv/kos/src/.git/hooks"), { recursive: true });
    writeFileSync(join(root, "srv/kos/src/.git/config"), `[core]\n\trepositoryformatversion = 0\n[remote "origin"]\n\turl = ${REPO}\n`);
    writeFileSync(join(root, "srv/kos/src/.git/hooks/pre-commit.sample"), "#!/bin/sh\n");
    const sealed = tick("seal");
    expect(sealed.code, sealed.out).toBe(0);
    rmSync(stub("calls"));
    // Off by default here, so only a request starts an update unless a test turns the night on.
    config({ v: 1, enabled: false, hour: 4 });
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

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
    // The token goes to curl on its stdin, never on a command line.
    expect(calls()).not.toContain(TOKEN);
    expect(readFileSync(stub("curl-config"), "utf8")).toContain(`Authorization: Bearer ${TOKEN}`);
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
    tick();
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

  it("boot-check says whether an image starts, by its exit code, and leaves no container", () => {
    const good = tick("boot-check");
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
