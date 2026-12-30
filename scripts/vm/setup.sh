#!/usr/bin/env bash
# Sets up a Linux VM to run KOS in its container, reached only over
# Tailscale (docs/vm.md; the reasoning is in docs/setup.md, 5d). Every step
# checks first and changes only what is missing, so it is safe to run again.
#
#   sudo bash setup.sh [--serve] [--start] [--size 80G] [--dry-run] [--yes] ...
#
# Ubuntu 22.04 or 24.04, or Debian 12, on amd64 or arm64. Run with --help
# for every flag.
#
# KOS_SETUP_ROOT is for tests only: it prefixes every path the script reads
# or writes, so scripts/vm/setup.test.mjs can run it against a fake machine.
set -euo pipefail
# Files are made world-readable at most; each one's mode is set explicitly below.
umask 022

usage() {
  cat <<'EOF'
usage: sudo bash setup.sh [options]

  --serve            serve the dashboard and sites on the tailnet (tailscale serve)
  --https-port N     the dashboard's HTTPS port for --serve (default 443; another,
                     e.g. 10443, when something else holds 443 on this machine)
  --start            start KOS once built (default: do not; see the summary)
  --size SIZE        put /srv/kos on a fixed-size ext4 loop file, e.g. 80G
  --host NAME        the name KOS is reached by (default: this machine's
                     Tailscale name, e.g. vm.example.ts.net)
  --tz ZONE          time zone for KOS, e.g. Europe/Berlin (default: the machine's)
  --repo URL         the KOS repository to clone (https)
  --ref REF          branch, tag or commit to check out (default: the default
                     branch); on a checkout pinned to a tag or commit, moves it there
  --no-ts-ssh        log Tailscale in without Tailscale SSH (default: with it)
  --auto-update      install the updater: KOS updates itself at night, or when
                     Settings asks, once main's checks passed (docs/vm.md, Updates)
  --no-auto-update   turn the updater off (its files stay)
  --print-deploy     print what this script would deploy for Compose (the
                     checkout's docker-compose.yml against the deployed one,
                     your own docker-compose.local.yml beside it, and the
                     project as Compose resolves them), change nothing
  --dry-run          print what would be done, change nothing
  --yes              do not ask before changing anything
  -h, --help         this help

TS_AUTHKEY in the environment logs Tailscale in without a browser; it is
read from the environment only and never printed.
EOF
}

ROOT="${KOS_SETUP_ROOT:-}"
KOS_DIR=/srv/kos
KOS_IMG=/var/lib/kos.img
KOS_UID=10001
KOSC=/usr/local/bin/kosc
DASHBOARD_PORT=4317
SITES_PORT=4318
SITES_HTTPS_PORT=8443
# Signing keys of the apt repositories, by fingerprint: a key that does not match is refused.
DOCKER_KEY_FPR=9DC858229FC7DD38854AE2D88D81803C0EBFCD88
TAILSCALE_KEY_FPR=2596A99EAAB33821893C0A79458CA832957F5868
DOCS=https://github.com/itsmarsss/kos-agent/blob/main/docs

REPO=https://github.com/itsmarsss/kos-agent.git
REF=""
SIZE=""
HOST=""
TZ_NAME=""
HTTPS_PORT=443
DRY_RUN=0
YES=0
START=0
SERVE=0
TS_SSH=1
# 1 installs the updater, 0 turns it off, empty leaves it as it is.
AUTO_UPDATE=""
PRINT_DEPLOY=0
UPDATER=/usr/local/sbin/kos-update
UNITS=/etc/systemd/system
# Optional services are flags of their own, each mapping to a Compose profile
# written to compose.env (COMPOSE_PROFILES) when one exists.

die() {
  echo "setup: $*" >&2
  exit 1
}

need_value() {
  [[ $# -ge 2 && -n "$2" && "$2" != -* ]] || die "$1 needs a value"
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --serve) SERVE=1 ;;
    --no-ts-ssh) TS_SSH=0 ;;
    --auto-update) AUTO_UPDATE=1 ;;
    --no-auto-update) AUTO_UPDATE=0 ;;
    --print-deploy) PRINT_DEPLOY=1 ;;
    --start) START=1 ;;
    --dry-run) DRY_RUN=1 ;;
    --yes | -y) YES=1 ;;
    --https-port) need_value "$@"; HTTPS_PORT="$2"; shift ;;
    --size) need_value "$@"; SIZE="$2"; shift ;;
    --host) need_value "$@"; HOST="${2%.}"; shift ;;
    --tz) need_value "$@"; TZ_NAME="$2"; shift ;;
    --repo) need_value "$@"; REPO="$2"; shift ;;
    --ref) need_value "$@"; REF="$2"; shift ;;
    -h | --help) usage; exit 0 ;;
    *) usage >&2; die "unknown option: $1" ;;
  esac
  shift
done

[[ -z "$SIZE" || "$SIZE" =~ ^[1-9][0-9]*[GT]$ ]] || die "--size takes a size like 80G or 1T"
[[ -z "$HOST" || "$HOST" =~ ^[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?$ ]] || die "--host is not a host name: $HOST"
[[ -z "$TZ_NAME" || "$TZ_NAME" =~ ^[A-Za-z0-9_+/-]+$ ]] || die "--tz is not a time zone name: $TZ_NAME"
[[ "$REPO" =~ ^https://[A-Za-z0-9./_-]+$ ]] || die "--repo must be an https URL: $REPO"
[[ -z "$REF" || ( "$REF" =~ ^[A-Za-z0-9._/-]+$ && "$REF" != *..* ) ]] || die "--ref is not a branch, tag or commit: $REF"
# tailscale serve takes any port; only Funnel, never used here, is limited to 443, 8443 and 10000.
[[ "$HTTPS_PORT" =~ ^[1-9][0-9]{0,4}$ && "$HTTPS_PORT" -le 65535 && "$HTTPS_PORT" -ne "$SITES_HTTPS_PORT" ]] ||
  die "--https-port must be a port other than $SITES_HTTPS_PORT"

# The owner's own Compose file, optional and loaded after the deployed one
# (docs/vm.md, Your own Compose file). It configures what runs as root, so it
# is read only while nobody but root can have written it. This script never
# writes it, and no file of the checkout stands in for it.
LOCAL_COMPOSE="$ROOT$KOS_DIR/deploy/docker-compose.local.yml"
LOCAL_ARGS=()

# local_problem file: why it must not be read, or nothing. In plain sh: kosc carries this function too.
local_problem() {
  local at path
  for path in "${1%/*}" "$1"; do
    [ ! -L "$path" ] || { echo "$path is a symlink"; return; }
    at="$(stat -c '%u:%g %a' "$path")"
    case "$at" in
      0:*[2367] | 0:*[2367]?) echo "$path can be written by others than root"; return ;;
      0:*) ;;
      *) echo "$path is not root's"; return ;;
    esac
  done
  [ -f "$1" ] || { echo "$1 is not a plain file"; return; }
  # What those name would be read as root too, a file of the checkout say, and is not sealed.
  if grep -Eq "^([^#]*[^A-Za-z0-9_.#-])?(include|extends|env_file)[\"']?[[:space:]]*:" "$1"; then
    echo "$1 uses include, extends or env_file, which read other files; write what they say in it"
  fi
}

# compose_hash file: what KOS's container is labelled with (docker-compose.yml), so the updater knows the file it was started with.
compose_hash() {
  openssl dgst -sha256 -r "$1" | cut -d' ' -f1
}

# load_local: LOCAL_ARGS loads the owner's file when there is one; one that must not be read stops the script.
load_local() {
  local why
  export KOS_OWN_COMPOSE=""
  [[ -e "$LOCAL_COMPOSE" || -L "$LOCAL_COMPOSE" ]] || return 0
  why="$(local_problem "$LOCAL_COMPOSE")"
  [[ -z "$why" ]] || die "refusing the owner's Compose file: $why"
  LOCAL_ARGS=(-f "$LOCAL_COMPOSE")
  KOS_OWN_COMPOSE="$(compose_hash "$LOCAL_COMPOSE")"
}

# --print-deploy: what a hand update would deploy, read before it is: the
# Compose file against the one deployed, and the project it resolves to
# (without the environment, which holds keys). Writes and seals nothing.
if [[ "$PRINT_DEPLOY" -eq 1 ]]; then
  [[ "$(id -u)" -eq 0 ]] || die "run as root: sudo bash setup.sh --print-deploy"
  src_compose="$ROOT/srv/kos/src/docker-compose.yml"
  [[ -f "$src_compose" && ! -L "$src_compose" ]] || die "/srv/kos/src/docker-compose.yml is missing or a symlink"
  echo "== /srv/kos/src/docker-compose.yml against /srv/kos/deploy/docker-compose.yml (what would change)"
  diff -u "$ROOT/srv/kos/deploy/docker-compose.yml" "$src_compose" || true
  load_local
  if [[ ${#LOCAL_ARGS[@]} -gt 0 ]]; then
    echo "== /srv/kos/deploy/docker-compose.local.yml (your own, loaded after it; never changed by an update)"
    cat "$LOCAL_COMPOSE"
  fi
  echo "== The project it resolves to, without the environment"
  KOS_BUILD_CONTEXT="$ROOT/srv/kos/src" docker compose -f "$src_compose" "${LOCAL_ARGS[@]}" --project-directory "$ROOT/srv/kos/deploy" \
    --env-file "$ROOT/srv/kos/compose.env" config --format json | jq 'del(.services[]?.environment)'
  exit 0
fi

# ---------------------------------------------------------------------------
# Output and actions. Every change goes through act() or write_file(), so
# --dry-run prints exactly what a real run would do and nothing else.

DONE=()
SKIPPED=()
TODO=()
STEP=0

header() {
  STEP=$((STEP + 1))
  printf '\n== %d. %s\n' "$STEP" "$1"
}

ok() {
  echo "   ok: $1"
  SKIPPED+=("$1")
}

note() {
  echo "   note: $1"
}

todo() {
  TODO+=("$1")
}

# act "what it does" command args...
act() {
  local what="$1"
  shift
  if [[ "$DRY_RUN" -eq 1 ]]; then
    echo "   [dry-run] $what"
    DONE+=("$what")
    return 0
  fi
  echo "   [do] $what"
  "$@"
  DONE+=("$what")
}

# write_file path mode "what it is": content on stdin, written through a
# temporary file beside it and moved into place, so a reader never sees half.
write_file() {
  local path="$1" mode="$2" what="$3" tmp
  if [[ "$DRY_RUN" -eq 1 ]]; then
    cat >/dev/null
    echo "   [dry-run] write $what"
    DONE+=("write $what")
    return 0
  fi
  echo "   [do] write $what"
  mkdir -p "$(dirname "$path")"
  tmp="$(mktemp "$path.XXXXXX")"
  chmod "$mode" "$tmp"
  cat >"$tmp"
  mv -f "$tmp" "$path"
  DONE+=("write $what")
}

# install_file path mode "what" content: written only when it differs.
install_file() {
  local path="$1" mode="$2" what="$3" content="$4"
  if [[ -f "$ROOT$path" && "$(cat "$ROOT$path")" == "$content" ]]; then
    ok "$path"
    return 1
  fi
  printf '%s\n' "$content" | write_file "$ROOT$path" "$mode" "$what"
}

# owner_mode path: "uid:gid mode", e.g. "10001:10001 700".
owner_mode() {
  stat -c '%u:%g %a' "$1"
}

# ensure_perms path uid:gid mode
ensure_perms() {
  local path="$1" owner="$2" mode="$3" have
  have="$(owner_mode "$ROOT$path")"
  if [[ "$have" == "$owner $mode" ]]; then
    ok "$path is $owner, $mode"
  else
    act "$path to $owner, $mode (was $have)" sh -c 'chown "$1" "$3" && chmod "$2" "$3"' _ "$owner" "$mode" "$ROOT$path"
  fi
}

have() {
  command -v "$1" >/dev/null 2>&1
}

pkg_installed() {
  [[ "$(dpkg-query -W -f='${db:Status-Status}' "$1" 2>/dev/null || true)" == installed ]]
}

# apt_get args: apt-get quietly, its output shown only when it fails.
apt_get() {
  local log rc=0
  log="$(mktemp)"
  env DEBIAN_FRONTEND=noninteractive apt-get -q -o DPkg::Lock::Timeout=300 "$@" >"$log" 2>&1 || rc=$?
  [[ "$rc" -eq 0 ]] || tail -n 30 "$log" >&2
  rm -f "$log"
  return "$rc"
}

apt_install() {
  act "apt-get install $*" apt_get install -y "$@"
}

# key_fingerprints file: the fingerprint of each primary key in a keyring or
# key file (not its subkeys), one per line.
key_fingerprints() {
  gpg --batch --quiet --show-keys --with-colons "$1" 2>/dev/null |
    awk -F: '$1 == "pub" { want = 1 } $1 == "sub" { want = 0 } $1 == "fpr" && want { print $10; want = 0 }'
}

# export_key from fingerprint to: writes only the pinned key of a downloaded
# file, so a second key appended to it is never trusted. Armored for .asc.
export_key() {
  local from="$1" fpr="$2" to="$3" home rc=0
  home="$(mktemp -d)"
  local armor=()
  [[ "$to" != *.asc ]] || armor=(--armor)
  { GNUPGHOME="$home" gpg --batch --quiet --import "$from" &&
    GNUPGHOME="$home" gpg --batch --quiet "${armor[@]}" --export "$fpr" >"$to"; } 2>/dev/null || rc=$?
  rm -rf "$home"
  return "$rc"
}

# install_key url dest fingerprint "name": downloads a repository's signing
# key and installs only the key with the fingerprint pinned above.
install_key() {
  local url="$1" dest="$2" fpr="$3" name="$4" tmp key
  if [[ -f "$ROOT$dest" && "$(key_fingerprints "$ROOT$dest")" == "$fpr" ]]; then
    ok "$name signing key ($fpr)"
    return 0
  fi
  if [[ "$DRY_RUN" -eq 1 ]]; then
    act "download $name signing key from $url, check it is $fpr, install that key alone as $dest" true
    return 0
  fi
  tmp="$(mktemp -d)"
  curl -fsSL --retry 3 -o "$tmp/download" "$url" || { rm -rf "$tmp"; die "could not download $url"; }
  key="$tmp/key.${dest##*.}"
  if ! grep -qx "$fpr" <<<"$(key_fingerprints "$tmp/download")"; then
    rm -rf "$tmp"
    die "$name signing key from $url is not $fpr; refusing it"
  fi
  if ! export_key "$tmp/download" "$fpr" "$key" ||
    [[ "$(key_fingerprints "$key")" != "$fpr" ]]; then
    rm -rf "$tmp"
    die "could not export $name signing key $fpr"
  fi
  act "install $name signing key ($fpr) alone as $dest" sh -c 'mkdir -p "$(dirname "$2")" && install -m 0644 "$1" "$2"' _ "$key" "$ROOT$dest"
  rm -rf "$tmp"
}

# apt_source file "line": writes an apt source list unless it already says exactly that.
APT_UPDATED=0
apt_source() {
  local file="$1" line="$2"
  if [[ -f "$ROOT$file" && "$(cat "$ROOT$file")" == "$line" ]]; then
    ok "$file"
    return 0
  fi
  printf '%s\n' "$line" | write_file "$ROOT$file" 0644 "$file"
  APT_UPDATED=0
}

apt_update() {
  [[ "$APT_UPDATED" -eq 1 ]] && return 0
  act "apt-get update" apt_get update
  APT_UPDATED=1
}

ts_status() {
  local out
  out="$(tailscale status --json 2>/dev/null || true)"
  [[ -n "$out" ]] || out='{}'
  printf '%s\n' "$out"
}

ts_logged_in() {
  have tailscale && [[ "$(ts_status | jq -r '.BackendState // empty')" == Running ]]
}

ts_dns_name() {
  ts_status | jq -r '.Self.DNSName // empty' | sed 's/\.$//'
}

# Compose runs the root-owned copy in /srv/kos/deploy, never a file of the
# checkout (an override there is never loaded), and the owner's own file beside
# it when there is one; only the build reads the checkout.
compose() {
  KOS_BUILD_CONTEXT="$ROOT$KOS_DIR/src" docker compose -f "$ROOT$KOS_DIR/deploy/docker-compose.yml" "${LOCAL_ARGS[@]}" --project-directory "$ROOT$KOS_DIR/deploy" \
    --env-file "$ROOT$KOS_DIR/compose.env" "$@"
}

# The commit the image is built from, baked in as KOS's version (the Dockerfile's build args), as kosc does.
export_version() {
  local src="$ROOT$KOS_DIR/src"
  KOS_VERSION_SHA="$(git -C "$src" rev-parse -q --verify HEAD 2>/dev/null || true)"
  KOS_VERSION_DATE="$(git -C "$src" log -1 --format=%cI 2>/dev/null || true)"
  KOS_VERSION_BRANCH="$(git -C "$src" symbolic-ref -q --short HEAD 2>/dev/null || true)"
  # Without any user or token a URL may carry: it is baked into the image.
  KOS_VERSION_REPO="$(git -C "$src" remote get-url origin 2>/dev/null | sed -E 's#^([a-z]+://)[^/@]*@#\1#' || true)"
  export KOS_VERSION_SHA KOS_VERSION_DATE KOS_VERSION_BRANCH KOS_VERSION_REPO
}

# ---------------------------------------------------------------------------

header "Checks"

[[ "$(id -u)" -eq 0 ]] || die "run as root: sudo bash setup.sh ..."
[[ -r "$ROOT/etc/os-release" ]] || die "no /etc/os-release; this is for Ubuntu 22.04/24.04 or Debian 12"
# shellcheck disable=SC1091
read -r OS_ID OS_VERSION OS_CODENAME < <(
  . "$ROOT/etc/os-release" && printf '%s %s %s\n' "${ID:-?}" "${VERSION_ID:-?}" "${VERSION_CODENAME:-}"
) || die "could not read /etc/os-release"
case "$OS_ID $OS_VERSION" in
  "ubuntu 22.04" | "ubuntu 24.04" | "debian 12") ;;
  *) die "unsupported system: ${OS_ID:-unknown} ${OS_VERSION:-}; this is for Ubuntu 22.04/24.04 or Debian 12" ;;
esac
[[ -n "${OS_CODENAME:-}" ]] || die "/etc/os-release names no VERSION_CODENAME"
ARCH="$(dpkg --print-architecture)"
case "$ARCH" in
  amd64 | arm64) ;;
  *) die "unsupported architecture: $ARCH; this is for amd64 or arm64" ;;
esac
echo "   $OS_ID $OS_VERSION ($OS_CODENAME), $ARCH"
if [[ -f "$ROOT/sys/fs/cgroup/cgroup.controllers" ]]; then
  ok "cgroup v2"
else
  note "cgroup v2 not found: Docker still runs, but the container's CPU, memory and process limits may not hold"
fi
[[ "$DRY_RUN" -eq 1 ]] && echo "   dry run: nothing is changed"

if [[ "$DRY_RUN" -eq 0 && "$YES" -eq 0 ]]; then
  [[ -t 0 ]] || die "not a terminal: pass --yes to run without asking, or --dry-run to see the plan"
  read -r -p "   Set up KOS on this machine? [y/N] " answer
  [[ "$answer" == [yY]* ]] || die "stopped"
fi

# ---------------------------------------------------------------------------
header "Base packages"

missing=()
for pkg in ca-certificates curl gnupg git jq openssl; do
  pkg_installed "$pkg" || missing+=("$pkg")
done
if [[ ${#missing[@]} -eq 0 ]]; then
  ok "ca-certificates curl gnupg git jq openssl"
else
  apt_update
  apt_install "${missing[@]}"
fi

# ---------------------------------------------------------------------------
header "Docker Engine"

if pkg_installed docker.io || pkg_installed podman-docker; then
  die "the distribution's Docker (docker.io or podman-docker) is installed; remove it first, then run again (Docker Engine comes from Docker's own repository)"
fi
if have docker && docker compose version >/dev/null 2>&1; then
  ok "Docker with Compose ($(docker --version 2>/dev/null | head -1))"
else
  install_key "https://download.docker.com/linux/$OS_ID/gpg" /etc/apt/keyrings/docker.asc "$DOCKER_KEY_FPR" Docker
  apt_source /etc/apt/sources.list.d/docker.list \
    "deb [arch=$ARCH signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/$OS_ID $OS_CODENAME stable"
  apt_update
  apt_install docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
fi
if have systemctl && ! systemctl is-active --quiet docker 2>/dev/null; then
  act "start Docker and start it at boot" systemctl enable --now docker
elif have systemctl; then
  ok "Docker is running"
fi
# Membership is root on this machine, and root reads everything KOS holds.
docker_members="$(getent group docker 2>/dev/null | cut -d: -f4 || true)"
if [[ -n "$docker_members" ]]; then
  note "in the docker group: $docker_members (the group is root; run Docker with sudo)"
  todo "Take everyone out of the docker group (it is root on this machine): sudo gpasswd -d <user> docker, for $docker_members"
else
  ok "nobody in the docker group"
fi

# ---------------------------------------------------------------------------
header "Tailscale"

if have tailscale && tailscale version >/dev/null 2>&1; then
  ok "Tailscale ($(tailscale version 2>/dev/null | head -1))"
else
  install_key "https://pkgs.tailscale.com/stable/$OS_ID/$OS_CODENAME.noarmor.gpg" \
    /usr/share/keyrings/tailscale-archive-keyring.gpg "$TAILSCALE_KEY_FPR" Tailscale
  apt_source /etc/apt/sources.list.d/tailscale.list \
    "deb [signed-by=/usr/share/keyrings/tailscale-archive-keyring.gpg] https://pkgs.tailscale.com/stable/$OS_ID $OS_CODENAME main"
  apt_update
  apt_install tailscale
fi

ts_up_with_key() {
  local keyfile rc=0
  keyfile="$(mktemp)"
  chmod 0600 "$keyfile"
  printf '%s' "$TS_AUTHKEY" >"$keyfile"
  tailscale up "${TS_UP_FLAGS[@]}" --auth-key="file:$keyfile" || rc=$?
  rm -f "$keyfile"
  return "$rc"
}

TS_UP_FLAGS=()
[[ "$TS_SSH" -eq 0 ]] || TS_UP_FLAGS=(--ssh)
ts_up="tailscale up${TS_UP_FLAGS[*]:+ ${TS_UP_FLAGS[*]}}"
if ts_logged_in; then
  ok "Tailscale is logged in"
elif [[ -n "${TS_AUTHKEY:-}" ]]; then
  act "$ts_up with the auth key from TS_AUTHKEY" ts_up_with_key
else
  note "Tailscale is not logged in"
  todo "Log this machine in to your tailnet: sudo $ts_up (then run this script again)"
fi
# Nothing after this needs the key; no later command inherits it.
unset TS_AUTHKEY

TS_NAME=""
ts_logged_in && TS_NAME="$(ts_dns_name)"
if [[ -n "$HOST" && -n "$TS_NAME" && "$HOST" != "$TS_NAME" ]]; then
  note "--host $HOST differs from this machine's Tailscale name $TS_NAME; using $HOST"
fi
[[ -n "$HOST" ]] || HOST="$TS_NAME"
if [[ -n "$HOST" ]]; then
  echo "   KOS is reached as https://$HOST"
fi

# ---------------------------------------------------------------------------
header "Disk for $KOS_DIR"

# What is mounted on /srv/kos, e.g. "/dev/loop0 ext4"; empty when nothing is.
mounted_on_kos_dir() {
  findmnt -rn -o SOURCE,FSTYPE --mountpoint "$ROOT$KOS_DIR" 2>/dev/null || true
}

# make_image size path: made beside its final name and moved into place
# only once it holds a file system, so an interrupted run leaves no half image.
make_image() {
  local size="$1" img="$2"
  mkdir -p "${img%/*}"
  rm -f "$img.tmp"
  fallocate -l "$size" "$img.tmp"
  chmod 0600 "$img.tmp"
  mkfs.ext4 -q -F "$img.tmp"
  mv -f "$img.tmp" "$img"
}

# fstab_add line: keeps the first fstab as /etc/fstab.kos.bak, then appends
# the line on a line of its own.
fstab_add() {
  local fstab="$ROOT/etc/fstab"
  [[ -e "$fstab.kos.bak" ]] || cp -p "$fstab" "$fstab.kos.bak"
  if [[ -s "$fstab" && -n "$(tail -c 1 "$fstab")" ]]; then
    printf '\n' >>"$fstab"
  fi
  printf '%s\n' "$1" >>"$fstab"
}

mounted="$(mounted_on_kos_dir)"
if [[ -n "$mounted" ]]; then
  # Any device: a loop file made by hand, a disk or a block volume. Never a second image.
  ok "$KOS_DIR is mounted ($mounted)${SIZE:+; --size ignored}"
elif [[ -z "$SIZE" ]]; then
  ok "no --size: $KOS_DIR stays on the boot disk"
else
  # Mounting over files would hide them, dotfiles included.
  if [[ -d "$ROOT$KOS_DIR" && -n "$(ls -A "$ROOT$KOS_DIR")" ]]; then
    die "$KOS_DIR already holds files, which mounting a disk over it would hide; move them away or run without --size"
  fi
  if [[ -e "$ROOT$KOS_IMG" ]]; then
    fs="$(blkid -o value -s TYPE "$ROOT$KOS_IMG" 2>/dev/null || true)"
    [[ -n "$fs" ]] || die "$KOS_IMG exists but holds no file system (an interrupted run, or not KOS's); remove it or make one on it by hand, then run again"
    ok "$KOS_IMG exists ($fs, not resized)"
    # The image is KOS's whole disk, env file included: root's alone.
    ensure_perms "$KOS_IMG" 0:0 600
  else
    act "make a $SIZE ext4 image at $KOS_IMG" make_image "$SIZE" "$ROOT$KOS_IMG"
  fi
  fstab_line="$KOS_IMG $KOS_DIR ext4 loop,nodev,nosuid,nofail 0 2"
  if grep -Eq "^[^#]*[[:space:]]${KOS_DIR}[[:space:]]" "$ROOT/etc/fstab" 2>/dev/null; then
    ok "/etc/fstab mounts $KOS_DIR"
  else
    act "add $KOS_DIR to /etc/fstab, the old one kept as /etc/fstab.kos.bak ($fstab_line)" fstab_add "$fstab_line"
  fi
  act "mount $KOS_DIR" sh -c 'mkdir -p "$1" && mount "$1"' _ "$ROOT$KOS_DIR"
fi

# ---------------------------------------------------------------------------
header "Folders"

for dir in "$KOS_DIR" "$KOS_DIR/workspace" "$KOS_DIR/home"; do
  if [[ -d "$ROOT$dir" ]]; then
    ok "$dir exists"
  else
    act "make $dir" mkdir -p "$ROOT$dir"
  fi
done
if [[ "$DRY_RUN" -eq 0 || -d "$ROOT$KOS_DIR/workspace" ]]; then
  ensure_perms "$KOS_DIR/workspace" "$KOS_UID:$KOS_UID" 700
  ensure_perms "$KOS_DIR/home" "$KOS_UID:$KOS_UID" 700
else
  act "$KOS_DIR/workspace and $KOS_DIR/home to $KOS_UID:$KOS_UID, 700" true
fi

# ---------------------------------------------------------------------------
header "Source ($REPO)"

SRC="$ROOT$KOS_DIR/src"
git_src() {
  git -C "$SRC" "$@"
}

# A commit is checked out detached; a branch or tag is cloned by name.
is_sha() {
  [[ "$1" =~ ^[0-9a-f]{7,40}$ ]]
}

# same_repo a b: one repository, whatever the trailing .git or slash.
same_repo() {
  local a="${1%/}" b="${2%/}"
  [[ "${a%.git}" == "${b%.git}" ]]
}

# checkout_ref ref: fetches tags and the ref, then checks it out detached.
checkout_ref() {
  git -C "$SRC" fetch -q --tags origin
  if ! git -C "$SRC" rev-parse -q --verify "$1^{commit}" >/dev/null; then
    git -C "$SRC" fetch -q origin "$1" || true
  fi
  local commit
  commit="$(git -C "$SRC" rev-parse -q --verify "$1^{commit}" || true)"
  [[ -n "$commit" ]] || die "$REF is no tag or commit of $REPO"
  git -C "$SRC" checkout -q --detach "$commit"
}

clone_src() {
  if [[ -n "$REF" ]] && is_sha "$REF"; then
    git clone -q -- "$REPO" "$SRC"
    git -C "$SRC" checkout -q --detach "$REF"
  else
    local by_name=()
    [[ -z "$REF" ]] || by_name=(--branch "$REF")
    git clone -q "${by_name[@]}" -- "$REPO" "$SRC"
  fi
}

# The checkout is a real folder: a link there would have the chown and chmod
# below, and every build, act on wherever it points.
[[ ! -L "$SRC" ]] || die "$KOS_DIR/src is a symlink; it must be a real folder, so move the link away first"

# The checkout is root's: one cloned as the admin user would let that user
# change what the updater builds, and the updater refuses it.
if [[ -d "$SRC" && -n "$(find "$SRC" -not -user 0 -print -quit 2>/dev/null)" ]]; then
  act "give $KOS_DIR/src to root (some of it was not root's)" sh -c 'chown -hR root:root "$1" && chmod 0700 "$1"' _ "$SRC"
fi

if [[ ! -e "$SRC/.git" ]]; then
  [[ ! -e "$SRC" || -z "$(ls -A "$SRC")" ]] || die "$KOS_DIR/src exists but is no git checkout; move it away first"
  act "clone $REPO (${REF:-default branch}) into $KOS_DIR/src" clone_src
else
  origin="$(git_src remote get-url origin 2>/dev/null || true)"
  same_repo "$origin" "$REPO" ||
    die "$KOS_DIR/src is a clone of ${origin:-no origin}, not $REPO; pass --repo $origin to keep it, or move it away to clone $REPO"
  [[ -z "$(git_src status --porcelain)" ]] || die "$KOS_DIR/src has local changes; commit or remove them, then run again"
  branch="$(git_src symbolic-ref -q --short HEAD || true)"
  head="$(git_src rev-parse HEAD)"
  if [[ -z "$branch" ]]; then
    # Pinned to a tag or commit: stays there, or moves to the --ref asked for.
    [[ -n "$REF" ]] || die "$KOS_DIR/src is pinned to ${head:0:12} (a detached HEAD); pass --ref <tag or commit> to move it, or check out a branch by hand"
    if [[ "$(git_src rev-parse -q --verify "$REF^{commit}" || true)" == "$head" ]]; then
      ok "$KOS_DIR/src is at $REF"
    else
      act "move $KOS_DIR/src from ${head:0:12} to $REF (fetch tags, check out detached)" checkout_ref "$REF"
    fi
  elif [[ -n "$REF" && "$REF" != "$branch" ]]; then
    die "$KOS_DIR/src is on branch $branch, not $REF; switch it by hand, then run again"
  else
    remote="$(git_src ls-remote -q origin "refs/heads/$branch" 2>/dev/null | cut -f1 || true)"
    if [[ -z "$remote" ]]; then
      note "could not reach origin for $branch; $KOS_DIR/src left at ${head:0:12}"
    elif [[ "$remote" == "$head" ]]; then
      ok "$KOS_DIR/src is up to date on $branch"
    else
      act "pull $branch in $KOS_DIR/src (fast-forward only)" git -C "$SRC" pull -q --ff-only
    fi
  fi
fi
if [[ -d "$SRC" ]]; then
  ensure_perms "$KOS_DIR/src" 0:0 700
else
  act "$KOS_DIR/src to 0:0, 700" true
fi

# ---------------------------------------------------------------------------
header "Configuration"

compose_env="KOS_ENV_FILE=$KOS_DIR/env
KOS_HOST_WORKSPACE=$KOS_DIR/workspace
KOS_HOST_HOME=$KOS_DIR/home"
if [[ -f "$ROOT$KOS_DIR/compose.env" ]]; then
  ok "$KOS_DIR/compose.env exists (left as it is)"
else
  printf '%s\n' "$compose_env" | write_file "$ROOT$KOS_DIR/compose.env" 0644 "$KOS_DIR/compose.env (where KOS's files are; no secrets)"
fi

ENV_READY=0
if [[ -f "$ROOT$KOS_DIR/env" ]]; then
  ok "$KOS_DIR/env exists (left as it is)"
  ensure_perms "$KOS_DIR/env" 0:0 600
  grep -q '^KOS_DASHBOARD_TOKEN=.' "$ROOT$KOS_DIR/env" ||
    todo "Add a dashboard token to $KOS_DIR/env: KOS_DASHBOARD_TOKEN=<openssl rand -hex 32> (sudoedit $KOS_DIR/env)"
  ENV_READY=1
elif [[ -z "$HOST" ]]; then
  note "$KOS_DIR/env waits for this machine's name: log in to Tailscale, or pass --host"
else
  if [[ -z "$TZ_NAME" ]]; then
    TZ_NAME="$(timedatectl show -p Timezone --value 2>/dev/null || true)"
    [[ -n "$TZ_NAME" ]] || TZ_NAME="$(cat "$ROOT/etc/timezone" 2>/dev/null || true)"
    [[ "$TZ_NAME" =~ ^[A-Za-z0-9_+/-]+$ ]] || TZ_NAME=UTC
  fi
  token=""
  if [[ "$DRY_RUN" -eq 0 ]]; then
    token="$(openssl rand -hex 32)"
    [[ "$token" =~ ^[0-9a-f]{64}$ ]] || die "openssl did not make a token"
  fi
  sites_url="https://$HOST:$SITES_HTTPS_PORT"
  # The token is made here and written straight to the file, never printed.
  {
    echo "# KOS's environment (docs/setup.md, 5d). Root's, mode 0600; read by Compose only."
    echo "KOS_DASHBOARD_TOKEN=$token"
    echo "KOS_HOST_NAMES=$HOST"
    echo "KOS_SITES_PUBLIC_URL=$sites_url"
    echo "KOS_VAULT_ALLOW_SHARED_UID=1"
    echo "TZ=$TZ_NAME"
  } | write_file "$ROOT$KOS_DIR/env" 0600 "$KOS_DIR/env (a new dashboard token, not shown; KOS_HOST_NAMES=$HOST, KOS_SITES_PUBLIC_URL=$sites_url, TZ=$TZ_NAME)"
  ENV_READY=1
fi

kosc_script="#!/bin/sh
# KOS's Compose project on this machine (scripts/vm/setup.sh). Docker needs
# root here: through sudo, or directly when already root.
[ \"\$(id -u)\" -eq 0 ] || exec sudo \"\$0\" \"\$@\"
# Compose runs the copy setup.sh deployed, never a file of the checkout:
# a commit cannot change what runs as root. Only the build reads the checkout.
src=$KOS_DIR/src
deploy=$KOS_DIR/deploy
g() { GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null git -c core.fsmonitor= -c core.hooksPath=/dev/null -c safe.directory=\$src -C \$src \"\$@\"; }
# The commit a build is made from, baked into the image as KOS's version; the origin without any user or token.
KOS_VERSION_SHA=\$(g rev-parse -q --verify HEAD)
KOS_VERSION_DATE=\$(g log -1 --format=%cI)
KOS_VERSION_BRANCH=\$(g symbolic-ref -q --short HEAD 2>/dev/null)
KOS_VERSION_REPO=\$(g remote get-url origin | sed -E 's#^([a-z]+://)[^/@]*@#\\1#')
[ -n \"\$KOS_VERSION_SHA\" ] || echo \"kosc: could not read the checkout's commit; run as root via sudo, check $KOS_DIR/src is root's\" >&2
KOS_BUILD_CONTEXT=\$src
export KOS_VERSION_SHA KOS_VERSION_DATE KOS_VERSION_BRANCH KOS_VERSION_REPO KOS_BUILD_CONTEXT
# The owner's own file beside it, when there is one, loaded after it: only while root alone can have written it.
$(declare -f local_problem compose_hash)
export KOS_OWN_COMPOSE=
own=\$deploy/docker-compose.local.yml
if [ -e \$own ] || [ -L \$own ]; then
  why=\$(local_problem \$own)
  [ -z \"\$why\" ] || { echo \"kosc: refusing the owner's Compose file: \$why\" >&2; exit 1; }
  KOS_OWN_COMPOSE=\$(compose_hash \$own)
  set -- -f \$own \"\$@\"
fi
exec docker compose -f \$deploy/docker-compose.yml --project-directory \$deploy --env-file $KOS_DIR/compose.env \"\$@\""
if [[ -f "$ROOT$KOSC" && "$(cat "$ROOT$KOSC")" == "$kosc_script" ]]; then
  ok "$KOSC"
else
  printf '%s\n' "$kosc_script" | write_file "$ROOT$KOSC" 0755 "$KOSC (docker compose for KOS, through sudo)"
fi

# What Compose runs: a root-owned copy of the checkout's docker-compose.yml
# in /srv/kos/deploy, made only here, by hand. kosc never reads a Compose
# file of the checkout, so neither a commit nor the updater changes what
# runs as root; a new one is deployed by running this script again.
DEPLOY_COMPOSE="$KOS_DIR/deploy/docker-compose.yml"
# 1 when this run deploys a new Compose file: the updater's seal is made again.
DEPLOYED=0
if [[ -d "$ROOT$KOS_DIR/deploy" ]]; then
  ok "$KOS_DIR/deploy exists"
else
  act "make $KOS_DIR/deploy" mkdir -p "$ROOT$KOS_DIR/deploy"
fi
if [[ -d "$ROOT$KOS_DIR/deploy" ]]; then
  ensure_perms "$KOS_DIR/deploy" 0:0 755
fi
if [[ -L "$ROOT$KOS_DIR/src/docker-compose.yml" ]]; then
  die "$KOS_DIR/src/docker-compose.yml is a symlink; refusing to deploy it"
elif [[ -f "$ROOT$KOS_DIR/src/docker-compose.yml" ]]; then
  install_file "$DEPLOY_COMPOSE" 0644 "$DEPLOY_COMPOSE (from $KOS_DIR/src, what Compose runs)" "$(cat "$ROOT$KOS_DIR/src/docker-compose.yml")" && DEPLOYED=1
else
  act "copy $KOS_DIR/src/docker-compose.yml to $DEPLOY_COMPOSE" true
fi
load_local
[[ ${#LOCAL_ARGS[@]} -eq 0 ]] || ok "$KOS_DIR/deploy/docker-compose.local.yml is your own (left as it is; loaded after it)"

# ---------------------------------------------------------------------------
header "Build"

BUILT_MARK="$ROOT$KOS_DIR/.built-commit"
image_exists() {
  have docker && docker image inspect kos:local >/dev/null 2>&1
}

# Whether KOS's container runs kos:local: by image id, else by the commit
# both were built from (their label), as the updater knows it.
runs_local() {
  local label='{{ index .Config.Labels "org.opencontainers.image.revision" }}' running image rev
  have docker || return 1
  running="$(docker inspect -f '{{.Image}}' kos 2>/dev/null || true)"
  image="$(docker image inspect -f '{{.Id}}' kos:local 2>/dev/null || true)"
  [[ -n "$image" ]] || return 1
  [[ "$running" != "$image" ]] || return 0
  rev="$(docker inspect -f "$label" kos 2>/dev/null || true)"
  [[ "$rev" =~ ^[0-9a-f]{40}$ && "$rev" == "$(docker image inspect -f "$label" kos:local 2>/dev/null || true)" ]]
}

# The commit kos:local was built from, by its own label; nothing for an image without one.
local_rev() {
  local rev
  rev="$(docker image inspect -f '{{ index .Config.Labels "org.opencontainers.image.revision" }}' kos:local 2>/dev/null || true)"
  [[ "$rev" =~ ^[0-9a-f]{40}$ ]] && printf '%s' "$rev"
  return 0
}

# check_boot: starts kos:local in the updater's throwaway container (no
# network, no volume, nothing of the host's; kos-update boot-check) and
# keeps what it found: starts, fails, or unchecked.
BOOT=""
check_boot() {
  local rc=0
  # The container does not outlive this script, however it is stopped.
  trap 'KOS_UPDATE_ROOT="$ROOT" bash "$SRC/scripts/vm/update.sh" boot-remove >/dev/null 2>&1 || true; exit 130' HUP INT TERM
  KOS_UPDATE_ROOT="$ROOT" bash "$SRC/scripts/vm/update.sh" boot-check kos:local || rc=$?
  trap - HUP INT TERM
  case "$rc" in
    0) BOOT=starts ;;
    3) BOOT=fails ;;
    *) BOOT=unchecked ;;
  esac
}

record_built() {
  git -C "$SRC" rev-parse HEAD >"$BUILT_MARK"
}

# The name the image that was kos:previous keeps until the new one starts: an
# image without a name is kept for ever by Docker's classic store, and
# dropped at once by its containerd store.
REPLACED_TAG=kos:replaced
# As in update.sh.
IN_USE_TAG=kos:in-use

image_id() {
  docker image inspect -f '{{.Id}}' "$1" 2>/dev/null || true
}

# drop_replaced: removes that name, and the image only with its last one.
# Docker refuses while a container uses it.
drop_replaced() {
  [[ -n "$(image_id "$REPLACED_TAG")" ]] || return 0
  docker image rm "$REPLACED_TAG" >/dev/null 2>&1 || note "$REPLACED_TAG stays: a container uses it"
}

# kos_answers: KOS's container is up, and healthy where it has a health check.
kos_answers() {
  local state
  state="$(docker inspect -f '{{.State.Status}} {{if .State.Health}}{{.State.Health.Status}}{{end}}' kos 2>/dev/null || true)"
  [[ "$state" == "running healthy" || "$state" == "running " ]]
}

# The name that keeps the image KOS runs during a build, that image, and the one that was kos:previous.
HELD=""
HELD_ID=""
WAS_PREVIOUS=""

# keep_running_image: the image KOS answers on becomes kos:previous. One
# still waiting as kos:replaced goes first: KOS answers on a newer one.
keep_running_image() {
  HELD=kos:previous
  HELD_ID="$(image_id kos:local)"
  WAS_PREVIOUS="$(image_id kos:previous)"
  [[ "$WAS_PREVIOUS" != "$HELD_ID" ]] || return 0
  if [[ -n "$WAS_PREVIOUS" ]]; then
    drop_replaced
    docker tag kos:previous "$REPLACED_TAG"
  fi
  docker tag kos:local kos:previous
}

# hold_running_image: an image KOS does not answer on is no way back:
# kos:previous stays, and this one keeps the updater's name for an image
# KOS's container is still on.
hold_running_image() {
  HELD="$IN_USE_TAG"
  HELD_ID="$(image_id kos:local)"
  docker image rm "$IN_USE_TAG" >/dev/null 2>&1 || true
  docker tag kos:local "$IN_USE_TAG"
}

# drop_before: the new image starts, so what was kept until then goes, but
# not the image KOS's container was just seen on.
drop_before() {
  drop_replaced
  [[ "$HELD" == "$IN_USE_TAG" ]] || docker image rm "$IN_USE_TAG" >/dev/null 2>&1 || true
}

# put_names_back: the names this run moved, unless the updater or another
# run of this script has moved them since.
put_names_back() {
  [[ -n "$HELD" && "$(image_id "$HELD")" == "$HELD_ID" ]] || return 0
  if [[ "$(image_id kos:local)" != "$HELD_ID" ]]; then
    # Named by the build before it failed, or by an update KOS runs by now.
    ! runs_local || return 0
    docker tag "$HELD" kos:local
  fi
  if [[ "$HELD" == "$IN_USE_TAG" || -z "$WAS_PREVIOUS" ]]; then
    docker image rm "$HELD" >/dev/null || true
  elif [[ "$WAS_PREVIOUS" != "$HELD_ID" && "$(image_id "$REPLACED_TAG")" == "$WAS_PREVIOUS" ]]; then
    docker tag "$REPLACED_TAG" kos:previous
    docker image rm "$REPLACED_TAG" >/dev/null || true
  fi
}

# build_image: a build that fails puts back the names this run moved, and ends the script with its own code.
build_image() {
  local rc=0
  compose build || rc=$?
  [[ "$rc" -ne 0 ]] || return 0
  put_names_back
  exit "$rc"
}

want_rev="$(git_src rev-parse HEAD 2>/dev/null || echo new)"
built_rev="$(cat "$BUILT_MARK" 2>/dev/null || true)"
image_rev=""
! image_exists || image_rev="$(local_rev)"
REBUILT=0
if [[ "$ENV_READY" -eq 0 ]]; then
  note "not built: $KOS_DIR/env is not written yet"
elif image_exists && [[ "$built_rev" == "$want_rev" && ( -z "$image_rev" || "$image_rev" == "$want_rev" ) ]]; then
  # The mark and the image's own label: a mark alone outlives a kos:local put back on another commit's image.
  ok "kos:local is built from ${want_rev:0:12}"
else
  if image_exists && [[ "$built_rev" == "$want_rev" ]]; then
    note "$KOS_DIR/.built-commit says ${want_rev:0:12}, but kos:local is built from ${image_rev:0:12}: building"
  fi
  # The image KOS runs stays as kos:previous, the way back (docs/vm.md,
  # Updates). One built and never started is not a way back: it never
  # takes that name from an image that ran.
  if runs_local && ! kos_answers; then
    note "kos:previous stays as it is: KOS does not answer on kos:local"
    act "keep the image KOS's container is on as $IN_USE_TAG" hold_running_image
  elif runs_local; then
    act "keep the image KOS runs as kos:previous (the one before goes once the new image starts)" keep_running_image
  elif image_exists; then
    note "kos:previous stays as it is: KOS's container does not run kos:local"
  fi
  export_version
  act "build kos:local (kosc build; a few minutes the first time)" build_image
  REBUILT=1
  act "check that kos:local starts (a throwaway container: no network, no volume, removed after)" check_boot
  if [[ "$BOOT" == fails ]]; then
    # Not recorded as built: the next run builds and checks again.
    note "kos:local DOES NOT START (its last lines are above); KOS is left on the image it runs"
  else
    [[ "$BOOT" != unchecked ]] || note "whether kos:local starts could not be checked (an update is running, a container named kos-boot-check is in the way, or the checkout's updater is older)"
    act "record the built commit in $KOS_DIR/.built-commit" record_built
    [[ "$BOOT" != starts ]] || drop_before
  fi
fi

# ---------------------------------------------------------------------------
header "Start"

running() {
  have docker && [[ -n "$(compose ps -q --status running kos 2>/dev/null || true)" ]]
}

STARTED=0
if running; then
  STARTED=1
  if [[ "$REBUILT" -eq 1 && "$BOOT" != fails ]]; then
    todo "KOS runs the image before this build; when no chat is mid-turn: kosc up -d"
  fi
  ok "KOS is running"
elif [[ "$START" -eq 0 ]]; then
  note "not started (no --start)"
elif [[ "$ENV_READY" -eq 0 ]]; then
  note "not started: $KOS_DIR/env is not written yet"
elif [[ "$BOOT" == fails ]]; then
  note "not started: kos:local does not start"
else
  act "start KOS (kosc up -d)" compose up -d
  STARTED=1
fi

# ---------------------------------------------------------------------------
header "Updates"

# The updater runs on this machine as root, never in the container, which
# has no Docker socket (docs/vm.md, Updates). It is a copy of the checkout's
# scripts/vm/update.sh, so a commit's own updater runs only once this script
# installs it again.
kos_home="$(sed -n 's/^KOS_HOST_HOME=//p' "$ROOT$KOS_DIR/compose.env" 2>/dev/null | head -n 1 || true)"
[[ "$kos_home" == /* ]] || kos_home="$KOS_DIR/home"
update_service="[Unit]
Description=KOS updater (docs/vm.md, Updates)
After=docker.service network-online.target
Wants=network-online.target
# A request that keeps starting it is cut off here: past the burst no start
# is made until the interval has passed, then the timer starts it again.
StartLimitIntervalSec=10min
StartLimitBurst=12

[Service]
Type=oneshot
ExecStart=$UPDATER tick
# A build takes minutes; a stuck one is ended, and its lock goes with it.
TimeoutStartSec=2h
Nice=10
# The script sets its own: private for what it writes, a clone's for what git writes to the checkout.
UMask=0022
# Its state and its lock, made by systemd, root's alone.
StateDirectory=kos-update
StateDirectoryMode=0700
RuntimeDirectory=kos-update
RuntimeDirectoryMode=0700
# git and docker keep their own files there, not in /root.
Environment=HOME=/var/lib/kos-update DOCKER_CONFIG=/var/lib/kos-update/docker
NoNewPrivileges=yes
PrivateTmp=yes
ProtectHome=yes
ProtectSystem=strict
# What it changes: the checkout, the built mark, KOS's home (as KOS), and Docker through its socket.
ReadWritePaths=$KOS_DIR -/run/docker.sock"
update_timer="[Unit]
Description=KOS updater, every five minutes: the nightly update and an Update now

[Timer]
OnCalendar=*:0/5
AccuracySec=30s

[Install]
WantedBy=timers.target"
update_path="[Unit]
Description=KOS updater, at once when Settings asks for an update

[Path]
# The requests folder alone: the status written beside it never starts it again.
PathChanged=$kos_home/.kos/update/requests
Unit=kos-update.service
# Past this the path unit stops watching (systemctl restart kos-update.path); the timer goes on.
TriggerLimitIntervalSec=1min
TriggerLimitBurst=10

[Install]
WantedBy=paths.target"

unit_on() {
  have systemctl && systemctl is-enabled --quiet "$1" 2>/dev/null && systemctl is-active --quiet "$1" 2>/dev/null
}


# seal_updater: the deployed Compose project and the checkout's git config and hooks, recorded for the updater.
seal_updater() {
  KOS_UPDATE_ROOT="$ROOT" "$ROOT$UPDATER" seal "$@"
}

if [[ "$AUTO_UPDATE" == 1 ]]; then
  have setpriv || die "the updater needs setpriv (util-linux), which is not installed"
  # The updater drops to uid 10001 with setpriv --reset-env, which takes the
  # environment from that uid's passwd entry: a system user with no login.
  if getent passwd "$KOS_UID" >/dev/null 2>&1; then
    ok "uid $KOS_UID has a passwd entry ($(getent passwd "$KOS_UID" | cut -d: -f1))"
  else
    getent group "$KOS_UID" >/dev/null 2>&1 || act "add group kosupd ($KOS_UID)" groupadd --system --gid "$KOS_UID" kosupd
    act "add system user kosupd ($KOS_UID; no login, no home) for the updater" \
      useradd --system --uid "$KOS_UID" --gid "$KOS_UID" --no-create-home --home-dir /nonexistent --shell /usr/sbin/nologin kosupd
  fi
  have flock || die "the updater needs flock (util-linux), which is not installed"
  # The unit may write only under /srv/kos (ProtectSystem=strict), and it writes KOS's home as KOS.
  [[ "$kos_home" == "$KOS_DIR/"* && "$kos_home" != *..* ]] ||
    die "KOS_HOST_HOME in $KOS_DIR/compose.env is $kos_home; the updater needs KOS's home under $KOS_DIR"
  updater_src="$ROOT$KOS_DIR/src/scripts/vm/update.sh"
  if [[ ! -f "$updater_src" ]]; then
    if [[ "$DRY_RUN" -eq 1 ]]; then
      act "install $UPDATER from $KOS_DIR/src/scripts/vm/update.sh" true
    else
      die "$KOS_DIR/src has no scripts/vm/update.sh; check out a newer --ref"
    fi
  else
    changed=0
    install_file "$UPDATER" 0755 "$UPDATER (from $KOS_DIR/src/scripts/vm/update.sh)" "$(cat "$updater_src")" && changed=1
    install_file "$UNITS/kos-update.service" 0644 "$UNITS/kos-update.service" "$update_service" && changed=1
    install_file "$UNITS/kos-update.timer" 0644 "$UNITS/kos-update.timer" "$update_timer" && changed=1
    install_file "$UNITS/kos-update.path" 0644 "$UNITS/kos-update.path" "$update_path" && changed=1
    [[ "$changed" -eq 0 ]] || act "reload systemd's units" systemctl daemon-reload
    if [[ "$ENV_READY" -eq 0 ]]; then
      note "the updater's seal waits for $KOS_DIR/env"
    elif [[ "$changed" -eq 0 && "$DEPLOYED" -eq 0 ]] && seal_updater --check 2>/dev/null; then
      ok "the deployed Compose project and $KOS_DIR/src/.git are sealed"
    else
      act "seal the deployed Compose project and $KOS_DIR/src/.git for the updater (kos-update seal)" seal_updater
    fi
    for unit in kos-update.timer kos-update.path; do
      if unit_on "$unit"; then
        ok "$unit is on"
      else
        act "turn on $unit" systemctl enable --now "$unit"
      fi
    done
  fi
elif [[ "$AUTO_UPDATE" == 0 ]]; then
  for unit in kos-update.timer kos-update.path; do
    if unit_on "$unit"; then
      act "turn off $unit" systemctl disable --now "$unit"
    else
      ok "$unit is off"
    fi
  done
elif unit_on kos-update.timer; then
  ok "the updater is on (--no-auto-update turns it off)"
  # What this run deployed is what the updater checks against.
  if [[ "$ENV_READY" -eq 1 && -x "$ROOT$UPDATER" ]] && { [[ "$DEPLOYED" -eq 1 ]] || ! seal_updater --check 2>/dev/null; }; then
    act "seal the deployed Compose project and $KOS_DIR/src/.git for the updater (kos-update seal)" seal_updater
  fi
else
  note "no updater: KOS is updated by hand (--auto-update installs one)"
fi
# kosc is new on every run, the updater only with --auto-update: an older one misses what the new kosc does.
if [[ -z "$AUTO_UPDATE" && -f "$ROOT$UPDATER" ]] && ! cmp -s "$ROOT$UPDATER" "$ROOT$KOS_DIR/src/scripts/vm/update.sh"; then
  note "$UPDATER is not this checkout's: sudo bash $KOS_DIR/src/scripts/vm/setup.sh --auto-update (which also turns it on)"
fi

# ---------------------------------------------------------------------------
header "Tailscale serve"

# serve_port https-port target: points one tailnet HTTPS port at a loopback port.
serve_port() {
  local port="$1" target="$2" config current
  config="$(tailscale serve status --json 2>/dev/null || true)"
  [[ -n "$config" ]] || config='{}'
  current="$(jq -r --arg k "$HOST:$port" '.Web[$k].Handlers["/"].Proxy // empty' <<<"$config")"
  if [[ "$current" == "$target" ]]; then
    ok "https://$HOST:$port serves $target"
  elif [[ -n "$current" ]] || jq -e --arg p "$port" '.TCP[$p] // empty' <<<"$config" >/dev/null; then
    note "tailnet port $port already serves ${current:-something else}; left as it is"
    todo "Tailnet port $port is taken (tailscale serve status); rerun with --https-port <free port> or free it"
  else
    act "tailscale serve https://$HOST:$port -> $target" tailscale serve --bg --https="$port" "$target"
  fi
}

if [[ "$SERVE" -eq 0 ]]; then
  note "not served (no --serve)"
elif ! ts_logged_in; then
  note "not served: Tailscale is not logged in"
elif [[ -z "$HOST" || "$HOST" != "$TS_NAME" ]]; then
  note "not served: tailscale serve answers on this machine's Tailscale name only (${TS_NAME:-none})"
elif [[ "$(ts_status | jq -r '.CertDomains // [] | length')" -eq 0 ]]; then
  note "not served: HTTPS certificates are off for the tailnet"
  todo "Turn on MagicDNS and HTTPS Certificates in the Tailscale admin console (DNS page), then run this script again with --serve"
else
  if [[ "$HTTPS_PORT" -eq 443 ]] && have ss && [[ -n "$(ss -Hltn 'sport = :443' 2>/dev/null || true)" ]]; then
    note "something on this machine listens on port 443 (a reverse proxy?); if the dashboard does not answer, rerun with --https-port 10443"
  fi
  serve_port "$HTTPS_PORT" "http://127.0.0.1:$DASHBOARD_PORT"
  serve_port "$SITES_HTTPS_PORT" "http://127.0.0.1:$SITES_PORT"
fi

# ---------------------------------------------------------------------------
header "Summary"

dashboard_url="https://${HOST:-<this machine>.<tailnet>.ts.net}"
[[ "$HTTPS_PORT" -eq 443 ]] || dashboard_url="$dashboard_url:$HTTPS_PORT"

if [[ "$DRY_RUN" -eq 1 ]]; then
  echo "Would do (${#DONE[@]}):"
else
  echo "Done (${#DONE[@]}):"
fi
if [[ ${#DONE[@]} -eq 0 ]]; then
  echo "   nothing: everything was already in place"
else
  printf '   - %s\n' "${DONE[@]}"
fi
echo "Already in place (${#SKIPPED[@]}):"
[[ ${#SKIPPED[@]} -eq 0 ]] || printf '   - %s\n' "${SKIPPED[@]}"

TODO+=(
  "Tailscale admin console: MagicDNS and HTTPS Certificates on; an access policy that lets only your own devices reach this machine on tcp:22, tcp:$HTTPS_PORT and tcp:$SITES_HTTPS_PORT. Check ssh over Tailscale works before the next step."
  "Cloud firewall: allow SSH (22/tcp) from your own address only, or nothing once Tailscale SSH works. Never open 4317, 4318, 4327, 443 or 8443 to the internet."
  "Model keys and Discord go in $KOS_DIR/env (sudoedit $KOS_DIR/env), never ANTHROPIC_API_KEY or KOS_VAULT_KEY: $DOCS/setup.md#5d-a-vm-over-tailscale"
  "Moving from a Mac that runs KOS: stop KOS there, then from its checkout run scripts/vm/sync-state.sh <this machine> (a dry run), then with --apply, and the VM commands it prints: $DOCS/setup.md#5d-a-vm-over-tailscale (Cutover)"
)
if [[ "$BOOT" == fails ]]; then
  TODO=("kos:local DOES NOT START: do not run kosc up -d. Read its last lines above (the Build step), fix what they name, then run this script again; it builds and checks again." "${TODO[@]}")
elif [[ "$STARTED" -eq 0 ]]; then
  TODO+=("Start KOS: kosc up -d. Not started by this script without --start: on a move, two hosts at once would both answer Discord and run every schedule, so start it only after the old host is stopped and its state copied.")
fi
TODO+=(
  "Sign Claude in, once: kosc exec -it kos claude, then /login, open the link, paste the code back, /exit"
  "Open $dashboard_url and give it the dashboard token (Settings, Network, Dashboard token). Read it with: sudo grep '^KOS_DASHBOARD_TOKEN=' $KOS_DIR/env | cut -d= -f2-"
  "Unlock the vault on the dashboard (Secrets), after every start of the container"
  "Pair KOS for Chrome and KOS for Mac again: Settings, Devices, Add a device"
)

# A kosc alias of the admin user's shell shadows the installed kosc. Read as
# that user, so an rc file linked elsewhere (a dotfile manager's) is still
# read, and one linked to a file only root may read reveals nothing.
alias_files=()
if [[ -n "${SUDO_USER:-}" && "$SUDO_USER" != root && "$SUDO_USER" =~ ^[a-z_][a-z0-9_-]*$ ]] && have sudo; then
  user_home="$(getent passwd "$SUDO_USER" 2>/dev/null | cut -d: -f6 || true)"
  for rc in .bashrc .zshrc .profile .bash_aliases; do
    [[ -n "$user_home" ]] || continue
    if sudo -n -u "$SUDO_USER" -- grep -Eqs '^[[:space:]]*alias[[:space:]]+kosc=' "$ROOT$user_home/$rc" 2>/dev/null; then
      alias_files+=("$user_home/$rc")
    fi
  done
fi
if [[ ${#alias_files[@]} -gt 0 ]]; then
  echo
  echo "WARNING: $SUDO_USER's shell has a kosc alias, which overrides $KOSC: builds then skip the version and read Compose from the checkout."
  echo "Remove it, then open a new shell (or run: unalias kosc):"
  for f in "${alias_files[@]}"; do
    echo "   sed -i '/^[[:space:]]*alias[[:space:]]\+kosc=/d' $f"
  done
  echo
fi

# Said plainly, last: whether the image this run built starts.
case "$BOOT" in
  starts) echo "The new image starts: kos:local answered in a throwaway container." ;;
  fails) echo "THE NEW IMAGE DOES NOT START: kos:local stopped or did not answer in a throwaway container. Do not run kosc up -d." ;;
  unchecked) echo "Whether the new image starts was not checked; before kosc up -d: sudo bash $KOS_DIR/src/scripts/vm/update.sh boot-check" ;;
esac
echo "Left for you:"
i=0
for item in "${TODO[@]}"; do
  i=$((i + 1))
  printf '   %d. %s\n' "$i" "$item"
done
echo
echo "Guide: $DOCS/vm.md"
