# Configuration

The `kos` command reads one env file: the one `KOS_ENV_FILE` names in the
shell, else `~/.kos/env`, else `.env` at the repository root (git-ignored),
where an install made before `~/.kos/env` keeps its keys. Settings writes
to the same file, 0600, making `~/.kos` 0700 for a new one. A pick's
credential files (Google's OAuth client and tokens) go to `secrets/` beside
the `KOS_ENV_FILE` file, else at the repository root, never `~/.kos`, which
the MCP server that reads them is denied.
A `.env` in the current directory is never read: run from the workspace,
it would be a file the agent's approved programs can write. `.env.example` documents every key. Most of what follows is
also settable in the dashboard.

## Models

```
ANTHROPIC_API_KEY=       preferred when both are set
OPENAI_API_KEY=          works alone
KOS_CUSTOM_BASE_URL=     any OpenAI-compatible endpoint: a local server, a gateway
KOS_SECRET_CUSTOM=       its key, if it wants one
KOS_CLASSIFIER_URL=      a "which of these" model for typed questions
KOS_SECRET_CLASSIFIER=
KOS_TRANSCRIBE_MODEL=    speech to text, as provider:model; unset, KOS transcribes nothing. Settings wins: a route set there, or turned off there, holds over this, until "Use the environment's route" there
KOS_SECRET_COHERE=       embeddings when OpenAI is not configured
```

Each of these keys may live in the vault instead, as an API key naming its
harness name (`openai`, `anthropic`, `custom`, `classifier`, `cohere`;
Secrets, below). A key set here wins over the vault's.

Settings, Models chooses the engine (the model provider, or the Claude Agent
SDK on your subscription), the model for each task class (reasoning, cheap,
and builds), the custom endpoint and the classifier. Rates for pricing go
under Usage, in its Rates pane.

On the Claude Agent SDK engine a chat runs on the model picked on its
composer's model chip, which offers the models the engine lists for its
login (read from the engine, never kept in KOS) and a thinking level where
the model takes one. A chat with no pick runs on the default set under
Settings, Models, The model on Claude Code, else on the reasoning model when
that is an Anthropic one, else on the engine's own default. A pick the login
cannot run falls back to the default, once with a note to the owner, and the
chat is put back on the default. On the API loop the chip picks the
reasoning model for every chat, as before.

### Live sessions

A live session holds one model session open over a screen that streams
(docs/computer.md, Watching the screen). It runs on a route of its own,
`live`, which is **unset by default**: unset, no session is live, every
turn is stepwise, and no other route's model stands in for it.

**What setting it means.** While a live session runs, the words on the
screen of the computer it works (every control's name and value, every
line of text the app in front shows, as each changes) stream continuously
to the provider on the `live` route, for as long as the session lasts.
With a cloud model there, that is your screen's content leaving your
network as you work, not one look a step. Pictures go too if `pictures`
is not `never`. What never goes is in docs/security.md.

```
POST /api/settings/models   { ..., "live": { "provider": "<name>", "model": "<id>", "sendsScreen": true } }
POST /api/settings/live     { "pictures": "never", "maxMinutes": 10, "maxActs": 200, "maxTokens": 400000,
                              "actsPerSecond": 5, "stallSeconds": 20, "pausedMinutes": 10 }
POST /api/conversations/live { "id": "<chat>", "live": true }
POST /api/message           { "sessionId": "<chat>", "text": "...", "live": true }
```

- `sessionId` names a chat that is there: one made up or deleted is
  refused with a 400. Leave it out for the Main chat.
- `mid` is an id of the sender's own making for the message, 8 to 80
  letters, digits, `-` or `_`, a new random one for each, never a counter: a
  sender that starts counting afresh would name its old messages. KOS runs an
  id once: sent again, it answers `repeat { standing, chat, why? }` and runs nothing.
  `standing` is `waiting`, `running`, `heard` (taken in by the turn running),
  `answered`, `failed` (with `why`), `dropped` or `notrun` (a Stop came first,
  it waited too long, or KOS was halted). One that is `notrun` runs only with
  `"again": true`, which a program sends for the owner's own press and never by
  itself. Other words, files or another chat by an id KOS has is a 409. After a line that was cut,
  `GET /api/message/standing?mid=<id>&mid=<id>` answers `{ standings }` by
  id; one left out never reached KOS and may be sent again. One from another surface
  is asked about by its whole `mid`, as its chat gives it. Ids are kept 30 days.

- The route needs a provider and a model both, and the provider must be
  one that can hold a live session (`GET /api/settings/live` lists them).
  None ships yet: an adapter is one file against `LiveProvider`
  (packages/harness/src/live/types.ts), and must pass
  `live/conformance.fixture.ts`.
- **`sendsScreen: true` is your acknowledgement of the paragraph above.**
  A provider whose endpoint is not this computer or your own network
  (loopback, a private or link-local address, a `.local` name, a tailnet
  address) is not set without it: the route stays unset and the answer's
  `warnings` say why, naming the endpoint. When a route is set, the answer
  carries `liveStreams`, one line saying where the screen will stream.
- `pictures` is what the stream may carry besides words: `never` (the
  default), `thin` (a picture only where the words say too little of the
  screen) or `changed` (the part that changed, each time). A computer that
  lists nothing in words is streamed only under `changed`.
- The limits end a session. Each has a ceiling, tight until a model has
  run on the route: `maxMinutes` 15 (time worked, waits on the owner not
  counted), `maxActs` 500, `maxTokens` 1,000,000 as the provider reports
  them, `actsPerSecond` between 1 and 5, `stallSeconds` 120 (how long the
  model may say nothing before the session ends), `pausedMinutes` 30 (how
  long a session may wait on the owner, in a takeover or an ask, before it
  lets go of the model). KOS also counts the screen's words it sends, with
  limits of its own that are not settings: 12,000 characters an event,
  150,000 a minute, 1,000,000 a session. A post lays over what is saved: a
  limit left out keeps its value.
- `live: true` on a message tries that turn as a live session, asking the
  owner for a session on a computer if the chat has none (`computer.start`
  through the guard: the device asks, or a standing grant made there
  answers without a prompt). A chat set to live tries each turn that way
  once the chat has a session, never asks for one itself, and only for
  words typed on the dashboard or in a device's own chat: words that come
  by Discord, iMessage or any other channel run stepwise. Neither grants
  anything: a session still starts only as the device allows, and only
  from the owner's own words.
- Not live, and said so: a chat set to Ask (each step asks first), a chat
  that already has a live session, a turn nobody typed. A session that
  fails before it has acted goes on step by step; one that fails after
  stops and says what it did.

`KOS_LIVE_SCRIPT=<file>` registers a provider named `scripted` that replays
that file and runs no model (`KOS_LIVE_SCRIPT_LATENCY_MS` puts a wait
before each thing it says). It is in-process, so it needs no
acknowledgement; the host's log says loudly that it is set. It is for the
bench and the demo (`node scripts/bench/agents.mjs --live`), never for
work.

## Host

```
KOS_WORKSPACE=           default ~/kos-workspace
KOS_HOST=                default 127.0.0.1; anything else exposes KOS to the network, and needs KOS_DASHBOARD_TOKEN
KOS_PORT=                default 4317; sites are served on the next port
KOS_SITES_PUBLIC_URL=    where you open the sites, when it is not where KOS binds them: a container's or a proxy's address (https://my-vm.tail1234.ts.net:8443 under tailscale serve). Links to sites and apps use it when it is an http or https URL; unset or not one, they use the address the sites server bound
KOS_DASHBOARD_TOKEN=     bearer token for every API route; required to listen beyond loopback
KOS_HOOK_SECRET=         enables POST /api/hooks/<job>; or set it in Settings, Models, where KOS keeps only a check of it
KOS_ALLOWED_HOSTS=       hosts http.fetch reads without asking; any other host asks you first, and a yes you remember stands for that host
KOS_FETCH_LAN=           places on your own network http.fetch may reach, empty by default: host:port, address:port or CIDR:port, and loopback:<port> for a program on this machine, comma separated (192.168.1.0/24:8123, nas.local:5000, loopback:8080); KOS's own ports never, whatever is listed
KOS_HOST_NAMES=          other names you reach KOS by, comma separated: a tunnel's (Cloudflare, ngrok), your tailnet's (my-mac.tail1234.ts.net under tailscale serve), a proxy's, the host Twilio posts to when it is not KOS_PUBLIC_URL's. Every route answers only to localhost, the bound host, KOS_PUBLIC_URL's host, KOS_DEVICE_LAN_HOST, these, or an address; any other name is refused with 421
KOS_WRITE_KEY_FILE=      where this boot's write key is kept for the kos CLI, default ~/.kos/write.key (write-<port>.key for another port)
KOS_CLAUDE_BIN=          the Claude Code the SDK engine and builds run, when it is not the Agent SDK's own copy: an absolute path to the executable (any other is refused). Unset on a Mac checkout, where the SDK's own runs. In the container the image holds no copy and sets it to /opt/claude-code/claude, the host's copy mounted read-only (KOS_HOST_CLAUDE in the Compose env file names the host's folder, default /opt/claude-code; docs/vm.md, Claude Code). One that is missing or does not run is said in the log, /api/status and Settings, General; nothing falls back to another copy. The host provides that copy; KOS installs and updates none. KOS reads its version by running it, at start and again when a check (each status read, and every five minutes) finds the file changed, and warns when it is older than the Agent SDK was tested with or when the VERSION file beside it says another
KOS_CLAUDE_HOME=         the home whose signed-in Claude Code the SDK engine and builds use, when it is not the host's own HOME and no ANTHROPIC_API_KEY is set: for a scratch host run in a home of its own (a benchmark, an eval). The engine's process runs with it as its HOME, so Claude Code writes its own files (.claude.json, any transcripts) there and whatever the engine starts sees it as ~; KOS's own state stays in the host's HOME. Only the host's environment can set it
KOS_STEP_TIMES=          1 writes a "[steps] {...}" line to the host's log for each model call of a turn on the SDK engine: when it was asked, when its answer began and ended, its tokens, and each tool call's start and length (scripts/bench reads them). Times and counts only, no words
KOS_UI_DIST=             built UI, default packages/ui/dist
KOS_DEVICE_KEY_FILE=     KOS's key for paired computers, default ~/.kos/device-host.key
KOS_DEVICE_HOST_KEY=     the same key as base64 PKCS#8, for a container whose home does not last
KOS_WEBPUSH_KEY_FILE=    the VAPID key the dashboard's web push is signed with, made on first use, default ~/.kos/webpush-vapid.key (docs/pwa.md)
KOS_WEBPUSH_SUBJECT=     the contact push services are given with each push, a mailto: or https: address; unset, the dashboard's own address (docs/pwa.md)
KOS_WEBPUSH_KEY=         the same key as base64 PKCS#8, for a container whose home does not last
KOS_APNS_KEY_FILE=       the APNs .p8 key that pushes asks to paired iPhones, outside the workspace (or KOS_APNS_KEY, its text); off unless set here or in Settings, Devices (docs/computer.md, Push)
KOS_APNS_KEY_ID=         that key's 10-character id
KOS_APNS_TEAM_ID=        the Apple developer team's 10-character id
KOS_APNS_TOPIC=          KOS for iPhone's bundle id
KOS_VERSION_SHA=         the commit the image was built from; kosc and scripts/vm/setup.sh pass it, with the three below, as build arguments (Version, below)
KOS_VERSION_DATE=        that commit's date, ISO 8601
KOS_VERSION_BRANCH=      the branch it was built on
KOS_VERSION_REPO=        the checkout's origin; a GitHub one links the commit
KOS_UPDATE_DIR=          where KOS and the VM's updater leave each other files, default ~/.kos/update (docs/vm.md, Updates)
```

Every request that changes something carries this boot's write key
(`x-kos-write`) or the dashboard token: a program on the machine that sends
no Origin is not the owner. KOS writes the key into the dashboard page it
serves and into a file only you can read (0600, `KOS_WRITE_KEY_FILE`),
which the kos CLI and the dev server's proxy read and every jailed program
is denied; it is never in the environment. It is new each boot and lives
no longer: the dashboard renews it from the page on a 403. It is a guard
against a cross-site request, not authentication: any program of the
owner's account outside the jail can fetch the page and read it. KOS
scrubs it like any credential, so a pasted copy is masked. In the container, where the
agent's programs share loopback with KOS, there is no key: every change
needs `KOS_DASHBOARD_TOKEN`. A tab without it is asked for it before the
dashboard draws (and again whenever KOS answers 401); it is also in
Settings, Security, Sign this browser in. The tab keeps it in session
storage (gone when it closes, never on disk) and sends it as `x-kos-token`
with every request. With Remember this browser ticked (the default) KOS
also sets a cookie of the browser's own, never the token, which counts as
the token from the dashboard's own page until it is revoked or 90 days
pass unused (security.md, Remembered browsers; `kos sessions`). What the browser fetches by itself (an image, a player, a
framed PDF) goes by an address KOS signs for the holder through
`/api/sign`, so the token never goes into a URL: only those routes are
signed, a picture's for 15 minutes (signed again before it lapses or when
it fails), a player's or a PDF's for 6 hours, and the socket's ticket for a
minute and one connection. The
dashboard's page and files are sent with `frame-ancestors 'none'` and
`X-Frame-Options: DENY`, so no other page can frame it. Every route answers only to KOS's own names
(localhost, the bound host, `KOS_PUBLIC_URL`'s, the Wi-Fi host) or an
address, so a page whose name was rebound onto this machine is refused.

`http.fetch` never reaches this machine, its local network (IPv6 forms
that carry an IPv4 address included) or KOS's own hosts, except the places
`KOS_FETCH_LAN` lists; each redirect and each resolved address is checked
as it connects. On the Mac, jailed programs never connect to KOS's ports
(the API, the sites server, the Wi-Fi listener and KOS's Chrome's debugging
port) on any address. In the container the container is the jail: a
command runs unwrapped beside KOS, on its network, so a chat's Auto never
runs `shell.run` there unasked. KOS's browser never works a tab that is on
its dashboard.
Apps the agent runs are served on the sites server's origin, never the
dashboard's, without your token, key or cookies.

### Version

The sidebar, under the health line, and Settings, System show the commit
KOS runs and its date, linked to it on GitHub. In the container the image
carries it: `kosc build` (and `scripts/vm/setup.sh`) read the checkout's
commit, date, branch and origin and pass them as the Dockerfile's
`KOS_VERSION_*` build arguments, which the image keeps as environment
variables and as the `org.opencontainers.image.revision` label; the image
never holds `.git`. A plain `docker compose build` passes none, and the
version shows as not known; to pass them by hand:

```bash
KOS_VERSION_SHA=$(git rev-parse HEAD) KOS_VERSION_DATE=$(git log -1 --format=%cI) \
KOS_VERSION_BRANCH=$(git symbolic-ref -q --short HEAD) KOS_VERSION_REPO=$(git remote get-url origin) \
docker compose build
```

On a Mac the host reads the same from the checkout it runs from, once at
start. `/api/status` answers it as `version` (`sha`, `short`, `date`,
`branch`, `repo`), with `available` (`sha`, `count`) when the VM's updater
has seen a newer commit whose checks passed ([vm.md](vm.md), Updates).

Computer use and pairing a device: [computer.md](computer.md).

## Channels

See [channels.md](channels.md).

## Secrets

The keys KOS runs on (the model keys above, `DISCORD_TOKEN`,
`TWILIO_AUTH_TOKEN`, any `KOS_SECRET_NAME`) are read from this file when
they are set here, which always wins, else from the encrypted vault: an API
key there whose `use.harness` names them (`openai`, `discord`, `twilio`,
`name`). Settings, Models saves into the vault while it is open (and
takes the name out of this file) and into this file only when there is no
vault; each key says where its live value is read from. `kos secrets
migrate-env` moves what this file holds into the vault, after a confirm,
and blanks the values here, keeping the names as comments (written whole;
a linked file is written where it points; names that hold different values
for one key are left for you to settle). A vault KOS for
Mac opens at login is read at once: no restart for a model key, and Discord
and SMS start when it opens with theirs. The dashboard token stays here.
See [secrets.md](secrets.md), Keys KOS runs on.

Any `KOS_SECRET_NAME` is exposed to the agent as `{{secret:name}}`: injected
at call time, never shown to the model, redacted from logs. A reference works
only in an `http.fetch` header or its URL's query string, and in an MCP
server's env, headers or url query; any other tool or place refuses the call.
Where a secret may go is the owner's to say, in the same file:

- `KOS_SECRET_NAME_HOSTS` (comma separated, `*.example.com` allowed): the
  hosts `http.fetch` may send it to. A secret bound to no host is not sent.
  `ANTHROPIC_API_KEY` and `OPENAI_API_KEY` are bound to their own APIs.
- `KOS_SECRET_NAME_MCP` (comma separated): the servers in `mcp.json` that may
  be given it. A stdio server has no host, so it cannot take a host-bound
  secret. A token added in Settings, Extensions needs none of this: the vault
  keeps its binding (docs/modules.md).

Every call that sends a secret asks the owner, naming the secret and the
host; no remembered yes and no Auto covers it. A redirect to another site is
not followed with it. A value that comes back in a tool's answer, as it is or
encoded, is replaced by `[secret name]` before the model or a log sees it; so
are the harness's own credentials (bot and dashboard tokens, device keys, any
env var ending in TOKEN, KEY, SECRET or PASSWORD).

On disk, the host makes `~/.kos`, `~/.kos/locks` and `~/.kos/run` 0700 and
every file in them 0600 at each start. `kos doctor` fails when a credential
file or folder is open to others (the env file, `~/.kos` and its keys, the
vault's folder, a key file an env var names, and a pick's credential
files such as Google's OAuth client and tokens), and warns, by path alone,
when the env file is in a folder a sync client may copy (iCloud Drive, a
cloud storage client, Dropbox, Google Drive, OneDrive, or Desktop and
Documents, which iCloud syncs when asked), and when Claude Code transcripts
from before KOS turned them off are still on disk.

## Behaviour (Settings, Behaviour)

Whether KOS tries to fix a failing job on its own, steps per turn and per
fix attempt, self-prompts per hour, the heartbeat interval (0 is off), and
background memory extraction with its threshold.

## Appearance (Settings, General, Appearance)

Theme: dark, light or system (the default). KOS's own setting,
`appearance.theme` in the workspace (`GET`/`POST /api/settings/theme`, and
`theme` on `/api/status` once chosen): every tab of the dashboard follows a
change made in another, and KOS sends it to every paired device, which draws
it unless the owner set that device's own theme. The browser keeps a copy
for the first paint. Density: compact, standard or comfortable, kept in the
browser, so a phone and a desk can differ.

## The CLI

```
kos start | stop | restart        the host
kos service install|uninstall|status   launchd (macOS)
kos                                attach a REPL
kos once "message"                 one message
kos module install|update|remove|list
kos eval memory [--agent] | dream | observe
kos memory-mcp                     memory as an MCP server (KOS_CALLER_TOKEN=kosc_...)
kos doctor                         preflight, and credential hygiene: modes, env file location, old transcripts
```
