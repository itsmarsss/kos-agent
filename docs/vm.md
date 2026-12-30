# Run KOS on a VM

The quick path: one script sets up a Linux VM to run KOS in its container,
reached only over your tailnet. Why each piece is there, and how to do it
by hand, is in [setup.md](setup.md), 5d.

## Before you start

- A VM running Ubuntu 22.04 or 24.04, or Debian 12, on amd64 or arm64,
  with a user that has sudo. 2 CPUs and 8 GB of memory are KOS's share.
- A Tailscale account. The VM joins it; nothing of KOS is published on the
  VM's public address.
- SSH to the VM through the cloud provider's firewall, for now.
- For the Claude Agent SDK engine and builds: Claude Code on the VM, as
  `/opt/claude-code/claude`, which the host provides (Claude Code, below).
  KOS's image holds no copy and the script installs none; without one KOS
  runs and says Claude Code is unavailable.

## One command

On the VM, pick a release tag or commit of KOS (`<ref>`), download the
script at that ref, read it, then run it, checking out the same ref:

```bash
ref=<tag or commit>
curl -fsSLO "https://raw.githubusercontent.com/itsmarsss/kos-agent/$ref/scripts/vm/setup.sh"
less setup.sh
sudo bash setup.sh --ref "$ref" --serve --dry-run    # what it would do; changes nothing
sudo bash setup.sh --ref "$ref" --serve
```

Add `--auto-update` to have KOS keep itself up to date (Updates, below);
that needs the checkout on a branch, so `--ref main`.

`main` works as the ref too, but then what you read is whatever `main` was
at that moment.

It installs Docker Engine and Tailscale from their own apt repositories
(each signing key checked against a pinned fingerprint), makes `/srv/kos`
(`src`, the checkout, root's; `workspace` and `home`, the container's uid
10001, mode 0700), clones KOS, writes `/srv/kos/compose.env` and
`/srv/kos/env` (root's, 0600, with a new dashboard token it never prints),
installs `kosc` (`docker compose` for KOS's project, through sudo), builds the image
and, with `--serve`, serves the dashboard on `https://<vm>.<tailnet>.ts.net`
and the sites on port 8443. Every step checks first, so it is safe to run
again: a second run changes nothing, or only what is missing.

If Tailscale is not logged in yet, it says so and stops short of the env
file: run `sudo tailscale up --ssh`, then the script again. Or give it an
auth key, which it passes to Tailscale through a file and never prints;
typed at a prompt, it stays out of the command line and the shell history:

```bash
read -rs TS_AUTHKEY && export TS_AUTHKEY
sudo --preserve-env=TS_AUTHKEY bash setup.sh --ref "$ref" --serve
unset TS_AUTHKEY
```

It logs in with Tailscale SSH on (`--ssh`), so the VM is reachable over
the tailnet before the cloud firewall closes port 22; `--no-ts-ssh` leaves
it off.

To update later, run it again with a newer `--ref`: a checkout pinned to a
tag or commit moves there (tags fetched, checked out detached), and one on
a branch is fast-forwarded. It refuses a checkout with local changes or of
another repository than `--repo`.

| Flag | |
| --- | --- |
| `--serve` | serve the dashboard and sites on the tailnet (`tailscale serve`) |
| `--https-port N` | the dashboard's port when something else holds 443 (e.g. 10443; `tailscale serve` takes any port, only Funnel is limited to 443, 8443 and 10000) |
| `--start` | start KOS once built; off by default |
| `--size 80G` | put `/srv/kos` on a fixed-size ext4 loop file (`/var/lib/kos.img`); skipped when `/srv/kos` is already a mount; `/etc/fstab` kept as `/etc/fstab.kos.bak` first; refuses when `/srv/kos` holds files |
| `--host NAME` | the name KOS is reached by, instead of the Tailscale name |
| `--tz ZONE` | KOS's time zone, instead of the machine's |
| `--repo URL`, `--ref REF` | another repository; a branch, tag or commit |
| `--no-ts-ssh` | log Tailscale in without Tailscale SSH |
| `--auto-update` | install the updater: KOS updates itself at night or from Settings (Updates, below) |
| `--no-auto-update` | turn the updater off; its files stay |
| `--print-deploy` | print the Compose file a run would deploy (against the deployed one), your own `docker-compose.local.yml`, and the project they resolve to; changes nothing |
| `--dry-run` | print the plan, change nothing |
| `--yes` | do not ask first |

It does not start KOS unless `--start`: when KOS moves from another
machine, two hosts at once would both answer Discord and run every
schedule. Start it with `kosc up -d` once the old host is stopped.

## Then, by hand

The script ends with this list, minus what is done:

1. **Tailscale admin console.** MagicDNS and HTTPS Certificates on, and an
   access policy that lets only your own devices reach the VM, on tcp:22,
   443 (or your `--https-port`) and 8443 ([setup.md](setup.md), 5d, has an
   example). Check `ssh <user>@<vm>` over Tailscale works.
2. **Cloud firewall.** Only then: SSH from your own address, or nothing.
   Never open 4317, 4318, 4327, 443 or 8443.
3. **Keys.** Model keys and the Discord token go in `/srv/kos/env`
   (`sudoedit /srv/kos/env`); never `ANTHROPIC_API_KEY` or `KOS_VAULT_KEY`.
4. **Moving from a Mac.** Stop KOS there, then from its checkout run
   `scripts/vm/sync-state.sh <vm>` (a dry run), again with `--apply`, and
   the VM commands it prints ([setup.md](setup.md), 5d, Cutover).
5. **Start.** `kosc up -d`, then `kosc ps` until healthy.
6. **Claude sign-in, once.** `kosc exec -it kos claude`, type `/login`,
   open the link, paste the code back, `/exit`. It runs the host's copy,
   so that has to be there first (Claude Code, below); the sign-in is kept
   in KOS's home.
7. **Dashboard.** Open `https://<vm>.<tailnet>.ts.net` and give it the
   token: `sudo grep '^KOS_DASHBOARD_TOKEN=' /srv/kos/env | cut -d= -f2-`.
8. **Vault.** Unlock it on the dashboard (Secrets), after every start.
9. **Devices.** Settings, Devices, Add a device: pair KOS for Chrome and
   KOS for Mac again.

## A server left running

A command cannot stop a server an earlier command left running (Linux 6.12
and later). Find its number and stop it from the VM:

```bash
kosc exec kos sh -c 'for p in /proc/[0-9]*; do echo "${p#/proc/} $(tr "\0" " " <$p/cmdline)"; done'
kosc exec kos sh -c 'kill <number>'
```

Leave 1 and KOS itself (`main.js serve`) alone. `kosc restart` stops them all.

## Claude Code

The image holds no Claude Code, and KOS does not install one: **the host
provides it.** The machine keeps one copy, shared by whatever on it runs
Claude Code, and KOS runs that one. `setup.sh` neither installs nor checks
for it. On a fresh VM with none, Docker makes an empty `/opt/claude-code`
at the first `kosc up -d`, KOS starts, and it says Claude Code is
unavailable until a copy is there; KOS on a model provider needs none.

- **Where.** `/opt/claude-code/claude` on the host: one self-contained
  executable, Claude Code's glibc Linux build for the machine's
  architecture, root's, mode 0755, in a folder only root can write. Put
  it there however the host installs software. Another folder:
  `KOS_HOST_CLAUDE=/some/folder` in `/srv/kos/compose.env`, then
  `sudo bash /srv/kos/src/scripts/vm/setup.sh --auto-update` (the mount is
  part of the Compose project the updater has sealed; without the new seal
  it holds every update), then `kosc up -d`.
- **How KOS sees it.** Compose mounts that folder read-only at
  `/opt/claude-code` in the container, and nothing else of the host with
  it. The SDK engine and builds run `KOS_CLAUDE_BIN`
  (`/opt/claude-code/claude`, an absolute path, set by Compose over the env
  file). `/usr/local/bin/claude` in the image is a link to it, so
  `kosc exec -it kos claude` is the same copy; the folder is not on `PATH`.
  The image is Debian (glibc 2.36); the copy needs 2.17.
- **How it is updated.** On the host, never by KOS, which ships no
  installer for it. On a host set up with an install script in that folder
  and a timer for it: by hand, `sudo /opt/claude-code/install.sh` (add
  `latest` or a version number to override stable); on its own, the host's
  `claude-code-update.timer`, weekly; the version installed is in
  `/opt/claude-code/VERSION`. A host without them replaces the file itself
  (a rename into the folder, so a running turn keeps the copy it started).
  The container cannot write the folder, and Claude Code is told not to
  update itself (`DISABLE_AUTOUPDATER=1`, `DISABLE_UPDATES=1`). A copy
  swapped into the folder is the one the next turn runs, with no restart;
  a folder replaced whole is seen only after `kosc up -d`.
- **Its version.** Whatever the host's copy is, not what the image was
  built with. KOS reads it by running `claude --version`: at start, then
  checked when status is read and every five minutes, and read again when
  the file is another. The log says
  `Claude Code: <version> at /opt/claude-code/claude`, and `/api/status`
  has it as `claudeCode`. A copy older than the one this KOS's Agent SDK
  was tested with is still tried, with a warning in the log and under
  Settings, General, Needs you: update the host's copy. A newer one is
  not warned about. The program's own answer is the one KOS trusts; when
  `VERSION` beside it says another, KOS warns the same way (the folder is
  mid-update, or was changed by hand).
- **When it is missing.** KOS starts all the same. The log and Needs you
  say `Claude Code is unavailable`, that the host's shared copy is missing
  at `/opt/claude-code/claude`, and to put one there on the host (with
  `sudo /opt/claude-code/install.sh` if this host has it). A chat on the
  SDK engine or a build fails with the same reason. KOS never falls back to
  another copy; the rest of KOS, and chats on a model provider, go on. A
  `VERSION` file with no program is still unavailable. Once the copy is
  there KOS sees it within five minutes, or at the next look at the
  dashboard, without a restart. A copy that is there and did not start is
  tried again each minute status is read.
- **The sign-in is KOS's own.** `/srv/kos/home/.claude` and
  `/srv/kos/home/.claude.json`, uid 10001, as before: only the program is
  shared, never a login, history or settings.

Whoever can write `/opt/claude-code` on the host chooses what KOS runs as
uid 10001, with KOS's sign-in in reach, and a new version arrives there
without passing KOS's checks ([security.md](security.md), Findings log):
keep the folder and the copy root's, not writable by anyone else.

## Updates

**The update of Dec 2026 that approves servers.** At its first start no
server in `mcp.json` runs until you say yes: each asks once in the Inbox.
Look at the file first (`kosc exec kos cat /workspace/mcp.json`). Servers
run by `npx` or `uvx` then download again, as their caches moved, so have
the network up; one that could not download starts after a reload (off and
on in Settings). One whose entry names a path from the workspace's top does not
start until it has a `cwd` ([modules.md](modules.md)). A server of the old agent-browser engine is no longer
moved into KOS's browser settings: remove it.

**The update of Dec 2026 that holds daemons, modules and accounts.** Each
starts again by itself, now kept from KOS's keys. A daemon writes only
`data/` beside its entry: one that kept its files elsewhere stops, and
Settings, System says which path it was refused. Have it write to `data/` (its
`$HOME`), then approve it again. A module's home is now `modules/<name>/data`:
one that kept a sign-in in the workspace's top asks again, or move its folder
there. Its row in Settings says so. KOS moves none: every module and command
shared that home.

**The update of Dec 2026 that keeps skills from KOS's database.** A script
skill now runs on a copy of the project tables and is kept from KOS's keys.
One that used KOS's own tables does not run: its row in Settings,
Extensions, Skills names them. Its changes are kept only when it ends well,
and it makes no new file or folder at the workspace's top
([modules.md](modules.md)). Its copy is in KOS's home
(`/srv/kos/home/.kos-skills`) while it runs: leave that out of a backup.

**The update of Dec 2026 that holds servers.** A command in `mcp.json` now
runs in the sandbox, kept from KOS's keys ([modules.md](modules.md)). Each
downloads once more, as its home moved to its own folder, so have the
network up; the old shared caches (`/srv/kos/home/.kos/server-cache`) are
removed. One that kept a sign-in in the workspace's top asks again. One
that kept its data beside its program there starts empty. The `memory`
pick's is kept, as `memory-server-...` in `/srv/kos/home/.kos`: put it in a
folder of yours and name it in the entry's `MEMORY_FILE_PATH`.
Nothing asks anew unless you let one outside.

By hand: run the script again with the new `--ref` (it moves the checkout
and rebuilds, keeping the image KOS answers on as `kos:previous`; the image
that was `kos:previous` before waits as `kos:replaced` and goes once the new
one starts, and a build that fails puts back the names that run moved), then
`kosc up -d` when no chat is mid-turn. It builds when `kos:local` is not
this commit's image, by the image's own label
(`org.opencontainers.image.revision`) as well as `/srv/kos/.built-commit`:
the mark alone outlives a `kos:local` put back on another commit's image.
After the build it starts the new image in a throwaway container (The boot
check, below) and its last line before "Left for you" says whether it
starts. One that does not is not recorded as built and not started; the
next run builds and checks again.

Or let KOS update itself. On the VM, from a checkout on `main`:

```bash
sudo bash /srv/kos/src/scripts/vm/setup.sh --auto-update --yes
```

It installs `/usr/local/sbin/kos-update` (a copy of the checkout's
`scripts/vm/update.sh`, root's) and three systemd units: a timer every five
minutes, a path unit that starts it at once when Settings asks, and the
service they start. It is idempotent; run it again after an update that
changed `update.sh` to install the newer one. `--no-auto-update` turns it
off. Without the script, the same by hand:

```bash
sudo install -m 0755 /srv/kos/src/scripts/vm/update.sh /usr/local/sbin/kos-update
# the three units as setup.sh writes them (its Updates step), into /etc/systemd/system, then:
sudo systemctl daemon-reload && sudo systemctl enable --now kos-update.timer kos-update.path
```

**First: no GitHub write credential on the VM.** An update is code from
`main` run as root on the VM (its build, its Compose file) and as KOS. The
checks that gate it are the commit's own workflows, so whoever can push to
`main` can make them pass. KOS on the VM, its home, its vault and its env
file must hold no token or key that can push to the repository or change
its settings or Actions: a compromised KOS holding one would update the VM
to anything it liked. Keep such credentials on your own machines.

**Compose never reads the checkout.** `kosc` runs
`docker compose -f /srv/kos/deploy/docker-compose.yml --project-directory /srv/kos/deploy`:
a root-owned copy of the checkout's `docker-compose.yml` that only
`setup.sh`, run by hand, writes. No Compose file of the checkout configures
anything, and an override there (`docker-compose.override.yml`,
`compose.override.yaml`) is never loaded. Only the build reads the checkout
(`KOS_BUILD_CONTEXT=/srv/kos/src`, the Dockerfiles there). Paths the
Compose file leaves relative land in `/srv/kos/deploy`, never the
checkout. An install from before this: run `setup.sh --auto-update` once,
which makes `/srv/kos/deploy`, rewrites `kosc` and seals both.

**Your own Compose file.** `/srv/kos/deploy/docker-compose.yml` is written
again at every deploy, so an edit there is lost. Put yours in
`/srv/kos/deploy/docker-compose.local.yml`: optional, root's, 0644. When it
is there, `kosc`, `setup.sh` and the updater load it after the main file
(`-f docker-compose.yml -f docker-compose.local.yml`), so it adds to and
overrides it. Nothing of KOS writes or removes it, and a file of that name
in the checkout is never read. To join KOS to a Docker network that exists
already, here `other-app`:

```bash
sudo tee /srv/kos/deploy/docker-compose.local.yml >/dev/null <<'YAML'
services:
  kos:
    networks:
      default: {}        # keep it: KOS's own network, which the cloud browser finds it on
      other-app: {}
networks:
  other-app:
    external: true
YAML
sudo chown root:root /srv/kos/deploy/docker-compose.local.yml
sudo chmod 0644 /srv/kos/deploy/docker-compose.local.yml
kosc config              # the project with it
sudo kos-update seal     # with the updater installed
kosc up -d               # restarts KOS once, when no chat is mid-turn
```

- **Refused** when it, or the folder, is a symlink, not root's or writable
  by others, when it is not a plain file, or when it uses `include`,
  `extends` or `env_file` (they read other files, which nothing seals):
  `kosc` runs nothing and says why, and so do `setup.sh` and the updater.
- **Sealed, and started.** Adding, changing or removing it holds every
  update until `sudo kos-update seal` (or `setup.sh`, which seals too) and
  then `kosc up -d`: an update never starts your change with its own. To
  undo it: remove the file, seal, `kosc up -d`. A rollback puts back the
  image, not this file, and names it.
- **Absolute paths only,** outside `/home` and `/root`, no `~` or
  `${HOME}`: the updater's home is another, and it cannot read those.
- **The network must exist.** Without it `kosc up -d` fails and leaves the
  running KOS as it is. The updater looks before it builds and before it
  restarts, and holds the update, naming the network.
- **It is trusted as root is.** What it sets runs as given: `privileged`
  or a host mount there undoes the container. On a joined network the
  other containers reach KOS's ports 4317 and 4318 directly, past Tailscale
  (the dashboard still asks for its token), and every command KOS runs
  reaches everything on that network: a database there without a password
  is open to it. Join `kos` alone, never `browser`: its firewall finds KOS
  and its gateway by KOS's own network, and shuts them out on two. Put no
  secret in it: `--print-deploy` shows it whole. Keys go in `/srv/kos/env`.

**A VM set up before this file existed.** The installed `kosc` and
`kos-update` are copies, and an older `kosc` ignores the file without a
word. Do A hand update, below: its `setup.sh --auto-update` writes both
again and seals. It is safe to run again, and asks first. On a VM without
the updater leave out `--auto-update`, or it installs one. Then make the
file. `grep -c local.yml /usr/local/bin/kosc /usr/local/sbin/kos-update`
says 0 for a copy that is still the old one.

**Moving from the old alias.** An older guide had you add
`alias kosc='sudo docker compose --project-directory /srv/kos/src ...'` to
`~/.bashrc`. An alias beats `/usr/local/bin/kosc`, so builds skipped the
version and read Compose from the checkout. Remove it:
`sed -i '/^[[:space:]]*alias[[:space:]]\+kosc=/d' ~/.bashrc` (also `~/.zshrc`,
`~/.profile`, `~/.bash_aliases`), then open a new shell. `setup.sh` warns
when it finds one. A checkout cloned as your own user is not root's and the
updater refuses it; `setup.sh` gives `/srv/kos/src` to root again. `kosc`
says so on stderr when it cannot read the checkout's commit.

`setup.sh` also gives an existing checkout to root (`chown -hR root:root`, mode 0700) when any of it is another user's. That changes who owns the files, not what is in them: if you do not trust what was written there (its `.git/config`, its hooks), clone it again as root instead.

What it does, each time it runs:

- **When.** Every night in the hour Settings, System sets (04:00 at
  first, in KOS's `TZ` from `/srv/kos/env`), and when you press Update now
  there. Each keeps trying for an hour, then gives up and says why. The
  nightly update is on until you turn it off in Settings.
- **Only after CI.** It fetches the checkout's branch and asks GitHub's
  public API, without a token, for every page of the check runs and check
  suites of the new head (a suite of an App that ran nothing on it left
  out). It moves on only when there is at least one of each and every one
  finished `success`: a failed, cancelled, pending or missing check, an
  unreachable GitHub or its rate limit, and it does not touch the checkout.
  A job that was skipped is taken only when GitHub Actions' own `check` (by
  the App's id, not the name alone) passed on that exact commit, in the
  latest attempt of each run that has one (all GitHub lists), and the newest finished full run on the branch (the nightly one,
  or one started by hand) succeeded. So for a skipped job the box trusts
  `check`, which is KOS's own workflow saying the job had nothing to test;
  it trusted that workflow for the jobs that ran already. After a full run
  that failed, a commit that ran every job is taken; one that skipped any
  waits for the next full run that passes (start one: GitHub, Actions, CI,
  Run workflow). A run that skipped every job (Some tests, started on
  `main`, which it refuses) is taken by the same rule, never on its own word.
  GitHub is asked again right before the commit is taken and before it is
  built, so a run that failed on it since is seen.
  The full run is at 06:17 UTC, a few hours before 04:00 in North America.
  In other time zones 04:00 can be up to a day after it (in Europe it is),
  so a box there takes the commits since then on their own checks alone.
  An image already built is not asked about again before the restart, which
  can be a night later when chats stayed busy. A failed full run that is
  being run again does not count until it ends; the one before it does.
  No code of the new commit runs before that. It only fast-forwards: never
  on local changes, a detached checkout (a tag or commit), or a branch
  rewritten on origin.
- **Never what builds or runs as root.** A commit that changes any
  Dockerfile, any Compose file anywhere (`*compose*.yml` or `.yaml`, so a
  new one is held too, for you to deploy), `docker/`, `.dockerignore`,
  `scripts/vm/`, `scripts/ci/` (a refresh of CI's recorded times too) or
  `.github/workflows/`, or that adds, changes or removes a symlink anywhere,
  is not taken, at night or on Update now (which the container asks for, so
  it is no proof of you): it waits for your hand.
  The paths come from `git diff --no-renames --raw -z`, so a rename or an
  odd file name cannot hide one, and a diff git cannot make holds the
  update too. Control characters in a name never reach the journal or the
  status. Settings, System says "Needs a hand
  update" with the commands, and you are told once on your phone, the
  dashboard and Discord.
- **The deployed project, as deployed.** Before it builds and again
  before it starts KOS, the Compose project as Compose resolves it
  (`kosc config`, parsed as KOS's uid) must be the one `setup.sh` sealed,
  but for the version build arguments and the environment (keys rotate),
  and your own `docker-compose.local.yml` byte for byte the one sealed.
  Every external network it joins must exist, and the running KOS must have
  been started with that file.
  Anything else waits for your hand.
- **Git as root, guarded.** Before any git command it checks that the
  checkout's `.git`, `.git/config` and `.git/hooks` are root's and that the
  config and hooks are as `setup.sh` sealed them, with no `include` or
  `includeIf` (refused at the seal and before every run); git then runs with no
  system or global config, no fsmonitor, no hooks and no LFS filters, the
  checkout alone trusted. A planted fsmonitor or hook never runs as root.
- **Room first.** It fetches and builds only with 5 GB free under
  `/srv/kos` and under Docker's root; else it says how much is free.
- **Build while KOS runs.** `kosc build`. A build that fails leaves the
  checkout on the new commit, the running KOS as it was, and says so; the
  nightly update does not try that commit again, Update now does, and
  `kos:local` is put back on the image before.
- **Started before KOS is moved to it.** The boot check, below: the new
  image must stay up and answer in a throwaway container. One that does
  not is never started as KOS: `kos:local` is put back on the image
  before, and the update ends "the new build does not start" with the
  container's last lines in the journal. That is the commit's fault, as a
  failed build is: the nightly update does not build that commit again,
  Update now does, and a later commit is built and checked as usual. An
  image the updater did not build (a hand build nobody started) is checked
  the same way before the restart.
- **`kos:previous` is the image KOS last ran.** The image `kos:local`
  names is tagged `kos:before-build` before the build moves `kos:local`
  (Docker's containerd image store drops an image no tag names at once, so
  it is never looked for by id afterwards). Once the build is good it
  becomes `kos:previous` only when KOS's container runs it and KOS answers
  on it, asked for up to half a minute, and once more right before the
  restart. An image that was built and never started (a chat was mid-turn all
  hour, KOS was stopped), or one KOS does not answer on, never becomes
  `kos:previous`: `kos:previous` stays, and that image goes, at once when
  nothing uses it, or kept as `kos:in-use` while KOS's container is still on
  it (Docker refuses to take the last name of an image a container uses)
  and dropped once the container has left it. `setup.sh` follows the
  same rule by the health of KOS's container, asked for once. A `kos:before-build` left by an
  update that died is put back on `kos:local` by the next one. Once KOS
  runs well on the new image, the image that was `kos:previous` before
  goes, so images do not pile up (on the containerd store it went with its
  tag).
- **Restart only when idle.** It asks KOS for `/api/status` inside
  KOS's own container, once that KOS has proved itself (a KOS from before
  the proof is asked without it), and restarts (`kosc up -d --no-build`) only when no chat
  is mid-turn and no build runs; otherwise it waits. KOS stopped by hand
  is never started: the image is built and left. After a restart it waits
  for `/api/health`, and for KOS's port on the VM to answer, and says "updated" only once KOS's container is on
  the image it built.
- **Rolled back when KOS does not come back.** If `kosc up -d` fails or
  KOS does not answer in time on the new image, the updater puts
  `kos:local` back on `kos:previous` and runs `kosc up -d --no-build`:
  nothing is built, and only when `kos:previous` is the image KOS ran and
  answered on until that restart (else it says "not rolled back" and
  points at Going back). The update ends "Failed: rolled back to
  `<commit>`, the image KOS ran before: ...", which that KOS tells you
  once; what the failed KOS last said is in the journal. The checkout stays
  on the new commit, which the nightly update does not try again; Update
  now does. The image that failed is kept as `kos:in-use` until KOS's
  container has left it, then goes.
  **The new version ran on your real home first.** It was judged only
  after it started there, so it may already have migrated KOS's stores (its
  databases in your home and workspace). Older code
  does not read a newer schema: some stores refuse one outright. After a
  rollback KOS may therefore answer with parts of it failing (the calendar,
  undo), or not answer at all. Nothing is deleted or rewritten by the
  rollback, and the data is as the new version left it; the cure is the
  fixed commit (Update now once it is on `main`), not an older image. If
  KOS does not answer after the rollback, the updater starts it once more
  with its container made anew, and if that fails too it ends "KOS is
  down: rolled back and still not answering" and tries nothing else: read
  `journalctl -u kos-update` and `kosc logs kos`, then Going back, below,
  or Update now once a fix is on `main`. A KOS that is down cannot tell
  you; it does, once, when it is back.
- **A failure is said once, not retried every five minutes.** A step
  that fails, or a stop of the updater mid-update (a signal, the unit's
  timeout), ends that night's or that request's update, with the step in
  Settings, System ("Failed: ...") and the detail in the journal. KOS
  tells you once on your phone, the dashboard and Discord. Failures of
  this machine's steps (not a commit's build, not a health check) are
  counted while the same step fails; at three in a row the nightly update
  stops trying, builds nothing, and says so. Update now still tries. A
  restart that was rolled back is counted too, and so is a boot check that
  could not be made; a build that does not start is not (it is remembered
  by its commit instead). The count starts again when an update ends "updated", when a tick finds
  KOS's container on the image built and KOS answering, and when
  `kos-update seal` writes a seal (`setup.sh` runs it when the updater, its
  units or the Compose file changed, not on a run that changes nothing).
- **Tells you.** The KOS that starts tells you on your phone, the
  dashboard and Discord, as your notification settings say: "KOS updated,
  vault locked", with the version and a button to Secrets. Every restart
  locks a passphrase vault, so the dashboard's Needs you lists it too.
- **One at a time** (`flock` on `/run/kos-update/lock`; `kos-update seal`
  waits up to two minutes for it), logged to
  journald: `journalctl -u kos-update`. A failed build's last lines are
  there; the status KOS reads has only the updater's own words.

**A hand update.** The same steps for every update, as Settings shows
them. They name no commit and no file: Settings is served by KOS, whose
status the container writes, so read the change on the VM, from GitHub,
never on the dashboard.

```bash
g() { sudo git -c core.fsmonitor= -c core.hooksPath=/dev/null -C /srv/kos/src "$@"; }
b=$(g symbolic-ref --short HEAD) && g fetch origin "$b"
g log --stat --summary HEAD..origin/"$b"     # every commit, its files, any symlink or mode change
g diff HEAD origin/"$b" -- scripts/vm docker '*Dockerfile*' '*compose*' .dockerignore .github
g merge --ff-only origin/"$b"
sudo bash /srv/kos/src/scripts/vm/setup.sh --print-deploy | less   # what Compose would run; changes nothing
sudo bash /srv/kos/src/scripts/vm/setup.sh --auto-update           # asks before it changes anything
kosc up -d
```

`setup.sh` refuses a `docker-compose.yml` in the checkout that is a
symlink. Run without `--yes`, it asks first; if origin moved since you
read the diff, it fast-forwards there too, so read again if a day passed.

**Check now, in Settings, only looks**: it fetches the branch and reads the
new head's checks (GitHub's last answer about a commit stands for five
minutes), whatever is held. The check itself changes nothing; the tick it
starts goes on with an Update now, or the night's update, already waiting,
as any tick does. The updater looks by itself every hour, and at its next
tick, within five minutes, when a look saw nothing, when the checks it saw
had not ended, and when KOS or the checkout is on another commit than when
it last looked: after an update by hand, "Needs a hand update" goes on its
own. "Up to date" is said only of a look that saw the branch lately, by an
updater that still ticks; else it says "Not known". Settings says why when a
look saw nothing: GitHub not reached, or a checkout the updater does not
take. An update held for the Compose project alone can be tried again with
Update now, once what it named is mended.

**Update now is taken six times an hour, Check now twelve**: each asks
GitHub up to four times (a check less, by its last answer), and GitHub
answers 60 an hour without a token. Settings says when the next one is; `sudo kos-update now` on the VM has no such limit.

**The boot check.** Before KOS is moved to an image, the updater and
`setup.sh` start that image in a container of its own, `kos-boot-check`:
no network, no published port, no volume (the workspace and `/tmp` are
memory), none of KOS's env file (a random dashboard token, made for it
and forgotten), all capabilities dropped, 2 CPUs and 2 GB. Its file
system is read-only but for `/tmp`, the workspace and an empty home, all
in memory; its log is kept to a few MB; and it is the first to go when the
machine runs out of memory (`--oom-score-adj 800`, above KOS's 300 and the
cloud browser's 500). It must answer `/api/health` from inside (any HTTP
answer, a 401 included; each try cut off after seconds) within three
minutes and still be up five seconds later. The container carries the
label `kos.boot-check=1` and is removed by its name after the check,
whatever happened, a stop of the updater or a Ctrl-C included; one left by
a crash is removed before the next check. Only a container with that label
is ever removed: one of that name without it is somebody else's, is left
alone, and the check is not made (the update ends "could not be checked").
No other container, image, volume or network on the machine is touched. By
hand, for any image:

```bash
sudo kos-update boot-check            # kos:local; or name another image
# without the updater installed: sudo bash /srv/kos/src/scripts/vm/update.sh boot-check
# exit 0: it starts. 3: it does not, with its last lines. 4: not tried (an update is running, or the name is taken).
sudo kos-update boot-remove           # removes a kos-boot-check left behind, when it is the updater's
```

What it proves: the image starts on an empty home and an empty workspace,
with no network. Nothing of yours is read into it, so it runs no
migration of your stores and cannot show a start that fails only with your
home, your env file, your workspace or the network (a newer schema, a key,
the vault, Discord). That is what the rollback is for, with the limit said
under Rolled back, above.

**The image and the checkout's modes.** The image never depends on the
modes of the files it is built from. The Dockerfile makes the sources
readable to everyone before the install, opens anything a build left
closed, and then, as uid 10001, fails the build if any file under `/app`
cannot be read. The updater runs git on the checkout under umask 022
whatever its own (077, for its state and seals), and its unit no longer
sets `UMask=0077`. Before this, a merge by the updater left the files it
touched 0600, the image copied those modes, and KOS, which is not root,
could not read its own code. Files already 0600 in `/srv/kos/src` are
harmless now, and the folder itself stays root's, 0700.

**Going back.** The updater goes back by itself when KOS does not answer
after a restart (Rolled back, above). By hand:
`kos:previous` is the image KOS last ran and answered on
before the one it runs now, never one that was only built. Retagging alone
is not enough: the build reads the checkout, which an update left on the
new commit (the deployed Compose file changes only by hand). The commit
before is the last result's "from" in Settings, or the old image's label
(when `kos:previous` is missing or older than you want, check out the
commit you want instead and use `kosc up -d --build`):

```bash
prev=$(sudo docker image inspect -f '{{ index .Config.Labels "org.opencontainers.image.revision" }}' kos:previous)
sudo git -C /srv/kos/src checkout -q --detach "$prev"
sudo docker tag kos:previous kos:local && kosc up -d --no-build   # or kosc up -d --build
```

The detached checkout also pauses the updater: it refuses a checkout not
on a branch. Stay detached until a fixed commit is on `main`; then
`sudo git -C /srv/kos/src checkout -q main` lets it go on (or turn the
nightly update off in Settings first, or `setup.sh --no-auto-update`).
Back on `main` before a fix is there, the nightly update does not build
the commit you left again (it sees `kos:local` on another commit's image
and says so), but Update now does, and so does the next commit on `main`.
As after an automatic rollback, the older image meets whatever the newer
one did to the stores (Rolled back, above).

**Checks to run once on the VM.** The updater drops to uid 10001 with
`setpriv --reset-env`; `setup.sh --auto-update` gives that uid a system
user (`kosupd`, no login, home `/nonexistent`) when it has none. That it
works:

```bash
sudo setpriv --reuid=10001 --regid=10001 --clear-groups --inh-caps=-all --bounding-set=-all --no-new-privs --reset-env -- id
# uid=10001(kosupd) gid=10001(...) groups=10001(...)
```

**The cloud's metadata service.** A build (`RUN` steps of a Dockerfile)
and the containers can reach the cloud's instance metadata at
169.254.169.254 over Docker's bridge, as any process on the VM can. On
Oracle Cloud give the VM no instance principal: no dynamic group and no
policy naming it, so its metadata holds no credentials. Or block it for
containers: `sudo iptables -I DOCKER-USER -d 169.254.169.254 -j REJECT`
(kept with `netfilter-persistent save`).

**The units.** The service runs with `ProtectSystem=strict` (writable:
`/srv/kos`, KOS's home under it (setup.sh refuses a `KOS_HOST_HOME`
elsewhere), Docker's socket, its own `/var/lib/kos-update` and
`/run/kos-update`), `ProtectHome`, `PrivateTmp` and `NoNewPrivileges`,
with git's and Docker's own files under `/var/lib/kos-update`
(`HOME`, `DOCKER_CONFIG`). Its `UMask` is 0022: the script sets 077 for
what it writes and 022 for git on the checkout. If `kosc build` or `up` fails there and not from
a shell, `journalctl -u kos-update` says which path it was refused; widen
`ReadWritePaths` in `/etc/systemd/system/kos-update.service` and tell us.
At most 12 starts in 10 minutes: past that systemd starts none until the
10 minutes are up, then the timer goes on. The path unit stops watching
after 10 triggers in a minute (`sudo systemctl restart kos-update.path`
brings it back); the timer still runs every five minutes.

Why the dashboard can ask for this: it cannot run anything on the VM, and
the container has no Docker socket (the docker group is root). It writes a
request into a folder of KOS's own home (`~/.kos/update/requests/request.json`:
a version, the action `update` or `check`, a time and a name, nothing else), which the
updater reads as KOS's uid (no capabilities, no groups, a clean
environment), parses as that uid, and removes; one it cannot remove is
ignored, and none is taken twice. The only thing a request can ask is what
the timer would do anyway, sooner: the nightly update of the same branch,
under the same CI, idle and hand-update rules, or the hourly look, which
changes nothing. The nightly setting (`config.json`: on or off and an
hour) is taken the same way, field by field. What the updater says back
(`status.json`) is shown, never obeyed. [security.md](security.md), The
container on a VM, has the rest.
