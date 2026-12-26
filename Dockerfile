# KOS container jail: harness + CLI only; workspace mounted at runtime.
# The agent cannot see the host beyond /workspace.

# uv and uvx, pinned by version and by the digest of the multi-arch index:
# the Google account server and the workspace's git and time MCP servers run through uvx.
FROM ghcr.io/astral-sh/uv:0.12.17@sha256:10787c682e4184e4f290de1171fd4703dc63de99221f10fe1c99002ce7fa9acc AS uv

# The sources with modes of their own. The checkout's modes never reach the
# image: one written under a private umask (files 0600, folders 0700) would
# leave /app closed to the runtime user, and KOS would not start. Readable and
# traversable by all here, executables kept; what the install and the builds
# below write is too (root's umask in a build is 022), and the runtime stage
# checks it. The build stage copies from here, so two checkouts that differ
# only in modes are one build to Docker's cache.
FROM node:22-bookworm-slim AS sources
WORKDIR /src
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.json tsconfig.base.json ./
COPY packages ./packages
# /manifests is what the install reads and no more, so it is run again only when a dependency changes.
RUN chmod -R a+rX /src \
  && mkdir /manifests \
  && cp --parents package.json pnpm-lock.yaml pnpm-workspace.yaml packages/*/package.json /manifests

FROM node:22-bookworm-slim AS build
WORKDIR /src
# Native modules (better-sqlite3) build from source when a new Node has no
# prebuilt binary yet; the build stage only, so the runtime stays slim.
RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 make g++ \
  && rm -rf /var/lib/apt/lists/*
RUN corepack enable
COPY --from=sources /manifests ./
RUN pnpm install --frozen-lockfile
COPY --from=sources /src ./
RUN pnpm build
# The image holds no Claude Code. The Agent SDK's install brings a copy for
# this platform; it is removed here, in the build stage, so no layer of the
# image has it. The engine runs the host's shared copy (KOS_CLAUDE_BIN,
# below; docs/vm.md, Claude Code). A copy this does not find fails the build:
# the SDK moved it, and it would ship unseen.
RUN set -eu; \
  found="$(find node_modules/.pnpm -type f -name claude -path '*/@anthropic-ai/claude-agent-sdk-*')"; \
  if [ -z "$found" ]; then echo "no Claude Code binary in the install to remove" >&2; exit 1; fi; \
  printf '%s\n' "$found" | xargs rm -f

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
# Claude Code is the host's shared copy, mounted read-only at /opt/claude-code
# (docker-compose.yml): the engine runs KOS_CLAUDE_BIN. It is updated on the
# host, never from in here. glibc, which this base image is (the copy needs 2.17).
ENV KOS_CLAUDE_BIN=/opt/claude-code/claude
ENV DISABLE_AUTOUPDATER=1
ENV DISABLE_UPDATES=1
# A tool runs as KOS's own user here, and could open a Node program's debugger
# with SIGUSR1: KOS's and its helpers' never open. Tools are not given this.
ENV NODE_OPTIONS=--disable-sigusr1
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
# `claude` for `docker compose exec -it kos claude` and /login: a link to the
# host's copy, which dangles until that folder is mounted. The one program,
# not the folder on PATH: nothing else the host keeps there is a command here.
RUN ln -s /opt/claude-code/claude /usr/local/bin/claude
COPY --from=build /src /app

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
