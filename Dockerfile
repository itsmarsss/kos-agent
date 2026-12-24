# KOS container jail: harness + CLI only; workspace mounted at runtime.
# The agent cannot see the host beyond /workspace.

# uv and uvx, pinned by version and by the digest of the multi-arch index:
# the Google account server and the workspace's git and time MCP servers run through uvx.
FROM ghcr.io/astral-sh/uv:0.12.17@sha256:10787c682e4184e4f290de1171fd4703dc63de99221f10fe1c99002ce7fa9acc AS uv

FROM node:22-bookworm-slim AS build
WORKDIR /src
# Native modules (better-sqlite3) build from source when a new Node has no
# prebuilt binary yet; the build stage only, so the runtime stays slim.
RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 make g++ \
  && rm -rf /var/lib/apt/lists/*
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.json tsconfig.base.json ./
COPY packages ./packages
# The checkout's modes never reach the image. One written under a private
# umask (files 0600, folders 0700) would leave /app closed to the runtime
# user, and KOS would not start. Readable and traversable by all here,
# executables kept; what the install and the builds below write is too
# (root's umask in a build is 022), and the runtime stage checks it.
RUN chmod -R a+rX /src
RUN pnpm install --frozen-lockfile
RUN pnpm build
RUN pnpm -C packages/ui build

FROM node:22-bookworm-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production
ENV KOS_WORKSPACE=/workspace
ENV KOS_HOST=0.0.0.0
ENV KOS_PORT=4317
# Claude Code finds its sign-in by the account's name, and keeps it under HOME.
ENV USER=kos
ENV LOGNAME=kos
ENV HOME=/home/kos
# The claude binary is the SDK's pinned one; an update comes with the image.
ENV DISABLE_AUTOUPDATER=1
# Keys come from the host's env file, through the container's environment.
# What Settings, Providers writes goes to a file on /tmp that the next start
# forgets, never to ~/.kos/env, which would outlast the host's file and its
# rotations in KOS's persisted home.
ENV KOS_ENV_FILE=/tmp/kos.env

# ripgrep backs the search.grep tool; without it search is dead inside the jail.
# git keeps the workspace's backup; python3 runs python.run and Python apps;
# ca-certificates lets git, uv and python reach https; tzdata makes TZ work.
# tini runs as PID 1 and reaps orphans: a stopped program's group is killed,
# and what it left behind is reparented to PID 1, which node never reaps.
# uid and gid 10001: the host's folders for the workspace and home are owned by it.
RUN corepack enable \
  && apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates git python3 ripgrep tini tzdata \
  && rm -rf /var/lib/apt/lists/* \
  && groupadd --system --gid 10001 kos \
  && useradd --system --create-home --uid 10001 --gid 10001 kos \
  && mkdir -p /workspace /home/kos/.kos \
  && chown -R kos:kos /workspace /home/kos \
  && chmod 0700 /home/kos /home/kos/.kos

COPY --from=uv /uv /uvx /usr/local/bin/
COPY --from=build /src /app

# Claude Code itself, the binary the Agent SDK runs, on PATH, so the owner
# signs in once with `docker compose exec -it kos claude` and /login. The
# glibc build for this platform, never the musl one.
RUN set -eu; \
  arch="$(node -p process.arch)"; \
  set -- /app/node_modules/.pnpm/@anthropic-ai+claude-agent-sdk-linux-"$arch"@*/node_modules/@anthropic-ai/claude-agent-sdk-linux-"$arch"/claude; \
  if [ "$#" -ne 1 ] || [ ! -x "$1" ]; then echo "no Claude Code binary for linux-$arch in the install" >&2; exit 1; fi; \
  ln -s "$1" /usr/local/bin/claude

# The commit this image is built from, passed by kosc and scripts/vm/setup.sh
# (docs/configuration.md, Version): KOS's version in Settings, and how the
# VM's updater tells which commit runs. Last, so a new commit rebuilds only
# this layer of the runtime; the image never holds .git.
ARG KOS_VERSION_SHA=""
ARG KOS_VERSION_DATE=""
ARG KOS_VERSION_BRANCH=""
ARG KOS_VERSION_REPO=""
LABEL org.opencontainers.image.revision="$KOS_VERSION_SHA" \
  org.opencontainers.image.source="$KOS_VERSION_REPO"
ENV KOS_VERSION_SHA="$KOS_VERSION_SHA" \
  KOS_VERSION_DATE="$KOS_VERSION_DATE" \
  KOS_VERSION_BRANCH="$KOS_VERSION_BRANCH" \
  KOS_VERSION_REPO="$KOS_VERSION_REPO"

# Whatever an install or a build still left closed to the runtime user is
# opened, and only that, so the layer holds nothing when there is none.
RUN find /app -xdev ! -type l \( -type d ! -perm -0555 -o ! -type d ! -perm -0444 -o ! -type d -perm /0111 ! -perm -0111 \) -exec chmod a+rX {} +

USER kos
WORKDIR /app
# As the runtime user: a file under /app it cannot read, or a folder it
# cannot enter, fails the build here, never the start of KOS.
RUN closed="$(find /app -xdev ! -type l \( ! -readable -o -type d ! -executable \) -print 2>&1 | head -n 20)"; \
  if [ -n "$closed" ]; then echo "the runtime user cannot read these under /app:" >&2; printf '%s\n' "$closed" >&2; exit 1; fi
VOLUME ["/workspace"]
EXPOSE 4317 4318

ENTRYPOINT ["/usr/bin/tini", "--"]
# The dashboard (API and UI) and the sites; Discord on when its token is in
# the environment (`serve --discord`, which then requires it), else off.
CMD ["sh", "-c", "if [ -n \"${KOS_SECRET_DISCORD}${DISCORD_TOKEN}${DISCORD_BOT_TOKEN}\" ]; then set -- --discord; fi; exec node packages/cli/dist/main.js serve \"$@\" --host 0.0.0.0 --port 4317"]
