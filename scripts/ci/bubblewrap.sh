#!/usr/bin/env bash
# bubblewrap, and both NATs a networked run can be given its own network through. Ubuntu holds unprivileged user
# namespaces back with AppArmor, which bwrap needs, so the runner lets them through first.
set -euo pipefail
for i in 1 2 3; do sudo apt-get update && sudo apt-get install -y --no-install-recommends bubblewrap passt slirp4netns && break; sleep 10; done
sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0 || true
bwrap --version
bwrap --unshare-all --die-with-parent --ro-bind /usr /usr --symlink usr/bin /bin --symlink usr/lib /lib --symlink usr/lib64 /lib64 /bin/true
