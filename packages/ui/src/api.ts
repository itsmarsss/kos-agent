/** Typed client for the KOS dashboard API. */

import type { HeardMark } from "@kos/kit";
import { KOS_HEADER } from "@kos/shared";
import type { AskBar, AskSecret, AskTargets, BrowsingGrant, CallOutcome, ChatMode, ClaudeCodeStatus, ChatSetBy, ChatSettings, ChatSettingsChange, ChatSettingsRefusal, DrawnTheme, EngineChoice, HadMessage, ModelPick, ExportFormat, HtmlPage, NameProblem, OfficeView, OwnerLine, PartAnchor, SearchKind, SearchResults, ThemeMode as Theme, UndoChoice, UndoOutcome, UndoSheet, UndoTurn } from "@kos/shared";
import type { AccountColor, AccountProvider, CalendarAccountStatus, CalendarFeed, CalendarItem, CalendarRunState, CalendarSource } from "@kos/shared/calendar";

import { missed, reached, StalePage, Unreached, wentStale } from "./reach.js";
import { changed, dropAll, SHARE_MS } from "./resource.js";

/** Whether a restart is wanted, and what it is waiting on. */
export interface RestartState {
  /** Something would start the host again; without it a restart is a stop. */
  supported: boolean;
  pending: boolean;
  since?: number;
  /** What is keeping it: chats mid-turn, coding agents running. */
  busy: string[];
}

/** The commit KOS was built from (docs/configuration.md, Version). */
export interface KosVersion {
  sha: string;
  short: string;
  /** The commit's date, ISO 8601. */
  date: string | null;
  branch: string | null;
  /** https://github.com/<owner>/<repo>, for links to a commit and a comparison. */
  repo: string | null;
}

/** What the VM's updater last wrote (docs/vm.md, Updates); times in ms. */
export interface UpdateStatus {
  tick: number;
  enabled: boolean;
  hour: number;
  tz: string;
  branch: string | null;
  problem: string | null;
  state: "idle" | "waiting" | "building" | "starting";
  detail: string | null;
  checkedAt: number | null;
  requested: number | null;
  /** Why its last look at origin saw nothing. */
  checkProblem: string | null;
  /** `held`: files in it the updater never takes unattended. */
  available: { sha: string; count: number | null; ci: "success" | "pending" | "failure" | "full-failure" | "none" | "unreachable"; held: string[] } | null;
  last: { result: "updated" | "built" | "refused" | "failed" | "skipped" | "held"; from: string | null; to: string | null; started: number | null; finished: number | null; error: string | null } | null;
}

/** Settings, System's updates: the version, the host's updater and the nightly setting. */
export interface UpdateView {
  version: KosVersion | null;
  /** The VM's updater is installed: it has written a status. */
  installed: boolean;
  /** It ticked lately. */
  running: boolean;
  status: UpdateStatus | null;
  config: { enabled: boolean; hour: number };
  /** An Update now or a Check now the host has not taken yet. */
  requested: number | null;
  available: { sha: string; count: number | null; held: string[] } | null;
}

/** Where KOS runs, so a setting can say it means nothing here (a Mac-host row on a VM) or that the VM sets it. */
export interface HostFacts {
  /** In the container: a VM, where the compose file decides the network. */
  contained: boolean;
  platform: string;
  finder: boolean;
  imessage: boolean;
  /** How far a command is held in the container; absent outside it and from an older host. */
  commands?: { holds: "all" | "part" | "none" | "refused"; detail?: string; refused?: { name: string; why: string }[] };
}

export interface Status {
  /** Which KOS this is, whatever address it is at; absent from an older host. */
  id?: string;
  halted: boolean;
  /** Where KOS runs; absent from an older host. */
  host?: HostFacts;
  /** What the owner set about KOS's face; empty means the name's. */
  face?: FaceLook;
  /** The dashboard's theme as kept in the workspace; absent before the owner chose one. */
  theme?: Theme;
  /** The palette a dashboard last reported drawing the theme in; absent before one has. */
  drawn?: DrawnTheme;
  /** KOS works a device of the owner's, or did a moment ago. */
  overWork?: true;
  queueDepth: number;
  crons: number;
  pendingApprovals: number;
  projects?: number;
  pages?: number;
  discord?: boolean;
  /** Whether an outside service can start a job through /api/hooks. */
  hooks?: boolean;
  pid?: number;
  workspace?: string;
  orchestratorId?: string;
  /** Jobs failing right now, so the header can stop claiming all is well. */
  unhealthy?: number;
  /** A restart asked for from Settings, waiting for the host to go idle. */
  restart?: RestartState;
  /** Whether the calendar module is on; absent from a KOS without one. */
  calendar?: boolean;
  /** Whether the host is a Mac, whose Finder can show a workspace file (Show in Finder); absent from an older host. */
  finder?: boolean;
  /** iMessage, when a thread is configured: watching, or why not. */
  imessage?: { state: "watching" | "skipped" | "failed"; detail?: string };
  /** The chat engine answering chats instead of the routes (Claude Code), by name; absent on the API loop. */
  engine?: string;
  /** Which Claude Code the chat engine and builds run, its version, and why not when it cannot run; absent from an older host. */
  claudeCode?: ClaudeCodeStatus;
  /** launchd no longer starts KOS at login; the command that turns it back on. */
  serviceTurnedOff?: string;
  /** The commit KOS runs, and a newer one whose checks passed when the VM's updater saw one; absent when unknown. */
  version?: KosVersion & { available?: { sha: string; count: number | null; held: string[] } };
  /** Which model answers each task class, when the router can say. */
  routes?: Record<
    string,
    { provider: string; model: string; effort?: string; maxTokens?: number }
  > | null;
}

/** A file the owner attached, as bytes the model can be shown. */
export interface Attachment {
  name: string;
  mediaType: string;
  data: string;
}

export interface TaskModelSetting {
  /** anthropic, openai, or custom (the owner's own endpoint). */
  provider?: string;
  model?: string;
  effort?: string;
  maxTokens?: number;
}

/** Model choices per task class, as edited in Settings. */
export type ModelSettings = Partial<Record<"reasoning" | "cheap" | "screen", TaskModelSetting>>;

export interface PendingAction {
  id: number;
  tool: string;
  args: string;
  reason: string | null;
  /** The action in words, with the ids named by the server; the page's own summary only when absent. */
  summary?: string;
  /** What the card leads with, its ids named by the server: the step's purpose, or what a run of actions acts on. */
  title?: string;
  /** Where it acts, as the host knows it: a project chat's file is in its project. */
  place?: string;
  /** What the action does, step by step, when the summary is the model's account of it. */
  mechanics?: string;
  /** The conversation that asked, so a decision can be taken where it lives. */
  conversationId: string | null;
  requestedAt: number;
  /** When it lapses if nobody decides. */
  expiresAt?: number;
  /** There is a picture of what it would act on, at /api/approvals/:id/picture. */
  picture?: boolean;
  /** What a yes-and-remember keeps. */
  rule?: { tool: string; scope: string | null; project: string | null; job?: number } | null;
  /** What the agent said just before it asked. */
  why?: string | null;
  /** Who is asking, by the name the owner knows the chat by: a blob's title, a project's name, KOS. */
  asker?: string;
  /** A browser ask that acts in the owner's own Chrome, not KOS's browser, as it was when raised. */
  yours?: boolean;
  /** It always asks (it places a secret): no remembered yes is offered. */
  asksAlways?: boolean;
  /** It asks even in a chat set to act on its own. */
  beyondAuto?: boolean;
  /** A yes is as good as full access: its card warns. */
  fullAccess?: boolean;
  /** The remembered yes in the host's words, its destination named, and exactly what it keeps. */
  always?: string;
  alwaysTip?: string;
  /** The secret a secrets tool's ask places, and where; never a value. */
  secret?: AskSecret;
  /** The host's warning that a yes runs it for no waiting turn, its result going to its chat. */
  detached?: string;
  /** The host's line naming what the asking turn read that the owner did not write. */
  after?: string;
  /** The host's one plain sentence saying why it asks. */
  notice?: string;
  /** That sentence warns: the turn read outside text, or a yes is as good as full access. */
  warns?: boolean;
  /** Why it asks in the rule's own words, for Details, where the notice said it plainly. */
  detail?: string;
  /** The elements a browser call's refs point at, as the asking turn's looks named them. */
  targets?: AskTargets | null;
  /** Only what the asking turn read kept Auto or a saved yes from covering it: no saved yes is offered. */
  heldByTaint?: boolean;
  /** Why only its button decides it, by the host's rules whatever the chat's mode; null when nothing bars it; absent from an older host. */
  barred?: AskBar | null;
  /** Its name in a list, in KOS's words (askLabel); absent from an older host. */
  label?: string;
}

export interface Project {
  id?: number;
  slug: string;
  name: string;
  type: string;
  status: string;
  description?: string | null;
  /** The owner's colour for it, #rrggbb; absent or null, its name gives one. */
  colour?: string | null;
  module?: string | null;
  lastTouchedAt: number;
  createdAt?: number;
  /** How many tables its migrations made, as the projects list counts them; absent from a host older than the count. */
  tableCount?: number;
}

/** A skill as the owner sees it in Settings. */
export interface SkillInfo {
  name: string;
  description: string;
  kind: "script" | "prompt";
  file: string;
  projects?: string[];
  enabled: boolean;
  /** A script the owner let through: it runs without asking, so a schedule can run it. */
  promoted?: boolean;
  /** Why a script cannot run or be promoted as it is, and what to do. */
  problem?: string;
  /** The repository it was installed from, when it was. */
  origin?: string | null;
}

/** A skill offered by the catalogue: a folder in a repository, ready to install. */
export interface CatalogSkill {
  name: string;
  description: string;
  /** The GitHub tree URL the installer takes. */
  source: string;
  repo: string;
  installed: boolean;
}

/** A repository GitHub returned for a search, as something to browse. */
export interface RepoHit {
  repo: string;
  description: string;
  stars: number;
  url: string;
}

export interface CatalogSkills {
  sources: { repo: string; path: string; label: string; blurb: string }[];
  source: { repo: string; path: string };
  skills: CatalogSkill[];
}

export interface CatalogEnvVar {
  name: string;
  description: string;
  required: boolean;
  secret: boolean;
}

/** A server as the MCP registry lists it, trimmed to what adding it needs. */
export interface CatalogMcpListing {
  name: string;
  title: string;
  description: string;
  version: string;
  repository?: string;
  packages: { registry: string; identifier: string; version?: string; runtime?: string; env: CatalogEnvVar[] }[];
  remotes: { type: string; url: string; headers: CatalogEnvVar[] }[];
  suggestedName: string;
  installed: boolean;
}

export interface CatalogMcp {
  picks: { name: string; blurb: string; needs: "node" | "uv" | "docker"; command: string; installed: boolean }[];
  results: CatalogMcpListing[];
}

/** One of the browser's tabs, with whose it is. */
export interface BrowserTabInfo {
  id: string;
  title: string;
  url: string;
  owner?: string;
}

/** How the browser is set to run, as Settings > Browser shows it. */
export interface BrowserSettings {
  headed: boolean;
  /** The binary named, blank for the first found. */
  chrome: string;
  /** The binary that would run. */
  found?: string;
  extensions: string[];
  search: string;
}



/** What KOS reads of an account, each switched on and off by the owner. */
export type AccountCapability = "mail" | "calendar" | "files";

/** How an account stands, from KOS's own state (docs/connections.md, Status). */
export type AccountStatus = "connected" | "signing_in" | "needs_reconnect" | "needs_admin" | "off";

/** One connected account as `GET /api/connections` lists it: never a token. */
export interface AccountView {
  id: string;
  provider: AccountProvider;
  /** Personal, or work or school; null before the first sign-in. */
  kind: "personal" | "work" | null;
  address: string | null;
  label: string;
  color: AccountColor;
  capabilities: Record<AccountCapability, boolean>;
  primary: boolean;
  status: AccountStatus;
  scopes: string[];
  /** While signing in: Google's consent page or Microsoft's device login, checked again before it is shown. */
  signInUrl?: string;
  /** Microsoft: the code the owner types at signInUrl. */
  signInCode?: string;
  /** needs_admin: the address the owner forwards to the organization's admin. */
  adminConsentUrl?: string;
  error?: string;
  server: { connected: boolean; error?: string } | null;
  jail: "kos" | "container" | "none" | null;
  jailProblem?: string;
  createdAt: string;
  connectedAt: string | null;
}

/** Every account, each provider's app registration by its public id (or why it cannot be read), and the addresses each sends the browser back to. */
export interface ConnectionsView {
  accounts: AccountView[];
  primary: string | null;
  clients: Record<AccountProvider, { id: string } | { problem: string }>;
  redirectUris: Record<AccountProvider, string>;
  /** Why the record of accounts cannot be read: the accounts are shown from its backup, or not at all, and every change is refused until it is fixed. */
  problem?: string;
}

/** What a remove did: `revoked` false when Google did not confirm, null for Microsoft, which has no revoke a public client can call. */
export interface AccountRemoved {
  id: string;
  accounts: string[];
  revoked: boolean | null;
}

/** What may change about an account from Settings. */
export interface AccountPatch {
  label?: string;
  color?: AccountColor;
  capabilities?: Partial<Record<AccountCapability, boolean>>;
  on?: boolean;
}

/** What the owner lets a server's tool do. */
export type ToolFloor = "off" | "risky" | "safe";

/** A server in mcp.json as the owner sees it in Settings, with whether it is up. */
export interface McpServerInfo {
  name: string;
  transport: "stdio" | "http";
  /** The command line, or the URL. */
  command: string;
  /** A URL without its query, which a secret is bound to it by. */
  at?: string;
  enabled: boolean;
  risk: "safe" | "risky";
  /** A tool it adds later could run unasked: the whole server is safe, or a glob is. */
  safeAhead?: boolean;
  /** Floors the owner set per tool, by name or glob. */
  floors: Record<string, ToolFloor>;
  projects: string[];
  /** What its tools return is outside text. */
  untrusted?: boolean;
  /** A command that runs outside KOS's sandbox. */
  outside?: boolean;
  /** The header its token goes in and the secret it is, by handle; `own` when no other server or place has that secret. */
  token?: { header: string; secret: string; own: boolean };
  /** Its tools by its own names, `about` as the server describes each, which KOS is not told of (off), asks about (risky) or runs unasked (safe); `changed`, a safe one that asks as it is not what was marked; `fresh`, one new since a tool was turned off; `unlisted`, an off one the server does not list now. */
  offers?: { name: string; /** What the tool is, as listed: sent back as it is marked Safe. */ is?: string; about?: string; floor: ToolFloor; changed?: boolean; fresh?: boolean; unlisted?: boolean }[];
  /** It named more tools than KOS keeps track of, so each it does not know asks. */
  full?: boolean;
  /** The owner's word on the entry: one KOS did not write waits on an ask before it starts. Absent from an older host. */
  approval?: { state: "approved" | "waiting" | "refused" | "unreadable"; ask?: number };
  /** Set once the server was asked to come up. */
  connected?: boolean;
  tools?: string[];
  error?: string;
  /** When KOS tries it again by itself, in milliseconds. */
  retryAt?: number;
  /** What its last start set aside. */
  note?: string;
  /** The last lines one that is not connected printed, plain text of its own. */
  printed?: string;
}

/** What an item's sheet and hover card add to it (`GET /api/calendar/items/<id>`). */
export interface CalendarItemDetail {
  schedule?: {
    id: number;
    name: string;
    schedule: string;
    enabled: boolean;
    type: "actions" | "self_prompt";
    project: string | null;
    blob: string | null;
    about: string;
    /** The whole prompt, masked; null for an actions job. */
    instructions: string | null;
    nextRun: string | null;
    recent: { runId: number; state: CalendarRunState; start: string; durationMs: number | null }[];
  };
  run?: { runId: number; state: CalendarRunState; start: string; end: string | null; durationMs: number | null; error?: string };
  task?: { list: string; listName: string; due: string; done: boolean; createdAt: string | null };
}

/** A KOS event as kept: wall times on its own zone's clock. */
export interface LocalEvent {
  id: string;
  kind: "event" | "deadline" | "reminder";
  title: string;
  notes: string | null;
  location: string | null;
  allDay: boolean;
  /** "YYYY-MM-DDTHH:MM" in `tz`, or "YYYY-MM-DD" all-day. */
  start: string;
  end: string | null;
  tz: string;
  recurrence: string | null;
  exdates: string[];
  reminders: number[];
  trust: "owner" | "external";
  madeBy: string;
  seriesOf: string | null;
  createdAt: string;
  updatedAt: string;
}

/** The fields a make or a change sends (docs/calendar.md, Fields when making or changing one). */
export interface LocalEventFields {
  title?: string;
  kind?: LocalEvent["kind"];
  start?: string;
  end?: string | null;
  date?: string;
  endDate?: string;
  tz?: string;
  recurrence?: string | null;
  reminders?: number[];
  notes?: string | null;
  location?: string | null;
}

export interface CalendarSettings {
  /** Every account's timing and reminders (named before there were other providers); `calendars` the older single Google account's. */
  google: { calendars: string[]; refreshMinutes: number; pastDays: number; futureDays: number; reminders: number[] };
  /** Each account's calendar ids, where the owner set them; one without an entry reads its own. */
  accounts: Record<string, { calendars: string[] }>;
  /** The account an older KOS's single Google sign-in became, which reads `google.calendars` until it has an entry; answered, never sent. */
  legacyAccount?: string | null;
  defaultReminders: number[];
  note: boolean;
}

/** Which occurrences of a repeating event a change touches. */
export type CalendarScope = "this" | "all";

/** A module in the workspace as the owner sees it in Settings. */
export interface ModuleInfo {
  name: string;
  description: string;
  dir: string;
  enabled: boolean;
  /** Set once the server was asked to come up. */
  connected?: boolean;
  tools?: string[];
  error?: string;
  /** What the owner may have to do for it since KOS changed. */
  note?: string;
  /** The repository it was installed from, when it was. */
  origin?: string | null;
  /** Absent for a server; present for a project template. */
  blueprint?: {
    type: string;
    instancing: "single" | "multi";
    schema: number;
    pages: number;
    jobs: number;
    instances: { slug: string; name: string; status: string }[];
  };
}

/** Something the dream job left for the owner to decide. */
/** One claim a review item is about: what it says, and how much it is leaned on. */
export interface ReviewClaim {
  /** As the item lists it: global/city. */
  qualified: string;
  scope: string;
  key: string;
  /** Absent when the claim is gone already. */
  value?: string;
  kind?: string;
  trust?: string;
  useCount?: number;
  lastUsedAt?: number | null;
  createdAt?: number;
}

/** One change to what memory believes: what it was, what it is now, and who changed it. */
export interface MemoryChange {
  id: number;
  at: number;
  action: "supersede" | "merge" | "archive";
  key: string;
  scope: string;
  value: string;
  was: string | null;
  reason: string | null;
  /** Who, in words: a schedule's name, a chat's title, the owner. */
  by: string | null;
}

export interface ReviewItem {
  id: number;
  kind: "contradiction" | "promotion" | "other";
  keys: string[];
  note: string;
  /** What KOS would do: "keep global/city", "both", "promote" or "dismiss". Null on an older item. */
  lean?: string | null;
  /** How sure it was of that, 0 to 1. */
  sure?: number | null;
  createdAt: number;
  resolvedAt: number | null;
  resolution: string | null;
  /** The claims looked up, in the order of `keys`. */
  claims?: ReviewClaim[];
}

/** What the owner may set about a face; anything unset comes from the name. */
export interface FaceLook {
  hue?: number;
  /** Any colour as #rrggbb; it is the body, and lends its hue to the accents. */
  colour?: string;
  eyes?: "round" | "half" | "sparkle";
  gait?: 0 | 1 | 2 | 3;
  /** A word its silhouette grows from, in place of the name. */
  shape?: string;
}

/** What a blob's file says, as the editor and the list need it. */
export interface AgentDraft {
  name: string;
  description: string;
  brief: string;
  /** Tool families it may reach; absent is the full toolkit. */
  tools?: string[];
  memory: "own" | "shared";
  task?: "reasoning" | "cheap";
  /** always: each scheduled run's answer is sent to you, tagged as the blob's. */
  report?: "always";
  schedule?: string;
  prompt?: string;
  face?: FaceLook;
  /** The project that made it and alone may change it; absent, KOS's own. */
  project?: string;
}

export interface AgentInfo extends AgentDraft {
  /** Workspace-relative path of the file, blobs/<name>/blob.md. */
  path: string;
  /** The blob's own folder, blobs/<name>, where it keeps what it makes. */
  folder: string;
  updatedAt: number;
  /** Its standing thread. */
  conversationId: string;
  /** What it is up to there. Absent from a host older than the list that shows it. */
  thread?: {
    id: string;
    activity: "working" | "needs-you" | "error" | "idle";
    unread: boolean;
    updatedAt: number;
    /** The last thing it said, in one line; null before it has said anything. */
    lastSaid: string | null;
    lastError?: string;
    /** Its history holds text the owner did not write, as the host's line says it. */
    tainted?: string;
  };
  /** Its schedule as a job, when it has one. */
  job?: { id: number; schedule: string; enabled: boolean; lastRunAt: number | null; nextRunAt: number | null; lastOutcome?: { status: string; error: string | null } };
}

/** A file under blobs/ that does not read as a role, with the reason. */
export interface InvalidAgent {
  name: string;
  path: string;
  reason: string;
}

/** Another program that shares memory, within a grant. */
export interface CallerInfo {
  id: number;
  name: string;
  readTags: string[];
  writeGlobal: boolean;
  createdAt: number;
  lastSeenAt: number | null;
  /** Tags its grant names that no claim can carry now (a grant made before the tag rules): it still reads by them. */
  oddTags?: string[];
}

/** A decision the owner made and kept. */
export interface PermissionRule {
  id: number;
  tool: string;
  scope: string | null;
  project: string | null;
  /** The scheduled job whose runs it covers alone, with its name; null for a standing rule. */
  job: number | null;
  jobName?: string | null;
  createdAt: number;
  /** False for a rule an older build kept that no call can match any more. */
  matches: boolean;
}

/** A computer paired with KOS for Mac, as the device routes tell of it. */
/** Which build of a device app it is (docs/computer.md, Builds and updates). */
export interface DeviceBuild {
  id: string;
  commit: string;
  builtAt?: number;
}

/** Where a device's build stands with the one KOS would hand it, and why. */
export interface DeviceUpdate {
  state: "current" | "behind" | "updating" | "unknown";
  /** What KOS would hand it. */
  build?: DeviceBuild;
  reason?: "unbuilt" | "unstamped" | "remote" | "unproved" | "store" | "idle" | "signing" | "xcode" | "off" | "failed" | "stuck";
  detail?: string;
  /** KOS for Mac: what the owner runs by hand. */
  command?: string;
}

export interface PairedDevice {
  id: string;
  name: string;
  platform: string;
  /** A computer running KOS for Mac, a Chrome running KOS for Chrome, or a phone running KOS for iPhone. */
  kind: "computer" | "browser" | "phone";
  pairedAt: number;
  lastSeen: number | null;
  online: boolean;
  /** How a session starts: asked on the computer, or through KOS's approvals. */
  consent?: "device" | "kos";
  permissions?: { screen: boolean; input: boolean; tabs?: boolean };
  version?: string;
  os?: string;
  /** The build it runs, as it said when it connected. */
  build?: DeviceBuild;
  /** Connected from the computer KOS runs on. */
  local?: boolean;
  /** KOS's cloud browser, a Chromium beside KOS on its server, rather than the owner's own Chrome. */
  cloud?: boolean;
  update?: DeviceUpdate;
  /** A phone's: whether it gave KOS a token to push asks to, and for which of APNs' gateways. */
  push?: { on: boolean; env?: "sandbox" | "production" };
  session?: { conversation: string; title: string; task: string; until: number; paused: boolean; target?: { kind: "screen" | "window" | "tabs"; app?: string; title?: string } };
}

/** KOS's side of computer use; each computer keeps its own limits, and they win. */
export interface ComputerSettings {
  askMinutes: number;
  unattended: boolean;
  /** Whether phones on the home Wi-Fi may reach KOS, over its own listener. */
  lan: boolean;
  /** Whether a device app behind KOS's build updates on its own; KOS for Mac only once signing is set up. */
  autoUpdate: boolean;
  /** Which Chrome KOS works in when a chat names none: its cloud browser, the owner's own, or ask. */
  browser: "cloud" | "owner" | "ask";
}

/** Where the Wi-Fi listener for phones stands. */
export interface LanStatus {
  on: boolean;
  /** On by the host's configuration (KOS_DEVICE_LAN=1), whatever the setting says. */
  forced: boolean;
  port: number;
  urls: string[];
  /** The certificate's pin, and the words a phone shows for it. */
  pin: string;
  words: string;
  error?: string;
}

/** The owner's APNs key as Settings names it: never the key, which is a vault secret named by `secret`. */
export interface PushSettings {
  keyId: string;
  teamId: string;
  topic: string;
  secret: string;
}

/** Where pushing asks to phones stands: on once an APNs key is given, from the host's environment or from Settings. */
export interface PushStatus {
  configured: boolean;
  source?: "env" | "settings";
  problem?: string;
  settings: PushSettings;
}

export interface DeviceCode {
  code: string;
  expiresAt: number;
  /** While phones may pair over Wi-Fi: where a phone reaches KOS, and the certificate it pins. */
  lan?: { url: string; urls: string[]; pin: string; words: string };
  /** Made for KOS's cloud browser, as the owner asked: the dashboard's own note, not the server's word. */
  cloud?: boolean;
}

/** What a job's runs have cost, once it has run. */
export interface JobSpend {
  /** Finished runs on record. */
  runs: number;
  /** Model calls across them; zero for a job that runs a script. */
  calls: number;
  inputTokens: number;
  outputTokens: number;
  /** The priced calls' cost, by the host's one rule; absent when no call is priced. */
  cost?: number;
  /** Calls with no price, left out of `cost`. */
  unpricedCalls?: number;
  /** The last run's own figures. */
  last?: { calls: number; inputTokens: number; outputTokens: number; cost?: number; unpricedCalls?: number };
}

/** A schedule's fixed post: words with {column} placeholders, the query that fills them, where it goes, and the most one value keeps. */
export interface PostTemplate {
  text: string;
  query: string;
  to: string;
  fieldMax?: number;
  /** Posts without asking even when its rows came from the web; set by the owner here or with the CLI, never a tool. */
  trustRows?: boolean;
}

/** A row, or a whole table, a fixed post reads that a run wrote after reading outside text. */
export interface PostMark {
  table: string;
  rowid: number | "*";
  columns: string[] | "*";
  /** What the row shows now, its cells cut short. */
  shows: string;
}

export interface CronJob {
  id: number;
  name: string;
  schedule: string;
  type: string;
  enabled: boolean;
  query?: string | null;
  condition?: { test: string } | null;
  actions?: Array<{ tool: string; args: Record<string, unknown> }> | null;
  prompt?: string | null;
  projectSlug?: string | null;
  createdAt?: number;
  updatedAt?: number;
  /** The thread this job's runs happen in, once it has run at all. */
  conversationId?: string;
  /** A run is happening right now. */
  running?: boolean;
  /** When the last run touched the thread. */
  lastRunAt?: number;
  /** When it fires next, while it is on and the scheduler holds it. */
  nextRunAt?: number;
  /** Which model class answers a self_prompt. */
  task?: "reasoning" | "cheap";
  /** What its runs have cost, once it has run at all. */
  spend?: JobSpend;
  /** Its last few finished runs, newest first. Absent from an older host. */
  lastRuns?: RunRecord[];
  /** The fixed post its runs send with notify({template: true}), when it has one. */
  postTemplate?: PostTemplate | null;
}

export interface RunRecord {
  id: number;
  kind: string;
  status: string;
  error: string | null;
  startedAt: number;
  ref?: string | null;
  finishedAt?: number | null;
  durationMs?: number | null;
  /** The run it ran inside (a schedule's run holds its turn); absent from an older host. */
  parentId?: number | null;
}

/** A run on its own, with the runs it held and its steps counted across them. */
export interface TimelineRun extends RunRecord {
  inner: RunRecord[];
  steps: number;
  failedSteps: number;
}

export interface TimelinePage {
  runs: TimelineRun[];
  /** Where the next page starts; null once there are no more. */
  before: number | null;
  /** The calls no run holds over the page's stretch of time. */
  loose: LooseBucket[];
  /** Where that stretch starts: the next page's calls outside a run are below it. */
  looseFrom: number;
  /** How many runs a filtered page read for what it holds. */
  scanned?: number;
  /** It stopped short of a page with more of the log left: older ones are a press away. */
  stopped?: true;
  /** A search read some runs without all their steps: a match there may be missed. */
  stepsCut?: true;
}

/** Who started a call that is no run's step: the owner on the dashboard, a yes to an ask carried out, or KOS on its own. */
export type LooseOrigin = "you" | "approval" | "kos";

/** Calls outside any run in one quarter hour, by who started them. */
export interface LooseBucket {
  at: number;
  origin: LooseOrigin;
  n: number;
  failed: number;
  /** When the last of them was made. */
  last: number;
}

/** One step as a list says it: what it did and to what, in words; its arguments are the call's own. */
export interface TimelineStep {
  id: number;
  runId: number | null;
  title: string;
  detail?: string;
  isError: boolean;
  /** What went wrong, cut to a line's worth. */
  error?: string;
  /** The ask whose yes ran it, when one did. */
  approvalId?: number;
  /** The chat it was made in, when it was. */
  conversationId?: string;
  /** The copy the ask whose yes ran it was asked again as: waiting, or said yes to. */
  askedAgain?: number;
  /** The ask whose yes ran it is no longer on record: nothing to ask again. */
  askGone?: true;
  createdAt: number;
}

export interface AuditRecord {
  id: number;
  tool: string;
  args: string;
  result: string;
  isError: boolean;
  riskTier?: string | null;
  userId?: string | null;
  /** Where the yes that let a risky call run came from (DecidedVia); null for a safe call or an older row. */
  decidedVia?: string | null;
  /** The ask whose yes ran it, when there was one. */
  approvalId?: number | null;
  /** The chat whose turn made the call; absent from an older host. */
  conversationId?: string | null;
  createdAt: number;
}

export interface PageSummary {
  id: string;
  /** Null for a blob's or a workspace artifact, which belong to no project. */
  projectSlug: string | null;
  /** The blob that owns it, by name, when a blob made it. */
  blob?: string;
  /** That blob's id, which tells it from a later blob of the same name. */
  blobId?: string;
  /** The blob that made it was removed: kept for the owner to look at, restore or delete. */
  blobRemoved?: true;
  title: string;
  path: string;
  updatedAt: number;
  /** An HTML artifact the agent wrote, or an older widget spec. */
  kind: "html" | "spec";
  /** What it is: page, doc, deck or sheet. */
  artifactKind: import("@kos/shared").ArtifactKind;
  description?: string;
  /** When the owner put it in the trash, in ms: it is kept as it is until restored or deleted for good. */
  trashedAt?: number;
  /** The figure an HTML page offers its project's card, when it declares one. */
  headline?: { label: string; value: unknown };
}

/** An artifact as the gallery lists it. */
export interface ArtifactSummary extends PageSummary {
  /** When artifacts.check last drew it, in ms; absent before its first check. */
  capturedAt?: number;
  /** An older widget page's shape, which the check never draws: its card draws this instead. */
  outline?: import("@kos/shared").WidgetOutline[];
}

/** One kept write of a page, newest last. */
export interface PageVersion {
  version: number;
  at: number;
  title: string;
  kind: "html" | "spec";
  /** The files it changed, and those as parts in words ("Slide 3", "Background"). */
  changed?: string[];
  parts?: string[];
  by?: VersionAuthor;
}

/** Who made a version: the owner by hand, KOS in a chat (its title when it still has one), or a restore. */
export type VersionAuthor = { kind: "owner"; via?: "page" } | { kind: "kos"; chat?: string; title?: string | null } | { kind: "restore"; from: number };

/** A version as the socket tells it, the moment it is kept (channel "artifacts"). */
export interface ArtifactVersionEvent {
  id: string;
  version: number;
  at: number;
  changed: string[];
  parts: string[];
  by?: VersionAuthor;
}

/** A place in an artifact in KOS's words, read from its files on the server: "Slide 3", a section's heading, "Tab Spend B2:B9". */
export interface AnchorPlace {
  label: string;
  /** False once the place is gone from the artifact: a note on it is on a removed part. */
  present: boolean;
  path: string;
  /** A slide's place in the deck, from 0. */
  index?: number;
}

/** One reply in a note's thread: the owner's, KOS's (marked when its turn had read text the owner did not write: the artifact alone, or more), or a line saying it went to KOS. */
export interface NoteReply {
  id: number;
  by: "owner" | "kos" | "asked";
  text: string;
  at: number;
  chat?: string;
  tainted?: "artifact" | "other";
  /** KOS's: the version its change in that turn made, if it made one. */
  version?: number;
  /** That version was put back since (an Undo). */
  undone?: true;
}

/** A note on an artifact: pinned to a place (or the whole of it), with its thread. */
export interface ArtifactNote {
  id: number;
  artifact: string;
  anchor: PartAnchor | null;
  /** The place's words when it was written. */
  label?: string;
  version: number;
  at: number;
  resolvedAt?: number;
  replies: NoteReply[];
  /** Where it is pinned, in KOS's words; absent for the whole artifact. */
  place?: AnchorPlace;
}

/** What a note written or answered comes back with: the note, and the chat it went to when it named @KOS. */
export interface NoteWritten {
  note: ArtifactNote;
  sent?: string;
  error?: string;
}

/** Who made a version, and what, in a line: "KOS in Garden plan: Slide 3, Background". */
export function versionWords(v: { by?: VersionAuthor; parts?: string[] }): string {
  // An edit saved from the page is the owner's hand there, or a script in the page under it: said as from the page.
  const who = !v.by ? "" : v.by.kind === "owner" ? (v.by.via === "page" ? "You, in the page" : "You") : v.by.kind === "restore" ? `Restored from version ${v.by.from}` : v.by.title ? `KOS in ${v.by.title}` : "KOS";
  const what = v.parts?.length ? v.parts.slice(0, 4).join(", ") + (v.parts.length > 4 ? ` and ${v.parts.length - 4} more` : "") : "";
  return [who, what].filter(Boolean).join(": ");
}

/** An HTML page, loaded to render in its frame. */
export interface HtmlPagePayload {
  record: PageSummary;
  kind: "html";
  page: HtmlPage;
}

export type AnyPagePayload = HtmlPagePayload | PagePayload;

export interface PagePayload {
  record: PageSummary;
  kind?: "spec";
  spec: import("@kos/shared").PageSpec;
  data: Record<number, Record<string, unknown>[]>;
  /** Per-widget display-query failures, keyed by widget index. */
  errors?: Record<number, string>;
}

/** The guarded mutation path shared by every write-capable widget. */
export type MutateOp = "insert" | "update" | "delete";

/** Identifies the row an update/delete targets. */
export interface MutateKey {
  column: string;
  value: unknown;
}

/**
 * A widget mutation request. The server resolves the target table and the
 * editable columns from the stored page spec, so the client never sends them:
 * a widget can only ever mutate what its own spec declared.
 */
export interface MutateRequest {
  pageId: string;
  widgetIndex: number;
  op: MutateOp;
  values?: Record<string, unknown>;
  key?: MutateKey;
}

export interface MutateResult {
  ok: boolean;
  changes?: number;
}

export interface Conversation {
  id: string;
  userId: string;
  title: string;
  channel: string | null;
  createdAt: number;
  updatedAt: number;
  archived: boolean;
  /** Standing instructions for this conversation, when it is a scoped agent. */
  brief: string | null;
  /** null is the full toolkit; an array is an exact scope, empty included. */
  toolAllow: string[] | null;
  /** The project this conversation belongs to, or null at the root. */
  projectSlug: string | null;
  /** The role this runs as, when it is a blob or an instance of one: blobs/<role>/blob.md. */
  role?: string | null;
  /**
   * The blob whose work this is, when it runs as one for a project that
   * asked and the blob still exists: listed under the blob, never among the
   * project's chats. The project it carries is the one that asked. A removed
   * blob's work is an ordinary chat of its project again.
   */
  blob?: string;
  /** What the owner set about its role's face, when it runs as one. */
  face?: FaceLook;
  /** What sort of thread this is, for grouping in the list. */
  kind?: "orchestrator" | "project" | "surface" | "schedule" | "agent" | "chat";
  /** What the thread is doing, so the list can say rather than look idle. */
  activity?: "working" | "needs-you" | "error" | "idle";
  /** Why the last turn failed, while the thread is in that state. */
  lastError?: string;
  /** When the owner last looked at it, on any surface. */
  readAt?: number | null;
  /** Newer activity than the owner has seen. */
  unread?: boolean;
  /** Messages waiting behind the turn running here, from any surface. */
  queued?: number;
  /** The chat's mode when it is in Auto; none is Ask. */
  mode?: ChatMode;
  /** Its own model on the chat engine, when it picked one; none follows the default. */
  modelPick?: ModelPick;
  /** Its history holds text the owner did not write, as the host's line says it: its turns start tainted. */
  tainted?: string;
  /** A browsing grant is live: browser steps on its sites run unasked until it ends. */
  browsing?: BrowsingGrant;
  /** How many times its settings (name, brief, tools, model, mode) have been written: what a change to them is made over. */
  settingsVersion?: number;
  /** Whether the host lets it be renamed; false for KOS's, a project's, a blob's or a schedule's own thread. */
  renamable?: boolean;
  /** Who sets its brief or tools in the owner's place (its blob, KOS itself, its room's home): those parts are not this chat's to change. */
  setBy?: ChatSetBy;
}

/** A change to a chat's settings the host did not make, none of it: why, about which part, and on a stale one the settings as they are. */
export class ChatSettingsError extends Error {
  constructor(readonly refusal: ChatSettingsRefusal) {
    super(refusal.error);
    this.name = "ChatSettingsError";
  }
}

/** What a settings route answers when it says no: a refusal's fields, any of them. */
type SettingsAnswer = Partial<ChatSettingsRefusal>;

/** A settings route's no as an error: a `ChatSettingsError` when it gave its reason, else its words or its status. */
function settingsRefusal(status: number, body: SettingsAnswer): Error {
  if (body.reason && typeof body.error === "string") return new ChatSettingsError({ error: body.error, reason: body.reason, ...(body.part ? { part: body.part } : {}), ...(body.settings ? { settings: body.settings } : {}) });
  return new Error(typeof body.error === "string" && body.error.trim() ? body.error : `KOS answered ${status}`);
}

export interface ChatTurn {
  role: "you" | "kos";
  text: string;
}

export type ChatEvent =
  | {
      /** What the model worked out before answering, kept so it can be reread. */
      kind: "reasoning";
      text: string;
    }
  | {
      kind: "message";
      role: "you" | "kos" | "system";
      text: string;
      /** What came with this turn: images and text files, with their names. */
      attachments?: { name: string; src?: string; text?: string; path?: string }[];
      /** Where it came from, when not typed here by the owner. */
      origin?: MessageOrigin;
      /** What the owner quoted with it (text selected on a page), and where from. */
      quote?: { text: string; from: string };
      /** When it was written to the chat, epoch milliseconds; absent for one kept before messages kept their time. */
      at?: number;
      /** This tab's own: the owner's message did not reach KOS, or, `asking`, nobody knows until KOS answers again. Never from the server. */
      unsent?: "asking" | "unsent";
      /** The id it was sent with, under who sent it. */
      mid?: string;
    }
  | {
      kind: "tool";
      name: string;
      summary: string;
      args: Record<string, unknown>;
      result?: string;
      isError?: boolean;
      /** Set when the call was left as an ask rather than having run. */
      pendingId?: string;
      /** How a call that asked or never ran ended, as KOS knows it; absent while it is not known to have run. */
      outcome?: CallOutcome;
      /** A picture of what this step saw (a browser tab, a computer's screen), at /api/frames/:id. */
      frameId?: number;
      /** When it began, epoch ms, for a call still running. */
      startedAt?: number;
      /** How long it ran, ms, not counting a wait for the owner's yes; absent for a call kept before calls were timed. */
      ms?: number;
      /** How long it waited on the owner's yes, ms, when it asked. */
      waitedMs?: number;
    }
  | {
      /** A line across the chat where it was cleared or compacted: what is above is kept for the reader, not for the model. */
      kind: "divider";
      text: string;
      at: number;
    };

export interface DirEntry {
  name: string;
  path: string;
  kind: "dir" | "file";
  size: number;
  modifiedAt: number;
  /** One of the workspace's own files (kos.sqlite, profile.json): listed, never renamed, moved or trashed. */
  reserved?: true;
}

export interface FileContent {
  path: string;
  size: number;
  modifiedAt: number;
  text?: string;
  omitted?: "binary" | "too-large";
  language: string;
  /** Set when the text was read out of a document (Word, Excel, PowerPoint): what was read, "docx, 12 paragraphs". */
  extracted?: string;
}

/** One file's or folder's facts, for the Info panel. */
export interface FileInfo extends DirEntry {
  createdAt: number;
  items?: number;
  width?: number;
  height?: number;
  pages?: number;
  pagesUnit?: "pages" | "slides" | "sheets";
  project?: { slug: string; name: string };
  /** A file that came from outside, or that KOS wrote after reading text the owner did not write (taint.files). */
  outside?: true;
}

/** A search's results; a contents search says the line that matched. */
export interface FileSearch {
  entries: (DirEntry & { line?: number; text?: string })[];
  truncated: boolean;
}

/** Something the owner put in the files' trash, and where it was. */
export interface TrashedFile {
  id: string;
  path: string;
  name: string;
  kind: "dir" | "file";
  size: number;
  trashedAt: number;
}

/** A file as words: a PDF or an Office file read the way KOS reads it, a text file as it is. */
export interface FileText {
  path: string;
  text: string;
  extracted?: string;
}

export interface ModelRate {
  inputPerMillion: number;
  outputPerMillion: number;
  /** What cached input costs, where the owner knows the model's own numbers; kept as they are when the rates are saved. */
  cacheReadPerMillion?: number;
  cacheWritePerMillion?: number;
  /** Set when KOS does not know this model's window and you do. */
  contextWindow?: number;
}

export interface ModelDaySpend {
  provider: string;
  model: string;
  /** YYYY-MM-DD on the owner's clock. */
  day: string;
  inputTokens: number;
  outputTokens: number;
  calls: number;
  /** Undefined when the model has no rate set. */
  cost?: number;
  unpricedCalls: number;
}

export interface ModelSpend {
  provider: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  /** The share of inputTokens read from the provider's cache. */
  cacheReadTokens: number;
  /** What the provider itself said these calls cost; zero where it says nothing. */
  reportedCostUSD: number;
  /** Calls the provider gave its own figure for, a real $0 among them. */
  reportedCalls: number;
  calls: number;
  /** The priced calls' cost (the provider's figure, else the owner's rate); absent when no call of it is priced. */
  cost?: number;
  /** Its calls with no price, left out of `cost` and of every total. */
  unpricedCalls: number;
}

/** What a schedule or a blob's job cost over the window, by the reckoning its own sheet uses. */
export interface JobWindowSpend {
  id: number;
  /** The store's name (kos.memory, blob.recap); `jobTitle` says it. */
  name: string;
  blob: boolean;
  runs: number;
  calls: number;
  inputTokens: number;
  outputTokens: number;
  /** Absent when a model its runs used has no price. */
  cost?: number;
  /** Calls with no price, left out of `cost`. */
  unpricedCalls: number;
}

/** What /api/spend says of a window of days. */
export interface SpendRead {
  days: number;
  /** The window's days on the owner's clock, oldest first, today last: what a chart draws. */
  dates: string[];
  /** The profile names no time zone the host knows, so the days are UTC's. */
  zoneUnknown: boolean;
  /** Every model that ran, in the order each was first used ever: the order its colour is given by. */
  models: ModelSpend[];
  byModelDay: ModelDaySpend[];
  rates: Record<string, ModelRate>;
  /** The priced models' cost, added up by the host: the page's headline. */
  spent: number;
  /** The same for the as many days before; `complete` only when usage on record reaches back past their start. */
  before: { cost: number; calls: number; complete: boolean };
  byJob: JobWindowSpend[];
}

export interface ContextUse {
  conversationId: string;
  /** What KOS itself is keeping, which is knowable for every model. */
  history: ContextUseDetail;
  /** What the most recent turn was sent, as the provider counted it. */
  last?: { inputTokens: number; provider: string; model: string; at: number };
  total: { inputTokens: number; outputTokens: number; calls: number };
  /** Absent when the model's window is not known. */
  window?: number;
  /** What the last turn was given from memory. Absent until a turn has run. */
  recalled?: TurnRecall;
}

export interface TurnRecall {
  at: number;
  projectSlug: string | null;
  facts: { id: number; key: string; value: string; scope: string; pinned: boolean; trust: string }[];
  events: { id: number; role: string; text: string; ts: number }[];
}

export interface ContextUseDetail {
  /** Characters of history retained right now, each picture at its allowance rather than its bytes. */
  historyChars: number;
  /** Pictures in that history, counted apart; absent from a KOS before they were. */
  pictures?: number;
  /** Budget it is trimmed to. */
  maxChars: number;
  exchanges: number;
  maxExchanges: number;
}

export interface PendingMessage {
  id: number;
  text: string;
  attachments: { name: string }[];
  /** Where it came from, when not typed here: shown under the bubble as it will be once sent. */
  origin?: MessageOrigin;
  /** It can be taken back to the box (`takePending`). */
  own?: true;
  /** KOS carrying on after a decision, and no message: it cannot be dropped. */
  kos?: true;
  /** The id it was sent with, under who sent it. */
  mid?: string;
  /** Of an `own` one: a microphone heard it, and what it was said about. */
  heard?: { duringSession?: boolean };
  quote?: { text: string; from: string };
}

/** How KOS behaves when nobody is telling it what to do. */
export interface Behaviour {
  /** "api" bills the provider; "sdk" spends a Claude Code subscription. */
  engine: "api" | "sdk";
  autoFix: boolean;
  /** Scheduled jobs post without asking to places only you read; a channel others read always asks. */
  jobsPostUnasked: boolean;
  maxSteps: number;
  /** Round trips the owner's own turn on a screen may take in all, across fresh queries. */
  screenSteps: number;
  fixSteps: number;
  selfPromptsPerHour: number;
  /** Hours late a missed schedule may still run after a restart or sleep. Zero never catches up. */
  catchUpHours: number;
  agentMinutes: number;
  agentTurns: number;
  stallMinutes: number;
  /** Minutes a turn holds, suspended, waiting for you to decide. */
  approvalMinutes: number;
  /** Hours an ask nobody is waiting on keeps before it lapses. */
  approvalExpiryHours: number;
  /** Minutes between unprompted look-arounds. Zero is off. */
  heartbeatMinutes: number;
  /** A cheap model reads new conversation and proposes memory claims, in the background. */
  memoryExtraction: boolean;
  smartContext: boolean;
  /** How much new conversation, in characters, before it reads. */
  extractEveryChars: number;
  /** Percent sure the tidy job must be to settle a memory question itself rather than ask. */
  memoryDecideAbove: number;
  /** Days a turn's journal is kept for you to undo it. */
  undoDays: number;
}

export interface FailingJob {
  key: string;
  label: string;
  /** Consecutive failures, so "once" reads differently from "since Tuesday". */
  streak: number;
  error: string | null;
  since: number;
  lastAt: number;
  /** The chat where KOS is, or was, looking into this. */
  fixing?: { conversationId: string; activity: NonNullable<Conversation["activity"]> };
}

export interface HealthReport {
  ok: boolean;
  failing: FailingJob[];
  recent: { total: number; errors: number; rate: number };
}

/** Tool calls in one hour, for the shape of the day. */
export interface HourCount {
  /** Start of the hour, epoch ms. */
  hour: number;
  calls: number;
  errors: number;
}

/** Tokens on one day, local time. */
export interface DayTotal {
  day: string;
  inputTokens: number;
  outputTokens: number;
}

/** A project as a node on the map: what hangs off it and what it is doing. */
export interface ProjectNode {
  slug: string;
  threads: number;
  working: number;
  needsYou: number;
  jobs: number;
}

/** A scheduled run due soon. */
export interface UpcomingRun {
  id: number;
  name: string;
  at: number;
}

export interface HomeData {
  layout: import("@kos/shared").HomeLayout;
  approvals: PendingAction[];
  agents: BuildRecord[];
  /** The blobs; absent from a host older than the panel that shows them. */
  standing?: AgentInfo[];
  /** The last runs, newest first. */
  runs: RunRecord[];
  health: HealthReport;
  activity: AuditRecord[];
  /** Calls by the hour over the last day; quiet hours are left out. */
  pulse: HourCount[];
  projects: Project[];
  map: ProjectNode[];
  chats: Conversation[];
  crons: CronJob[];
  /** Runs due in the next day, soonest first. */
  upcoming: UpcomingRun[];
  /** The last seven days as Usage reckons them, on the owner's clock. */
  spend: { models: ModelSpend[]; byDay: DayTotal[]; dates: string[]; zoneUnknown: boolean };
  memory: HomeMemory;
  modules: { modules: ModuleInfo[]; builtins: BuiltinInfo[] };
}

/** Everything waiting on the owner. */
export interface InboxData {
  approvals: PendingAction[];
  decisions: ReviewItem[];
  failures: FailingJob[];
  suggestions: Suggestion[];
  /** How many were decided and the latest, so the decided history is read again only when it changes. */
  decided?: { total: number; latest: number | null };
}

/** Something KOS suggested making reusable, waiting on the owner. */
export interface Suggestion {
  id: number;
  /** `news`: told once, with nothing to say yes to. */
  kind: "skill" | "blueprint" | "other" | "news";
  title: string;
  detail: string;
  action: string | null;
  /** The host's line naming what the turn that raised it read that the owner did not write. */
  after?: string;
  createdAt: number;
}

/** Memory at a glance, for the home page. */
export interface HomeMemory {
  claims: number;
  unread: number;
  extraction: boolean;
  decisions: number;
  jobs: { id: number; name: string; enabled: boolean; lastRunAt: number | null }[];
  /** The background read's last go; absent from an older host, null before it has read. */
  lastRead?: { at: number; failed: boolean } | null;
}

export interface BuiltinInfo {
  name: string;
  description: string;
  enabled: boolean;
}

export interface BuildRecord {
  id: number;
  dir: string;
  task: string;
  conversationId?: string;
  status: "running" | "waiting" | "done" | "failed" | "stopped";
  startedAt: number;
  endedAt?: number;
  latest: string;
  events: {
    at: number;
    kind: string;
    text: string;
    tool?: string;
    input?: Record<string, unknown>;
    output?: string;
    isError?: boolean;
  }[];
  phase?: {
    phase: "thinking" | "writing" | "calling" | "idle";
    partial?: string;
    tool?: string;
  };
  phaseSince?: number;
  usage?: {
    inputTokens: number;
    outputTokens: number;
    cacheReadTokens: number;
    costUsd: number;
    turns: number;
    contextTokens: number;
    model?: string;
  };
  files: string[];
  askedFor: number;
  /** Milliseconds of silence, when a working build has gone quiet. */
  quietFor?: number;
}

export interface Retention {
  maxChars: number;
  maxToolResultChars: number;
  maxExchanges: number;
  /** Whether old exchanges fall off the front at all. */
  autoTrim: boolean;
}

export interface SettingsPayload {
  workspace: string;
  profile: { name: string; timezone: string; ownerId: string };
  retention: Retention;
  retentionDefaults: Retention;
  /** Model used by build sub-agents; null means the CLI default. */
  buildModel: string | null;
  halted: boolean;
  envPath: string | null;
  /** False when there is nowhere safe to write keys. */
  envWritable: boolean;
  /** Where a key KOS runs on saved here goes: the vault while it is open, .env when there is none; none while it is locked. */
  keysGo?: "vault" | "env" | "locked";
  secrets: Record<
    string,
    {
      label: string;
      hint: string;
      masked: string | null;
      /** Set when the value lives under an older name the host still accepts. */
      storedAs?: string;
      /** Where the live value is read from: the env file wins over the vault; of some KOS keeps only a check. */
      source?: "env" | "vault" | "check";
    }
  >;
  settings: Record<
    string,
    { label: string; hint: string; value: string; group: "network" | "access" }
  >;
  sitesUrl: string | null;
  /** Where KOS runs; absent from an older host. */
  host?: HostFacts;
}

/** A skill written for one project, as its drawer lists it. */
export interface ProjectSkill {
  name: string;
  kind: "script" | "prompt";
  description: string;
  file: string;
  enabled: boolean;
  promoted: boolean;
}

export interface ProjectDetail {
  project: Project;
  tables: { name: string; rows: number; columns: number }[];
  pages: PageSummary[];
  /** Its own skills; absent from a host older than the list. */
  skills?: ProjectSkill[];
  crons: CronJob[];
  sites: SiteInfo[];
  sitesBase: string | null;
  migrations: {
    id: number;
    version: number;
    op: string;
    appliedAt?: number;
  }[];
  /** Recent tool calls that mention this project, newest first. */
  activity: AuditRecord[];
  folder: string;
  /** Threads working under the project; its own orchestrator is not one. */
  agents: Conversation[];
  /** The top of the project's folder. */
  files: DirEntry[];
}

export interface SiteInfo {
  name: string;
  /** Project it belongs to. */
  project: string;
  /** Workspace-relative folder, for the file browser. */
  path: string;
  hasIndex: boolean;
  modifiedAt: number;
}

export interface ToolInfo {
  name: string;
  description: string;
}

export interface FactRow {
  id?: number;
  key: string;
  value: string;
  kind: string;
  /** global, project:<slug>, or caller:<name>. */
  scope?: string;
  trust?: string;
  source?: string | null;
  tags?: string[];
  pinned?: boolean;
  updatedAt?: number;
  createdAt?: number;
  /** How many turns it was put in front of the model, and when last. */
  useCount?: number;
  lastUsedAt?: number | null;
}

/** A forget still in its hold: what it held, and when it is for good. */
export interface HeldForget {
  hold: number;
  key: string;
  scope: string;
  value: string;
  until: number;
}

/** One line of the log a claim was drawn from: who said it, where, and whether it came from outside. */
export interface MemoryEvidence {
  id: number;
  ts: number;
  role: string;
  text: string;
  conversationId: string | null;
  projectSlug: string | null;
  caller: string;
  trust: string;
}

/** What was done to a claim: added, superseded, pinned, merged, archived; by whom and when. */
export interface MemoryRevision {
  action: string;
  actor: string | null;
  at: number;
  detail: string | null;
}

/** Where a claim came from and what came before it; `claim` is null once it is gone. */
export interface MemoryTrace {
  key: string;
  claim: FactRow | null;
  before?: FactRow[];
  revisions?: MemoryRevision[];
  evidence?: MemoryEvidence[];
}

/** The server's own sentence when it sent one, else something serviceable. */
export async function readError(res: Response, path: string): Promise<string> {
  return (await readRefusal(res, path)).message;
}

/**
 * A change refused over one of its fields (a name taken, too long): the
 * sentence, and the field a form shows it under rather than at its foot.
 */
export class FieldError extends Error {
  constructor(
    message: string,
    readonly field: string,
    readonly problem: NameProblem,
  ) {
    super(message);
    this.name = "FieldError";
  }
}

/** A change that had a secret to keep, refused as the vault is not open: nothing was written. */
export class VaultShutError extends Error {}

/** The field a refusal is about, when it is about one; a form puts the words there. */
export function fieldErrorOf(err: unknown, field: string): string | null {
  return err instanceof FieldError && err.field === field ? err.message : null;
}

/** What a send says of words a microphone heard. */
const heardAs = (heard: HeardMark | undefined): object => (heard ? { voice: true, ...(heard.duringSession ? { duringSession: true } : {}), heardAgo: heard.at.map((at) => Math.max(0, Date.now() - at)) } : {});

/** Words a Stop took before KOS read them: `words` are the message as it stood, edited while it waited or not; `back`, what KOS is told once they are in a box again. */
export class UnreadError extends Error {
  constructor(
    message: string,
    readonly words: string,
    readonly back?: string,
    /** Its chat is gone, rather than its turn stopped. */
    readonly gone = false,
  ) {
    super(message);
    this.name = "UnreadError";
  }
}

export async function readRefusal(res: Response, path: string): Promise<{ message: string; field?: string; problem?: NameProblem; unread?: string; back?: string; gone?: boolean; retryMs?: number; vault?: string }> {
  const text = await res.text();
  try {
    const body = JSON.parse(text) as { error?: unknown; field?: unknown; problem?: unknown; unread?: unknown; back?: unknown; gone?: unknown; retryMs?: unknown; vault?: unknown };
    if (typeof body.error === "string" && body.error.trim()) {
      return {
        message: body.error,
        ...(typeof body.unread === "string" ? { unread: body.unread } : {}),
        ...(typeof body.back === "string" ? { back: body.back } : {}),
        ...(body.gone === true ? { gone: true } : {}),
        ...(typeof body.retryMs === "number" ? { retryMs: body.retryMs } : {}),
        ...(typeof body.vault === "string" ? { vault: body.vault } : {}),
        ...(typeof body.field === "string" ? { field: body.field } : {}),
        ...(typeof body.problem === "string" ? { problem: body.problem as NameProblem } : {}),
      };
    }
  } catch {
    // Not JSON; fall through to the raw body.
  }
  return { message: text.trim() || `${path} failed (${res.status})` };
}

/**
 * An owner's edit refused because the artifact was saved since it was
 * opened: reloading shows the newer one. `whole`: keeping the owner's edit
 * replaces the newer version whole (a sheet, one document, a version no
 * longer kept), not only where they overlap.
 */
export class SaveConflict extends Error {
  constructor(
    message: string,
    readonly whole = true,
  ) {
    super(message);
  }
}

/** Hand bytes to the browser's own download, under this name. */
function save(blob: Blob, name: string): void {
  const href = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = href;
  a.download = name;
  a.click();
  // The browser has the bytes once the click is handled; a beat later is safe.
  setTimeout(() => URL.revokeObjectURL(href), 10_000);
}

/** The file name a Content-Disposition gives: its UTF-8 name when it has one (RFC 6266), else the plain one. */
export function dispositionName(header: string | null): string | undefined {
  if (!header) return undefined;
  const utf8 = /filename\*=UTF-8''([^;]+)/i.exec(header);
  if (utf8) {
    try {
      return decodeURIComponent(utf8[1]!.trim());
    } catch {
      // A broken escape: the plain name below.
    }
  }
  return /filename="([^"]*)"/i.exec(header)?.[1] || undefined;
}

/** Who shows the token prompt, told each time KOS answers 401: this tab holds no token, or the wrong one. */
const lockouts = new Set<() => void>();

/** Hear every 401 KOS answers; the returned function stops listening. */
export function onUnauthorized(listener: () => void): () => void {
  lockouts.add(listener);
  return () => {
    lockouts.delete(listener);
  };
}

/**
 * Every request the dashboard makes: with the token this tab holds, and a
 * 401 told to the token prompt. Each one tells `reach` whether KOS answered,
 * and one that never arrived, a proxy answering in KOS's place included,
 * throws `Unreached` rather than the browser's "Failed to fetch". A change refused for an old write key (KOS restarted
 * under this tab), or for none at all (a page that came without KOS's meta),
 * fetches the key from the page KOS serves now and goes again, once; past
 * that the page is stale and says so.
 */
export async function kosFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const change = (init.method ?? "GET").toUpperCase() !== "GET";
  const send = async (headers: Record<string, string> | undefined): Promise<Response> => {
    try {
      const res = await fetch(path, { ...init, headers: { ...tokenHeaders(), ...headers } });
      if (await answeredFor(res, path)) throw new Error("not KOS's answer");
      reached();
      return res;
    } catch (err) {
      // An abort is the caller's own; only a request that never got there is a miss.
      if (err instanceof DOMException && err.name === "AbortError") throw err;
      missed(change);
      throw new Unreached();
    }
  };
  const given = init.headers as Record<string, string> | undefined;
  if (change) flying.clear();
  let res = await send(given);
  // Refused for its key, or for having none (a page opened without KOS's meta, as a navigation by the extension loads it).
  if (change && (await refusedForKey(res))) {
    const key = await renewWriteKey();
    if (key === undefined) {
      wentStale();
      throw new StalePage();
    }
    res = await send({ ...given, [WRITE_HEADER]: key });
    if (await refusedForKey(res)) {
      wentStale();
      throw new StalePage();
    }
  }
  if (res.status === 401) {
    // Locked out: nothing read before is shown or sent as held.
    forgetReads();
    dropAll();
    for (const listener of lockouts) listener();
  }
  // A change is read back fresh, never from a read that left before it; and what is on screen is read again.
  if (change) {
    flying.clear();
    if (res.ok) changed();
  }
  return res;
}

/**
 * Whether a proxy answered for a KOS that did not, or KOS as it starts. KOS's
 * own 502 and 503 say what failed, under its header; 520 to 530 are
 * Cloudflare's. A gateway with nothing behind it answers 404: taken for KOS's
 * about a message, one that waits in there would run beside its copy. A KOS
 * from before the header is known by its exact words.
 */
async function answeredFor(res: Response, path: string): Promise<boolean> {
  const { status } = res;
  if (!(status >= 502 && status <= 504) && !(status >= 520 && status <= 530) && !(status === 404 && path.startsWith("/api/message"))) return false;
  try {
    const said = await res.clone().text();
    return res.headers.has(KOS_HEADER) ? (JSON.parse(said) as { ok?: unknown }).ok === false : status !== 404 || said !== '{"error":"not found"}';
  } catch {
    return true;
  }
}

const WRITE_HEADER = "x-kos-write";
const WRITE_META = 'meta[name="kos-write"]';

/** Whether KOS refused a change for its write key, read from a copy so the caller can still read the body. */
async function refusedForKey(res: Response): Promise<boolean> {
  if (res.status !== 403) return false;
  try {
    const body = (await res.clone().json()) as { code?: unknown };
    return body.code === "write-key";
  } catch {
    return false;
  }
}

/**
 * This boot's write key, read from the page KOS serves now, the way the tab
 * got its first one, and kept in this page's meta so the socket and every
 * later change use it too. Nothing when KOS cannot be read or sends none.
 */
export async function renewWriteKey(): Promise<string | undefined> {
  try {
    const res = await fetch("/", { cache: "no-store", headers: tokenHeaders() });
    if (!res.ok) return undefined;
    const key = /<meta name="kos-write" content="([^"]+)">/.exec(await res.text())?.[1];
    if (!key) return undefined;
    let meta = document.querySelector(WRITE_META);
    if (!meta) {
      meta = document.createElement("meta");
      meta.setAttribute("name", "kos-write");
      document.head.append(meta);
    }
    meta.setAttribute("content", key);
    return key;
  } catch {
    return undefined;
  }
}

/**
 * An address for the browser to fetch by itself (an image's src, a player,
 * a framed PDF), which sends no headers: as it is with no token held, else
 * signed by KOS for a few minutes, so the token never goes into a URL.
 */
export async function signedUrl(url: string): Promise<SignedUrl> {
  if (!dashboardToken()) return { url, expiresAt: null };
  return get<SignedUrl>(`/api/sign?url=${encodeURIComponent(url)}`);
}

/** An address as signed, and when it lapses (epoch ms; null for one that never does, with no token held). */
export interface SignedUrl {
  url: string;
  expiresAt: number | null;
}

/** KOS answered with a status that is not success; `status` says which, so a page can tell "not there" (404) from "broken". */
export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/**
 * What each read last answered with, by its address: the mark KOS gave it
 * and the answer as parsed. The next read of the address says what it
 * holds, and KOS answers "the same" in a few bytes instead of sending it
 * again: the dashboard polls, and most polls find nothing new. The same
 * answer is then the same object, so a page given it draws nothing again.
 * Read, never changed, by whoever asked. In memory, for the tab's life.
 */
const held = new Map<string, { etag: string; value: unknown }>();
const HELD_MAX = 60;
/** How many times what was held has been forgotten: a read asked before the last time does not put its answer back. */
let forgotten = 0;
/** An answer past this is not held: a long chat with its pictures is megabytes. */
const HELD_MAX_CHARS = 400_000;
/** Reads on their way, by address: a second asker of the same thing waits on the first, unless it has been out too long (SHARE_MS). */
const flying = new Map<string, { read: Promise<unknown>; since: number }>();

/** Drop what the reads hold: the tab was locked out, or a test is over. */
export function forgetReads(): void {
  held.clear();
  flying.clear();
  forgotten += 1;
}

async function read<T>(path: string): Promise<T> {
  const kept = held.get(path);
  const asked = forgotten;
  const res = await kosFetch(path, kept ? { headers: { "if-none-match": kept.etag } } : {});
  // Forgotten while this was out (the session ended): its answer is given, never held again.
  const mayHold = asked === forgotten;
  if (res.status === 304 && kept) {
    if (mayHold) {
      // Last used, last out.
      held.delete(path);
      held.set(path, kept);
    }
    return kept.value as T;
  }
  if (!res.ok) throw new HttpError(res.status, await readError(res, path));
  const etag = res.headers?.get("etag");
  if (!etag || !mayHold) return (await res.json()) as T;
  const text = await res.text();
  const value = JSON.parse(text) as T;
  held.delete(path);
  if (text.length <= HELD_MAX_CHARS) {
    held.set(path, { etag, value });
    if (held.size > HELD_MAX) held.delete(held.keys().next().value!);
  }
  return value;
}

async function get<T>(path: string, signal?: AbortSignal, headers?: Record<string, string>): Promise<T> {
  // A request its caller may abort, or sends its own headers with, is its caller's alone.
  if (signal || headers) {
    const res = await kosFetch(path, { ...(signal ? { signal } : {}), ...(headers ? { headers } : {}) });
    if (!res.ok) throw new HttpError(res.status, await readError(res, path));
    return (await res.json()) as T;
  }
  const out = flying.get(path);
  if (out && Date.now() - out.since < SHARE_MS) return out.read as Promise<T>;
  const mine = read<T>(path).finally(() => {
    if (flying.get(path)?.read === mine) flying.delete(path);
  });
  flying.set(path, { read: mine, since: Date.now() });
  return mine;
}

/**
 * What a change sends besides its body: this boot's write key, which KOS
 * wrote into the page it served, so the change is known to come from here
 * rather than from any program on the machine.
 */
export function changeHeaders(): Record<string, string> {
  const key = typeof document === "undefined" ? null : document.querySelector(WRITE_META)?.getAttribute("content");
  return { "content-type": "application/json", ...(key ? { [WRITE_HEADER]: key } : {}), ...tokenHeaders() };
}

/** A browser kept signed in by its cookie, as KOS lists it (never the cookie itself). */
export interface RememberedBrowser {
  id: string;
  label: string;
  createdAt: number;
  lastUsedAt: number;
  expiresAt: number;
}

export interface BrowserSessions {
  /** Whether KOS has a token, and so remembers browsers at all. */
  on: boolean;
  /** This browser's session, when it has one. */
  current: string | null;
  sessions: RememberedBrowser[];
}

/** Where this tab keeps the dashboard token the owner entered: for the tab's life, never on disk. */
const TOKEN_KEY = "kos.dashboardToken";

/** The dashboard token entered in Settings, for a KOS that asks for one (in the container, every change does). */
export function dashboardToken(): string | undefined {
  try {
    return sessionStorage.getItem(TOKEN_KEY) || undefined;
  } catch {
    return undefined;
  }
}

/** Keep the token for this tab, or forget it with an empty one. */
export function setDashboardToken(token: string): void {
  try {
    if (token.trim()) sessionStorage.setItem(TOKEN_KEY, token.trim());
    else sessionStorage.removeItem(TOKEN_KEY);
  } catch {
    // A browser that keeps nothing for the tab: the token goes unheld, and KOS says so on the next change.
  }
}

/** The token as KOS reads it, on every request: it guards reads too, when one is set. */
export function tokenHeaders(): Record<string, string> {
  const token = dashboardToken();
  return token ? { "x-kos-token": token } : {};
}

/** A skill or module updated, or what the owner is asked first and the word that says yes to it. */
export interface UpdateReply {
  updated?: string;
  ask?: { text: string; yes: string };
}

async function post<T>(path: string, body: unknown = {}): Promise<T> {
  const res = await kosFetch(path, {
    method: "POST",
    headers: changeHeaders(),
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    // The server sends {"error": "..."} written for a reader; pasting the raw
    // body meant a chat showed `/api/message: 400 {"error":"..."}` instead.
    const refused = await readRefusal(res, path);
    if (refused.field && refused.problem) throw new FieldError(refused.message, refused.field, refused.problem);
    if (refused.unread !== undefined) throw new UnreadError(refused.message, refused.unread, refused.back, refused.gone);
    if (refused.vault !== undefined) throw new VaultShutError(refused.message);
    throw new Error(refused.message);
  }
  return (await res.json()) as T;
}

/**
 * Where a message came from: the surface (discord, imessage, sms) or how it
 * arrived with none (schedule, dispatch), the room on the surface, and who
 * sent it when not the owner at the keyboard.
 */
export interface MessageOrigin {
  via: string;
  room?: { kind: "channel" | "thread" | "dm"; id?: string; name?: string };
  from?: { kind: "guest" | "chat" | "schedule" | "kos"; name: string; id?: string; /** Passed on by the owner's own hand: theirs. */ owner?: true };
}

/** An approval that was decided, or lapsed, kept so a reference to it still shows what it was. */
export type DecidedStatus = "approved" | "denied" | "expired";

/** A decided ask as the Inbox lists it: said in words, without its arguments. */
export interface DecidedAction extends Omit<PendingAction, "args" | "summary"> {
  status: DecidedStatus;
  summary: string;
  decidedAt: number | null;
  decidedBy: string | null;
  /** Where the decision came from (DecidedVia); null for a row from before this was kept. */
  decidedVia?: string | null;
  /** The paired device it was pressed on, by id. */
  decidedDevice?: string | null;
  /** Said yes to, and refused before its call ran. */
  unrun?: true;
  asker?: string;
}

/** One page of the decided history: after a row, of one outcome, matching some words. */
export interface DecidedQuery {
  limit: number;
  before?: { decidedAt: number; id: number };
  status?: DecidedStatus;
  q?: string;
}

/** A text channel on the owner's Discord server, as a thing "#name" in a chat can be. */
export interface DiscordChannel {
  id: string;
  name: string;
  /** Where it opens, on Discord. */
  url?: string;
  category?: string;
  bound?: string;
  /** What the chat it is the home of is called. */
  home?: string;
  audience?: string;
}

export const api = {
  status: () => get<Status>("/api/status"),
  /** Restart the host once nothing is mid-turn; the answer says what it is waiting on. */
  requestRestart: () => post<RestartState>("/api/host/restart", {}),
  cancelRestart: () => post<RestartState>("/api/host/restart/cancel", {}),
  /** The version and the VM's updater, for Settings, System. */
  update: () => get<UpdateView>("/api/update"),
  /** Asks the VM's updater to update now, with the nightly update's rules. */
  updateNow: () => post<UpdateView>("/api/update/now", {}),
  /** The updater looks at origin, and changes nothing. */
  checkUpdate: () => post<UpdateView>("/api/update/check", {}),
  /** The nightly update on or off, and its hour; one value at a time. */
  saveUpdateConfig: (patch: { enabled?: boolean; hour?: number }) => post<UpdateView>("/api/update/config", patch),
  approvals: () => get<PendingAction[]>("/api/approvals"),
  /** Approvals already decided, newest first, so a link to an old one still lands. */
  approvalHistory: ({ limit, before, status, q }: DecidedQuery) => {
    const params = new URLSearchParams({ limit: String(limit) });
    if (before) params.set("before", `${before.decidedAt},${before.id}`);
    if (status) params.set("status", status);
    if (q) params.set("q", q);
    return get<DecidedAction[]>(`/api/approvals/history?${params.toString()}`);
  },
  approvalCounts: () => get<Record<DecidedStatus, number>>("/api/approvals/history/counts"),
  /** One approval by number, waiting or decided: where a link to an old one lands. */
  approval: (id: number) => get<DecidedAction | (PendingAction & { status: "pending" })>(`/api/approvals/${id}`),
  modelSettings: () =>
    get<{
      routes: Record<
        string,
        { provider: string; model: string; effort?: string; maxTokens?: number }
      > | null;
      saved: ModelSettings;
      efforts: string[];
      /** Providers a task may be routed to right now. */
      providers?: string[];
      /** The owner's own OpenAI-compatible endpoint, when set. */
      custom?: { baseUrl: string } | null;
      /** The owner's classifier endpoint, when set. */
      classifier?: { url: string } | null;
      /** Speech to text for a device that sends recordings, when set, and whether its provider can be asked. */
      transcribe?: { provider: string; model: string } | null;
      transcribeReady?: boolean;
      /** The route is the host environment's, not one the owner set. */
      transcribeFromEnvironment?: boolean;
      /** The route the host environment names, in force or not. */
      transcribeEnvironment?: { provider: string; model: string } | null;
      /** The owner's default model on the chat engine. */
      engine?: ModelPick;
    }>("/api/settings/models"),
  /**
   * What a chat's model chip offers: the chat engine's models and the chat's
   * pick, or only the engine's name on the API loop. Sent with this page's
   * write key, since reading the list starts the engine.
   */
  chatModels: (id?: string) =>
    get<(EngineChoice & { pick?: ModelPick }) | { engine: "api" }>(`/api/chat/models${id ? `?id=${encodeURIComponent(id)}` : ""}`, undefined, changeHeaders()),
  /** The engine's own models for a build, which always runs on it, whichever engine answers chats. */
  buildModels: () => get<(EngineChoice & { pick?: ModelPick }) | { engine: "api" }>("/api/chat/models?for=builds", undefined, changeHeaders()),
  /** A chat's own model on the chat engine; an empty pick puts it back on the default. */
  setChatModel: (id: string, pick: ModelPick) => post<{ id: string; pick: ModelPick | null }>("/api/conversations/model", { id, ...pick }),
  /** The owner's default model on the chat engine, under any chat's own. */
  saveEngineModel: (pick: ModelPick) => post<{ engine: ModelPick }>("/api/settings/models/engine", pick),
  /** The model for thinking on the API loop, every other setting left as it is. */
  setThinkingModel: (model: string) => post<{ routes: unknown }>("/api/settings/models/thinking", { model }),
  /** Every model setting, in place of those saved. */
  saveModelSettings: (settings: ModelSettings) =>
    post<{ saved: ModelSettings }>("/api/settings/models", settings),
  saveClassifierEndpoint: (url: string) =>
    post<{ classifier: { url: string } | null }>("/api/settings/models/classifier", { url }),
  saveTranscribeRoute: (route: string) =>
    post<{ transcribe: { provider: string; model: string } | null }>("/api/settings/models/transcribe", { route }),
  /** Forget the owner's route, or their off, for the one the host environment names. */
  followEnvironmentTranscribeRoute: () =>
    post<{ transcribe: { provider: string; model: string } | null }>("/api/settings/models/transcribe", { environment: true }),
  saveCustomEndpoint: (baseUrl: string) =>
    post<{ custom: { baseUrl: string } | null; providers: string[] }>("/api/settings/models/custom", { baseUrl }),
  /** The reasoning route's models by id, and the names for people its provider gave, by id. */
  availableModels: () => get<{ models: string[]; names?: Record<string, string> }>("/api/models"),
  projects: () => get<Project[]>("/api/projects"),
  /** What the owner may change about a project after it is made; the slug stays. */
  updateProject: (slug: string, patch: { name?: string; description?: string | null; type?: string }) => post<Project>("/api/projects/update", { slug, ...patch }),
  /** The project's colour, #rrggbb, or null to let its name decide again. */
  setProjectColour: (slug: string, colour: string | null) => post<Project>("/api/projects/colour", { slug, colour }),
  setProjectStatus: (slug: string, status: string) =>
    post<Project>("/api/projects/status", { slug, status }),
  skills: () => get<{ skills: SkillInfo[]; invalid: { name: string; reason: string }[] }>("/api/skills"),
  /** A skill from a git URL or a folder: KOS's own shape, or a Claude Code SKILL.md. Off until switched on. */
  installSkill: (source: string, name?: string) =>
    post<{ installed: string; dir: string; kind: "script" | "prompt"; origin: string | null }>("/api/skills/install", {
      source,
      ...(name ? { name } : {}),
    }),
  updateSkill: (name: string, yes?: string) => post<UpdateReply>("/api/skills/update", { name, ...(yes ? { yes } : {}) }),
  removeSkill: (name: string) => post<{ removed: string }>("/api/skills/remove", { name }),
  mcpServers: () => get<{ servers: McpServerInfo[] }>("/api/mcp"),
  connections: () => get<ConnectionsView>("/api/connections"),
  /** Google's OAuth client JSON (as downloaded), into the vault. */
  importGoogleClient: (json: string) => post<ConnectionsView>("/api/connections/clients/google", { json }),
  /** The Azure app registration's Application (client) ID, into the vault. */
  setMicrosoftClient: (clientId: string) => post<ConnectionsView>("/api/connections/clients/microsoft", { clientId }),
  /** Add an account and start its sign-in; its sign-in address arrives later on `connections()`. */
  addAccount: (input: { provider: AccountProvider; kind?: "personal" | "work"; label?: string }) => post<ConnectionsView & { account: AccountView }>("/api/connections/accounts", input),
  updateAccount: (id: string, patch: AccountPatch) => post<ConnectionsView>(`/api/connections/accounts/${id}`, patch),
  /** Reconnect: a new sign-in for the account. */
  accountSignIn: (id: string) => post<ConnectionsView>(`/api/connections/accounts/${id}/signin`),
  /** Finish a Google sign-in from the address its page was sent back to, for a KOS the browser cannot reach at localhost. */
  returnAccountSignIn: (id: string, url: string) => post<ConnectionsView>(`/api/connections/accounts/${id}/signin/return`, { url }),
  cancelAccountSignIn: (id: string) => post<ConnectionsView & { cancelled: boolean }>(`/api/connections/accounts/${id}/signin/cancel`),
  setPrimaryAccount: (id: string) => post<ConnectionsView>(`/api/connections/accounts/${id}/primary`),
  removeAccount: (id: string) => post<ConnectionsView & { removed: AccountRemoved }>(`/api/connections/accounts/${id}/remove`),
  /** Skills in a repository folder, Anthropic's unless a source is given. */
  catalogSkills: (source?: string) =>
    get<CatalogSkills>(`/api/catalog/skills${source ? `?source=${encodeURIComponent(source)}` : ""}`),
  /** Repositories on GitHub that look like they hold skills. */
  catalogSkillSearch: (q: string) => get<{ repos: RepoHit[] }>(`/api/catalog/skills/search?q=${encodeURIComponent(q)}`),
  /** The reference servers, and the registry's answer to a search. */
  catalogMcp: (q: string) => get<CatalogMcp>(`/api/catalog/mcp${q ? `?q=${encodeURIComponent(q)}` : ""}`),
  addMcpPick: (name: string) => post<{ added: string[] }>("/api/mcp/pick", { name }),
  addMcpFromCatalog: (input: { listing: CatalogMcpListing; name?: string; choice: { package?: number; remote?: number }; values: Record<string, string>; risk?: "safe" | "risky" }) =>
    post<{ added: string[] }>("/api/mcp/catalog", input),
  /** One server by name, or a pasted config in KOS's or Claude Code's shape. */
  /** `token` goes to the vault, in Authorization as a bearer's or alone in `header`; a VaultShutError when it cannot. */
  addMcpServer: (input: { name?: string; server?: Record<string, unknown>; json?: string; token?: string; header?: string }) =>
    post<{ added: string[]; status: Record<string, { connected: boolean; tools: string[]; error?: string }> }>("/api/mcp/add", input),
  changeMcpServer: (input: { name: string; token?: string; header?: string; untrusted?: boolean; outside?: boolean; allAsk?: boolean; over?: boolean; tools?: Record<string, ToolFloor>; saw?: Record<string, string> }) =>
    post<{ name: string; connected?: boolean; error?: string }>("/api/mcp/change", input),
  removeMcpServer: (name: string, secret = false) => post<{ removed: string }>("/api/mcp/remove", { name, ...(secret ? { secret } : {}) }),
  setMcpServerEnabled: (name: string, enabled: boolean) =>
    post<{ name: string; enabled: boolean; connected?: boolean; tools?: string[]; error?: string }>("/api/mcp/enable", { name, enabled }),
  setSkillEnabled: (name: string, enabled: boolean) =>
    post<{ name: string; enabled: boolean }>("/api/skills/enable", { name, enabled }),
  modules: () => get<{ modules: ModuleInfo[]; invalid: { name: string; reason: string }[]; builtins?: BuiltinInfo[] }>("/api/modules"),
  createProject: (name: string, type = "project") =>
    post<{ slug: string; name: string; conversationId: string }>("/api/projects/create", { name, type }),
  /** Gone for good: tables, pages, files and the manifest row; its chats are archived at the root and its jobs turned off. */
  deleteProject: (slug: string) =>
    post<{ slug: string; tablesDropped: string[]; pagesRemoved: number; trashKept?: number; conversationsArchived: number; jobsDisabled: number }>("/api/projects/delete", { slug }),
  installModule: (source: string, name?: string) =>
    post<{ installed: string; dir: string; origin: string | null }>("/api/modules/install", { source, ...(name ? { name } : {}) }),
  updateModule: (name: string, yes?: string) => post<UpdateReply>("/api/modules/update", { name, ...(yes ? { yes } : {}) }),
  removeModule: (name: string) => post<{ removed: string }>("/api/modules/remove", { name }),
  instantiateModule: (module: string, name: string) =>
    post<{ project: Project }>("/api/modules/instantiate", { module, name }),
  setModuleEnabled: (name: string, enabled: boolean) =>
    post<{ name: string; enabled: boolean; connected?: boolean; tools?: string[]; error?: string }>("/api/modules/enable", { name, enabled }),
  /** The calendar over `[from, to)`: dates in the owner's zone, or instants. `cached` never waits on a connected account. */
  calendar: (q: { from?: string; to?: string; days?: number; sources?: CalendarSource[]; cached?: boolean }, signal?: AbortSignal) => {
    const params = new URLSearchParams();
    if (q.from) params.set("from", q.from);
    if (q.to) params.set("to", q.to);
    if (q.days !== undefined) params.set("days", String(q.days));
    if (q.sources) params.set("sources", q.sources.join(","));
    if (q.cached) params.set("cached", "1");
    const query = params.toString();
    return get<CalendarFeed>(`/api/calendar${query ? `?${query}` : ""}`, signal);
  },
  /** Read every connected account's calendars again now, over a range or the cached window. */
  calendarRefresh: (range: { from?: string; to?: string } = {}) => post<{ accounts?: Record<string, CalendarAccountStatus> }>("/api/calendar/refresh", range),
  calendarEvent: (id: string) => get<{ event: LocalEvent }>(`/api/calendar/events/${encodeURIComponent(id)}`),
  calendarCreate: (fields: LocalEventFields) => post<{ item: CalendarItem; event: LocalEvent }>("/api/calendar/events", fields),
  calendarUpdate: (id: string, fields: LocalEventFields, target: { scope?: CalendarScope; occurrence?: string } = {}) =>
    post<{ item: CalendarItem; event: LocalEvent }>(`/api/calendar/events/${encodeURIComponent(id)}`, { ...fields, ...target }),
  calendarRemove: (id: string, target: { scope?: CalendarScope; occurrence?: string } = {}) =>
    post<{ removed: string; scope: CalendarScope; occurrence?: string }>(`/api/calendar/events/${encodeURIComponent(id)}/delete`, target),
  calendarDetail: (id: string) => get<{ detail: CalendarItemDetail }>(`/api/calendar/items/${encodeURIComponent(id)}`),
  /** A task's due, by its item id `task:<list>/<n>`, sent as the route's own segments. */
  calendarTaskDue: (id: string, due: string) => post<{ item: CalendarItem }>(`/api/calendar/tasks/${id.replace(/^task:/, "")}/due`, { due }),
  calendarSettings: () => get<CalendarSettings>("/api/calendar/settings"),
  saveCalendarSettings: (change: Partial<Omit<CalendarSettings, "google" | "accounts" | "legacyAccount">> & { google?: Partial<CalendarSettings["google"]>; accounts?: Record<string, { calendars: string[] } | null> }) =>
    post<CalendarSettings>("/api/calendar/settings", change),
  crons: () => get<CronJob[]>("/api/crons"),
  createCron: (job: Record<string, unknown>) =>
    post<CronJob>("/api/crons/create", job),
  updateCron: (job: Record<string, unknown>) =>
    post<CronJob>("/api/crons/update", job),
  setCronEnabled: (id: number, enabled: boolean) =>
    post<{ id: number; enabled: boolean }>("/api/crons/enable", {
      id,
      enabled,
    }),
  runCron: (id: number) =>
    post<{ ok: boolean; error?: string }>("/api/crons/run", { id }),
  health: () => get<HealthReport>("/api/health/report"),
  fix: (input: { label: string; error: string; what?: string; ref?: string }) =>
    post<{ conversationId: string; title: string; prompt: string }>(
      "/api/fix",
      input,
    ),
  behaviour: () =>
    get<{
      behaviour: Behaviour;
      defaults: Behaviour;
      limits: Record<string, [number, number]>;
    }>("/api/settings/behaviour"),
  /** A patch: only the values sent change, the rest stay as kept. */
  saveBehaviour: (behaviour: Partial<Behaviour>) =>
    post<{ behaviour: Behaviour }>("/api/settings/behaviour", { behaviour }),
  dismissFailure: (key: string) =>
    post<{ dismissed: string }>("/api/health/dismiss", { key }),
  deleteCron: (id: number) =>
    post<{ id: number; removed: boolean }>("/api/crons/delete", { id }),
  /** Set a schedule's fixed post, or clear it with null. */
  setCronTemplate: (id: number, template: PostTemplate | null) =>
    post<CronJob>("/api/crons/template", { id, template }),
  /** The rows a schedule's fixed post reads that a run wrote after reading outside text, each as it is now. */
  cronTemplateMarks: (id: number) => post<{ marks: PostMark[] }>("/api/crons/template/marks", { id }),
  /** Clear those marks, as the owner: its posts of those rows stop asking. */
  clearCronTemplateMarks: (id: number) => post<{ cleared: number }>("/api/crons/template/marks/clear", { id }),
  /** A schedule's fixed post as it would go now: its stored one, or a draft. */
  previewCronTemplate: (id: number, template?: PostTemplate) =>
    post<{ text: string; to: string }>("/api/crons/template/preview", { id, ...(template ? { template } : {}) }),
  forgetCronPermissions: (id: number) =>
    post<{ id: number; cleared: number }>("/api/crons/forget-permissions", { id }),
  /** One call with its result, which the list leaves out. */
  call: (id: number) => get<AuditRecord>(`/api/activity/call?id=${id}`),
  /** One run, by its id. */
  run: (id: number) => get<RunRecord[]>(`/api/runs?id=${id}`).then((r) => r[0]),
  /**
   * Runs on their own, newest first, a page at a time from `before`, kept by a
   * filter, a project and words when given; `looseFrom` holds the calls
   * outside a run to above an older page already read.
   */
  timeline: (ask: { before?: number; looseFrom?: number; filter?: string; project?: string; q?: string } = {}) => {
    const q = new URLSearchParams({
      ...(ask.before ? { before: String(ask.before) } : {}),
      ...(ask.looseFrom !== undefined ? { loose_from: String(ask.looseFrom) } : {}),
      ...(ask.filter ? { filter: ask.filter } : {}),
      ...(ask.project ? { project: ask.project } : {}),
      ...(ask.q ? { q: ask.q } : {}),
    }).toString();
    return get<TimelinePage>(`/api/runs/timeline${q ? `?${q}` : ""}`);
  },
  /** An approved ask whose run failed, asked again: back in the Inbox, run only on a new yes. */
  approvalAgain: (id: number) => post<PendingAction>("/api/approvals/again", { id }),
  /** These runs again, as the timeline has them: the ones still going on a page read earlier. */
  timelineRuns: (ids: readonly number[]) => get<{ runs: TimelineRun[] }>(`/api/runs/timeline?ids=${ids.join(",")}`).then((r) => r.runs),
  /** The calls outside any run one origin started in [from, to), oldest first, with how many in all. */
  looseSteps: (from: number, to: number, origin: LooseOrigin) => get<{ steps: TimelineStep[]; total: number }>(`/api/runs/loose?${new URLSearchParams({ from: String(from), to: String(to), origin })}`),
  /** One run's steps and its inner runs', oldest first, with how many there are in all. */
  runSteps: (id: number) => get<{ run: RunRecord; steps: TimelineStep[]; total: number }>(`/api/runs/steps?id=${id}`),
  /** Search everything, or only `kinds`; answered by the host's deadline with what its sources found by then. */
  search: (q: string, kinds: readonly SearchKind[] = [], signal?: AbortSignal) =>
    get<SearchResults>(`/api/search?${new URLSearchParams({ q, ...(kinds.length ? { kinds: kinds.join(",") } : {}) })}`, signal),
  pages: (project?: string) =>
    get<PageSummary[]>(
      project ? `/api/pages?project=${encodeURIComponent(project)}` : "/api/pages",
    ),
  page: (id: string) => get<PagePayload>(`/api/pages/${encodeURIComponent(id)}`),
  /** A page of either kind, to show it. */
  anyPage: (id: string) => get<AnyPagePayload>(`/api/pages/${encodeURIComponent(id)}`),
  /** An HTML page's window.kos calls, checked by the server against its declarations. */
  pageCall: (id: string, verb: "query" | "write" | "file", args: Record<string, unknown>) => post<unknown>(`/api/pages/${encodeURIComponent(id)}/${verb}`, args),
  /**
   * The owner's edit to a doc or a sheet, made on the version `base` (its
   * record's updatedAt). A doc's edit of other sections than KOS changed
   * since is kept beside them (`merged` names those); `keep: "mine"` saves
   * the owner's draft over KOS's change where they overlap.
   */
  savePage: async (id: string, edit: unknown, base: number, keep?: "mine"): Promise<PageSummary & { merged?: string[]; mergedBy?: "owner" | "kos" }> => {
    const path = `/api/pages/${encodeURIComponent(id)}/save`;
    const res = await kosFetch(path, { method: "POST", headers: changeHeaders(), body: JSON.stringify({ edit, base, ...(keep ? { keep } : {}) }) });
    if (res.status === 409) {
      const said = (await res.json().catch(() => ({}))) as { error?: unknown; whole?: unknown };
      throw new SaveConflict(typeof said.error === "string" ? said.error : "This artifact changed after it was opened.", said.whole !== false);
    }
    if (!res.ok) throw new Error(await readError(res, path));
    return (await res.json()) as PageSummary & { merged?: string[]; mergedBy?: "owner" | "kos" };
  },
  /** Every artifact, across projects, blobs and the workspace, with when it was last captured. */
  artifacts: () => get<ArtifactSummary[]>("/api/artifacts"),
  /** What is in the trash, newest trashed first once sorted. */
  trashedArtifacts: () => get<ArtifactSummary[]>("/api/artifacts?trashed=1"),
  renameArtifact: (id: string, change: { title?: string; description?: string }) => post<PageSummary>(`/api/artifacts/${encodeURIComponent(id)}/rename`, change),
  duplicateArtifact: (id: string) => post<PageSummary>(`/api/artifacts/${encodeURIComponent(id)}/duplicate`),
  /** To a project by its slug, the workspace as WORKSPACE_SCOPE, or a living blob by its name. */
  moveArtifact: (id: string, to: { project: string } | { blob: string }) => post<PageSummary>(`/api/artifacts/${encodeURIComponent(id)}/move`, to),
  trashArtifact: (id: string) => post<PageSummary>(`/api/artifacts/${encodeURIComponent(id)}/trash`),
  restoreArtifact: (id: string) => post<PageSummary>(`/api/artifacts/${encodeURIComponent(id)}/restore`),
  /** For good: only what is in the trash. */
  deleteArtifact: (id: string) => post<{ id: string; deleted: boolean }>(`/api/artifacts/${encodeURIComponent(id)}/delete`),
  /** Render an artifact and keep its captures: the gallery's thumbnail. */
  checkArtifact: (id: string) => post<{ findings: { kind: string; text: string }[]; capturedAt?: number }>(`/api/artifacts/${encodeURIComponent(id)}/check`),
  pageHistory: (id: string) => get<PageVersion[]>(`/api/pages/${encodeURIComponent(id)}/history`),
  /** One kept version of an HTML artifact, to look at before restoring it. */
  pageVersion: (id: string, version: number) => get<HtmlPage>(`/api/pages/${encodeURIComponent(id)}/versions/${version}`),
  /** Put a page back as it was at a version; `base`, the version it was opened at, refuses one made on a page changed since (409). */
  pageRollback: (id: string, version: number, base?: number) => post<PageSummary>(`/api/pages/${encodeURIComponent(id)}/rollback`, { version, ...(base !== undefined ? { base } : {}) }),
  /** Ask KOS about an artifact from its viewer: the owner's words and the place they picked, to the chat that owns it. Resolves when the turn ends. */
  askArtifact: (id: string, text: string, anchor: PartAnchor | null) =>
    post<{ chat: string; version: number; reply: string }>(`/api/artifacts/${encodeURIComponent(id)}/ask`, { text, ...(anchor ? { anchor } : {}) }),
  /** A place the owner picked, in KOS's words. */
  anchorPlace: async (id: string, anchor: PartAnchor): Promise<AnchorPlace> => {
    const path = `/api/artifacts/${encodeURIComponent(id)}/anchor`;
    const res = await kosFetch(path, { method: "POST", headers: changeHeaders(), body: JSON.stringify({ anchor }) });
    // Its status kept: a 404 is the artifact no longer holding the place, which the chip says; anything else keeps it as it was.
    if (!res.ok) throw new HttpError(res.status, (await readRefusal(res, path)).message);
    return (await res.json()) as AnchorPlace;
  },
  notes: (id: string) => get<ArtifactNote[]>(`/api/artifacts/${encodeURIComponent(id)}/notes`),
  addNote: (id: string, text: string, anchor: PartAnchor | null) => post<NoteWritten>(`/api/artifacts/${encodeURIComponent(id)}/notes`, { text, anchor }),
  replyNote: (id: string, note: number, text: string) => post<NoteWritten>(`/api/artifacts/${encodeURIComponent(id)}/notes/${note}/reply`, { text }),
  resolveNote: (id: string, note: number, resolved: boolean) => post<NoteWritten>(`/api/artifacts/${encodeURIComponent(id)}/notes/${note}/resolve`, { resolved }),
  deleteNote: (id: string, note: number) => post<{ deleted: true }>(`/api/artifacts/${encodeURIComponent(id)}/notes/${note}/delete`),
  /** Do it: the note's own words to KOS, anchored where it is. */
  askNote: (id: string, note: number) => post<NoteWritten>(`/api/artifacts/${encodeURIComponent(id)}/notes/${note}/ask`),
  mutate: (req: MutateRequest) => post<MutateResult>("/api/mutate", req),
  conversations: (includeArchived = false) =>
    get<Conversation[]>(
      includeArchived ? "/api/conversations?archived=1" : "/api/conversations",
    ),
  /**
   * A quick question on the side (/btw). Answered with the given chat's
   * history as context and streamed under aside:<contextId>; nothing is
   * recorded into that chat. `prior` carries this side thread's earlier
   * exchanges so a follow-up keeps its context.
   */
  aside: (text: string, contextId?: string, prior?: { role: "user" | "assistant"; text: string }[]) =>
    post<{ reply: string }>("/api/aside", {
      text,
      ...(contextId ? { contextId } : {}),
      ...(prior?.length ? { prior } : {}),
    }),
  /** A chat's transcript; with `last`, only its newest that many events, cut at a turn's start. */
  conversation: (id: string, last?: number) =>
    get<{
      id: string;
      messages: ChatTurn[];
      events: ChatEvent[];
      /** Sent while a turn was running, waiting its turn. */
      pending: PendingMessage[];
      /** Events before the ones sent, for a "Show earlier" to ask for. */
      earlier?: number;
      /** The owner's messages KOS still holds above the ones sent, so the rest are numbered as a rewind counts them. */
      ownerAbove?: number;
    }>(
      `/api/conversations/${encodeURIComponent(id)}/messages${last ? `?last=${last}` : ""}`,
    ),
  tools: () => get<ToolInfo[]>("/api/tools"),
  files: (path = ".") =>
    get<{ path: string; entries: DirEntry[] }>(
      `/api/files?path=${encodeURIComponent(path)}`,
    ),
  file: (path: string) =>
    get<FileContent>(`/api/file?path=${encodeURIComponent(path)}`),
  /** A document's words, as KOS reads them: the Raw view of a PDF or an Office file. */
  fileText: (path: string) => get<FileText>(`/api/file/text?path=${encodeURIComponent(path)}`),
  /**
   * Image bytes as an object URL. Fetched rather than pointed at with a src so
   * the request carries whatever the rest of the client carries; the caller
   * revokes the URL when it is done with it.
   */
  imageUrl: async (path: string): Promise<string> => {
    const url = `/api/file/raw?path=${encodeURIComponent(path)}`;
    const res = await kosFetch(url);
    if (!res.ok) throw new Error(await readError(res, url));
    return URL.createObjectURL(await res.blob());
  },
  /** The browser KOS drives: whether it is up, and what it is showing. */
  browserStatus: () =>
    get<{
      chrome: "stopped" | "starting" | "running";
      attached: boolean;
      tabs: BrowserTabInfo[];
      search: string;
    }>("/api/browser/status"),
  /** The address bar and the arrows: a tab sent somewhere, or back, forward, reloaded. */
  browserNavigate: (tab: string, to: { url: string } | { action: "back" | "forward" | "reload" }) => post<{ went: boolean }>("/api/browser/navigate", { tab, ...to }),
  /** A tab of the owner's own, nobody's until an agent is sent to it. */
  browserNewTab: (url?: string) => post<{ tab: string }>("/api/browser/tabs", url ? { url } : {}),
  browserCloseTab: (tab: string) => post<{ closed: string }>("/api/browser/tabs/close", { tab }),
  /** How Chrome is run; a change applies when it next starts. */
  browserSettings: () => get<BrowserSettings>("/api/browser/settings"),
  saveBrowserSettings: (settings: { headed: boolean; chrome: string; extensions: string[]; search: string }) => post<BrowserSettings>("/api/browser/settings", settings),
  browserRestart: () => post<{ chrome: string; attached: boolean }>("/api/browser/restart", {}),
  /** An Office file, a CSV or an iWork file as the viewers draw it. */
  officeView: (path: string) => get<OfficeView>(`/api/file/office?path=${encodeURIComponent(path)}`),
  /** A document's thumbnail as an object URL, or null when no host can draw one; the caller revokes it. */
  thumbUrl: async (path: string, size: number): Promise<string | null> => {
    const res = await kosFetch(`/api/file/thumb?path=${encodeURIComponent(path)}&size=${size}`);
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(await readError(res, "/api/file/thumb"));
    return URL.createObjectURL(await res.blob());
  },
  /** Where a player streams a sound or a video from. */
  mediaUrl: (path: string) => `/api/file/media?path=${encodeURIComponent(path)}`,
  fileInfo: (path: string) => get<FileInfo>(`/api/files/info?path=${encodeURIComponent(path)}`),
  /** A search; `signal` drops it when a newer one is asked (the next keystroke), and the server stops it too. */
  searchFiles: (path: string, q: string, contents: boolean, signal?: AbortSignal) => get<FileSearch>(`/api/files/search?${new URLSearchParams({ path, q, ...(contents ? { contents: "1" } : {}) })}`, signal),
  recentFiles: () => get<{ entries: DirEntry[] }>("/api/files/recents"),
  /** Managing files by hand: each returns where the thing now is. */
  renameFile: (from: string, to: string) => post<{ path: string }>("/api/files/rename", { from, to }),
  /** Show a workspace file or folder in the host Mac's Finder. */
  revealFile: (path: string) => post<{ path: string }>("/api/files/reveal", { path }),
  copyFile: (from: string, to?: string) => post<{ path: string }>("/api/files/copy", to ? { from, to } : { from }),
  trashFile: (path: string) => post<TrashedFile>("/api/files/trash", { path }),
  fileTrash: () => get<{ items: TrashedFile[] }>("/api/files/trash"),
  restoreFile: (id: string) => post<{ path: string }>("/api/files/restore", { id }),
  /** Gone for good: the items named, or everything. */
  emptyFileTrash: (ids?: string[]) => post<{ removed: number }>("/api/files/empty-trash", { confirm: true, ...(ids ? { ids } : {}) }),
  makeDir: (path: string) => post<{ path: string }>("/api/files/mkdir", { path }),
  /** Save a file through the browser's own download, under its own name. */
  downloadFile: async (path: string): Promise<void> => {
    const url = `/api/file/download?path=${encodeURIComponent(path)}`;
    const res = await kosFetch(url);
    if (!res.ok) throw new Error(await readError(res, url));
    save(await res.blob(), path.split("/").pop() ?? "file");
  },
  /** An artifact as a file, saved under the name the server gives it: a PDF, Markdown, HTML, or a sheet's CSV (one tab, or every tab as a zip). */
  exportArtifact: async (id: string, format: ExportFormat, options: { tab?: string; theme?: "light" | "dark" } = {}): Promise<void> => {
    const query = new URLSearchParams({ format, ...(options.tab !== undefined ? { tab: options.tab } : {}), ...(options.theme ? { theme: options.theme } : {}) });
    const url = `/api/artifacts/${encodeURIComponent(id)}/export?${query}`;
    const res = await kosFetch(url);
    if (!res.ok) throw new Error(await readError(res, url));
    save(await res.blob(), dispositionName(res.headers.get("content-disposition")) ?? `artifact.${format}`);
  },
  spend: (days = 30) => get<SpendRead>(`/api/spend?days=${days}`),
  saveRates: (rates: Record<string, ModelRate>) =>
    post<{ rates: Record<string, ModelRate> }>("/api/spend/rates", { rates }),
  context: (conversationId: string) =>
    get<ContextUse>(`/api/context?conversationId=${encodeURIComponent(conversationId)}`),
  /** A message that waits, back out of its queue, as it was sent: refused once its turn has begun. */
  takePending: (id: number, conversationId: string) =>
    post<{ text: string; attachments: Attachment[]; /** A microphone heard it. */ heard?: { duringSession?: boolean }; quote?: { text: string; from: string }; pending: PendingMessage[] }>("/api/pending/take", { id, conversationId }),
  /** One that waits and is not the owner's to edit, dropped: refused once its turn has begun. */
  dropPending: (id: number, conversationId: string) => post<{ pending: PendingMessage[] }>("/api/pending/drop", { id, conversationId }),
  home: () => get<HomeData>("/api/home"),
  inbox: () => get<InboxData>("/api/inbox"),
  resolveImprovement: (id: number, action: "accept" | "dismiss") =>
    post<{ accepted?: number; dismissed?: number; conversationId?: string }>("/api/improvements/resolve", { id, action }),
  saveHome: (layout: import("@kos/shared").HomeLayout) =>
    post<{ layout: import("@kos/shared").HomeLayout }>("/api/home", { layout }),
  builds: () => get<{ builds: BuildRecord[] }>("/api/builds"),
  build: (id: number) =>
    get<{ build: BuildRecord; approvals: PendingAction[] }>(`/api/builds/${id}`),
  startBuild: (dir: string, task: string) =>
    post<{ started: boolean; dir: string }>("/api/builds/start", { dir, task }),
  wakeBuild: (id: number, text: string) =>
    post<{ woke: boolean; dir: string }>("/api/builds/wake", {
      id,
      text,
    }),
  forgetBuild: (id: number) =>
    post<{ builds: BuildRecord[] }>("/api/builds/forget", { id }),
  stopBuild: (id: number) =>
    post<{ stopped: boolean; builds: BuildRecord[] }>("/api/builds/stop", { id }),
  sendToBuild: (id: number, text: string) =>
    post<{ sent: boolean; builds: BuildRecord[] }>("/api/builds/send", { id, text }),
  interruptBuild: (id: number) =>
    post<{ interrupted: boolean; builds: BuildRecord[] }>("/api/builds/interrupt", {
      id,
    }),
  /** The blobs: the files under blobs/, each with its thread and schedule. */
  agents: () => get<{ agents: AgentInfo[]; invalid: InvalidAgent[] }>("/api/agents"),
  /** Write an agent's file; `create` refuses a name that is already an agent's rather than overwriting it. */
  saveAgent: (draft: AgentDraft, opts: { create?: boolean } = {}) => post<{ agent: AgentInfo }>("/api/agents/save", { ...draft, ...(opts.create ? { create: true } : {}) }),
  deleteAgent: (name: string) => post<{ removed: string }>("/api/agents/delete", { name }),
  /** Run its scheduled prompt now, in its own thread. */
  /** Its schedule's prompt, now; answered once the run is done, with how it went. */
  runAgent: (name: string) => post<{ ok: boolean; error?: string }>("/api/agents/run", { name }),
  /** KOS's own face, kept in the workspace. */
  kosFace: () => get<{ face: FaceLook }>("/api/settings/face"),
  saveKosFace: (face: FaceLook) => post<{ face: FaceLook }>("/api/settings/face", { face }),
  /** The dashboard's theme, kept in the workspace and told to every device, and the palette a dashboard last reported drawing it in. */
  theme: () => get<{ theme: Theme; drawn?: DrawnTheme }>("/api/settings/theme"),
  saveTheme: (theme: Theme) => post<{ theme: Theme }>("/api/settings/theme", { theme }),
  /** The palette this tab draws the theme in, for the devices that follow the dashboard. */
  saveDrawnTheme: (drawn: DrawnTheme) => post<{ drawn: DrawnTheme }>("/api/settings/theme/drawn", { drawn }),
  settings: () => get<SettingsPayload>("/api/settings"),
  /** One or both: what is not sent stays as kept. */
  saveProfile: (change: { name?: string; timezone?: string }) =>
    post<{ profile: { name: string; timezone: string } }>("/api/settings/profile", change),
  saveBuildModel: (buildModel: string) =>
    post<{ buildModel: string | null }>("/api/settings/builds", { buildModel }),
  saveRetention: (retention: Partial<Retention>) =>
    post<{ retention: Retention }>("/api/settings/retention", retention),
  saveSettings: (values: Record<string, string>) =>
    post<{ written: string[]; cleared: string[]; stored?: "vault" | "env" | "locked" }>("/api/settings", { values }),
  projectDetail: (slug: string) =>
    get<ProjectDetail>(`/api/projects/${encodeURIComponent(slug)}/detail`),
  /**
   * Put a file in the project's folder, or a folder inside it. The name is
   * kept to its last segment; the folder must stay inside the project.
   */
  /** A file into any folder the file manager may touch: a blob's, say. */
  uploadFile: (dir: string, file: Attachment) => post<{ path: string; size: number }>("/api/files/upload", { ...file, dir }),
  uploadProjectFile: (slug: string, file: Attachment, dir = "") =>
    post<{ path: string; size: number }>(
      `/api/projects/${encodeURIComponent(slug)}/files`,
      { ...file, dir },
    ),
  /**
   * Start an agent under the project. Untitled, its first message names it;
   * a task, when given, is asked at once.
   */
  createProjectAgent: (
    slug: string,
    input: { title?: string; brief?: string; task?: string } = {},
  ) =>
    post<Conversation & { started: boolean }>(
      `/api/projects/${encodeURIComponent(slug)}/agents`,
      input,
    ),
  sites: () =>
    get<{ base: string | null; sites: SiteInfo[] }>("/api/sites"),
  openWorkspace: () => post<{ opened: string }>("/api/workspace/open", {}),
  /** A chat's settings changed as one, over the version they were read at: all of the change or none, a `ChatSettingsError` saying why. */
  changeChatSettings: async (id: string, expected: number, change: ChatSettingsChange): Promise<ChatSettings> => {
    const res = await kosFetch("/api/conversations/settings", { method: "POST", headers: changeHeaders(), body: JSON.stringify({ id, expected, change }) });
    const body = (await res.json().catch(() => ({}))) as SettingsAnswer & { settings?: ChatSettings };
    if (res.ok && body.settings) return body.settings;
    throw settingsRefusal(res.status, body);
  },
  newConversation: (title?: string, projectSlug?: string) =>
    post<Conversation>("/api/conversations/new", {
      ...(title ? { title } : {}),
      ...(projectSlug ? { projectSlug } : {}),
    }),
  /** A project's own chat, made on first use so it can be opened before it is spoken to. */
  projectChat: (slug: string) => post<Conversation>("/api/projects/chat", { slug }),
  folders: () => get<{ folders: string[] }>("/api/folders"),
  /** The Discord server's channels, so "#name" in a chat is the channel; none when KOS lives in no server. */
  discordChannels: () => get<{ channels: DiscordChannel[] }>("/api/discord/channels"),
  /** The channels only the owner reads now, as a schedule's post is judged; why none, when someone else sees every channel. */
  ownerOnlyChannels: () => get<{ connected: boolean; channels: { id: string; name: string }[]; blocked?: string }>("/api/discord/owner-only"),
  /** Things to point at. With `project`, that project's own come first. */
  mentions: (q: string, kind?: string, limit?: number, project?: string) =>
    get<{
      mentions: { kind: string; id: string; label: string; hint?: string; url?: string }[];
      commands: { name: string; args?: string; description: string }[];
    }>(
      `/api/mentions?q=${encodeURIComponent(q)}` +
        (kind ? `&kind=${encodeURIComponent(kind)}` : "") +
        (limit ? `&limit=${limit}` : "") +
        (project ? `&project=${encodeURIComponent(project)}` : ""),
    ),
  stopConversation: (sessionId: string) =>
    post<{ stopping: boolean }>("/api/conversations/stop", { sessionId }),
  /** A message of the owner's asked again from where it is, as `text` where that is given; with `forkTitle` in a copy of the chat, answered once that holds it. `cut` drops it and what followed, asking nothing again. */
  rewind: (
    sessionId: string,
    line: OwnerLine,
    { heard, ...opts }: { text?: string; forkTitle?: string; cut?: true; heard?: HeardMark | undefined } = {},
  ) =>
    post<{ reply: string; conversationId: string }>("/api/conversations/rewind", {
      sessionId,
      ...line,
      ...opts,
      ...heardAs(heard),
    }),
  /** A chat's turns with something to undo. */
  undoTurns: (conversationId: string) => get<{ turns: UndoTurn[] }>(`/api/undo/turns?conversationId=${encodeURIComponent(conversationId)}`),
  /** What the undo journal holds on disk, and its cap. */
  undoUsage: () => get<{ bytes: number; cap: number }>("/api/undo/usage"),
  /** A turn's undo sheet: what it changed, where each stands now, and what it did beyond KOS. */
  undoSheet: (turn: string) => post<UndoSheet>("/api/undo/sheet", { turn }),
  /** Put back what the owner chose on the sheet. */
  undoTurn: (choice: UndoChoice) => post<UndoOutcome>("/api/undo/apply", choice),
  /** Set a chat's mode, from its chip: Ask, or Auto with its bounds. Refused (Auto while KOS is halted), a `ChatSettingsError` says why. */
  setChatMode: async (id: string, mode: ChatMode): Promise<{ id: string; mode: ChatMode }> => {
    const res = await kosFetch("/api/conversations/mode", { method: "POST", headers: changeHeaders(), body: JSON.stringify({ id, mode }) });
    const body = (await res.json().catch(() => ({}))) as SettingsAnswer & { id?: string; mode?: ChatMode };
    if (res.ok && body.id && body.mode) return { id: body.id, mode: body.mode };
    throw settingsRefusal(res.status, body);
  },
  trustChat: (id: string) => post<{ id: string; trusted: boolean }>("/api/conversations/trust", { id }),
  endBrowsing: (id: string) => post<{ id: string; ended: boolean }>("/api/conversations/browsing/end", { id }),
  renameConversation: (id: string, title: string) =>
    post<Conversation>("/api/conversations/rename", { id, title }),
  archiveConversation: (id: string, archived = true) =>
    post<Conversation>("/api/conversations/archive", { id, archived }),
  /** Pass a brief from one chat to another chat or project; the target runs with it. */
  handoffConversation: (input: { from: string; to: string; brief: string; ask?: string }) =>
    post<{ conversationId: string; title: string; chars: number }>("/api/conversations/handoff", input),
  /** A brief of a chat, drafted by the cheap model, to edit before handing on. */
  draftHandoff: (id: string) => post<{ brief: string }>("/api/conversations/handoff/draft", { id }),
  deleteConversation: (id: string) =>
    post<{ id: string; removed: boolean }>("/api/conversations/delete", { id }),
  memory: (limit = 200) =>
    get<{ facts: FactRow[]; tags: string[]; total?: number }>(`/api/memory?limit=${limit}`),
  /** A mark that moves whenever memory changes: read often, the claims read again only when it moved. */
  memoryStamp: () => get<{ stamp: string }>("/api/memory/stamp"),
  /** The forgets still in their hold, with when each is over, for their Undo. */
  memoryHeld: () => get<{ held: HeldForget[] }>("/api/memory/held"),
  /** Where a claim came from, what it replaced, and what was done to it. */
  memoryTrace: (key: string, scope?: string) =>
    get<MemoryTrace>(`/api/memory/trace?key=${encodeURIComponent(key)}${scope ? `&scope=${encodeURIComponent(scope)}` : ""}`),
  pinMemory: (key: string, pinned: boolean, scope?: string) =>
    post<FactRow>("/api/memory/pin", { key, pinned, ...(scope ? { scope } : {}) }),
  memoryReview: () =>
    get<{ pending: ReviewItem[]; recent: ReviewItem[]; pages: { name: string; path: string; updatedAt: number }[]; edited: string[] }>("/api/memory/review"),
  memoryChanges: (limit = 50) => get<{ changes: MemoryChange[] }>(`/api/memory/changes?limit=${limit}`),
  resolveMemoryReview: (id: number, action: "keep" | "both" | "promote" | "dismiss", key?: string) =>
    post<{ item: ReviewItem; archived: string[]; promoted: string[] }>("/api/memory/review/resolve", { id, action, ...(key ? { key } : {}) }),
  importMemoryPages: (name?: string) =>
    post<{ imported: { name: string; imported: string[]; unchanged: number }[] }>("/api/memory/pages/import", name ? { name } : {}),
  memoryPage: (name: string) => get<{ name: string; markdown: string }>(`/api/memory/page?name=${encodeURIComponent(name)}`),
  memoryLog: (query?: string, limit = 50) =>
    get<{ events: { id: number; ts: number; role: string; text: string; projectSlug: string | null; conversationId: string | null; caller: string; trust: string; shadowed: boolean }[]; query: string }>(
      `/api/memory/log?limit=${limit}${query ? `&query=${encodeURIComponent(query)}` : ""}`,
    ),
  memoryExtractStatus: () => get<{ enabled: boolean; everyChars: number; pending: { count: number; chars: number }; lastEventId: number; running: boolean }>("/api/memory/extract"),
  saveMemory: (
    key: string,
    value: string,
    kind: "fact" | "preference" = "fact",
    tags?: string[],
    scope?: string,
    /** The claim an edit began from: KOS refuses the write when it was forgotten or changed since. */
    was?: number,
  ) =>
    post<FactRow>("/api/memory", {
      key,
      value,
      kind,
      ...(was !== undefined ? { was } : {}),
      // Given, even empty: an edit that clears the tags clears them; left out, they are kept.
      ...(tags ? { tags } : {}),
      ...(scope ? { scope } : {}),
    }),
  /** Forget a claim for good at once: in its scope when given, else every claim under the key. */
  deleteMemory: (key: string, scope?: string) =>
    post<{ key: string; removed: boolean }>("/api/memory/delete", { key, ...(scope ? { scope } : {}) }),
  /** Forget a claim, held by KOS for its Undo: out of every read at once, for good once the hold is over. */
  holdForget: (key: string, scope?: string) =>
    post<{ key: string; removed: boolean; hold: number; until: number }>("/api/memory/delete", { key, hold: true, ...(scope ? { scope } : {}) }),
  /** A claim under a new name, everything else kept; refused when the new name already holds one there. */
  renameMemory: (from: string, to: string, scope?: string) => post<FactRow>("/api/memory/rename", { from, to, ...(scope ? { scope } : {}) }),
  /** A claim's tags or kind, or both in one write: its words, source and trust stay as they are. */
  metaMemory: (key: string, change: { tags?: string[]; kind?: "fact" | "preference" }, scope?: string) => post<FactRow>("/api/memory/meta", { key, ...change, ...(scope ? { scope } : {}) }),
  /** A held forget taken back, by the hold its forget answered; a scope where the key was said again since keeps the new claim (`kept`). */
  restoreMemory: (hold: number) => post<{ hold: number; restored: number; kept: string[]; moved: { scope: string; to: string }[]; newerHeld?: string[] }>("/api/memory/restore", { hold }),
  /** Approve; with remember, the same shape stops asking; with code, the one-time code typed on the card; `keyed` when a key gave the yes, which the host judges again. */
  approve: (id: number, remember = false, code?: string, keyed = false) =>
    post<{ ok: boolean; message: string; reply?: string; remembered?: boolean; resumed?: false; resumeError?: string; waiting?: number[] }>("/api/approve", {
      id,
      ...(remember ? { remember: true } : {}),
      ...(code !== undefined ? { code } : {}),
      ...(keyed ? { keyed: true } : {}),
    }),
  callers: () => get<{ callers: CallerInfo[] }>("/api/callers"),
  createCaller: (name: string, readTags: string[], writeGlobal: boolean) =>
    post<{ caller: CallerInfo; token: string }>("/api/callers", { name, readTags, writeGlobal }),
  revokeCaller: (id: number) => post<{ id: number; revoked: boolean }>("/api/callers/revoke", { id }),
  devices: () => get<{ devices: PairedDevice[]; settings: ComputerSettings; lan?: LanStatus; push?: PushStatus }>("/api/devices"),
  setPush: (patch: Partial<PushSettings>) => post<PushStatus>("/api/devices/push", patch),
  setComputerSettings: (patch: Partial<ComputerSettings>) => post<ComputerSettings>("/api/devices/settings", patch),
  /** A code for any device, or one that pairs KOS's cloud browser, which is then only ever a session target. */
  deviceCode: (cloud = false) => post<DeviceCode>("/api/devices/pairings", cloud ? { cloud: true } : {}),
  renameDevice: (id: string, name: string) => post<PairedDevice>("/api/devices/rename", { id, name }),
  removeDevice: (id: string) => post<{ removed: string }>("/api/devices/remove", { id }),
  /** The browsers kept signed in with the token, and which is this one. */
  browserSessions: () => get<BrowserSessions>("/api/browser-sessions"),
  /** Keep this browser signed in: KOS sets its cookie for the token this tab just sent, and never for a wrong one. */
  rememberBrowser: () => post<{ session: RememberedBrowser }>("/api/browser-sessions", {}),
  renameBrowser: (id: string, label: string) => post<{ session: RememberedBrowser }>("/api/browser-sessions/rename", { id, label }),
  revokeBrowser: (id: string) => post<{ revoked: string }>("/api/browser-sessions/revoke", { id }),
  /** Forget this browser: KOS revokes its session and takes its cookie back. */
  signOutBrowser: () => post<{ signedOut: string | null }>("/api/browser-sessions/sign-out", {}),
  stopDevice: (id: string) => post<{ stopped: boolean }>("/api/devices/stop", { id }),
  updateDevice: (id: string) => post<{ update: DeviceUpdate }>("/api/devices/update", { id }),
  permissions: () => get<{ rules: PermissionRule[] }>("/api/permissions"),
  revokePermission: (id: number) => post<{ id: number; revoked: boolean }>("/api/permissions/revoke", { id }),
  deny: (id: number) =>
    post<{ ok: boolean; message: string; reply?: string; resumed?: false; resumeError?: string; waiting?: number[] }>("/api/deny", { id }),
  setKill: (halted: boolean) => post<Status>("/api/kill", { halted }),
  /** `sent`: the id it goes by, and `again` when the owner themselves sends it once more; `quote`, what it was said about. `heard`, words a microphone heard rather than the owner typed: whether over KOS's work, and when, for KOS to look back at its own record. */
  message: (text: string, sessionId?: string, attachments?: Attachment[], heard?: HeardMark, sent?: { mid: string; again?: boolean; quote?: { text: string; from: string } }) =>
    post<{
      reply: string;
      /** KOS is halted, and ran nothing. */
      halted?: boolean;
      isCommand?: boolean;
      switchedTo?: string;
      opens?: "tools";
      /** Taken into the turn already running, which answers it too. */
      steered?: boolean;
      /** Dropped while it waited: it does not run. */
      dropped?: boolean;
      /** KOS had it already, by its id: how it stands, and nothing ran again. */
      repeat?: HadMessage;
    }>("/api/message", {
      text,
      takesBack: true,
      ...sent,
      ...(sessionId ? { sessionId } : {}),
      ...(attachments?.length ? { attachments } : {}),
      ...heardAs(heard),
    }),
  /** How messages sent from the dashboard stand, by their ids; one left out never reached KOS. */
  standings: (mids: string[]) => get<{ standings: Record<string, HadMessage> }>(`/api/message/standing?${mids.map((mid) => `mid=${encodeURIComponent(mid)}`).join("&")}`),
  /** Words a Stop took are in the box again: the chat needs no note of them. */
  tookBack: (back: string) => post<{ ok: true }>("/api/message/back", { back }),
  snapshot: (message?: string) =>
    post<{ sha: string | null; excluded: string[] }>(
      "/api/snapshot",
      message ? { message } : {},
    ),
  clear: (sessionId?: string) =>
    post<{ cleared: string }>(
      "/api/clear",
      sessionId ? { sessionId } : {},
    ),
};
