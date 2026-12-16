# KOS's cloud browser: Chromium, headed on a virtual display, with KOS for
# Chrome loaded unpacked, and a viewer the owner watches and takes over in.
# A container of its own beside KOS's, never inside it (docker-compose.yml,
# profile `browser`; docs/setup.md 5d, Cloud browser). Built from the repo
# root: `docker compose --profile browser build browser`.

# The extension, built from this checkout as KOS's own image builds it.
FROM node:22-bookworm-slim@sha256:bb1bfa8eeb0ecbb463fc52f1b689d147b73f53cc57ab6cf0d22eb27504e27070 AS extension
WORKDIR /src
RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 make g++ \
  && rm -rf /var/lib/apt/lists/*
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.json tsconfig.base.json ./
COPY packages ./packages
RUN pnpm install --frozen-lockfile
RUN pnpm exec tsc -b && pnpm -C packages/browser-extension build
# What makes this copy the cloud browser (packages/browser-extension/src/cloud.ts):
# KOS is reached on the container's own loopback, forwarded to KOS over the compose network.
RUN printf '{"kos":"http://127.0.0.1:4317"}\n' > packages/browser-extension/dist/cloud.json

# Debian's Chromium: Google Chrome has no linux-arm64 build, and Ubuntu's
# chromium is a snap. The base is pinned by the digest of its multi-arch
# index; Chromium and the rest come from Debian trixie and its security
# archive at build time, unpinned, so a rebuild takes Chromium's security
# fixes (`docker compose --profile browser build --pull browser`).
FROM debian:trixie-slim@sha256:8aa5a7bf5a1955bddbe7d74fcdd0b91ab30e74362a8b73af672b0481b35b44a0

# Xvnc is the display and the VNC server in one, on a unix socket only;
# websockify serves noVNC and asks for the viewer's password; socat
# forwards KOS's port onto loopback; iptables keeps the browser off private
# networks; fonts so pages in any script, and emoji, render.
RUN apt-get update \
  && apt-get install -y --no-install-recommends \
    chromium \
    tigervnc-standalone-server \
    novnc \
    websockify \
    socat \
    iptables \
    iproute2 \
    procps \
    tini \
    ca-certificates \
    tzdata \
    fonts-noto-core \
    fonts-noto-cjk \
    fonts-noto-color-emoji \
    fonts-liberation \
    fonts-dejavu-core \
  && rm -rf /var/lib/apt/lists/*

# Its own uid, apart from KOS's 10001, so neither reads the other's files.
RUN groupadd --system --gid 10002 browser \
  && useradd --system --create-home --uid 10002 --gid 10002 --shell /usr/sbin/nologin browser \
  && chmod 0700 /home/browser

# Root's, so a browser that is broken into cannot change the extension it runs.
COPY --from=extension /src/packages/browser-extension/dist /opt/kos/extension
COPY docker/browser/policies.json /etc/chromium/policies/managed/kos.json
COPY docker/browser/viewerauth.py /opt/kos/viewerauth.py
COPY docker/browser/init.sh /usr/local/bin/kos-browser-init
COPY docker/browser/start.sh /usr/local/bin/kos-browser-start
COPY docker/browser/health.sh /usr/local/bin/kos-browser-health
RUN chmod 0755 /usr/local/bin/kos-browser-init /usr/local/bin/kos-browser-start /usr/local/bin/kos-browser-health \
  && chmod -R a+rX,go-w /opt/kos /etc/chromium/policies \
  # noVNC's page is vnc.html; the viewer's address alone opens it.
  && ln -sf vnc.html /usr/share/novnc/index.html


ENV HOME=/home/browser
# Where init.sh finds the viewer's password, a root-owned file the compose file mounts.
RUN mkdir -p /run/kos
VOLUME ["/home/browser"]
EXPOSE 6080

# Starts as root only to set the firewall, then drops to uid 10002 with no capabilities.
ENTRYPOINT ["/usr/local/bin/kos-browser-init"]
HEALTHCHECK --interval=30s --timeout=10s --start-period=60s --retries=3 CMD ["/usr/local/bin/kos-browser-health"]
