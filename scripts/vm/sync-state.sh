#!/usr/bin/env bash
# Copies KOS's state from this Mac to the VM (docs/setup.md, 5d): the
# workspace to /srv/kos/workspace and ~/.kos to /srv/kos/home/.kos, over ssh.
# A dry run unless --apply. Refuses while a KOS host runs here: a live host
# writes the database mid-copy, and two hosts would both answer Discord.
#
#   scripts/vm/sync-state.sh [--apply] <ssh host>
#
# The ssh user needs sudo on the VM (rsync writes as root into folders
# only uid 10001 reads); the VM-side fixes it needs are printed at the end.
set -euo pipefail

usage() {
  echo "usage: $0 [--apply] <ssh host>" >&2
  exit 2
}

APPLY=0
HOST=""
for arg in "$@"; do
  case "$arg" in
    --apply) APPLY=1 ;;
    --dry-run) APPLY=0 ;;
    -h | --help) usage ;;
    -*) echo "unknown option: $arg" >&2; usage ;;
    *) [[ -z "$HOST" ]] || usage; HOST="$arg" ;;
  esac
done
[[ -n "$HOST" ]] || usage

WORKSPACE="${KOS_WORKSPACE:-$HOME/kos-workspace}"
STATE="$HOME/.kos"
PORT="${KOS_PORT:-4317}"
VM_ROOT="${KOS_VM_ROOT:-/srv/kos}"
REPO="$(cd "$(dirname "$0")/../.." && pwd)"
# A plain absolute path: rsync 3 quotes it for the remote side itself, and the ssh commands below quote it too.
[[ "$VM_ROOT" =~ ^/[A-Za-z0-9._/-]+$ ]] || { echo "KOS_VM_ROOT must be a plain absolute path: $VM_ROOT" >&2; exit 2; }

# macOS's own rsync (openrsync, or 2.6.9 on older systems) lacks what this
# needs; Homebrew's rsync 3 does it right.
RSYNC_BIN="${KOS_RSYNC:-rsync}"
# Read the whole output first: with pipefail, head closing the pipe early
# fails the check through rsync's SIGPIPE.
RSYNC_VERSION="$("$RSYNC_BIN" --version 2>&1 || true)"
RSYNC_VERSION="${RSYNC_VERSION%%$'\n'*}"
if [[ ! "$RSYNC_VERSION" =~ ^rsync\ +version\ v?3\. ]]; then
  echo "needs rsync 3.x (brew install rsync, then run with it first on PATH or KOS_RSYNC=/opt/homebrew/bin/rsync); $RSYNC_BIN is: $RSYNC_VERSION" >&2
  exit 1
fi

for dir in "$WORKSPACE" "$STATE"; do
  [[ -d "$dir" ]] || { echo "not found: $dir" >&2; exit 1; }
done

# Anything answering on KOS's port is a host that may be writing.
code="$(curl -s -o /dev/null -m 3 -w '%{http_code}' "http://127.0.0.1:$PORT/api/health" || true)"
if [[ "$code" != "000" ]]; then
  echo "refusing: something answers on 127.0.0.1:$PORT (HTTP $code). Stop KOS first: kos service uninstall, or kos stop." >&2
  exit 1
fi
if command -v kos >/dev/null 2>&1; then
  status="$(kos status 2>&1 || true)"
elif [[ -f "$REPO/packages/cli/dist/main.js" ]]; then
  status="$(node "$REPO/packages/cli/dist/main.js" status 2>&1 || true)"
else
  status=""
fi
if [[ "$status" == *"host: live"* ]]; then
  echo "refusing: kos status says the host is live. Stop it first." >&2
  exit 1
fi

# What is not copied: Chrome's profile and caches, logs, temp files and
# installs that the VM makes again; keys that belong to this Mac alone.
WORKSPACE_EXCLUDES=(
  "/.kos/browser-profile"
  "/.kos/daemon.log*"
  "/.kos/tmp"
  "/.cache"
  "/.npm"
  "/.local"
  "/Library"
  ".DS_Store"
  "node_modules"
  ".venv"
)
STATE_EXCLUDES=(
  "/env"
  "/env.*"
  "/device-lan.pem"
  "/device-local.key"
  "/write.key"
  "/write-*.key"
  "/run"
  "/locks"
  "/workspace"
  "/connections/*/home/.cache/uv"
  "/connections/*/home/.local/share/uv"
  "/connections/*/tmp"
  "/connections/*/logs"
  ".DS_Store"
)

# Archive mode, hard links kept, numeric ids (fixed by the chown printed
# below), and what is gone here goes there too; excluded paths are never deleted.
RSYNC=("$RSYNC_BIN" -a -H --numeric-ids --delete --itemize-changes --rsync-path="sudo rsync" -e ssh)
if [[ "$APPLY" -eq 0 ]]; then
  RSYNC+=(--dry-run)
  echo "Dry run: nothing is copied. Run again with --apply to copy."
fi

sync_dir() {
  local from="$1" to="$2"
  shift 2
  local args=()
  for pattern in "$@"; do args+=("--exclude=$pattern"); done
  echo
  echo "== $from/ -> $HOST:$to/"
  "${RSYNC[@]}" "${args[@]}" "$from/" "$HOST:$to/"
}

# Quoted for the remote shell, which reads the paths again.
Q_ROOT="$(printf '%q' "$VM_ROOT")"
[[ "$APPLY" -eq 0 ]] || ssh "$HOST" "sudo mkdir -p $Q_ROOT/workspace $Q_ROOT/home/.kos"
sync_dir "$WORKSPACE" "$VM_ROOT/workspace" "${WORKSPACE_EXCLUDES[@]}"
sync_dir "$STATE" "$VM_ROOT/home/.kos" "${STATE_EXCLUDES[@]}"

R="$Q_ROOT"
cat <<EOF

Then, on the VM, before KOS starts there:

  # The backup repo still names this Mac's workspace as its work tree.
  sudo git config --file $R/workspace/.kos/backup.git/config core.worktree /workspace
  # Owned by the container's user, readable by nobody else.
  sudo chown -R 10001:10001 $R/workspace $R/home
  sudo chmod 0700 $R/workspace $R/home $R/home/.kos
  sudo find $R/home/.kos -type f -exec chmod go-rwx {} +
  # Paths that still name this Mac (/Users/...) in what KOS reads at start.
  sudo grep -ls '/Users/' $R/workspace/mcp.json $R/workspace/profile.json $R/home/.kos/connections.json || true
EOF
