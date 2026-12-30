// scripts/vm/setup.sh against a fake machine: a temporary root (KOS_SETUP_ROOT)
// and stubs on PATH for everything that installs, mounts, signs in or builds.
// The stubs keep their state under <root>/.stub, so a second run sees what
// the first one did. Checks the plan, the files, the refusals and idempotence.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), "setup.sh");
const UPDATER = join(dirname(fileURLToPath(import.meta.url)), "update.sh");
const DOCKER_FPR = "9DC858229FC7DD38854AE2D88D81803C0EBFCD88";
const TAILSCALE_FPR = "2596A99EAAB33821893C0A79458CA832957F5868";
const AUTHKEY = "tskey-auth-k3epTh1sSecret";
const HEAD = "1111111111111111111111111111111111111111";
const EXTRA_FPR = "ABCDEF0123456789ABCDEF0123456789ABCDEF01";
const REPO = "https://github.com/itsmarsss/kos-agent.git";

const bashPath = spawnSync("sh", ["-c", "command -v bash"], { encoding: "utf8" }).stdout.trim();
const runnable = process.platform !== "win32" && bashPath !== "" && spawnSync("jq", ["--version"]).status === 0;

// Each stub: $state is <root>/.stub of the test that runs it; every call is logged to $state/calls.
const STUBS = {
  id: `[ "$1" = -u ] && echo 0 || /usr/bin/id "$@"`,
  dpkg: `echo "\${FAKE_ARCH:-arm64}"`,
  "dpkg-query": `for a; do p="$a"; done; [ -e "$state/pkg/$p" ] && printf installed || exit 1`,
  "apt-get": `case " $* " in *" install "*) for a; do case "$a" in -*|install) ;; *) touch "$state/pkg/$a" ;; esac; done ;; esac`,
  curl: `while [ $# -gt 0 ]; do case "$1" in -o) out="$2"; shift ;; http*) url="$1" ;; esac; shift; done
case "$url" in *docker*) fpr=${DOCKER_FPR} ;; *tailscale*) fpr=${TAILSCALE_FPR} ;; esac
[ -n "\${FAKE_BAD_KEY:-}" ] && fpr=0000000000000000000000000000000000000000
echo "KEY $fpr" >"$out"
[ -n "\${FAKE_EXTRA_KEY:-}" ] && echo "KEY ${EXTRA_FPR}" >>"$out"; true`,
  // A key file is lines of "KEY <fingerprint>"; each key gets a subkey, as real ones do.
  gpg: `mode=""; for a; do case "$a" in --show-keys|--import|--export) mode="$a" ;; esac; f="$a"; done
case "$mode" in
  --show-keys) awk '$1 == "KEY" { print "pub:u:4096:1:" $2 ":"; print "fpr:::::::::" $2 ":"; print "sub:u:4096:1:x:"; print "fpr:::::::::5AB" substr($2, 4) ":" }' "$f" ;;
  --import) cat "$f" >>"$GNUPGHOME/ring" ;;
  --export) grep -x "KEY $f" "$GNUPGHOME/ring" ;;
esac`,
  // Units are on while <state>/unit-<name> exists; Docker is the bare name.
  systemctl: `for a; do u="$a"; done
case "$1" in
  is-active|is-enabled) [ -e "$state/unit-$u" ] ;;
  enable) touch "$state/unit-$u" ;;
  disable) rm -f "$state/unit-$u" ;;
  daemon-reload) true ;;
esac`,
  // Runs what follows "--", as setpriv does once it has dropped to the uid.
  setpriv: `while [ $# -gt 0 ] && [ "$1" != -- ]; do shift; done; shift; exec "$@"`,
  flock: `true`,
  // Runs what follows "--", as sudo -u does once it is that user.
  sudo: `while [ $# -gt 0 ] && [ "$1" != -- ]; do shift; done; shift; exec "$@"`,
  getent: `case "$1 $2" in
  "group docker") echo "docker:x:999:" ;;
  "passwd alice") echo "alice:x:1000:1000::/home/alice:/bin/bash" ;;
  "passwd 10001"|"group 10001") [ -e "$state/user-10001" ] && echo "kosupd:x:10001:10001::/nonexistent:/usr/sbin/nologin" || exit 2 ;;
  *) exit 2 ;;
esac`,
  useradd: `touch "$state/user-10001"`,
  groupadd: `true`,
  timedatectl: `echo Europe/Berlin`,
  ss: `true`,
  findmnt: `cat "$state/mounted" 2>/dev/null`,
  mount: `echo "/dev/loop0 ext4" >"$state/mounted"`,
  fallocate: `for a; do f="$a"; done; : >"$f"`,
  "mkfs.ext4": `[ -z "\${FAKE_MKFS_FAIL:-}" ] || exit 1; for a; do f="$a"; done; echo EXT4 >"$f"`,
  blkid: `for a; do f="$a"; done; grep -q EXT4 "$f" 2>/dev/null && echo ext4 || exit 2`,
  // A -R chown makes the checkout root's whole: it is foreign while <state>/foreign-src exists.
  find: `[ -e "$state/foreign-src" ] && echo "$1/.git"; true`,
  chown: `{ [ "$1" = -R ] || [ "$1" = -hR ]; } && { rm -f "$state/foreign-src"; shift; }
mkdir -p "$state/owner"; echo "$1" >"$state/owner/$(echo "$2" | tr / _)"`,
  stat: `for a; do p="$a"; done
owner=$(cat "$state/owner/$(echo "$p" | tr / _)" 2>/dev/null || echo 0:0)
mode=$(/usr/bin/stat -c %a "$p" 2>/dev/null || /usr/bin/stat -f %Lp "$p")
echo "$owner $mode"`,
  docker: `[ "$1" != compose ] || echo "$KOS_OWN_COMPOSE" >"$state/own"
[ -e "$state/pkg/docker-ce-cli" ] || { echo "docker: not found" >&2; exit 127; }
sub=""; for a; do case "$a" in --version|version|image|inspect|tag|build|ps|up|config|rm|run|exec|logs) sub="$sub $a" ;; esac; done
case "$sub" in
  " --version") echo "Docker version 99.0.0" ;;
  " version") [ -e "$state/pkg/docker-compose-plugin" ] ;;
  # <state>/tags/<tag> is the image kos:<tag> names; kos:local's commit label is <state>/image-rev (none unless a
  # test says); KOS's container runs <state>/container-image. A build makes the image <state>/next-image says, and
  # labels it with the commit while <state>/labelled exists. An image that loses its last name to a tag is in
  # <state>/nameless, one removed in <state>/removed; the last name of <state>/used-image is refused.
  " image inspect") for a; do ref="$a"; done; [ -e "$state/tags/\${ref#kos:}" ] || exit 1
    case "$*" in *.Id*) cat "$state/tags/\${ref#kos:}" ;; *Labels*) cat "$state/image-rev" 2>/dev/null ;; esac ;;
  " image rm") for a; do ref="$a"; done; f="$state/tags/\${ref#kos:}"; id=$(cat "$f") || exit 1
    if [ "$(grep -lxF "$id" "$state"/tags/* | wc -l)" -eq 1 ]; then
      [ "$id" != "$(cat "$state/used-image" 2>/dev/null)" ] || { echo "conflict: container is using it" >&2; exit 1; }
      echo "$id" >>"$state/removed"
    fi
    rm "$f" ;;
  # The updater's throwaway container: up and answering unless <state>/boot-crashes.
  # It carries the updater's label once made; <state>/boot-foreign is somebody else's of that name.
  # Its state is <state>/kos-state, up and healthy unless a test says.
  " inspect") case "$*" in *State.Status*) cat "$state/kos-state" 2>/dev/null || echo "running healthy" ;; *kos.own-compose*) echo "true " ;; *State.Running*) [ -e "$state/boot-crashes" ] && echo false || echo true ;;
      *kos.boot-check*) if [ -e "$state/boot-foreign" ]; then true; elif [ -e "$state/boot-made" ]; then echo 1; else exit 1; fi ;;
      *.Image*) cat "$state/container-image" 2>/dev/null || exit 1 ;; esac ;;
  " rm") rm -f "$state/boot-made" ;;
  " run") touch "$state/boot-made" ;;
  " exec") [ ! -e "$state/boot-crashes" ] ;;
  " logs") echo "Error [ERR_MODULE_NOT_FOUND]: Cannot find package '/app/packages/harness/node_modules/@kos/browser/index.js'" ;;
  " tag") id=$(cat "$state/tags/\${2#kos:}") || exit 1; f="$state/tags/\${3#kos:}"; old=$(cat "$f" 2>/dev/null)
    echo "$id" >"$f"; [ -z "$old" ] || grep -qxF "$old" "$state"/tags/* || echo "$old" >>"$state/nameless" ;;
  # What happens during a build that fails is in <state>/meanwhile, laid over the state.
  " build") if [ -e "$state/build-fails" ]; then [ ! -d "$state/meanwhile" ] || cp -R "$state/meanwhile/." "$state/"; exit 17; fi
    mkdir -p "$state/tags"; cat "$state/next-image" 2>/dev/null >"$state/tags/local" || echo sha256:built >"$state/tags/local"; [ ! -e "$state/labelled" ] || echo "$KOS_VERSION_SHA" >"$state/image-rev" ;;
  " ps") [ -e "$state/running" ] && echo c0ffee || true ;;
  " up") touch "$state/running" ;;
  # The installed kosc reads the real /srv/kos, not this root: the owner's own file is looked for here.
  " config") own="$state/../srv/kos/deploy/docker-compose.local.yml"; labels=""
    [ ! -f "$own" ] || labels=',"labels":{"kos.own-compose":"'$(openssl dgst -sha256 -r "$own" | cut -d' ' -f1)'"}'
    echo '{"services":{"kos":{"build":{"context":"/srv/kos/src"}'"$labels"'}}}' ;;
  *) exit 1 ;;
esac`,
  tailscale: `[ -e "$state/pkg/tailscale" ] || { echo "tailscale: not found" >&2; exit 127; }
case "$1 $2" in
  "version "*) echo 1.99.0 ;;
  "status --json") [ -n "\${FAKE_TS_SILENT:-}" ] && exit 1
    if [ -e "$state/ts-up" ]; then
      certs='["vm.example.ts.net"]'; [ -n "\${FAKE_TS_NOCERTS:-}" ] && certs='[]'
      echo "{\\"BackendState\\":\\"Running\\",\\"Self\\":{\\"DNSName\\":\\"vm.example.ts.net.\\"},\\"CertDomains\\":$certs}"
    else echo '{"BackendState":"NeedsLogin"}'; fi ;;
  "up "*) echo "$*" >"$state/ts-up-args"; for a; do case "$a" in --auth-key=file:*) cp "\${a#--auth-key=file:}" "$state/authkey-seen" ;; esac; done; touch "$state/ts-up" ;;
  "serve status")
    printf '{"TCP":{'; sep=""; for f in "$state"/serve-*; do [ -e "$f" ] || continue; printf '%s"%s":{"HTTPS":true}' "$sep" "\${f##*-}"; sep=,; done
    printf '},"Web":{'; sep=""; for f in "$state"/serve-*; do [ -e "$f" ] || continue; printf '%s"vm.example.ts.net:%s":{"Handlers":{"/":{"Proxy":"%s"}}}' "$sep" "\${f##*-}" "$(cat "$f")"; sep=,; done
    echo '}}' ;;
  "serve --bg") port="\${3#--https=}"; echo "$4" >"$state/serve-$port" ;;
  *) exit 1 ;;
esac`,
  // Tags: <state>/git-remote-tags/<tag> holds the commit; fetch --tags makes them local.
  git: `[ "$1" = -C ] && { dir="$2"; shift 2; }
case "$1" in
  clone) for a; do d="$a"; done; mkdir -p "$d/.git" "$d/scripts/vm"; if [ -e "$state/old-updater" ]; then printf '#!/bin/sh\necho "unknown command" >&2; exit 1\n' >"$d/scripts/vm/update.sh"; else cp "$KOS_UPDATER_SRC" "$d/scripts/vm/update.sh"; fi; printf 'services:\\n  kos: {}\\n' >"$d/docker-compose.yml" ;;
  remote) cat "$state/git-origin" 2>/dev/null || echo ${REPO} ;;
  status) [ -n "\${FAKE_GIT_DIRTY:-}" ] && echo " M package.json" || true ;;
  symbolic-ref) [ -z "\${FAKE_GIT_DETACHED:-}" ] && [ ! -e "$state/git-detached" ] && echo main ;;
  rev-parse)
    for a; do ref="$a"; done
    case "$ref" in
      HEAD) cat "$state/git-head" 2>/dev/null || echo ${HEAD} ;;
      *) cat "$state/git-local-tags/\${ref%"^{commit}"}" 2>/dev/null ;;
    esac ;;
  fetch) case " $* " in *" --tags "*) mkdir -p "$state/git-local-tags"; cp "$state"/git-remote-tags/* "$state/git-local-tags/" 2>/dev/null; true ;; *) exit 1 ;; esac ;;
  checkout) for a; do c="$a"; done; echo "$c" >"$state/git-head"; touch "$state/git-detached" ;;
  ls-remote) printf '%s\\trefs/heads/main\\n' "$(cat "$state/git-remote" 2>/dev/null || cat "$state/git-head" 2>/dev/null || echo ${HEAD})" ;;
  pull) cp "$state/git-remote" "$state/git-head" ;;
  *) exit 1 ;;
esac`,
};

// The stubs are written once: macOS checks every new executable on its first run, slowly.
let stubDir;
let root;

function osRelease(id, version, codename) {
  writeFileSync(join(root, "etc/os-release"), `ID=${id}\nVERSION_ID="${version}"\nVERSION_CODENAME=${codename}\n`);
}

function setup(args, env = {}) {
  const res = spawnSync(bashPath, [SCRIPT, ...args], {
    encoding: "utf8",
    env: {
      PATH: `${stubDir}:/usr/bin:/bin:/usr/sbin:/sbin`,
      HOME: root,
      KOS_SETUP_ROOT: root,
      KOS_STUB_STATE: join(root, ".stub"),
      KOS_UPDATER_SRC: UPDATER,
      // The updater's wait before it asks a new image a second time (update.test.mjs sets it so too); the test of that check keeps the real one.
      KOS_UPDATE_BOOT_SETTLE: "0",
      ...env,
    },
  });
  return { code: res.status, out: `${res.stdout}${res.stderr}` };
}

const planned = (out) => out.split("\n").filter((l) => l.includes("[dry-run]") || l.includes("[do]"));
const calls = () => (existsSync(join(root, ".stub/calls")) ? readFileSync(join(root, ".stub/calls"), "utf8") : "");
const modeOf = (p) => (statSync(join(root, p)).mode & 0o777).toString(8);

// Each case runs the script several times; on a loaded machine that takes a while.
describe.skipIf(!runnable)("scripts/vm/setup.sh", { timeout: 120_000 }, () => {
  beforeAll(() => {
    stubDir = mkdtempSync(join(tmpdir(), "kos-vmsetup-stubs-"));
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
    root = mkdtempSync(join(tmpdir(), "kos-vmsetup-"));
    mkdirSync(join(root, ".stub/pkg"), { recursive: true });
    mkdirSync(join(root, "etc"), { recursive: true });
    mkdirSync(join(root, "sys/fs/cgroup"), { recursive: true });
    writeFileSync(join(root, "sys/fs/cgroup/cgroup.controllers"), "cpu memory pids\n");
    writeFileSync(join(root, "etc/fstab"), "LABEL=root / ext4 defaults 0 1\n");
    osRelease("ubuntu", "24.04", "noble");
    for (const pkg of ["ca-certificates", "curl", "git", "jq", "openssl"]) writeFileSync(join(root, ".stub/pkg", pkg), "");
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it("plans every step on a fresh machine and changes nothing in a dry run", () => {
    const { code, out } = setup(["--dry-run", "--serve", "--size", "80G"]);
    expect(code, out).toBe(0);
    const plan = planned(out).join("\n");
    for (const step of [
      "apt-get install gnupg",
      `Docker signing key from https://download.docker.com/linux/ubuntu/gpg, check it is ${DOCKER_FPR}`,
      "/etc/apt/sources.list.d/docker.list",
      "apt-get install docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin",
      "Tailscale signing key from https://pkgs.tailscale.com/stable/ubuntu/noble.noarmor.gpg",
      "/etc/apt/sources.list.d/tailscale.list",
      "apt-get install tailscale",
      "make a 80G ext4 image at /var/lib/kos.img",
      "add /srv/kos to /etc/fstab, the old one kept as /etc/fstab.kos.bak (/var/lib/kos.img /srv/kos ext4 loop,nodev,nosuid,nofail 0 2)",
      "mount /srv/kos",
      "make /srv/kos/workspace",
      "/srv/kos/workspace and /srv/kos/home to 10001:10001, 700",
      "clone https://github.com/itsmarsss/kos-agent.git",
      "write /srv/kos/compose.env",
      "write /usr/local/bin/kosc",
    ]) {
      expect(plan).toContain(step);
    }
    // Tailscale is not logged in and no --host: the env file, the build and serve wait.
    expect(out).toContain("/srv/kos/env waits for this machine's name");
    expect(out).toContain("sudo tailscale up --ssh");
    expect(plan).not.toContain("build kos:local");
    expect(existsSync(join(root, "srv"))).toBe(false);
    expect(existsSync(join(root, "etc/apt"))).toBe(false);
    expect(existsSync(join(root, "usr"))).toBe(false);
    expect(calls()).not.toMatch(/^(apt-get|mount|fallocate|chown|curl) /m);
    expect(calls()).not.toMatch(/^git clone/m);
  });

  it("sets the machine up, keeps the auth key and token out of its output, and does nothing on a second run", () => {
    const args = ["--yes", "--serve", "--size", "80G", "--start"];
    const first = setup(args, { TS_AUTHKEY: AUTHKEY });
    expect(first.code, first.out).toBe(0);
    expect(first.out).not.toContain(AUTHKEY);
    expect(readFileSync(join(root, ".stub/authkey-seen"), "utf8")).toBe(AUTHKEY);
    expect(calls()).not.toContain(AUTHKEY);

    expect(readFileSync(join(root, "etc/fstab"), "utf8")).toContain("/var/lib/kos.img /srv/kos ext4 loop,nodev,nosuid,nofail 0 2\n");
    expect(readFileSync(join(root, "etc/apt/sources.list.d/docker.list"), "utf8")).toBe(
      "deb [arch=arm64 signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu noble stable\n",
    );
    expect(readFileSync(join(root, "srv/kos/compose.env"), "utf8")).toBe(
      "KOS_ENV_FILE=/srv/kos/env\nKOS_HOST_WORKSPACE=/srv/kos/workspace\nKOS_HOST_HOME=/srv/kos/home\n",
    );
    const env = readFileSync(join(root, "srv/kos/env"), "utf8");
    const token = env.match(/^KOS_DASHBOARD_TOKEN=([0-9a-f]{64})$/m)?.[1];
    expect(token).toBeDefined();
    expect(first.out).not.toContain(token);
    expect(env).toContain("KOS_HOST_NAMES=vm.example.ts.net\n");
    expect(env).toContain("KOS_SITES_PUBLIC_URL=https://vm.example.ts.net:8443\n");
    expect(env).toContain("KOS_VAULT_ALLOW_SHARED_UID=1\n");
    expect(env).toContain("TZ=Europe/Berlin\n");
    expect(modeOf("srv/kos/env")).toBe("600");
    const kosc = readFileSync(join(root, "usr/local/bin/kosc"), "utf8");
    // Compose runs the deployed copy, never a file of the checkout: an override there is never loaded.
    expect(kosc).toContain('exec docker compose -f $deploy/docker-compose.yml --project-directory $deploy --env-file /srv/kos/compose.env "$@"');
    expect(kosc).toContain("deploy=/srv/kos/deploy\n");
    expect(kosc).toContain("KOS_BUILD_CONTEXT=$src\n");
    expect(kosc).toContain("g() { GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null git -c core.fsmonitor= -c core.hooksPath=/dev/null -c safe.directory=$src");
    expect(readFileSync(join(root, "srv/kos/deploy/docker-compose.yml"), "utf8")).toBe("services:\n  kos: {}\n");
    expect(modeOf("srv/kos/deploy/docker-compose.yml")).toBe("644");
    expect(kosc).toContain('[ "$(id -u)" -eq 0 ] || exec sudo "$0" "$@"');
    // The commit it builds from goes to Compose as the image's version.
    expect(kosc).toContain("KOS_VERSION_SHA=$(g rev-parse -q --verify HEAD)");
    // The origin is baked into the image without any user or token in it.
    const strip = kosc.match(/remote get-url origin \| (sed -E '[^']+')/)?.[1];
    expect(strip).toBeDefined();
    expect(spawnSync("sh", ["-c", `echo https://user:ghp_secret@github.com/example/kos.git | ${strip}`], { encoding: "utf8" }).stdout.trim()).toBe("https://github.com/example/kos.git");
    // As root it runs Docker directly, so it works where sudo is not installed.
    spawnSync("sh", [join(root, "usr/local/bin/kosc"), "ps"], {
      env: { PATH: `${stubDir}:/usr/bin:/bin`, KOS_STUB_STATE: join(root, ".stub") },
    });
    expect(calls()).toContain("docker compose -f /srv/kos/deploy/docker-compose.yml --project-directory /srv/kos/deploy --env-file /srv/kos/compose.env ps\n");
    expect(modeOf("usr/local/bin/kosc")).toBe("755");
    for (const dir of ["srv/kos/workspace", "srv/kos/home", "srv/kos/src"]) expect(modeOf(dir)).toBe("700");
    expect(readFileSync(join(root, ".stub/owner", `${root}/srv/kos/home`.replaceAll("/", "_")), "utf8").trim()).toBe("10001:10001");
    expect(readFileSync(join(root, ".stub/serve-443"), "utf8").trim()).toBe("http://127.0.0.1:4317");
    expect(readFileSync(join(root, ".stub/serve-8443"), "utf8").trim()).toBe("http://127.0.0.1:4318");
    expect(existsSync(join(root, ".stub/running"))).toBe(true);
    expect(first.out).not.toContain("Start KOS: kosc up -d");

    const again = setup(["--dry-run", ...args]);
    expect(again.code, again.out).toBe(0);
    expect(planned(again.out)).toEqual([]);
    expect(again.out).toContain("nothing: everything was already in place");

    const real = setup(args);
    expect(real.code, real.out).toBe(0);
    expect(planned(real.out)).toEqual([]);
    expect(readFileSync(join(root, "srv/kos/env"), "utf8")).toBe(env);
  });

  it("pulls and rebuilds only when the branch moved", () => {
    expect(setup(["--yes", "--host", "kos.example.net"]).code).toBe(0);
    writeFileSync(join(root, ".stub/git-remote"), "2222222222222222222222222222222222222222\n");
    const { code, out } = setup(["--dry-run", "--host", "kos.example.net"]);
    expect(code, out).toBe(0);
    expect(planned(out).join("\n")).toContain("pull main in /srv/kos/src");
    // KOS runs the image built before: it is kept as the way back, before the build moves kos:local.
    writeFileSync(join(root, ".stub/container-image"), "sha256:built\n");
    const real = setup(["--yes", "--host", "kos.example.net"]);
    expect(planned(real.out).join("\n")).toMatch(/keep the image KOS runs as kos:previous[\s\S]*build kos:local/);
    expect(calls()).toMatch(/^docker tag kos:local kos:previous$/m);
    expect(planned(setup(["--dry-run", "--host", "kos.example.net"]).out)).toEqual([]);
  });

  it("never makes an image that was built and not started kos:previous", () => {
    expect(setup(["--yes", "--host", "kos.example.net"]).code).toBe(0);
    // KOS's container runs another image than kos:local, or there is no container.
    for (const [remote, running] of [["2", "sha256:the-image-that-ran\n"], ["3", null]]) {
      writeFileSync(join(root, ".stub/git-remote"), `${remote.repeat(40)}\n`);
      if (running) writeFileSync(join(root, ".stub/container-image"), running);
      else rmSync(join(root, ".stub/container-image"));
      const { code, out } = setup(["--yes", "--host", "kos.example.net"]);
      expect(code, out).toBe(0);
      expect(out).toContain("kos:previous stays as it is: KOS's container does not run kos:local");
      expect(planned(out).join("\n")).toContain("build kos:local");
      expect(planned(out).join("\n")).not.toContain("kos:previous");
    }
    expect(calls()).not.toMatch(/^docker tag /m);
  });

  describe("the image that was kos:previous", () => {
    const stub = (name) => join(root, ".stub", name);
    const put = (name, text) => writeFileSync(stub(name), `${text}\n`);
    const read = (name) => (existsSync(stub(name)) ? readFileSync(stub(name), "utf8").trim() : null);
    const run = (...args) => setup(["--yes", "--host", "kos.example.net", ...args]);
    const failingBuild = (meanwhile = {}) => {
      put("build-fails", "");
      mkdirSync(stub("meanwhile/tags"), { recursive: true });
      for (const [name, text] of Object.entries(meanwhile)) put(`meanwhile/${name}`, text);
    };
    const move = (n) => {
      put("git-remote", String(n).repeat(40));
      put("next-image", `sha256:image-${n}`);
    };

    // KOS runs image 1, kos:previous is an older one, and the branch has moved.
    beforeEach(() => {
      put("next-image", "sha256:image-1");
      expect(run().code).toBe(0);
      put("container-image", "sha256:image-1");
      put("tags/previous", "sha256:older");
      move(2);
    });

    it("goes once the new image starts, by its name alone", () => {
      const { code, out } = run();
      expect(code, out).toBe(0);
      expect(read("tags/local")).toBe("sha256:image-2");
      expect(read("tags/previous")).toBe("sha256:image-1");
      expect(read("tags/replaced")).toBeNull();
      expect(read("removed")).toBe("sha256:older");
      expect(read("nameless")).toBeNull();
      expect(calls()).toMatch(/docker run -d [^\n]* kos:local\n[\s\S]*docker image rm kos:replaced\n/);
      // By KOS's own names alone, never by id or by force.
      expect(calls().match(/^docker image rm .*$/gm).filter((l) => !/^docker image rm kos:(replaced|in-use)$/.test(l))).toEqual([]);
      expect(calls()).not.toMatch(/prune/);
    });

    it("stays when another tag names it, or a container uses it", () => {
      put("tags/keep", "sha256:older");
      expect(run().code).toBe(0);
      expect(read("tags/keep")).toBe("sha256:older");
      expect(read("tags/replaced")).toBeNull();
      expect(read("removed")).toBeNull();

      put("container-image", "sha256:image-2");
      put("used-image", "sha256:image-1");
      move(3);
      const { code, out } = run();
      expect(code, out).toBe(0);
      expect(out).toContain("kos:replaced stays: a container uses it");
      expect(read("tags/replaced")).toBe("sha256:image-1");
      expect(read("removed")).toBeNull();
    });

    it("is kos:previous again when the build fails", () => {
      failingBuild();
      expect(run().code).toBe(17);
      expect(read("tags/local")).toBe("sha256:image-1");
      expect(read("tags/previous")).toBe("sha256:older");
      expect(read("tags/replaced")).toBeNull();
      expect(read("removed")).toBeNull();
      expect(read("nameless")).toBeNull();
    });

    it("is kos:previous again when the build names its image and then fails", () => {
      failingBuild({ "tags/local": "sha256:half" });
      expect(run().code).toBe(17);
      expect(read("tags/local")).toBe("sha256:image-1");
      expect(read("tags/previous")).toBe("sha256:older");
      expect(read("tags/replaced")).toBeNull();
    });

    it("moves no name back that an update has moved while the build ran", () => {
      // The updater built image 3 beside this run, and KOS runs it: kos:previous is still image 1.
      failingBuild({ "tags/local": "sha256:image-3", "container-image": "sha256:image-3" });
      expect(run().code).toBe(17);
      expect(read("tags/local")).toBe("sha256:image-3");
      expect(read("tags/previous")).toBe("sha256:image-1");

      // Or it has moved kos:previous on too.
      failingBuild({ "tags/local": "sha256:image-5", "tags/previous": "sha256:image-4", "container-image": "sha256:image-4" });
      expect(run().code).toBe(17);
      expect(read("tags/local")).toBe("sha256:image-5");
      expect(read("tags/previous")).toBe("sha256:image-4");
      expect(read("removed")).toBe("sha256:older");
    });

    it.each(["running unhealthy", "running starting", "restarting unhealthy", "exited unhealthy"])("stays the way back when KOS is %s on its image", (state) => {
      put("kos-state", state);
      put("used-image", "sha256:image-1");
      const { code, out } = run();
      expect(code, out).toBe(0);
      expect(out).toContain("kos:previous stays as it is: KOS does not answer on kos:local");
      expect(read("tags/local")).toBe("sha256:image-2");
      expect(read("tags/previous")).toBe("sha256:older");
      expect(read("tags/in-use")).toBe("sha256:image-1");
      expect(read("removed")).toBeNull();
      expect(read("nameless")).toBeNull();

      // KOS answers on the new one: that is the way back from the next, and the one it left goes.
      for (const file of ["kos-state", "used-image"]) rmSync(stub(file));
      put("container-image", "sha256:image-2");
      move(3);
      expect(run().code).toBe(0);
      expect(read("tags/previous")).toBe("sha256:image-2");
      expect(read("tags/in-use")).toBeNull();
      expect(read("removed").split("\n").sort()).toEqual(["sha256:image-1", "sha256:older"]);
    });

    it("stays the way back when KOS does not answer and the build fails", () => {
      put("kos-state", "running unhealthy");
      failingBuild({ "tags/local": "sha256:half" });
      expect(run().code).toBe(17);
      expect(read("tags/local")).toBe("sha256:image-1");
      expect(read("tags/previous")).toBe("sha256:older");
      expect(read("tags/in-use")).toBeNull();
    });

    it("leaves kos:previous unset when there was none and the build fails", () => {
      rmSync(stub("tags/previous"));
      failingBuild();
      expect(run().code).toBe(17);
      expect(read("tags/previous")).toBeNull();
      expect(read("tags/local")).toBe("sha256:image-1");
    });

    it("waits under a name while the new image does not start, and goes once one does", () => {
      put("boot-crashes", "");
      expect(run().code).toBe(0);
      expect(read("tags/previous")).toBe("sha256:image-1");
      expect(read("tags/replaced")).toBe("sha256:older");
      expect(read("removed")).toBeNull();

      rmSync(stub("boot-crashes"));
      move(3);
      expect(run().code).toBe(0);
      expect(read("tags/previous")).toBe("sha256:image-1");
      expect(read("tags/replaced")).toBeNull();
      expect(read("removed")).toBe("sha256:older");
    });

    it("waits when the new image was not checked, and goes once KOS runs that image", () => {
      put("boot-foreign", "");
      expect(run().code).toBe(0);
      expect(read("tags/replaced")).toBe("sha256:older");
      expect(read("removed")).toBeNull();

      put("container-image", "sha256:image-2");
      rmSync(stub("boot-foreign"));
      move(3);
      expect(run().code).toBe(0);
      expect(read("tags/previous")).toBe("sha256:image-2");
      expect(read("tags/replaced")).toBeNull();
      expect(read("removed")).toBe("sha256:older\nsha256:image-1");
      expect(read("nameless")).toBeNull();
    });
  });

  it("builds when kos:local is another commit's image, whatever .built-commit says", () => {
    writeFileSync(join(root, ".stub/labelled"), "");
    expect(setup(["--yes", "--host", "kos.example.net"]).code).toBe(0);
    expect(readFileSync(join(root, ".stub/image-rev"), "utf8").trim()).toBe(HEAD);
    expect(planned(setup(["--dry-run", "--host", "kos.example.net"]).out)).toEqual([]);
    // kos:local put back on the image of another commit (a rollback rebuild): the mark still names this one.
    writeFileSync(join(root, ".stub/image-rev"), `${"2".repeat(40)}\n`);
    expect(readFileSync(join(root, "srv/kos/.built-commit"), "utf8").trim()).toBe(HEAD);
    const { code, out } = setup(["--yes", "--host", "kos.example.net"]);
    expect(code, out).toBe(0);
    expect(out).toContain("/srv/kos/.built-commit says 111111111111, but kos:local is built from 222222222222: building");
    expect(planned(out).join("\n")).toContain("build kos:local");
    expect(readFileSync(join(root, ".stub/image-rev"), "utf8").trim()).toBe(HEAD);
    expect(planned(setup(["--dry-run", "--host", "kos.example.net"]).out)).toEqual([]);
  });

  it("starts the image it built in a throwaway container, and says last that it starts", () => {
    const started = Date.now();
    const { code, out } = setup(["--yes", "--host", "kos.example.net"], { KOS_UPDATE_BOOT_SETTLE: "" });
    expect(code, out).toBe(0);
    // Asked again after the updater's own five seconds, which nothing said otherwise here.
    expect(Date.now() - started).toBeGreaterThanOrEqual(5_000);
    expect(planned(out).join("\n")).toMatch(/build kos:local[\s\S]*check that kos:local starts[\s\S]*record the built commit/);
    // The updater's own check: no network, no port, no volume, removed by name before and after.
    expect(calls()).toMatch(/docker run -d --pull never --name kos-boot-check --label kos\.boot-check=1 --network none [^\n]* kos:local\n[\s\S]*docker rm -f -v kos-boot-check\n/);
    expect(existsSync(join(root, ".stub/boot-made"))).toBe(false);
    expect(out).toMatch(/The new image starts: kos:local answered in a throwaway container\.\nLeft for you:/);
    // Nothing built, nothing checked, nothing said of it.
    const again = setup(["--yes", "--host", "kos.example.net"]);
    expect(again.out).not.toContain("The new image");
    expect(calls().match(/^docker run /gm)).toHaveLength(1);
  });

  it("says plainly that the new image does not start, and neither starts nor records it", () => {
    writeFileSync(join(root, ".stub/boot-crashes"), "");
    const { code, out } = setup(["--yes", "--host", "kos.example.net", "--start"]);
    expect(code, out).toBe(0);
    expect(out).toContain("kos:local does not start in a throwaway container; its last lines:\n  | Error [ERR_MODULE_NOT_FOUND]");
    expect(out).toContain("not started: kos:local does not start");
    expect(existsSync(join(root, ".stub/running"))).toBe(false);
    expect(existsSync(join(root, "srv/kos/.built-commit"))).toBe(false);
    expect(out).toMatch(/THE NEW IMAGE DOES NOT START: [^\n]* Do not run kosc up -d\.\nLeft for you:\n {3}1\. kos:local DOES NOT START: do not run kosc up -d\./);
    expect(out).not.toContain("Start KOS: kosc up -d");

    // KOS running on the image before: it is not told to move to this one.
    writeFileSync(join(root, ".stub/running"), "");
    const running = setup(["--yes", "--host", "kos.example.net"]);
    expect(running.out).toContain("THE NEW IMAGE DOES NOT START");
    expect(running.out).not.toContain("when no chat is mid-turn: kosc up -d");

    // Fixed: the next run builds and checks again, and only then records it.
    rmSync(join(root, ".stub/boot-crashes"));
    const fixed = setup(["--yes", "--host", "kos.example.net"]);
    expect(planned(fixed.out).join("\n")).toMatch(/build kos:local[\s\S]*check that kos:local starts/);
    expect(fixed.out).toContain("The new image starts");
    expect(fixed.out).toContain("when no chat is mid-turn: kosc up -d");
    expect(readFileSync(join(root, "srv/kos/.built-commit"), "utf8").trim()).toBe(HEAD);
  });

  it("says the image was not checked when the container's name is somebody else's, and removes nothing", () => {
    writeFileSync(join(root, ".stub/boot-foreign"), "");
    const { code, out } = setup(["--yes", "--host", "kos.example.net"]);
    expect(code, out).toBe(0);
    expect(out).toContain("a container named kos-boot-check is not the updater's");
    expect(out).toContain("Whether the new image starts was not checked");
    expect(calls()).not.toMatch(/^docker (rm|run) /m);
  });

  it("says so when the checkout's updater cannot check the image", () => {
    writeFileSync(join(root, ".stub/old-updater"), "");
    const { code, out } = setup(["--yes", "--host", "kos.example.net"]);
    expect(code, out).toBe(0);
    expect(out).toContain("whether kos:local starts could not be checked");
    expect(out).toContain("Whether the new image starts was not checked; before kosc up -d: sudo bash /srv/kos/src/scripts/vm/update.sh boot-check");
    expect(readFileSync(join(root, "srv/kos/.built-commit"), "utf8").trim()).toBe(HEAD);
  });

  it("does not start KOS without --start, and says why", () => {
    const { code, out } = setup(["--yes", "--host", "kos.example.net"]);
    expect(code, out).toBe(0);
    expect(existsSync(join(root, ".stub/running"))).toBe(false);
    expect(out).toContain("Start KOS: kosc up -d");
    expect(out).toContain("two hosts at once");
  });

  it("refuses a signing key with another fingerprint", () => {
    const { code, out } = setup(["--yes"], { FAKE_BAD_KEY: "1" });
    expect(code).toBe(1);
    expect(out).toContain(`is not ${DOCKER_FPR}; refusing it`);
    expect(existsSync(join(root, "etc/apt/keyrings/docker.asc"))).toBe(false);
  });

  it.each([
    ["debian", "11", "bullseye", "unsupported system: debian 11"],
    ["fedora", "40", "", "unsupported system: fedora 40"],
  ])("refuses %s %s", (id, version, codename, message) => {
    osRelease(id, version, codename);
    const { code, out } = setup(["--dry-run"]);
    expect(code).toBe(1);
    expect(out).toContain(message);
  });

  it("accepts Debian 12 and Ubuntu 22.04 on amd64, refuses other architectures", () => {
    osRelease("debian", "12", "bookworm");
    const debian = setup(["--dry-run"], { FAKE_ARCH: "amd64" });
    expect(debian.code, debian.out).toBe(0);
    expect(debian.out).toContain("https://download.docker.com/linux/debian/gpg");
    osRelease("ubuntu", "22.04", "jammy");
    expect(setup(["--dry-run"], { FAKE_ARCH: "amd64" }).code).toBe(0);
    const arm = setup(["--dry-run"], { FAKE_ARCH: "armhf" });
    expect(arm.code).toBe(1);
    expect(arm.out).toContain("unsupported architecture: armhf");
  });

  it("refuses a dirty or detached checkout", () => {
    expect(setup(["--yes", "--host", "kos.example.net"]).code).toBe(0);
    const dirty = setup(["--dry-run"], { FAKE_GIT_DIRTY: "1" });
    expect(dirty.code).toBe(1);
    expect(dirty.out).toContain("/srv/kos/src has local changes");
    const detached = setup(["--dry-run"], { FAKE_GIT_DETACHED: "1" });
    expect(detached.code).toBe(1);
    expect(detached.out).toContain("detached HEAD");
  });

  it("refuses to mount a new disk over files already in /srv/kos", () => {
    mkdirSync(join(root, "srv/kos"), { recursive: true });
    writeFileSync(join(root, "srv/kos/.hidden"), "");
    const { code, out } = setup(["--dry-run", "--size", "80G"]);
    expect(code).toBe(1);
    expect(out).toContain("already holds files");
  });

  it("makes the image whole or not at all, and refuses one with no file system", () => {
    const failed = setup(["--yes", "--size", "80G", "--host", "kos.example.net"], { FAKE_MKFS_FAIL: "1" });
    expect(failed.code).not.toBe(0);
    expect(existsSync(join(root, "var/lib/kos.img"))).toBe(false);

    rmSync(join(root, "var/lib/kos.img.tmp"), { force: true });
    writeFileSync(join(root, "var/lib/kos.img"), "");
    const empty = setup(["--dry-run", "--size", "80G"]);
    expect(empty.code).toBe(1);
    expect(empty.out).toContain("/var/lib/kos.img exists but holds no file system");

    rmSync(join(root, "var/lib/kos.img"));
    const made = setup(["--yes", "--size", "80G", "--host", "kos.example.net"]);
    expect(made.code, made.out).toBe(0);
    expect(readFileSync(join(root, "var/lib/kos.img"), "utf8")).toBe("EXT4\n");
    expect(existsSync(join(root, "var/lib/kos.img.tmp"))).toBe(false);
    expect(modeOf("var/lib/kos.img")).toBe("600");
  });

  it("keeps the first fstab as a backup and appends on a line of its own", () => {
    const original = "LABEL=root / ext4 defaults 0 1";
    writeFileSync(join(root, "etc/fstab"), original);
    const { code, out } = setup(["--yes", "--size", "80G", "--host", "kos.example.net"]);
    expect(code, out).toBe(0);
    expect(readFileSync(join(root, "etc/fstab"), "utf8")).toBe(
      `${original}\n/var/lib/kos.img /srv/kos ext4 loop,nodev,nosuid,nofail 0 2\n`,
    );
    expect(readFileSync(join(root, "etc/fstab.kos.bak"), "utf8")).toBe(original);
  });

  it("installs only the pinned key when the download carries another", () => {
    const { code, out } = setup(["--yes", "--host", "kos.example.net"], { FAKE_EXTRA_KEY: "1" });
    expect(code, out).toBe(0);
    expect(readFileSync(join(root, "etc/apt/keyrings/docker.asc"), "utf8")).toBe(`KEY ${DOCKER_FPR}\n`);
    expect(readFileSync(join(root, "usr/share/keyrings/tailscale-archive-keyring.gpg"), "utf8")).toBe(`KEY ${TAILSCALE_FPR}\n`);

    // A keyring that trusts a second key is replaced, once Docker is to be installed again.
    writeFileSync(join(root, "etc/apt/keyrings/docker.asc"), `KEY ${DOCKER_FPR}\nKEY ${EXTRA_FPR}\n`);
    rmSync(join(root, ".stub/pkg/docker-compose-plugin"));
    const again = setup(["--dry-run", "--host", "kos.example.net"]);
    expect(planned(again.out).join("\n")).toContain("install that key alone as /etc/apt/keyrings/docker.asc");
  });

  it("refuses a checkout of another repository", () => {
    expect(setup(["--yes", "--host", "kos.example.net"]).code).toBe(0);
    writeFileSync(join(root, ".stub/git-origin"), "https://example.com/someone/fork.git\n");
    const { code, out } = setup(["--dry-run"]);
    expect(code).toBe(1);
    expect(out).toContain("is a clone of https://example.com/someone/fork.git, not " + REPO);
    expect(setup(["--dry-run", "--repo", "https://example.com/someone/fork"]).code).toBe(0);
  });

  it("moves a checkout pinned to a tag to the --ref asked for", () => {
    const v1 = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    const v2 = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
    mkdirSync(join(root, ".stub/git-remote-tags"), { recursive: true });
    mkdirSync(join(root, ".stub/git-local-tags"), { recursive: true });
    writeFileSync(join(root, ".stub/git-remote-tags/v1"), `${v1}\n`);
    writeFileSync(join(root, ".stub/git-local-tags/v1"), `${v1}\n`);
    writeFileSync(join(root, ".stub/git-remote-tags/v2"), `${v2}\n`);
    writeFileSync(join(root, ".stub/git-head"), `${v1}\n`);
    writeFileSync(join(root, ".stub/git-detached"), "");
    expect(setup(["--yes", "--host", "kos.example.net", "--ref", "v1"]).code).toBe(0);

    const pinned = setup(["--dry-run"]);
    expect(pinned.code).toBe(1);
    expect(pinned.out).toContain("pass --ref <tag or commit> to move it");

    const moved = setup(["--yes", "--host", "kos.example.net", "--ref", "v2"]);
    expect(moved.code, moved.out).toBe(0);
    expect(planned(moved.out).join("\n")).toMatch(/move \/srv\/kos\/src from aaaaaaaaaaaa to v2[\s\S]*build kos:local/);
    expect(readFileSync(join(root, ".stub/git-head"), "utf8").trim()).toBe(v2);
    expect(planned(setup(["--dry-run", "--host", "kos.example.net", "--ref", "v2"]).out)).toEqual([]);
  });

  it("leaves a disk already mounted on /srv/kos alone, whatever --size says", () => {
    mkdirSync(join(root, "srv/kos"), { recursive: true });
    writeFileSync(join(root, "srv/kos/keep"), "");
    writeFileSync(join(root, ".stub/mounted"), "/dev/sdb1 ext4\n");
    const fstab = readFileSync(join(root, "etc/fstab"), "utf8");
    const { code, out } = setup(["--dry-run", "--size", "80G"]);
    expect(code, out).toBe(0);
    expect(out).toContain("ok: /srv/kos is mounted (/dev/sdb1 ext4); --size ignored");
    expect(planned(out).join("\n")).not.toMatch(/kos\.img|fstab|mount \/srv\/kos/);
    expect(setup(["--yes", "--size", "80G", "--host", "kos.example.net"]).code).toBe(0);
    expect(existsSync(join(root, "var/lib/kos.img"))).toBe(false);
    expect(readFileSync(join(root, "etc/fstab"), "utf8")).toBe(fstab);
  });

  it("finds a loop image made by hand and makes no second one", () => {
    mkdirSync(join(root, "var/lib"), { recursive: true });
    writeFileSync(join(root, "var/lib/kos.img"), "");
    const fstab = "LABEL=root / ext4 defaults 0 1\n/var/lib/kos.img /srv/kos ext4 loop,nodev,nosuid 0 2\n";
    writeFileSync(join(root, "etc/fstab"), fstab);
    writeFileSync(join(root, ".stub/mounted"), "/dev/loop3 ext4\n");
    const { code, out } = setup(["--yes", "--size", "40G", "--host", "kos.example.net"]);
    expect(code, out).toBe(0);
    expect(out).toContain("ok: /srv/kos is mounted (/dev/loop3 ext4); --size ignored");
    expect(calls()).not.toMatch(/^(fallocate|mkfs\.ext4|mount) /m);
    expect(readFileSync(join(root, "etc/fstab"), "utf8")).toBe(fstab);
  });

  it("does not serve without HTTPS certificates, and says how to turn them on", () => {
    const { code, out } = setup(["--yes", "--serve"], { TS_AUTHKEY: AUTHKEY, FAKE_TS_NOCERTS: "1" });
    expect(code, out).toBe(0);
    expect(out).toContain("HTTPS certificates are off");
    expect(existsSync(join(root, ".stub/serve-443"))).toBe(false);
  });

  it("logs in without Tailscale SSH on --no-ts-ssh, and copes with a silent tailscale", () => {
    const { code, out } = setup(["--yes", "--no-ts-ssh"], { TS_AUTHKEY: AUTHKEY });
    expect(code, out).toBe(0);
    expect(readFileSync(join(root, ".stub/ts-up-args"), "utf8")).not.toContain("--ssh");
    const silent = setup(["--dry-run", "--serve"], { FAKE_TS_SILENT: "1" });
    expect(silent.code, silent.out).toBe(0);
    expect(silent.out).toContain("not served: Tailscale is not logged in");
  });

  it("installs the updater with --auto-update, changes nothing the second time, and turns it off", () => {
    const first = setup(["--yes", "--host", "kos.example.net", "--auto-update"]);
    expect(first.code, first.out).toBe(0);
    expect(readFileSync(join(root, "usr/local/sbin/kos-update"), "utf8")).toBe(readFileSync(UPDATER, "utf8"));
    expect(modeOf("usr/local/sbin/kos-update")).toBe("755");
    expect(readFileSync(join(root, "etc/systemd/system/kos-update.service"), "utf8")).toContain("ExecStart=/usr/local/sbin/kos-update tick\n");
    expect(readFileSync(join(root, "etc/systemd/system/kos-update.timer"), "utf8")).toContain("OnCalendar=*:0/5\n");
    const path = readFileSync(join(root, "etc/systemd/system/kos-update.path"), "utf8");
    expect(path).toContain("PathChanged=/srv/kos/home/.kos/update/requests\n");
    expect(path).toContain("TriggerLimitBurst=10\n");
    const service = readFileSync(join(root, "etc/systemd/system/kos-update.service"), "utf8");
    for (const line of ["StartLimitBurst=12", "ProtectSystem=strict", "ProtectHome=yes", "PrivateTmp=yes", "NoNewPrivileges=yes", "UMask=0022", "RuntimeDirectory=kos-update", "ReadWritePaths=/srv/kos -/run/docker.sock"]) {
      expect(service).toContain(`${line}\n`);
    }
    // The unit never forces a private umask onto the checkout: the script sets its own.
    expect(service).not.toContain("UMask=0077");
    expect(existsSync(join(root, ".stub/unit-kos-update.timer"))).toBe(true);
    expect(existsSync(join(root, ".stub/unit-kos-update.path"))).toBe(true);
    expect(calls()).toContain("systemctl daemon-reload");
    // The updater's seal: the deployed Compose project, resolved, and the checkout's git config and hooks.
    expect(readFileSync(join(root, "srv/kos/deploy/config.json"), "utf8")).toBe('{"services":{"kos":{"build":{"context":"/srv/kos/src"}}}}\n');
    expect(readFileSync(join(root, "srv/kos/deploy/git.seal"), "utf8")).toMatch(/^[0-9a-f]{64}\n$/);

    const again = setup(["--dry-run", "--host", "kos.example.net", "--auto-update"]);
    expect(again.code, again.out).toBe(0);
    expect(planned(again.out)).toEqual([]);
    expect(setup(["--dry-run", "--host", "kos.example.net"]).out).toContain("the updater is on");

    // A changed updater in the checkout is installed again, and systemd told.
    writeFileSync(join(root, "srv/kos/src/scripts/vm/update.sh"), "#!/bin/sh\necho newer\n");
    const newer = setup(["--dry-run", "--host", "kos.example.net", "--auto-update"]);
    expect(planned(newer.out).join("\n")).toMatch(/write \/usr\/local\/sbin\/kos-update[\s\S]*reload systemd's units/);

    const off = setup(["--yes", "--host", "kos.example.net", "--no-auto-update"]);
    expect(off.code, off.out).toBe(0);
    expect(existsSync(join(root, ".stub/unit-kos-update.timer"))).toBe(false);
    expect(existsSync(join(root, ".stub/unit-kos-update.path"))).toBe(false);
  });

  it("deploys a changed Compose file only by hand, and seals it again", () => {
    expect(setup(["--yes", "--host", "kos.example.net", "--auto-update"]).code).toBe(0);
    writeFileSync(join(root, "srv/kos/src/docker-compose.yml"), "services:\n  kos:\n    privileged: true\n");
    const plan = planned(setup(["--dry-run", "--host", "kos.example.net"]).out).join("\n");
    expect(plan).toContain("write /srv/kos/deploy/docker-compose.yml");
    expect(plan).toContain("seal the deployed Compose project");
  });

  it("refuses a symlinked Compose file in the checkout", () => {
    expect(setup(["--yes", "--host", "kos.example.net"]).code).toBe(0);
    rmSync(join(root, "srv/kos/src/docker-compose.yml"));
    symlinkSync("/etc/shadow", join(root, "srv/kos/src/docker-compose.yml"));
    const { code, out } = setup(["--dry-run", "--host", "kos.example.net"]);
    expect(code).toBe(1);
    expect(out).toContain("is a symlink; refusing to deploy it");
  });

  it("will not install the updater when KOS's home is outside /srv/kos", () => {
    mkdirSync(join(root, "srv/kos"), { recursive: true });
    writeFileSync(join(root, "srv/kos/compose.env"), "KOS_ENV_FILE=/srv/kos/env\nKOS_HOST_WORKSPACE=/srv/kos/workspace\nKOS_HOST_HOME=/home/kos\n");
    const { code, out } = setup(["--yes", "--host", "kos.example.net", "--auto-update"]);
    expect(code).toBe(1);
    expect(out).toContain("the updater needs KOS's home under /srv/kos");
  });

  it("gives uid 10001 a system user with no login for the updater's setpriv, once", () => {
    expect(setup(["--yes", "--host", "kos.example.net", "--auto-update"]).code).toBe(0);
    expect(calls()).toMatch(/^groupadd --system --gid 10001 kosupd$/m);
    expect(calls()).toMatch(/^useradd --system --uid 10001 --gid 10001 --no-create-home --home-dir \/nonexistent --shell \/usr\/sbin\/nologin kosupd$/m);
    expect(setup(["--dry-run", "--host", "kos.example.net", "--auto-update"]).out).toContain("ok: uid 10001 has a passwd entry (kosupd)");
  });

  it("prints what a hand update would deploy, and changes nothing", () => {
    expect(setup(["--yes", "--host", "kos.example.net"]).code).toBe(0);
    writeFileSync(join(root, "srv/kos/src/docker-compose.yml"), "services:\n  kos:\n    privileged: true\n");
    const before = readFileSync(join(root, "srv/kos/deploy/docker-compose.yml"), "utf8");
    const { code, out } = setup(["--print-deploy"]);
    expect(code, out).toBe(0);
    expect(out).toContain("+    privileged: true");
    expect(out).toContain('"context": "/srv/kos/src"');
    expect(readFileSync(join(root, "srv/kos/deploy/docker-compose.yml"), "utf8")).toBe(before);
    expect(planned(out)).toEqual([]);
  });

  describe("the owner's own Compose file", () => {
    const LOCAL = "srv/kos/deploy/docker-compose.local.yml";
    const BODY = "services:\n  kos:\n    networks: [default, other-app]\n";
    const HOST = ["--host", "kos.example.net"];
    const composeCalls = () => calls().split("\n").filter((l) => l.startsWith("docker compose -f "));
    /** Gives a path of the fake machine an owner, as chown does. */
    const owned = (path, owner) => writeFileSync(join(root, ".stub/owner", join(root, path).replaceAll("/", "_")), `${owner}\n`);
    /** The installed kosc, its paths in this test's root. */
    const kosc = (...args) => {
      const script = join(root, "kosc");
      writeFileSync(script, readFileSync(join(root, "usr/local/bin/kosc"), "utf8").replaceAll("/srv/kos", join(root, "srv/kos")));
      const res = spawnSync("sh", [script, ...args], { encoding: "utf8", env: { PATH: `${stubDir}:/usr/bin:/bin`, KOS_STUB_STATE: join(root, ".stub") } });
      return { code: res.status, out: `${res.stdout}${res.stderr}` };
    };
    const forget = () => rmSync(join(root, ".stub/calls"));

    beforeEach(() => {
      const { code, out } = setup(["--yes", ...HOST]);
      expect(code, out).toBe(0);
      forget();
    });

    it("is loaded after the main file by kosc, setup.sh and --print-deploy", () => {
      writeFileSync(join(root, LOCAL), BODY);
      expect(kosc("ps").code).toBe(0);
      const deploy = join(root, "srv/kos/deploy");
      expect(composeCalls()).toEqual([`docker compose -f ${deploy}/docker-compose.yml --project-directory ${deploy} --env-file ${root}/srv/kos/compose.env -f ${deploy}/docker-compose.local.yml ps`]);
      forget();

      writeFileSync(join(root, ".stub/git-remote"), `${"2".repeat(40)}\n`);
      const { code, out } = setup(["--yes", "--start", ...HOST]);
      expect(code, out).toBe(0);
      expect(calls()).toMatch(/^docker compose .* build$/m);
      expect(calls()).toMatch(/^docker compose .* up -d$/m);
      for (const line of composeCalls()) expect(line).toMatch(/^docker compose -f \S+\/deploy\/docker-compose\.yml -f \S+\/deploy\/docker-compose\.local\.yml /);
      forget();

      const printed = setup(["--print-deploy"]);
      expect(printed.code, printed.out).toBe(0);
      expect(printed.out).toContain("docker-compose.local.yml");
      expect(printed.out).toContain("networks: [default, other-app]");
      expect(composeCalls()).toEqual([expect.stringMatching(/^docker compose -f \S+\/src\/docker-compose\.yml -f \S+\/deploy\/docker-compose\.local\.yml .* config /)]);
    });

    it("may name those words elsewhere", () => {
      writeFileSync(join(root, LOCAL), "# extends: nothing, include: nothing\nservices:\n  kos:\n    environment:\n      MY_env_file: include\n      no-extends: x\n");
      const { code, out } = kosc("ps");
      expect(code, out).toBe(0);
    });

    it("gives Compose its hash, for KOS's container to be labelled with", () => {
      const own = () => readFileSync(join(root, ".stub/own"), "utf8").trim();
      kosc("ps");
      expect(own()).toBe("");
      writeFileSync(join(root, LOCAL), BODY);
      const hash = createHash("sha256").update(BODY).digest("hex");
      kosc("ps");
      expect(own()).toBe(hash);
      rmSync(join(root, ".stub/own"));
      setup(["--print-deploy"]);
      expect(own()).toBe(hash);
      expect(readFileSync(join(dirname(SCRIPT), "../../docker-compose.yml"), "utf8")).toContain("kos.own-compose: ${KOS_OWN_COMPOSE:-}\n");
    });

    it("has setup.sh say the installed updater is older, and what brings the newer, only where there is one", () => {
      const OLDER = "/usr/local/sbin/kos-update is not this checkout's";
      expect(setup(["--yes", ...HOST]).out).not.toContain(OLDER);
      expect(setup(["--yes", "--auto-update", ...HOST]).code).toBe(0);
      expect(setup(["--yes", ...HOST]).out).not.toContain(OLDER);
      writeFileSync(join(root, "usr/local/sbin/kos-update"), "#!/bin/sh\n# an older updater\n");
      const { code, out } = setup(["--yes", ...HOST]);
      expect(code, out).toBe(0);
      expect(out).toContain(`${OLDER}: sudo bash /srv/kos/src/scripts/vm/setup.sh --auto-update`);
      expect(setup(["--yes", "--auto-update", ...HOST]).out).not.toContain(OLDER);
    });

    it("changes nothing when it is not there", () => {
      expect(kosc("ps").code).toBe(0);
      expect(setup(["--print-deploy"]).out).not.toContain("local");
      expect(setup(["--yes", ...HOST]).out).not.toContain("docker-compose.local.yml");
      expect(composeCalls().length).toBeGreaterThan(1);
      for (const line of composeCalls()) expect(line).not.toContain("local.yml");
    });

    it.each([
      ["a symlink", () => symlinkSync("/etc/hosts", join(root, LOCAL)), "is a symlink"],
      ["a symlink to nothing", () => symlinkSync("/nonexistent", join(root, LOCAL)), "is a symlink"],
      ["a folder", () => mkdirSync(join(root, LOCAL)), "is not a plain file"],
      ["another user's", () => (writeFileSync(join(root, LOCAL), BODY), owned(LOCAL, "10001:10001")), "docker-compose.local.yml is not root's"],
      ["writable by its group", () => (writeFileSync(join(root, LOCAL), BODY), chmodSync(join(root, LOCAL), 0o664)), "docker-compose.local.yml can be written by others than root"],
      ["writable by everyone", () => (writeFileSync(join(root, LOCAL), BODY), chmodSync(join(root, LOCAL), 0o646)), "docker-compose.local.yml can be written by others than root"],
      ["in another user's folder", () => (writeFileSync(join(root, LOCAL), BODY), owned("srv/kos/deploy", "10001:10001")), "srv/kos/deploy is not root's"],
      ["in a folder others can write", () => (writeFileSync(join(root, LOCAL), BODY), chmodSync(join(root, "srv/kos/deploy"), 0o777)), "srv/kos/deploy can be written by others than root"],
      ["one that extends another file", () => writeFileSync(join(root, LOCAL), "services:\n  kos:\n    extends:\n      file: /srv/kos/src/x.yml\n"), "uses include, extends or env_file"],
      ["one that includes another", () => writeFileSync(join(root, LOCAL), '"include" : [/srv/kos/src/x.yml]\n'), "uses include, extends or env_file"],
      ["one with an env_file, in braces", () => writeFileSync(join(root, LOCAL), "services: {kos: {env_file: /srv/kos/src/x}}\n"), "uses include, extends or env_file"],
    ])("is refused when it is %s, before Compose runs", (what, make, why) => {
      make();
      // setup.sh gives the folder back to root itself; kosc and --print-deploy change nothing.
      const runs = [kosc("up", "-d"), setup(["--print-deploy"]), ...(what.startsWith("in ") ? [] : [setup(["--yes", ...HOST])])];
      for (const { code, out } of runs) {
        expect(code, out).toBe(1);
        expect(out).toContain("refusing the owner's Compose file");
        expect(out).toContain(why);
      }
      expect(composeCalls()).toEqual([]);
    });

    it("is never taken from the checkout, nor changed or removed by setup.sh", () => {
      writeFileSync(join(root, "srv/kos/src/docker-compose.local.yml"), "services:\n  kos:\n    privileged: true\n");
      expect(setup(["--yes", ...HOST]).code).toBe(0);
      expect(existsSync(join(root, LOCAL))).toBe(false);
      expect(kosc("ps").code).toBe(0);
      expect(calls()).not.toContain("local.yml");

      writeFileSync(join(root, LOCAL), BODY);
      writeFileSync(join(root, "srv/kos/src/docker-compose.yml"), "services:\n  kos:\n    init: true\n");
      for (const flag of ["--auto-update", "--no-auto-update"]) {
        const { code, out } = setup(["--yes", flag, ...HOST]);
        expect(code, out).toBe(0);
        expect(readFileSync(join(root, LOCAL), "utf8")).toBe(BODY);
        // What the seal says is shown: KOS runs, and was started without the file.
        if (flag === "--auto-update") expect(out).toContain("run kosc up -d");
      }
      expect(readFileSync(join(root, "srv/kos/deploy/docker-compose.yml"), "utf8")).toContain("init: true");
    });

    it("reaches a machine set up before it by one run of setup.sh, which a second run leaves alone", () => {
      expect(setup(["--yes", "--auto-update", ...HOST]).code).toBe(0);
      writeFileSync(join(root, "usr/local/bin/kosc"), "#!/bin/sh\n# an older kosc\n");
      writeFileSync(join(root, "usr/local/sbin/kos-update"), "#!/bin/sh\n# an older updater\n");
      const { code, out } = setup(["--yes", "--auto-update", ...HOST]);
      expect(code, out).toBe(0);
      expect(planned(out).join("\n")).toMatch(/write \/usr\/local\/bin\/kosc[\s\S]*write \/usr\/local\/sbin\/kos-update[\s\S]*seal the deployed Compose project/);
      expect(planned(out).join("\n")).not.toMatch(/build|start KOS/);
      writeFileSync(join(root, LOCAL), BODY);
      expect(kosc("ps").code).toBe(0);
      expect(composeCalls().at(-1)).toContain("docker-compose.local.yml");
      rmSync(join(root, LOCAL));
      expect(planned(setup(["--yes", "--auto-update", ...HOST]).out)).toEqual([]);
    });
  });

  it("gives a checkout cloned as the admin user to root, before anything reads it", () => {
    expect(setup(["--yes"]).code).toBe(0);
    writeFileSync(join(root, ".stub/foreign-src"), "");
    const dry = setup(["--dry-run"]);
    expect(dry.out).toContain("[dry-run] give /srv/kos/src to root");
    const run = setup(["--yes"]);
    expect(run.code, run.out).toBe(0);
    expect(run.out).toContain("[do] give /srv/kos/src to root");
    expect(calls()).toMatch(/^chown -hR root:root .*\/srv\/kos\/src$/m);
    expect(setup(["--yes"]).out).not.toContain("give /srv/kos/src to root");
  });

  it("warns, with the sed to remove it, about a kosc alias of the admin user", () => {
    mkdirSync(join(root, "home/alice"), { recursive: true });
    writeFileSync(join(root, "home/alice/.bashrc"), "export A=1\nalias kosc='sudo docker compose'\n");
    const { out } = setup(["--yes"], { SUDO_USER: "alice" });
    expect(out).toContain("WARNING: alice's shell has a kosc alias");
    expect(out).toContain("sed -i '/^[[:space:]]*alias[[:space:]]\\+kosc=/d' /home/alice/.bashrc");
    expect(readFileSync(join(root, "home/alice/.bashrc"), "utf8")).toContain("alias kosc=");
    expect(setup(["--yes"], { SUDO_USER: "bob" }).out).not.toContain("WARNING");
  });

  it("reads the admin user's rc files as that user, a linked one too", () => {
    mkdirSync(join(root, "home/alice/dotfiles"), { recursive: true });
    writeFileSync(join(root, "home/alice/dotfiles/zshrc"), "alias kosc='docker compose'\n");
    symlinkSync(join(root, "home/alice/dotfiles/zshrc"), join(root, "home/alice/.zshrc"));
    const { out } = setup(["--yes"], { SUDO_USER: "alice" });
    expect(out).toContain("/d' /home/alice/.zshrc");
    expect(calls()).toMatch(/^sudo -n -u alice -- grep -Eqs .* \S*\/home\/alice\/\.zshrc$/m);
  });

  it("refuses a checkout that is a symlink, before giving anything to root", () => {
    mkdirSync(join(root, "elsewhere"), { recursive: true });
    mkdirSync(join(root, "srv/kos"), { recursive: true });
    symlinkSync(join(root, "elsewhere"), join(root, "srv/kos/src"));
    const { code, out } = setup(["--yes"]);
    expect(code).toBe(1);
    expect(out).toContain("/srv/kos/src is a symlink; it must be a real folder");
    expect(calls()).not.toMatch(/^(chown|chmod) .*\/srv\/kos\/src$/m);
    expect(calls()).not.toMatch(/^git clone /m);
  });

  it("makes kosc say so when it cannot read the checkout's commit, and still run", () => {
    expect(setup(["--yes"]).code).toBe(0);
    // The stub git answers a plain `git -C` only, so kosc's own lookups come back empty.
    const res = spawnSync("sh", [join(root, "usr/local/bin/kosc"), "ps"], { encoding: "utf8", env: { PATH: `${stubDir}:/usr/bin:/bin`, KOS_STUB_STATE: join(root, ".stub") } });
    expect(res.stderr).toContain("kosc: could not read the checkout's commit; run as root via sudo, check /srv/kos/src is root's");
    expect(calls()).toMatch(/^docker compose -f \/srv\/kos\/deploy\/docker-compose.yml/m);
  });

  it("refuses to run unattended without --yes", () => {
    const { code, out } = setup([]);
    expect(code).toBe(1);
    expect(out).toContain("pass --yes");
  });

  it("rejects bad flag values before doing anything", () => {
    for (const args of [["--size", "lots"], ["--host", "a b"], ["--https-port", "8443"], ["--repo", "git@x:y"], ["--ref", "-x"]]) {
      const { code } = setup(["--dry-run", ...args]);
      expect(code, args.join(" ")).toBe(1);
    }
    expect(calls()).toBe("");
  });
});

// What kosc runs, with the real docker compose (no daemon needed for config): a
// Compose file or override in the checkout is never read, only the deployed copy.
// The docker CLI's plugin, or Compose's own binary where the plugin is not found from the test's home.
const COMPOSE = [["docker", "compose"], ["docker-compose"]].find(([cmd, ...pre]) => spawnSync(cmd, [...pre, "version"]).status === 0);
describe.skipIf(!COMPOSE)("kosc's Compose line", { timeout: 60_000 }, () => {
  it("loads the deployed file alone, never an override in the checkout", () => {
    const dir = mkdtempSync(join(tmpdir(), "kos-vmcompose-"));
    try {
      const src = join(dir, "src");
      const deploy = join(dir, "deploy");
      mkdirSync(src);
      mkdirSync(deploy);
      const repoCompose = readFileSync(join(dirname(SCRIPT), "../../docker-compose.yml"), "utf8");
      writeFileSync(join(src, "docker-compose.yml"), repoCompose);
      writeFileSync(join(deploy, "docker-compose.yml"), repoCompose);
      writeFileSync(join(src, "docker-compose.override.yml"), "services:\n  kos:\n    privileged: true\n    user: '0:0'\n    volumes:\n      - /var/run/docker.sock:/var/run/docker.sock\n");
      writeFileSync(join(src, "compose.override.yaml"), "services:\n  kos:\n    pid: host\n");
      writeFileSync(join(dir, "env"), "");
      writeFileSync(join(dir, "compose.env"), `KOS_ENV_FILE=${join(dir, "env")}\nKOS_HOST_WORKSPACE=${join(dir, "workspace")}\nKOS_HOST_HOME=${join(dir, "home")}\n`);
      // kosc's line, its paths in this folder.
      const [cmd, ...pre] = COMPOSE;
      const res = spawnSync(cmd, [...pre, "-f", join(deploy, "docker-compose.yml"), "--project-directory", deploy, "--env-file", join(dir, "compose.env"), "config", "--format", "json"], {
        cwd: src,
        encoding: "utf8",
        env: { ...process.env, KOS_BUILD_CONTEXT: src },
      });
      expect(res.status, res.stderr).toBe(0);
      const config = JSON.parse(res.stdout);
      expect(config.services.kos.privileged).toBeUndefined();
      expect(config.services.kos.pid).toBeUndefined();
      expect(config.services.kos.user).toBeUndefined();
      expect(JSON.stringify(config.services.kos.volumes)).not.toContain("docker.sock");
      expect(config.services.kos.build.context).toBe(src);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  /** The repository's Compose file as Compose resolves it, with these lines in its env file. */
  const resolved = (lines) => {
    const dir = mkdtempSync(join(tmpdir(), "kos-vmcompose-"));
    try {
      writeFileSync(join(dir, "env"), "KOS_CLAUDE_BIN=/elsewhere/claude\nDISABLE_AUTOUPDATER=0\n");
      writeFileSync(join(dir, "compose.env"), `KOS_ENV_FILE=${join(dir, "env")}\nKOS_HOST_WORKSPACE=${join(dir, "workspace")}\nKOS_HOST_HOME=${join(dir, "home")}\n${lines}`);
      const [cmd, ...pre] = COMPOSE;
      const res = spawnSync(cmd, [...pre, "-f", join(dirname(SCRIPT), "../../docker-compose.yml"), "--project-directory", dir, "--env-file", join(dir, "compose.env"), "config", "--format", "json"], { encoding: "utf8" });
      expect(res.status, res.stderr).toBe(0);
      return { kos: JSON.parse(res.stdout).services.kos, dir };
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };

  it("mounts the host's Claude Code read-only, the program alone, and runs that copy", () => {
    const { kos, dir } = resolved("");
    const at = (target) => kos.volumes.filter((v) => v.target === target);
    expect(at("/opt/claude-code")).toEqual([expect.objectContaining({ type: "bind", source: "/opt/claude-code", read_only: true })]);
    // The sign-in stays in KOS's own home, writable, and nothing of the host's home is mounted.
    expect(at("/home/kos")).toEqual([expect.objectContaining({ type: "bind", source: join(dir, "home") })]);
    expect(at("/home/kos")[0].read_only).toBeFalsy();
    expect(kos.volumes.map((v) => v.target).sort()).toEqual(["/home/kos", "/opt/claude-code", "/workspace"]);
    // Over whatever the env file says: the shared copy, which never updates itself.
    expect(kos.environment).toMatchObject({ KOS_CLAUDE_BIN: "/opt/claude-code/claude", DISABLE_AUTOUPDATER: "1", DISABLE_UPDATES: "1" });
  });

  it("takes the host's folder from compose.env", () => {
    const { kos } = resolved("KOS_HOST_CLAUDE=/srv/tools/claude-code\n");
    expect(kos.volumes.find((v) => v.target === "/opt/claude-code")).toMatchObject({ source: "/srv/tools/claude-code", read_only: true });
    expect(kos.environment.KOS_CLAUDE_BIN).toBe("/opt/claude-code/claude");
  });
});
