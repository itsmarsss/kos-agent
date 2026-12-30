# Connections

The owner's outside accounts: several Google and Microsoft accounts,
personal and work or school, each read-only. This page is the contract
Settings > Connections, `kos connections` and KOS's own tools build on
(`packages/harness/src/connections/`); keep the two in step.

Each account is a record of its own, with its own MCP server, its own
tokens and its own calendar source. KOS is the MCP client of each server
and re-exposes a few reads as its own `connections.*` tools; no server's
own tool is ever offered to the model (KOS.md, the external-service
boundary). Nothing here writes to an account, and no account holds a scope
that could.

## Providers

| Provider | Server | Reads | Sign-in |
| --- | --- | --- | --- |
| `google` | `workspace-mcp==2.7.0` (uvx, dependencies frozen to 2026-11-25), `--single-user`, `--permissions gmail:readonly calendar:readonly drive:readonly docs:readonly` | Gmail, Google Calendar, Drive and Docs | the owner's Google OAuth client; Google's consent page, back to `http://localhost:4327/oauth2callback` |
| `microsoft` | `@softeria/ms-365-mcp-server@0.190.5` (npm, `--ignore-scripts`, no optional dependencies, nothing published after 2026-11-24; run only when npm's record of the install names the pinned tarball, `sha512-HQSxLcTH…CTA==`), `--read-only`, `--allowed-scopes "User.Read Mail.Read Calendars.Read Files.Read"`, `--enabled-tools` anchored to 18 read tools, `--expected-username <address>` | Outlook mail, Outlook calendars and OneDrive | the owner's Azure app registration (public client, no secret); Microsoft's device login |

Scopes an account may hold, and nothing else:

- Google: `gmail.readonly`, `calendar.readonly`, `drive.readonly`,
  `documents.readonly` (under `https://www.googleapis.com/auth/`), and
  `userinfo.email`, `userinfo.profile`, `openid`.
- Microsoft: `User.Read`, `Mail.Read`, `Calendars.Read`, `Files.Read`, and
  `openid`, `profile`, `offline_access`, `email` (MSAL adds them).

An account whose sign-in holds any other scope is not run; a sign-in that
grants one is revoked (where the provider can) and deleted.

## Where things are

- `~/.kos/connections/<id>/` (or `KOS_CONNECTIONS_DIR`): one folder per
  account, its server's alone: `credentials` (tokens), `home` (its HOME,
  uv cache or npm install), `logs`, `attachments`, `tmp`. 0700, files 0600.
- `~/.kos/connections.json`: the record of every account (below). Never a
  token. Outside every server's reach.
- The vault: Google's OAuth client (`use.harness: google`) and the
  Microsoft app registration's client id (`use.harness: microsoft`).

Each server runs in KOS's jail (docs/security.md, Connected accounts): the
network open but KOS's own ports, writes only inside its own folder, every
other account's folder, the record, the vault and the rest of `~/.kos`
unreadable. In the container Landlock does this, all but the ports; a kernel
without it leaves the server to the container, and the card says so. On a Mac
and in the container a server that cannot be jailed does not start. A
server not installed in its account's folder (Google's uv environment,
Microsoft's npm install) is not started: it is installed first, and an
install that fails (the network down at a first start) is tried again on
its own after a minute, the wait doubling to half an hour. Where there is
no jail for the install (a Linux without bubblewrap) nothing is installed
or started, and the account says why. Servers
start when the vault opens (and on any change below) and stop when it
locks, the account is switched off, signed out, removed, or has every
capability off.

## An account

`GET /api/connections` lists each as:

| Field | Type | Meaning |
| --- | --- | --- |
| `id` | `acc_<10 hex>` | what every route, tool and calendar row keys on |
| `provider` | `"google" \| "microsoft"` | |
| `kind` | `"personal" \| "work" \| null` | Microsoft: chosen when added, then read from the tenant the token was issued in; Google: from the address (`gmail.com` is personal, any other domain work or school). Null before the first sign-in |
| `address` | string or null | the address it signed in as, pinned at the first sign-in; null before |
| `label` | string | the owner's name for it, one line, 1 to 40 characters |
| `color` | `blue \| green \| orange \| purple \| red \| teal \| yellow \| gray` | the kit's calendar colours by name; its events are drawn in it |
| `capabilities` | `{ mail, calendar, files }` booleans | what KOS reads of it; all on when added |
| `primary` | boolean | the account a tool reads when none is named; exactly one when any account exists |
| `status` | below | |
| `scopes` | string[] | what its sign-in granted; `[]` before |
| `signInUrl` | https URL | while signing in, once the server gave it: Google's consent page, or Microsoft's device-login page |
| `signInCode` | string | Microsoft: the code the owner types at `signInUrl` |
| `adminConsentUrl` | https URL | `needs_admin`: the address the owner forwards to the organization's admin |
| `error` | string | why it is not connected, or why its last sign-in failed, in KOS's words |
| `server` | `{ connected, error? }` or null | its server as the MCP module sees it; null when it is not meant to run |
| `jail` | `"kos" \| "container" \| "none" \| null` | what holds its server; null before it first starts |
| `jailProblem` | string | why its server is not jailed, or would not start |
| `createdAt`, `connectedAt` | RFC 3339, or null | when added; when its first sign-in worked |

### Status

| `status` | Means | The owner |
| --- | --- | --- |
| `connected` | signed in as its pinned address, read-only, on | nothing; `server` says whether its server is up yet |
| `signing_in` | a sign-in waits in the browser | opens `signInUrl` (and types `signInCode`) |
| `needs_reconnect` | not signed in yet, signed out, the sign-in lapsed or was refused, or it holds more than read-only; `error` says which | reconnects; for a Microsoft account holding more than read-only, first removes those permissions from the app registration (Microsoft grants everything consented for the app) or has the tenant's consent narrowed |
| `needs_admin` | a work or school tenant must approve KOS first | forwards `adminConsentUrl` to the tenant's admin, then reconnects |
| `off` | switched off by the owner; its sign-in kept, its server stopped | switches it on |

An account that was connected and stands as `needs_reconnect` or
`needs_admin` for five seconds is told to the owner, whichever provider's
it is (`connections/news.ts`): once each time, kept across restarts, and
silently when it works again. One that failed in a sign-in the owner was at
is not. KOS asks nothing of an account for this; it hears of a stop from
the account's own reads.

## Routes

Behind the dashboard's token, write key and cross-site check as every
route. Every change is in the audit log as `connections.<what>`. Every
answer is `200` with the whole view (`GET`'s body) unless said otherwise;
`400 { "error" }` says what to fix; `404 { "error" }` for an account KOS
does not have.

### `GET /api/connections`

```json
{
  "accounts": [AccountView, ...],
  "primary": "acc_3f9a0c12de",
  "clients": { "google": { "id": "123-abc.apps.googleusercontent.com" }, "microsoft": { "problem": "the Microsoft app registration is not added yet" } },
  "redirectUris": { "google": "http://localhost:4327/oauth2callback", "microsoft": "https://login.microsoftonline.com/common/oauth2/nativeclient" },
  "problem": "…/connections.json cannot be read (…); accounts are shown from …/connections.json.bak, and nothing is saved until the file is fixed or moved aside"
}
```

`clients` names each app registration by its public id, or why it cannot
be read (none added, the vault locked or missing). Never a secret.

`problem` is there only while the record of accounts cannot be read (cut
short, not a record, a folder in its place, or gone while its backup is
there). The accounts are then shown from `connections.json.bak`, written
whole with the record on every save; every change answers `400` with the
same words, and no account's tokens, folder or cached calendar is
deleted, until the owner fixes the file or moves it aside (copying the
backup over it restores it).

### `POST /api/connections/clients/google`

`{ "json": "<the file Google Cloud downloaded, as text>" }` (or `{ "client":
<parsed> }`): a Desktop app client, or a Web one listing
`redirectUris.google`. Kept in the vault; replaces the one before.

### `POST /api/connections/clients/microsoft`

`{ "clientId": "<Application (client) ID>" }`: a GUID. Kept in the vault.

### `POST /api/connections/accounts`

Add an account and start its sign-in:

```json
{ "provider": "microsoft", "kind": "work", "label": "School", "color": "green", "capabilities": { "files": false } }
```

`kind` is required for Microsoft (`personal` signs in at the consumers
authority, `work` at organizations: a personal account's refresh token got
through `/common` does not refresh) and ignored for Google. `label`
defaults to the provider's name (numbered for a second), `color` to one no
account uses. Answers `{ "account": AccountView, ...view }` with
`status: "signing_in"`, once the sign-in has begun: the server can take
minutes to install the first time, so `signInUrl` (and `signInCode`)
arrive later on `GET`. Poll `GET` (every 2 s is plenty) until `status`
leaves `signing_in`. `400` without the provider's app registration, a
Microsoft account without `kind`, or while another Google sign-in waits
(they share the callback port).

How the account is identified: the sign-in writes its token into the
account's own folder, and KOS reads who signed in from it. The first
sign-in pins that address, kind and (Microsoft) tenant, and makes the
account primary if none is. A sign-in is refused, its tokens deleted (never
revoked, since the grant may be another account's) and `error` set when it
is an address another account of the provider already has, or, after the
first, any address but the pinned one. One that grants more than
read-only is revoked and deleted. A sign-in not finished in 15 minutes
ends saying so.

### `POST /api/connections/accounts/<id>`

Any of `{ "label", "color", "capabilities": { "mail"?, "calendar"?, "files"? }, "on" }`.
`400` for nothing to change or a field that does not fit. Switching a
capability off stops reading it at once (the calendar drops the account's
cached events); every capability off, or `on: false`, stops its server.

### `POST /api/connections/accounts/<id>/signin`

Reconnect: a new sign-in for the account, as adding starts one (its server
is down meanwhile). A sign-in that holds more than read-only is revoked
first, so Google cannot hand an earlier write grant back. `400` while one
waits.

### `POST /api/connections/accounts/<id>/signin/return`

`{ "url": "<the address Google's page was sent back to>" }`: finishes a
waiting Google sign-in where the browser could not reach its callback (see
Google on a remote host). `400` unless it is
`http://localhost:<port>/oauth2callback` (or `127.0.0.1`) carrying only
Google's parameters (`code`, `state`, `scope`, `authuser`, `prompt`,
`iss`, `hd`), each once, with a code and the waiting sign-in's own state;
nothing is sent then and the sign-in still waits. A good one is delivered
once to the sign-in's server on 127.0.0.1, and the sign-in then lands as
any other (poll `GET`). `400` for a second paste, a Microsoft account, or
no sign-in waiting; one the server refuses (an expired or used code) ends
the sign-in, which is started again, unless the sign-in landed anyway. The audit log records the account and
the outcome, never the address.

### `POST /api/connections/accounts/<id>/signin/cancel`

`{ "cancelled": boolean, ...view }`.

### `POST /api/connections/accounts/<id>/primary`

The account tools read when none is named.

### `POST /api/connections/accounts/<id>/remove`

Stops its server, revokes every sign-in in its folder where the provider
can, and deletes the folder (tokens, install, logs, downloads) and its
cached calendar. The primary passes to the next account.
`{ "removed": { "id", "accounts": [addresses], "revoked": true | false | null }, ...view }`:
`false` when Google did not confirm the revoke (the tokens are deleted
anyway; the owner can remove KOS at myaccount.google.com/permissions);
`null` for Microsoft, which has no revoke a public client can call (the
owner removes KOS at account.microsoft.com/privacy/app-access, or
myapps.microsoft.com for a work or school account).

## Google on a remote host

Google sends the browser back to `http://localhost:<port>/oauth2callback`
(4327 unless `KOS_GOOGLE_PORT`), served by the sign-in's own workspace-mcp,
bound to 127.0.0.1 where KOS runs. When KOS runs on another machine (a VM
or a container reached over Tailscale) and the owner signs in from the
dashboard on their own computer, that address is their computer, and the
page fails to load. The sign-in is not lost: the address holds what KOS
needs.

1. Settings > Connections > Reconnect (or Add account), and sign in on
   Google's page as usual.
2. When the page after signing in fails to load, copy its whole address
   from the browser's address bar.
3. Paste it into the account's card on Settings > Connections ("If the
   page after signing in fails to load...") and press Finish sign-in;
   never paste it in a chat, where the model would read the code. KOS
   checks it against the waiting sign-in and delivers it to its server
   itself; the card turns Connected and names the address that signed in.
   Check it is the account you meant.

The field is open on a dashboard reached by any name but `localhost` or
`127.0.0.1`, and folded under "The page after signing in did not load?"
on the machine KOS runs on. The code in the address is good for minutes
and once: paste it straight away, and start the sign-in again if it was
refused. Only the owner's dashboard sends it, and KOS never shows it or
writes it down (docs/security.md, Connected accounts).

### Fewer sign-ins: out of Testing

A Google app in Testing signs every account out after 7 days. Publishing
the app (OAuth consent screen > Publish app, "In production") ends that:
refresh tokens then last until revoked or unused for six months. Gmail
and Drive read scopes are restricted, though, and Docs and Calendar
sensitive: a published app asking for them must pass Google's
verification (a privacy policy, a demo video and, for restricted scopes,
a yearly third-party security assessment) before anyone but its own
Workspace domain can sign in without the "Google hasn't verified this
app" warning, and an unverified one is capped at 100 users. For an app
only its owner uses, publishing without verification works: each sign-in
shows the unverified warning (Advanced > Go to the app) and the 7-day
limit no longer applies. A school Workspace may still block an
unverified app. KOS asks for nothing more either way.

## Admin approval

A work or school tenant may let only its admin approve an app's access to
mail, calendars and files. Microsoft then refuses the sign-in (AADSTS65001,
90094, 90095 or 90008) and the account goes to `needs_admin` with
`adminConsentUrl`:

```
https://login.microsoftonline.com/<tenant or organizations>/v2.0/adminconsent?client_id=<id>&scope=https://graph.microsoft.com/User.Read https://graph.microsoft.com/Mail.Read https://graph.microsoft.com/Calendars.Read https://graph.microsoft.com/Files.Read&redirect_uri=https://login.microsoftonline.com/common/oauth2/nativeclient
```

The owner forwards it to the admin; once approved, they reconnect. KOS
never asks for more than the four read scopes, admin-approved or not. The
address is built afresh from the vault's client id each time it is shown,
never kept; the dashboard and `kos connections` show it only when it names
this app's client id, exactly the four scopes and the native-client return
address.

## KOS's tools

| Tool | Reads |
| --- | --- |
| `connections.accounts` | each account: label, provider, address, kind, status, capabilities, primary, id |
| `connections.mail_search` | `{ account?, query?, max? }`: messages newest first (id, date, sender, subject, preview) |
| `connections.mail_read` | `{ account?, id }`: one message in full |
| `connections.calendars` | `{ account? }`: its calendars (ids and names); events are `calendar.range`'s (docs/calendar.md) |
| `connections.files_search` | `{ account?, query, max? }`: files (id, name, modified) |
| `connections.file_read` | `{ account?, id }`: a text file or Doc's contents |

`account` is a label, an address or an id; the primary when left out; an
ambiguous or unknown name is refused, naming the accounts. A capability
switched off or an account not connected is refused in KOS's words. An
account's server that is starting, or down, is started and waited for, up to
a minute or until Stop, one start for every call that asks; the account is then
looked at again (switched off or signed out meanwhile, it is not read), and
only then is the call sent, once. One that does not start is said with its
account and what KOS saw (it stopped, with its code; no answer; not in time),
any other reason, which may be the server's own words, being in Settings
alone; asked for again within 15 seconds, it is not started again. A locked
vault is said at once. Every answer opens with KOS's line naming the account and its
service, then the provider's text fenced as outside text; the turn is
tainted (mail by its sender, the rest by provider and label). All are safe
private reads, run only where the owner alone reads the answer (the root
and the owner's own chats; withheld where others read or a room's talk
rides in; refused for a guest's work). Each turn there gets a
`## Connections` note: one line per account, how it stands, from KOS's own
state.

## From an older KOS

An older KOS had one Google account, in `~/.kos/google` with its switches
beside it. At the first start of this one, a folder holding the owner's
pinned address signed in is moved whole to the first account's folder (no
sign-in again), its on switch carried over, made primary; its cached
calendar events become that account's (reminders already sent stay sent),
and the calendar settings' `google.calendars` stays its list of
calendars. uv's environments in the folder name where it was, so they are
deleted and rebuilt in the background before its server starts.

The move cannot strand the sign-in. The record is written first with the
move pending, then the folder is moved, then the record finalised; a step
that fails undoes the ones before it and the next start tries again. A
start that finds a move pending finishes it if the folder moved and takes
it back if it did not; one that finds an account folder holding the
pinned address with no account in the record adopts it. Nothing moves
while the record cannot be read.

Google's write modes are gone: a sign-in that held write scopes reads
`needs_reconnect` (its cached calendar kept) until reconnected, which
revokes the old grant first. `/api/google` and `kos google` are replaced by these
routes and `kos connections`.

## `kos connections`

```
kos connections [list]
kos connections client google <client_secret.json> | client microsoft <application-client-id>
kos connections add google [label] | add microsoft personal|work [label]
kos connections reconnect|cancel|on|off|primary|remove <account>
kos connections rename <account> <label> | color <account> <colour>
```

Through the running host. Only Google's own consent page or Microsoft's
device-login page is shown or opened.

## Setting up

### Google

One OAuth client serves every Google account.

1. In Google Cloud (console.cloud.google.com), make a project, enable the
   Gmail, Google Calendar, Google Drive and Google Docs APIs.
2. OAuth consent screen: External, in Testing. Add every Google address
   you will connect (personal and school) as a test user. Scopes: the four
   read-only scopes above. In Testing, Google signs an account out after 7
   days; reconnect it then, or see Fewer sign-ins: out of Testing. A school Google Workspace may block apps its
   admin has not allowed: the sign-in then shows Google's refusal and never
   finishes.
3. Credentials: Create OAuth client ID, Desktop app. Download its JSON.
4. Settings > Connections > App setup > Google app: paste the file (or `kos
   connections client google <file>`), then delete the file.

### Microsoft (Azure)

One app registration serves personal and every work or school account.

1. Sign in to portal.azure.com (any Microsoft account; a personal one gets
   a Default Directory). Open Microsoft Entra ID > App registrations > New
   registration.
2. Name: KOS. Supported account types: **Accounts in any organizational
   directory (any Microsoft Entra ID tenant, multitenant) and personal
   Microsoft accounts**.
3. Redirect URI: platform **Public client/native (mobile & desktop)**,
   `https://login.microsoftonline.com/common/oauth2/nativeclient` (where a
   tenant's admin lands after approving). Register.
4. Authentication: **Allow public client flows: Yes** (KOS signs in by
   device code). Save. Add no client secret or certificate: KOS is a
   public client and keeps none.
5. API permissions > Add a permission > Microsoft Graph > Delegated:
   `User.Read`, `Mail.Read`, `Calendars.Read`, `Files.Read`,
   `offline_access` (and `openid`, `profile`). Remove anything else,
   `Mail.Send` and every `ReadWrite` above all. Do not add Application
   permissions.
6. Overview: copy the **Application (client) ID**. Settings > Connections
   > App setup > Microsoft app: paste it (or `kos connections client microsoft <id>`).
7. Add each account as personal or work or school. A school whose admin
   must approve apps lands in "needs admin approval": forward the address
   shown to the admin, then reconnect.
