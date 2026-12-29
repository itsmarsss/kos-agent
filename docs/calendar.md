# Calendar

One calendar over everything dated in KOS: KOS's own events, deadlines and
reminders; every connected account's calendar (Google and Microsoft,
personal and work or school, read-only; docs/connections.md); schedules'
runs, to come and past; and tasks with a due date. It is the `calendar` module
(`packages/harness/src/calendar/`), a built-in feature the owner can switch
off in Settings, Extensions, Modules. This page is the contract the dashboard, KOS for
Mac and KOS for iPhone build their calendar from.

Whether the calendar is on is `calendar` (a boolean) on `GET /api/status`,
which the dashboard already polls; while it is off every calendar route
answers `409`. KOS for iPhone and KOS for Mac, which do not read `/api/status`, learn it
from that `409`.

## Sources

| Source | `source` | What | Writable here |
| --- | --- | --- | --- |
| KOS's own calendar | `local` | events, deadlines, reminders the owner or KOS made | yes |
| Google accounts | `google` | each connected Google account's calendars, through that account's own pinned, jailed server, `get_events` only | no |
| Microsoft accounts | `microsoft` | each connected Microsoft account's Outlook calendars, through that account's own pinned, jailed server, the calendar view only | no |
| Schedules | `cron` | each enabled job's upcoming runs, and every run in the runs log with its outcome | no (Schedule page, cron tools) |
| Tasks | `task` | items of every tasks list that have a `due` | no (tasks tools) |

Each source answers a range on its own; one that fails says so in its
status and the rest still answer. KOS's own upkeep jobs (named `kos.*`)
are left out of `cron`.

`google` and `microsoft` are one source per account underneath: each
connected account whose `calendar` capability is on has its own cache,
freshness, refresh and status (`accounts` in the feed), keyed by the
account's id, and carries the owner's label and colour on its items. An
account that is removed, switched off, signed out or has its calendar
switched off keeps nothing in the calendar. No account calendar is
writable, and no account holds a scope that could write.

## Time

- **Instants** are RFC 3339 in UTC, to the second: `2026-12-03T14:00:00Z`.
  One given to KOS (with `Z` or an offset) must fall in the years 1900 to
  2200, as dates must.
  Every item's `start` (and `end` when it has one) is an instant, so any
  client sorts and places items without zone math.
- **The owner's zone** is the profile's (`timezone` in every feed). All-day
  dates and "midnight" are read in it.
- **Wall times** are what an event is kept as: `"YYYY-MM-DDTHH:MM"` on the
  clock of the event's `tz` (an IANA name, the owner's zone by default).
  KOS works the instant out each time it reads, so a weekly 09:00 stays at
  09:00 across a daylight-saving change. A wall time the spring change skips
  (02:30) is read with the offset from before the change (03:30); one the
  autumn change repeats is the first of the two.
- **All-day** items have `date` (the first day) and `endDate` (the day
  after the last), both `"YYYY-MM-DD"`, and `start`/`end` set to midnight
  starting each in the owner's zone. A one-day item has `endDate` the next
  day.
- **Moments** (a deadline or reminder at a time, a task due at a time, a
  run still to come) have `end: null`.
- **Ranges** are half-open `[from, to)`. A span is in a range when it
  overlaps it at all; a moment when its start is in it.

## The item

Every source gives items of one shape (`CalendarItem`, `calendar/types.ts`).

| Field | Type | Present | Meaning |
| --- | --- | --- | --- |
| `id` | string | always | Stable id: `local:evt_<12 hex>`, plus `@YYYY-MM-DD` for one occurrence of a repeating event; `google:<account>/<calendarId>/<eventId>` or `microsoft:<account>/<calendarId>/<eventId>` (opaque); `cron:<jobId>@<instant>` (upcoming), `cron:run/<runId>` (past) or `cron:day/<jobId>@YYYY-MM-DD` (a busy day); `task:<list>/<taskId>` |
| `source` | `"local" \| "google" \| "microsoft" \| "cron" \| "task"` | always | |
| `kind` | `"event" \| "deadline" \| "reminder" \| "run" \| "task"` | always | event: has a span or is all-day; deadline: something due; reminder: KOS posts it to the owner at its time; run: a schedule's run; task: a due task |
| `title` | string | always | One line, at most 300 characters. **Outside text when `trust` is `external`** (see Security) |
| `start` | instant | always | |
| `end` | instant or null | always | null for a moment |
| `allDay` | boolean | always | |
| `date`, `endDate` | `"YYYY-MM-DD"` | all-day only | `endDate` exclusive |
| `trust` | `"owner" \| "external"` | always | whose words the text is |
| `editable` | boolean | always | true for `local` only |
| `location`, `notes` | string | local, when set | |
| `reminders` | number[] | local | minutes before `start` KOS reminds the owner; 0 is at the start |
| `recurrence` | string | local, repeating | the series' rule |
| `eventId` | string | local | the event the item is (or is an occurrence of) |
| `occurrence` | `"YYYY-MM-DD"` | local, repeating | which occurrence |
| `account` | `acc_<10 hex>` | google, microsoft | the connected account it is from (docs/connections.md) |
| `accountLabel`, `color` | string | google, microsoft | the owner's label and colour for that account |
| `calendarId` | string | google, microsoft | Google's `primary` and Microsoft's `default` are the owner's own |
| `link` | https URL | google, microsoft, when the provider gave one | the event on the provider's own page (only `https://www.google.com/calendar/event?eid=...` or an Outlook web address is kept) |
| `meeting` | https URL | google, microsoft, when set | a video link the invite carries: outside text |
| `cancelled` | true | google, microsoft | a cancelled occurrence |
| `jobId` | number | cron | the schedule (`@schedule:<id>` on the dashboard) |
| `runId` | number | cron, past | the run in the runs log |
| `state` | `"scheduled" \| "running" \| "ok" \| "partial" \| "error" \| "skipped" \| "interrupted"` | cron | `scheduled` for one still to come; `skipped` with the error `nothing new` for one its check found nothing for |
| `error` | string | cron, when the run failed | its first line, masked, at most 200 characters |
| `tally` | `{ total, states, nothingNew?, more? }` | cron, a busy day | one schedule's runs on one day, counted: `states` by outcome (`{ "ok": 9, "error": 1, "scheduled": 14 }`); `nothingNew`, how many of the skipped had nothing new; `more` when there were more than KOS counted |
| `nextRun` | instant | cron, a busy day | the first of that day's runs still to come |
| `list`, `taskId`, `done` | string, number, boolean | task | the list's slug, the task's id, whether it is done |
| `blob` | string | cron, local, when it is one's | the blob whose work it is: a schedule's role (`agent`), or the blob's own thread (`agent:<name>`) that last wrote a KOS event. Surfaces draw it as the blob's mention, its face and name, linking to the blob; a schedule titled `blob.<name>` is drawn as the mention alone |
| `project` | string | cron, local, when it is one's | the project's slug: a schedule's project, or a project's thread that last wrote a KOS event; drawn as the project's mention |
| `chat` | string | local, when a chat wrote it | the chat id of the turn that last wrote a KOS event, when it is no blob's or project's thread; drawn as the chat's mention |

The feed orders items by `start`; on the same start all-day items come
first, then by title.

## KOS's own events

Stored in `calendar_events` (KOS's own table, out of `sql`'s reach) and
returned whole by `GET /api/calendar/events/<id>` as `LocalEvent`:

| Field | Type | Meaning |
| --- | --- | --- |
| `id` | `evt_<12 hex>` | |
| `kind` | `"event" \| "deadline" \| "reminder"` | |
| `title` | string | 1 to 200 characters, one line (line breaks and control characters become spaces) |
| `notes` | string or null | at most 2,000 characters; line breaks kept |
| `location` | string or null | at most 200 characters |
| `allDay` | boolean | |
| `start` | `"YYYY-MM-DDTHH:MM"` or `"YYYY-MM-DD"` | wall time in `tz`, or the first day |
| `end` | as `start`, or null | timed: the end wall time; all-day: the day after the last; null for a moment |
| `tz` | IANA zone | |
| `recurrence` | string or null | normalised rule |
| `exdates` | `"YYYY-MM-DD"[]` | occurrences left out or moved out |
| `reminders` | number[] | minutes before the start |
| `trust` | `"owner" \| "external"` | once outside text has written to an event it stays `external` |
| `madeBy` | string | `owner` (a surface), or the chat id of the turn that last wrote it |
| `seriesOf` | `evt_...` or null | the series an occurrence was moved out of |
| `createdAt`, `updatedAt` | instant | |

### Fields when making or changing one

| Field | Make | Change | Notes |
| --- | --- | --- | --- |
| `title` | required | optional | |
| `kind` | default `event` | optional | |
| `start` | timed: required | optional | `"YYYY-MM-DDTHH:MM"` in `tz`, or an instant with an offset (read on `tz`'s clock) |
| `end` | optional | optional, `null` clears | events only; an hour after `start` when left out. Changing only `start` keeps the length |
| `date` | all-day: required | optional | give `start` or `date`, never both; giving one in a change switches between timed and all-day |
| `endDate` | optional | optional | the day after the last; one day when left out; a deadline is one day |
| `tz` | default the owner's | optional | |
| `recurrence` | optional | optional, `null` clears | see below |
| `reminders` | default by kind | optional, `[]` for none | at most 5, each 0 to 40,320 (four weeks). Defaults: a timed event the settings' `defaultReminders` (10), a reminder `[0]`, a deadline and an all-day event none |
| `notes`, `location` | optional | optional, `null` clears | |

A reminder is always timed. Every rule is checked again by KOS whatever
the surface; a refusal says what to fix.

### Repeating

`recurrence` is a subset of RFC 5545 RRULE (the editors' side is under
Editing on a surface, below):

- `FREQ` `DAILY`, `WEEKLY`, `MONTHLY` or `YEARLY` (required);
- `INTERVAL` 1 to 1000;
- `COUNT` 1 to 1000, or `UNTIL=YYYYMMDD` (a real date in 1900 to 2200,
  the last day an occurrence may start on; a time after it is ignored),
  not both;
- `BYDAY`: weekdays `MO`..`SU`; in a `MONTHLY` rule an ordinal may lead
  (`2TU` the second Tuesday, `-1FR` the last Friday);
- `BYMONTHDAY` 1..31 or -31..-1 (from the month's end), `MONTHLY` or
  `YEARLY`, not with `BYDAY`; in a `YEARLY` rule without `BYMONTH` it is
  that day of every month (RFC 5545);
- `BYMONTH` 1..12, `YEARLY`;
- `WKST=MO` only.

Anything else is refused by name. A date a month lacks (the 31st in April,
29 February) is skipped. The event's own start is always the first
occurrence and counts toward `COUNT`; left-out occurrences count too. One
read gives at most 1,000 occurrences of one series.

Occurrences are named by their date, `"YYYY-MM-DD"` (a series has at most
one a day), and the item id carries it: `local:evt_0123456789ab@2026-12-14`.
The date is the only form KOS takes or gives, for `occurrence`, in an id and
in `exdates`; a date and time (`2026-12-14T09:00`) is refused. Keyed by the
date, an occurrence keeps its key when the series' time of day changes.

A change or removal of a repeating event takes a `scope`:

- `"this"`: one occurrence, named by `occurrence` or by the occurrence's
  own id. A change moves it out of the series: the series skips that date
  and a single event, changed, takes its place (its `seriesOf` names the
  series). A removal skips the date.
- `"all"`: the whole series. Removing it removes the events moved out of it.

With no `scope`, an occurrence's id means `"this"` and the event's own id
`"all"`. A single event ignores `scope`.

## The feed: `GET /api/calendar`

Query (all optional):

| Key | Value |
| --- | --- |
| `from` | `"YYYY-MM-DD"` (midnight starting it, owner's zone) or an instant with an offset. Default: midnight today |
| `to` | as `from`, exclusive. Default: `from` plus `days` |
| `days` | 1 to 400, when `to` is not given. Default 7 |
| `sources` | comma-separated `local,google,microsoft,cron,task`. Default all |
| `cached` | `1`: never wait on an account, show its cache as it is |

A range may be at most 400 days. Answer `200`:

```json
{
  "from": "2026-12-03T05:00:00Z",
  "to": "2026-12-10T05:00:00Z",
  "timezone": "America/Toronto",
  "items": [
    { "id": "local:evt_0123456789ab@2026-12-07", "source": "local", "kind": "event", "title": "Standup",
      "start": "2026-12-07T14:00:00Z", "end": "2026-12-07T14:15:00Z", "allDay": false, "trust": "owner",
      "editable": true, "eventId": "evt_0123456789ab", "occurrence": "2026-12-07", "reminders": [10],
      "recurrence": "FREQ=WEEKLY;BYDAY=MO" },
    { "id": "google:acc_3f9a0c12de/primary/7kq1n0", "source": "google", "kind": "event", "title": "Lunch with Sam",
      "start": "2026-12-08T17:00:00Z", "end": "2026-12-08T18:00:00Z", "allDay": false, "trust": "external",
      "editable": false, "account": "acc_3f9a0c12de", "accountLabel": "Personal", "color": "blue",
      "calendarId": "primary", "link": "https://www.google.com/calendar/event?eid=..." },
    { "id": "microsoft:acc_77b2e04a91/default/AAMkAGI2...=", "source": "microsoft", "kind": "event", "title": "Lecture",
      "start": "2026-12-08T19:00:00Z", "end": "2026-12-08T20:30:00Z", "allDay": false, "trust": "external",
      "editable": false, "account": "acc_77b2e04a91", "accountLabel": "School", "color": "green",
      "calendarId": "default", "meeting": "https://teams.microsoft.com/l/meetup-join/..." },
    { "id": "cron:3@2026-12-09T13:00:00Z", "source": "cron", "kind": "run", "title": "Daily digest",
      "start": "2026-12-09T13:00:00Z", "end": null, "allDay": false, "trust": "owner", "editable": false,
      "jobId": 3, "state": "scheduled" }
  ],
  "sources": {
    "local": { "ok": true },
    "google": { "ok": true, "stale": false, "fetchedAt": "2026-12-03T14:58:12Z" },
    "microsoft": { "ok": true, "stale": true, "fetchedAt": null, "error": "Microsoft \"School\"'s server is not running" },
    "cron": { "ok": true },
    "task": { "ok": true }
  },
  "accounts": {
    "acc_3f9a0c12de": { "ok": true, "stale": false, "fetchedAt": "2026-12-03T14:58:12Z", "provider": "google", "label": "Personal", "color": "blue" },
    "acc_77b2e04a91": { "ok": true, "stale": true, "fetchedAt": null, "error": "Microsoft \"School\"'s server is not running", "provider": "microsoft", "label": "School", "color": "green" }
  }
}
```

An account item adds `account` (its id), `accountLabel` and `color` (the
owner's, from Settings > Connections; a kit calendar colour by name) and
`calendarId`. Its id is `<provider>:<account>/<calendar>/<event>`; read
it as opaque. `link` is kept only when it is the provider's own event page
(`https://www.google.com/calendar/event?eid=...`, or an `outlook.live.com`,
`outlook.office.com` or `outlook.office365.com` address); `meeting` only
when https.

`accounts` holds each connected account's own status, with its provider,
label and colour; `sources.google` and `sources.microsoft` sum their
provider's accounts for a reader that knows one source per provider (`ok`
when any answered, `stale` when any is, `fetchedAt` the oldest, the first
`error`; `{ "ok": false, "error": "Google is not connected" }` when none
is). The dashboard, KOS for Mac and KOS for iPhone draw a line per
account from `accounts` (a feed without it, from an older KOS, as one
Google account from `sources.google`), and each account's events in its
colour with its label.

`sources` holds one status per source asked:

| Field | Meaning |
| --- | --- |
| `ok` | it answered; false: `error` says why (`"Google is not connected"`: no account of the provider is connected with its calendar on) |
| `stale` | an account: the items are the cache and it is older than twice the refresh interval, or a refresh failed after it was read (`error` says why, the window's own refresh on its timer included). Show them, marked as possibly out of date, with the reason |
| `fetchedAt` | an account: when the range was last fetched whole (the oldest part), or null when some of it never was |
| `error` | why, in KOS's words (never the server's) |
| `withheld` | the accounts left out on purpose (a chat that may not read them); never set on these routes |
| `truncated` | cron: jobs whose upcoming runs were counted only to 10,000 in the range (a job that fires every minute); the last day counted says `more` |
| `pastTruncated` | cron: more past runs were to be listed one by one than a read lists (2,000 that failed or run, 2,000 of days that are not busy); every run is still counted |

Errors: `400 { "error" }` for a bad range or source; `409` while the
calendar is switched off.

### Each account's cache

Each account keeps its own cache, in the calendar's own tables
(`calendar_account_events`, `calendar_account_spans`, keyed by account id),
out of `sql`'s reach. A window from `pastDays` before today to
`futureDays` after (settings, every account alike) is refreshed every
`refreshMinutes` (default 15; after a failure that account's next try
waits a minute, doubling up to half an hour, and no read is sent to a
server while an earlier one has not answered), and a range outside it is
fetched the first time it is asked for and kept. A read without
`cached=1` fetches what is not fresh, waiting at most 20 s, then answers
with the cache. When an account's provider or server is down its cache is
shown, `stale: true`; the others are not affected. An account switched
off, signed out or waiting to reconnect is not shown, and its cache is
kept for when it is back; removing it or switching its calendar off
empties it, as does changing which of its calendars are read. While the
record of accounts cannot be read nothing is emptied. A provider with no
account connected is left out of `calendar.range` altogether.
A server that is down backs off as any failure does.

Google: at most 2,500 events per calendar per fetch; past that, only up to
the last event read counts as fetched. An answer KOS cannot trust (more
event lines than Google said it returned, which a title with line breaks
makes, or one event id twice) is not kept: the range stays as it was,
`stale` with an `error` saying so, until the invite's title is fixed or it
is declined. Microsoft: Graph answers JSON, times in UTC; each field is
read by name, an event in any other zone or with an id that is not Graph's
is skipped, an id twice is dropped, and at most 1,000 events per calendar
per fetch, past which only up to the last start read counts as fetched.

An older KOS cached its one Google account's events without an account;
the calendar's tables (version 2) keep them under the account that sign-in
became (docs/connections.md), with nothing fetched again.

### Refresh: `POST /api/calendar/refresh`

Body `{}` (the window) or `{ "from", "to" }` (as the feed's). Fetches every
connected account now, without waiting out a failure's backoff; one
account's failure is its own status, never the others'. `200 { "google":
<status>, "microsoft": <status>, "accounts": { "<id>": <status> } }`, as
the feed's (the cache is kept for an account that could not be read).

## An item in full: `GET /api/calendar/items/<id>`

What an item's sheet and hover card show beyond the feed, `200 { "detail" }`:

| Field | For | What |
| --- | --- | --- |
| `schedule` | a run, upcoming, past or a busy day | `{ id, name, schedule, enabled, type, project, blob, about, instructions, nextRun, recent }`: the cron expression, what it does in a line (its prompt's first sentence, at most 140 characters, or the tools its actions call), `instructions` (the whole prompt, at most 4,000 characters, null for an actions job; both key-shaped text masked), when it runs next, and its last five finished runs (`{ runId, state, start, durationMs }`) |
| `run` | a past run | `{ runId, state, start, end, durationMs, error? }`, the error's first four lines masked |
| `task` | a task | `{ list, listName, due, done, createdAt }` |

`404` for a run or task KOS does not have; `{ "detail": {} }` for anything
else (a KOS event is `GET /api/calendar/events/<id>`; an account's event
has nothing more than the feed: it is read without its details).

## A task's due date: `POST /api/calendar/tasks/<list>/<n>/due`

The task `task:<list>/<n>`, by its list's slug and its number as plain path
segments. `{ "due": "YYYY-MM-DD" | "YYYY-MM-DDTHH:MM" }` on the owner's
clock, as `tasks.set_due` takes it: the owner dragging a task on the
calendar. `200 { "item" }`, audited as `calendar.task_due`; `404` for a list
or task KOS does not have, `400` with what to fix (a done task is not
moved).

## KOS's own events

| Route | Body | Answer |
| --- | --- | --- |
| `GET /api/calendar/events/<id>` | | `200 { "event": LocalEvent }`; `404` |
| `POST /api/calendar/events` | the fields to make one | `201 { "item": CalendarItem, "event": LocalEvent }` (`item` is the first occurrence) |
| `POST /api/calendar/events/<id>` | the fields that change, plus `scope`, `occurrence` | `200 { "item", "event" }`: the changed item (for `"this"`, the event moved out) |
| `POST /api/calendar/events/<id>/delete` | `{ "scope"?, "occurrence"? }` | `200 { "removed": "evt_...", "scope": "this" \| "all", "occurrence"? }` |

`<id>` is the event's id or an item's (`local:evt_...@YYYY-MM-DD`, URL
encoded). An account's, schedule's or task's id is refused with `400` and how to
change it instead. `400 { "error" }` for a field that does not fit, `404`
for no such event. Every change from a surface is the owner's (`trust:
owner`, `madeBy: owner`) and is written to the audit log as
`calendar.add`, `calendar.update` or `calendar.remove`.

## Settings: `GET` and `POST /api/calendar/settings`

```json
{
  "google": { "calendars": ["primary"], "refreshMinutes": 15, "pastDays": 7, "futureDays": 60, "reminders": [] },
  "accounts": { "acc_77b2e04a91": { "calendars": ["default", "AAMkAGI2...="] } },
  "defaultReminders": [10],
  "note": true,
  "legacyAccount": "acc_3f9a0c12de"
}
```

`POST` takes any part of it and answers the whole; one field that does not
fit refuses the change (`400`). The `google` block (named before there
were other providers) is every account's: `refreshMinutes` 5 to 1440,
`pastDays` 0 to 90, `futureDays` 1 to 365, and `reminders`, minutes before
each account's event KOS reminds the owner (none by default: the provider
reminds them itself). `accounts`: each account's calendar ids, 1 to 10
(Google's `primary` and Microsoft's `default` are the owner's own; others
come from `connections.calendars`); `null` for an account goes back to its
own. An account without an entry reads its own calendar, except the
account an older KOS's single Google sign-in became, which reads
`google.calendars` until it has an entry. Whether an account's calendar
is read at all is its `calendar` capability (docs/connections.md).
`legacyAccount` (answered, never taken) names that account, or is `null`
when there is none, so a surface shows each account's calendars without
guessing.
`defaultReminders`: for a timed KOS event made without `reminders`. `note`:
whether KOS is told the owner's schedule each turn.

## Reminders

KOS posts a reminder to the owner alone (their DM on Discord, or wherever
the owner's messages go), from a fixed template no model writes:

```
Reminder: “Dentist” at 15:00
Deadline: “Taxes” today, all day
Reminder: “Board sync” at 15:00 (Google Calendar)
Reminder: “Lecture” at 15:00 (Outlook calendar)
```

Reminders due together go as one post, one line each, at most 10 lines
and then `and N more`. A title is put on
one line, cut to 120 characters and escaped as a job's fixed post is
(`cron/posttemplate.ts`): no ping, link, markup or invite card. An
account's event, or one written after reading outside text, says so in brackets,
and its post draws no link previews. A reminder goes out at its time or up
to 5 minutes after; one missed by more (KOS was off) is dropped, never
sent late, and none is sent for an event already under way (except one at
the start). Each is sent at most once: it is marked before it is sent,
and given back only when the owner's surface is known to be down, to be
tried again within those 5 minutes. With no messaging surface at all it is
left in the owner's main chat on the dashboard, and there an outside
text's title is not shown ("Reminder: an event on Google Calendar at
15:00 (its title is shown in the calendar)"). Reminders go to the owner's
own DM whatever else is running, never into a press being answered or a
chat's place. Nothing is posted while the kill switch is on or the
calendar is off, and nothing else is posted: no receipt for a reminder set.

## KOS and the calendar

### Tools

| Tool | Does | Risk |
| --- | --- | --- |
| `calendar.range` | the feed over a range (`from`, `to`, `days`, `sources`), as lines, each account's event marked with its provider and label | safe; a private read; account events' and other outside text fenced under the accounts it came from, and the turn tainted by them (`doc`, `Google Personal, Microsoft School`); runs' errors fenced |
| `calendar.add` | makes a KOS event, deadline or reminder | safe, but asks when a turn that read outside text makes it repeat with reminders |
| `calendar.update` | changes or moves one (`id`, `scope`, `occurrence`, fields) | safe, but asks when a turn that read outside text changes an event the owner made, or makes one repeat with reminders |
| `calendar.remove` | removes one, an occurrence or a series | asks (a delete); Auto or the owner's Always may cover it, never a burst or a job's consent |
| `tasks.add` (`due`), `tasks.set_due` | a task's due date or time | safe |

A chat sees the tasks lists and schedules the tasks and cron fences give
it: KOS at the root, its schedules and Maintenance all of them; a project's
chats and orchestrator their project's; a blob its own schedule. The
routes, which are the owner's, see all. `sql` reading the calendar's own
tables (Maintenance) taints the turn as `calendar.range` does.

In a turn that read outside text, no saved yes covers a calendar change
that asks. What such a turn writes is kept as `external`. Each tool
family's changes are journaled for Undo a turn.

### What each turn is told

The owner's turns get a short `## Schedule` beside the clock, on both
engines (the API loop's message and the SDK engine's prompt), never in the
system prompt: today's items not yet over (at most 12) and the next five
in the week after, with the ids KOS acts on, from the cache alone (a turn
never waits on an account), and a line for each account shown stale.
Schedules' runs and done tasks are left out.

Text someone else wrote is never in it. An account's event (`an event on
Google "Personal" (title not shown)`), an event written
after reading outside text, and a task in a list a guest or such a turn
wrote are shown by their time and where they are from, `(title not
shown)`. Fencing their titles instead would put outside text in every
turn, so every turn would have to be tainted, and the owner's every turn
would lose Auto and saved yeses whenever an invite was on the calendar.
`calendar.range` reads the titles when the owner asks, fenced and tainting
as any account read.

### Where

The calendar goes where the owner's accounts go. Its tools and the note
are withheld wherever the answer is not the owner's alone (a guest's turn,
a place others read, a turn carrying a room's talk), as the `connections`
tools are. Account events in the note and in `calendar.range` follow the
`connections` tools' own gate (`connections.calendars`): KOS at the root
and the owner's own chats read them; a project's own orchestrator, whose
scope has no `connections`, gets the calendar without them (the note says
so); a chat scoped away from the calendar gets neither.

## Drawing runs

A schedule that runs every hour would be most of what the calendar holds.

- **KOS folds a busy day.** A schedule with more than 3 runs on one of the
  owner's days is sent as one all-day item for that day
  (`cron:day/<jobId>@<date>`), its runs counted in `tally` rather than
  listed (the runs log answers the counts; no run is read to count it), so
  the counts are true however many there are. Whole days are counted
  whatever hour a read starts at, so Home and the page fold the same day the
  same way, with the same id. A run of that day
  that failed, partly failed, was cut off or is running is still sent on
  its own too. Clients say it in words ("24 runs: 1 failed, 9 done, 14 to
  come"); where KOS counted only so far, the day says "520+ runs" and
  nothing else does: no banner.
- **Clients leave quiet runs out.** A past run that went well (`ok`,
  `skipped`) is left out; on the dashboard, Done runs beside the sources
  shows them again. One that failed, one running and one still to come
  are always shown (`shared/src/calendar/runs.ts`, `CalendarRuns` in
  DeviceCore).
- On a day's hours a run is a mark at the time it ran, a line tall,
  whatever it took, and a span shorter than the clock reads is one time.
- Home leaves runs out, as the note KOS is told each turn does.
- **Whose work it is.** An item with a `blob` shows the blob's mention
  (its face and name, as a message's `@blob:` does) before its title on
  every block, chip, row and Home's band, and a schedule titled
  `blob.<name>` shows the mention alone. Its sheet and card name the blob,
  the project and the chat as mentions that lead to them; a block, which
  is itself a control, holds the mention as no link. KOS for Mac and KOS
  for iPhone say the blob's name with its face on the item and in its card.

## Editing on a surface

What the dashboard, KOS for Mac and KOS for iPhone do with the routes above,
the same on each:

- **Repeats** are asked as Google Calendar asks: presets read from the
  event's first day (Daily, Weekly on Thursday, Monthly on the first
  Thursday or the last, Monthly on day 3, Annually on December 3, Every
  weekday), or Custom: every N days, weeks, months or years, which
  weekdays, a month's day or its nth (or last) weekday, and an end (never,
  on a day, after N times). Only the subset above is written, in KOS's own
  order (FREQ, INTERVAL, COUNT, UNTIL, BYDAY, BYMONTHDAY, BYMONTH), so a
  rule opened and saved untouched is the same text. A rule the editor
  cannot show is said in words and kept until the owner replaces it. A new
  rule is the whole series'. A first day moved keeps the rule repeating: a
  preset the new day does not offer becomes the one it does (the first
  Thursday moved onto the month's last week is the last Thursday), and
  Custom's month day, nth weekday and date follow the new day. Every surface says a rule in the same words
  ("Every 2 weeks on Mon, Wed until Mar 1, 2027"): `ui/src/calendar/repeat.ts`
  and DeviceCore's `CalendarRepeat.swift`, both tested against
  `ui/src/calendar/repeat.vectors.json`.
- **A drag asks first.** Moving or growing a KOS event, or moving a task's
  due, ends in a dialog that says what moves, from and to; Enter moves,
  Escape puts it back. A repeating event's this one or all of them is asked
  in the same dialog; all of them moved by days moves the weekdays, month
  days and date the rule names with it, and where the rule cannot say the
  move (a month's nth weekday by other than whole weeks, its last day) only
  this one is offered. Enter on a focused button is that button's. An
  account's events and schedules' runs are not dragged.
- **A new event** is swept down empty time (quarter hours), or pressed for
  an hour from the half hour; on the month, a day pressed or days swept
  make an all-day one. Its title is asked beside its block; Enter makes a
  KOS event with the default reminder, More options opens the whole form.
- **An item in full**: on the dashboard a press opens its sheet, and a
  resting pointer or keyboard focus shows a card of the same facts (`GET
  /api/calendar/items/<id>`), outside text as plain text. The card sits
  beside the item, never over it or the days and hours around it above:
  right of it, else left, else below or above, inside the window and the
  box the item scrolls in, its arrow on the item. KOS for Mac's
  pointer shows the item's own words from the feed (`CalendarWords.card`);
  the apps do not ask for an item's detail.

## Security for clients

- Render every `title`, `location`, `notes` and `meeting` as plain text,
  never as HTML or markdown. Treat `trust: "external"` text as someone
  else's words: an invite's author is anyone. Say why in plain words,
  true of the owner's own entries too: an account's event's is "from
  Google Calendar, may be someone else's invite" (or "from Outlook
  calendar"), a task's "written by a guest" (a guest wrote to its list), a
  KOS event's "written after reading outside text" (a turn that read a
  page or a mail wrote it), never only "someone else's words".
- Open `link` and `meeting` only on the owner's press; `meeting` is the
  invite author's choice of address.
- Nothing on these routes writes to a connected account.

## On a phone and a Mac

KOS for iPhone and KOS for Mac reach these routes through their line's
dashboard relay ([computer.md](computer.md)): the feed, the settings and an
event are reads; refresh, make, change, remove and a task's due are actions
with exactly the fields above (`text?` fields at most 2,000 characters or null,
`reminders` at most five whole numbers). Settings are changed on the
dashboard. A Mac's line reaches the calendar's routes and nothing else of
the dashboard; KOS for Chrome's reaches the feed alone, to read, and is
given what its side panel draws: title, time, place, account and how a run
went, at most 60 days at once. Twelve asks a minute read the accounts; past
them it is answered from what KOS last had of them. Each account says how it
stands without why: `stale`, `signIn`, and `fetchedAt` null where KOS never
read those days, which the panel then does not call empty. It asks again by
itself, after 20 s and then twice as long each time.

KOS for Mac's window goes down to 440 by 480, and opens within its screen.
Its bar is one row where the views and New fit beside the title, else two
(the title and New over the rest), else three. Under 640 a week is three
days from the one it is on, as on the dashboard, and a month's days hold
dots. Under 900 an item or the editor opens over the days, not beside them,
and under 640 it fills the window, the days under it out of VoiceOver's and
the keyboard's reach. What is being written stays through any resize.
A scrolled grid's bar lies over it (`OverlayScroll`), so its columns keep
under their headings where macOS always shows its own.
