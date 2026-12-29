// scripts/vm/update.sh against a fake machine: a temporary root
// (KOS_UPDATE_ROOT) and stubs on PATH for git, GitHub's API and KOS's own
// (curl), Docker, kosc and setpriv. The stubs keep their state under
// <root>/.stub, so a second tick sees what the first one did.
// The updater's two test files share it.
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, afterEach, beforeAll, beforeEach, expect } from "vitest";

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), "update.sh");
export const OLD = "1111111111111111111111111111111111111111";
export const NEW = "2222222222222222222222222222222222222222";
export const TOKEN = "f00dfeedf00dfeedf00dfeedf00dfeedf00dfeedf00dfeedf00dfeedf00dfeed";
export const REPO = "https://github.com/example/kos-agent.git";
// KOS's own Compose project, as `docker compose config --format json` resolves it on the VM.
export const GOOD_COMPOSE = {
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
export const runnable = process.platform !== "win32" && bashPath !== "" && spawnSync("jq", ["--version"]).status === 0;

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
export const STUBS = {
  id: `[ "$1" = -u ] && echo 0 || /usr/bin/id "$@"`,
  // Runs what follows "--", as setpriv does once it has dropped to the uid.
  // <state>/networks-unread: the look at the project's networks fails.
  setpriv: `[ ! -e "$state/networks-unread" ] || case "$*" in *.networks*) exit 5 ;; esac
while [ $# -gt 0 ] && [ "$1" != -- ]; do shift; done; shift; exec "$@"`,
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
  // KOS's port on the machine: open while <state>/kos-healthy says KOS is up, unless <state>/unpublished.
  curl: `out=/dev/stdout; url=""
while [ $# -gt 0 ]; do case "$1" in -o) out="$2"; shift ;; -w|-H|-m) shift ;; http*) url="$1" ;; esac; shift; done
case "$url" in
  https://api.github.com/*/actions/workflows/ci.yml/runs*) echo "$url" >>"$state/github"; event=\${url##*event=}; event=\${event%%&*}
    cat "$state/ci/full.$event" >"$out" 2>/dev/null || echo '{"workflow_runs":[]}' >"$out"
    cat "$state/ci/full.code" 2>/dev/null || printf 200 ;;
  https://api.github.com/*) kind=\${url##*/}; kind=\${kind%%[?]*}; sha=\${url%/check-*}; sha=\${sha##*/}; page=\${url##*page=}
    echo "$url" >>"$state/github"
    code=$(cat "$state/ci/$sha.code" 2>/dev/null || echo 200)
    # <sha>.<kind>.<page> for a later page; <sha>.<kind> is the first.
    if [ -e "$state/ci/$sha.$kind.$page" ]; then cat "$state/ci/$sha.$kind.$page" >"$out"
    elif [ "$page" = 1 ]; then cat "$state/ci/$sha.$kind" >"$out" 2>/dev/null || echo '{}' >"$out"
    else echo '{}' >"$out"; fi
    printf %s "$code" ;;
  http://127.0.0.1:4317/api/health) [ -e "$state/kos-healthy" ] && [ ! -e "$state/unpublished" ] || exit 7; echo '{"error":"unauthorized"}' >"$out" ;;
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
  # What kos_get asks inside KOS: <state>/kos-status answers /api/status, <state>/kos-healthy /api/health; down without them. <state>/misses-one: one health check gets no answer.
  "exec kos") for a; do path="$a"; done
    case "$path" in
      /api/status) [ -e "$state/kos-status" ] || exit 1; cat "$state/kos-status" ;;
      /api/health) [ -e "$state/kos-healthy" ] || exit 1; [ ! -e "$state/misses-one" ] || { rm "$state/misses-one"; exit 1; }; echo '{"ok":true}' ;;
      *) exit 1 ;;
    esac ;;
  "exec kos-boot-check") [ -e "$state/boot-up" ] && [ ! -e "$state/boot-silent" ] ;;
  "logs --tail") if [ "$4" = kos ]; then echo "KOS: the vault could not be read"; else echo "Error [ERR_MODULE_NOT_FOUND]: Cannot find package '/app/packages/harness/node_modules/@kos/browser/index.js'"; fi ;;
  "inspect -f") case "$3" in
      # <state>/running-own: the owner's own Compose file KOS's container was started with, by its label.
      *kos.own-compose*) [ ! -e "$state/running-image" ] || echo "true $(cat "$state/running-own" 2>/dev/null)" ;;
      *State.Running*) [ -e "$state/boot-up" ] && echo true || echo false ;;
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
  # The networks of the machine: <state>/networks, one a line; no answer at all while <state>/docker-down exists.
  "network ls") [ ! -e "$state/docker-down" ] ;;
  "network inspect") for a; do n="$a"; done; grep -qx "$n" "$state/networks" 2>/dev/null || { echo "Error response from daemon: network $n not found" >&2; exit 1; } ;;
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

export const KOSC = `#!/bin/sh
state="$KOS_STUB_STATE"
echo "kosc $*" >>"$state/calls"
# <state>/refused: why kosc will not read the owner's own Compose file.
[ ! -e "$state/refused" ] || { cat "$state/refused" >&2; exit 1; }
# The hash of that file, which KOS's container is labelled with; a kosc from before it (<state>/old-kosc) has none.
file="$KOS_UPDATE_ROOT/srv/kos/deploy/docker-compose.local.yml"; own=""
[ -e "$state/old-kosc" ] || [ ! -f "$file" ] || own=$(openssl dgst -sha256 -r "$file" | cut -d' ' -f1)
case "$1" in
  config) jq -c --arg own "$own" '.services.kos.labels = {"kos.own-compose": $own}' "$state/compose.json" ;;
  build) . "$KOS_STUB_STORE"
    [ -e "$state/build-killed" ] && { set_tag local "sha256:image-of-$(cat "$state/head")"; kill -TERM "$PPID"; exit 143; }
    [ -e "$state/build-fails" ] && { echo "ERR_PNPM_LOCKFILE: the lockfile is out of date"; exit 1; }
    set_tag local "sha256:image-of-$(cat "$state/head")"
    # A build that names its image and then fails, as one of two services' can.
    [ -e "$state/build-fails-late" ] && { echo "ERR: the second image did not build"; exit 1; }; true ;;
  up) id=$(cat "$state/tags/local"); echo "$id" >"$state/running-image"; rev=\${id#sha256:image-of-}; [ "$rev" != old ] || rev=${OLD}; echo "$rev" >"$state/running-rev"; echo "$own" >"$state/running-own"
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

export let stubDir;
export let root;

export const stub = (name) => join(root, ".stub", name);
export const put = (name, body) => writeFileSync(stub(name), body);
export const updateDir = () => join(root, "srv/kos/home/.kos/update");
export const requestFile = () => join(updateDir(), "requests/request.json");
export const calls = () => (existsSync(stub("calls")) ? readFileSync(stub("calls"), "utf8") : "");
export const status = () => JSON.parse(readFileSync(join(updateDir(), "status.json"), "utf8"));
export const head = () => readFileSync(stub("head"), "utf8").trim();
/** The id kos:<name> names in the fake image store, or null. */
export const tagged = (name) => (existsSync(stub(`tags/${name}`)) ? readFileSync(stub(`tags/${name}`), "utf8").trim() : null);
export const hostState = () => readFileSync(join(root, "var/lib/kos-update/state"), "utf8");
export const modeOf = (p) => (statSync(join(root, p)).mode & 0o777).toString(8);
export const untagged = () => (existsSync(stub("untagged")) ? readFileSync(stub("untagged"), "utf8") : "");
export const builtMark = () => (existsSync(join(root, "srv/kos/.built-commit")) ? readFileSync(join(root, "srv/kos/.built-commit"), "utf8").trim() : null);
let asked = 0;
/** Another Update now: a request the updater has not taken before. */
export const requestAgain = () => request({ v: 1, action: "update", at: Date.now() + ++asked, by: "dashboard" });
/** A Check now: the same request, asking for a look alone. */
export const requestCheck = () => request({ v: 1, action: "check", at: Date.now() + ++asked, by: "dashboard" });
export const STORES = ["classic", "containerd"];
/** The image store of the fake Docker: classic unless said. */
export const store = (kind) => kind === "containerd" && put("containerd", "");

export function checks(sha, runs, code = 200, suites = [["completed", "success"]]) {
  mkdirSync(stub("ci"), { recursive: true });
  put(`ci/${sha}.check-runs`, JSON.stringify({ total_count: runs.length, check_runs: runs.map(([status, conclusion, name, app = 15368], i) => ({ name: name ?? `job${i}`, app: { id: app }, status, conclusion })) }));
  put(`ci/${sha}.check-suites`, JSON.stringify({ total_count: suites.length, check_suites: suites.map(([status, conclusion, app = 15368]) => ({ app: { id: app }, status, conclusion })) }));
  put(`ci/${sha}.code`, String(code));
}

/** The newest finished full run of CI on main, of the night or by hand. */
export function fullRun(conclusion, event = "schedule", at = "2026-12-20T06:17:00Z") {
  mkdirSync(stub("ci"), { recursive: true });
  put(`ci/full.${event}`, JSON.stringify({ workflow_runs: [{ created_at: at, status: "completed", conclusion }] }));
}

export const passed = (sha) => checks(sha, [["completed", "success"], ["completed", "success"]]);
/** KOS answers, with these chats mid-turn. */
function answering(chats) {
  put("kos-status", JSON.stringify({ restart: { supported: true, pending: false, busy: chats } }));
  put("kos-healthy", "");
}
export const idle = () => answering([]);
export const busy = () => answering(["A chat"]);

export function request(body = { v: 1, action: "update", at: Date.now(), by: "dashboard" }) {
  mkdirSync(join(updateDir(), "requests"), { recursive: true });
  writeFileSync(requestFile(), typeof body === "string" ? body : JSON.stringify(body));
}

export function config(body) {
  mkdirSync(updateDir(), { recursive: true });
  writeFileSync(join(updateDir(), "config.json"), typeof body === "string" ? body : JSON.stringify(body));
}

/** One run of the updater; `umask` is the one it is started under, as a systemd unit's UMask= sets it. */
export function tick(cmd = "tick", env = {}, umask = "022") {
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
export const thisHour = () => new Date().getUTCHours();

/** The fake machine: the stubs once for the file, a fresh root for each test. */
export function fakeMachine() {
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
}
