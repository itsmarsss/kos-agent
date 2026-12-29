#!/usr/bin/env bash
# KOS's updater on a VM (docs/vm.md, Updates). Runs as root on the host
# under systemd, never in the container: the container gets no Docker
# socket, so it cannot rebuild itself, and must not be able to.
#
#   kos-update tick    what the timer and the path unit run
#   kos-update now     update the checkout's branch now, by hand
#
# Each tick: reads the nightly setting and an "Update now" or "Check now"
# request the dashboard left in KOS's home, and updates when one is due; else
# it looks at origin when that is due, and changes nothing. An update
# fast-forwards the checkout's branch to its head on origin only once every
# GitHub check run and suite on that commit passed, builds it (`kosc
# build`), and restarts KOS onto it (`kosc up -d`) only while no chat is
# mid-turn. A failed build leaves the running KOS as it was. A commit that
# changes what builds or what runs as root (a Dockerfile, a Compose file,
# the updater, a workflow, a symlink) is never taken: it waits for a hand
# update. Compose never reads the checkout: kosc runs the root-owned copy
# setup.sh deployed to /srv/kos/deploy. Before KOS is moved to an image,
# the image is started in a throwaway container and must answer; when KOS
# does not come back on it all the same, it is put back on kos:previous.
# It writes what it did to a status file KOS shows in Settings, System, and
# to journald.
#
#   kos-update seal    what setup.sh runs: records the deployed Compose
#                      project (the owner's docker-compose.local.yml with
#                      it) and the checkout's git config and hooks
#   kos-update boot-check [image]
#                      starts an image (kos:local) in the throwaway
#                      container: exit 0 when it answers, 3 when it does
#                      not, 4 when it could not be tried (an update is
#                      running, or the container's name is taken)
#   kos-update boot-remove
#                      removes that container, when it is the updater's
#
# KOS's home belongs to the container (uid 10001), so everything this
# script reads or writes there it does as that uid (setpriv): a link or a
# pipe planted there reaches nothing the container could not.
#
# KOS_UPDATE_ROOT is for tests only: it prefixes every path, as
# KOS_SETUP_ROOT does for setup.sh (scripts/vm/update.test.mjs).
set -euo pipefail
# What this writes is root's alone: its state, the seals, the built mark, its
# temporary files. Git's writes to the checkout are the exception (git_src).
umask 077

ROOT="${KOS_UPDATE_ROOT:-}"
KOS_DIR=/srv/kos
KOS_UID=10001
SRC="$ROOT$KOS_DIR/src"
ENV_FILE="$ROOT$KOS_DIR/env"
COMPOSE_ENV="$ROOT$KOS_DIR/compose.env"
BUILT_MARK="$ROOT$KOS_DIR/.built-commit"
# What setup.sh deployed by hand: the Compose file kosc runs, and the seals this checks against.
DEPLOY="$ROOT$KOS_DIR/deploy"
CONFIG_SEAL="$DEPLOY/config.json"
GIT_SEAL="$DEPLOY/git.seal"
# The owner's own Compose file, optional; kosc loads it after the deployed one, or refuses to (docs/vm.md, Your own Compose file).
LOCAL_NAME="$KOS_DIR/deploy/docker-compose.local.yml"
LOCAL_COMPOSE="$ROOT$LOCAL_NAME"
LOCAL_SEAL="$DEPLOY/local.seal"
# Who must own the checkout's .git; a test's own uid in tests.
OWNER_UID="${KOS_UPDATE_OWNER_UID:-0}"
KOSC="$ROOT/usr/local/bin/kosc"
STATE_DIR="$ROOT/var/lib/kos-update"
STATE="$STATE_DIR/state"
# systemd's RuntimeDirectory for the unit; flock on it, released when the process goes however it goes.
LOCK="$ROOT/run/kos-update/lock"
API=http://127.0.0.1:4317
GITHUB_API=https://api.github.com

# An "Update now", or a night's update, keeps trying this long (chats mid-turn, checks still running).
WINDOW=3600
# How often the head on origin is looked at for Settings' "Update available".
CHECK_EVERY=3600
# A pending, unreachable or rate-limited check is asked again after this long.
CI_RECHECK=300
# The most Update now requests taken in an hour: each asks GitHub up to four times, and it answers 60 an hour without a token.
ASKS_AN_HOUR=6
# And of Check now: GitHub's last answer about a commit is used again, so each asks less.
LOOKS_AN_HOUR=12
REQUEST_MAX=1024
CONFIG_MAX=1024
# The most of KOS's /api/status this reads.
STATUS_MAX=65536
# How long KOS gets to answer its health check once started on the new image.
HEALTH_WAIT="${KOS_UPDATE_HEALTH_WAIT:-180}"
# How long the KOS running now gets to answer, before the image it runs is taken for no way back.
KEEP_WAIT=$((HEALTH_WAIT < 30 ? HEALTH_WAIT : 30))
# The throwaway container an image is started in before KOS is moved to it: a name of
# its own and a label, removed by that name before and after, and only while it carries
# the label; how long the image gets to answer there, and how long it must then stay up.
BOOT_NAME=kos-boot-check
BOOT_LABEL=kos.boot-check
BOOT_WAIT="${KOS_UPDATE_BOOT_WAIT:-180}"
BOOT_SETTLE="${KOS_UPDATE_BOOT_SETTLE:-5}"
# The image before, held under a tag of its own while a build moves kos:local.
HOLD_TAG=kos:before-build
# The image KOS's container sits on, not answering, once a build took kos:local from it:
# a container's image always keeps a name, and this one goes when the container has left it.
IN_USE_TAG=kos:in-use
# A night does not try again a step that failed this many times in a row; Update now does.
SAME_FAILURES=3
# How long a seal waits for an update that is running.
SEAL_WAIT=120
DEFAULT_HOUR=4

NOW="$(date +%s)"

log() {
  echo "kos-update: $*"
}

die() {
  echo "kos-update: $*" >&2
  exit 1
}

have() {
  command -v "$1" >/dev/null 2>&1
}

short() {
  printf '%s' "${1:0:7}"
}

# ---------------------------------------------------------------------------
# The host's own state: root's, outside KOS's reach, never read from KOS's home.

state_get() {
  [[ -f "$STATE" ]] || return 0
  sed -n "s/^$1=//p" "$STATE" | head -n 1 || true
}

# state_set key value: one line per key; values are this script's own, single-line.
state_set() {
  local key="$1" value="${2//$'\n'/ }" tmp
  mkdir -p "$STATE_DIR"
  tmp="$(mktemp "$STATE.XXXXXX")"
  { [[ -f "$STATE" ]] && grep -v "^$key=" "$STATE" || true; } >"$tmp"
  [[ -z "$value" ]] || printf '%s=%s\n' "$key" "$value" >>"$tmp"
  mv -f "$tmp" "$STATE"
}

# One updater at a time: flock on a file in the runtime directory, held by
# file descriptor 9 until this process ends, however it ends.
# take_lock [seconds]: at once, or waiting that long for the updater that holds it.
take_lock() {
  mkdir -p "$(dirname "$LOCK")"
  exec 9>"$LOCK"
  if [[ -n "${1:-}" ]]; then
    flock -w "$1" 9
  else
    flock -n 9
  fi
}

# ---------------------------------------------------------------------------
# KOS's home, as uid 10001.

as_kos() {
  setpriv --reuid="$KOS_UID" --regid="$KOS_UID" --clear-groups --inh-caps=-all --bounding-set=-all --no-new-privs --reset-env -- "$@"
}

LIMIT=()
have timeout && LIMIT=(timeout 10)

# compose_value key: a value of compose.env, root's own file.
compose_value() {
  { sed -n "s/^$1=//p" "$COMPOSE_ENV" 2>/dev/null || true; } | head -n 1
}

kos_home="$(compose_value KOS_HOST_HOME)"
[[ "$kos_home" == /* ]] || kos_home="$KOS_DIR/home"
UPDATE_DIR="$ROOT$kos_home/.kos/update"
# A folder of its own, which the path unit watches: the status written beside it never starts the updater again.
REQUESTS="$UPDATE_DIR/requests"

# read_kos file max: at most max+1 bytes of a file in KOS's home, read as KOS; nothing when there is none.
read_kos() {
  as_kos ${LIMIT[@]+"${LIMIT[@]}"} head -c "$(($2 + 1))" -- "$1" 2>/dev/null || true
}

# kos_jq args...: jq over what KOS wrote (on stdin), run as KOS, never as root.
kos_jq() {
  as_kos ${LIMIT[@]+"${LIMIT[@]}"} env HOME=/nonexistent jq "$@"
}

# ---------------------------------------------------------------------------
# What the owner set in Settings, System: on or off, and the hour. A file
# KOS writes, so only these two fields are taken, each checked; a file that
# is not that turns the nightly update off and says why.

ENABLED=1
HOUR=$DEFAULT_HOUR
CONFIG_PROBLEM=""

load_config() {
  local body fields
  body="$(read_kos "$UPDATE_DIR/config.json" "$CONFIG_MAX")"
  [[ -n "$body" ]] || return 0
  if [[ ${#body} -gt $CONFIG_MAX ]]; then
    ENABLED=0
    CONFIG_PROBLEM="the nightly setting is too long to be KOS's; off until it is saved again"
    return 0
  fi
  if ! fields="$(kos_jq -er '
      select(type == "object" and (keys - ["v", "enabled", "hour"] | length == 0) and .v == 1
        and (.enabled | type == "boolean") and (.hour | type == "number" and . == floor and . >= 0 and . <= 23))
      | "\(if .enabled then 1 else 0 end) \(.hour | floor | tostring)"' <<<"$body" 2>/dev/null)" ||
    [[ ! "$fields" =~ ^[01]\ [0-9]{1,2}$ ]] || [[ "${fields#* }" -gt 23 ]]; then
    ENABLED=0
    CONFIG_PROBLEM="the nightly setting is not one KOS writes; off until it is saved again"
    return 0
  fi
  read -r ENABLED HOUR <<<"$fields"
}

# The zone KOS runs in, so 04:00 means the owner's 04:00: KOS's TZ, else the machine's.
zone() {
  local tz
  tz="$({ sed -n 's/^TZ=//p' "$ENV_FILE" 2>/dev/null || true; } | head -n 1 | tr -d '"'"'")"
  [[ -n "$tz" ]] || tz="$(cat "$ROOT/etc/timezone" 2>/dev/null || true)"
  [[ "$tz" =~ ^[A-Za-z0-9_+/-]+$ ]] || tz=UTC
  printf '%s' "$tz"
}
TZ_NAME="$(zone)"

# taken kind: when each request of the kind (update, check) was taken in the last hour, oldest first, on one line.
taken() {
  local at recent=()
  for at in $(state_get "taken_$1"); do
    [[ $((NOW - at)) -ge 3600 ]] || recent+=("$at")
  done
  echo "${recent[*]:-}"
}

# next_of kind: when another request of the kind is taken, or nothing when one is taken now.
next_of() {
  local recent most=$ASKS_AN_HOUR
  [[ "$1" != check ]] || most=$LOOKS_AN_HOUR
  read -ra recent <<<"$(taken "$1")"
  [[ ${#recent[@]} -lt $most ]] || echo $((recent[0] + 3600))
}

# An "Update now" or a "Check now" from the dashboard: a fixed shape, one of
# two actions, no argument that names a repository, a branch, a commit or a
# command. An update can only ask for what the nightly update does, sooner; a
# check only for the hourly look. Read once and removed; one that cannot be
# removed is ignored, and remembered (by its checksum) so it is never taken
# twice.
LOOK=0
read_request() {
  local file="$REQUESTS/request.json" body id
  body="$(read_kos "$file" "$REQUEST_MAX")"
  [[ -n "$body" ]] || return 0
  id="$(printf '%s' "$body" | cksum | tr -d ' ')"
  if [[ "$(state_get handled_request)" == "$id" ]]; then
    as_kos rm -f -- "$file" 2>/dev/null || true
    return 0
  fi
  state_set handled_request "$id"
  if ! as_kos rm -f -- "$file" 2>/dev/null; then
    log "ignored an update request: it could not be removed"
    return 0
  fi
  if [[ ${#body} -gt $REQUEST_MAX ]]; then
    log "refused an update request: too long"
    return 0
  fi
  local asked action by
  # shellcheck disable=SC2016 # jq's own variables
  if ! asked="$(kos_jq -er --argjson now "$NOW" '
      select(type == "object" and (keys - ["v", "action", "at", "by"] | length == 0) and .v == 1 and (.action == "update" or .action == "check")
        and (.at | type == "number") and .at <= ($now + 300) * 1000 and .at >= ($now - 86400) * 1000
        and ((.by // "") | type == "string" and test("^[A-Za-z0-9 ._@-]{0,60}$")))
      | "\(.action) \(if (.by // "") == "" then "the dashboard" else .by end)"' <<<"$body" 2>/dev/null)"; then
    log "refused an update request: not the shape KOS writes, or older than a day"
    return 0
  fi
  action="${asked%% *}"
  by="${asked#* }"
  if [[ -n "$(next_of "$action")" ]]; then
    log "refused a request to $action by $by: too many were taken in the last hour"
    return 0
  fi
  state_set "taken_$action" "$(taken "$action") $NOW"
  log "$action asked for by $by"
  if [[ "$action" == check ]]; then
    LOOK=1
  else
    state_set now_since "$NOW"
  fi
}

# ---------------------------------------------------------------------------
# The checkout, GitHub's checks and KOS.

# Git as root on the checkout, with nothing from outside the checkout's
# sealed config: no system or global config, no fsmonitor, no hooks, no
# filter, the checkout alone trusted. Under umask 022, whatever this script
# and its unit run under: what a fetch or a merge writes is as a clone's
# (0644, folders 0755), never root's alone. An image build copies the
# checkout's modes, and KOS runs as another uid; /srv/kos/src itself is 0700.
git_src() {
  (
    umask 022
    GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null GIT_TERMINAL_PROMPT=0 \
      git -c core.fsmonitor= -c core.hooksPath=/dev/null -c "safe.directory=$SRC" \
      -c filter.lfs.smudge= -c filter.lfs.clean= -c filter.lfs.process= -c filter.lfs.required=false \
      -C "$SRC" "$@"
  )
}

# git_seal: a hash of the checkout's .git/config and its hooks, names and contents.
git_seal() {
  {
    cat "$SRC/.git/config" 2>/dev/null || true
    if [[ -d "$SRC/.git/hooks" ]]; then
      (cd "$SRC/.git" && find hooks -type f | LC_ALL=C sort | while IFS= read -r f; do
        printf '\n== %s\n' "$f"
        cat "$f"
      done)
    fi
  } | openssl dgst -sha256 -r | cut -d' ' -f1
}

# git_problem: why git must not run as root on the checkout, or nothing:
# its .git not root's, or its config or hooks changed since setup.sh sealed them.
git_problem() {
  local stranger
  stranger="$(find "$SRC/.git" "$SRC/.git/config" "$SRC/.git/hooks" -maxdepth 0 ! -user "$OWNER_UID" 2>/dev/null | head -n 1)"
  if [[ -n "$stranger" ]]; then
    echo "${stranger#"$ROOT"} is not root's"
  elif grep -Eiq '^[[:space:]]*\[[[:space:]]*include' "$SRC/.git/config" 2>/dev/null; then
    echo "the checkout's .git/config includes another file (include or includeIf); remove it, then run setup.sh --auto-update"
  elif [[ ! -f "$GIT_SEAL" ]]; then
    echo "nothing is sealed yet; run setup.sh --auto-update"
  elif [[ "$(git_seal)" != "$(cat "$GIT_SEAL")" ]]; then
    echo "the checkout's .git/config or hooks changed since setup.sh sealed them; read them, then run setup.sh --auto-update"
  fi
}

BRANCH=""
REPO_SLUG=""
PROBLEM=""

# inspect_checkout: the branch and the GitHub repository of the checkout, or
# in PROBLEM why it cannot be fast-forwarded.
inspect_checkout() {
  PROBLEM=""
  if [[ ! -e "$SRC/.git" ]]; then
    PROBLEM="$KOS_DIR/src is not a git checkout"
    return
  fi
  PROBLEM="$(git_problem)"
  [[ -z "$PROBLEM" ]] || return 0
  if [[ -n "$(git_src status --porcelain 2>/dev/null)" ]]; then
    PROBLEM="$KOS_DIR/src has local changes"
    return
  fi
  BRANCH="$(git_src symbolic-ref -q --short HEAD 2>/dev/null || true)"
  if [[ -z "$BRANCH" ]]; then
    PROBLEM="$KOS_DIR/src is pinned to a tag or commit (a detached HEAD), not on a branch"
    return
  fi
  if [[ ! "$BRANCH" =~ ^[A-Za-z0-9._/-]+$ || "$BRANCH" == *..* ]]; then
    PROBLEM="$KOS_DIR/src is on a branch this updater does not take"
    return
  fi
  local origin
  origin="$(git_src remote get-url origin 2>/dev/null || true)"
  if [[ "$origin" =~ ^https://github\.com/([A-Za-z0-9_.-]+)/([A-Za-z0-9_.-]+)$ ]]; then
    REPO_SLUG="${BASH_REMATCH[1]}/${BASH_REMATCH[2]%.git}"
  else
    PROBLEM="origin is not a GitHub https URL, so its checks cannot be read"
  fi
}

fetch_head() {
  git_src fetch -q origin "+refs/heads/$BRANCH:refs/remotes/origin/$BRANCH" 2>/dev/null &&
    git_src rev-parse -q --verify "refs/remotes/origin/$BRANCH^{commit}"
}

# github_get path out: an answer of GitHub's public API about this repository, without a token; its HTTP status on stdout.
github_get() {
  curl -sS -m 20 -o "$2" -w '%{http_code}' -H 'Accept: application/vnd.github+json' -H 'User-Agent: kos-update' \
    "$GITHUB_API/repos/$REPO_SLUG/$1" 2>/dev/null || true
}

# github_all sha kind out: every page of a commit's check runs or check
# suites, as {total, items}; fails on any answer but 200, and on a list
# shorter than GitHub's own count of it: one left out may have failed.
GITHUB_PAGES=10
github_all() {
  local sha="$1" kind="$2" out="$3" page=1 dir total=-1
  dir="$(mktemp -d)"
  while [[ "$page" -le "$GITHUB_PAGES" ]]; do
    [[ "$(github_get "commits/$sha/$kind?per_page=100&page=$page" "$dir/$page.json")" == 200 ]] || { rm -rf "$dir"; return 1; }
    total="$(jq -r '.total_count | if type == "number" then . else -1 end' "$dir/$page.json" 2>/dev/null || echo -1)"
    [[ "$total" =~ ^[0-9]+$ ]] || { rm -rf "$dir"; return 1; }
    [[ $((page * 100)) -lt "$total" ]] || break
    page=$((page + 1))
  done
  jq -es --arg key "${kind//-/_}" '{total: .[0].total_count, items: [.[][$key][]?]} | select((.items | length) == .total)' "$dir"/*.json >"$out" 2>/dev/null || { rm -rf "$dir"; return 1; }
  rm -rf "$dir"
}

# full_run: how the newest finished full run of CI on the branch went (nightly,
# or started by hand): success, failure or unreachable. None yet is success.
full_run() {
  local dir event answer=unreachable
  dir="$(mktemp -d)"
  for event in schedule workflow_dispatch; do
    [[ "$(github_get "actions/workflows/ci.yml/runs?branch=$BRANCH&event=$event&status=completed&per_page=1" "$dir/$event.json")" == 200 ]] || { rm -rf "$dir"; printf unreachable; return; }
  done
  answer="$(jq -rs 'if all(.[]; .workflow_runs | type == "array") then
      [.[].workflow_runs[]] | max_by(.created_at) | if . == null or .conclusion == "success" then "success" else "failure" end
    else "unreachable" end' "$dir"/*.json 2>/dev/null || echo unreachable)"
  rm -rf "$dir"
  printf '%s' "$answer"
}

# ci_state sha [now]: success, pending, failure, full-failure (a job was skipped
# and the full run it rests on failed), none (no checks), or unreachable
# (GitHub not answering, or its rate limit). Every check run and every check
# suite on the commit must have finished in success. A skipped job or suite (a
# run whose every job was skipped) of GitHub Actions counts as passed only when
# Actions' own `check` succeeded on this commit, in the latest attempt of each
# run that has one, and the newest full run passed: what a run leaves out rests
# on those. Every answer is asked again after CI_RECHECK, as a later run can
# fail on the same commit; with `now`, a success is always asked again, unless
# this same tick asked.
ci_state() {
  local sha="$1" now="${2:-}" kept at age runs suites state
  if [[ "$(state_get ci_sha)" == "$sha" ]]; then
    kept="$(state_get ci_state)"
    at="$(state_get ci_at)"
    [[ "$at" =~ ^[0-9]+$ ]] || at=0
    age=$((NOW - at))
    if [[ "$age" -eq 0 || ( "$age" -gt 0 && "$age" -lt "$CI_RECHECK" && ! ( -n "$now" && "$kept" == success ) ) ]]; then
      printf '%s' "$kept"
      return
    fi
  fi
  runs="$(mktemp)"
  suites="$(mktemp)"
  state=unreachable
  # The suites first: when they had ended, the check runs read after them are all there and done.
  if github_all "$sha" check-suites "$suites" && github_all "$sha" check-runs "$runs"; then
    # A suite with no check runs is an App installed on the repository that ran nothing on this commit.
    state="$(jq -rn --slurpfile r "$runs" --slurpfile s "$suites" '
      def judge:
        if .total == 0 then "none"
        elif any(.items[]; .status != "completed") then "pending"
        elif all(.items[]; .conclusion == "success") then "success"
        else "failure" end;
      # By the id of the App (15368, GitHub Actions): any App can name a check run "check".
      def actions: .app.id == 15368;
      def ran: .items |= map(select((.latest_check_runs_count // 1) > 0)) | .total = (.items | length);
      # Jobs are skipped before `check` begins: until the suites end, one skipped without it is unfinished.
      def skips($check; $open):
        .items |= map(if (actions and .conclusion == "skipped") | not then .
            elif ($check | length) == 0 then (if $open then .status = "queued" else . end)
            elif all($check[]; .conclusion == "success") then .conclusion = "success"
            else . end);
      ($s[0] | ran) as $suites
      | [$r[0].items[] | select(actions and .name == "check")] as $check
      | any($suites.items[]; .status != "completed") as $open
      | [$r[0], $suites | skips($check; $open) | judge] as $both
      | if ($both | index("failure")) then "failure"
        elif ($both | index("pending")) then "pending"
        elif ($both | index("none")) then "none"
        else "success" end' 2>/dev/null || echo unreachable)"
    if [[ "$state" == success ]] && jq -es 'any(.[].items[]; .conclusion == "skipped")' "$runs" "$suites" >/dev/null 2>&1; then
      state="$(full_run)"
      [[ "$state" != failure ]] || state=full-failure
    fi
  fi
  rm -f "$runs" "$suites"
  state_set ci_sha "$sha"
  state_set ci_state "$state"
  state_set ci_at "$NOW"
  printf '%s' "$state"
}

# What an update must never take unattended: what builds the images and
# what runs as root on this machine (any Dockerfile or Compose file, the
# images' folder and ignore list, the updater and setup), and the workflows
# and scripts/ci, whose passing is the gate and which decide what it takes. A Compose file is never read from the checkout
# (kosc runs /srv/kos/deploy's), but a new one is held too, for the owner
# to deploy by hand. Matched on every path a commit touches, renames split.
HELD_FILES='(^|/)[^/]*Dockerfile[^/]*$|(^|/)[^/]*compose[^/]*\.ya?ml$|^docker/|(^|/)\.dockerignore$|^scripts/(vm|ci)/|^\.github/workflows/'

# HELD: the files between two commits an update must not take, and every
# symlink added, changed or removed (git mode 120000). NUL-separated, so a
# file name of any characters is read whole; renames as a delete and an add.
HELD=()
held_between() {
  HELD=()
  local meta path diff
  diff="$(mktemp)"
  # A diff git could not make holds the update: never taken unread.
  if ! git_src diff --no-renames --no-ext-diff --no-textconv --raw -z "$1" "$2" >"$diff" 2>/dev/null; then
    rm -f "$diff"
    HELD=("(git could not list the changes)")
    return
  fi
  while IFS= read -r -d '' meta && IFS= read -r -d '' path; do
    # Shown and logged: no control character of a name reaches the journal or the status.
    path="${path//[[:cntrl:]]/?}"
    if [[ "$meta" == *120000* ]]; then
      HELD+=("$path (a symlink)")
    elif [[ "$path" =~ $HELD_FILES ]]; then
      HELD+=("$path")
    fi
  done <"$diff"
  rm -f "$diff"
}

# held_json from to: HELD as a JSON array on one line.
held_json() {
  held_between "$1" "$2"
  jq -cn '$ARGS.positional' --args ${HELD[@]+"${HELD[@]}"}
}

# held_words: HELD for a line of the log and the status.
held_words() {
  local IFS=,
  local list="${HELD[*]:0:5}"
  printf '%s%s' "${list//,/, }" "$([[ ${#HELD[@]} -le 5 ]] || echo ", and $((${#HELD[@]} - 5)) more")"
}

# resolved_config: the Compose project kosc runs, as Compose resolves it,
# without what may change between two of setup.sh's runs: the environment
# (keys rotate in the env file) and the version build arguments. Parsed as
# KOS, never as root.
resolved_config() {
  "$KOSC" config --format json 2>/dev/null | kos_jq -cS '
    del(.services[]?.environment)
    | .services |= map_values(
        if .build.args then
          .build.args |= del(.KOS_VERSION_SHA, .KOS_VERSION_DATE, .KOS_VERSION_BRANCH, .KOS_VERSION_REPO)
          | if .build.args == {} then del(.build.args) else . end
        else . end)'
}

# local_seal: a hash of the owner's own Compose file, or nothing without one.
# Of its bytes: the resolved project leaves the environment out, and this
# file's is no key that rotates.
local_seal() {
  [[ -f "$LOCAL_COMPOSE" ]] || return 0
  openssl dgst -sha256 -r "$LOCAL_COMPOSE" | cut -d' ' -f1
}

# config_failed: why kosc said no project: its own refusal of the owner's
# file, in its words. Compose's are left out: they can quote a file's values.
config_failed() {
  local why
  why="$("$KOSC" config --quiet 2>&1 >/dev/null | sed -n 's/^kosc: \(refusing .*\)/\1/p' | head -n 1 || true)"
  echo "${why:-kosc config failed; run it to see why}"
}

# network_problem config: an external network of the project that does not
# exist, or nothing. Compose does not make those, so no start would work.
network_problem() {
  local name names
  names="$(kos_jq -r '.networks[]? | select(.external == true) | .name' <<<"$1")" || {
    echo "the networks of the Compose project could not be read"
    return
  }
  while IFS= read -r name; do
    if [[ -z "$name" ]] || docker network inspect -- "$name" >/dev/null 2>&1; then
      continue
    elif docker network ls -q >/dev/null 2>&1; then
      echo "the Docker network $name, which KOS joins, does not exist (docker network ls); start what makes it, then ask for the update again"
    else
      echo "Docker did not say whether the network $name exists (systemctl status docker)"
    fi
    return
  done <<<"$names"
}

# start_problem: the running KOS was not started with the owner's file as it
# is, by its container's label; or nothing. Else an update would start that
# change with its own, and a rollback of the image would not undo it.
start_problem() {
  local running
  running="$(docker inspect -f '{{.State.Running}} {{ index .Config.Labels "kos.own-compose" }}' kos 2>/dev/null || true)"
  [[ "$running" != "true"* || "${running#true}" == " $(local_seal)" ]] ||
    echo "the running KOS was not started with $LOCAL_NAME as it is now (added, changed or removed); run kosc up -d"
}

# config_problem: why the Compose project is not the one setup.sh deployed, or cannot start, or nothing.
config_problem() {
  local now network
  [[ -f "$CONFIG_SEAL" ]] || { echo "the deployed Compose project is not recorded; run setup.sh --auto-update"; return; }
  now="$(resolved_config)" || { config_failed; return; }
  if [[ "$(local_seal)" != "$(cat "$LOCAL_SEAL" 2>/dev/null || true)" ]]; then
    echo "$LOCAL_NAME was added, changed or removed since it was sealed; read it, then run kos-update seal"
  elif [[ -z "$now" || "$now" != "$(cat "$CONFIG_SEAL")" ]]; then
    echo "the Compose project is not the one setup.sh deployed; read it (kosc config), then run setup.sh --auto-update"
  else
    network="$(network_problem "$now")"
    if [[ -n "$network" ]]; then echo "$network"; else start_problem; fi
  fi
}

# seal [--check]: records what setup.sh deployed; with --check, says whether it is recorded as it is now.
seal() {
  local config git own
  inspect_seal_inputs
  ! grep -Eiq '^[[:space:]]*\[[[:space:]]*include' "$SRC/.git/config" 2>/dev/null ||
    die "$KOS_DIR/src/.git/config includes another file (include or includeIf); remove it first"
  config="$(resolved_config)" || die "$(config_failed)"
  [[ -n "$config" ]] || die "kosc config said nothing"
  git="$(git_seal)"
  own="$(local_seal)"
  # A kosc from before the file ignores it without a word: sealed, it would seem to run.
  # shellcheck disable=SC2016 # jq's own variable
  [[ -z "$own" ]] || kos_jq -e --arg own "$own" '.services.kos.labels["kos.own-compose"] == $own' <<<"$config" >/dev/null ||
    die "the installed kosc does not load $LOCAL_NAME; run setup.sh --auto-update"
  if [[ "${1:-}" == --check ]]; then
    [[ -f "$CONFIG_SEAL" && -f "$GIT_SEAL" && "$(cat "$CONFIG_SEAL")" == "$config" && "$(cat "$GIT_SEAL")" == "$git" &&
      "$(cat "$LOCAL_SEAL" 2>/dev/null || true)" == "$own" ]]
    return
  fi
  mkdir -p "$DEPLOY"
  printf '%s\n' "$config" >"$CONFIG_SEAL"
  printf '%s\n' "$git" >"$GIT_SEAL"
  if [[ -n "$own" ]]; then
    printf '%s\n' "$own" >"$LOCAL_SEAL"
  else
    rm -f "$LOCAL_SEAL"
  fi
  # The owner's hand on this machine: a night tries again what it had stopped trying.
  forget_failures
  log "sealed the deployed Compose project and $KOS_DIR/src/.git"
  own="$(start_problem)"
  [[ -z "$own" ]] || log "$own"
}

inspect_seal_inputs() {
  [[ -f "$DEPLOY/docker-compose.yml" ]] || die "$KOS_DIR/deploy/docker-compose.yml is missing; run setup.sh"
}

# The commit the running KOS was built from, by its image's label; nothing for an image from before labels.
running_revision() {
  local rev
  rev="$(docker inspect -f '{{ index .Config.Labels "org.opencontainers.image.revision" }}' kos 2>/dev/null || true)"
  [[ "$rev" =~ ^[0-9a-f]{40}$ ]] && printf '%s' "$rev"
  return 0
}

# image_revision tag: the commit an image was built from, by the same label.
image_revision() {
  local rev
  rev="$(docker image inspect -f '{{ index .Config.Labels "org.opencontainers.image.revision" }}' "$1" 2>/dev/null || true)"
  [[ "$rev" =~ ^[0-9a-f]{40}$ ]] && printf '%s' "$rev"
  return 0
}

# container_runs tag: whether KOS's container runs the image a tag names. By
# image id, so an image without a label is known too; else by the commit
# both were built from, should an image store name an image one way in a
# container and another under its tag.
container_runs() {
  local running image rev
  running="$(docker inspect -f '{{.Image}}' kos 2>/dev/null || true)"
  image="$(docker image inspect -f '{{.Id}}' "$1" 2>/dev/null || true)"
  [[ -n "$image" ]] || return 1
  [[ "$running" != "$image" ]] || return 0
  rev="$(running_revision)"
  [[ -n "$rev" && "$rev" == "$(image_revision "$1")" ]]
}

# What kos_get runs in KOS's container. The KOS there proves itself first
# (packages/harness/src/kernel/hostproof.ts), by its own image's code: an
# image from before the proof has none, and is asked all the same, so an
# older KOS, and one rolled back to, is still heard.
KOS_ASK='
import { existsSync } from "node:fs";
const kos = "http://127.0.0.1:4317", proof = "/app/packages/harness/dist/kernel/hostproof.js";
const at = existsSync(proof) ? await (await import(proof)).provenAt(kos, 5000) : kos;
if (!at) process.exit(1);
const res = await fetch(at + process.argv[1], { headers: { authorization: `Bearer ${process.env.KOS_DASHBOARD_TOKEN ?? ""}` }, redirect: "error", signal: AbortSignal.timeout(8000) });
if (!res.ok) process.exit(1);
process.stdout.write(await res.text());
'

# kos_get path: a route of KOS's, asked from inside its container with the
# token already there: none crosses a port of the VM's, which another
# account could hold while KOS is down.
kos_get() {
  ${LIMIT[@]+"${LIMIT[@]}"} docker exec kos node --input-type=module -e "$KOS_ASK" "$1" 2>/dev/null | head -c "$STATUS_MAX"
}

# kos_healthy: KOS is well, and its port on this machine answers: any answer, asked without the token (a 401 then).
kos_healthy() {
  kos_get /api/health >/dev/null && curl -sS -m 10 -o /dev/null "$API/api/health" 2>/dev/null
}

# kos_idle: KOS_NOW is idle, busy (BUSY_COUNT chats and builds mid-turn), or down when KOS does not answer.
KOS_NOW=down
BUSY_COUNT=0
kos_idle() {
  local body
  body="$(kos_get /api/status || true)"
  BUSY_COUNT="$(kos_jq -r '.restart.busy | if type == "array" then length else "x" end' <<<"$body" 2>/dev/null || echo x)"
  if [[ ! "$BUSY_COUNT" =~ ^[0-9]+$ ]]; then
    KOS_NOW=down
  elif [[ "$BUSY_COUNT" -eq 0 ]]; then
    KOS_NOW=idle
  else
    KOS_NOW=busy
  fi
}

# wait_healthy [seconds]: whether KOS is well within that long, asked every 5 s.
wait_healthy() {
  local waited=0 within="${1:-$HEALTH_WAIT}"
  while [[ "$waited" -lt "$within" ]]; do
    if kos_healthy; then
      return 0
    fi
    sleep 5
    waited=$((waited + 5))
  done
  kos_healthy
}

# ---------------------------------------------------------------------------
# The boot check: an image is started before KOS is moved to it.

BOOT_STARTED=0

# boot_remove: removes the throwaway container, by its own name and only
# when it carries the updater's label: one left by a run that died goes,
# and a container of that name that is somebody else's is never touched
# (it fails then). With what Docker made for it; nothing else is removed.
boot_remove() {
  local label
  label="$(docker inspect --type container -f "{{ index .Config.Labels \"$BOOT_LABEL\" }}" "$BOOT_NAME" 2>/dev/null)" || return 0
  [[ "$label" == 1 ]] || return 1
  docker rm -f -v "$BOOT_NAME" >/dev/null 2>&1 || true
}

boot_running() {
  [[ "$(docker inspect -f '{{.State.Running}}' "$BOOT_NAME" 2>/dev/null || true)" == true ]]
}

# Any HTTP answer of KOS's, a 401 included; asked from inside, since the
# container has no network. One that accepts and never answers is cut off.
boot_answers() {
  ${LIMIT[@]+"${LIMIT[@]}"} docker exec "$BOOT_NAME" node -e 'fetch("http://127.0.0.1:4317/api/health", { signal: AbortSignal.timeout(5000) }).then(() => process.exit(0), () => process.exit(1))' >/dev/null 2>&1
}

# boot_check image: whether the image starts: 0 when it does, 1 when it
# does not, 2 when it could not be tried. A throwaway container with no
# network, no published port, no volume and nothing of the host's (not its
# env file: a token made here and forgotten; an empty home and workspace,
# in memory), read-only but for those, under limits like KOS's own and the
# first to go when memory runs out. It must answer /api/health within
# BOOT_WAIT and still be up and answering BOOT_SETTLE later. Its last lines
# go to the journal when it does not. Removed whatever happened.
boot_check() {
  local image="$1" token until rc=1 err
  if ! boot_remove; then
    log "a container named $BOOT_NAME is not the updater's (no $BOOT_LABEL label): not removed, and $image not checked"
    return 2
  fi
  token="$(openssl rand -hex 32)"
  err="$(mktemp)"
  BOOT_STARTED=1
  until=$(($(date +%s) + BOOT_WAIT))
  # The token's name alone on the command line; its value in docker's own environment.
  if KOS_DASHBOARD_TOKEN="$token" docker run -d --pull never --name "$BOOT_NAME" --label "$BOOT_LABEL=1" --network none --restart no \
    --cap-drop ALL --security-opt no-new-privileges:true --cpus 2 --memory 2g --memory-swap 2g --pids-limit 1024 --oom-score-adj 800 \
    --read-only --log-driver local --log-opt max-size=1m \
    --tmpfs /tmp:size=256m,mode=1777,exec --tmpfs "/workspace:size=256m,mode=0700,uid=$KOS_UID,gid=$KOS_UID" \
    --tmpfs "/home/kos:size=256m,mode=0700,uid=$KOS_UID,gid=$KOS_UID" \
    -e KOS_DASHBOARD_TOKEN "$image" >/dev/null 2>"$err"; then
    while boot_running; do
      if boot_answers; then
        sleep "$BOOT_SETTLE"
        ! boot_running || ! boot_answers || rc=0
        break
      fi
      [[ "$(date +%s)" -lt "$until" ]] || break
      sleep 2
    done
  fi
  if [[ "$rc" -ne 0 ]]; then
    log "$image does not start in a throwaway container; its last lines:"
    { cat "$err"; docker logs --tail 40 "$BOOT_NAME" 2>&1 || true; } | tail -n 40 | sed 's/^/  | /'
  fi
  rm -f "$err"
  boot_remove || true
  BOOT_STARTED=0
  return "$rc"
}

# Free space an update needs, in KB, under /srv/kos and under Docker's root: a fetch and a build.
MIN_FREE_KB="${KOS_UPDATE_MIN_FREE_KB:-5242880}"

# space_problem: where there is too little room to fetch and build, or nothing.
space_problem() {
  local where free docker_root
  docker_root="$(docker info -f '{{.DockerRootDir}}' 2>/dev/null || true)"
  for where in "$ROOT$KOS_DIR" ${docker_root:+"$docker_root"}; do
    free="$(df -Pk "$where" 2>/dev/null | awk 'NR == 2 { print $4 }')"
    [[ "$free" =~ ^[0-9]+$ ]] || continue
    if [[ "$free" -lt "$MIN_FREE_KB" ]]; then
      echo "only $((free / 1048576)) GB free under ${where#"$ROOT"}; an update needs $((MIN_FREE_KB / 1048576)) GB"
      return
    fi
  done
}

# run_logged what command...: quiet when it works; the last lines of its output to journald when it fails.
run_logged() {
  local what="$1" out rc=0
  shift
  out="$(mktemp)"
  "$@" >"$out" 2>&1 || rc=$?
  if [[ "$rc" -ne 0 ]]; then
    log "$what failed ($rc); its last lines:"
    tail -n 40 "$out" | sed 's/^/  | /'
  fi
  rm -f "$out"
  return "$rc"
}

# ---------------------------------------------------------------------------
# The status KOS shows: written into its home as KOS, whole or not at all.

STATE_NOW=idle
DETAIL=""

write_status() {
  local json
  json="$(jq -n \
    --argjson tick "$NOW" --argjson enabled "$([[ "$ENABLED" -eq 1 ]] && echo true || echo false)" --argjson hour "$HOUR" \
    --arg tz "$TZ_NAME" --arg branch "$BRANCH" --arg problem "$CONFIG_PROBLEM" \
    --arg state "$STATE_NOW" --arg detail "$DETAIL" \
    --arg avail_sha "$(state_get avail_sha)" --arg avail_count "$(state_get avail_count)" --arg avail_ci "$(state_get avail_ci)" --argjson avail_held "$(state_get avail_held | grep . || echo '[]')" \
    --arg checked "$(state_get checked_at)" --arg requested "$(state_get now_since)" --arg next_ask "$(next_of update)" --arg next_check "$(next_of check)" --arg check_problem "$(state_get check_problem)" \
    --arg result "$(state_get last_result)" --arg from "$(state_get last_from)" --arg to "$(state_get last_to)" \
    --arg started "$(state_get last_started)" --arg finished "$(state_get last_finished)" --arg error "$(state_get last_error)" \
    'def num: if . == "" then null else tonumber end;
     def str: if . == "" then null else . end;
     {v: 1, tick: $tick, enabled: $enabled, hour: $hour, tz: $tz, branch: ($branch | str), problem: ($problem | str),
      state: $state, detail: ($detail | str), checkedAt: ($checked | num), requested: ($requested | num), nextAsk: ($next_ask | num), nextCheck: ($next_check | num),
      checkProblem: ($check_problem | str),
      available: (if $avail_sha == "" then null else
        {sha: $avail_sha, count: ($avail_count | num), ci: $avail_ci, held: $avail_held} end),
      last: (if $result == "" then null else
        {result: $result, from: ($from | str), to: ($to | str), started: ($started | num), finished: ($finished | num), error: ($error | str)} end)}')"
  as_kos mkdir -p -- "$UPDATE_DIR" "$REQUESTS" 2>/dev/null || true
  printf '%s\n' "$json" | as_kos sh -c 'umask 077; t="$(mktemp "$1/.status.XXXXXX")" && cat >"$t" && mv -f "$t" "$1/status.json"' _ "$UPDATE_DIR" 2>/dev/null ||
    log "could not write the status to $kos_home/.kos/update"
}

# ---------------------------------------------------------------------------
# An update, and how it ends.

WANT=""
STARTED_AT=""
FROM=""
# The commit the update is on and what it is doing, for a failure to name.
TO=""
STEP="reading the checkout"

# finish result to message: the update ends; it is said in the log and in the status.
finish() {
  local result="$1" to="$2" message="${3:-}"
  state_set last_result "$result"
  state_set last_from "$FROM"
  state_set last_to "$to"
  state_set last_started "${STARTED_AT:-$NOW}"
  state_set last_finished "$(date +%s)"
  state_set last_error "$message"
  end_window
  log "$result${to:+ ($(short "$to"))}${message:+: $message}"
}

# fail message: a step of this machine's failed (not the commit's build);
# counted while it is the same step, so a night stops trying it (stuck).
fail() {
  local count=1 before
  before="$(state_get fail_count)"
  [[ "$(state_get fail_step)" != "$STEP" || ! "$before" =~ ^[0-9]+$ ]] || count=$((before + 1))
  state_set fail_step "$STEP"
  state_set fail_count "$count"
  finish failed "$TO" "$1"
}

forget_failures() {
  state_set fail_step ""
  state_set fail_count ""
}

# stuck: at night, a step that failed SAME_FAILURES times in a row is not
# tried again, and nothing is built for it; said as the last result.
stuck() {
  local count
  count="$(state_get fail_count)"
  [[ "$WANT" == nightly && "$count" =~ ^[0-9]+$ && "$count" -ge "$SAME_FAILURES" ]] || return 1
  finish failed "$TO" "not tried: $count updates in a row failed while $(state_get fail_step); Update now tries again (journalctl -u kos-update)"
}

# on_exit: an update that stops where this script did not expect still ends
# and says where, in the status too; never a tick that dies and tries again.
on_exit() {
  local rc=$?
  trap - EXIT
  # A second signal does not cut the status short.
  trap '' HUP INT TERM
  [[ "$BOOT_STARTED" -eq 0 ]] || boot_remove || true
  fail "the updater stopped while $STEP (exit $rc); see journalctl -u kos-update"
  write_status
}

end_window() {
  state_set now_since ""
  state_set waiting ""
  [[ "$WANT" != nightly ]] || state_set nightly_done "$(TZ="$TZ_NAME" date +%F)"
  STATE_NOW=idle
  DETAIL=""
}

# wait_for why: not now; the next tick within the window tries again.
wait_for() {
  STATE_NOW=waiting
  DETAIL="$1"
  [[ "$(state_get waiting)" == "$1" ]] || log "waiting: $1"
  state_set waiting "$1"
}

# set_available target from: what Settings offers, from the commit KOS runs.
set_available() {
  local target="$1" from="$2" count ci
  if [[ -z "$target" || "$target" == "$from" ]]; then
    state_set avail_sha ""
    state_set avail_count ""
    state_set avail_ci ""
    state_set avail_held ""
    return
  fi
  count="$(git_src rev-list --count "$from..$target" 2>/dev/null || echo "")"
  ci="$(ci_state "$target")"
  state_set avail_sha "$target"
  state_set avail_count "$count"
  state_set avail_ci "$ci"
  state_set avail_held "$(held_json "$(git_src rev-parse HEAD)" "$target")"
}

# here: the commit KOS runs and the one the checkout is on, which a look at origin is measured from.
here() {
  local head=""
  [[ -n "$(git_problem)" ]] || head="$(git_src rev-parse HEAD 2>/dev/null || true)"
  printf '%s %s' "$(running_revision)" "$head"
}

# looked target from: origin was seen: when, from where, and what it offers.
looked() {
  state_set checked_at "$NOW"
  state_set checked_from "$(here)"
  state_set check_problem ""
  set_available "$1" "$2"
}

# ci_passed sha: GitHub says now that the commit passed; else the update waits or stops there.
# What it says now is what Settings shows of the commit, too.
ci_passed() {
  local state
  state="$(ci_state "$1" now)"
  [[ "$(state_get avail_sha)" != "$1" ]] || state_set avail_ci "$state"
  case "$state" in
    success) return 0 ;;
    pending) wait_for "the checks on $(short "$1") are still running" ;;
    none) wait_for "no checks have run on $(short "$1") yet" ;;
    unreachable) wait_for "GitHub did not say how the checks on $(short "$1") went (unreachable or rate limited)" ;;
    full-failure) finish refused "$1" "the last full run of CI on $BRANCH did not pass, and $(short "$1") rests on it for the jobs it skipped" ;;
    *) finish refused "$1" "the checks on $(short "$1") did not all pass" ;;
  esac
  return 1
}

# compose_ok sha: kosc runs the Compose project setup.sh deployed, as it was; else the update stops there.
compose_ok() {
  local problem
  problem="$(config_problem)"
  [[ -z "$problem" ]] && return 0
  finish held "$1" "needs a hand update: $problem"
  return 1
}

# name_held tag: the image held while building gets this name, and the holding tag goes.
name_held() {
  docker tag "$HOLD_TAG" "$1"
  docker image rm "$HOLD_TAG" >/dev/null
}

# keep_running: the image KOS runs, held as kos:in-use, becomes kos:previous,
# the way back (docs/vm.md, Updates), once KOS answers on it. One missed
# answer is asked again; one never given leaves both as they are. Never the
# image of a commit that failed, which KOS may be left on when it was not
# rolled back.
keep_running() {
  local running before failed
  failed="$(state_get failed_sha)"
  [[ -z "$failed" || "$failed" != "$(image_revision "$IN_USE_TAG")" ]] || return 0
  container_runs "$IN_USE_TAG" && wait_healthy "$KEEP_WAIT" || return 0
  running="$(docker image inspect -f '{{.Id}}' "$IN_USE_TAG" 2>/dev/null || true)"
  before="$(docker image inspect -f '{{.Id}}' kos:previous 2>/dev/null || true)"
  docker tag "$IN_USE_TAG" kos:previous
  docker image rm "$IN_USE_TAG" >/dev/null
  [[ -z "$before" || "$before" == "$running" ]] || state_set prune_image "$before"
}

# remove_untagged id: removes an image no tag names (the classic store keeps
# those; the containerd store has dropped it already). Never one a tag names:
# rm by id would take its one tag with it. Docker refuses one in use.
remove_untagged() {
  [[ -n "$1" && "$(docker image inspect -f '{{len .RepoTags}}' "$1" 2>/dev/null || true)" == "0" ]] || return 1
  docker image rm "$1" >/dev/null 2>&1
}

# put_local_back: kos:local names the held image again, and what a build
# left under that name, never started, goes.
put_local_back() {
  local left
  left="$(docker image inspect -f '{{.Id}}' kos:local 2>/dev/null || true)"
  name_held kos:local
  remove_untagged "$left" || true
}

# local_starts: kos:local starts (boot_check's answer), tried once an image
# and kept by its id.
local_starts() {
  local id rc=0
  id="$(docker image inspect -f '{{.Id}}' kos:local 2>/dev/null || true)"
  [[ -z "$id" || "$(state_get boot_ok)" != "$id" ]] || return 0
  STEP="checking that the new build starts"
  boot_check kos:local || rc=$?
  if [[ "$rc" -eq 0 ]]; then
    state_set boot_ok "$id"
  else
    state_set boot_ok ""
  fi
  return "$rc"
}

# not_started rc sha what: the update ends on a boot check that did not
# pass. An image that does not start is its commit's fault: the commit is
# not tried again at night, as one that failed to build, and nothing is
# counted against this machine. A check that could not be tried is this
# machine's, and counted.
not_started() {
  if [[ "$1" -eq 2 ]]; then
    fail "the new build could not be checked: a container named $BOOT_NAME that is not the updater's is in the way; KOS runs as it was (journalctl -u kos-update)"
    return
  fi
  state_set failed_sha "$2"
  finish failed "$2" "the new build does not start: $3 stopped or did not answer in a throwaway container; KOS runs as it was (journalctl -u kos-update)"
}

# previous_is image revision: whether kos:previous names the image KOS's
# container was on (its id, else the commit both were built from).
previous_is() {
  local prev
  prev="$(docker image inspect -f '{{.Id}}' kos:previous 2>/dev/null || true)"
  [[ -n "$prev" && -n "$1" ]] || return 1
  [[ "$prev" != "$1" ]] || return 0
  [[ -n "$2" && "$2" == "$(image_revision kos:previous)" ]]
}

# roll_back why image revision target: KOS did not come back on the image
# built. It is put back on kos:previous with no build, only when that is
# the image it ran until this restart (the two given); the commit is not
# tried again at night. Said as a failure whose words begin "rolled back",
# which the KOS that starts reads and tells the owner.
roll_back() {
  local why="$1" back said
  # The image goes back, the owner's own file does not: it may be what KOS does not start with.
  [[ ! -f "$LOCAL_COMPOSE" ]] || why="$why, with $LOCAL_NAME in place"
  if ! previous_is "$2" "$3"; then
    fail "$why; not rolled back: kos:previous is not the image KOS ran before. KOS may be down; to go back, see docs/vm.md, Updates, Going back"
    return
  fi
  back="$(image_revision kos:previous)"
  said="rolled back to ${back:+$(short "$back"), }the image KOS ran before: $why"
  log "$why; rolling back to kos:previous"
  # What KOS said as it failed on the image built, for the journal alone: its container is
  # made again below, and its log goes with it. Never the lines of a KOS still on the image before.
  ! container_runs kos:local || docker logs --tail 40 kos 2>&1 | sed 's/^/  | /' || true
  STEP="rolling back"
  # Said before the restart, as an update is: the KOS that starts reads it.
  state_set last_result failed
  state_set last_error "$said"
  state_set last_finished "$(date +%s)"
  DETAIL="rolling back${back:+ to $(short "$back")}"
  write_status
  # The image that failed keeps a name while KOS's container is on it.
  docker tag kos:local "$IN_USE_TAG"
  docker tag kos:previous kos:local
  if [[ -n "$back" ]]; then
    printf '%s\n' "$back" >"$BUILT_MARK"
  else
    rm -f "$BUILT_MARK"
  fi
  state_set failed_sha "$TO"
  state_set boot_ok ""
  if ! run_logged "kosc up -d" "$KOSC" up -d --no-build || ! wait_healthy; then
    # Once more, its container made anew: then it is said as it is. Older code may not
    # start on stores the new one already migrated (docs/vm.md, Rolled back).
    log "KOS does not answer on kos:previous; starting it once more"
    if ! run_logged "kosc up -d" "$KOSC" up -d --no-build --force-recreate || ! wait_healthy; then
      STEP="restarting KOS"
      fail "KOS is down: rolled back${back:+ to $(short "$back")} and still not answering, after $why (journalctl -u kos-update; docs/vm.md, Updates, Going back)"
      return
    fi
  fi
  docker image rm "$IN_USE_TAG" >/dev/null 2>&1 || true
  set_available "$4" "$FROM"
  # Counted with the restart it undid: three in a row and a night stops trying.
  STEP="restarting KOS"
  fail "$said"
}

# kos_ready head: KOS answers and nothing is mid-turn; else why not is said, and the restart waits.
kos_ready() {
  kos_idle
  case "$KOS_NOW" in
    down)
      # Nothing new and KOS stopped by hand: left as it is, with nothing to say.
      if [[ "$1" == "$FROM" ]]; then
        end_window
      else
        finish built "$1" "KOS is not running, so it was not started; start it with kosc up -d"
      fi
      return 1
      ;;
    busy)
      wait_for "$BUSY_COUNT chat$([[ "$BUSY_COUNT" -eq 1 ]] || echo s) or build$([[ "$BUSY_COUNT" -eq 1 ]] || echo s) mid-turn"
      return 1
      ;;
  esac
}

update() {
  local target head built running before used local_rev was_image was_rev why checked
  STARTED_AT="$NOW"
  inspect_checkout
  if [[ -n "$PROBLEM" ]]; then
    state_set check_problem "$PROBLEM"
    finish refused "" "$PROBLEM"
    return
  fi
  head="$(git_src rev-parse HEAD)"
  TO="$head"
  running="$(running_revision)"
  built="$(cat "$BUILT_MARK" 2>/dev/null || true)"
  FROM="${running:-${built:-$head}}"
  local space
  space="$(space_problem)"
  if [[ -n "$space" ]]; then
    finish refused "" "$space"
    return
  fi
  if ! target="$(fetch_head)"; then
    state_set check_problem "GitHub could not be reached"
    wait_for "GitHub could not be reached"
    return
  fi
  looked "$target" "$FROM"

  if [[ "$target" != "$head" ]]; then
    if ! git_src merge-base --is-ancestor "$head" "$target" 2>/dev/null; then
      finish refused "$target" "$BRANCH on origin is not ahead of $KOS_DIR/src (it was rewritten, or the checkout has commits of its own)"
      return
    fi
    ci_passed "$target" || return 0
    # Compose, the images, the updater and the workflows are never taken unattended: CI runs the
    # commit's own workflows, so it is no defence against whoever pushed them.
    held_between "$head" "$target"
    if [[ ${#HELD[@]} -gt 0 ]]; then
      finish held "$target" "needs a hand update: it changes $(held_words)"
      return
    fi
    if ! git_src merge -q --ff-only "$target" >/dev/null 2>&1; then
      finish refused "$target" "$KOS_DIR/src could not be fast-forwarded to $(short "$target")"
      return
    fi
    log "moved $BRANCH from $(short "$head") to $(short "$target")"
    head="$target"
    TO="$head"
  fi

  # Built is what the image says, not the mark alone: kos:local put back on another
  # commit's image (a rollback, a rebuild by hand) is built again.
  local_rev="$(image_revision kos:local)"
  if [[ "$built" != "$head" || ( -n "$local_rev" && "$local_rev" != "$head" ) ]]; then
    # A commit that failed to build or to start, or that KOS was rolled back from, is tried again only when asked, not every night.
    if [[ "$WANT" == nightly && "$(state_get failed_sha)" == "$head" ]]; then
      finish refused "$head" "$(short "$head") failed to build or to start before; Update now tries it again"
      return
    fi
    # Built once already, and kos:local since put on another commit's image: a hand's
    # doing (Going back). Not undone at night; a newer commit is built as usual.
    if [[ "$WANT" == nightly && "$built" == "$head" ]]; then
      finish refused "$head" "$(short "$head") was built before and kos:local put back on another commit's image by hand; Update now builds it again"
      return
    fi
    if stuck || ! compose_ok "$head"; then
      return
    fi
    # Moved to on an earlier tick, a commit may have failed since.
    ci_passed "$head" || return 0
    STATE_NOW=building
    DETAIL="building $(short "$head")"
    write_status
    log "building $(short "$head")"
    # The image before is tagged before the build, never by its id after:
    # the build moves kos:local, and the containerd image store drops an
    # image no tag names at once, where the classic store keeps it untagged.
    STEP="keeping the image before"
    # An update that died mid-build left its hold: that image is held again, not the build nobody started.
    if docker image inspect "$HOLD_TAG" >/dev/null 2>&1; then
      put_local_back
      log "an update that did not end left $HOLD_TAG; kos:local is back on that image"
    fi
    before="$(docker image inspect -f '{{.Id}}' kos:local 2>/dev/null || true)"
    used=0
    ! container_runs kos:local || used=1
    [[ -z "$before" ]] || docker tag kos:local "$HOLD_TAG"
    STEP="building"
    if ! run_logged "kosc build" "$KOSC" build; then
      STEP="keeping the image before"
      if [[ -n "$before" ]]; then
        put_local_back
      fi
      state_set failed_sha "$head"
      finish failed "$head" "the build of $(short "$head") failed; KOS runs as it was (journalctl -u kos-update)"
      return
    fi
    # Before it takes any name but kos:local: an image that does not start goes, and kos:local is the image before again.
    checked=0
    local_starts || checked=$?
    if [[ "$checked" -ne 0 ]]; then
      STEP="keeping the image before"
      [[ -z "$before" ]] || put_local_back
      STEP="checking that the new build starts"
      not_started "$checked" "$head" "$(short "$head")"
      return
    fi
    STEP="keeping the image before"
    if [[ "$used" -eq 1 ]]; then
      # KOS's container is on it: Docker refuses to take the last name of an
      # image a container uses, so it keeps one until the container has left
      # it (prune_images), or until KOS answers on it (keep_running).
      name_held "$IN_USE_TAG"
      keep_running
    elif [[ -n "$before" ]]; then
      # Built and never started: nothing uses it, so it goes with its last name.
      docker image rm "$HOLD_TAG" >/dev/null
      remove_untagged "$before" || true
    fi
    printf '%s\n' "$head" >"$BUILT_MARK"
    # Another commit's failure stands until an update is through: KOS may still be on its image (keep_running).
    [[ "$(state_get failed_sha)" != "$head" ]] || state_set failed_sha ""
  fi

  STEP="restarting KOS"
  if container_runs kos:local; then
    set_available "$target" "$head"
    # KOS answering on the image built ends a run of failures; a container a failed kosc up -d left does not.
    ! kos_healthy || forget_failures
    prune_images
    end_window
    log "up to date ($(short "$head"))"
    return
  fi
  kos_ready "$head" || return 0
  if stuck || ! compose_ok "$head"; then
    return
  fi
  # An image this updater has not seen start (one built by hand) is checked too, once
  # an Update now: one that did not start is not checked again every night.
  if [[ "$WANT" == nightly && "$(state_get failed_sha)" == "$head" ]]; then
    finish refused "$head" "$(short "$head") failed to build or to start before; Update now tries it again"
    return
  fi
  checked=0
  local_starts || checked=$?
  if [[ "$checked" -ne 0 ]]; then
    not_started "$checked" "$head" "kos:local ($(short "$head"))"
    return
  fi
  STEP="restarting KOS"
  # An image KOS missed its answers on after the build is asked for again, now that KOS has just answered.
  keep_running
  # That and the check took a while: a chat may have begun, or a network KOS joins gone.
  kos_ready "$head" && compose_ok "$head" || return 0
  # Said before the restart, so the KOS that starts reads that it was updated and tells the owner.
  state_set last_result updated
  state_set last_from "$FROM"
  state_set last_to "$head"
  state_set last_started "$STARTED_AT"
  state_set last_finished "$(date +%s)"
  state_set last_error ""
  state_set avail_sha ""
  STATE_NOW=starting
  DETAIL="restarting KOS on $(short "$head")"
  write_status
  log "restarting KOS on $(short "$head")"
  # The image KOS answers on now: the only one it is ever put back on.
  was_image="$(docker inspect -f '{{.Image}}' kos 2>/dev/null || true)"
  was_rev="$(running_revision)"
  why=""
  if ! run_logged "kosc up -d" "$KOSC" up -d --no-build; then
    why="kosc up -d failed on $(short "$head")"
  elif ! wait_healthy; then
    why="KOS did not answer within ${HEALTH_WAIT}s of starting on $(short "$head")"
  fi
  if [[ -n "$why" ]]; then
    roll_back "$why" "$was_image" "$was_rev" "$target"
    return
  fi
  # Updated only once KOS's container is the one built.
  if ! container_runs kos:local; then
    fail "KOS answers, but its container is not on the image built from $(short "$head"): kosc up -d did not replace it"
    return
  fi
  set_available "$target" "$head"
  prune_images
  forget_failures
  state_set failed_sha ""
  finish updated "$head"
}

# prune_images: once KOS's container is on the image built, the image it
# was left on unanswering goes, and the one that was kos:previous before,
# unless a tag names it again by then.
prune_images() {
  local image
  # The image KOS's container was left on, by name: Docker refuses while a container still uses it.
  docker image rm "$IN_USE_TAG" >/dev/null 2>&1 || true
  image="$(state_get prune_image)"
  [[ -n "$image" ]] || return 0
  if remove_untagged "$image"; then
    log "removed an image no tag names any more"
  fi
  state_set prune_image ""
}

# unsettled: the commit that waits has no answer yet from GitHub's checks, and it is time to ask again.
unsettled() {
  local at
  at="$(state_get ci_at)"
  case "$(state_get avail_ci)" in
    pending | none | unreachable) [[ ! "$at" =~ ^[0-9]+$ || $((NOW - at)) -ge $CI_RECHECK ]] ;;
    *) return 1 ;;
  esac
}

# look_due: Check now asked, the last look is an hour old or saw nothing, the
# checks it saw had not ended, or KOS or the checkout has moved since (an
# update by hand).
look_due() {
  local last
  last="$(state_get checked_at)"
  ! unsettled || return 0
  [[ "$LOOK" -eq 1 || ! "$last" =~ ^[0-9]+$ || $((NOW - last)) -ge $CHECK_EVERY ||
    -n "$(state_get check_problem)" || "$(state_get checked_from)" != "$(here)" ]]
}

# When no update is due: whether a newer commit waits, for Settings. It only
# looks: the checkout, the images and KOS stay as they are.
check() {
  local target head running built
  look_due || return 0
  inspect_checkout
  if [[ -n "$PROBLEM" ]]; then
    state_set check_problem "$PROBLEM"
    return 0
  fi
  if ! target="$(fetch_head)"; then
    state_set check_problem "GitHub could not be reached"
    return 0
  fi
  head="$(git_src rev-parse HEAD)"
  running="$(running_revision)"
  built="$(cat "$BUILT_MARK" 2>/dev/null || true)"
  looked "$target" "${running:-${built:-$head}}"
}

main() {
  local cmd="${1:-tick}" since waiting today checked
  case "$cmd" in
    tick | now) ;;
    seal)
      [[ "$(id -u)" -eq 0 ]] || die "run as root"
      # A seal writes the state a tick writes too: one at a time.
      [[ "${2:-}" == --check ]] || take_lock "$SEAL_WAIT" || die "an update is running; seal again once it ended"
      seal "${2:-}"
      exit
      ;;
    boot-check)
      [[ "$(id -u)" -eq 0 ]] || die "run as root"
      [[ "${2:-kos:local}" =~ ^[A-Za-z0-9][A-Za-z0-9._/:-]*$ ]] || die "not an image name: ${2:-}"
      # The container has one name: never while an update may be using it.
      take_lock "$SEAL_WAIT" || { echo "kos-update: an update is running; check again once it ended" >&2; exit 4; }
      # However this ends (a signal too), the container does not outlive it.
      trap '[[ "$BOOT_STARTED" -eq 0 ]] || boot_remove || true' EXIT
      trap 'exit 129' HUP
      trap 'exit 130' INT
      trap 'exit 143' TERM
      checked=0
      boot_check "${2:-kos:local}" || checked=$?
      case "$checked" in
        0) log "${2:-kos:local} starts"; exit 0 ;;
        1) exit 3 ;;
        *) exit 4 ;;
      esac
      ;;
    boot-remove)
      [[ "$(id -u)" -eq 0 ]] || die "run as root"
      boot_remove || die "a container named $BOOT_NAME is not the updater's (no $BOOT_LABEL label): not removed"
      exit 0
      ;;
    -h | --help) awk 'NR > 1 && /^set -euo/ { exit } NR > 1' "$0"; exit 0 ;;
    *) die "unknown command: $cmd (tick, now, seal, boot-check or boot-remove)" ;;
  esac
  [[ "$(id -u)" -eq 0 ]] || die "run as root"
  have jq || die "jq is not installed"
  have flock || die "flock is not installed"
  take_lock || exit 0

  load_config
  read_request
  [[ "$cmd" != now ]] || state_set now_since "$NOW"

  since="$(state_get now_since)"
  today="$(TZ="$TZ_NAME" date +%F)"
  if [[ "$since" =~ ^[0-9]+$ && $((NOW - since)) -lt $WINDOW ]]; then
    WANT=now
  elif [[ "$ENABLED" -eq 1 && "$((10#$(TZ="$TZ_NAME" date +%H)))" -eq "$HOUR" && "$(state_get nightly_done)" != "$today" ]]; then
    WANT=nightly
  fi

  # A window that ran out while waiting: said once, as the last result.
  waiting="$(state_get waiting)"
  if [[ -z "$WANT" && -n "$waiting" ]]; then
    FROM=""
    STARTED_AT="$since"
    finish skipped "" "gave up after waiting an hour: $waiting"
  elif [[ -z "$WANT" && -n "$since" ]]; then
    state_set now_since ""
  fi

  if [[ -n "$WANT" ]]; then
    # Set around the update alone, so whenever it fires the update did not end.
    # A signal (a stop of the unit, its timeout) ends it the same way, with
    # its own status: a hold tag stays for the next update to put back.
    trap on_exit EXIT
    trap 'exit 129' HUP
    trap 'exit 130' INT
    trap 'exit 143' TERM
    update
    trap - EXIT HUP INT TERM
  else
    check
  fi
  # No git as root on a checkout that is not as sealed, even for the status.
  [[ -n "$BRANCH" || -n "$(git_problem)" ]] || BRANCH="$(git_src symbolic-ref -q --short HEAD 2>/dev/null || true)"
  write_status
}

main "$@"
