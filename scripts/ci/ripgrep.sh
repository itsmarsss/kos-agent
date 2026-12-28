#!/usr/bin/env bash
# search.grep shells out to ripgrep; without it those tests only skip. The release from GitHub, pinned by its digest,
# spares a refresh of Ubuntu's package lists; Ubuntu's package stands in when it is out of reach.
set -euo pipefail
v=14.1.1
name=ripgrep-$v-x86_64-unknown-linux-musl
sha=4cf9f2741e6c465ffdb7c26f38056a59e2a2544b51f7cc128ef28337eeae4d8e
if curl -fsSL --retry 3 -o /tmp/rg.tar.gz "https://github.com/BurntSushi/ripgrep/releases/download/$v/$name.tar.gz"; then
  echo "$sha  /tmp/rg.tar.gz" | sha256sum -c -
  tar -xzf /tmp/rg.tar.gz -C /tmp
  sudo install /tmp/$name/rg /usr/local/bin/rg
else
  sudo apt-get update && sudo apt-get install -y --no-install-recommends ripgrep
fi
rg --version
