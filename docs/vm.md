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
   open the link, paste the code back, `/exit`.
7. **Dashboard.** Open `https://<vm>.<tailnet>.ts.net` and give it the
   token: `sudo grep '^KOS_DASHBOARD_TOKEN=' /srv/kos/env | cut -d= -f2-`.
8. **Vault.** Unlock it on the dashboard (Secrets), after every start.
9. **Devices.** Settings, Devices, Add a device: pair KOS for Chrome and
   KOS for Mac again.

Updating later: run the script again with the new `--ref` (it moves the
checkout and rebuilds, keeping the image before as `kos:previous`), then
`kosc up -d` when no chat is mid-turn.
