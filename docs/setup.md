# Setting KOS up

A runbook for a coding agent (Claude Code, Codex, Cursor and the like)
setting KOS up for its user, or for a person doing it by hand. Each step
says what to run and what a good result looks like. Do the steps in order;
skip a section marked optional when the user does not want it.

## What KOS is

KOS is a personal agent that runs on the user's own machine, in one
workspace directory it cannot leave, with its own tools, memory and
schedules. The user talks to it from a web dashboard, a terminal, and
optionally Discord, iMessage, SMS, their own Chrome, a Mac it may use, and
an iPhone.

At the end of this guide the user has:

- the KOS host running on `http://127.0.0.1:4317`, restarted after a crash
  and at login (macOS, launchd) or by Docker (Linux);
- a workspace at `~/kos-workspace` (or wherever they chose);
- at least one model answering;
- a secrets vault in `~/.kos/secrets`;
- whichever channels and devices they asked for, paired.

## Rules for the agent doing the setup

Read these before anything else and keep to them throughout.

1. **Never handle the user's credentials.** Do not type, paste, echo or
   store an API key, bot token, password, passphrase, PIN or phone
   credential, and do not ask the user to paste one into the chat. They go
   in one of three places, and the user puts them there:
   - the dashboard: Settings, Models (model keys) and Settings, Connections,
     Channels (the Discord token and owner id);
   - the env file (`~/.kos/env` on a new install, `.env` in the repository
     root on one made before), edited by the user in their own editor;
   - the vault, through the Secrets page or `kos secrets add`, which reads
     the value from a prompt that does not echo.
   You may write a `.env` line that names a variable with an empty value
   for the user to fill in. You may check that a variable is set without
   printing it: `grep -c '^ANTHROPIC_API_KEY=.' .env` prints `1` when it
   has a value.
2. **Stop and hand over** for anything that needs the user's hands: a
   System Settings grant (Full Disk Access, Screen Recording,
   Accessibility, Automation), a Keychain or signing PIN, an OAuth or
   browser sign-in, a Discord developer portal page, a Twilio console, a
   phone. Say exactly what to click, wait for them to say it is done, then
   run the check that proves it.
3. **Never run `sudo`** without asking the user first and saying why.
4. **Never commit `.env`**, a vault file, a key file or anything under
   `~/.kos`. `.env` is git-ignored; keep it that way.
5. **Do not open the user's ports to the network** (`KOS_HOST` other than
   `127.0.0.1`) unless they ask. KOS refuses to start beyond loopback
   without `KOS_DASHBOARD_TOKEN`.
6. **Run every check.** A step is done when its check passes, not when its
   command returned.

## 1. Prerequisites

| Need | Check | Expect |
| --- | --- | --- |
| macOS (14 or later for KOS for Mac), or Linux | `uname -s`, and on a Mac `sw_vers -productVersion` | `Darwin` or `Linux`, and the macOS version |
| git | `git --version` | `git version 2.x` |
| Node 22.5 or newer (for `node:sqlite`; script skills need 22.15; 22 is what CI and the container use) | `node -v` | `v22.5` or later |
| pnpm 9.15.4 (pinned in `package.json`) | `pnpm -v` | `9.15.4` |
| ripgrep, for the search tool | `rg --version` | `ripgrep x.y.z` |
| Google Chrome, for KOS's browser (optional) | macOS: `ls "/Applications/Google Chrome.app"`; Linux: `command -v google-chrome google-chrome-stable chromium` | the path |
| Linux only: bubblewrap, or Docker (see 5c) | `bwrap --version`, or `docker compose version` | `bubblewrap 0.x`, or `Docker Compose version v2.x` |
| Xcode Command Line Tools, for KOS for Mac (optional) | `xcode-select -p` and `swift --version` | a path, and `Swift version 5.10` or later |
| Xcode, for KOS for iPhone (optional; the phone needs iOS 17) | `xcodebuild -version` | `Xcode 15.3` or later |

Fixes:

- Node: install from nodejs.org or with a version manager (`nvm install 22`).
- pnpm: `corepack enable` (ships with Node), then `pnpm -v` again. In the
  repository corepack picks the pinned version by itself.
- ripgrep: `brew install ripgrep` on macOS, `sudo apt-get install ripgrep`
  on Debian or Ubuntu (ask before `sudo`).
- Chrome: KOS also finds Chromium and Chrome Canary in their usual places.
  One elsewhere is named in Settings, Devices, Browser, or with `KOS_BROWSER_CHROME`
  in `.env`.

**On a Mac, commands KOS runs cannot read an external disk** (`/Volumes`) or
another account's folder (`/Users`), but for the workspace itself, which may
be on one. If Xcode is on such a disk, `git` and `clang` fail there: point
them at the command line tools with
`sudo xcode-select -s /Library/Developer/CommandLineTools` (ask before
`sudo`).

**Linux needs a jail: bubblewrap or Docker.** On macOS a sandbox profile is
the jail and KOS runs directly. On Linux KOS runs directly when bubblewrap
works, and in Docker (step 5c) otherwise; with neither, it refuses the
shell, Python and TeX tools ("this needs a jail: install bubblewrap
(bwrap), ..."). iMessage and KOS for Mac are macOS only.

- Install bubblewrap 0.8 or later, and pasta for commands that use the
  network: `sudo apt-get install bubblewrap passt` on Debian 12 or Ubuntu
  24.04 and later, `sudo dnf install bubblewrap passt` on Fedora (ask
  before `sudo`). `slirp4netns` stands in for pasta where pasta is missing.
  Without either, a command that needs the network fails, saying so.
- Check that it can build a jail, not only that it is installed:

  ```bash
  bwrap --version
  bwrap --unshare-all --die-with-parent --ro-bind /usr /usr \
    --symlink usr/bin /bin --symlink usr/lib /lib --symlink usr/lib64 /lib64 \
    /bin/sh -c 'echo jailed'
  ```

  Expect `bubblewrap 0.8.0` or later, then `jailed`. "setting up uid map:
  Permission denied" or "No permissions to create new namespace" means
  unprivileged user namespaces are held back. Ubuntu 23.10 and later do it
  with AppArmor, per program:

  - Ubuntu 24.04 and later ship a profile for bwrap
    (`/etc/apparmor.d/bwrap-userns-restrict`), enough for commands without
    the network. Where none ships, a profile of KOS's own for bwrap alone:

    ```bash
    printf 'abi <abi/4.0>,\ninclude <tunables/global>\nprofile kos-bwrap /usr/bin/bwrap flags=(unconfined) {\n  userns,\n}\n' \
      | sudo tee /etc/apparmor.d/kos-bwrap
    sudo apparmor_parser -r /etc/apparmor.d/kos-bwrap
    ```

  - A command with the network nests bwrap in namespaces unshare makes,
    and Ubuntu's AppArmor keeps unshare's children from making more, so there only the system-wide switch lets it run:
    `sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0`, and
    the same line in `/etc/sysctl.d/` to keep it. Without it, such a
    command fails, saying so; or use Docker.

- KOS runs bwrap, unshare, pasta, slirp4netns, mkfifo and prlimit only from `/usr/bin`,
  `/usr/local/bin` and `/bin`, and only when root owns the program and
  every folder above it, writable by no one else. It tries bwrap once, and
  uses the container (5c) or refuses when it fails. Restart KOS after
  installing it.

On bare Linux bubblewrap stands in for the container, which KOS.md names
as the backstop behind the path jail. Under bubblewrap a command sees the system read-only (`/usr`, `/bin`,
`/lib*`, `/opt`, a few files of `/etc`), the workspace, and a fresh `/tmp`
of at most 1 GiB that is gone when it ends; the owner's home, `/run`,
`/var` and the rest of the machine are not there. It gets namespaces of its
own and may not make more, a seccomp filter (no keyrings, BPF, io_uring,
ptrace, mounts or typing into a terminal), no core files, files of at most
8 GiB and at most 4096 processes. Its network is its own: a loopback alone
without the network or kept to this machine, and with the network a NAT
through pasta or slirp4netns that does not reach the host's loopback, and
in which every one of the host's own addresses is refused by route (the
`ip` of iproute2 sets that up; without it such a command fails), so KOS's
ports, its Chrome's debugging port and its Wi-Fi listener among them, are
out of reach. Where it differs from macOS:

- Other machines on the LAN are reachable from a networked command, as
  from the host; only the host itself is refused.
- A path the jail holds by pattern (a repository's config and hooks) is
  held where it is when the run starts. After a run nobody approved, git
  control that is new or changed (a repository it made, a hooks folder or
  config.worktree it added) is moved to `.kos/quarantine` with a note, and
  the result names it; one that cannot be moved is deleted, and one that
  cannot be deleted either is named to the owner, and commands nobody
  approved are refused in that repository until it is gone. `node_modules` is not searched, and a workspace of
  over 200,000 files is refused for such runs.
- A read-only KOS file or folder that is not there yet (`mcp.json`, say)
  is stood in for by an empty one while the run lasts, and taken away
  after; one a crash left is taken away on the next run.
- A read-only or hidden path reached through a link is refused rather
  than held.
- A hidden folder with a run's own temp inside it (`.kos`) shows the
  empty folders down to that temp, and nothing else.

## 2. Install

```bash
git clone https://github.com/itsmarsss/kos-agent.git
cd kos-agent
pnpm install --frozen-lockfile
pnpm build
```

`pnpm build` compiles every package, the dashboard and KOS for Chrome.

Check:

```bash
ls packages/cli/dist/main.js packages/ui/dist/index.html packages/browser-extension/dist/manifest.json
```

All three paths print, with no "No such file".

## 3. The `kos` command

The CLI is `packages/cli/dist/main.js`. From the repository root
`pnpm -s kos <args>` runs it. To have `kos` anywhere, put a small wrapper
on the PATH (run from the repository root):

```bash
mkdir -p ~/.local/bin
printf '#!/bin/sh\nexec node "%s/packages/cli/dist/main.js" "$@"\n' "$PWD" > ~/.local/bin/kos
chmod +x ~/.local/bin/kos
```

If `~/.local/bin` is not on the PATH, add
`export PATH="$HOME/.local/bin:$PATH"` to the shell's profile
(`~/.zshrc` on macOS) and open a new shell.

Check: `command -v kos` prints `~/.local/bin/kos` (expanded).

The CLI reads one env file: the one `KOS_ENV_FILE` names, else
`~/.kos/env`, else (an install made before `~/.kos/env`) the `.env` at the
repository root. So it works from anywhere, and a `.env` in the current
directory is never picked up. The rest of this guide says `.env` for
whichever file that is.

## 4. Configuration and models

```bash
mkdir -p -m 700 ~/.kos && install -m 600 .env.example ~/.kos/env
```

`~/.kos` is the owner's alone and outside the checkout, so a checkout in a
synced folder (Desktop, Documents, iCloud Drive, Dropbox) does not carry
the keys with it. `kos doctor` warns when the env file is in one.

`.env.example` documents every key; [configuration.md](configuration.md)
lists every setting. KOS is model agnostic: one provider is enough, and
which model answers each class of work (reasoning, cheap, screen, builds)
is chosen in Settings, Models.

| Provider | Where its key goes | Notes |
| --- | --- | --- |
| Anthropic API | `ANTHROPIC_API_KEY`, or Settings, Models | preferred when both keys are set |
| OpenAI API | `OPENAI_API_KEY`, or Settings, Models | works alone; also gives semantic memory its embeddings |
| Any OpenAI-compatible endpoint (a local server such as Ollama, a gateway, a self-hosted model) | `KOS_CUSTOM_BASE_URL` (or Settings, Models, custom endpoint), and its key, if it has one, in `KOS_SECRET_CUSTOM` | then pick `custom` as the provider for each class in Settings, Models |
| Claude subscription, through the Claude Agent SDK | no key: Claude Code installed and signed in on this machine (run `claude` and sign in) | Settings, Models, Chat engine: Claude Agent SDK. Chat turns then run on the subscription, each chat on the model its composer chip picks from the engine's own list, or the default for Claude Code in Settings, Models; the per-class model choices still apply to the rest |

Embeddings for semantic memory come from OpenAI when its key is set, else
from Cohere (`KOS_SECRET_COHERE`). With neither, recall still works but is
lexical, not semantic.

**The cheap route.** Background work (memory extraction, chat titles,
classifying, and any schedule set to cheap) runs on the cheap class. Point it at a small, inexpensive model in
Settings, Models, and keep the reasoning class for chat. Usage, under
System, shows what each model costs.

Ask the user which provider they want, then have them put the key in
`.env` themselves (or in Settings, Models once the host is up). Check
without printing it:

```bash
grep -cE '^(ANTHROPIC_API_KEY|OPENAI_API_KEY)=.' .env
```

`1` or `2` means a key is set. Then run the preflight:

```bash
kos doctor
```

Expect `ok` on node, ripgrep, the builds, the env file, credential file
modes and the workspace, and
`All checks passed.` The `model API key` line checks only the Anthropic and
OpenAI keys, so it fails on a custom endpoint or the subscription engine
alone; that is expected there. `semantic memory` fails without an OpenAI or
Cohere key; KOS still runs.

The model is proved once the host is up (step 5): `kos once "Reply with the
single word: ready"` prints a reply. Without a usable key it fails with
`/api/message: 400 {"error":"secret not found: anthropic"}` (or `openai`).

## 5. Workspace and first start

The workspace defaults to `~/kos-workspace`. To put it elsewhere, set
`KOS_WORKSPACE=/path` in `.env` before the first start. Keep it apart
from the repository and from `~/.kos`, where KOS keeps its keys and the
vault.

### 5a. First start, in the foreground

```bash
kos start --foreground
```

Expect, within a few seconds:

```
KOS host on http://127.0.0.1:4317
workspace: /Users/<user>/kos-workspace
session: primary:owner
sites: http://127.0.0.1:4318
ui: .../packages/ui/dist
Discord: skipped (set DISCORD_TOKEN + KOS_OWNER_DISCORD to enable)
```

Leave it running and, in another terminal, check:

```bash
kos status
curl -s http://127.0.0.1:4317/api/health
```

`kos status` prints `host: live (pid N) | discord: off | kill switch:
running | ...`. The health route answers `{"ok":true,...}`.

Open `http://127.0.0.1:4317` in the user's browser. It lands in a chat.
Stop the foreground host with Ctrl-C (it prints `shutting down…`).

`kos start` without `--foreground` starts the same host detached, logging
to `<workspace>/.kos/daemon.log` (rotated past 10 MB, three kept as
`daemon.log.1` to `.3`); `kos stop` and `kos restart` manage it. Where the
host runs is kept in `~/.kos/run/`, outside the workspace, and `kos stop`
signals only a pid that answers as this workspace's KOS. A host shuts
down within 8 s: daemons, surfaces and Chrome side by side; the log names
anything that did not stop. A restart from Settings keeps the flags the host was
started with (`--no-discord`, `--sites-port`). For anything lasting, use
the service below instead.

### 5b. The service (macOS)

```bash
kos service install
```

It stops a host started by hand, writes
`~/Library/LaunchAgents/dev.kos.host.plist` and has launchd start the host
now, after a crash and at login. Expect `KOS running under launchd on
http://127.0.0.1:4317; it restarts after a crash and starts at login`.

Check: `kos service status` prints `running under launchd (pid N)`, and
`kos status` prints `host: live`.

`kos stop`, `kos start` and `kos restart` work the same under launchd.
`kos service uninstall` removes it. The service runs from the repository,
so it reads the root `.env`; after editing `.env`, run `kos restart`.

### 5c. Linux: Docker

The container is the jail: it sees only the workspace (`./workspace`, or
`KOS_HOST_WORKSPACE`) and KOS's own home (`/home/kos`: the vault, device
keys, connections and Claude Code's sign-in; the `kos-home` volume, or
`KOS_HOST_HOME`), with the host's Claude Code mounted read-only
(`/opt/claude-code`, or `KOS_HOST_CLAUDE`), restarts unless stopped, and publishes the dashboard on
`127.0.0.1:4317` and the sites on `127.0.0.1:4318`, nothing else. It runs
as Compose project `kos` on a network of its own, as uid 10001 with no
capabilities, capped at 2 CPUs, 8 GB, 1024 processes and a 1 GB `/tmp`,
and is the first process the kernel kills when the machine runs out of
memory. Inside it there is no write key, so every change needs
`KOS_DASHBOARD_TOKEN`. Add one first; this writes a random token to `.env`
without showing it to anyone:

```bash
printf 'KOS_DASHBOARD_TOKEN=%s\n' "$(openssl rand -hex 32)" >> .env
docker compose up -d --build
```

The env file is `.env` in the checkout unless `KOS_ENV_FILE` names another
(5d keeps it outside the checkout). The user then copies the token from it
into the dashboard, Settings, Security, Sign this browser in (or the prompt
a new tab shows). With Remember this browser ticked, as it is by default,
KOS keeps that browser signed in (5d, Signing in); unticked, the tab keeps
the token until it closes. Check:

```bash
docker compose ps        # healthy, once KOS is up
docker compose exec kos node packages/cli/dist/main.js status
```

Commands, Python runs, daemons, modules and connected accounts are kept from KOS's keys by the host kernel's
Landlock, with nothing to install: all of it from Linux 6.12, part of it
from 5.19. `uname -r; cat /sys/kernel/security/lsm` on the host
shows both, `landlock` among the names. Settings, System says how far they
are held, under Sandbox, and `kos doctor` why when they are not
([security.md](security.md), The container on a VM).

In the container, keys go in the env file on the host followed by
`docker compose up -d`. Settings, Models writes only to `/tmp/kos.env`
inside the container (`KOS_ENV_FILE`, pinned by the image and the compose
file), which the next start forgets; KOS never reads or writes
`~/.kos/env` there. The `kos` command runs inside it as
`docker compose exec kos node packages/cli/dist/main.js <args>`. The
container has no Chrome, so KOS's own browser is off there: each turn
and the browser tools say so, and web work goes to a paired Chrome: the
cloud browser beside it (5d, Cloud browser) or the owner's Chrome (KOS for
Chrome), as Settings, Devices, KOS works in chooses. Discord is on when the env file holds the bot's token
(`KOS_SECRET_DISCORD`, `DISCORD_TOKEN` or `DISCORD_BOT_TOKEN`): the image
then runs `serve --discord`, which also requires `KOS_OWNER_DISCORD` and
refuses to start without it. With no token it runs `serve`, and the log
says "Discord: off". Settings, System, Restart KOS
stops the host and exits, and Docker starts it again. The vault in the
container opens with its passphrase on the dashboard after every start,
and only with `KOS_VAULT_ALLOW_SHARED_UID=1` in the env file (see
[secrets.md](secrets.md), In the container). The image carries git,
python3 and uv, and no Claude Code: the SDK engine and builds run the
host's copy, `/opt/claude-code/claude` (the glibc Linux build, root's),
mounted read-only and updated on the host, never by KOS. The host has to
provide it: nothing here installs it, Docker makes the folder empty when
it is not there, and KOS then starts and says Claude Code is unavailable
until a copy is put there ([vm.md](vm.md), Claude Code).

An older compose file kept only `/home/kos/.kos`, in a volume named after
the checkout's folder (`<folder>_kos-state`, since that file set no
project name). Before the first start with this one, find it and copy it
across:

```bash
docker volume ls --filter name=kos-state      # e.g. kos-agent_kos-state
docker volume create kos_kos-home
docker run --rm -v <folder>_kos-state:/from -v kos_kos-home:/to alpine sh -c \
  'mkdir -p /to/.kos && cp -a /from/. /to/.kos/ && chown -R 10001:10001 /to && chmod 0700 /to /to/.kos'
```

### 5d. A VM over Tailscale

The quick path is [vm.md](vm.md): `scripts/vm/setup.sh` does the steps
below on a fresh VM. This section is the reasoning and the manual way.

KOS on a cloud VM of the owner's, reached only over their tailnet: nothing
is published on the VM's public address. Written for an Oracle Cloud
VM.Standard.A1.Flex (ARM64, Ubuntu 24.04); any Linux VM is the same from
Docker on. The VM may run other projects: KOS is a Compose project of its
own beside them, as 5c describes. KOS for Chrome and KOS for Mac stay on
the owner's Mac and pair to the VM. KOS's own browser, iMessage and Show
in Finder are off there; a cloud browser of its own can run beside it
(Cloud browser, below). **Never run KOS on the Mac and on the VM at
once**: both would answer Discord and run every schedule.

**The VM (Oracle Cloud).**

- Ubuntu 24.04 (aarch64) on VM.Standard.A1.Flex. Its subnet's security
  list (or a network security group) lets in SSH (22/tcp) from the owner's
  address only, or nothing at all once `tailscale ssh` works. Never 4317,
  4318, 4327, 80 or 443 for KOS.
- Keep the `REJECT` rules Oracle's Ubuntu image ships in
  `/etc/iptables/rules.v4`; do not flush them. Tailscale dials out and
  needs no inbound rule.
- Give KOS a disk of its own so it cannot fill the boot volume: a block
  volume mounted at `/srv/kos`, or a fixed-size loop file:

  ```bash
  sudo fallocate -l 80G /var/lib/kos.img && sudo mkfs.ext4 -q /var/lib/kos.img
  sudo mkdir -p /srv/kos
  echo '/var/lib/kos.img /srv/kos ext4 loop,nodev,nosuid 0 2' | sudo tee -a /etc/fstab
  sudo mount /srv/kos && df -h /srv/kos
  ```

- Upgrade the tenancy to Pay As You Go. Always Free resources stay free,
  and Oracle no longer reclaims an Always Free instance it judges idle.

**Docker.** From Docker's own apt repository, not Ubuntu's `docker.io` or
the snap. Skip this if Dokploy already installed Docker.

```bash
sudo apt-get update && sudo apt-get install -y ca-certificates curl
sudo install -m 0755 -d /etc/apt/keyrings
sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
sudo chmod a+r /etc/apt/keyrings/docker.asc
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo "$VERSION_CODENAME") stable" | sudo tee /etc/apt/sources.list.d/docker.list >/dev/null
sudo apt-get update && sudo apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
```

Add nobody to the `docker` group (`getent group docker` lists no one):
membership is root on the VM, and root reads everything KOS holds. Run
Docker with `sudo`.

**Dokploy, if it is there.** KOS is not a Dokploy app: never import its
compose file or repository into Dokploy, and give no Dokploy app ports
4317, 4318 or 4327 (KOS's dashboard, sites and Google sign-in callback).
Dokploy, and every app it runs with the Docker socket, is root on the VM
and so can read KOS ([security.md](security.md), The container on a VM).

**Tailscale.**

```bash
curl -fsSL https://tailscale.com/install.sh | sh
sudo tailscale up --ssh
```

In the admin console: MagicDNS on, HTTPS Certificates on, and an access
policy that lets only the owner's own devices reach the VM, on the ports
below and SSH. For example, with the VM tagged `tag:kos` (a tag needs an
owner in `tagOwners`; tag the VM from its page in the console, or with
`sudo tailscale up --ssh --advertise-tags=tag:kos`):

```json
"tagOwners": { "tag:kos": ["<owner's login>"] },
"grants": [{ "src": ["<owner's login>"], "dst": ["tag:kos"], "ip": ["tcp:22", "tcp:443", "tcp:8443", "tcp:10443", "tcp:6080"] }],
"ssh": [{ "action": "check", "src": ["<owner's login>"], "dst": ["tag:kos"], "users": ["ubuntu"] }]
```

(`tcp:10443` is the fallback port below; drop it if 443 is KOS's;
`tcp:6080` is the cloud browser's viewer, below.) Give `tag:kos` no grant
of its own as a source: the VM then reaches nothing on the tailnet, and
neither does anything running on it. Keep
Oracle's public SSH rule until `ssh ubuntu@<vm>` over Tailscale SSH has
worked from the Mac; close it only then, or a mistake in the policy
leaves the console's serial connection as the only way in.

Then serve the dashboard and the sites on the VM's tailnet name, HTTPS
only (never `tailscale funnel`, which publishes to the internet):

```bash
sudo tailscale serve --bg --https=443 http://127.0.0.1:4317
sudo tailscale serve --bg --https=8443 http://127.0.0.1:4318
tailscale serve status
```

The dashboard is `https://<vm>.<tailnet>.ts.net`, the sites
`https://<vm>.<tailnet>.ts.net:8443`. The first request makes the
certificate, and its name goes into the public Certificate Transparency
logs: pick a machine name that says nothing about the owner. If Traefik
(Dokploy) already holds 443 on the VM and the dashboard does not answer,
serve it on another port (`--https=10443`) and use that in its address.

**Folders.** The workspace and KOS's home are owned by the container's
uid 10001 and readable by no one else; the checkout is root's, since only
`docker compose build` (as root) reads it and the container never sees it:

```bash
sudo mkdir -p /srv/kos/workspace /srv/kos/home
sudo git clone -q https://github.com/itsmarsss/kos-agent /srv/kos/src
sudo chown 10001:10001 /srv/kos/workspace /srv/kos/home
sudo chmod 0700 /srv/kos/workspace /srv/kos/home /srv/kos/src
```

Compose reads where everything is from a small file that holds no secret,
`/srv/kos/compose.env`:

```bash
printf '%s\n' KOS_ENV_FILE=/srv/kos/env KOS_HOST_WORKSPACE=/srv/kos/workspace KOS_HOST_HOME=/srv/kos/home \
  | sudo tee /srv/kos/compose.env >/dev/null
# What Compose runs: a root-owned copy outside the checkout, so no file a commit brings (an override) configures it.
sudo install -d -m 0755 /srv/kos/deploy && sudo install -m 0644 /srv/kos/src/docker-compose.yml /srv/kos/deploy/
```

Copy `docker-compose.yml` to `/srv/kos/deploy` again, by hand, after
reading what changed, whenever an update changes it. `scripts/vm/setup.sh`
does all of this and installs `/usr/local/bin/kosc` (Compose through sudo,
with the build's version); use that, not an alias. Clone the checkout as
root (`sudo git clone ... /srv/kos/src`), never as your own user: the
updater refuses a checkout that is not root's. Your own additions go in
`/srv/kos/deploy/docker-compose.local.yml`, which no update touches
([vm.md](vm.md), Your own Compose file).

**The env file.** `/srv/kos/env`, root's, mode 0600, outside the checkout:

```bash
sudo install -m 0600 -o root -g root /dev/null /srv/kos/env
printf 'KOS_DASHBOARD_TOKEN=%s\n' "$(openssl rand -hex 32)" | sudo tee -a /srv/kos/env >/dev/null
```

Carry these from the Mac's `.env` without showing them, from the Mac's
checkout (the Discord token and owner under whichever names the Mac's
file uses: `KOS_SECRET_DISCORD`, `DISCORD_TOKEN` or `DISCORD_BOT_TOKEN`;
`KOS_OWNER_DISCORD` or `DISCORD_OWNER_ID`). Other providers' keys saved
in the vault travel with it and stay out of this file.

```bash
grep -E '^(OPENAI_API_KEY|KOS_SECRET_DISCORD|DISCORD_TOKEN|DISCORD_BOT_TOKEN|KOS_OWNER_DISCORD|DISCORD_OWNER_ID|KOS_DISCORD_GUILD|KOS_ALLOWED_HOSTS)=' .env \
  | ssh <vm> 'sudo tee -a /srv/kos/env >/dev/null'
```

Then add, with `sudoedit /srv/kos/env`:

```
KOS_HOST_NAMES=<vm>.<tailnet>.ts.net
KOS_SITES_PUBLIC_URL=https://<vm>.<tailnet>.ts.net:8443
KOS_VAULT_ALLOW_SHARED_UID=1
TZ=<the owner's zone, e.g. Europe/Berlin>
```

Never `ANTHROPIC_API_KEY` (the SDK engine runs on the owner's Claude
sign-in, below), never `KOS_VAULT_KEY` (the vault keeps its passphrase),
and nothing of iMessage. Every value here is readable by any program KOS
runs in the container ([security.md](security.md)), so keep it to these.

**Build and start.** Only at the cutover below, so the VM never starts
with an empty workspace or beside the Mac:

```bash
kosc build
kosc up -d
kosc ps                     # kos ... (healthy) after a minute
kosc logs --tail 40 kos     # KOS host on http://0.0.0.0:4317 ... Discord on
```

**The Claude sign-in.** Once, in the running container; it is kept in
`/srv/kos/home` (`.claude`, `.claude.json`), so a rebuild keeps it. The
program is the host's copy in `/opt/claude-code`, which must be there
first ([vm.md](vm.md), Claude Code); `kosc exec kos claude --version` says
which, and fails when there is none:

```bash
kosc exec -it kos claude
```

In Claude Code type `/login`, choose the Claude account, open the link it
prints on the Mac, paste the code back, then `/exit`. Check:
`kosc exec kos test -s /home/kos/.claude/.credentials.json && echo signed in`.

**Signing in.** The dashboard asks for the token once per browser, not
per tab. Over https (the tailnet name) or on the Mac itself, paste it with
Remember this browser ticked (the default) and KOS
gives the browser a cookie of its own, never the token: a random secret,
HttpOnly, SameSite=Strict, and over https Secure under the `__Host-` name.
KOS keeps only an HMAC of it, keyed by the token, in
`~/.kos/browser-sessions.json` (`/srv/kos/home/.kos` on the VM), with the
browser's name and when it was last used. A remembered browser stays signed
in until 90 days after its last use. Settings, Security lists them: Revoke
signs one out, Sign out this browser signs out the one in use. From the
VM: `kosc exec kos node packages/cli/dist/main.js sessions list`, `sessions
revoke <id>` or `sessions revoke-all`. A new `KOS_DASHBOARD_TOKEN` (in
`/srv/kos/env`, then `kosc up -d`) signs every browser out. A wrong token
never gets a cookie. The cookie stands in for the token in that browser
only: the CLI, scripts and devices still send the token
or their own keys. Untick Remember on a computer that is not the owner's.
Over plain http on a network name the box is not offered, and the tab
keeps the token until it closes.
On the Mac with no token nothing changes: there is nothing to sign in to.

**The vault after every start.** KOS starts with the vault locked: open
the dashboard, Secrets, and unlock it with the passphrase. Until then
anything that needs a saved secret waits or fails, and a channel whose key
is only in the vault waits for it. Unlock at login through KOS for Mac
works only on the computer KOS runs on, so not here. Settings, System,
Restart KOS, a crash and every `kosc up` that recreates the container lock
it again.

**Devices.** On the Mac, join the tailnet. In the VM's dashboard,
Settings, Devices, Add a device, and pair KOS for Chrome and KOS for Mac
again with that link (they still name the Mac's own KOS). The Mac is not
KOS's computer any more, so KOS does not update KOS for Mac by itself:
rebuild it by hand (`bundle.sh --install`) from a checkout on the Mac.
Connected accounts carry over. A Google sign-in returns to
`http://localhost:4327`, which on the VM is inside the container: once
paste-to-finish sign-in (PR #659) is in, adding or renewing an account
works from the VM's dashboard by pasting the address the browser lands on;
until then, add or renew accounts on the Mac before the move.

**Cutover.** One host at a time, always.

1. The VM is ready: Docker, Tailscale serving, folders, env file,
   `kosc build` done, nothing started.
2. On the Mac, wait until no chat is mid-turn
   (`curl -s http://127.0.0.1:4317/api/status` shows `restart.busy` `[]`),
   then stop KOS for good: `kos service uninstall` (or `kos stop` when it
   is not under launchd). `kos status` says the host is not live.
3. From the Mac's checkout, `scripts/vm/sync-state.sh <vm>`: a dry run
   listing what would be copied (the workspace to `/srv/kos/workspace`,
   `~/.kos` to `/srv/kos/home/.kos`, without Chrome's profile, caches,
   logs, temp files, installs, or this Mac's write and device-local keys).
   It refuses while anything answers on 127.0.0.1:4317 or `kos status`
   says live. It needs rsync 3 (`brew install rsync`; macOS's own is
   refused). Read it, then run it again with `--apply`. The ssh user needs
   sudo on the VM.
4. Run the VM-side commands it prints: the backup repo's work tree set to
   `/workspace`, ownership to 10001, modes 0700, and a check for paths
   that still name the Mac.
5. `kosc up -d`, then verify:

   ```bash
   kosc ps                                   # healthy
   kosc exec kos node packages/cli/dist/main.js status
   sudo ss -tlnp | grep -E ':(4317|4318)\b'  # 127.0.0.1 only
   ```

   From the Mac: `curl -s -o /dev/null -w '%{http_code}\n'
   https://<vm>.<tailnet>.ts.net/api/health` prints 401 (up, and wants the
   token); against the VM's public address it does not connect. Open the
   dashboard, give it the token with Remember this browser ticked, open a
   new tab (it should not ask again), and make one change there (rename a chat,
   then rename it back): it must succeed, which shows a write through
   `tailscale serve` passes KOS's host and origin checks. Unlock the vault,
   sign Claude in if this
   is the first start, pair the devices, send KOS one Discord message and
   check the reply, and check the schedules.
6. Keep the Mac's `~/kos-workspace` and `~/.kos` as they are for a while:
   they are the way back.

**On the phone.** Over `https://<vm>.<tailnet>.ts.net` the dashboard
installs to the phone's Home Screen and can notify: [pwa.md](pwa.md). With
Tailscale on the phone, open that address, sign in, then Settings, Devices,
KOS on this phone.

**Rollback.** `kosc down` on the VM first, so it never runs beside the
Mac, then `kos service install` on the Mac. The Mac comes back as it was
at the cutover; what happened on the VM since stays on the VM and is
copied back only by hand.

**Updating.** From the VM, with no chat mid-turn (Settings, System
shows it):

```bash
sudo git -C /srv/kos/src symbolic-ref -q HEAD && \
sudo git -C /srv/kos/src pull -q --ff-only && \
sudo docker tag kos:local kos:previous && kosc up -d --build
# when docker-compose.yml changed, after reading it: deploy it again
sudo install -m 0644 /srv/kos/src/docker-compose.yml /srv/kos/deploy/
```

The image before stays as `kos:previous`; to go back, put the checkout
back on the commit before as well (the build reads it), then
`sudo docker tag kos:previous kos:local && kosc up -d --no-build`
([vm.md](vm.md), Updates, Going back). Logs
are Docker's `local` driver, five files of 20 MB. `kosc` passes the
commit it builds as the image's version (Settings, System, and the
sidebar's foot; [configuration.md](configuration.md), Version); a bare
`docker compose build` does not.

Or have KOS update itself: `sudo bash /srv/kos/src/scripts/vm/setup.sh
--auto-update --yes` installs an updater that runs on the VM as root under
systemd, never in the container. Every night at the hour Settings, System
sets (04:00 at first), or when you press Update now there, it
fast-forwards `main` only once every GitHub check on the new head passed,
builds, and restarts KOS only when no chat is mid-turn; a failed build
leaves KOS as it was. Compose runs a root-owned copy in `/srv/kos/deploy`,
never the checkout's files; a commit that changes a Compose file, an
image, the updater, a workflow or a symlink waits for you to apply it by
hand. You are told on
your phone to unlock the vault after each update. The VM must hold no
GitHub credential that can push. How and why: [vm.md](vm.md), Updates.

**Cloud browser (optional).** A Chromium that runs on the VM all the
time, beside KOS in a container of its own (the Compose service
`browser`, profile `browser`), with KOS for Chrome loaded and paired like
any device, and a viewer in the browser to watch it and take over for a
sign-in or a CAPTCHA. Web work goes there while it is online, so KOS's
web work no longer needs the Mac awake. It is Debian's Chromium (Google
Chrome has no Linux ARM64 build), headed on a virtual display, with noVNC
as the viewer. What it holds and what holds it: [security.md](security.md),
The cloud browser.

The viewer's password in a file of its own, root's and 0400, never in
KOS's env file (every value there is readable by KOS's programs) and never
in any environment; the browser's settings in another, with no secret:

```bash
sudo sh -c 'umask 077 && openssl rand -hex 24 > /srv/kos/browser-viewer.pass && chmod 0400 /srv/kos/browser-viewer.pass'
sudo sh -c 'umask 077 && echo "TZ=<zone, as in /srv/kos/env>" > /srv/kos/browser.env'
sudo mkdir -p /srv/kos/browser && sudo chown 10002:10002 /srv/kos/browser && sudo chmod 0700 /srv/kos/browser
printf '%s\n' KOS_BROWSER_PASSWORD_FILE=/srv/kos/browser-viewer.pass KOS_BROWSER_ENV_FILE=/srv/kos/browser.env KOS_HOST_BROWSER=/srv/kos/browser \
  | sudo tee -a /srv/kos/compose.env >/dev/null
```

`KOS_BROWSER_SIZE` in `browser.env` (default `1440x900`) sets the screen.
`/srv/kos/browser` holds the Chromium profile, signed-in sessions
included; uid 10002 owns it, apart from KOS's 10001. The container starts
as root only to set its firewall and read the password file, then runs as
10002 with no capabilities, its image read-only.

```bash
kosc --profile browser build browser
kosc --profile browser up -d browser
kosc --profile browser ps browser          # kos-browser ... (healthy)
sudo tailscale serve --bg --https=6080 http://127.0.0.1:6080
sudo ss -tlnp | grep ':6080\b'             # 127.0.0.1 only
```

The viewer is `https://<vm>.<tailnet>.ts.net:6080`, opened in Chrome: it
asks for a name and password (`kos`, and the password, read with
`sudo cat /srv/kos/browser-viewer.pass`), then Connect. Without them it
answers 401. Safari may not send the password on the viewer's live
connection, so it can show the page and fail to connect. Tailscale's
policy above must let the owner reach `tcp:6080`.

**Pair it, once, with its own code.** In the VM's dashboard, Settings,
Devices, **Add the cloud browser** (not Add a device), Copy link. In the
viewer: the puzzle piece in Chromium's toolbar, KOS for Chrome (pin it),
paste the link, name it `Cloud browser`, Pair; it shows Connected, and
Settings, Devices lists it as KOS's cloud browser. That code is what makes
it one: KOS works in it, and nothing typed, decided or set in its side
panel speaks for the owner (KOS ignores it). Paired with an ordinary
device code it would be one more Chrome of the owner's, its panel the
owner's voice: remove it and pair it again with the cloud browser's code
(a cloud browser from this build refuses a device code anyway).
The link names the dashboard's tailnet address, which the container
cannot reach; the cloud browser pairs with KOS over the compose network
instead (a forward on its own loopback to `kos:4317`), so `KOS_HOST_NAMES`
needs nothing new. Its sessions start through KOS's approvals, decided on
the dashboard or another device, never on its own screen. The pairing and
the profile outlive restarts and rebuilds; it is started again whenever
KOS is, to find KOS's address afresh.

**Which browser KOS uses.** Settings, Devices, Browser, KOS works in: the
cloud browser while it is online, else the owner's Chrome (the default);
the owner's Chrome while it is online, else the cloud browser; or ask each
time. Naming one in a chat ("in my Chrome", "in the cloud browser")
always wins, and KOS for Chrome's side panel works in its own Chrome.

**Signing in.** Sign in to a site in the viewer, as on any computer; KOS
keeps it in the profile and works signed in. Banks, mail and other account
hosts are refused under a browsing grant as anywhere, and the profile on
the VM is a copy of those sessions: sign in only where KOS's work needs it.

**Updating.** With the rest of KOS, then rebuild it, which also takes
Debian's latest Chromium:

```bash
kosc --profile browser build --pull browser && kosc --profile browser up -d browser
```

It reloads into nothing by itself: its extension is the one the image
built. Off: `kosc --profile browser stop browser`; gone for good, the
profile with it: `kosc --profile browser rm -sf browser`, remove it under
Settings, Devices, and `sudo rm -rf /srv/kos/browser`. While it runs,
`kosc down` leaves it and KOS's network up: `kosc --profile browser down`
stops both.

### The write key, and reloading the dashboard

Every request that changes something must carry this boot's write key
(`x-kos-write`) or the dashboard token. KOS makes a new key at every start,
writes it into the dashboard page it serves and into `~/.kos/write.key`
(`write-<port>.key` on another port, mode 0600) for the CLI. So **after
any restart, reload every open dashboard tab**: a tab loaded before the
restart holds the old key, and its changes fail with 403 "A change to KOS
needs this boot's write key". Reads keep working, which is why it looks
half broken. A program that sends no key is not the owner, by design.

A program that approves an ask as the dashboard does (`POST /api/approve
{id}`) also says whether a key gave the yes: `keyed: false` for a press.
Without `keyed` a yes to an ask only its button approves (money, a delete,
something sent) is refused, and the ask stays. A no is always taken.
One that approves without showing the whole ask says so (`from: "row"`,
`"menu"` or `"push"`): only what a few lines hold whole, and nothing bars or
is a plain command, is then taken, and it runs held as Auto holds one.

Restart from the dashboard with Settings, System, Restart KOS: it waits
until no chat is mid-turn and no build is running. From a terminal,
`curl -s http://127.0.0.1:4317/api/status` shows `restart.busy`, the work
a restart would cut; restart when it is `[]`.

## 6. Secrets

KOS keeps two kinds (see [secrets.md](secrets.md)):

- **Keys KOS runs on**: model keys, channel tokens, and any
  `KOS_SECRET_<NAME>`, which the agent can use as `{{secret:name}}` only in
  places it allows, and only to hosts listed in `KOS_SECRET_<NAME>_HOSTS`.
  Read from `.env` when set there (it wins), else from the vault, where
  `kos secrets migrate-env` moves them.
- **The vault**: the user's logins, cards, API keys and notes, encrypted in
  `~/.kos/secrets`, outside the workspace. The model never sees a value.

Make the vault, choosing one:

```bash
kos secrets init               # a key file: opens by itself at every start
kos secrets init --passphrase  # a passphrase alone: locked after every start
```

The tradeoff: a key-file vault is always ready, including for schedules,
but anything that can read `~/.kos/secrets/key` as the user can open it. A
passphrase vault is a real second factor (nothing on disk opens it), but
it is locked after every restart until the user unlocks it on the
dashboard or with `kos secrets unlock`; until then nothing in it can be
used and exact masking of its values is off. `--passphrase` prompts the
user; hand them the terminal.

On a Mac with KOS for Mac (section 9), a passphrase vault can open at
login with no prompt: Settings, Secrets, **Unlock at login with KOS for
Mac**. KOS for Mac keeps a key in the Mac's Secure Enclave and opens the
vault whenever it connects while the user is logged in; the passphrase
stays the way back in. With the vault opening at login, move the keys KOS
runs on out of `.env` (the user confirms by typing `move`; hand them the
terminal):

```bash
kos secrets migrate-env --dry-run   # what would move
kos secrets migrate-env             # move them, blank them in .env
kos restart
```

Check:

```bash
kos secrets status
```

Expect `vault: ready (keyfile)` or `vault: locked (passphrase)` (with
`passphrase, device` and an `opens at login on <Mac>` line once unlock at
login is on), and with a host running a second line, `host: ready, 0 masked
since it started`.
For a passphrase vault the first line always says `locked` (the CLI does
not hold the passphrase); the host line is the one that matters, and says
`host: locked` until the user unlocks it.

Adding secrets is the user's job. Either:

- the dashboard's Secrets page (`http://127.0.0.1:4317/#/secrets`, also
  under Settings, Security, Remembered approvals, Open Secrets), or
- `kos secrets add <login|card|apikey|note> <label> [--hosts a,b]
  [--origins https://x]`, which asks for each value at a prompt that does
  not echo. A value may also be piped in, for example
  `pbpaste | kos secrets add apikey Stripe --hosts api.stripe.com`.

`kos secrets list` shows handles, kinds, labels and hints, never values;
run it to confirm what the user added. Never put a value in an argument,
the chat, a commit or your own notes.

## 7. Safety settings

Ask the user to choose each of these; the defaults are the safe side.

- **Ask or Auto.** Every chat is in Ask (the default: a risky step asks
  first) or Auto (a risky step of the user's own turn runs without asking,
  and is logged as approved by Auto). The chip beside the composer sets it,
  per chat. Auto never covers a secret being placed, a payment, the kill
  switch, or a shell line outside a short reading and building list. See
  [browser-extension.md](browser-extension.md), The chat's mode.
- **Hosts read without asking:** `KOS_ALLOWED_HOSTS` (comma separated), or
  Settings, Security. A read from any other host asks; a remembered yes
  stands for that host. Writing to any host asks.
- **The local network:** `KOS_FETCH_LAN`, empty by default, so
  `http.fetch` reaches nothing on this machine or the home network. List
  only what KOS should reach, as `host:port`, `address:port`,
  `CIDR:port` or `loopback:<port>`, for example
  `KOS_FETCH_LAN=192.168.1.0/24:8123,nas.local:5000`.
- **Other names for KOS:** `KOS_HOST_NAMES`, comma separated. KOS answers
  only to localhost, its bound host, `KOS_PUBLIC_URL`'s host and these. Add
  a tunnel's name (Cloudflare, ngrok) or a tailnet name
  (`my-mac.tail1234.ts.net` under `tailscale serve`) when the user reaches
  KOS that way, and set `KOS_DASHBOARD_TOKEN` whenever KOS is reachable
  from beyond this machine.
- **Spend and unattended work:** Settings, Behaviour (steps per turn,
  unattended limits, whether KOS fixes its own failures) and Spend.
- **Memory jobs** (Read, Tidy, Condense under Memory, Jobs) are off until
  the user switches them on.

An edit to `.env` takes effect at `kos restart`; then reload the
dashboard. A value saved in Settings, Security applies as the page says
(the allowed hosts at once, ports and the bind address at the next start).

## 8. Channels (optional)

Each channel is one owner only: a message from anyone else is dropped,
never answered. Set the variables in `.env` (the user types the secret
ones), then `kos restart`. Details: [channels.md](channels.md).

### Discord

The user does, in the Discord developer portal:

1. New Application, then Bot: copy the token. Under Privileged Gateway
   Intents, turn on **Message Content Intent**.
2. OAuth2, URL Generator: scope `bot`; permissions View Channels, Send
   Messages, Send Messages in Threads, Create Public Threads, Read Message
   History, Add Reactions, Attach Files, Embed Links, and, for a server
   laid out as channels, Manage Channels, Manage Roles and Manage
   Webhooks. Open the URL and add the bot to a server of theirs (a bot
   DMs only someone it shares a server with).
3. In Discord, User Settings, Advanced, Developer Mode on; right-click
   their own name, Copy User ID; for a server layout, right-click the
   server, Copy Server ID.

Then in `.env`, or Settings, Models and Settings, Security:

```
KOS_SECRET_DISCORD=     the bot token (the user pastes it)
KOS_OWNER_DISCORD=      their numeric user id
KOS_DISCORD_GUILD=      the server id, optional: KOS lays the dashboard out as channels
```

The agent can do: write the empty lines, restart, and check. After
`kos restart`, `kos status` shows `discord: on` and
`<workspace>/.kos/daemon.log` has `Discord: listening for DMs`. The user
DMs the bot "hello" and gets an answer.

### iMessage (macOS only)

KOS reads one thread, the user's note-to-self, and writes through
Messages.app.

```
KOS_OWNER_IMESSAGE=     the user's own phone number or Apple ID
```

Only the user can grant, in System Settings, Privacy and Security:

- **Full Disk Access** for the program that runs KOS. Under launchd that is
  the `node` binary itself: `command -v node` gives the path (for nvm,
  `~/.nvm/versions/node/v22.x.y/bin/node`; press Cmd-Shift-G in the file
  picker to paste it). Started from a terminal, it is the terminal app.
  `kos service install` prints this path when iMessage is configured.
- **Automation**, Messages, for the same program, asked the first time
  KOS sends.

Check after `kos restart`: `daemon.log` says `iMessage: watching your own
thread`. If it says `iMessage: not started.` it names the permission and
the binary that still need it; Settings, Models says the same.

### SMS through Twilio

The user makes a Twilio account and number, and the host must be
reachable from the internet for Twilio's webhook (a tunnel is fine):

```
KOS_TWILIO_SID=
KOS_SECRET_TWILIO=      the auth token (the user pastes it)
KOS_TWILIO_FROM=        the Twilio number
KOS_OWNER_SMS=          the user's own number
KOS_PUBLIC_URL=         https://their-tunnel.example, when a proxy hides it
```

In the Twilio console the number's incoming message webhook is
`<public URL>/api/sms/inbound` (POST). Set `KOS_DASHBOARD_TOKEN`, since
KOS is now reachable from outside; if Twilio posts to a name other than
`KOS_PUBLIC_URL`'s, add that name to `KOS_HOST_NAMES`. Check: `daemon.log` says
`SMS: texts to <number> from your number arrive at POST /api/sms/inbound`,
and a text from the user's phone is answered. SMS has not been verified
against a live Twilio account.

## 9. Devices (optional)

A device is paired with a one-time code from Settings, Devices, Add a
device (good for ten minutes, one use). Devices dial out to KOS, so nothing
listens on them. If Settings, Devices or a pairing says "computer use is
switched off", switch the built-in `computer` module on in Settings,
Modules.

Check at any time: `curl -s http://127.0.0.1:4317/api/devices` lists each
paired device and whether it is online.

### KOS for Chrome (the user's own Chrome)

`pnpm build` already built it into `packages/browser-extension/dist`.

The user does:

1. `chrome://extensions`, Developer mode on, Load unpacked, pick
   `packages/browser-extension/dist` (the full path of the checkout).
2. Pin the KOS icon from the puzzle piece menu.
3. In KOS, Settings, Devices, Add a device, Copy link. Click the KOS icon,
   paste the link, Pair. It shows Connected.

Loaded unpacked from this folder, it reloads itself into each new build.
See [browser-extension.md](browser-extension.md).

### KOS for Mac (lets KOS see and use a Mac; macOS only)

Needs macOS 14 and the Xcode Command Line Tools, and `pnpm build` done (the
app is stamped with its build). Both commands need the user at the
keyboard; hand them over:

```bash
packages/device-macos/scripts/signing.sh setup
packages/device-macos/scripts/bundle.sh --install
```

- `signing.sh setup` makes a signing key in a keychain of its own and asks
  the user to choose a PIN (six characters or more, typed twice). With it,
  every rebuild is the same app to macOS and keeps its permissions, and KOS
  can update the app by itself. Without it builds are signed ad hoc and
  each one loses its grants.
- `bundle.sh --install` builds the app, signs it (macOS asks for the PIN
  once) and installs `~/Applications/KOS for Mac.app`, then opens it.

Then the user pairs: Settings, Devices, Add a device, open the link on the
Mac (or paste it into the app's window), check the address and press Pair.
The app asks for **Screen Recording** and **Accessibility**; only the user
can grant them in System Settings. Check: `scripts/signing.sh identity`
(run in `packages/device-macos`) prints a hash, and `/api/devices` lists
the Mac online. See [computer.md](computer.md) and
`packages/device-macos/README.md`.

A Mac other than the host reaches KOS only over https, a Tailscale address
or loopback; plain http elsewhere is refused.

After a rebuild that adds a call (a new version of KOS for Mac), the user
reinstalls it themselves (`bundle.sh --install`, which asks for the PIN),
and macOS may ask once to let KOS for Mac use its Keychain items again.
Unlock at login (section 6) works only for the KOS for Mac on the same
computer as KOS.

### KOS for iPhone (chat only)

It needs Xcode and the user's Apple ID, and is built and installed from
Xcode; follow `packages/device-ios/README.md`, Once Xcode is installed.
The phone reaches KOS over the Wi-Fi listener:

1. Settings, Devices, turn on Phones on this Wi-Fi (or
   `KOS_DEVICE_LAN=1`). It listens on the dashboard port plus two (4319),
   TLS with KOS's own certificate, private addresses only. Leave it off on
   a shared network.
2. Add a device; open the link on the phone, check the certificate words
   match the dashboard's, and pair.

## 10. Final checklist

Run each; every line should pass.

```bash
kos doctor                                 # All checks passed (see step 4 for expected failures)
kos service status                         # running under launchd (pid N)      [macOS]
kos status                                 # host: live (pid N) | ...
curl -s http://127.0.0.1:4317/api/health   # {"ok":true,...}
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:4317/   # 200
kos once "Reply with the single word: ready"   # a reply from the model
kos secrets status                         # vault: ready (or locked, passphrase) and host: ready
curl -s http://127.0.0.1:4317/api/devices  # paired devices, online: true          [if paired]
grep -c '^\.env$' .gitignore               # 1: .env stays out of git
git status --short .env                    # prints nothing
```

Then in the browser: `http://127.0.0.1:4317` loads, a message in the chat
gets an answer, and the user knows to reload the tab after every restart.

## 11. Troubleshooting

**Port in use.** `kos start` exits non-zero with "port 4317 is already in
use by another KOS (pid N, workspace W); stop it or pick --port", or "...
by a process that is not KOS, or a KOS this token cannot reach". The first
names the KOS holding it: `kos stop --workspace W` (or `kos restart`, which
waits for the port). For the second, see what holds it: `lsof -nP
-iTCP:4317 -sTCP:LISTEN`. Otherwise pass `--port` or set `KOS_PORT` to a
free port; sites use the next port, and the Wi-Fi listener, when it is on,
the one after.

**Chrome not found.** A browser tool fails with "no Chrome found; name its
path under Settings > Devices > Browser". Install Google Chrome, or name the binary
in Settings, Devices, Browser or with `KOS_BROWSER_CHROME=/path/to/chrome`, then
`kos restart`. "another Chrome (pid N) is using KOS's
browser profile" is one somebody started on `.kos/browser-profile`: quit it.

**"computer use is switched off".** Settings, Extensions, Modules, switch the built-in
`computer` module on. Pairing and the devices list answer again at once.

**Discord never connects.** `kos status` says `discord: off`:

- `Discord: skipped` in the log: `KOS_SECRET_DISCORD` or
  `KOS_OWNER_DISCORD` is empty.
- `Discord: not started (...)` in the log, and Discord listed as failing
  on the dashboard's health: a token or intent error means the token was
  reset (copy it again) or Message Content Intent is off in the portal.
  Fix it, then `kos restart`: a login refused for its token or intents is
  not tried again. One the network failed is, after 30 s, then doubling up
  to 15 min (`Discord: trying again in ...`).
- Timeouts, `ENOTFOUND` or `ECONNRESET` for discord.com or
  gateway.discord.gg: a network filter (a school, office or DNS filter, a
  firewall) blocks Discord. Check with `curl -sI https://discord.com/api/v10/gateway`;
  if that fails, use another network or have the user allow Discord.
  The dashboard, every other surface and the schedule keep working
  meanwhile; a surface that fails to start (Discord, SMS, a device panel)
  is logged and shown as failing, and the rest of the host starts.

**Dashboard 403 after a restart.** "A change to KOS needs this boot's write
key": reload the tab. With `KOS_DASHBOARD_TOKEN` set (always in Docker),
enter the token in Settings, Security, Sign this browser in. A 401
"unauthorized" means a token is set and this tab or script does not send
it, or this browser's remembered session was revoked, lapsed or made under
an older token: enter the token again.

**Vault locked after a restart.** A passphrase vault is locked after every
start by design: `kos secrets status` says `host: locked`. The user
unlocks it on the Secrets page or with `kos secrets unlock`. Passphrase
tries are limited to five in ten minutes. "both sequence records are
gone": see [secrets.md](secrets.md), `kos secrets trust-seq`.

**A chat turn fails with "secret not found: anthropic".** No usable model
key. Add one (step 4), or point Settings, Models at the provider the user
does have.

**`shell.run` refuses with "this needs a jail".** KOS is running directly
on Linux without a working bubblewrap. Install it and run the check in
step 1, then restart KOS; or run it with Docker (step 5c).

**iMessage not started.** The log names the grant and the binary; grant
Full Disk Access to that exact `node` path, then `kos restart`. A Node
upgrade changes the path, so the grant must be given again.

**The service will not stay up.** `<workspace>/.kos/daemon.log` has the
reason. launchd waits between restarts of a host that exits at once (a
port in use, a broken `.env`).
