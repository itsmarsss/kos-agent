import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { pipeline, Readable, type Writable } from "node:stream";
import { createReadStream, existsSync, readFileSync, statSync } from "node:fs";
import { execFile } from "node:child_process";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { isIP } from "node:net";
import { basename, extname, join, normalize, relative, resolve, sep } from "node:path";

import { parseHomeLayout,
  CHAT_COMMANDS,
} from "@kos/shared";
import { SDK_ENGINE_NAME } from "../chat/sdkmodels.js";
import { compressible, etagOf, holds, mixesOutsideText, packedFile, packJson } from "./wire.js";
import { anchorOf, askLabel, askView, checkName, namesKos, placePath, type ArtifactKind, type PartAnchor, type TaintSource, isExportFormat, NameError, nameRefusal, isSearchKind, outlineOf, parseChatMode, parseModelPick, placeRun, runHasWords, runPasses, stepMechanics, summarizeAction, taintLine, usesSecret, type AskBar, type AskView, type ChatMode, type FieldRefusal, type RunFilter, type WidgetOutline } from "@kos/shared";
import { approvalExpiry, type PendingAction } from "../ops/approvals.js";
import { detachedAs } from "./decisions.js";
import type { ClaudeCodeStatus, MutationTarget, PageSpec, Widget } from "@kos/shared";

import { backfillWindow, type BackfillWindow } from "../memory/backfill.js";
import { DREAM_JOB, MEMORY_JOB, OBSERVE_JOB } from "../memory/job.js";
import { registeredTables } from "../systems/registered.js";
import { runDisplayQuery } from "../systems/display.js";
import type { Headline } from "../systems/headlines.js";
import { ExportRefusal, ExportUnavailable } from "../systems/artifactexport.js";
import { BridgeRefusal } from "../systems/pagebridge.js";
import { ArtifactTrashed, EditConflict, authoring, type PageRecord, type PageStore } from "../systems/pages.js";
import { askRequest } from "../systems/artifactask.js";
import { anchorRefusal, describeAnchor, pointsBy, wayOf, type AnchorView } from "../systems/artifactfiles.js";
import { NOTE_TEXT_MAX, NoteRefusal, type ArtifactNote } from "../systems/artifactnotes.js";
import { executeMutation, type WidgetEdit } from "../widgets/mutation.js";
import { applyChatSettings, fixedThread, haltRefusal, setBy } from "./chatsettings.js";
import type { Kernel } from "./kernel.js";
import { primarySessionId } from "./session.js";
import { browserLabel, overHttps, sessionCookie, sessionCookiesOf, type BrowserSession, type BrowserSessions, type HeldCookie } from "./browsersessions.js";
import { signUrl, signedUrlValid, signingTtl } from "./signedurl.js";
import { MAINTENANCE } from "./caretaker.js";
import { HOST_KEYS } from "../channels/hostkeys.js";
import { BindingGoneError, StoppedUnreadError } from "../channels/types.js";
import {
  BEHAVIOUR_DEFAULTS,
  BEHAVIOUR_KEY,
  BEHAVIOUR_LIMITS,
  parseBehaviour,
  storedBehaviour,
  type Behaviour,
} from "./behaviour.js";
import { BUILD_SETTINGS_KEY, orchestratorId } from "./kernel.js";
import { FILE_MAX_BYTES, parseAttachments } from "./attachments.js";
import cron from "node-cron";
import type { CreateCronInput, ToolCall } from "../cron/types.js";
import { findMentions, type MentionKind,
  walkFolders,
} from "./mentions.js";
import { } from "./chatcommands.js";
import {
  EFFORTS,
  MODEL_SETTINGS_KEY,
  parseModelSettings,
} from "../models/settings.js";
import { transcribeRouteOf } from "../models/transcribe.js";
import { LIVE_SETTINGS_KEY, parseLiveSettings } from "./liveturn.js";
import { historyEvents, type ChatEvent } from "./transcript.js";
import { kernelSources, SEARCH_LIMIT, searchAll } from "./search.js";
import { isUndone } from "./guarded.js";
import { defaultFilesDeps, handleFilesRoute } from "./filesroutes.js";
import { canReveal, hostOpener, reveal, type Opener } from "./reveal.js";
import { hostFacts } from "./hostfacts.js";
import { barOf } from "../risk/beyondauto.js";
import { fileTainted } from "../risk/untrusted.js";
import { copyEntry, dispositionOf, listDirectory, makeDir, managedPath, readForText, readForView, readImage, readBytes, readPdf, renameEntry, type DirEntry } from "./files.js";
import { listSites, listSitesFor, sitesBaseUrl, PROJECTS_DIR } from "../sites/server.js";
import { parseRates, rateProblem, sumSpend, windowFor, RATES_KEY, type Rates, type SpendSummary } from "../ops/spend.js";
import { spendWindow, type SpendWindow } from "../ops/spendwindow.js";
import { isLooseOrigin, LOOSE_SPAN_MS, looseSteps, runSteps, SEARCH_BUDGET_MS, SEARCH_SCAN_MAX, timeline, TIMELINE_PAGE, timelineRuns, type RunTest, type TimelineStep } from "../ops/timeline.js";
import type { CronJob } from "../cron/types.js";
import type { FailingJob } from "../ops/health.js";
import { readSkills, skillHashNow, type SkillRecord } from "../skills/manifest.js";
import { importPage, listPages, readPage } from "../memory/pages.js";
import { applyResolution, describeReview } from "../memory/resolve.js";
import type { ReviewItem } from "../memory/review.js";
import { parseFaceLook, ROLE_NAME, type Role, type RoleRecord } from "../agents/roles.js";
import type { BlobJob } from "../tools/agents.js";
import { saidText, type ModelMessage } from "../models/types.js";
import { mayRead, oddGrantTags } from "../memory/callers.js";
import { FORGET_HOLD_MS, GLOBAL_SCOPE, normalizeKey, RenameError, TAG_LONGEST, TAGS_MOST, tagOk, callerScope, type Fact } from "../memory/facts.js";
import { MODULES_KEY, parseModuleSettings, pinModule, readWorkspaceModules, repinModule, runnableModules, withModuleEnabled, type ModulePin } from "../modules/workspace.js";
import { instantiateBlueprint } from "../modules/blueprint.js";
import { installModule, removeModule, updateModule } from "../modules/install.js";
import { originOf, UpdateAsk } from "../modules/source.js";
import { SKILLS_KEY, parseSkillSettings, withSkillEnabled, type SkillSettings } from "../skills/settings.js";
import {
  blobOf,
  isProjectChat,
  projectConversationId,
  type Conversation,
  type ConversationKind,
} from "./conversations.js";
import { parseUpload, writeFileInto, writeProjectFile } from "./uploads.js";
import { installSkill, removeSkill, updateSkill } from "../skills/install.js";
import {
  MCP_PICKS,
  type PickPlaces,
  SKILL_SOURCES,
  listGithubSkills,
  mcpConfigFor,
  mcpNameFor,
  parseSourceShorthand,
  pickConfig,
  searchGithubSkillRepos,
  searchRegistry,
  type Fetch,
  type McpListing,
  type SkillListing,
} from "../catalog/catalog.js";
import { DEFAULT_SEARCH } from "@kos/browser";
import { connectionsRoute } from "../connections/routes.js";
import { calendarRoute } from "../calendar/index.js";
import { readMcpConfig, removeMcpServer, serversFromJson, setMcpServerEnabled, upsertMcpServers } from "../tools/mcp.js";
import { RETENTION_DEFAULTS, RETENTION_KEY, cronSessionId, historySize, picturesIn } from "./session.js";

/** Where the owner's home arrangement lives. */
export const HOME_LAYOUT_KEY = "home.layout";
import { saveProfile } from "./profile.js";
import { isInside, isWritableKey, WRITABLE_SETTINGS } from "../secrets/envfile.js";
import { keyStoreOf, KeyStoreError, maskedKeys, saveSettingsKeys } from "../secrets/keystore.js";
import type { Verifiers } from "../secrets/verifiers.js";
import type { KosVersion } from "../update/version.js";
import { contextWindowFor } from "../models/windows.js";

export interface ApiRequest {
  method: string;
  path: string;
  body?: unknown;
  /** Raw URL path including query string for token checks if needed. */
  url?: string;
  headers?: Record<string, string | string[] | undefined>;
  /** The address of the socket the request came on: the client's, or a proxy's in front of KOS. */
  peer?: string;
}

export interface ApiResponse {
  status: number;
  body: unknown;
  headers?: Record<string, string>;
}

/** A refused change: a name refused by the one name check carries its field, so the form shows it there; anything else, its sentence. */
function refusedWith(err: unknown, status = 400): ApiResponse {
  if (err instanceof NameError) return { status, body: nameRefusal(err.check) };
  return { status, body: { error: err instanceof Error ? err.message : String(err) } };
}

/** How a surface the owner configured came up, and why not when it did not. */
export interface SurfaceState {
  state: "watching" | "skipped" | "failed";
  detail?: string;
}

export interface DaemonMeta {
  /** Process id of the multi-modal host (kos start). */
  pid?: number;
  /** Discord adapter is connected. */
  discord?: boolean;
  /** Cron scheduler is running. */
  cron?: boolean;
  workspace?: string;
  /** iMessage, when the owner named a thread: watching, or why not. */
  imessage?: SurfaceState;
}

/**
 * Routes a package outside the kernel answers, under a prefix of its own.
 *
 * Everything under the prefix is the owner's and sits behind the dashboard
 * token like any route, except the `open` paths: those carry their own proof
 * (a one-time code, a signature) for a caller that has no token to send.
 */
export interface ApiExtension {
  prefix: string;
  open?: string[];
  handle(req: ApiRequest): Promise<ApiResponse | undefined> | ApiResponse | undefined;
}

export interface DashboardServerOptions {
  /** What shows a file in the Mac's Finder (reveal.ts): the host's own unless a test gives another. */
  opener?: Opener;
  /** Whether KOS runs in the container (hostfacts.ts): the host's own answer unless a test gives another. */
  contained?: boolean;
  /** Directory of built UI assets (vite dist). When set, non-/api paths are served. */
  staticDir?: string;
  /** How the catalogue reaches GitHub and the MCP registry. The platform's fetch unless a test says otherwise. */
  fetch?: Fetch;
  /**
   * Optional bearer/token for every API route, reads included. When set,
   * requests must send `Authorization: Bearer <token>` or `x-kos-token: <token>`.
   */
  token?: string;
  /**
   * Browsers the owner signed in with the token and asked KOS to remember:
   * their cookie counts as the token from the dashboard's own page. Set only
   * beside a token.
   */
  sessions?: BrowserSessions;
  /**
   * The secret an outside service sends to fire a job by name through
   * `POST /api/hooks/<name>`. Its own secret, not the dashboard token: a
   * hook caller can start a job the owner wrote and nothing else. Unset
   * means the check below, when there is one.
   */
  hookSecret?: string;
  /** Checks of secrets KOS only compares (the hook secret set from Settings), never the values. */
  verifiers?: Verifiers;
  /** Bind policy hint for logs; enforcement is host-level. Default loopback. */
  host?: string;
  /** Hosted-mode metadata for /api/health and /api/status (daemon). */
  meta?: DaemonMeta;
  /**
   * The commit KOS was built from, and a newer one whose checks passed when
   * the VM's updater has seen one (update/files.ts), for /api/status: the
   * sidebar and Settings, System show it. Read on each status, since the
   * updater's file changes while KOS runs. Absent when nothing says.
   */
  version?: () => (KosVersion & { available?: { sha: string; count: number | null; held: string[] } }) | null;
  /** Which Claude Code the SDK engine and builds run, its version, and why not when it cannot run (builds/claudecode.ts), for /api/status. */
  claudeCode?: () => ClaudeCodeStatus | undefined;
  /** The command that turns KOS's launchd agent back on, when something turned it off, for /api/status. */
  serviceTurnedOff?: () => string | undefined;
  /**
   * The dotenv file this host reads, so the settings page can write it. Must
   * be outside the workspace; writing is refused otherwise.
   */
  envPath?: string;
  /**
   * Explicit cross-origin allowlist. The dashboard is same-origin (the server
   * serves the built UI itself), so this is empty by default and no CORS
   * headers are sent; a wildcard would let any page in the browser reach the
   * loopback daemon.
   */
  allowedOrigins?: string[];
  /**
   * An inbound text, posted by the SMS provider to POST /api/sms/inbound.
   * Verified by the provider's signature rather than the dashboard token,
   * which the provider cannot send. Unset means the route does not exist.
   */
  smsInbound?: (input: { url: string; params: Record<string, string>; signature: string | undefined }) => Promise<boolean>;
  /** Routes answered by packages outside the kernel. */
  extensions?: ApiExtension[];
  /**
   * The proof a change comes from KOS's own dashboard page: made at each
   * boot, written into the page this server serves, and asked of every
   * request that changes something (`x-kos-write`), token or none. It is
   * never in the environment, so no program KOS runs is handed it, and a
   * local program that is not a browser no longer passes for the owner.
   * Unset (a test, the phone's relay, which its line proves), it is not asked.
   */
  writeKey?: string;
  /**
   * Changes need the dashboard token and nothing else will do: the host runs
   * in the container, where the agent's own programs share loopback with
   * KOS, so a key served in the page would be theirs to read too.
   */
  tokenForWrites?: boolean;
  /**
   * The names KOS is reached by (localhost, the bound host, its public and
   * LAN names), for the Host check that stops a page whose name was rebound
   * onto this machine. An address given as an IP is always taken: a
   * rebinding needs a name.
   */
  hostNames?: string[];
}

/** The header the dashboard sends its write key in, and the page's meta that carries it. */
export const WRITE_KEY_HEADER = "x-kos-write";
export const WRITE_KEY_META = "kos-write";

/** Widget types that may carry a guarded mutation target. */
const WRITE_CAPABLE = new Set(["list", "card", "form"]);

/**
 * The dashboard backend as a pure request handler (no socket), so it is
 * testable without binding a port. It exposes the control-tower view of KOS
 * (status, approvals, projects, activity, crons, failed runs) plus controls
 * (approve/deny, kill switch, prompt box), page specs, and read-only display
 * queries.
 */
/** How long Run now not waited on gives a job to be turned away before it is answered as under way. */
const FIRE_SETTLE_MS = 50;

const HOOKS_PREFIX = "/api/hooks/";
const CALLER_PREFIX = "/api/caller/";
const PROJECTS_PREFIX = "/api/projects/";

/** `/api/projects/<slug>/<action>`, the routes that act on one project. */
function projectRoute(path: string): { slug: string; action: string } | undefined {
  if (!path.startsWith(PROJECTS_PREFIX)) return undefined;
  const parts = path.slice(PROJECTS_PREFIX.length).split("/");
  if (parts.length !== 2 || !parts[0] || !parts[1]) return undefined;
  return { slug: decodeURIComponent(parts[0]), action: parts[1] };
}

type Activity = "working" | "needs-you" | "error" | "idle";

/**
 * A conversation as the dashboard lists it: what it is, so the list can
 * group it and refuse to rename what is not the owner's, and what it is
 * doing. Without the second a thread mid-turn or sitting on an approval
 * looks exactly like one with nothing happening, and the only way to find
 * out was to open it.
 */
function conversationLabeller(
  kernel: Kernel,
): (c: Conversation) => Conversation & { kind: ConversationKind; activity: Activity; unread: boolean; blob?: string; lastError?: string; queued?: number; mode?: ChatMode } {
  const busy = new Set(kernel.busyConversations());
  // Ask is said by saying nothing: only a chat in Auto carries its mode.
  const held = kernel.modes.kept();
  const auto = new Set(kernel.modes.autoChats());
  // Auto that ran out, or was ended by a halt thrown elsewhere, is dropped as it is listed, which moves the chat's
  // settings version: a row read before that carries the count from before it, so those are read again.
  const lapsed = new Set(held.filter((id) => !auto.has(id)));
  // Messages waiting behind the turn running in each, from any surface:
  // Discord says "queued" on the message itself, and the list says it here.
  const queued = kernel.pending.counts();
  const waiting = new Set(
    kernel.approvals
      .pending()
      .map((a) => a.conversationId)
      .filter((id): id is string => typeof id === "string"),
  );
  const failed = kernel.failedConversations();
  // What the owner set about each agent's face, so a thread that runs as a
  // role carries the look wherever the list draws it.
  const faces = new Map(kernel.roles.list().roles.map((r) => [r.name, r.face ?? {}]));
  return (c) => {
    // A thread whose last turn threw is red until something happens in it:
    // the owner would otherwise find a half-answer with nothing to say why.
    const activity: Activity = busy.has(c.id)
      ? "working"
      : waiting.has(c.id)
        ? "needs-you"
        : failed.has(c.id)
          ? "error"
          : "idle";
    const kind = kernel.kindOf(c);
    // A blob's work for a project that asked: the blob's while the blob exists, so it is listed under the blob.
    const blob = kind === "chat" ? blobOf(c, kernel.standing) : null;
    return {
      ...c,
      ...(lapsed.has(c.id) ? { settingsVersion: kernel.conversations.get(c.id)?.settingsVersion ?? c.settingsVersion } : {}),
      kind,
      // Whether the owner may rename it, as the rename itself is judged: a surface draws the name's field from this.
      renamable: fixedThread(kernel, c) === null,
      // Who sets its brief or tools in the owner's place, when someone does: a surface shows those held, not the chat's to change.
      ...(setBy(kernel, c) ? { setBy: setBy(kernel, c) } : {}),
      activity,
      ...(blob ? { blob } : {}),
      // Touched since the owner last opened it, on any surface.
      unread: c.updatedAt > (c.readAt ?? 0),
      ...(activity === "error" ? { lastError: failed.get(c.id) } : {}),
      ...(c.role && faces.has(c.role) ? { face: faces.get(c.role) } : {}),
      ...(queued[c.id] ? { queued: queued[c.id] } : {}),
      ...(auto.has(c.id) ? { mode: kernel.chatMode(c.id) } : {}),
      // Its own model on the chat engine, when it picked one; none follows the default.
      ...(kernel.modelPicks.of(c.id) ? { modelPick: kernel.modelPicks.of(c.id) } : {}),
      // Its history holds text the owner did not write: the header says so and offers to trust it again.
      ...(taintLine(kernel.chatTaint(c.id)) ? { tainted: taintLine(kernel.chatTaint(c.id)) } : {}),
      // A browsing grant is live: the header names its sites and offers to end it.
      ...(kernel.browsing(c.id) ? { browsing: kernel.browsing(c.id) } : {}),
    };
  };
}

/**
 * Each failure with the chat where KOS is looking into it, when there is
 * one, so the inbox can say "KOS is on it" rather than offer to start a
 * second look at the same thing.
 */
/**
 * A pending ask as every approval surface draws it: who asks, the action in
 * words with its ids named, and, where those words are the model's account
 * of a step, the actions it would take. A yes is given for those.
 */
interface PendingCard extends Omit<PendingAction, "secret">, AskView {
  asksAlways?: true;
  /** Why only its button decides it, whatever the chat's mode; null when nothing bars it. */
  barred: AskBar | null;
  /** Its name in a list: a verb and its object, in KOS's words, never the model's (askLabel). */
  label: string;
  /** When it lapses if nobody decides, so every card can count down to it. */
  expiresAt: number;
  asker?: string;
  summary: string;
  mechanics?: string;
}

/** Stored arguments as their object, or nothing to read when they are not JSON. */
function parsedArgs(args: string): unknown {
  try {
    return JSON.parse(args) as unknown;
  } catch {
    return undefined;
  }
}

/**
 * Where a decision through the API was taken: the command line when it says
 * so, else the dashboard. Only those two: both decide any ask, so naming one
 * moves no ask past a check, and the record keeps the surface pressed.
 */
function apiSurface(body: Record<string, unknown>): "cli" | "dashboard" {
  return body.via === "cli" ? "cli" : "dashboard";
}

/**
 * Why an ask is decided only by its button, or null for one a key may
 * decide (risk/beyondauto.ts, `barOf`, an allow-list): the asking turn's
 * own judgment kept on the ask, joined with the tool's rules read again now
 * (outside the turn, so a second look and never the only one). A tool KOS
 * does not know, or one whose rules cannot be read here, is barred.
 */
function barredFor(kernel: Kernel, a: PendingAction): AskBar | null {
  const parsed = parsedArgs(a.args);
  const input = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  const place = landingOf(kernel, a, input);
  const facts = {
    judged: a.assessed,
    ...(a.beyondAuto ? { asked: a.reason ?? "" } : {}),
    secret: a.secret !== null,
    tainted: a.heldByTaint || (a.taint?.length ?? 0) > 0,
    ...(place ? { place } : {}),
    ...(a.againOf !== null ? { again: true } : {}),
  };
  if (!kernel.registry.has(a.tool)) return barOf(a.tool, input, facts) ?? { reason: "a tool KOS does not know now", category: "unknown" };
  let beyond: string | undefined;
  try {
    beyond = kernel.registry.classify(a.tool, input).beyondAuto;
  } catch {
    return { reason: "its rules could not be read for this ask", category: "unknown" };
  }
  return barOf(a.tool, input, { ...facts, beyond });
}

/**
 * Where a file call lands, read now from the asking chat's own folder: in
 * it or not (the workspace root's chat has none of its own), and whether
 * something is there already. A path that cannot be read is taken as there.
 */
function landingOf(kernel: Kernel, a: PendingAction, input: Record<string, unknown>): { inHome: boolean; exists: boolean } | undefined {
  if (!a.tool.startsWith("files.") || typeof input["path"] !== "string") return undefined;
  const home = kernel.fileHome(a.conversationId ?? undefined);
  const placed = placePath(home, input["path"], kernel.workspace.root);
  const inHome = home.folder !== "" && !placed.outside && !placed.path.split("/").includes("..");
  let exists = true;
  try {
    exists = existsSync(kernel.workspace.resolve(placed.path));
  } catch {
    exists = true;
  }
  return { inHome, exists };
}

function pendingView(kernel: Kernel, a: PendingAction): PendingCard {
  const names = (kind: string, id: string): string | undefined => kernel.labelFor(kind, id);
  const where = kernel.actionHome(a.conversationId);
  const mechanics = stepMechanics(a.tool, a.args, HOST_KEYS);
  // The card's own layout, for a surface that cannot read the arguments itself (KOS for iPhone).
  const asksAlways = usesSecret(a.tool, parsedArgs(a.args));
  const { secret, ...action } = a;
  const detached = detachedAs(a, kernel.registry.detached(a.tool));
  const barred = barredFor(kernel, a);
  const againAt = a.againOf !== null ? kernel.approvals.firstAskedAt(a.id) : undefined;
  const view = askView({ ...(againAt !== undefined ? { againAt, timeZone: kernel.profile.timezone } : {}), tool: a.tool, args: a.args, reason: a.reason, rule: a.rule, ...(a.yours ? { yours: true } : {}), asksAlways, ...(a.beyondAuto ? { beyondAuto: true } : {}), ...(a.fullAccess ? { fullAccess: true } : {}), ...(detached ? { detached } : {}), taint: a.taint, heldByTaint: a.heldByTaint, targets: a.targets, secret, names, where, platform: HOST_KEYS });
  return {
    ...action,
    // It places a secret: asked about every time, never remembered.
    ...(asksAlways ? { asksAlways: true } : {}),
    asker: kernel.askerOf(a.conversationId)?.name,
    barred,
    label: askLabel({ tool: a.tool, args: a.args, rule: a.rule, secret, barred }),
    expiresAt: approvalExpiry(a, kernel.behaviour(), kernel.approvals.isAwaited(a.id)),
    summary: summarizeAction(a.tool, a.args, names, where, HOST_KEYS, a.targets ?? undefined),
    ...(mechanics ? { mechanics } : {}),
    ...view,
  };
}


/** A decided ask as the Inbox lists it: in words, who asked, and none of the arguments. */
function decidedView(kernel: Kernel, a: PendingAction): Omit<PendingAction, "args"> & { asker?: string; summary: string; label: string } {
  const { args, ...rest } = a;
  return {
    ...rest,
    asker: kernel.askerOf(a.conversationId)?.name,
    label: askLabel({ tool: a.tool, args, rule: a.rule, secret: a.secret }),
    summary: summarizeAction(a.tool, args, (kind, id) => kernel.labelFor(kind, id), kernel.actionHome(a.conversationId)),
  };
}

function withFixes(
  kernel: Kernel,
  failing: FailingJob[],
): (FailingJob & { fixing?: { conversationId: string; activity: Activity } })[] {
  const label = conversationLabeller(kernel);
  return failing.map((f) => {
    const id = kernel.fixFor(f.label);
    const chat = id ? kernel.conversations.get(id) : undefined;
    return chat ? { ...f, fixing: { conversationId: chat.id, activity: label(chat).activity } } : f;
  });
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** Skill listings, kept an hour: a folder of skills changes rarely and GitHub counts every read. */
const CATALOG_TTL_MS = 60 * 60 * 1000;
const catalogCache = new Map<string, { at: number; skills: SkillListing[] }>();

/**
 * Each project as a node on the home page's map: how many threads it has,
 * how many are working or waiting on the owner, and how many jobs run for
 * it. Counted here because the browser only gets ten chats.
 */
function projectMap(
  kernel: Kernel,
  threads: (Conversation & { activity: Activity })[],
): { slug: string; threads: number; working: number; needsYou: number; jobs: number }[] {
  const jobs = new Map<string, number>();
  for (const job of kernel.crons.list()) {
    if (job.enabled && job.projectSlug) jobs.set(job.projectSlug, (jobs.get(job.projectSlug) ?? 0) + 1);
  }
  return kernel.manifest.list().map((p) => {
    const mine = threads.filter((c) => isProjectChat(c, p.slug, kernel.standing));
    return {
      slug: p.slug,
      threads: mine.length,
      working: mine.filter((c) => c.activity === "working").length,
      needsYou: mine.filter((c) => c.activity === "needs-you").length,
      jobs: jobs.get(p.slug) ?? 0,
    };
  });
}

/** How many of a job's last runs its sheet lists. */
const JOB_RUNS_SHOWN = 5;

/** What a job's runs have cost: over its life (or a window), and the last run on its own. */
interface JobSpend extends SpendSummary {
  /** Finished runs on record, whatever their outcome. */
  runs: number;
  last?: SpendSummary;
}

/** Past any instant usage is recorded at: a window's open end. */
const NO_END = Number.MAX_SAFE_INTEGER;

/**
 * What a job has cost, from its thread's usage, priced call by call
 * (`sumSpend`): its runs over its life, or those started from `since`, and
 * the last run between its own start and end, so a self-prompt job and a
 * script job can be held side by side. A job that has run and made no model
 * call is the script job, and its zero calls are the saving.
 */
function jobSpend(kernel: Kernel, job: CronJob, rates: Rates, since = 0): JobSpend | undefined {
  const ref = String(job.id);
  const runs = kernel.runs.countFinished("cron", ref, since);
  if (runs === 0) return undefined;
  // A blob's job runs in the blob's own thread, which the owner talks in
  // too: there only the job's own runs count, each between its start and
  // end, every one of them, in one query. Read off the job's id alone, a
  // blob's job read as no model turn.
  const thread = kernel.jobPlace(job);
  const own = thread === cronSessionId(job.id);
  const all = kernel.spend.slices(since, NO_END, own ? { in: thread } : { in: thread, runs: { kind: "cron", ref, since } });
  const [last] = kernel.runs.finishedFor("cron", ref, 1, since);
  return {
    runs,
    ...sumSpend(all, rates),
    ...(last ? { last: sumSpend(kernel.spend.slices(last.startedAt, (last.finishedAt ?? NO_END - 1) + 1, { in: thread }), rates) } : {}),
  };
}

/** Home's spend card: the last seven days, as Usage reckons them. */
function homeSpend(kernel: Kernel): { models: SpendWindow["models"]; byDay: SpendWindow["byDay"]; dates: string[]; zoneUnknown: boolean } {
  const week = spendWindow(kernel.spend, parseRates(kernel.settings.get(RATES_KEY)), kernel.profile.timezone, 7);
  return { models: week.models, byDay: week.byDay, dates: week.dates, zoneUnknown: week.zoneUnknown };
}

/** A script promoted whose files are as they were then: it runs without asking. */
function promotedAsIs(kernel: Kernel, settings: SkillSettings, skill: SkillRecord): boolean {
  const hash = settings.promoted[skill.manifest.name];
  return hash !== undefined && hash === skillHashNow(kernel.workspace, skill);
}

/** A project's own skills: the ones made for it by name, each with whether it is on and, for a script, promoted. */
function skillsFor(kernel: Kernel, slug: string): { name: string; kind: "script" | "prompt"; description: string; file: string; enabled: boolean; promoted: boolean }[] {
  const settings = parseSkillSettings(kernel.settings.get(SKILLS_KEY));
  return readSkills(kernel.workspace)
    .skills.filter((s) => s.manifest.projects?.includes(slug))
    .map((s) => ({
      name: s.manifest.name,
      kind: s.manifest.kind,
      description: s.manifest.description,
      file: s.file,
      enabled: !settings.disabled.includes(s.manifest.name),
      promoted: promotedAsIs(kernel, settings, s),
    }));
}

/** Runs due in the next day, soonest first, for a timeline of what is coming. */
function upcomingRuns(kernel: Kernel, now: number): { id: number; name: string; at: number }[] {
  // Working out when every schedule next runs is the dearest part of the Overview's read, and the answer only changes
  // with a schedule or the minute: kept until either does.
  const jobs = kernel.crons.list().filter((job) => job.enabled);
  const sig = `${Math.floor(now / 60_000)}|${jobs.map((j) => `${j.id}:${j.name}:${j.schedule}`).join("|")}`;
  const kept = upcomingKept.get(kernel);
  if (kept?.sig === sig) return kept.runs;
  const out: { id: number; name: string; at: number }[] = [];
  for (const job of jobs) {
    for (const at of kernel.cronNextRuns(job.id, 24)) {
      if (at > now + DAY_MS) break;
      out.push({ id: job.id, name: job.name, at });
    }
  }
  const runs = out.sort((a, b) => a.at - b.at);
  upcomingKept.set(kernel, { sig, runs });
  return runs;
}
const upcomingKept = new WeakMap<Kernel, { sig: string; runs: { id: number; name: string; at: number }[] }>();

/** The top of a project's folder. A project with no folder yet has no files, not an error. */
function projectFiles(kernel: Kernel, slug: string): DirEntry[] {
  try {
    return listDirectory(kernel.workspace, `${PROJECTS_DIR}/${slug}`);
  } catch {
    return [];
  }
}

/** Every module the workspace has, with whether it is on and whether its server came up. */
function modulesReport(kernel: Kernel): {
  modules: Record<string, unknown>[];
  invalid: { name: string; reason: string }[];
  builtins: { name: string; description: string; enabled: boolean }[];
} {
  const { modules, invalid } = readWorkspaceModules(kernel.workspace);
  const settings = parseModuleSettings(kernel.settings.get(MODULES_KEY));
  // On is on and unchanged: a module whose folder changed since is shown off, to be switched on again.
  const on = new Set(runnableModules(kernel.workspace, settings));
  const status = kernel.mcp.status();
  return {
    modules: modules.map((m) => {
      const { blueprint, ...manifest } = m.manifest;
      return {
        ...manifest,
        dir: m.dir,
        enabled: on.has(m.manifest.name),
        ...(settings.enabled.includes(m.manifest.name) && !on.has(m.manifest.name) ? { changed: true } : {}),
        ...(status[m.manifest.name] ?? {}),
        ...(blueprint
          ? {
              blueprint: {
                type: blueprint.type,
                instancing: blueprint.instancing,
                schema: blueprint.schema.length,
                pages: blueprint.pages.length,
                jobs: blueprint.jobs.length,
                instances: kernel.manifest.listByModule(m.manifest.name).map((p) => ({ slug: p.slug, name: p.name, status: p.status })),
              },
            }
          : {}),
      };
    }),
    invalid,
    builtins: kernel.builtins(),
  };
}

/**
 * Memory at a glance: how much it holds, what it has not read, what it is
 * waiting on the owner for, and whether its jobs are on. The home page draws
 * this; the Memory page has the detail.
 */
function memoryReport(kernel: Kernel): {
  claims: number;
  unread: number;
  extraction: boolean;
  decisions: number;
  jobs: { id: number; name: string; enabled: boolean; lastRunAt: number | null }[];
  lastRead: { at: number; failed: boolean } | null;
} {
  const read = kernel.runs.lastOf("memory.extract");
  const mine = new Set([MEMORY_JOB, DREAM_JOB, OBSERVE_JOB]);
  return {
    claims: kernel.facts.all(kernel.profile.ownerId).length,
    unread: kernel.extractor.pending().count,
    extraction: kernel.behaviour().memoryExtraction,
    decisions: kernel.review.pending().length,
    jobs: kernel.crons
      .list()
      .filter((j) => mine.has(j.name))
      .map((j) => ({ id: j.id, name: j.name, enabled: j.enabled, lastRunAt: j.lastRunAt ?? null })),
    // The background read's last go, so "reading" is never said beside a pile it keeps failing on.
    lastRead: read ? { at: read.startedAt, failed: read.status === "error" } : null,
  };
}

/**
 * An attachment stored before its path was kept with it still has its file
 * under the chat's uploads folder; the page can open it as itself once told where.
 */
function withKeptPaths(kernel: Kernel, conversationId: string, events: ChatEvent[]): ChatEvent[] {
  return events.map((e) =>
    "attachments" in e && e.attachments
      ? {
          ...e,
          attachments: e.attachments.map((a) => {
            if (a.path) return a;
            const path = kernel.keptPathOf(conversationId, a.name);
            return path ? { ...a, path } : a;
          }),
        }
      : e,
  );
}

/** A channel on the server as a thing to name: with whose home it is, in words, and where it opens. */
export interface KnownChannel {
  id: string;
  name: string;
  url?: string;
  category?: string;
  bound?: string;
  /** What the chat it is the home of is called. */
  home?: string;
  audience?: string;
}

/** The server's text channels as KOS last saw them; none when KOS lives in no server. */
function knownChannels(kernel: Kernel): KnownChannel[] {
  return (kernel.discord?.known() ?? []).map((p) => ({
    id: p.id,
    name: p.name,
    ...(p.url ? { url: p.url } : {}),
    ...(p.category ? { category: p.category } : {}),
    ...(p.bound ? { bound: p.bound, home: kernel.titleOf(p.bound) } : {}),
    ...(p.audience ? { audience: p.audience } : {}),
  }));
}

/**
 * A stream answered: the file read from disk to the socket, and the file
 * closed whichever ends first, a read that fails or a client that leaves.
 */
export function streamTo(body: Readable, res: Writable): void {
  pipeline(body, res, () => {
    // An abort or a failed read ends both; there is no one left to tell.
  });
}

/** Words a page's microphone heard, as every surface marks them (channels/types.ts). */
interface HeardHow {
  spoken: true;
  duringSession?: true;
}

/**
 * Whether a send says its words were heard, not typed: `voice`, true and
 * nothing else, as a device's `chat.send` has it. It only tightens: heard
 * words are no command, and where any were heard while KOS worked a device
 * of the owner's, by the page's word or the host's own record, the turn
 * that takes them is tainted. A send without it is typed, as it ever was.
 */
function heardIn(kernel: Kernel, body: Record<string, unknown>): HeardHow | undefined {
  if (body["voice"] !== true) return undefined;
  return { spoken: true, ...(body["duringSession"] === true || kernel.heardOverWork(body["heardAgo"]) ? { duringSession: true } : {}) };
}

/**
 * The owner's words as a turn in a thread: a project's, KOS's own at the
 * root, or any other (a blob's, a chat's). Only the owner holds the API, from
 * the dashboard, the extension or a device, so these are their own words.
 */
async function ownerTurn(kernel: Kernel, sessionId: string, text: string, { userId = kernel.profile.ownerId, attachments, tainted, replyNote, live, heard }: { userId?: string; attachments?: ReturnType<typeof parseAttachments>; tainted?: TaintSource[]; replyNote?: { artifact: string; note: number }; live?: boolean; heard?: HeardHow | undefined } = {}): ReturnType<Kernel["handleMessage"]> {
  // Asked to be live, a thread still goes through its own door: a project's and KOS's own are run as theirs, never as a plain chat.
  const extra = { ...(attachments ? { attachments } : {}), ...(tainted?.length ? { tainted } : {}), ...(replyNote ? { replyNote } : {}), ...(live ? { live: true } : {}), ...heard };
  if (sessionId.startsWith("project:")) return kernel.handleProjectTurn(sessionId.slice("project:".length), text, { channel: "dashboard", ...extra, owner: true });
  if (sessionId === orchestratorId(kernel.profile.ownerId)) return kernel.handleOrchestratorTurn(text, { channel: "dashboard", ...extra, owner: true });
  return kernel.handleMessage(text, { sessionId, userId, ...extra, owner: true });
}

/** Where a request about an artifact goes: the chat that owns it (its project's, its blob's thread, KOS at the root); none for a removed blob's, which KOS no longer changes. */
function owningThread(kernel: Kernel, record: PageRecord): string | undefined {
  if (record.blobRemoved) return undefined;
  if (record.projectSlug) return `project:${record.projectSlug}`;
  if (record.blob) return `agent:${record.blob}`;
  return primarySessionId(kernel.profile.ownerId);
}

/**
 * The owner's words about an artifact as the request its owning chat gets
 * (artifactask.ts), with the place they pointed at read from its files; or
 * the answer that refuses it. The place is an id the dashboard sends, checked
 * here as anchorOf checks one, never words from the artifact's frame.
 */
function artifactRequest(kernel: Kernel, id: string, text: unknown, anchorGiven: unknown, note?: number): { session: string; request: string; version: number; tainted: TaintSource[] } | ApiResponse {
  const got = kernel.pages.get(id);
  const view = got?.kind === "html" ? kernel.pages.view(id) : undefined;
  if (!got || !view) return { status: 404, body: { error: "artifact not found" } };
  if (got.record.trashedAt !== undefined) return { status: 409, body: { error: "this artifact is in the trash; restore it to ask KOS about it" } };
  const session = owningThread(kernel, got.record);
  if (!session) return { status: 409, body: { error: "the blob that made this artifact was removed, so KOS no longer changes it" } };
  const words = typeof text === "string" ? text.trim() : "";
  if (!words) return { status: 400, body: { error: "say what to ask KOS" } };
  if (words.length > NOTE_TEXT_MAX) return { status: 400, body: { error: `a request is at most ${NOTE_TEXT_MAX} characters` } };
  const anchor = placeIn(view, anchorGiven);
  if (typeof anchor === "string") return { status: 400, body: { error: anchor } };
  const at = anchor ? { anchor, view: describeAnchor(view.kind, view.files, anchor) } : undefined;
  const request = askRequest({ words, artifact: { id, kind: view.kind }, version: view.version, ...(at ? { at } : {}), ...(note !== undefined ? { note } : {}) });
  // The ids in it are the artifact's own text, and the owner asks about what it says: the turn starts as having read it.
  return { session, request, version: view.version, tainted: [{ kind: "artifact", where: id }] };
}

/** A place as the dashboard sends one: none for the whole artifact, or an id of the kind's own way of pointing that the artifact holds now; else why not. */
function placeIn(view: { kind: ArtifactKind; files: Record<string, string> }, given: unknown): PartAnchor | null | string {
  if (given === undefined || given === null) return null;
  const anchor = anchorOf(given);
  if (!anchor) return "a place is a part's id, a tab's with its range, or an element's id";
  return anchorRefusal(view.kind, view.files, anchor) ?? anchor;
}

/** An artifact's notes, each pinned one with its place in KOS's words and whether that place is still there. */
function notesOf(kernel: Kernel, id: string): (ArtifactNote & { place?: AnchorView })[] {
  const view = kernel.pages.view(id);
  // A version KOS made that the artifact stands undone from now: its newest version is a restore of one from before it. Read from the present, so a later change or a restore of it again lifts it.
  const latest = kernel.pages.history(id).at(-1);
  const undone = (v: number): boolean => !!latest && latest.version > v && latest.by?.kind === "restore" && latest.by.from < v;
  return kernel.notes.list(id).map((raw) => {
    const note = { ...raw, replies: raw.replies.map((r) => (r.version !== undefined && undone(r.version) ? { ...r, undone: true as const } : r)) };
    if (!note.anchor || !view) return note;
    const place = describeAnchor(view.kind, view.files, note.anchor);
    // A part since removed is still called what it was called.
    return { ...note, place: place.present || !note.label ? place : { ...place, label: note.label } };
  });
}

/** The owner's yes to an update that asked first: the word the ask gave. */
const yesOf = (body: Record<string, unknown>): { yes?: string } => (typeof body.yes === "string" ? { yes: body.yes } : {});

export async function handleApiRequest(
  kernel: Kernel,
  req: ApiRequest,
  options: DashboardServerOptions = {},
): Promise<ApiResponse> {
  const { method, path } = req;
  const body = (req.body ?? {}) as Record<string, unknown>;
  const ok = (b: unknown): ApiResponse => ({ status: 200, body: b });

  if (method === "OPTIONS") {
    return { status: 204, body: null };
  }

  /*
   * An inbound hook: an outside service firing a job by name.
   *
   * Ahead of the dashboard token on purpose. The caller holds a secret made
   * for this and nothing else; it opens no read and no other route. The
   * body is ignored, so a caller can start a job the owner already wrote
   * but cannot put words in it. The reply comes before the run: a webhook
   * sender gives up in seconds, a self-prompt can take minutes, and the
   * run reports to health the way a scheduled one does.
   */
  if (path.startsWith(HOOKS_PREFIX)) {
    if (method !== "POST") return { status: 405, body: { error: "POST only" } };
    if (!hooksOn(options)) {
      return { status: 403, body: { error: "hooks are off: set a hook secret in Settings, or KOS_HOOK_SECRET" } };
    }
    if (!hookAuthorized(req, options)) {
      return { status: 401, body: { error: "unauthorized" } };
    }
    const name = decodeURIComponent(path.slice(HOOKS_PREFIX.length));
    const job = kernel.crons.list().find((c) => c.name === name);
    if (!job) return { status: 404, body: { error: "no such job" } };
    if (!job.enabled) return { status: 409, body: { error: `${job.name} is paused` } };
    void kernel.fireCron(job.id).catch((err: unknown) => {
      console.error(`hook ${job.name}: ${err instanceof Error ? err.message : String(err)}`);
    });
    return { status: 202, body: { accepted: job.name } };
  }

  /*
   * A caller: another program with its own token and its own scope.
   *
   * Ahead of the dashboard token, like a hook: the token opens these
   * routes and nothing else. What it reads of the owner's memory is the
   * global claims whose tags it was granted, and its own scope; what it
   * writes lands in its own scope unless the grant says global.
   */
  if (path.startsWith(CALLER_PREFIX)) {
    const bearer = bearerOf(req);
    const caller = bearer ? kernel.callers.authenticate(bearer) : undefined;
    if (!caller) return { status: 401, body: { error: "unauthorized" } };
    const owner = kernel.profile.ownerId;
    const mine = callerScope(caller.name);
    const visible = (f: Fact): boolean => f.scope === mine || (f.scope === GLOBAL_SCOPE && mayRead(caller, f.tags));
    const sub = path.slice(CALLER_PREFIX.length);
    /**
     * A name as the app gave it, as KOS keeps keys, so the model finds what
     * an app wrote; the name as given too, for a claim kept before keys were
     * normalised here, so the app still finds its own.
     */
    const namesOf = (raw: string): string[] => [...new Set([normalizeKey(raw), raw.trim()].filter((k): k is string => Boolean(k)))];

    if (method === "GET" && sub === "memory") {
      const query = queryParams(req.url).get("query") ?? "";
      const limit = clampLimit(queryParams(req.url).get("limit"), 50);
      const claims = (query ? kernel.facts.search(owner, query, 200, { scopes: [GLOBAL_SCOPE, mine] }) : kernel.facts.all(owner, [GLOBAL_SCOPE, mine]))
        .filter(visible)
        .slice(0, limit);
      return ok({ caller: caller.name, scope: mine, claims });
    }
    if (method === "POST" && sub === "memory") {
      const raw = typeof body.key === "string" ? body.key : "";
      const value = typeof body.value === "string" ? body.value : "";
      const wantsGlobal = body.scope === "global";
      const scope = wantsGlobal ? GLOBAL_SCOPE : mine;
      // A claim it kept under its own spelling stays there; a new one is named as every writer names keys.
      const key = namesOf(raw).reverse().find((k) => kernel.facts.get(owner, k, scope)) ?? normalizeKey(raw);
      if (!key || value === "") return { status: 400, body: { error: "a key with letters or numbers, and a value, required" } };
      if (wantsGlobal && !caller.writeGlobal) return { status: 403, body: { error: "this caller may not write global memory" } };
      const tags = Array.isArray(body.tags) ? tagsOf(body.tags as unknown[], kernel.facts.get(owner, key, scope)?.tags ?? []) : undefined;
      if (typeof tags === "string") return { status: 400, body: { error: tags } };
      const written = kernel.facts.upsert(
        owner,
        { key, value, kind: body.kind === "preference" ? "preference" : "fact", scope, trust: "external", ...(tags ? { tags } : {}) },
        `caller:${caller.name}`,
      );
      return ok(written);
    }
    if (method === "POST" && sub === "memory/delete") {
      const names = typeof body.key === "string" ? namesOf(body.key) : [];
      if (names.length === 0) return { status: 400, body: { error: "key required" } };
      // Only its own scope: a caller cannot forget what the owner knows.
      const key = names.find((k) => kernel.facts.get(owner, k, mine)) ?? names[0]!;
      const gone = kernel.facts.delete(owner, key, mine);
      return ok({ key, removed: gone.removed });
    }
    if (method === "GET" && sub === "memory/trace") {
      const names = namesOf(queryParams(req.url).get("key") ?? "");
      // Its own scope under either spelling first, then global as far as the grant reads: one it may not read never hides one of its own.
      const claim = [...names.map((k) => kernel.facts.get(owner, k, mine)), ...names.map((k) => kernel.facts.get(owner, k, GLOBAL_SCOPE))].find((c): c is Fact => c !== undefined && visible(c));
      if (!claim) return { status: 404, body: { error: "not known to you" } };
      const key = claim.key;
      const trace = kernel.facts.trace(claim.id)!;
      return ok({ key, claim, before: trace.before.filter(visible), revisions: trace.revisions });
    }
    if (method === "POST" && sub === "ingest") {
      // The caller's own conversation, into the log, as the outside world's words.
      const events = Array.isArray(body.events) ? (body.events as unknown[]) : [];
      const ids: number[] = [];
      for (const e of events.slice(0, 200)) {
        if (typeof e !== "object" || e === null) continue;
        const ev = e as { role?: unknown; text?: unknown; conversation?: unknown };
        const text = typeof ev.text === "string" ? ev.text.trim().slice(0, 4000) : "";
        if (!text) continue;
        ids.push(kernel.events.append({
          userId: owner,
          role: ev.role === "agent" ? "agent" : "owner",
          text,
          caller: caller.name,
          trust: "external",
          conversationId: typeof ev.conversation === "string" ? `caller:${caller.name}:${ev.conversation}` : null,
        }));
      }
      return ok({ ingested: ids.length });
    }
    return { status: 404, body: { error: "not found" } };
  }

  const extension = options.extensions?.find((e) => path === e.prefix || path.startsWith(`${e.prefix}/`));
  const notFound: ApiResponse = { status: 404, body: { error: "not found" } };
  if (extension?.open?.includes(path)) return (await extension.handle(req)) ?? notFound;

  // A change asked by another site's page in the owner's browser is refused, token or none: with none, nothing else would stop it.
  if (crossSiteWrite(req, options.allowedOrigins)) {
    return { status: 403, body: { error: "a change to KOS is asked from the dashboard itself, not from another site" } };
  }

  // Signing a browser out takes no token: it revokes only the session its cookie proves, and clears a stale one.
  if (method === "POST" && path === SIGN_OUT_ROUTE) return signOutBrowser(req, options);

  // A configured token guards every route. Reads leak workspace state just as
  // surely as writes change it. With no token the server is loopback-only.
  if (options.token && !holdsToken(req, options) && !signedRead(req, options.token)) {
    return { status: 401, body: { error: "unauthorized" } };
  }

  // A change comes from the page KOS served, which holds this boot's key, or from a holder of the owner's token:
  // not from a program on this machine that merely sends no Origin.
  const refusedChange = changeRefusal(req, options);
  if (refusedChange) return { status: 403, body: { error: refusedChange, ...(refusedChange === WRITE_KEY_REFUSAL ? { code: "write-key" } : {}) } };

  if (extension) return (await extension.handle(req)) ?? notFound;

  // An address for a browser to fetch by itself (an image, a player, a framed PDF), signed for a holder of the token.
  if (method === "GET" && path === SIGN_ROUTE) {
    // A tab holding the token signs; a remembered browser's cookie goes with each fetch itself, and a ticket made by it would outlive a revoke.
    if (options.token && !authorized(req, options.token)) return { status: 403, body: { error: "an address is signed for a tab holding the dashboard token" } };
    const url = queryParams(req.url).get("url") ?? "";
    if (signingTtl(url) === undefined) return { status: 400, body: { error: "only a file, a picture, a thumbnail or the socket is signed" } };
    return ok(options.token ? signUrl(url, options.token) : { url, expiresAt: null });
  }

  if (path === SESSIONS_ROUTE || path.startsWith(`${SESSIONS_ROUTE}/`)) {
    return browserSessionsRoute(req, body, options) ?? { status: 404, body: { error: "not found" } };
  }

  if (method === "GET" && path === "/api/health") {
    return ok({
      ok: true,
      pid: options.meta?.pid ?? process.pid,
      discord: options.meta?.discord === true,
      cron: options.meta?.cron !== false,
      workspace: options.meta?.workspace ?? kernel.workspace.root,
    });
  }

  if (method === "GET" && path === "/api/status") {
    const version = options.version?.();
    const claudeCode = options.claudeCode?.();
    const serviceTurnedOff = options.serviceTurnedOff?.();
    return ok({
      halted: kernel.killSwitch.halted,
      queueDepth: kernel.queue.depth,
      crons: kernel.crons.list().length,
      pendingApprovals: kernel.approvals.pending().length,
      projects: kernel.manifest.list().length,
      pages: kernel.pages.list().length,
      discord: options.meta?.discord === true,
      hooks: hooksOn(options),
      pid: options.meta?.pid ?? process.pid,
      workspace: options.meta?.workspace ?? kernel.workspace.root,
      orchestratorId: orchestratorId(kernel.profile.ownerId),
      routes: kernel.routes() ?? null,
      // The chat engine answering instead, by name: its chats run on their own picks, not the reasoning route.
      ...(kernel.behaviour().engine === "sdk" ? { engine: SDK_ENGINE_NAME } : {}),
      // KOS's face rides on the status the dashboard already polls, so the
      // sidebar, the rail and the tab icon all draw the same one.
      face: kernel.kosFace(),
      // The dashboard's theme on the same poll, so every tab of it follows a change in another; absent before the owner chose one.
      ...(kernel.themeChoice() ? { theme: kernel.themeChoice() } : {}),
      // The palette a dashboard last reported drawing in, so a tab reports its own only when it differs.
      ...(kernel.drawnTheme() ? { drawn: kernel.drawnTheme() } : {}),
      // Carried on the status the dashboard already polls, so an unattended
      // failure is visible on the next open rather than only in a message the
      // owner may have missed.
      unhealthy: kernel.health.failing().length,
      restart: kernel.restartStatus(),
      // Whether the calendar module is on (docs/calendar.md): a field read, so the dashboard need not list the modules.
      calendar: kernel.calendar?.active === true,
      // KOS works a device of the owner's, or did a moment ago: what the page's microphone hears may be the room's or a screen's.
      ...(kernel.heardOverWork() ? { overWork: true } : {}),
      // Show in Finder: only a Mac host has a Finder to show a file in.
      finder: canReveal(options.opener ?? hostOpener()),
      // A surface that could not start says why here, where Settings can
      // show it, rather than only in a log line at boot.
      ...(options.meta?.imessage ? { imessage: options.meta.imessage } : {}),
      host: hostFacts(options.opener ?? hostOpener(), options.contained, undefined, undefined, kernel.programs()),
      ...(version ? { version } : {}),
      ...(claudeCode ? { claudeCode } : {}),
      ...(serviceTurnedOff ? { serviceTurnedOff } : {}),
    });
  }

  /*
   * A restart that waits its turn: asked for here, done the moment no chat
   * is mid-turn and no coding agent is running, by whatever started the
   * host. Refused when nothing would start it again.
   */
  if (method === "POST" && path === "/api/host/restart") {
    try {
      return ok(kernel.requestRestart());
    } catch (err) {
      return { status: 400, body: { error: err instanceof Error ? err.message : String(err) } };
    }
  }

  if (method === "POST" && path === "/api/host/restart/cancel") {
    return ok(kernel.cancelRestart());
  }

  /**
   * Is KOS well? Failing jobs with how long and how often, plus the recent
   * failure rate. Its own endpoint because the detail is more than a status
   * poll should carry.
   */
  if (method === "GET" && path === "/api/health/report") {
    return ok(kernel.health.report());
  }

  /**
   * Put KOS on a failure. Named by what failed rather than by an id the
   * caller had to look up, so History can hand over exactly what it is
   * already showing in the row.
   */
  if (method === "POST" && path === "/api/fix") {
    const label = typeof body.label === "string" ? body.label.trim() : "";
    const error = typeof body.error === "string" ? body.error.trim() : "";
    if (!label || !error) {
      return { status: 400, body: { error: "label and error required" } };
    }
    if (kernel.killSwitch.halted) {
      return { status: 409, body: { error: "KOS is halted" } };
    }
    const started = await kernel.startFix({
      label: label.slice(0, 200),
      error,
      what: typeof body.what === "string" ? body.what.slice(0, 40) : "job",
      ...(typeof body.ref === "string" ? { ref: body.ref.slice(0, 60) } : {}),
      byOwner: true,
    });
    return ok(started);
  }

  /**
   * How KOS behaves unattended. One document rather than a setting per
   * endpoint: they are read together, edited together, and a half-saved set
   * of limits is not a state worth being able to reach.
   */
  if (method === "GET" && path === "/api/settings/behaviour") {
    return ok({
      behaviour: kernel.behaviour(),
      defaults: BEHAVIOUR_DEFAULTS,
      limits: BEHAVIOUR_LIMITS,
    });
  }

  /** KOS's own face, kept in the workspace so every browser and the tab icon agree. */
  if (method === "GET" && path === "/api/settings/face") {
    return ok({ face: kernel.kosFace() });
  }

  if (method === "POST" && path === "/api/settings/face") {
    return ok({ face: kernel.setKosFace(body.face ?? body) });
  }

  /** The dashboard's theme, KOS's own: kept in the workspace so every tab and every device that follows it agree. */
  if (method === "GET" && path === "/api/settings/theme") {
    const drawn = kernel.drawnTheme();
    return ok({ theme: kernel.theme(), chosen: kernel.themeChoice() !== undefined, ...(drawn ? { drawn } : {}) });
  }

  if (method === "POST" && path === "/api/settings/theme") {
    const theme = kernel.setTheme(body.theme);
    return theme ? ok({ theme }) : { status: 400, body: { error: "theme must be light, dark or system" } };
  }

  /** The palette a dashboard draws the theme in, "system" read in its browser: what a device that follows the dashboard draws. */
  if (method === "POST" && path === "/api/settings/theme/drawn") {
    const drawn = kernel.setDrawnTheme(body.drawn);
    return drawn ? ok({ drawn }) : { status: 400, body: { error: "drawn must be light or dark" } };
  }

  if (method === "POST" && path === "/api/settings/behaviour") {
    // Parsed, not trusted: these govern spend and runaway loops, so every
    // number is clamped to a range before it is stored.
    // A patch over what is kept: a change to one value never writes back a stale copy of the rest,
    // so two changes in quick succession both hold. A whole object is a patch of every value.
    const raw = body.behaviour ?? body;
    const patch: Record<string, unknown> = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>) : {};
    const { screenSteps, ...kept }: Partial<Behaviour> = kernel.behaviour();
    // Screen steps left at their own default follow a change to the steps in a turn, as they do unset.
    const following = "maxSteps" in patch && !("screenSteps" in patch) && screenSteps === 4 * (kept.maxSteps ?? 0);
    const behaviour = parseBehaviour({ ...kept, ...(following ? {} : { screenSteps }), ...patch });
    kernel.settings.set(BEHAVIOUR_KEY, storedBehaviour(behaviour));
    return ok({ behaviour });
  }

  /** Stop reporting a job as broken, for one the owner has dealt with. */
  if (method === "POST" && path === "/api/health/dismiss") {
    const key = typeof body?.key === "string" ? body.key : null;
    if (!key) return { status: 400, body: { error: "key required" } };
    kernel.health.forget(key);
    return ok({ dismissed: key });
  }

  /**
   * Run a job now. "Does this actually work" was otherwise answerable only by
   * waiting for the schedule, which for a nightly job is a day per attempt.
   */
  if (method === "POST" && path === "/api/crons/run") {
    const id = Number(body?.id);
    if (!Number.isInteger(id)) {
      return { status: 400, body: { error: "id required" } };
    }
    if (!kernel.crons.get(id)) {
      return { status: 404, body: { error: "no such job" } };
    }
    const fired = kernel.fireCron(id);
    if (body.wait !== false) return ok(await fired);
    /*
     * Asked not to wait (a phone, whose wait is shorter than a run): what
     * stops a run (the kill switch, the hour's limit, a run already going)
     * says so at once, and a run under way is answered as accepted, as a
     * hook's is, its outcome going to health as a scheduled run's does.
     */
    const early = await Promise.race([fired, new Promise<undefined>((done) => setTimeout(() => done(undefined), FIRE_SETTLE_MS).unref())]);
    if (early) return ok(early);
    void fired.catch((err: unknown) => console.error(`run now ${id}: ${err instanceof Error ? err.message : String(err)}`));
    return { status: 202, body: { accepted: true, id } };
  }

  if (method === "GET" && path === "/api/settings/models") {
    return ok({
      routes: kernel.routes() ?? null,
      saved: kernel.settings.get(MODEL_SETTINGS_KEY) ?? {},
      efforts: EFFORTS,
      providers: kernel.providerNames(),
      custom: kernel.customEndpoint() ?? null,
      classifier: kernel.classifierEndpoint() ?? null,
      transcribe: kernel.transcribeRoute() ?? null,
      // Named by the host's environment, not by the owner: the page says so, and blank still turns it off.
      transcribeFromEnvironment: kernel.transcribeSetting()?.from === "environment",
      // What the environment names, so the page can offer to go back to it after the owner set or cleared a route.
      transcribeEnvironment: kernel.environmentTranscribeRoute() ?? null,
      transcribeReady: kernel.canTranscribe(),
      engine: kernel.engineModelDefault(),
    });
  }

  /** What a live session may send and how far it may run: pictures, and its limits (docs/configuration.md, Live sessions). */
  if (path === "/api/settings/live" && (method === "GET" || method === "POST")) {
    // What is posted is laid over what is saved: a limit left out keeps its value, never falls back to a default unasked.
    if (method === "POST") kernel.settings.set(LIVE_SETTINGS_KEY, parseLiveSettings({ ...parseLiveSettings(kernel.settings.get(LIVE_SETTINGS_KEY)), ...body }));
    return ok({ live: parseLiveSettings(kernel.settings.get(LIVE_SETTINGS_KEY)), providers: kernel.liveProviderNames() });
  }

  /** The owner's classifier: a URL that answers a choice or a score with a confidence, a key under KOS_SECRET_CLASSIFIER if it wants one. */
  if (method === "POST" && path === "/api/settings/models/classifier") {
    const url = typeof body.url === "string" ? body.url.trim() : "";
    if (url && !/^https?:\/\//.test(url)) return { status: 400, body: { error: "url must start with http:// or https://" } };
    return ok({ classifier: kernel.setClassifierEndpoint(url) ?? null });
  }

  /** Speech to text: `provider:model` on a provider that transcribes; empty turns it off; `environment` true forgets both for the environment's route. */
  if (method === "POST" && path === "/api/settings/models/transcribe") {
    if (body.environment === true) return ok({ transcribe: kernel.followEnvironmentTranscribeRoute() ?? null });
    const route = typeof body.route === "string" ? body.route.trim() : "";
    if (route && !transcribeRouteOf(route)) return { status: 400, body: { error: "write it as provider:model" } };
    return ok({ transcribe: kernel.setTranscribeRoute(route) ?? null });
  }

  /** The owner's own endpoint: an OpenAI-compatible URL, a key under KOS_SECRET_CUSTOM if it wants one. */
  if (method === "POST" && path === "/api/settings/models/custom") {
    const baseUrl = typeof body.baseUrl === "string" ? body.baseUrl.trim() : "";
    if (baseUrl && !/^https?:\/\//.test(baseUrl)) return { status: 400, body: { error: "baseUrl must start with http:// or https://" } };
    const saved = kernel.setCustomEndpoint(baseUrl);
    return ok({ custom: saved ?? null, providers: kernel.providerNames() });
  }

  if (method === "POST" && path === "/api/settings/models") {
    const settings = parseModelSettings(body);
    kernel.settings.set(MODEL_SETTINGS_KEY, settings);
    // Applied in place: the owner changing a model should not have to restart
    // the host to see it take effect.
    const warnings = kernel.applyModelSettings(settings);
    const routes = kernel.routes() ?? null;
    // Said with the answer, at the moment it is set: what a live route means for the screen.
    const live = (routes as { live?: { provider: string; endpoint?: string } } | null)?.live;
    const streams = live ? { liveStreams: `While a live session runs, the words on the screen stream continuously to ${live.provider} at ${live.endpoint || "its endpoint"}; pictures too if the live settings allow them.` } : {};
    return ok({ saved: settings, routes, ...streams, ...(warnings.length ? { warnings } : {}) });
  }

  /**
   * What a chat's model chip offers: on the chat engine, the models it can
   * run on its login and the chat's own pick; on the API loop, only the
   * engine's name, and the chip reads the routes as it always has.
   */
  if (method === "GET" && path === "/api/chat/models") {
    const id = queryParams(req.url).get("id") ?? undefined;
    // Reading the list starts the engine: only for the dashboard's own page (its write key) or the owner's token.
    const start = holdsToken(req, options) || (options.writeKey !== undefined && sameSecret(header(req.headers ?? {}, WRITE_KEY_HEADER), options.writeKey)) || (!options.token && !options.writeKey);
    // For builds: the engine's list whichever engine answers chats, since a build always runs on it.
    const builds = queryParams(req.url).get("for") === "builds";
    // Listing for a build never starts an engine that answers no chats: what it listed last, or nothing.
    return ok((await kernel.chatModels(id, { start: start && !(builds && kernel.behaviour().engine !== "sdk"), builds })) ?? { engine: kernel.behaviour().engine });
  }

  /** The owner's default model on the chat engine, under any chat's own. */
  if (method === "POST" && path === "/api/settings/models/engine") {
    const refused = kernel.modelPickRefusal(body);
    if (refused) return { status: 400, body: { error: refused } };
    return ok({ engine: kernel.setEngineModelDefault(parseModelPick(body)) });
  }

  /** The model for thinking on the API loop, picked in a chat's message box: that and nothing else of the settings. */
  if (method === "POST" && path === "/api/settings/models/thinking") {
    const model = typeof body.model === "string" ? body.model.trim() : "";
    if (!model) return { status: 400, body: { error: "model is required" } };
    const warnings = kernel.setThinkingModel(model);
    return ok({ routes: kernel.routes() ?? null, ...(warnings.length ? { warnings } : {}) });
  }

  if (method === "GET" && path === "/api/models") {
    try {
      // The ids, as ever, and the names for people the provider gave, by id.
      const listed = await kernel.availableModels();
      return ok({ models: listed.map((m) => m.id), names: Object.fromEntries(listed.flatMap((m) => (m.name ? [[m.id, m.name]] : []))) });
    } catch (err) {
      return {
        status: 502,
        body: { error: err instanceof Error ? err.message : String(err) },
      };
    }
  }

  /**
   * Approvals already decided, newest first, a page at a time, so a link to
   * one still lands on the dashboard: `before=<decidedAt>,<id>` continues
   * after a row, `status` holds it to one outcome, `q` to some words. Said
   * in words, without the arguments or the picture, which a list never shows.
   */
  if (method === "GET" && path === "/api/approvals/history") {
    const params = queryParams(req.url);
    const before = /^(\d+),(\d+)$/.exec(params.get("before") ?? "");
    const status = params.get("status");
    const page = kernel.approvals.decided({
      limit: clampLimit(params.get("limit"), 25),
      ...(before ? { before: { decidedAt: Number(before[1]), id: Number(before[2]) } } : {}),
      ...(status === "approved" || status === "denied" || status === "expired" ? { status } : {}),
      ...(params.get("q") ? { q: params.get("q")! } : {}),
    });
    return ok(page.map((a) => decidedView(kernel, a)));
  }

  /** How many were decided, by outcome: the Inbox's filters count with these. */
  if (method === "GET" && path === "/api/approvals/history/counts") {
    return ok(kernel.approvals.decidedCounts());
  }

  // One approval by number, waiting or decided: where a link to an old one lands when it is not on the first page.
  const oneApproval = /^\/api\/approvals\/(\d+)$/.exec(path);
  if (method === "GET" && oneApproval) {
    const a = kernel.approvals.get(Number(oneApproval[1]));
    if (!a) return { status: 404, body: { error: "no such approval" } };
    return ok(a.status === "pending" ? pendingView(kernel, a) : decidedView(kernel, a));
  }

  if (method === "POST" && path === "/api/approvals/again") {
    // An approved ask whose run failed, asked again: back in the Inbox, waiting on the owner's yes, never run without it.
    const id = typeof body.id === "number" ? body.id : NaN;
    if (!Number.isInteger(id)) return { status: 400, body: { error: "id required" } };
    const asked = kernel.askAgain(id);
    if (!asked) return { status: 404, body: { error: "That ask is gone; nothing to ask again." } };
    return "refused" in asked ? { status: 409, body: { error: asked.refused } } : ok(pendingView(kernel, asked.action));
  }

  if (method === "GET" && path === "/api/approvals") {
    // With the ids named, so the inbox says #leetcode where the arguments say an id.
    return ok(kernel.approvals.pending().map((a) => pendingView(kernel, a)));
  }

  // What the browser showed after a step, for the thread's tool card.
  const frame = /^\/api\/frames\/(\d+)$/.exec(path);
  if (method === "GET" && frame) {
    const picture = kernel.frames.pictureOf(Number(frame[1]));
    if (!picture) return { status: 404, body: { error: "no frame" } };
    const bytes = Buffer.from(picture, "base64");
    return { status: 200, body: bytes, headers: { "content-type": "image/jpeg", "content-length": String(bytes.byteLength), "cache-control": "private, max-age=86400" } };
  }

  // The picture queued with an approval: what a browser action would act on.
  const approvalPicture = /^\/api\/approvals\/(\d+)\/picture$/.exec(path);
  if (method === "GET" && approvalPicture) {
    const picture = kernel.approvals.pictureOf(Number(approvalPicture[1]));
    if (!picture) return { status: 404, body: { error: "no picture" } };
    const bytes = Buffer.from(picture, "base64");
    return { status: 200, body: bytes, headers: { "content-type": "image/jpeg", "content-length": String(bytes.byteLength), "cache-control": "private, max-age=3600" } };
  }

  if (method === "GET" && path === "/api/projects") {
    // With how many tables each made, so the list can say what each holds without a detail per card.
    return ok(kernel.manifest.list().map((p) => ({ ...p, tableCount: registeredTables(kernel.workspace.db, p.slug).size })));
  }

  if (method === "GET" && path === "/api/activity/call") {
    const id = Number(queryParams(req.url).get("id"));
    if (!Number.isInteger(id)) {
      return { status: 400, body: { error: "id required" } };
    }
    const call = kernel.audit.get(id);
    if (!call) return { status: 404, body: { error: "no such call" } };
    return ok(call);
  }

  /** Stand up a project and its orchestrator, and return the orchestrator conversation. */
  if (method === "POST" && path === "/api/projects/create") {
    const name = typeof body.name === "string" ? body.name : "";
    const type = typeof body.type === "string" && body.type.trim() ? body.type.trim() : "project";
    try {
      const made = kernel.standUpProject({ name, type });
      const c = kernel.conversations.get(made.conversationId);
      const conversation = c ? { ...c, kind: kernel.kindOf(c) } : undefined;
      return ok({ slug: made.slug, name: made.name, conversationId: made.conversationId, conversation });
    } catch (err) {
      return refusedWith(err);
    }
  }

  if (method === "POST" && path === "/api/projects/chat") {
    const slug = typeof body.slug === "string" ? body.slug.trim() : "";
    if (!slug) return { status: 400, body: { error: "slug required" } };
    try {
      return ok(kernel.ensureProjectConversation(slug));
    } catch (err) {
      return { status: 404, body: { error: err instanceof Error ? err.message : String(err) } };
    }
  }

  if (method === "GET" && path === "/api/permissions") {
    // A job's consent is shown with the job's name beside its id.
    return ok({ rules: kernel.permissions.list().map((r) => (r.job === null ? r : { ...r, jobName: kernel.crons.get(r.job)?.name ?? null })) });
  }

  if (method === "POST" && path === "/api/permissions/revoke") {
    const id = Number(body.id);
    if (!Number.isInteger(id)) return { status: 400, body: { error: "id required" } };
    return kernel.permissions.revoke(id) ? ok({ id, revoked: true }) : { status: 404, body: { error: `no rule #${id}` } };
  }

  if (method === "GET" && path === "/api/skills") {
    const { skills, invalid } = readSkills(kernel.workspace);
    const settings = parseSkillSettings(kernel.settings.get(SKILLS_KEY));
    const off = new Set(settings.disabled);
    // Where each came from, for the ones that came from a repository.
    const listed = skills.map((s) => ({
      ...s.manifest,
      file: s.file,
      enabled: !off.has(s.manifest.name),
      // A script that runs without asking, which is what a schedule can run.
      promoted: promotedAsIs(kernel, settings, s),
      origin: originOf(kernel.workspace, "skills", s.manifest.name),
    }));
    return ok({ skills: listed, invalid });
  }

  /** A skill from a git URL or a folder, switched off until the owner says. */
  /*
   * The catalogue: skills from repositories in Claude Code's shape and MCP
   * servers from the official registry, so neither has to be found by hand.
   * Listings are read through the host rather than the browser, which keeps
   * GitHub's rate limit and the registry's shape in one place.
   */
  if (method === "GET" && path === "/api/catalog/skills") {
    const fetchFn = options.fetch ?? (globalThis.fetch as unknown as Fetch);
    const typed = queryParams(req.url).get("source")?.trim() ?? "";
    const chosen = typed ? parseSourceShorthand(typed) : { repo: SKILL_SOURCES[0]!.repo, path: SKILL_SOURCES[0]!.path };
    if (!chosen) return { status: 400, body: { error: "a source is owner/repo or owner/repo/path" } };
    const key = `${chosen.repo}/${chosen.path}`;
    const cached = catalogCache.get(key);
    let skills: SkillListing[];
    if (cached && Date.now() - cached.at < CATALOG_TTL_MS) {
      skills = cached.skills;
    } else {
      try {
        skills = await listGithubSkills(chosen.repo, chosen.path, fetchFn);
      } catch (err) {
        return { status: 502, body: { error: err instanceof Error ? err.message : String(err) } };
      }
      catalogCache.set(key, { at: Date.now(), skills });
    }
    const installed = new Set(readSkills(kernel.workspace).skills.map((sk) => sk.manifest.name));
    return ok({
      sources: SKILL_SOURCES,
      source: chosen,
      skills: skills.map((sk) => ({ ...sk, installed: installed.has(sk.name) })),
    });
  }

  if (method === "GET" && path === "/api/catalog/skills/search") {
    const fetchFn = options.fetch ?? (globalThis.fetch as unknown as Fetch);
    const q = queryParams(req.url).get("q")?.trim() ?? "";
    if (!q) return ok({ repos: [] });
    try {
      return ok({ repos: await searchGithubSkillRepos(q, fetchFn) });
    } catch (err) {
      return { status: 502, body: { error: err instanceof Error ? err.message : String(err) } };
    }
  }

  if (method === "GET" && path === "/api/catalog/mcp") {
    const fetchFn = options.fetch ?? (globalThis.fetch as unknown as Fetch);
    const q = queryParams(req.url).get("q")?.trim() ?? "";
    const have = new Set(Object.keys(readMcpConfig(kernel.workspace.root).servers));
    const picks = MCP_PICKS.map((p) => ({
      name: p.name,
      blurb: p.blurb,
      needs: p.needs,
      command: [p.server.command, ...(p.server.args ?? [])].join(" "),
      installed: have.has(p.name),
    }));
    if (!q) return ok({ picks, results: [] as McpListing[] });
    try {
      const results = await searchRegistry(q, fetchFn);
      return ok({ picks, results: results.map((r) => ({ ...r, suggestedName: mcpNameFor(r.name), installed: have.has(mcpNameFor(r.name)) })) });
    } catch (err) {
      return { status: 502, body: { error: err instanceof Error ? err.message : String(err) } };
    }
  }

  /** One of the reference servers, added as its project documents it. */
  if (method === "POST" && path === "/api/mcp/pick") {
    const name = typeof body.name === "string" ? body.name.trim() : "";
    const pick = MCP_PICKS.find((p) => p.name === name);
    if (!pick) return { status: 404, body: { error: `no pick named ${name}` } };
    // Off on request: a test, or an owner who wants it in the file first.
    const places = pickPlaces(kernel);
    const server = { ...pickConfig(pick, places), ...(body.enabled === false ? { enabled: false } : {}) };
    kernel.mcp.gate?.approve({ [pick.name]: server });
    const added = upsertMcpServers(kernel.workspace.root, { [pick.name]: server });
    const status = await kernel.mcp.reload();
    return ok({ added, status: Object.fromEntries(added.map((n) => [n, status[n] ?? { connected: false, tools: [] }])) });
  }

  /** A registry listing, written to mcp.json with the owner's answers for what it asks. */
  if (method === "POST" && path === "/api/mcp/catalog") {
    const listing = typeof body.listing === "object" && body.listing !== null ? (body.listing as McpListing) : undefined;
    if (!listing || typeof listing.name !== "string") return { status: 400, body: { error: "listing required" } };
    const name = (typeof body.name === "string" && body.name.trim()) || mcpNameFor(listing.name);
    const choice = typeof body.choice === "object" && body.choice !== null ? (body.choice as { package?: number; remote?: number }) : {};
    const values = typeof body.values === "object" && body.values !== null ? (body.values as Record<string, string>) : {};
    let server;
    try {
      server = mcpConfigFor(listing, choice, values);
    } catch (err) {
      return { status: 400, body: { error: err instanceof Error ? err.message : String(err) } };
    }
    if (body.risk === "safe") server.risk = "safe";
    if (body.enabled === false) server.enabled = false;
    kernel.mcp.gate?.approve({ [name]: server });
    const added = upsertMcpServers(kernel.workspace.root, { [name]: server });
    const status = await kernel.mcp.reload();
    return ok({ added, status: Object.fromEntries(added.map((n) => [n, status[n] ?? { connected: false, tools: [] }])) });
  }

  if (method === "POST" && path === "/api/skills/install") {
    const source = typeof body.source === "string" ? body.source.trim() : "";
    if (!source) return { status: 400, body: { error: "source required: a git URL or a folder" } };
    try {
      const made = await installSkill(kernel.workspace, source, typeof body.name === "string" && body.name.trim() ? { name: body.name.trim() } : {});
      // Off on arrival, like a module: outside code and outside instructions
      // alike wait for the owner to switch them on.
      kernel.settings.set(SKILLS_KEY, withSkillEnabled(parseSkillSettings(kernel.settings.get(SKILLS_KEY)), made.name, false));
      return ok({ installed: made.name, dir: made.dir, kind: made.manifest.kind, origin: made.origin });
    } catch (err) {
      return { status: 400, body: { error: err instanceof Error ? err.message : String(err) } };
    }
  }

  if (method === "POST" && path === "/api/skills/update") {
    const name = typeof body.name === "string" ? body.name.trim() : "";
    if (!name) return { status: 400, body: { error: "name required" } };
    try {
      const made = await updateSkill(kernel.workspace, name, yesOf(body));
      return ok({ updated: made.name, origin: made.origin });
    } catch (err) {
      if (err instanceof UpdateAsk) return ok({ ask: { text: err.message, yes: err.yes } });
      return { status: 400, body: { error: err instanceof Error ? err.message : String(err) } };
    }
  }

  if (method === "POST" && path === "/api/skills/remove") {
    const name = typeof body.name === "string" ? body.name.trim() : "";
    if (!name) return { status: 400, body: { error: "name required" } };
    try {
      removeSkill(kernel.workspace, name);
      // Its switch goes with it, so a later skill of the same name starts fresh.
      kernel.settings.set(SKILLS_KEY, withSkillEnabled(parseSkillSettings(kernel.settings.get(SKILLS_KEY)), name, true));
      return ok({ removed: name });
    } catch (err) {
      return { status: 400, body: { error: err instanceof Error ? err.message : String(err) } };
    }
  }

  // The owner's connected accounts: app registrations, adding, switches, sign-ins and removal (connections/routes.ts).
  const connected = await connectionsRoute(kernel, method, path, body);
  if (connected) return connected;

  // The calendar: one feed over KOS's own events, connected accounts, schedules and tasks, and KOS's own events changed (calendar/routes.ts).
  if (kernel.calendar) {
    const calendar = kernel.calendar;
    const answered = await calendarRoute(
      { calendar, audit: (tool, args, result, isError = false) => void kernel.audit.record({ tool, args, result, isError, userId: kernel.profile.ownerId }) },
      method,
      path,
      queryParams(req.url),
      body,
    );
    if (answered) return answered;
  }

  /*
   * Servers in mcp.json, with whether each is up. The file is the owner's;
   * these routes edit it the way the owner would, then bring the live set
   * in line, so a server added here is answering before the reply is.
   */
  if (method === "GET" && path === "/api/mcp") {
    const status = kernel.mcp.status();
    const servers = Object.entries(readMcpConfig(kernel.workspace.root).servers).map(([name, s]) => ({
      name,
      transport: s.command ? "stdio" : "http",
      command: s.command ? [s.command, ...(s.args ?? [])].join(" ") : (s.url ?? ""),
      enabled: s.enabled !== false,
      risk: s.risk ?? "risky",
      floors: s.tools ?? {},
      projects: s.projects ?? [],
      ...(kernel.mcp.gate ? { approval: kernel.mcp.gate.standing(name, s) } : {}),
      ...(status[name] ?? {}),
    }));
    return ok({ servers });
  }

  /** One or more servers: a config in either shape, or one server's entry under `name`. */
  if (method === "POST" && path === "/api/mcp/add") {
    const name = typeof body.name === "string" ? body.name.trim() : "";
    let raw: unknown = body.server;
    if (typeof body.json === "string") {
      try {
        raw = JSON.parse(body.json);
      } catch {
        return { status: 400, body: { error: "that is not JSON" } };
      }
    }
    const servers = serversFromJson(raw, name || undefined);
    if (Object.keys(servers).length === 0) {
      return { status: 400, body: { error: "no server in that: it needs a name and a command or a url" } };
    }
    kernel.mcp.gate?.approve(servers);
    const added = upsertMcpServers(kernel.workspace.root, servers);
    const status = await kernel.mcp.reload();
    return ok({ added, status: Object.fromEntries(added.map((n) => [n, status[n] ?? { connected: false, tools: [] }])) });
  }

  if (method === "POST" && path === "/api/mcp/remove") {
    const name = typeof body.name === "string" ? body.name.trim() : "";
    if (!name) return { status: 400, body: { error: "name required" } };
    if (!removeMcpServer(kernel.workspace.root, name)) return { status: 404, body: { error: `no server named ${name} in mcp.json` } };
    kernel.mcp.gate?.forget(name);
    await kernel.mcp.reload();
    return ok({ removed: name });
  }

  if (method === "POST" && path === "/api/mcp/enable") {
    const name = typeof body.name === "string" ? body.name.trim() : "";
    const enabled = body.enabled === true;
    if (!name) return { status: 400, body: { error: "name required" } };
    if (!setMcpServerEnabled(kernel.workspace.root, name, enabled)) return { status: 404, body: { error: `no server named ${name} in mcp.json` } };
    if (enabled) kernel.mcp.gate?.turnOn(name);
    const status = await kernel.mcp.reload();
    return ok({ name, enabled, ...(status[name] ?? {}) });
  }

  if (method === "POST" && path === "/api/mcp/reload") {
    return ok({ status: await kernel.mcp.reload() });
  }

  if (method === "POST" && path === "/api/skills/enable") {
    const name = typeof body.name === "string" ? body.name.trim() : "";
    const enabled = body.enabled === true;
    const known = readSkills(kernel.workspace).skills.some((s) => s.manifest.name === name);
    if (!known) return { status: 404, body: { error: `no skill named ${name}` } };
    const next = withSkillEnabled(parseSkillSettings(kernel.settings.get(SKILLS_KEY)), name, enabled);
    kernel.settings.set(SKILLS_KEY, next);
    return ok({ name, enabled });
  }

  if (method === "GET" && path === "/api/modules") {
    const report = modulesReport(kernel);
    // Where each came from, for the ones that came from a repository.
    const withOrigin = report.modules.map((m) => ({ ...m, origin: originOf(kernel.workspace, "modules", String(m["name"])) }));
    return ok({ ...report, modules: withOrigin });
  }

  /*
   * Switching a module on brings its server up now and registers its
   * tools; off takes them back. The reply says whether it came up, so the
   * page can show "not connected" instead of a lying toggle.
   */
  /** A module from a git URL or a folder, switched off until the owner says. */
  if (method === "POST" && path === "/api/modules/install") {
    const source = typeof body.source === "string" ? body.source.trim() : "";
    if (!source) return { status: 400, body: { error: "source required: a git URL or a folder" } };
    try {
      const made = await installModule(kernel.workspace, source, typeof body.name === "string" && body.name.trim() ? { name: body.name.trim() } : {});
      return ok({ installed: made.name, dir: made.dir, origin: made.origin });
    } catch (err) {
      return { status: 400, body: { error: err instanceof Error ? err.message : String(err) } };
    }
  }

  if (method === "POST" && path === "/api/modules/update") {
    const name = typeof body.name === "string" ? body.name.trim() : "";
    if (!name) return { status: 400, body: { error: "name required" } };
    try {
      const made = await updateModule(kernel.workspace, name, yesOf(body));
      // The owner's own update: a module that was on stays on, as what came.
      const repinned = repinModule(parseModuleSettings(kernel.settings.get(MODULES_KEY)), name, made.pin);
      if (repinned) kernel.settings.set(MODULES_KEY, repinned);
      // A running server serves the old code until it is brought up again.
      const status = await kernel.mcp.reload();
      return ok({ updated: made.name, origin: made.origin, ...(status[name] ?? {}) });
    } catch (err) {
      if (err instanceof UpdateAsk) return ok({ ask: { text: err.message, yes: err.yes } });
      return { status: 400, body: { error: err instanceof Error ? err.message : String(err) } };
    }
  }

  if (method === "POST" && path === "/api/modules/remove") {
    const name = typeof body.name === "string" ? body.name.trim() : "";
    if (!name) return { status: 400, body: { error: "name required" } };
    try {
      // Off first, so its server is down and its tools are gone before the code is.
      kernel.settings.set(MODULES_KEY, withModuleEnabled(parseModuleSettings(kernel.settings.get(MODULES_KEY)), name, false));
      await kernel.mcp.reload();
      removeModule(kernel.workspace, name);
      kernel.bus.emit({ kind: "module:disabled", name });
      return ok({ removed: name });
    } catch (err) {
      return { status: 400, body: { error: err instanceof Error ? err.message : String(err) } };
    }
  }

  /** A new instance of a blueprint, from Settings. Additive, so no approval. */
  if (method === "POST" && path === "/api/modules/instantiate") {
    const name = typeof body.module === "string" ? body.module.trim() : "";
    const instance = typeof body.name === "string" ? body.name.trim() : "";
    if (!name || !instance) return { status: 400, body: { error: "module and name required" } };
    const found = readWorkspaceModules(kernel.workspace).modules.find((m) => m.manifest.name === name);
    if (!found?.manifest.blueprint) return { status: 404, body: { error: `no blueprint module named ${name}` } };
    try {
      const project = instantiateBlueprint(
        { db: kernel.workspace.db, manifest: kernel.manifest, migrator: kernel.migrator, pages: kernel.pages, crons: kernel.crons },
        name,
        found.manifest.blueprint,
        instance,
      );
      return ok({ project });
    } catch (err) {
      return { status: 400, body: { error: err instanceof Error ? err.message : String(err) } };
    }
  }

  if (method === "POST" && path === "/api/modules/enable") {
    const name = typeof body.name === "string" ? body.name.trim() : "";
    const enabled = body.enabled === true;
    // A built-in feature switches in place; a workspace module brings a server up or down.
    if (kernel.isFeature(name)) {
      await kernel.setBuiltinEnabled(name, enabled);
      return ok({ name, enabled, builtin: true });
    }
    const found = readWorkspaceModules(kernel.workspace).modules.find((m) => m.manifest.name === name);
    if (!found) return { status: 404, body: { error: `no module named ${name}` } };
    // Switched on, the module is pinned as it is now: a later change waits for the owner to switch it on again.
    let pin: ModulePin | undefined;
    try {
      pin = enabled ? pinModule(kernel.workspace, found) : undefined;
    } catch (err) {
      return { status: 400, body: { error: err instanceof Error ? err.message : String(err) } };
    }
    kernel.settings.set(MODULES_KEY, withModuleEnabled(parseModuleSettings(kernel.settings.get(MODULES_KEY)), name, enabled, pin));
    const status = await kernel.mcp.reload();
    kernel.bus.emit({ kind: enabled ? "module:enabled" : "module:disabled", name });
    return ok({ name, enabled, ...(status[name] ?? {}) });
  }

  if (method === "GET" && path === "/api/crons") {
    /*
     * With where each job's runs live, and whether one is happening.
     *
     * A job used to be a row and a schedule: whether it was running right
     * now, and what it did last time, were not answerable from here at all.
     */
    const threads = new Map(
      kernel.conversations
        .list(kernel.profile.ownerId, { includeArchived: true })
        .map((c) => [c.id, c]),
    );
    const busyNow = new Set(kernel.busyConversations());
    const rates = parseRates(kernel.settings.get(RATES_KEY));
    return ok(
      kernel.crons.list().map((job) => {
        // Where its runs are written: its own thread, or its blob's.
        const thread = threads.get(kernel.jobPlace(job));
        // What its runs have cost, so the drawer can say it beside Run now.
        const spend = jobSpend(kernel, job, rates);
        /*
         * lastRunAt comes from the job, not its conversation.
         *
         * It used to be the thread's updated_at, which moves when the thread
         * is touched and does not exist at all for a job that has no thread.
         * The nightly backup had run since July and reported "never".
         */
        // When it fires next, from the scheduler that will fire it.
        const [nextRunAt] = job.enabled ? kernel.cronNextRuns(job.id, 1) : [];
        return {
          ...job,
          ...(thread
            ? { conversationId: thread.id, running: busyNow.has(thread.id) }
            : {}),
          ...(nextRunAt !== undefined ? { nextRunAt } : {}),
          ...(spend ? { spend } : {}),
          // Its last few runs, newest first, so its sheet says how each went and why.
          lastRuns: kernel.runs.finishedFor("cron", String(job.id), JOB_RUNS_SHOWN),
        };
      }),
    );
  }

  if (method === "POST" && path === "/api/crons/enable") {
    const id = Number(body.id);
    if (!Number.isInteger(id)) {
      return { status: 400, body: { error: "id required" } };
    }
    const enabled = body.enabled !== false;
    kernel.crons.setEnabled(id, enabled);
    kernel.reloadCron();
    return ok({ id, enabled });
  }

  if (
    method === "POST" &&
    (path === "/api/crons/create" || path === "/api/crons/update")
  ) {
    // The owner writing a schedule by hand is not the agent proposing one, so
    // it takes effect without the approval queue. It still goes through the
    // same validation, including the read-only rule on the query.
    const input = parseCronInput(body);
    if (typeof input === "string") {
      return { status: 400, body: { error: input } };
    }
    if ("field" in input) return { status: 400, body: input };
    // A schedule's name is how it is named everywhere, so two of one name are refused as a project's are.
    const others = kernel.crons.list().filter((j) => path !== "/api/crons/update" || j.id !== Number(body.id));
    const clash = checkName(input.name, { noun: "schedule", taken: others.map((j) => j.name) });
    if (clash) return { status: 400, body: nameRefusal(clash) };
    try {
      const job =
        path === "/api/crons/update"
          ? kernel.crons.update(Number(body.id), input)
          : kernel.crons.create(input);
      if (!job) return { status: 404, body: { error: "no such job" } };
      kernel.reloadCron();
      return ok(job);
    } catch (err) {
      return {
        status: 400,
        body: { error: err instanceof Error ? err.message : String(err) },
      };
    }
  }

  /*
   * A job's fixed post (cron/posttemplate.ts), set or cleared by the owner
   * here or with kos cron template: its runs send it unasked, so it is never
   * a chat's to write (crons is a trust table sql cannot touch), and a
   * template null clears it.
   */
  if (method === "POST" && path === "/api/crons/template") {
    const id = Number(body.id);
    if (!Number.isInteger(id)) return { status: 400, body: { error: "id required" } };
    if (body.template === undefined) return { status: 400, body: { error: "template required; null clears it" } };
    try {
      return ok(await kernel.setPostTemplate(id, body.template));
    } catch (err) {
      return { status: 400, body: { error: err instanceof Error ? err.message : String(err) } };
    }
  }

  /*
   * What its fixed post reads that a tainted run wrote, with each row as it
   * is now, and the owner's clearing of it: on the schedule's panel alone,
   * never a tool, audited. Neither /trust nor a template edit clears these.
   */
  if (method === "POST" && (path === "/api/crons/template/marks" || path === "/api/crons/template/marks/clear")) {
    const id = Number(body.id);
    if (!Number.isInteger(id)) return { status: 400, body: { error: "id required" } };
    try {
      return ok(path.endsWith("/clear") ? { cleared: kernel.clearPostMarks(id) } : { marks: kernel.postMarks(id) });
    } catch (err) {
      return { status: 400, body: { error: err instanceof Error ? err.message : String(err) } };
    }
  }

  // The post as it would go now, from current rows: the stored template, or a draft of one.
  if (method === "POST" && path === "/api/crons/template/preview") {
    const id = Number(body.id);
    if (!Number.isInteger(id)) return { status: 400, body: { error: "id required" } };
    try {
      return ok(await kernel.previewPost(id, body.template ?? undefined));
    } catch (err) {
      return { status: 400, body: { error: err instanceof Error ? err.message : String(err) } };
    }
  }

  // A schedule's saved yeses stay when what it does is edited; the owner clears them here, and its runs ask again.
  if (method === "POST" && path === "/api/crons/forget-permissions") {
    const id = Number(body.id);
    if (!Number.isInteger(id)) return { status: 400, body: { error: "id required" } };
    return ok({ id, cleared: kernel.permissions.forgetJob(id) });
  }

  if (method === "POST" && path === "/api/crons/delete") {
    const id = Number(body.id);
    if (!Number.isInteger(id)) {
      return { status: 400, body: { error: "id required" } };
    }
    /*
     * The thread goes with the job, here for good: the confirmation says
     * the runs go too. Removed first, so the job's own going (which archives
     * a thread it leaves behind, as cron.remove does) finds nothing left.
     */
    const exists = kernel.crons.get(id) !== undefined;
    if (exists) {
      kernel.sessions.clear(cronSessionId(id));
      kernel.conversations.remove(cronSessionId(id));
    }
    const removed = exists && kernel.crons.delete(id);
    if (removed) kernel.reloadCron();
    return ok({ id, removed });
  }

  if (method === "GET" && path === "/api/runs") {
    // One run by its id, for a search hit that opens it.
    const one = queryParams(req.url).get("id");
    if (one !== null) {
      const run = kernel.runs.get(Number(one));
      return run ? ok([run]) : { status: 404, body: { error: "no such run" } };
    }
    const limit = clampLimit(queryParams(req.url).get("limit"), 100);
    const onlyFailed = queryParams(req.url).get("failed") === "1";
    return ok(
      onlyFailed ? kernel.runs.failures(limit) : kernel.runs.recent(limit),
    );
  }

  if (method === "GET" && path === "/api/runs/timeline") {
    // Runs on their own, a page at a time, each with the runs it held and its steps counted, and the calls no run holds over
    // the same stretch; or with `ids`, those runs again (the ones still going on a page read earlier). Steps are read when opened.
    const q = queryParams(req.url);
    const ids = q.get("ids");
    if (ids !== null) {
      const wanted = ids.split(",").map(Number).filter((n) => Number.isInteger(n) && n > 0).slice(0, TIMELINE_PAGE);
      return ok({ runs: timelineRuns(kernel.workspace.db, wanted) });
    }
    const before = Number(q.get("before"));
    const looseFrom = Number(q.get("loose_from"));
    const filter = q.get("filter") ?? "all";
    const project = q.get("project") ?? "";
    const words = (q.get("q") ?? "").slice(0, 200);
    const keep = filter !== "all" || project || words.trim() ? runKeeper(kernel, isRunFilter(filter) ? filter : "all", project, words) : undefined;
    return ok(
      timeline(kernel.workspace.db, {
        ...(Number.isInteger(before) && before > 0 ? { before } : {}),
        ...(q.get("loose_from") !== null && Number.isInteger(looseFrom) && looseFrom >= 0 ? { looseFrom } : {}),
        ...(keep ? { keep } : {}),
        // Words read steps: a smaller page of the log for each, quickly; filters alone read on as far as they need.
        ...(words.trim() ? { scanMax: SEARCH_SCAN_MAX, budgetMs: SEARCH_BUDGET_MS } : {}),
        limit: clampLimit(q.get("limit"), TIMELINE_PAGE),
      }),
    );
  }

  if (method === "GET" && path === "/api/runs/steps") {
    // Number(null) is 0, an integer: an absent id is asked for, not looked up.
    const id = Number(queryParams(req.url).get("id") ?? NaN);
    if (!Number.isInteger(id) || id < 1) return { status: 400, body: { error: "id required" } };
    const found = runSteps(kernel.workspace.db, id);
    return found ? ok({ ...found, steps: withAskedAgain(kernel, found.steps) }) : { status: 404, body: { error: "no such run" } };
  }

  if (method === "GET" && path === "/api/runs/loose") {
    // The calls outside any run one origin started in [from, to): a day's row on the timeline, opened.
    const q = queryParams(req.url);
    const from = Number(q.get("from"));
    const to = Number(q.get("to"));
    const origin = q.get("origin");
    if (!Number.isInteger(from) || !Number.isInteger(to) || to <= from || !isLooseOrigin(origin)) return { status: 400, body: { error: "from, to and origin (you, approval, kos) required" } };
    if (to - from > LOOSE_SPAN_MS) return { status: 400, body: { error: "at most 31 days at once" } };
    const found = looseSteps(kernel.workspace.db, { from, to, origin });
    return ok({ ...found, steps: withAskedAgain(kernel, found.steps) });
  }


  if (method === "POST" && path === "/api/projects/status") {
    const slug = typeof body.slug === "string" ? body.slug : "";
    const status = typeof body.status === "string" ? body.status : "";
    const allowed = new Set([
      "born",
      "active",
      "dormant",
      "done",
      "archived",
    ]);
    if (!slug || !allowed.has(status)) {
      return {
        status: 400,
        body: { error: "slug and valid status required" },
      };
    }
    if (!kernel.manifest.get(slug)) {
      return { status: 404, body: { error: "project not found" } };
    }
    kernel.manifest.setStatus(
      slug,
      status as "born" | "active" | "dormant" | "done" | "archived",
    );
    return ok(kernel.manifest.get(slug));
  }

  if (method === "POST" && path === "/api/projects/update") {
    const slug = typeof body.slug === "string" ? body.slug : "";
    if (!slug) return { status: 400, body: { error: "slug required" } };
    if (!kernel.manifest.get(slug)) return { status: 404, body: { error: "project not found" } };
    const patch: { name?: string; description?: string | null; type?: string } = {};
    if (typeof body.name === "string") patch.name = body.name;
    if (typeof body.description === "string" || body.description === null) patch.description = body.description as string | null;
    if (typeof body.type === "string") patch.type = body.type;
    try {
      return ok(kernel.manifest.update(slug, patch));
    } catch (err) {
      return refusedWith(err);
    }
  }

  if (method === "POST" && path === "/api/projects/colour") {
    const slug = typeof body.slug === "string" ? body.slug : "";
    const colour = body.colour === null ? null : typeof body.colour === "string" ? body.colour.trim() : undefined;
    if (!slug || colour === undefined) return { status: 400, body: { error: "slug and a colour (#rrggbb, or null for the name's) required" } };
    if (!kernel.manifest.get(slug)) return { status: 404, body: { error: "project not found" } };
    try {
      kernel.manifest.setColour(slug, colour);
    } catch (err) {
      return { status: 400, body: { error: err instanceof Error ? err.message : String(err) } };
    }
    return ok(kernel.manifest.get(slug));
  }

  if (method === "POST" && path === "/api/projects/delete") {
    const slug = typeof body.slug === "string" ? body.slug : "";
    if (!slug) {
      return { status: 400, body: { error: "slug required" } };
    }
    if (!kernel.manifest.get(slug)) {
      return { status: 404, body: { error: "project not found" } };
    }
    // Refused whole, before anything goes, when its trash has no free place in the workspace's.
    try {
      return ok(kernel.deleteProject(slug));
    } catch (err) {
      return { status: 409, body: { error: err instanceof Error ? err.message : String(err) } };
    }
  }

  if (method === "GET" && path === "/api/pages") {
    const project =
      typeof (body as { project?: unknown }).project === "string"
        ? (body as { project: string }).project
        : undefined;
    // Query string project= is not in body for GET; parse from url if present.
    const qsProject = projectFromUrl(req.url);
    const records = kernel.pages.list(qsProject ?? project);
    // The list does not wait on its figures: whatever is not in by then is left off this time.
    const headlines: (Headline | undefined)[] = [];
    const all = Promise.all(records.map((record, i) => (record.kind === "html" ? kernel.headlines.of(record).then((h) => (headlines[i] = h)) : undefined)));
    await Promise.race([all, new Promise((r) => setTimeout(r, HEADLINES_WAIT_MS).unref())]);
    return ok(records.map((record, i) => ({ ...record, ...(headlines[i] ? { headline: headlines[i] } : {}) })));
  }

  /*
   * An artifact's window.kos, relayed by the dashboard. Each call is checked
   * against the artifact's own declarations and project (systems/pagebridge.ts);
   * a refusal is answered plainly and logged. `save` is the owner's edit to a
   * doc or a sheet, kept as its next version.
   */
  // One kept version of an HTML artifact, to preview before restoring it.
  const versionGet = method === "GET" ? /^\/api\/pages\/([^/]+)\/versions\/(\d+)$/.exec(path) : null;
  if (versionGet) {
    const page = kernel.pages.version(decodeURIComponent(versionGet[1]!), Number(versionGet[2]));
    return page ? ok(page) : { status: 404, body: { error: "no such version" } };
  }
  const bridgeCall = /^\/api\/pages\/([^/]+)\/(query|write|file|save|history|rollback)$/.exec(path);
  if (bridgeCall) {
    const id = decodeURIComponent(bridgeCall[1]!);
    const verb = bridgeCall[2]!;
    const got = kernel.pages.get(id);
    if (!got) return { status: 404, body: { error: "page not found" } };
    // Who made each: KOS's chats by their titles, as the owner knows them.
    if (verb === "history" && method === "GET") return ok(kernel.pages.history(id).map((v) => (v.by?.kind === "kos" && v.by.chat ? { ...v, by: { ...v.by, title: kernel.conversations.get(v.by.chat)?.title ?? null } } : v)));
    if (verb === "rollback" && method === "POST") {
      try {
        return ok(kernel.pages.rollback(id, Number(body.version), body.base));
      } catch (err) {
        return { status: err instanceof EditConflict ? 409 : 400, body: { error: err instanceof Error ? err.message : String(err) } };
      }
    }
    if (method !== "POST" || got.kind !== "html" || (verb !== "query" && verb !== "write" && verb !== "file" && verb !== "save")) return { status: 404, body: { error: "not found" } };
    try {
      return ok(await kernel.artifactCall(id, verb, body));
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return { status: err instanceof BridgeRefusal ? 403 : err instanceof EditConflict ? 409 : 400, body: { error: message, ...(err instanceof EditConflict ? { whole: err.whole } : {}) } };
    }
  }

  /*
   * The Artifacts page: every artifact, each with whether a capture of it
   * exists and whether it is older than the artifact, so the gallery can
   * show the capture or ask for a fresh one. An older widget page, which
   * the check never draws, comes with its outline (each widget's type and
   * width) for the gallery to draw instead. `?trashed=1` lists the trash
   * instead.
   */
  if (method === "GET" && path === "/api/artifacts") {
    // So what a hand-deleted blob made reads as a removed blob's, with its Delete, without a reboot.
    kernel.roles.retireDeleted();
    const trashed = queryParams(req.url).get("trashed") === "1";
    return ok(
      kernel.pages.list(undefined, { trashed }).map((record) => {
        const at = captureTime(kernel.pages.capturesDir(record.id));
        const widgets = record.kind === "spec" ? widgetOutline(kernel, record.id) : undefined;
        return { ...record, ...(at ? { capturedAt: at } : {}), ...(widgets ? { outline: widgets } : {}) };
      }),
    );
  }

  /*
   * The owner's management of one artifact: rename, duplicate, move, trash,
   * restore, and delete for good, which only one in the trash may be.
   * Owner-only as every route past the token is: KOS's own tools rename,
   * copy and move within their reach, and delete nothing. Each is audited.
   */
  const manage = method === "POST" ? /^\/api\/artifacts\/([^/]+)\/(rename|duplicate|move|trash|restore|delete)$/.exec(path) : null;
  if (manage) {
    const id = decodeURIComponent(manage[1]!);
    const verb = manage[2]!;
    if (!kernel.pages.record(id)) return { status: 404, body: { error: "artifact not found" } };
    const args: Record<string, unknown> = { id, ...(verb === "rename" ? { title: body.title, description: body.description } : verb === "move" ? { project: body.project, blob: body.blob } : {}) };
    const audit = (result: string, isError: boolean): void => void kernel.audit.record({ tool: `artifact.${verb}`, args, result, isError, userId: kernel.profile.ownerId });
    try {
      const done = authoring.run({ kind: "owner" }, () => manageArtifact(kernel.pages, id, verb, body));
      audit(JSON.stringify(done), false);
      return ok(done);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      audit(message, true);
      return refusedWith(err, err instanceof ArtifactTrashed ? 409 : 400);
    }
  }
  /*
   * Asking KOS about an artifact from its viewer (the Ask bar): the owner's
   * words, and the place they pointed at by id, go to the chat that owns it
   * as a turn of theirs, through every guard a chat turn has. KOS changes it
   * there by path on the version it read, and the viewer hears the version.
   * The answer is the turn's: what KOS said, and the version asked on.
   */
  const asking = method === "POST" ? /^\/api\/artifacts\/([^/]+)\/ask$/.exec(path) : null;
  if (asking) {
    const id = decodeURIComponent(asking[1]!);
    const made = artifactRequest(kernel, id, body.text, body.anchor);
    if ("status" in made) return made;
    const key = `ask:${id}`;
    if (!kernel.askTurns.begin(key)) return { status: 409, body: { error: "KOS is still working on your last ask about this artifact; wait for it to finish" } };
    try {
      const res = await ownerTurn(kernel, made.session, made.request, { tainted: made.tainted });
      // A turn waiting on the owner's yes holds the place until it really ends.
      if (res.ended) void res.ended.then(() => kernel.askTurns.end(key), () => kernel.askTurns.end(key));
      else kernel.askTurns.end(key);
      return ok({ chat: made.session, version: made.version, reply: res.reply });
    } catch (err) {
      kernel.askTurns.end(key);
      return { status: 400, body: { error: err instanceof Error ? err.message : String(err) } };
    }
  }
  // A place the owner picked, in KOS's words from the artifact's files: the Ask bar's chip.
  const describing = method === "POST" ? /^\/api\/artifacts\/([^/]+)\/anchor$/.exec(path) : null;
  if (describing) {
    const view = kernel.pages.view(decodeURIComponent(describing[1]!));
    if (!view) return { status: 404, body: { error: "artifact not found" } };
    const given = anchorOf(body.anchor);
    if (!given) return { status: 400, body: { error: "a place is a part's id, a tab's with its range, or an element's id" } };
    const refused = anchorRefusal(view.kind, view.files, given);
    const place = describeAnchor(view.kind, view.files, given);
    // Gone from the artifact: a 404 the chip reads as removed; another kind's way of pointing is a bad request.
    if (refused) return { status: pointsBy(view.kind) === wayOf(given) ? 404 : 400, body: { error: refused } };
    return ok(place);
  }
  /*
   * The owner's notes on an artifact: a thread pinned to a place (or the
   * whole of it) that KOS can reply in. Owner-only as every route is; what
   * the routes write is the owner's, and only a note's owner words are ever
   * sent to KOS, by Do it or by naming @KOS, as the Ask bar sends them.
   */
  const notesRoute = /^\/api\/artifacts\/([^/]+)\/notes(?:\/(\d+)\/(reply|resolve|delete|ask))?$/.exec(path);
  if (notesRoute) {
    const id = decodeURIComponent(notesRoute[1]!);
    const got = kernel.pages.get(id);
    if (!got || got.kind !== "html") return { status: 404, body: { error: "artifact not found" } };
    if (!notesRoute[2]) {
      if (method === "GET") return ok(notesOf(kernel, id));
      if (method !== "POST") return { status: 404, body: { error: "not found" } };
    } else if (method !== "POST") return { status: 404, body: { error: "not found" } };
    const noteId = notesRoute[2] ? Number(notesRoute[2]) : undefined;
    const verb = notesRoute[3] ?? "create";
    /*
     * A note sent to KOS: its owner words, anchored where it is, to the owning
     * chat; the turn runs on its own and KOS replies in the thread. The place
     * for one turn per note is taken first, and held, with the turn's leave
     * to reply in this note, until the turn has really ended, through any
     * wait for the owner's yes. `before` runs once the place is taken and
     * before the turn starts (Do it's line in the thread).
     */
    const sendNote = (note: ArtifactNote, before?: () => ArtifactNote): { note: ArtifactNote; sent?: string; error?: string; busy?: true } => {
      const words = note.replies.filter((r) => r.by === "owner").map((r) => r.text).join("\n\n");
      // A note on a part that is gone goes about the whole artifact.
      const view = kernel.pages.view(id);
      const anchor = note.anchor && view && !anchorRefusal(view.kind, view.files, note.anchor) ? note.anchor : null;
      const made = artifactRequest(kernel, id, words, anchor, note.id);
      if ("status" in made) return { note, error: (made.body as { error: string }).error };
      const key = `note:${id}#${note.id}`;
      if (!kernel.askTurns.begin(key)) return { note, error: "KOS is still working on this comment", busy: true };
      let shown = note;
      try {
        shown = before?.() ?? note;
      } catch (err) {
        kernel.askTurns.end(key);
        throw err;
      }
      const over = (): void => {
        kernel.askTurns.forgetNote(id, note.id);
        kernel.askTurns.end(key);
      };
      void ownerTurn(kernel, made.session, made.request, { tainted: made.tainted, replyNote: { artifact: id, note: note.id } })
        .then((res) => (res.ended ? res.ended.then(over, over) : over()))
        .catch((err: unknown) => {
          over();
          console.error(`note ${note.id} on ${id}: ${err instanceof Error ? err.message : String(err)}`);
        });
      return { note: shown, sent: made.session };
    };
    try {
      if (got.record.trashedAt !== undefined && verb !== "delete") return { status: 409, body: { error: "this artifact is in the trash; restore it to write notes on it" } };
      if (verb === "create") {
        const view = kernel.pages.view(id);
        const place = view ? placeIn(view, body.anchor) : null;
        if (typeof place === "string") return { status: 400, body: { error: place } };
        const label = place && view ? describeAnchor(view.kind, view.files, place).label : undefined;
        const note = kernel.notes.create(id, { anchor: place, text: body.text, version: kernel.pages.latestVersion(id) ?? 0, ...(label ? { label } : {}) });
        return ok(namesKos(String(body.text)) ? sendNote(note) : { note });
      }
      if (verb === "reply") {
        const note = kernel.notes.reply(id, noteId!, "owner", body.text);
        if (!namesKos(String(body.text))) return ok({ note });
        // A thread this reply filled has no room for KOS's: it is kept, and nothing starts.
        if (kernel.notes.full(note)) return ok({ note, error: "this comment's thread is full, so it was not sent to KOS; start a new comment to ask again" });
        return ok(sendNote(note));
      }
      if (verb === "resolve") return ok({ note: kernel.notes.resolve(id, noteId!, body.resolved !== false) });
      if (verb === "delete") return kernel.notes.remove(id, noteId!) ? ok({ deleted: true }) : { status: 404, body: { error: "no such note" } };
      const note = kernel.notes.get(id, noteId!);
      if (!note) return { status: 404, body: { error: "no such note" } };
      // KOS's reply would not fit: said before anything starts.
      if (kernel.notes.full(note)) return { status: 409, body: { error: "this comment's thread is full; start a new comment to ask KOS again" } };
      // A line in the thread saying it went to KOS, written before the turn starts: neither the owner's words nor KOS's, and never sent.
      const sent = sendNote(note, () => kernel.notes.reply(id, note.id, "asked", "Asked KOS to do it"));
      if (sent.error) return { status: 409, body: { error: sent.error, ...(sent.busy ? { busy: true } : {}) } };
      return ok(sent);
    } catch (err) {
      return { status: err instanceof NoteRefusal ? 400 : 500, body: { error: err instanceof Error ? err.message : String(err) } };
    }
  }
  /*
   * An artifact as a file to keep (artifactexport.ts): ?format= one its
   * kind has, &tab= one of a sheet's tabs for its CSV, &theme= for an HTML
   * or a PDF (light unless dark is asked). The owner's, behind the token as
   * every route is, and refused when another site's page asks for it, even
   * to read: a request it starts would carry the owner's data off as a
   * download, and print in KOS's Chrome. Never of what is in the trash.
   * Each is kept in the audit log as artifact.export, refusals too.
   */
  const exporting = method === "GET" ? /^\/api\/artifacts\/([^/]+)\/export$/.exec(path) : null;
  if (exporting) {
    const id = decodeURIComponent(exporting[1]!);
    const params = queryParams(req.url);
    const format = params.get("format") ?? "";
    const tab = params.get("tab") ?? undefined;
    const theme = params.get("theme") === "dark" ? "dark" : "light";
    const args: Record<string, unknown> = { id, format, ...(tab !== undefined ? { tab } : {}), theme };
    const refuse = (status: number, error: string): ApiResponse => {
      void kernel.audit.record({ tool: "artifact.export", args, result: error, isError: true, userId: kernel.profile.ownerId });
      return { status, body: { error } };
    };
    if (fromAnotherSite(req, options.allowedOrigins)) return refuse(403, "an export is asked from the dashboard itself, not from another site");
    const got = kernel.pages.get(id);
    if (!got || got.kind !== "html") return refuse(404, "artifact not found");
    if (got.record.trashedAt !== undefined) return refuse(409, "this artifact is in the trash; restore it to export it");
    if (!isExportFormat(format)) return refuse(400, "format is one of pdf, md, html or csv");
    try {
      const file = await kernel.exporter.export(id, format, { theme, ...(tab !== undefined ? { tab } : {}) });
      const headers = {
        "content-type": file.type,
        "content-length": String(file.body.byteLength),
        "content-disposition": attachment(file.name),
        "cache-control": "no-store",
        "x-content-type-options": "nosniff",
        // A file to save, never a page on the dashboard's origin: should a browser draw it anyway, it runs nothing there.
        "content-security-policy": "sandbox; default-src 'none'",
      };
      // Kept as sent only once there is a response to send.
      void kernel.audit.record({ tool: "artifact.export", args, result: `${file.name}, ${file.body.byteLength} bytes`, isError: false, userId: kernel.profile.ownerId });
      return { status: 200, body: file.body, headers };
    } catch (err) {
      return refuse(err instanceof ExportUnavailable ? 503 : err instanceof ExportRefusal ? 400 : 500, err instanceof Error ? err.message : String(err));
    }
  }
  const artifactRoute = /^\/api\/artifacts\/([^/]+)\/(thumb|check)$/.exec(path);
  if (artifactRoute) {
    const id = decodeURIComponent(artifactRoute[1]!);
    const got = kernel.pages.get(id);
    if (!got || got.kind !== "html") return { status: 404, body: { error: "artifact not found" } };
    if (artifactRoute[2] === "thumb" && method === "GET") {
      const theme = new URL(req.url ?? "/", "http://x").searchParams.get("theme") === "dark" ? "dark" : "light";
      // The 900 px thumbnail where the check took one; an older capture's half-size desktop render until it is checked again.
      const file = [`thumb-${theme}.jpg`, `desktop-${theme}.small.jpg`].map((f) => join(kernel.pages.capturesDir(id), f)).find((f) => existsSync(f));
      if (!file) return { status: 404, body: { error: "no capture yet" } };
      const bytes = readFileSync(file);
      return { status: 200, body: bytes, headers: { "content-type": "image/jpeg", "content-length": String(bytes.byteLength), "cache-control": "no-cache", "x-content-type-options": "nosniff" } };
    }
    if (artifactRoute[2] === "check" && method === "POST") {
      if (got.record.trashedAt !== undefined) return { status: 409, body: { error: "this artifact is in the trash, so it is not drawn again" } };
      try {
        const report = await kernel.checker.check(id, "gallery");
        return ok({ findings: report.findings, capturedAt: captureTime(kernel.pages.capturesDir(id)) });
      } catch (err) {
        return { status: 400, body: { error: err instanceof Error ? err.message : String(err) } };
      }
    }
    return { status: 404, body: { error: "not found" } };
  }

  if (method === "GET" && path.startsWith("/api/pages/")) {
    const id = decodeURIComponent(path.slice("/api/pages/".length));
    const got = kernel.pages.get(id);
    if (!got) return { status: 404, body: { error: "page not found" } };
    if (got.kind === "html") return ok({ record: got.record, kind: "html", page: got.page });
    const { data, errors } = await loadPageData(kernel, got.record.projectSlug, got.spec);
    return ok({ record: got.record, kind: "spec", spec: got.spec, data, errors });
  }

  if (method === "POST" && path === "/api/query") {
    const sql = typeof body.sql === "string" ? body.sql : "";
    if (!sql) return { status: 400, body: { error: "sql required" } };
    try {
      return ok(runDisplayQuery(kernel.workspace.reader, sql));
    } catch (err) {
      return {
        status: 400,
        body: { error: err instanceof Error ? err.message : String(err) },
      };
    }
  }

  if (method === "POST" && path === "/api/mutate") {
    // The caller names a widget; the target comes from the stored spec, never
    // from the request. A widget can only mutate what it declared.
    const pageId = typeof body.pageId === "string" ? body.pageId : "";
    const widgetIndex = Number(body.widgetIndex);
    if (!pageId || !Number.isInteger(widgetIndex) || widgetIndex < 0) {
      return {
        status: 400,
        body: { error: "pageId and widgetIndex required" },
      };
    }
    const page = kernel.pages.get(pageId);
    if (!page || page.kind !== "spec") return { status: 404, body: { error: "page not found" } };
    // A page in the trash is left as it is, its tables too: only a restore gives its widgets back their writes.
    if (page.record.trashedAt !== undefined) return { status: 409, body: { error: "this page is in the trash, so its widgets change nothing; restore it first" } };
    const widget = page.spec.widgets[widgetIndex];
    if (!widget) return { status: 404, body: { error: "widget not found" } };
    if (!WRITE_CAPABLE.has(widget.type)) {
      return { status: 403, body: { error: "widget is not write-capable" } };
    }
    const target = (widget as { mutate?: MutationTarget }).mutate;
    if (!target) {
      return {
        status: 403,
        body: { error: "widget declares no mutation target" },
      };
    }

    const values = (body.values ?? {}) as Record<string, unknown>;
    const key =
      body.key && typeof body.key === "object"
        ? (body.key as { column: string; value: unknown })
        : undefined;
    let edit: WidgetEdit;
    if (body.op === "insert") edit = { op: "insert", values };
    else if (body.op === "update") {
      if (!key) return { status: 400, body: { error: "key required for update" } };
      edit = { op: "update", key, values };
    } else if (body.op === "delete") {
      if (!key) return { status: 400, body: { error: "key required for delete" } };
      edit = { op: "delete", key };
    } else {
      return { status: 400, body: { error: "invalid op" } };
    }

    // Held again now, not only when the page was written: a spec on disk can name any table.
    const slug = page.record.projectSlug;
    if (slug === null || !kernel.pages.specMayWrite(slug, target.table)) {
      return { status: 403, body: { error: `"${target.table}" is not a table of this page's project` } };
    }
    try {
      return ok(executeMutation(kernel.workspace.db, target, edit));
    } catch (err) {
      return {
        status: 400,
        body: { error: err instanceof Error ? err.message : String(err) },
      };
    }
  }

  if (method === "POST" && path === "/api/approve") {
    const id = Number(body.id);
    if (!Number.isInteger(id)) return { status: 400, body: { error: "id required" } };
    // Asked of the dashboard's handler: the dashboard, the CLI through the API, or the phone's relay, which decides its own asks through chat.decide.
    // A one-time code typed on the card goes to the host's memory with the yes, and nowhere else.
    const code = typeof body.code === "string" ? { code: body.code } : {};
    // A yes given by a key is judged again now, as the list judged it: a file that appeared since, or anything else
    // the host no longer finds safe for a key, is refused and stays asked, for its button.
    if (body.keyed === true) {
      const action = kernel.approvals.get(id);
      const bar = action && action.status === "pending" ? barredFor(kernel, action) : null;
      if (bar) return ok({ ok: false, message: `#${id} was not approved from a key: it ${bar.reason}. Decide it with its button.` });
    }
    return ok(await kernel.approve(id, undefined, { remember: body.remember === true, surface: apiSurface(body), ...code, ...(body.keyed === true ? { keyed: true } : {}) }));
  }

  if (method === "POST" && path === "/api/deny") {
    const id = Number(body.id);
    if (!Number.isInteger(id)) return { status: 400, body: { error: "id required" } };
    return ok(await kernel.deny(id, undefined, { surface: apiSurface(body) }));
  }

  if (method === "POST" && path === "/api/kill") {
    if (body.halted) kernel.killSwitch.halt();
    else kernel.killSwitch.resume();
    return ok({ halted: kernel.killSwitch.halted });
  }

  // A quick question on the side (/btw): answered with the named chat's
  // history as context, streamed under aside:<id>, and recorded nowhere, so
  // the chat it is about is left exactly as it was.
  if (method === "POST" && path === "/api/aside") {
    const text = typeof body.text === "string" ? body.text : "";
    if (text === "") return { status: 400, body: { error: "text required" } };
    const contextId =
      typeof body.contextId === "string" && body.contextId.length > 0
        ? body.contextId
        : undefined;
    const prior = Array.isArray(body.prior)
      ? (body.prior as { role: string; text: string }[])
          .filter((t) => (t.role === "user" || t.role === "assistant") && typeof t.text === "string")
          .map((t) => ({
            role: t.role as "user" | "assistant",
            content: [{ type: "text" as const, text: t.text }],
          }))
      : [];
    try {
      const res = await kernel.handleMessage(text, {
        // Keyed so the client can subscribe to the live view: aside:<chat id>,
        // or aside:global when no chat is open.
        sessionId: `aside:${contextId ?? "global"}`,
        noSession: true,
        channel: "dashboard",
        // Purely a question: no tools and no MCP. An empty allow-list permits
        // nothing on either engine, so the model answers from the context it
        // was handed and cannot act on the workspace from the side.
        allow: [],
        owner: true,
        ...(contextId ? { contextFrom: contextId } : {}),
        ...(prior.length ? { priorTurns: prior } : {}),
      });
      return ok({ reply: res.reply });
    } catch (err) {
      return {
        status: 400,
        body: { error: err instanceof Error ? err.message : String(err) },
      };
    }
  }

  if (method === "POST" && path === "/api/message") {
    const text = typeof body.text === "string" ? body.text : "";
    if (text === "") return { status: 400, body: { error: "text required" } };
    const sessionId =
      typeof body.sessionId === "string" && body.sessionId.length > 0
        ? body.sessionId
        : primarySessionId(kernel.profile.ownerId);
    const userId =
      typeof body.userId === "string" && body.userId.length > 0
        ? body.userId
        : kernel.profile.ownerId;
    // The orchestrator is reachable from the chat list like any other thread,
    // and it has to be the same agent there as it is under cmd-K. Routing on
    // the id keeps one definition of what it can do instead of two doors with
    // different toolkits behind them.
    const attachments = parseAttachments(body.attachments);
    try {
      // A slash command is bookkeeping, not something to ask a model about.
      // Checked before the thread is routed: in a project's or KOS's own
      // thread the commands used to reach the model as prose, which
      // improvised an answer to "/status".
      // Words a microphone heard are never one, whatever they begin with.
      const heard = heardIn(kernel, body);
      const command = heard ? null : await kernel.runCommandIn(sessionId, userId, text);
      if (command) return ok(command);
      return ok(await ownerTurn(kernel, sessionId, text, { userId, attachments, heard, ...(body.live === true ? { live: true } : {}) }));
    } catch (err) {
      // An attachment we cannot send is the caller's problem to fix, not a
      // server fault, and they need to be told which file and why.
      return {
        status: 400,
        // Words a Stop took before they were read, or whose chat was deleted, go back as they stood, edited while they waited or not.
        body: { error: err instanceof Error ? err.message : String(err), ...((err instanceof StoppedUnreadError || err instanceof BindingGoneError) && err.words !== undefined ? { unread: err.words } : {}) },
      };
    }
  }

  if (method === "POST" && path === "/api/orchestrator") {
    const text = typeof body.text === "string" ? body.text : "";
    if (text === "") return { status: 400, body: { error: "text required" } };
    try {
      return ok(
        await kernel.handleOrchestratorTurn(text, {
          channel: "dashboard",
          attachments: parseAttachments(body.attachments),
          owner: true,
        }),
      );
    } catch (err) {
      return {
        status: 400,
        body: { error: err instanceof Error ? err.message : String(err) },
      };
    }
  }

  /**
   * A file the owner put into a folder from the dashboard: a blob's folder,
   * or any folder the file manager may touch. The project route stays for
   * projects, since it also touches the project.
   */
  if (method === "POST" && path === "/api/files/upload") {
    try {
      const dir = typeof body.dir === "string" ? body.dir : "";
      return ok(writeFileInto(kernel.workspace, dir, parseUpload({ ...body, dir: "" })));
    } catch (err) {
      return { status: 400, body: { error: err instanceof Error ? err.message : String(err) } };
    }
  }

  if (method === "GET" && path === "/api/files") {
    // The path comes from the client, so it goes through the jail; a traversal
    // attempt throws there rather than being sanitised here.
    const target = queryParams(req.url).get("path") ?? ".";
    try {
      return ok({ path: target, entries: listDirectory(kernel.workspace, target) });
    } catch (err) {
      // A project's folder is made by the first thing written into it. Until
      // then the project has no files, which is not an error to show over
      // its workspace panel; anything else missing is still a wrong path.
      const project = /^projects\/([^/]+)\/?$/.exec(target);
      if (project?.[1] && kernel.manifest.get(project[1]) && !existsSync(kernel.workspace.resolve(target))) {
        return ok({ path: target, entries: [] });
      }
      return {
        status: 400,
        body: { error: err instanceof Error ? err.message : String(err) },
      };
    }
  }

  /** A document's words, as KOS reads them: the Raw view of a PDF or an Office file. */
  if (method === "GET" && path === "/api/file/text") {
    const target = queryParams(req.url).get("path") ?? "";
    if (!target) return { status: 400, body: { error: "path required" } };
    try {
      return ok(await readForText(kernel.workspace, target));
    } catch (err) {
      return { status: 400, body: { error: err instanceof Error ? err.message : String(err) } };
    }
  }

  if (method === "GET" && path === "/api/file") {
    const target = queryParams(req.url).get("path") ?? "";
    if (!target) return { status: 400, body: { error: "path required" } };
    try {
      return ok(readForView(kernel.workspace, target));
    } catch (err) {
      return {
        status: 400,
        body: { error: err instanceof Error ? err.message : String(err) },
      };
    }
  }

  /*
   * The owner managing their files by hand: rename, move, copy, delete,
   * new folder, download. Theirs, so no approval; jailed, so no escape;
   * and the workspace's own files refused by name.
   */
  if (method === "POST" && (path === "/api/files/rename" || path === "/api/files/copy" || path === "/api/files/mkdir")) {
    try {
      // A file from outside text stays marked so under its new name, as KOS's own files.mv and files.cp keep it.
      if (path === "/api/files/rename") {
        const from = managedPath(kernel.workspace, body.from).rel;
        const done = renameEntry(kernel.workspace, body.from, body.to);
        kernel.carryOutside(from, done.path);
        return ok(done);
      }
      if (path === "/api/files/copy") {
        const from = managedPath(kernel.workspace, body.from).rel;
        const done = copyEntry(kernel.workspace, body.from, typeof body.to === "string" ? body.to : undefined);
        kernel.carryOutside(from, done.path);
        return ok(done);
      }
      return ok(makeDir(kernel.workspace, body.path));
    } catch (err) {
      return { status: 400, body: { error: err instanceof Error ? err.message : String(err) } };
    }
  }

  /*
   * Show in Finder: a workspace file selected in a Finder window on the Mac
   * the host runs on (reveal.ts). The owner's act from the dashboard, past
   * the token, write key and cross-site checks above; never a tool. It runs
   * nothing, and is audited, refused or not.
   */
  if (method === "POST" && path === "/api/files/reveal") {
    const args = { path: typeof body.path === "string" ? body.path : null };
    const audit = (result: string, isError: boolean): void => void kernel.audit.record({ tool: "files.reveal", args, result, isError, userId: kernel.profile.ownerId });
    try {
      const done = await reveal(kernel.workspace, body.path, options.opener ?? hostOpener());
      audit("shown in Finder", false);
      return ok(done);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      audit(message, true);
      return { status: 400, body: { error: message } };
    }
  }

  // Office views, thumbnails, a file's facts, search, recents and the trash (filesroutes.ts).
  if (path.startsWith("/api/file")) {
    const range = req.headers?.range;
    const files = await handleFilesRoute(kernel.workspace, { method, path, query: queryParams(req.url), body, ...(typeof range === "string" ? { range } : {}) }, defaultFilesDeps((slug) => kernel.manifest.get(slug)?.name, (p) => fileTainted(p, { taintedFiles: kernel.outsideFiles() })));
    if (files) return files;
  }

  if (method === "GET" && path === "/api/browser/status") {
    return ok(kernel.browser.status());
  }

  /*
   * The owner's own hands on the browser's chrome, as against its pages:
   * an address bar, back and forward, a new tab, a closed one. A tab the
   * owner opens is nobody's; an agent sent to it with @tab: takes it.
   */
  if (method === "POST" && path === "/api/browser/navigate") {
    const tab = typeof body.tab === "string" ? body.tab : "";
    if (!tab) return { status: 400, body: { error: "tab required" } };
    const url = typeof body.url === "string" ? body.url.trim() : "";
    const action = body.action;
    try {
      if (url) {
        await kernel.browser.navigate(tab, url);
        return ok({ went: true });
      }
      if (action === "back" || action === "forward") return ok({ went: await kernel.browser.history(tab, action === "back" ? -1 : 1) });
      if (action === "reload") {
        await kernel.browser.reload(tab);
        return ok({ went: true });
      }
      return { status: 400, body: { error: "url or action (back, forward, reload) required" } };
    } catch (err) {
      return { status: 400, body: { error: err instanceof Error ? err.message : String(err) } };
    }
  }

  if (method === "POST" && path === "/api/browser/tabs") {
    const url = typeof body.url === "string" && body.url.trim() ? body.url.trim() : undefined;
    try {
      return ok({ tab: await kernel.browser.openTab(url) });
    } catch (err) {
      return { status: 400, body: { error: err instanceof Error ? err.message : String(err) } };
    }
  }

  if (method === "POST" && path === "/api/browser/tabs/close") {
    const tab = typeof body.tab === "string" ? body.tab : "";
    if (!tab) return { status: 400, body: { error: "tab required" } };
    try {
      await kernel.browser.closeTab(tab);
      return ok({ closed: tab });
    } catch (err) {
      return { status: 400, body: { error: err instanceof Error ? err.message : String(err) } };
    }
  }

  /*
   * How Chrome is run: shown or not, which binary, unpacked extensions,
   * and where the address bar searches. A change takes effect when the
   * browser next starts.
   */
  if (method === "GET" && path === "/api/browser/settings") {
    return ok(browserSettings(kernel));
  }

  if (method === "POST" && path === "/api/browser/settings") {
    const config = { ...kernel.browserConfig() };
    if (typeof body.headed === "boolean") config.headed = body.headed;
    if (typeof body.chrome === "string") {
      const chrome = body.chrome.trim();
      if (chrome) config.chrome = chrome;
      else delete config.chrome;
    }
    if (Array.isArray(body.extensions)) config.extensions = body.extensions.filter((p): p is string => typeof p === "string");
    if (typeof body.search === "string") {
      const search = body.search.trim();
      if (search && !search.includes("%s")) return { status: 400, body: { error: "search wants a URL with %s where the words go" } };
      config.search = search || DEFAULT_SEARCH;
    }
    kernel.setBrowserConfig(config);
    return ok(browserSettings(kernel));
  }

  if (method === "POST" && path === "/api/browser/restart") {
    try {
      return ok(await kernel.restartBrowser());
    } catch (err) {
      return { status: 400, body: { error: err instanceof Error ? err.message : String(err) } };
    }
  }

  if (method === "GET" && path === "/api/file/download") {
    const target = queryParams(req.url).get("path") ?? "";
    if (!target) return { status: 400, body: { error: "path required" } };
    try {
      const raw = readBytes(kernel.workspace, target);
      return {
        status: 200,
        body: raw.bytes,
        headers: {
          "content-type": raw.contentType,
          "content-length": String(raw.bytes.byteLength),
          "content-disposition": `attachment; filename="${raw.name.replace(/[^\x20-\x7e]|["\\]/g, "_")}"`,
          "x-content-type-options": "nosniff",
        },
      };
    } catch (err) {
      return { status: 400, body: { error: err instanceof Error ? err.message : String(err) } };
    }
  }

  if (method === "GET" && path === "/api/settings") {
    // Values are never sent back, only whether one is set and its last four
    // characters, which is enough to tell two keys apart and no use to anyone.
    const envPath = options.envPath;
    const secrets = maskedKeys(kernel.secrets, process.env, options.verifiers);
    const settings: Record<string, { label: string; hint: string; value: string }> = {};
    for (const [key, meta] of Object.entries(WRITABLE_SETTINGS)) {
      settings[key] = { ...meta, value: process.env[key] ?? "" };
    }
    return ok({
      workspace: kernel.workspace.root,
      profile: {
        name: kernel.profile.name,
        timezone: kernel.profile.timezone,
        ownerId: kernel.profile.ownerId,
      },
      retention: kernel.sessions.retention(),
      buildModel:
        kernel.settings.get<{ buildModel?: string }>(BUILD_SETTINGS_KEY)?.buildModel ??
        null,
      retentionDefaults: RETENTION_DEFAULTS,
      halted: kernel.killSwitch.halted,
      envPath: envPath ?? null,
      // Said plainly, because "why will it not save" is otherwise a mystery
      // whose answer is in a comment in another file.
      envWritable:
        envPath !== undefined && !isInside(kernel.workspace.root, envPath),
      // Where a key KOS runs on saved here goes: the vault while it is open, .env without one.
      keysGo: keyStoreOf(kernel.secrets.attached()),
      secrets,
      settings,
      sitesUrl: sitesBaseUrl() ?? null,
      routes: kernel.routes() ?? null,
      // Where KOS runs, so a setting can say it means nothing here, or that the VM sets it.
      host: hostFacts(options.opener ?? hostOpener(), options.contained, undefined, undefined, kernel.programs()),
    });
  }

  if (method === "POST" && path === "/api/settings") {
    const envPath = options.envPath;
    if (!envPath) {
      return {
        status: 400,
        body: { error: "this host was started without an env file to write to" },
      };
    }
    const raw = body.values;
    if (typeof raw !== "object" || raw === null) {
      return { status: 400, body: { error: "values must be an object" } };
    }
    const values: Record<string, string | null> = {};
    for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
      if (!isWritableKey(key)) continue;
      values[key] = typeof value === "string" ? value : null;
    }

    try {
      // Keys KOS runs on go to the vault while it is open; the rest, and every
      // key without a vault, to .env. Applied to this process too, aliases
      // included, so a key saved works on the next turn, not the next restart.
      const result = saveSettingsKeys(values, { vault: kernel.secrets.attached(), ...(options.verifiers ? { verifiers: options.verifiers } : {}), envPath, workspaceRoot: kernel.workspace.root });
      kernel.reloadSecrets();
      if (result.stored === "vault" && result.written.length + result.cleared.length > 0) {
        void kernel.audit.record({ tool: "secrets.write", args: { from: "settings", written: result.written, cleared: result.cleared }, result: "kept in the vault", isError: false, userId: kernel.profile.ownerId });
      }
      return ok({ ...result, secrets: maskedKeys(kernel.secrets, process.env, options.verifiers) });
    } catch (err) {
      return {
        status: err instanceof KeyStoreError ? 409 : 400,
        body: { error: err instanceof Error ? err.message : String(err) },
      };
    }
  }

  if (method === "POST" && path === "/api/settings/profile") {
    // Either may come alone, so a change to one never writes back a stale copy of the other.
    const name = typeof body.name === "string" ? body.name.trim() : kernel.profile.name;
    const timezone = typeof body.timezone === "string" ? body.timezone.trim() : "";
    if (!name) return { status: 400, body: { error: "name required" } };
    // Checked against the runtime rather than a list: a timezone this machine
    // does not know would silently make every schedule fire at the wrong hour.
    if (timezone) {
      try {
        new Intl.DateTimeFormat("en", { timeZone: timezone });
      } catch {
        return {
          status: 400,
          body: { error: `not a timezone this machine knows: ${timezone}` },
        };
      }
    }
    const next = {
      ...kernel.profile,
      name,
      ...(timezone ? { timezone } : {}),
    };
    const moved = next.timezone !== kernel.profile.timezone;
    saveProfile(kernel.workspace, next);
    Object.assign(kernel.profile, next);
    // Every schedule is read in the profile's timezone, so a new one re-registers them all.
    if (moved) kernel.reloadCron();
    return ok({ profile: next });
  }

  if (method === "POST" && path === "/api/settings/builds") {
    const raw = typeof body.buildModel === "string" ? body.buildModel.trim() : "";
    // Empty means "whatever the CLI defaults to", which is a real choice and
    // the one a workspace starts on.
    kernel.settings.set(BUILD_SETTINGS_KEY, raw ? { buildModel: raw } : {});
    return ok({ buildModel: raw || null });
  }

  if (method === "POST" && path === "/api/settings/retention") {
    const accepted: Record<string, number> = {};
    const rejected: string[] = [];
    for (const key of ["maxChars", "maxToolResultChars", "maxExchanges"]) {
      const raw = (body as Record<string, unknown>)[key];
      if (raw === undefined) continue;
      const value = Number(raw);
      // Zero is off for that budget, which the owner may genuinely want.
      // Negative is not a smaller budget, it is a typo.
      if (Number.isFinite(value) && value >= 0) accepted[key] = Math.floor(value);
      else rejected.push(key);
    }
    // Off is a switch, not a budget, so it is read separately.
    const auto = (body as Record<string, unknown>)["autoTrim"];
    const accepted2: Record<string, number | boolean> = { ...accepted };
    if (typeof auto === "boolean") accepted2["autoTrim"] = auto;

    if (rejected.length > 0) {
      return {
        status: 400,
        body: {
          error: `must be a number, 0 for no limit: ${rejected.join(", ")}`,
        },
      };
    }
    // Merged, not replaced. Storing only what this request carried wiped the
    // settings the owner had already saved: a request with nothing valid in
    // it reset everything to the defaults on the next start.
    const merged = {
      ...(kernel.settings.get<Record<string, number | boolean>>(RETENTION_KEY) ?? {}),
      ...accepted2,
    };
    kernel.settings.set(RETENTION_KEY, merged);
    kernel.sessions.configure(merged);
    return ok({ retention: kernel.sessions.retention() });
  }

  if (method === "POST" && path === "/api/pending/edit") {
    const id = Number(body.id);
    const text = typeof body.text === "string" ? body.text.trim() : "";
    if (!Number.isInteger(id)) return { status: 400, body: { error: "id required" } };
    if (!text) return { status: 400, body: { error: "text required" } };
    // Only while it is still waiting. Once the turn has started the question
    // has been asked, and rewriting it would change the record of something
    // already answered.
    if (!kernel.pending.edit(id, text)) {
      return {
        status: 409,
        body: { error: "that message has already started running" },
      };
    }
    return ok({ pending: kernel.pending.forConversation(String(body.conversationId ?? "")) });
  }

  if (method === "POST" && path === "/api/pending/delete") {
    const id = Number(body.id);
    if (!Number.isInteger(id)) return { status: 400, body: { error: "id required" } };
    if (!kernel.pending.remove(id)) {
      return {
        status: 409,
        body: { error: "that message has already started running" },
      };
    }
    return ok({ pending: kernel.pending.forConversation(String(body.conversationId ?? "")) });
  }

  if (method === "POST" && path === "/api/pending/fork") {
    const id = Number(body.id);
    if (!Number.isInteger(id)) return { status: 400, body: { error: "id required" } };
    const waiting = kernel.pending.get(id);
    if (!waiting) {
      return {
        status: 409,
        body: { error: "that message has already started running" },
      };
    }
    try {
      // The conversation as it stands, plus this message, in a thread of its
      // own. The original keeps running whatever else is queued behind it.
      const forked = await kernel.forkPending(waiting);
      return ok({ conversationId: forked });
    } catch (err) {
      return {
        status: 400,
        body: { error: err instanceof Error ? err.message : String(err) },
      };
    }
  }

  /*
   * The blobs, as the Blobs page needs them: each file with its
   * thread and its schedule. Written by the owner here, as a schedule is,
   * so it takes effect without the approval queue; KOS writes the same
   * files through blobs.create.
   */
  if (method === "GET" && path === "/api/agents") {
    const { roles, invalid } = kernel.roles.list();
    const label = conversationLabeller(kernel);
    return ok({ agents: roles.map((r) => describeAgent(kernel, r, label)), invalid });
  }

  if (method === "POST" && path === "/api/agents/save") {
    const parsed = parseRoleInput(body);
    if (typeof parsed === "string") return { status: 400, body: { error: parsed } };
    if ("field" in parsed) return { status: 400, body: parsed };
    // Making a new one never overwrites one that exists: the name is the
    // folder and the thread, so a second "recap" would take the first's.
    if (body.create === true && kernel.roles.exists(parsed.name)) {
      return { status: 409, body: nameRefusal({ problem: "taken", message: `There is already a blob called “${parsed.name}”. Pick another name, or edit that one.` }) };
    }
    try {
      const record = kernel.roles.write(parsed);
      kernel.ensureAgentConversation(parsed.name);
      kernel.bindAgentSchedule(parsed.name, record);
      return ok({ agent: describeAgent(kernel, record) });
    } catch (err) {
      return { status: 400, body: { error: err instanceof Error ? err.message : String(err) } };
    }
  }

  if (method === "POST" && path === "/api/agents/delete") {
    const name = typeof body.name === "string" ? body.name.trim() : "";
    if (!kernel.roles.remove(name)) return { status: 404, body: { error: "no such blob" } };
    kernel.bindAgentSchedule(name, undefined);
    return ok({ removed: name });
  }

  /** Its scheduled prompt, now, in its own thread. */
  if (method === "POST" && path === "/api/agents/run") {
    const name = typeof body.name === "string" ? body.name.trim() : "";
    const job = kernel.crons.list().find((j) => j.agent === name);
    if (!job) return { status: 400, body: { error: "that blob has no schedule to run" } };
    return ok(await kernel.fireCron(job.id));
  }

  if (method === "GET" && path === "/api/builds") {
    // What is running inside the workspace right now. Builds are the only kind
    // so far; the shape leaves room for others without the page changing.
    //
    // The list carries a short tail per build; the full log is fetched for the
    // one being read, so a page listing ten builds does not ship ten
    // transcripts to draw ten summaries.
    return ok({
      builds: kernel.builds.list().map((b) => ({ ...b, events: b.events.slice(-12) })),
    });
  }

  if (method === "GET" && path.startsWith("/api/builds/")) {
    const id = Number(path.slice("/api/builds/".length));
    if (!Number.isInteger(id)) return { status: 400, body: { error: "id required" } };
    const build = kernel.builds.get(id);
    if (!build) return { status: 404, body: { error: "no such build" } };
    return ok({
      build,
      // Its own requests and no other build's: listing every build.* awaiting
      // a decision invites approving one build's shell command from a
      // different build's log.
      approvals: kernel.approvals
        .pending()
        .filter((a) => build.waitingOn.includes(a.id))
        .map((a) => pendingView(kernel, a)),
    });
  }

  /**
   * Start a coding agent from the Agents page.
   *
   * builds.run is a risky tool because the agent normally decides to reach
   * for it and the owner should get a say. Here the owner is the one asking,
   * with the folder and the task in front of them, which is the same decision
   * the approval would have asked for. What the sub-agent then does is
   * unchanged: every shell command and everything outside its folder still
   * comes back for approval.
   */
  if (method === "POST" && path === "/api/builds/start") {
    const dir = typeof body.dir === "string" ? body.dir.trim() : "";
    const task = typeof body.task === "string" ? body.task.trim() : "";
    if (!dir || !task) {
      return { status: 400, body: { error: "dir and task required" } };
    }
    if (kernel.killSwitch.halted) {
      return { status: 409, body: { error: "KOS is halted" } };
    }
    // Not awaited: a build runs for minutes and the page watches the list.
    void kernel.registry
      .execute("builds.run", { dir, task })
      .catch(() => undefined);
    return ok({ started: true, dir });
  }

  /**
   * Say something to an agent that has finished.
   *
   * A finished build's process is gone, so this starts another one in the
   * same folder, told what the last one was asked, did and touched: it
   * carries on rather than reading the folder again from nothing. Without
   * this, a build that stopped one step short was a dead end.
   */
  if (method === "POST" && path === "/api/builds/wake") {
    const id = Number(body.id);
    const text = typeof body.text === "string" ? body.text.trim() : "";
    const build = Number.isInteger(id) ? kernel.builds.get(id) : undefined;
    if (!build || !text) {
      return { status: 400, body: { error: "id and text required" } };
    }
    if (build.status === "running" || build.status === "waiting") {
      return { status: 409, body: { error: "it is still running" } };
    }
    if (kernel.killSwitch.halted) {
      return { status: 409, body: { error: "KOS is halted" } };
    }
    void kernel.registry
      .execute("builds.run", { dir: build.dir, task: kernel.builds.wakeTask(id, text) ?? text })
      .catch(() => undefined);
    return ok({ woke: true, dir: build.dir });
  }

  /** Remove a finished agent from the list. */
  if (method === "POST" && path === "/api/builds/forget") {
    const id = Number(body.id);
    if (!Number.isInteger(id)) {
      return { status: 400, body: { error: "id required" } };
    }
    if (!kernel.builds.forget(id)) {
      return { status: 409, body: { error: "still running" } };
    }
    return ok({ builds: kernel.builds.list() });
  }

  if (method === "POST" && path === "/api/builds/stop") {
    const id = Number(body.id);
    if (!Number.isInteger(id)) return { status: 400, body: { error: "id required" } };
    if (!kernel.builds.stop(id)) {
      // The ordinary answer for one that finished while it was being read
      // about, so it is not an error.
      return ok({ stopped: false, builds: kernel.builds.list() });
    }
    return ok({ stopped: true, builds: kernel.builds.list() });
  }

  if (method === "POST" && path === "/api/builds/send") {
    const id = Number(body.id);
    const text = typeof body.text === "string" ? body.text.trim() : "";
    if (!Number.isInteger(id)) return { status: 400, body: { error: "id required" } };
    if (!text) return { status: 400, body: { error: "text required" } };
    if (!kernel.builds.send(id, text)) {
      return { status: 409, body: { error: "that build is no longer running" } };
    }
    return ok({ sent: true, builds: kernel.builds.list() });
  }

  if (method === "POST" && path === "/api/builds/interrupt") {
    const id = Number(body.id);
    if (!Number.isInteger(id)) return { status: 400, body: { error: "id required" } };
    if (!(await kernel.builds.interrupt(id))) {
      return { status: 409, body: { error: "that build is no longer running" } };
    }
    return ok({ interrupted: true, builds: kernel.builds.list() });
  }

  /*
   * Everything waiting on the owner, in one list: tool approvals, memory's
   * open questions, and jobs failing now. They lived on three pages, and the
   * banner that said "needs you" counted only the first.
   */
  if (method === "GET" && path === "/api/inbox") {
    return ok({
      approvals: kernel.approvals.pending().map((a) => pendingView(kernel, a)),
      // With what each claim says: a key alone is not something to decide on.
      decisions: kernel.review.pending().map((i) => describeReview(kernel.facts, kernel.profile.ownerId, i)),
      failures: withFixes(kernel, kernel.health.report().failing),
      suggestions: kernel.suggestions.pending().map(({ taint, ...s }) => ({ ...s, ...(taintLine(taint) ? { after: taintLine(taint) } : {}) })),
      // So the Inbox reads its decided history again only when this changes, not on every poll.
      decided: kernel.approvals.decidedMark(),
    });
  }

  /** The owner's answer to something KOS suggested making reusable. */
  if (method === "POST" && path === "/api/improvements/resolve") {
    const id = Number(body.id);
    const action = body.action === "accept" || body.action === "dismiss" ? body.action : undefined;
    if (!Number.isInteger(id) || !action) return { status: 400, body: { error: "id and action (accept, dismiss) required" } };
    const suggestion = kernel.suggestions.get(id);
    if (!suggestion) return { status: 404, body: { error: "no such suggestion" } };
    if (action === "dismiss") {
      kernel.suggestions.resolve(id, "dismissed");
      return ok({ dismissed: id });
    }
    const started = kernel.actOnSuggestion(id);
    if (!started) return { status: 409, body: { error: "already resolved" } };
    return ok({ accepted: id, conversationId: started.conversationId });
  }

  if (method === "GET" && path === "/api/home") {
    const now = Date.now();
    const label = conversationLabeller(kernel);
    const threads = kernel.conversations.list(kernel.profile.ownerId).map(label);
    const health = kernel.health.report();
    return ok({
      layout: parseHomeLayout(kernel.settings.get(HOME_LAYOUT_KEY)),
      // Everything the panels draw from, in one round trip: home is the first
      // thing loaded and eight separate requests to render it is eight chances
      // to see it assemble itself.
      approvals: kernel.approvals.pending().map((a) => pendingView(kernel, a)),
      agents: kernel.builds.list().slice(0, 8),
      // The blobs as the Blobs page lists them, so a glance here
      // says what each is up to without opening that page.
      standing: kernel.roles.list().roles.map((r) => describeAgent(kernel, r, label)),
      // The last runs in order, so a strip can show the shape of recent
      // reliability rather than only the failures in it.
      runs: kernel.runs.recent(40),
      health: { ...health, failing: withFixes(kernel, health.failing) },
      activity: kernel.audit.recent(20),
      // Calls by the hour, so the day has a shape and not just a last page.
      pulse: kernel.audit.byHour(now - DAY_MS),
      projects: kernel.manifest.list(),
      map: projectMap(kernel, threads),
      // Chats you began. A job's thread or the router is not something you
      // would open from a panel called Chats.
      chats: threads.filter((c) => c.kind === "chat").slice(0, 10),
      crons: kernel.crons.list(),
      upcoming: upcomingRuns(kernel, now),
      // The week as Usage reckons it, on the owner's clock and priced call by call, so the card and the page agree.
      spend: homeSpend(kernel),
      memory: memoryReport(kernel),
      modules: modulesReport(kernel),
    });
  }

  if (method === "POST" && path === "/api/home") {
    // Parsed rather than trusted: this is a layout the owner edits and KOS may
    // later write, and a bad one should degrade to the default rather than
    // leave them with no home page.
    const layout = parseHomeLayout(body.layout);
    kernel.settings.set(HOME_LAYOUT_KEY, layout);
    return ok({ layout });
  }

  if (method === "GET" && path === "/api/spend") {
    const days = clampLimit(queryParams(req.url).get("days"), 30);
    const rates = parseRates(kernel.settings.get(RATES_KEY));
    // Whole days on the owner's clock, today the last, priced call by call,
    // so the days drawn add up to each model's figure and those to the headline.
    const window = spendWindow(kernel.spend, rates, kernel.profile.timezone, days);
    return ok({
      days,
      dates: window.dates,
      zoneUnknown: window.zoneUnknown,
      models: window.models,
      byModelDay: window.byModelDay,
      spent: window.spent,
      before: window.before,
      // What each schedule and blob cost in the window, by the same reckoning
      // as its own sheet, so the two never disagree.
      byJob: kernel.crons.list().flatMap((job) => {
        const spend = jobSpend(kernel, job, rates, window.since);
        if (!spend) return [];
        const { runs, calls, inputTokens, outputTokens, cost, unpricedCalls } = spend;
        return [{ id: job.id, name: job.name, blob: Boolean(job.agent), runs, calls, inputTokens, outputTokens, unpricedCalls, ...(cost !== undefined ? { cost } : {}) }];
      }),
      rates,
    });
  }

  if (method === "POST" && path === "/api/spend/rates") {
    // Checked whole, as the pane checks each field: a rate out of bounds is
    // refused, never dropped from the map, which replaces what is kept.
    const wrong = rateProblem(body.rates, parseRates(kernel.settings.get(RATES_KEY)));
    if (wrong) return { status: 400, body: { error: wrong } };
    const rates = parseRates(body.rates);
    kernel.settings.set(RATES_KEY, rates);
    return ok({ rates });
  }

  if (method === "GET" && path === "/api/context") {
    // What the last turn actually put in front of the model, as the provider
    // counted it, plus what this conversation has cost in total.
    const id = queryParams(req.url).get("conversationId") ?? "";
    if (!id) return { status: 400, body: { error: "conversationId required" } };
    const last = kernel.spend.lastContext(id);
    const retained = kernel.sessions.get(id);
    const retention = kernel.sessions.retention();
    // What KOS keeps is knowable for every model, and it is usually what
    // binds first: history is trimmed at this budget long before a modern
    // context window is anywhere near full. A percentage of the model window
    // alone said 2% while the conversation was about to start losing its
    // oldest turns.
    const historyChars = historySize(retained);
    const exchanges = retained.filter((m) => m.role === "user").length;
    return ok({
      conversationId: id,
      history: {
        historyChars,
        // Counted apart: each is in historyChars at its allowance, not its bytes.
        pictures: picturesIn(retained),
        maxChars: retention.maxChars,
        exchanges,
        maxExchanges: retention.maxExchanges,
      },
      ...(last ? { last } : {}),
      ...(kernel.recalled(id) ? { recalled: kernel.recalled(id) } : {}),
      total: kernel.spend.forConversation(id),
      window: last
        ? windowFor(
            last.provider,
            last.model,
            parseRates(kernel.settings.get(RATES_KEY)),
            contextWindowFor,
          )
        : undefined,
    });
  }

  const onProject = projectRoute(path);
  if (onProject && method === "GET" && onProject.action === "detail") {
    const { slug } = onProject;
    const project = kernel.manifest.get(slug);
    if (!project) return { status: 404, body: { error: "project not found" } };

    // A project's tables are the ones its migrations made (registeredTables),
    // as the projects list counts them, never a name that only starts with
    // its slug. Counted here rather than guessed at: "how much is actually in
    // this thing" is the first question about a tracker.
    const tables: { name: string; rows: number; columns: number }[] = [];
    try {
      for (const table of [...registeredTables(kernel.workspace.db, slug)].sort()) {
        try {
          const count = kernel.workspace.db
            .prepare(`SELECT COUNT(*) AS n FROM "${table}"`)
            .get() as { n: number };
          const cols = kernel.workspace.db
            .prepare(`PRAGMA table_info("${table}")`)
            .all() as unknown[];
          tables.push({
            name: table.slice(slug.length + 1),
            rows: count.n,
            columns: cols.length,
          });
        } catch {
          // A table that cannot be counted is still worth naming.
          tables.push({ name: table.slice(slug.length + 1), rows: -1, columns: 0 });
        }
      }
    } catch {
      // No tables yet is the normal state of a new project, not an error.
    }

    return ok({
      project,
      tables,
      pages: kernel.pages.list().filter((pg) => pg.projectSlug === slug),
      crons: kernel.crons.list().filter((c) => c.projectSlug === slug),
      sites: listSitesFor(kernel.workspace, slug),
      sitesBase: sitesBaseUrl() ?? null,
      // What has been done to its shape, newest first: a schema is a thing
      // that grows, and the history says how it got here.
      migrations: kernel.migrator.history(slug).slice(-10).reverse(),
      // What has been done to it lately. The drawer could say what a project
      // contained and nothing about what had happened to it, which is the
      // question you open it to ask when a tracker looks wrong.
      activity: kernel.audit.touching(slug, 12),
      folder: `${PROJECTS_DIR}/${slug}`,
      // Its agents: its own chats except its orchestrator, which is the
      // project's chat rather than work under it. A blob it asked is the blob's.
      agents: kernel.conversations
        .list(kernel.profile.ownerId)
        .filter((c) => isProjectChat(c, slug, kernel.standing) && c.id !== projectConversationId(slug))
        .map(conversationLabeller(kernel)),
      files: projectFiles(kernel, slug),
      // What it knows how to do: the skills written for it, so the drawer
      // answers "does this project have a script for that" without the
      // trip to Settings.
      skills: skillsFor(kernel, slug),
    });
  }

  /**
   * A file the owner put in the project from its workspace page. The name
   * is reduced to its last segment and the path goes through the jail, so
   * the write lands in projects/<slug>/ or not at all.
   */
  if (onProject && method === "POST" && onProject.action === "files") {
    const { slug } = onProject;
    if (!kernel.manifest.get(slug)) return { status: 404, body: { error: "project not found" } };
    try {
      const written = writeProjectFile(kernel.workspace, slug, parseUpload(body));
      kernel.manifest.touchProject(slug);
      return ok(written);
    } catch (err) {
      return { status: 400, body: { error: err instanceof Error ? err.message : String(err) } };
    }
  }

  /**
   * An agent the owner started under a project by hand, where before only
   * the project's orchestrator could. Same primitive as chats.create: a
   * conversation carrying the slug, and its first task asked as the owner.
   * The task is not awaited; the page opens the chat and watches it run.
   */
  if (onProject && method === "POST" && onProject.action === "agents") {
    const { slug } = onProject;
    if (!kernel.manifest.get(slug)) return { status: 404, body: { error: "project not found" } };
    const title = typeof body.title === "string" ? body.title.trim() : "";
    const brief = typeof body.brief === "string" ? body.brief.trim() : "";
    const task = typeof body.task === "string" ? body.task.trim() : "";
    if (task && kernel.killSwitch.halted) {
      return { status: 409, body: { error: "KOS is halted" } };
    }
    // Untitled is fine: like any chat, its first message names it.
    const created = kernel.conversations.create({
      userId: kernel.profile.ownerId,
      channel: "dashboard",
      projectSlug: slug,
      ...(title ? { title } : {}),
      ...(brief ? { brief } : {}),
    });
    kernel.manifest.touchProject(slug);
    if (task) {
      // The owner's own words, typed as the new chat's task.
      void kernel.dispatchTo(created.id, task, undefined, { attended: true, owner: true }).catch((err: unknown) => {
        console.error(`agent ${created.id}: ${err instanceof Error ? err.message : String(err)}`);
      });
    }
    return ok({ ...conversationLabeller(kernel)(created), started: task !== "" });
  }

  if (method === "GET" && path === "/api/sites") {
    // The base URL is where the site server is bound, which is a different
    // origin from this one on purpose. The dashboard links out to it rather
    // than embedding it.
    return ok({ base: sitesBaseUrl() ?? null, sites: listSites(kernel.workspace) });
  }

  // The file's name may follow the route (/api/file/view/plan.pdf) for viewers that name a download by its URL; the path query is what is read.
  if (method === "GET" && (path === "/api/file/view" || path.startsWith("/api/file/view/"))) {
    // A PDF for the browser's own viewer, framed on the Files page. Only a
    // PDF: anything else served inline on this origin could be a page that
    // scripts the dashboard. Same-origin frames only, and never sniffed.
    const target = queryParams(req.url).get("path") ?? "";
    if (!target) return { status: 400, body: { error: "path required" } };
    try {
      const raw = readPdf(kernel.workspace, target);
      return {
        status: 200,
        body: raw.bytes,
        headers: {
          "content-type": raw.contentType,
          "content-length": String(raw.bytes.byteLength),
          "x-content-type-options": "nosniff",
          "x-frame-options": "SAMEORIGIN",
          "content-disposition": dispositionOf("inline", raw.name),
        },
      };
    } catch (err) {
      return {
        status: 400,
        body: { error: err instanceof Error ? err.message : String(err) },
      };
    }
  }

  if (method === "GET" && (path === "/api/file/raw" || path.startsWith("/api/file/raw/"))) {
    // Image bytes for the browser to draw. The allow-list and the type live in
    // readImage; nosniff and a sandboxing policy are here so that even a file
    // that somehow reached this point mislabelled cannot become a document on
    // the dashboard's own origin.
    const target = queryParams(req.url).get("path") ?? "";
    if (!target) return { status: 400, body: { error: "path required" } };
    try {
      const raw = readImage(kernel.workspace, target);
      return {
        status: 200,
        body: raw.bytes,
        headers: {
          "content-type": raw.contentType,
          "content-length": String(raw.bytes.byteLength),
          "x-content-type-options": "nosniff",
          "content-security-policy": "default-src 'none'; sandbox",
          "content-disposition": dispositionOf("inline", basename(target)),
        },
      };
    } catch (err) {
      return {
        status: 400,
        body: { error: err instanceof Error ? err.message : String(err) },
      };
    }
  }

  if (method === "POST" && path === "/api/workspace/open") {
    // Reveals the workspace in the desktop file manager. The path is the
    // kernel's own root, never anything from the request, so this cannot be
    // pointed at an arbitrary directory.
    const target = kernel.workspace.root;
    const opener =
      process.platform === "darwin"
        ? "open"
        : process.platform === "win32"
          ? "explorer"
          : "xdg-open";
    try {
      await new Promise<void>((resolve, reject) => {
        execFile(opener, [target], (err) => (err ? reject(err) : resolve()));
      });
      return ok({ opened: target });
    } catch (err) {
      return {
        status: 500,
        body: {
          error: `could not open ${target}: ${err instanceof Error ? err.message : String(err)}`,
        },
      };
    }
  }

  if (method === "POST" && path === "/api/clear") {
    const sessionId =
      typeof body.sessionId === "string" && body.sessionId.length > 0
        ? body.sessionId
        : primarySessionId(kernel.profile.ownerId);
    kernel.clearSession(sessionId);
    return ok({ cleared: sessionId });
  }

  if (method === "POST" && path === "/api/snapshot") {
    await kernel.backup.ensureRepo();
    const message =
      typeof body.message === "string" && body.message.length > 0
        ? body.message
        : undefined;
    const { sha, skipped } = await kernel.backup.take(message);
    // A folder with its own git repo is not covered by this, nor a file git
    // could not read, and silently omitting things from a backup is how a
    // backup lies to you.
    return ok({ sha, excluded: await kernel.backup.excluded(), skipped });
  }

  if (method === "POST" && path === "/api/conversations/stop") {
    const id = typeof body.sessionId === "string" ? body.sessionId : "";
    if (!id) return { status: 400, body: { error: "sessionId required" } };
    return ok({ stopping: kernel.stop(id) });
  }

  if (method === "POST" && path === "/api/conversations/rewind") {
    const id = typeof body.sessionId === "string" ? body.sessionId : "";
    const index = Number(body.index);
    if (!id || !Number.isInteger(index) || index < 0) {
      return { status: 400, body: { error: "sessionId and index required" } };
    }
    try {
      return ok(
        await kernel.rewind(id, index, {
          owner: true,
          ...(typeof body.text === "string" ? { text: body.text } : {}),
          ...(typeof body.forkTitle === "string" ? { forkTitle: body.forkTitle } : {}),
          ...(body.cut === true ? { cut: true } : {}),
        }),
      );
    } catch (err) {
      return {
        status: 400,
        body: { error: err instanceof Error ? err.message : String(err) },
      };
    }
  }

  /*
   * Undo a turn (undo/): the turns of a chat with something to undo, a
   * turn's sheet, and putting back what the owner chose. Owner-only: the
   * sheet and the undo are changes asked with this boot's write key or the
   * token, never a tool a chat can call.
   */
  if (method === "GET" && path === "/api/undo/turns") {
    const id = queryParams(req.url).get("conversationId") ?? "";
    if (!id) return { status: 400, body: { error: "conversationId required" } };
    return ok({ turns: kernel.undo.turns(id) });
  }
  if (method === "GET" && path === "/api/undo/usage") {
    return ok(kernel.undo.usage());
  }
  if (method === "POST" && path === "/api/undo/sheet") {
    const sheet = typeof body.turn === "string" ? kernel.undo.sheet(body.turn) : undefined;
    return sheet ? ok(sheet) : { status: 404, body: { error: "that turn has nothing to undo, or its journal was swept" } };
  }
  if (method === "POST" && path === "/api/undo/apply") {
    if (typeof body.turn !== "string" || !body.turn) return { status: 400, body: { error: "turn required" } };
    const ids = (v: unknown): number[] => (Array.isArray(v) ? v.filter((n): n is number => Number.isInteger(n)) : []);
    try {
      const seen = typeof body.seen === "object" && body.seen !== null ? Object.fromEntries(Object.entries(body.seen as Record<string, unknown>).filter((e): e is [string, string] => typeof e[1] === "string")) : {};
      return ok(kernel.undo.apply({ turn: body.turn, skip: ids(body.skip), force: ids(body.force), seen }, kernel.profile.ownerId));
    } catch (err) {
      return { status: 409, body: { error: err instanceof Error ? err.message : String(err) } };
    }
  }

  /** Folders in the workspace, for anything that asks the owner to name one. */
  if (method === "GET" && path === "/api/folders") {
    return ok({ folders: walkFolders(kernel.workspace) });
  }

  /**
   * Chats made from a thread the owner started that are also bound to a
   * thread KOS made: a dry run, and the rebind. Bindings only; no thread on
   * Discord is deleted.
   */
  if (method === "GET" && path === "/api/discord/thread-duplicates") {
    return ok({ duplicates: kernel.ownerThreadDuplicates() });
  }
  if (method === "POST" && path === "/api/discord/thread-duplicates/rebind") {
    return ok({ rebound: kernel.rebindOwnerThreads(), note: "the threads KOS made are let go, not deleted; remove them on Discord by hand" });
  }

  /** The Discord server's text channels as KOS last saw them, so a "#name" in a chat can be the channel. */
  // Which channels a schedule may post in unasked now, read live from the server's permissions.
  if (method === "GET" && path === "/api/discord/owner-only") {
    const report = kernel.discord?.connected() ? kernel.discord.ownerOnlyReport?.() : undefined;
    return ok(report ? { connected: true, ...report } : { connected: false, channels: [] });
  }

  if (method === "GET" && path === "/api/discord/channels") {
    return ok({ channels: knownChannels(kernel) });
  }

  if (method === "GET" && path === "/api/mentions") {
    const params = queryParams(req.url);
    const project = params.get("project") ?? undefined;
    return ok({
      mentions: mentionsOf(kernel, params.get("q") ?? "", clampLimit(params.get("limit"), 12), params.get("kind") ?? undefined, project),
      commands: CHAT_COMMANDS,
    });
  }

  /**
   * Search everything (docs/dashboard.md, the palette): chats' words, files'
   * text, memory, runs and secrets' names, ranked, each source capped and
   * all of them answered by one deadline. `kinds` narrows to some.
   */
  if (method === "GET" && path === "/api/search") {
    const params = queryParams(req.url);
    const kinds = (params.get("kinds") ?? "").split(",").filter(isSearchKind);
    return ok(await searchAll(kernelSources(kernel), params.get("q") ?? "", { kinds, limit: clampLimit(params.get("limit"), SEARCH_LIMIT) }));
  }

  if (method === "GET" && path === "/api/conversations") {
    const includeArchived = queryParams(req.url).get("archived") === "1";
    // The orchestrator and the surface streams are included and labelled
    // rather than filtered out: the owner should be able to open the thread
    // that routes their work, and the one their phone talks in. The
    // agent-facing chats.list still hides them.
    return ok(
      kernel.conversations
        .list(kernel.profile.ownerId, { includeArchived })
        .map(conversationLabeller(kernel)),
    );
  }

  if (method === "GET" && path.startsWith("/api/conversations/")) {
    // Transcript for one conversation, so switching in the UI shows history
    // rather than an empty pane.
    const id = decodeURIComponent(
      path.slice("/api/conversations/".length).replace(/\/messages$/, ""),
    );
    if (!kernel.conversations.get(id)) {
      return { status: 404, body: { error: "conversation not found" } };
    }
    // Opening a thread is reading it: the list's unread dot goes grey.
    kernel.conversations.markRead(id);
    // Events, not just spoken turns: a chat view that hides the tool calls
    // shows conclusions with no visible working.
    const whole = historyEvents(kernel.sessions.earlier(id), kernel.sessions.get(id), kernel.actionHome(id));
    // A long chat is read from its end: `last` events, and how many came before them.
    const { events, earlier, ownerAbove } = lastEvents(whole, Number(queryParams(req.url).get("last") ?? 0));
    return ok({
      id,
      messages: transcriptOf(kernel, id),
      events: withFrames(withKeptPaths(kernel, id, events), kernel.frames.listFor(id)),
      earlier,
      ownerAbove,
      // Sent but not yet run. Shown after the transcript because that is where
      // they will land, and separately because they have not happened yet.
      pending: kernel.pending.forConversation(id).map((m) => ({
        id: m.id,
        text: m.text,
        attachments: m.attachments.map((a) => ({ name: a.name })),
        ...(m.origin ? { origin: m.origin } : {}),
      })),
    });
  }

  if (method === "POST" && path === "/api/conversations/new") {
    const title = typeof body.title === "string" ? body.title : undefined;
    const projectSlug = typeof body.projectSlug === "string" && body.projectSlug.trim() ? body.projectSlug.trim() : undefined;
    const created = kernel.conversations.create({
      userId: kernel.profile.ownerId,
      channel: "dashboard",
      ...(title ? { title } : {}),
      ...(projectSlug ? { projectSlug } : {}),
    });
    kernel.conversations.setActive("dashboard", kernel.profile.ownerId, created.id);
    return ok(created);
  }

  if (method === "GET" && path === "/api/tools") {
    // Powers the tool-scope editor: the owner picks from what actually exists.
    return ok(
      kernel.registry
        .defs()
        .map((d) => ({ name: d.name, description: d.description })),
    );
  }

  /*
   * A chat's settings changed as one, from its Configure sheet: only the
   * parts that changed, over the version they were read at. All of it or
   * none; a stale version is a 409 carrying the settings as they are.
   */
  if (method === "POST" && path === "/api/conversations/settings") {
    const id = typeof body.id === "string" ? body.id : "";
    if (!id) return { status: 400, body: { error: "id required" } };
    return applyChatSettings(kernel, id, body.expected, body.change);
  }

  if (method === "POST" && path === "/api/conversations/mode") {
    const id = typeof body.id === "string" ? body.id : "";
    const mode = parseChatMode(body.mode);
    if (!id || !mode) return { status: 400, body: { error: "id and mode required" } };
    if (!kernel.conversations.get(id)) return { status: 404, body: { error: "conversation not found" } };
    // Refused while KOS is halted, rather than answered as set and then cleared: a chip that lit would be wrong.
    const halted = haltRefusal(kernel, mode);
    if (halted) return { status: 409, body: { error: halted, reason: "refused", part: "mode" } };
    kernel.setChatMode(id, mode);
    return ok({ id, mode: kernel.chatMode(id) });
  }

  /** A chat set to live, or back to stepwise: each of the owner's turns in it is tried as a live session first. */
  if (method === "POST" && path === "/api/conversations/live") {
    const id = typeof body.id === "string" ? body.id : "";
    if (!id || typeof body.live !== "boolean") return { status: 400, body: { error: "id and live required" } };
    if (!kernel.conversations.get(id)) return { status: 404, body: { error: "conversation not found" } };
    kernel.setChatLive(id, body.live);
    return ok({ id, live: kernel.chatLive(id) });
  }

  /** A chat's own model on the chat engine; one that picks nothing puts it back on the default. */
  if (method === "POST" && path === "/api/conversations/model") {
    const id = typeof body.id === "string" ? body.id : "";
    if (!id) return { status: 400, body: { error: "id required" } };
    if (!kernel.conversations.get(id)) return { status: 404, body: { error: "conversation not found" } };
    if (kernel.behaviour().engine !== "sdk") return { status: 409, body: { error: "a chat picks its own model only on an engine with models of its own; on the API loop, pick the model for thinking" } };
    const refused = kernel.modelPickRefusal(body);
    if (refused) return { status: 400, body: { error: refused } };
    kernel.setChatModel(id, parseModelPick(body));
    return ok({ id, pick: kernel.modelPicks.of(id) ?? null });
  }

  if (method === "POST" && path === "/api/conversations/trust") {
    const id = typeof body.id === "string" ? body.id : "";
    if (!id) return { status: 400, body: { error: "id required" } };
    if (!kernel.conversations.get(id)) return { status: 404, body: { error: "conversation not found" } };
    return ok({ id, trusted: kernel.trustChat(id) });
  }

  if (method === "POST" && path === "/api/conversations/browsing/end") {
    const id = typeof body.id === "string" ? body.id : "";
    if (!id) return { status: 400, body: { error: "id required" } };
    if (!kernel.conversations.get(id)) return { status: 404, body: { error: "conversation not found" } };
    return ok({ id, ended: kernel.endBrowsing(id, "owner") });
  }

  if (method === "POST" && path === "/api/conversations/rename") {
    const id = typeof body.id === "string" ? body.id : "";
    const title = typeof body.title === "string" ? body.title : "";
    if (!id || !title) {
      return { status: 400, body: { error: "id and title required" } };
    }
    const fixed = refuseFixed(kernel, id, "renamed");
    if (fixed) return fixed;
    const renamed = kernel.conversations.rename(id, title);
    if (!renamed) return { status: 404, body: { error: "conversation not found" } };
    return ok(renamed);
  }

  /*
   * The owner's own hand-off, from a chat's menu: no approval, since the
   * owner wrote or read the brief; the same door the agent's tool uses.
   */
  if (method === "POST" && path === "/api/conversations/handoff") {
    const from = typeof body.from === "string" ? body.from : "";
    const to = typeof body.to === "string" ? body.to : "";
    const brief = typeof body.brief === "string" ? body.brief : "";
    if (!from || !to || !brief.trim()) return { status: 400, body: { error: "from, to and brief required" } };
    try {
      return ok(await kernel.handoff({ from, to, brief, ...(typeof body.ask === "string" && body.ask.trim() ? { ask: body.ask } : {}), by: "owner" }));
    } catch (err) {
      return { status: 400, body: { error: err instanceof Error ? err.message : String(err) } };
    }
  }

  if (method === "POST" && path === "/api/conversations/handoff/draft") {
    const id = typeof body.id === "string" ? body.id : "";
    if (!id) return { status: 400, body: { error: "id required" } };
    try {
      return ok({ brief: await kernel.draftHandoff(id) });
    } catch (err) {
      return { status: 400, body: { error: err instanceof Error ? err.message : String(err) } };
    }
  }

  if (method === "POST" && path === "/api/conversations/archive") {
    const id = typeof body.id === "string" ? body.id : "";
    if (!id) return { status: 400, body: { error: "id required" } };
    const fixed = refuseFixed(kernel, id, "archived");
    if (fixed) return fixed;
    const updated = kernel.conversations.setArchived(id, body.archived !== false);
    if (!updated) return { status: 404, body: { error: "conversation not found" } };
    return ok(updated);
  }

  if (method === "POST" && path === "/api/conversations/delete") {
    const id = typeof body.id === "string" ? body.id : "";
    if (!id) return { status: 400, body: { error: "id required" } };
    const fixed = refuseFixed(kernel, id, "deleted");
    if (fixed) return fixed;
    return ok({ id, removed: kernel.conversations.remove(id) });
  }

  if (method === "GET" && path === "/api/memory") {
    // The Memory page reads every claim at once, to group and count them; the rest ask for a few.
    const raw = Number(queryParams(req.url).get("limit"));
    const limit = Number.isFinite(raw) && raw >= 1 ? Math.min(MEMORY_LIST_MAX, Math.floor(raw)) : 200;
    return ok({
      facts: kernel.facts.all(kernel.profile.ownerId, undefined, limit),
      tags: kernel.facts.tags(kernel.profile.ownerId),
      // How many there are in all, so a page that reads fewer says so.
      total: kernel.facts.count(kernel.profile.ownerId),
    });
  }

  if (method === "POST" && path === "/api/memory/pin") {
    const key = typeof body.key === "string" ? body.key : "";
    if (!key) return { status: 400, body: { error: "key required" } };
    const updated = kernel.facts.setPinned(
      kernel.profile.ownerId,
      key,
      body.pinned !== false,
      scopeOf(body),
    );
    if (!updated) return { status: 404, body: { error: "not found" } };
    return ok(updated);
  }

  /** Whether memory changed since a page last read it: a mark it compares, read often and cheaply. */
  if (method === "GET" && path === "/api/memory/stamp") {
    return ok({ stamp: kernel.facts.stamp(kernel.profile.ownerId) });
  }

  /** The forgets still in their hold, so a page opened again can offer their Undo. */
  if (method === "GET" && path === "/api/memory/held") {
    return ok({ held: kernel.facts.holds(kernel.profile.ownerId, Date.now() - FORGET_HOLD_MS, FORGET_HOLD_MS) });
  }

  if (method === "POST" && path === "/api/memory") {
    const named = typeof body.key === "string" ? body.key.trim() : "";
    const value = typeof body.value === "string" ? body.value : "";
    const kind = body.kind === "preference" ? "preference" : "fact";
    if (!named || value === "") {
      return { status: 400, body: { error: "key and value required" } };
    }
    const scope = scopeOf(body) ?? "global";
    // A claim kept already keeps its name as stored; a new one is named as every writer names keys.
    const was = kernel.facts.get(kernel.profile.ownerId, named, scope);
    const key = was ? named : normalizeKey(named);
    if (!key) return { status: 400, body: { error: "a name needs letters or numbers" } };
    const tags = Array.isArray(body.tags) ? tagsOf(body.tags as unknown[], was?.tags ?? []) : undefined;
    if (typeof tags === "string") return { status: 400, body: { error: tags } };
    // An edit says which claim it began from: one forgotten or changed elsewhere since is not written back over.
    if (typeof body.was === "number" && kernel.facts.get(kernel.profile.ownerId, key, scope)?.id !== body.was) {
      return { status: 409, body: { error: "This was forgotten or changed elsewhere; reload" } };
    }
    return ok(
      kernel.facts.upsert(
        kernel.profile.ownerId,
        {
          key,
          value,
          kind,
          scope,
          ...(tags ? { tags } : {}),
          ...(typeof body.pinned === "boolean" ? { pinned: body.pinned } : {}),
        },
        "dashboard",
      ),
    );
  }

  if (method === "POST" && path === "/api/memory/delete") {
    const key = typeof body.key === "string" ? body.key : "";
    if (!key) return { status: 400, body: { error: "key required" } };
    // Held for its Undo: out of every read at once, forgotten for good by the sweep once the hold is over.
    // Its log lines are set aside with it, so the words reach neither recall nor the extractor meanwhile.
    if (body.hold === true) {
      const { held, hold } = kernel.facts.hold(kernel.profile.ownerId, key, scopeOf(body), (events, id) => kernel.events.withhold(events, id));
      return ok({ key, removed: held > 0, hold, until: Date.now() + FORGET_HOLD_MS });
    }
    // A scope forgets the claim there; none forgets the key everywhere, as it always has.
    const gone = kernel.facts.delete(kernel.profile.ownerId, key, scopeOf(body));
    if (gone.evidence.length) kernel.events.redact(gone.evidence);
    return ok({ key, removed: gone.removed, redactedEvents: gone.evidence.length });
  }

  /** One held forget taken back within its hold, by the hold its forget answered; a scope where the key was said again since keeps the new claim. */
  if (method === "POST" && path === "/api/memory/restore") {
    const hold = typeof body.hold === "number" && Number.isSafeInteger(body.hold) ? body.hold : 0;
    if (hold <= 0) return { status: 400, body: { error: "hold required" } };
    const back = kernel.facts.restore(kernel.profile.ownerId, hold, (events, id) => kernel.events.release(events, id));
    if (back.restored === 0 && back.kept.length === 0) return { status: 404, body: { error: "It was already forgotten for good" } };
    return ok({ hold, ...back });
  }

  /** A claim under a new name, everything else kept; refused onto a name that already holds one there. Undo is the rename back. */
  if (method === "POST" && path === "/api/memory/rename") {
    const from = typeof body.from === "string" ? body.from.trim() : "";
    const to = typeof body.to === "string" ? normalizeKey(body.to) : undefined;
    if (!from || !to) return { status: 400, body: { error: "a name to move from, and a new one with letters or numbers" } };
    try {
      return ok(kernel.facts.rename(kernel.profile.ownerId, from, to, scopeOf(body)));
    } catch (err) {
      // Said with the name as the owner typed it, not as KOS keeps it.
      if (err instanceof RenameError) {
        const typed = String(body.to).trim();
        // The name is never the sentence's first word, so it keeps its case when the message is said.
        const error = err.reason === "taken" ? `The name “${typed}” already holds a claim there; forget or rename that one first` : err.reason === "history" ? `The name “${typed}” has earlier versions; forget them first or pick another name` : err.message;
        return { status: err.reason === "missing" ? 404 : 409, body: { error } };
      }
      throw err;
    }
  }

  /** A claim's tags or kind, or both in one write: its words, source and trust stay as they are. */
  if (method === "POST" && path === "/api/memory/meta") {
    const key = typeof body.key === "string" ? body.key : "";
    const kind = body.kind === "fact" || body.kind === "preference" ? body.kind : undefined;
    if (!key || (body.kind !== undefined && !kind) || (body.tags !== undefined && !Array.isArray(body.tags)) || (!kind && body.tags === undefined)) {
      return { status: 400, body: { error: "key, and tags or a kind (fact or preference), required" } };
    }
    const current = kernel.facts.get(kernel.profile.ownerId, key, scopeOf(body));
    if (!current) return { status: 404, body: { error: "It was already forgotten, or renamed elsewhere" } };
    const tags = Array.isArray(body.tags) ? tagsOf(body.tags as unknown[], current.tags) : undefined;
    if (typeof tags === "string") return { status: 400, body: { error: tags } };
    return ok(kernel.facts.setMeta(kernel.profile.ownerId, key, { ...(tags ? { tags } : {}), ...(kind ? { kind } : {}) }, current.scope));
  }

  /** What the extractor has not read yet, and whether it is on. */
  if (method === "GET" && path === "/api/memory/extract") {
    const how = kernel.behaviour();
    return ok({
      enabled: how.memoryExtraction,
      everyChars: how.extractEveryChars,
      pending: kernel.extractor.pending(),
      lastEventId: kernel.extractor.state().lastEventId,
      running: kernel.extractor.busy,
    });
  }

  /** Read everything new now, whatever the toggle says: the owner asked. */
  if (method === "POST" && path === "/api/memory/extract") {
    if (kernel.extractor.busy) return { status: 409, body: { error: "the extractor is already running" } };
    let report: Awaited<ReturnType<typeof kernel.extractMemory>>;
    try {
      report = await kernel.extractMemory();
    } catch (err) {
      // What was read is kept; what could not be is read again next time.
      return { status: 502, body: { error: err instanceof Error ? err.message : String(err) } };
    }
    return ok({ ...report, claims: report.claims.map((c) => ({ key: c.key, value: c.value, scope: c.scope, trust: c.trust, replaced: c.supersedes !== null })) });
  }

  /**
   * Turns from a window the log never got (memory/backfill.ts): with
   * dryRun, what would be logged per chat and what reading it would take;
   * without, log them and read a bounded number of batches. A rerun logs
   * nothing twice and reads on from where the last stopped.
   */
  if (method === "POST" && path === "/api/memory/backfill") {
    let window: BackfillWindow;
    try {
      window = backfillWindow(String(body.from ?? ""), String(body.to ?? ""), typeof body.chat === "string" && body.chat ? body.chat : undefined);
    } catch (err) {
      return { status: 400, body: { error: err instanceof Error ? err.message : String(err) } };
    }
    if (body.dryRun === true) {
      const { chats, estimate, route } = kernel.planMemoryBackfill(window);
      return ok({
        route: route ?? null,
        estimate,
        chats: chats.map((c) => ({
          id: c.conversationId,
          title: c.title,
          turns: c.turns.length,
          estimated: c.turns.filter((t) => t.estimated).length,
          outside: c.turns.filter((t) => t.outside && t.reply).length,
          skipped: c.skipped,
        })),
      });
    }
    if (kernel.extractor.busy) return { status: 409, body: { error: "the extractor is already running" } };
    const maxBatches = Number(body.maxBatches);
    const report = await kernel.backfillMemory(window, Number.isInteger(maxBatches) && maxBatches > 0 ? { maxBatches } : {});
    return ok({ ...report, read: { ...report.read, claims: report.read.claims.map((c) => ({ key: c.key, value: c.value, scope: c.scope, trust: c.trust, replaced: c.supersedes !== null })) } });
  }

  /** Callers: the owner's grants to other programs. The token is in the create reply and nowhere else. */
  if (method === "GET" && path === "/api/callers") {
    // A grant made before the tag rules still reads by its tags; the ones no claim can carry now are named, for Settings to say so.
    return ok({ callers: kernel.callers.list().map((c) => ({ ...c, oddTags: oddGrantTags(c) })) });
  }
  if (method === "POST" && path === "/api/callers") {
    const name = typeof body.name === "string" ? body.name.trim() : "";
    const readTags = Array.isArray(body.readTags) ? (body.readTags as unknown[]).filter((t): t is string => typeof t === "string") : [];
    try {
      const made = kernel.callers.create(name, { readTags, writeGlobal: body.writeGlobal === true });
      return ok(made);
    } catch (err) {
      return { status: 400, body: { error: err instanceof Error ? err.message : String(err) } };
    }
  }
  if (method === "POST" && path === "/api/callers/update") {
    const id = Number(body.id);
    const readTags = Array.isArray(body.readTags) ? (body.readTags as unknown[]).filter((t): t is string => typeof t === "string") : undefined;
    try {
      const updated = kernel.callers.update(id, { ...(readTags ? { readTags } : {}), ...(typeof body.writeGlobal === "boolean" ? { writeGlobal: body.writeGlobal } : {}) });
      if (!updated) return { status: 404, body: { error: "no such caller" } };
      return ok(updated);
    } catch (err) {
      return { status: 400, body: { error: err instanceof Error ? err.message : String(err) } };
    }
  }
  if (method === "POST" && path === "/api/callers/revoke") {
    const id = Number(body.id);
    return ok({ id, revoked: kernel.callers.revoke(id) });
  }

  /** The log: what was said, by words and meaning when asked, the latest otherwise. */
  if (method === "GET" && path === "/api/memory/log") {
    const q = queryParams(req.url);
    const query = q.get("query")?.trim() ?? "";
    const limit = clampLimit(q.get("limit"), 50);
    const owner = kernel.profile.ownerId;
    if (!query) return ok({ events: kernel.events.latest(owner, limit), query: "" });
    const [embedding] = await kernel.embedder.embed([query], "query");
    return ok({ events: kernel.events.search({ userId: owner, query, ...(embedding ? { embedding } : {}), k: limit }), query });
  }

  /** What the dream job left for the owner: open items first, then the recent resolved ones. */
  if (method === "GET" && path === "/api/memory/review") {
    const describe = (i: ReviewItem): ReviewItem => describeReview(kernel.facts, kernel.profile.ownerId, i);
    return ok({
      pending: kernel.review.pending().map(describe),
      recent: kernel.review.recent(20).map(describe),
      pages: listPages(kernel.workspace),
      edited: kernel.pageLog.edited(kernel.workspace),
    });
  }

  /** The owner's answer, carried out: keep archives the other side, promote writes global. */
  if (method === "POST" && path === "/api/memory/review/resolve") {
    const id = Number(body.id);
    const action = body.action === "keep" || body.action === "both" || body.action === "promote" || body.action === "dismiss" ? body.action : undefined;
    if (!Number.isInteger(id) || !action) return { status: 400, body: { error: "id and action (keep, both, promote, dismiss) required" } };
    try {
      const report = applyResolution(kernel.facts, kernel.review, kernel.profile.ownerId, id, { action, ...(typeof body.key === "string" ? { key: body.key } : {}) });
      if (!report) return { status: 404, body: { error: "no such open item" } };
      return ok(report);
    } catch (err) {
      return { status: 400, body: { error: err instanceof Error ? err.message : String(err) } };
    }
  }

  /** Read the owner's page edits back into memory, one page or every edited one, as the owner's word: they asked. */
  if (method === "POST" && path === "/api/memory/pages/import") {
    const name = typeof body.name === "string" ? body.name.trim() : "";
    const names = name ? [name] : kernel.pageLog.edited(kernel.workspace);
    const imported = names.map((n) => importPage(kernel.workspace, kernel.facts, kernel.pageLog, kernel.profile.ownerId, n, "owner"));
    return ok({ imported });
  }

  if (method === "GET" && path === "/api/memory/page") {
    const name = queryParams(req.url).get("name") ?? "";
    const text = name ? readPage(kernel.workspace, name) : undefined;
    if (text === undefined) return { status: 404, body: { error: "no such page" } };
    return ok({ name, markdown: text });
  }

  /** What changed in memory, newest first, with who changed it in words: a schedule by its name, a chat by its title. */
  if (method === "GET" && path === "/api/memory/changes") {
    const limit = Math.min(200, Math.max(1, Number(queryParams(req.url).get("limit")) || 50));
    const actorName = (actor: string | null): string | null => {
      if (!actor) return null;
      const job = /^cron:(\d+)$/.exec(actor);
      if (job) return kernel.crons.get(Number(job[1]))?.name ?? actor;
      const chat = kernel.conversations.get(actor) ?? kernel.conversations.get(actor.split(":")[0]!);
      return chat?.title ?? actor;
    };
    return ok({ changes: kernel.facts.changes(kernel.profile.ownerId, limit).map((c) => ({ ...c, by: actorName(c.actor) })) });
  }

  /** Where a belief came from, and what it replaced. */
  if (method === "GET" && path === "/api/memory/trace") {
    const params = queryParams(req.url);
    const key = params.get("key") ?? "";
    if (!key) return { status: 400, body: { error: "key required" } };
    const claim = kernel.facts.get(kernel.profile.ownerId, key, params.get("scope")?.trim() || undefined);
    const history = kernel.facts.history(kernel.profile.ownerId, key);
    if (!claim) return ok({ key, claim: null, history });
    const trace = kernel.facts.trace(claim.id)!;
    return ok({
      key,
      claim,
      before: trace.before,
      revisions: trace.revisions,
      evidence: trace.evidence.map((id) => kernel.events.get(id)).filter((e) => e !== undefined),
    });
  }

  return { status: 404, body: { error: "not found" } };
}

/**
 * What an @ can name, best first: the palette, the dashboard's @ menu and
 * the Chrome side panel's ask this one index, so a thing reachable by one
 * is reachable by all. Asked from inside a project, its own things come
 * first.
 */
export function mentionsOf(kernel: Kernel, q: string, limit: number, kind?: string, project?: string): ReturnType<typeof findMentions> {
  const kinds = ["project", "page", "file", "schedule", "chat", "site", "blob", "agent", "build", "tab", "channel", "approval"];
  return findMentions(
    {
      projects: kernel.manifest.list(),
      pages: kernel.pages.list(),
      crons: kernel.crons.list(),
      workspace: kernel.workspace,
      chats: kernel.conversations.list(kernel.profile.ownerId).map((c) => ({ id: c.id, title: c.title, projectSlug: c.projectSlug })),
      sites: listSites(kernel.workspace),
      roles: kernel.roles.list().roles.map((r) => ({ name: r.name, description: r.description })),
      builds: kernel.builds.list().map((b) => ({ id: b.id, dir: b.dir, status: b.status })),
      // The browser's tabs, each named for whose it is in words.
      tabs: kernel.browser.tabs().map(({ owner, ...t }) => ({ ...t, ...(owner ? { owner: kernel.conversations.get(owner)?.title ?? owner } : {}) })),
      channels: knownChannels(kernel),
      approvals: kernel.approvals.pending().map((a) => ({ id: a.id, summary: summarizeAction(a.tool, a.args, (k, id) => kernel.labelFor(k, id), kernel.actionHome(a.conversationId)) })),
    },
    q,
    limit,
    kind && kinds.includes(kind) ? (kind as MentionKind) : undefined,
    project,
  );
}

/**
 * Flatten a stored transcript to the {role, text} pairs a chat view needs.
 * Tool round-trips are kept in the session for the model but are noise here,
 * so only spoken turns come back.
 */
/**
 * The newest `last` events of a chat (all of them for none), cut at the
 * start of a turn so a page never opens on a reply whose question is above
 * it; the count of those left out; and how many of the owner's messages
 * KOS still holds above the cut, so a page numbers the rest as a rewind
 * counts them (from the last line a chat was set aside under).
 */
export function lastEvents(events: ChatEvent[], last: number): { events: ChatEvent[]; earlier: number; ownerAbove: number } {
  if (!Number.isInteger(last) || last <= 0 || events.length <= last) return { events, earlier: 0, ownerAbove: 0 };
  let start = events.length - last;
  while (start > 0 && !opensTurn(events[start]!)) start--;
  let ownerAbove = 0;
  for (let i = start - 1; i >= 0 && events[i]!.kind !== "divider"; i--) {
    const e = events[i]!;
    if (e.kind === "message" && e.role === "you") ownerAbove++;
  }
  return { events: events.slice(start), earlier: start, ownerAbove };
}

function opensTurn(event: ChatEvent): boolean {
  return event.kind === "divider" || (event.kind === "message" && event.role === "you");
}

function transcriptOf(
  kernel: Kernel,
  id: string,
): Array<{ role: "you" | "kos"; text: string }> {
  const out: Array<{ role: "you" | "kos"; text: string }> = [];
  for (const message of kernel.sessions.get(id)) {
    const text = saidText(message.content).trim();
    if (text === "") continue;
    out.push({ role: message.role === "user" ? "you" : "kos", text });
  }
  return out;
}

/** Whether hooks are on: a hook secret in the env, or a check of one set from Settings. */
function hooksOn(options: DashboardServerOptions): boolean {
  return options.hookSecret !== undefined || options.verifiers?.has("hook") === true;
}

/** Whether a hook's request carries its secret: the env's, which wins, else the one Settings keeps a check of. */
function hookAuthorized(req: ApiRequest, options: DashboardServerOptions): boolean {
  if (options.hookSecret !== undefined) return authorized(req, options.hookSecret);
  const given = bearerOf(req) ?? header(req.headers ?? {}, "x-kos-token");
  return given !== undefined && options.verifiers?.matches("hook", given) === true;
}

/** The bearer a request carries, if any. */
function bearerOf(req: ApiRequest): string | undefined {
  const auth = header(req.headers ?? {}, "authorization");
  return auth?.startsWith("Bearer ") ? auth.slice(7) : undefined;
}

/** The remembered browsers: listed, made, revoked, and this one signed out. */
const SESSIONS_ROUTE = "/api/browser-sessions";

/**
 * The owner's remembered browsers, listed, renamed and revoked. One is made only for a request that
 * typed the token itself, so a stolen cookie cannot mint a session that
 * outlives revoking it; listing and revoking take either proof.
 */
function browserSessionsRoute(req: ApiRequest, body: Record<string, unknown>, options: DashboardServerOptions): ApiResponse | undefined {
  const { method, path } = req;
  const sessions = options.sessions;
  const headers = req.headers ?? {};
  const secure = overHttps(header(headers, "x-forwarded-proto"), header(headers, "origin"));
  const current = heldSession(req, sessions)?.session.id;
  const signOut = signOutCookie(req);
  if (method === "GET" && path === SESSIONS_ROUTE) {
    return { status: 200, body: { on: sessions !== undefined, current: current ?? null, sessions: sessions?.list() ?? [] } };
  }
  if (method !== "POST") return undefined;
  if (path === SIGN_OUT_ROUTE) return signOutBrowser(req, options);
  if (!sessions) return { status: 400, body: { error: "KOS has no dashboard token, so there is no browser to remember: set KOS_DASHBOARD_TOKEN first." } };
  if (path === SESSIONS_ROUTE) {
    if (options.token === undefined || !authorized(req, options.token)) return { status: 403, body: { error: "Remembering a browser takes the dashboard token itself, typed in Settings." } };
    // Over plain http beyond this machine anyone on the way could read the cookie, and with it the dashboard.
    if (!secure && !loopbackName(header(headers, "host"))) return { status: 400, body: { error: "A browser is remembered only over https, or on this machine; this one keeps the token for the tab instead." } };
    const { session, cookie } = sessions.create(browserLabel(header(headers, "user-agent")));
    return { status: 200, body: { session }, headers: { "set-cookie": sessionCookie(cookie, secure) } };
  }
  if (path === `${SESSIONS_ROUTE}/revoke`) {
    const id = typeof body.id === "string" ? body.id : "";
    if (!sessions.revoke(id)) return { status: 404, body: { error: "no remembered browser by that id" } };
    return { status: 200, body: { revoked: id }, ...(id === current ? { headers: signOut } : {}) };
  }
  if (path === `${SESSIONS_ROUTE}/rename`) {
    const renamed = sessions.rename(typeof body.id === "string" ? body.id : "", typeof body.label === "string" ? body.label : "");
    return renamed ? { status: 200, body: { session: renamed } } : { status: 400, body: { error: "name a remembered browser by its id, and give it a name" } };
  }
  if (path === `${SESSIONS_ROUTE}/revoke-all`) {
    return { status: 200, body: { revoked: sessions.revokeAll() }, headers: signOut };
  }
  return undefined;
}

const SIGN_OUT_ROUTE = `${SESSIONS_ROUTE}/sign-out`;

/** The Set-Cookie that takes the browser's cookie back, under the name it holds it by. */
function signOutCookie(req: ApiRequest): Record<string, string> {
  const headers = req.headers ?? {};
  const held = sessionCookiesOf(header(headers, "cookie"))[0];
  return { "set-cookie": sessionCookie(null, held?.secure ?? overHttps(header(headers, "x-forwarded-proto"), header(headers, "origin"))) };
}

/**
 * Sign this browser out: its session revoked when its cookie opens one, and
 * the cookie taken back either way. Answered without the token, so a browser
 * holding a stale cookie can be rid of it; it reveals nothing, and revokes
 * only the session the cookie itself proves.
 */
function signOutBrowser(req: ApiRequest, options: DashboardServerOptions): ApiResponse {
  const current = heldSession(req, options.sessions)?.session.id;
  if (current) options.sessions?.revoke(current);
  return { status: 200, body: { signedOut: current ?? null }, headers: signOutCookie(req) };
}

/**
 * A remembered browser's cookie sent again once a day, its lifetime moved on
 * with the session's, so a browser in use stays signed in.
 */
function renewedCookie(req: ApiRequest, options: DashboardServerOptions): Record<string, string> {
  const held = heldSession(req, options.sessions);
  if (!held || !options.sessions?.renew(held.cookie.value)) return {};
  return { "set-cookie": sessionCookie(held.cookie.value, held.cookie.secure) };
}

/** Two secrets compared in constant time, so the time an answer takes says nothing of how much of one was right. */
export function sameSecret(given: string | undefined, secret: string): boolean {
  if (given === undefined) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** The route that signs an address; it is never itself signed, so a signed address cannot sign another. */
const SIGN_ROUTE = "/api/sign";

/** A read by an address KOS signed for a holder of the token, on a route that takes one (signedurl.ts). */
function signedRead(req: ApiRequest, token: string): boolean {
  return (req.method === "GET" || req.method === "HEAD") && req.url !== undefined && signedUrlValid(req.url, token);
}

/** Whether a request proves the owner: the dashboard's token in a header, or a remembered browser's cookie. */
export function holdsToken(req: ApiRequest, options: { token?: string; sessions?: BrowserSessions }): boolean {
  if (options.token === undefined) return false;
  return authorized(req, options.token) || browserSessionOf(req, options.sessions) !== undefined;
}

/** The remembered browser a request comes from, by the session its cookie opens (browserSessionOf). */
export function browserSessionOf(req: ApiRequest, sessions: BrowserSessions | undefined): BrowserSession | undefined {
  return heldSession(req, sessions)?.session;
}

/**
 * The remembered browser a request comes from, and the cookie that opened
 * it, when the request comes from the dashboard's own page or the address
 * bar. A frame on an opaque origin (an artifact's), a site on the sites port
 * and any other page get nothing for it, whatever their browser sends: by
 * Sec-Fetch-Site where the browser sends it, and by an Origin or Referer
 * naming another origin, host and port, where it does not (plain http on a
 * LAN name). A change by cookie must name its Origin, which crossSiteWrite
 * has held to the dashboard's. A cookie set over plain http counts only on
 * this machine.
 */
function heldSession(req: ApiRequest, sessions: BrowserSessions | undefined): { session: BrowserSession; cookie: HeldCookie } | undefined {
  if (!sessions) return undefined;
  const headers = req.headers ?? {};
  const site = header(headers, "sec-fetch-site")?.toLowerCase();
  if (site !== undefined && site !== "same-origin" && site !== "none") return undefined;
  if (changes(req) && header(headers, "origin") === undefined) return undefined;
  if (namesAnotherOrigin(headers)) return undefined;
  const local = loopbackName(header(headers, "host"));
  for (const cookie of sessionCookiesOf(header(headers, "cookie"))) {
    if (!cookie.secure && !local) continue;
    const session = sessions.verify(cookie.value);
    if (session) return { session, cookie };
  }
  return undefined;
}

/** Whether a request's Origin or Referer names an origin other than the dashboard's, as the request or a proxy in front names its host. */
function namesAnotherOrigin(headers: Record<string, string | string[] | undefined>): boolean {
  const own = [header(headers, "host"), header(headers, "x-forwarded-host")].filter((h): h is string => !!h).map((h) => h.toLowerCase());
  for (const from of [header(headers, "origin"), header(headers, "referer")]) {
    if (from === undefined) continue;
    let host: string;
    try {
      host = new URL(from).host.toLowerCase();
    } catch {
      return true;
    }
    if (!own.includes(host)) return true;
  }
  return false;
}

/** Whether a request carries the dashboard's token, as a bearer or as x-kos-token. */
export function authorized(req: ApiRequest, token: string): boolean {
  const headers = req.headers ?? {};
  const auth = header(headers, "authorization");
  if (auth?.startsWith("Bearer ") && sameSecret(auth.slice(7), token)) return true;
  return sameSecret(header(headers, "x-kos-token"), token);
}

/**
 * Why a change is refused for want of proof, or undefined: this boot's
 * write key, or the owner's token. In the container only the token will do.
 * Said for a terminal too, since the kos CLI and scripts meet it there.
 */
export function changeRefusal(req: ApiRequest, options: DashboardServerOptions): string | undefined {
  if (!changes(req)) return undefined;
  const token = holdsToken(req, options);
  if (options.tokenForWrites) {
    return token ? undefined : "In the container a change to KOS needs the dashboard token: set KOS_DASHBOARD_TOKEN and send it as x-kos-token.";
  }
  if (!options.writeKey || token || sameSecret(header(req.headers ?? {}, WRITE_KEY_HEADER), options.writeKey)) return undefined;
  return WRITE_KEY_REFUSAL;
}

/**
 * A change sent without this boot's write key. Its body carries `code:
 * "write-key"` beside the words, so the dashboard can renew its key from the
 * page and go again rather than show the terminal's instructions.
 */
export const WRITE_KEY_REFUSAL =
  "A change to KOS needs this boot's write key. From the dashboard, reload the page (KOS may have restarted). From a terminal, use the kos CLI, or send the key in ~/.kos/write.key (write-<port>.key for another port) as the x-kos-write header.";

/**
 * Whether a request names KOS by a name it goes by, or by an address. A
 * page on a name the attacker controls, rebound to 127.0.0.1, sends that
 * name as its Host: it is refused, whatever it asks. No Host (a program
 * speaking HTTP/1.0) is taken as this machine's.
 */
export function ownHost(hostHeader: string | undefined, names: readonly string[]): boolean {
  if (!hostHeader) return true;
  const host = hostHeader.trim().toLowerCase().replace(/:\d+$/, "").replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (isIP(host) !== 0) return true;
  return ["localhost", ...names.map((n) => n.toLowerCase())].includes(host);
}

/**
 * Whether a request that changes something came from a web page other than
 * the dashboard's own. A browser says where a request came from (Origin on
 * every POST, Sec-Fetch-Site beside it); a program that is not a browser
 * (KOS for Mac, the CLI, a provider's webhook) says neither and is let by,
 * as is any origin on the allowlist. An extension's origin is any other
 * site's: KOS for Chrome pairs by an open route and works over the device
 * socket, which its signatures prove, so it asks nothing here, and an id
 * Chrome gives an unpacked copy is not one KOS could know to let by. The
 * dashboard's own origin is its host as the request names it, or as a proxy
 * in front passes it on; a browser that calls the request cross-site is
 * believed over an Origin that matches it. An opaque origin ("null", a
 * sandboxed frame such as an artifact's) is no one's.
 */
export function crossSiteWrite(req: ApiRequest, allowedOrigins: readonly string[] = []): boolean {
  return changes(req) && fromAnotherSite(req, allowedOrigins);
}

/** Whether a request may change something: any method but a read. */
function changes(req: ApiRequest): boolean {
  return req.method !== "GET" && req.method !== "HEAD" && req.method !== "OPTIONS";
}

/** Whether a request, whatever its method, came from a web page other than the dashboard's own, by the same reading as crossSiteWrite. */
export function fromAnotherSite(req: ApiRequest, allowedOrigins: readonly string[] = []): boolean {
  const headers = req.headers ?? {};
  const origin = header(headers, "origin");
  if (origin !== undefined && allowedOrigins.includes(origin)) return false;
  // The browser's own word wins over an Origin a proxy in front may have rewritten (the dashboard's dev server does).
  if (header(headers, "sec-fetch-site") === "cross-site") return true;
  if (origin === undefined) return false;
  let host: string;
  try {
    host = new URL(origin).host;
  } catch {
    return true;
  }
  const own = [header(headers, "host"), header(headers, "x-forwarded-host")].filter((h): h is string => !!h);
  return !own.includes(host);
}

function header(
  headers: Record<string, string | string[] | undefined>,
  name: string,
): string | undefined {
  const v = headers[name] ?? headers[name.toLowerCase()];
  if (Array.isArray(v)) return v[0];
  return v;
}

/** One of the owner's changes to an artifact, by its verb; delete is for good, so only one in the trash may be. */
function manageArtifact(pages: PageStore, id: string, verb: string, body: Record<string, unknown>): unknown {
  switch (verb) {
    case "rename":
      return pages.rename(id, { ...(typeof body.title === "string" ? { title: body.title } : {}), ...(typeof body.description === "string" ? { description: body.description } : {}) });
    case "duplicate":
      return pages.duplicate(id);
    case "move": {
      // Maintenance is where KOS repairs itself: nothing of the owner's is filed there, where only its repair chats would reach it.
      const to = pages.destination(body);
      if (to === MAINTENANCE.slug) throw new Error("Maintenance is where KOS repairs itself, not a place for the owner's artifacts; pick a project, a blob or the workspace");
      return pages.move(id, to);
    }
    case "trash":
      return pages.trash(id);
    case "restore":
      return pages.restore(id);
    default:
      if (pages.record(id)?.trashedAt === undefined) throw new Error("only an artifact in the trash is deleted for good; move it to the trash first");
      return { id, deleted: pages.remove(id) };
  }
}

/** A download's Content-Disposition: the name as ASCII for an old client, and in full as UTF-8 (RFC 6266). */
export function attachment(name: string): string {
  const ascii = name.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}`;
}

function queryParams(url?: string): URLSearchParams {
  if (!url || !url.includes("?")) return new URLSearchParams();
  return new URLSearchParams(url.slice(url.indexOf("?") + 1));
}

function projectFromUrl(url?: string): string | undefined {
  return queryParams(url).get("project") ?? undefined;
}

/**
 * Tags as the owner gives them, each a short word or phrase; why not, when
 * they are not. A tag the claim carries already (written before these rules)
 * passes as it is, so a claim stays editable.
 */
function tagsOf(raw: unknown[], had: readonly string[]): string[] | string {
  const tags = [...new Set(raw.filter((t): t is string => typeof t === "string").map((t) => t.trim()).filter(Boolean))];
  if (tags.length > Math.max(TAGS_MOST, had.length)) return `at most ${TAGS_MOST} tags`;
  const bad = tags.find((t) => !had.includes(t) && !tagOk(t));
  return bad === undefined ? tags : `a tag is letters, numbers, spaces, dots, dashes and underscores, at most ${TAG_LONGEST} long`;
}

/** The most claims the Memory page reads in one go. */
export const MEMORY_LIST_MAX = 5000;

/** The claim's scope a memory change names, when it names one. */
function scopeOf(body: Record<string, unknown>): string | undefined {
  return typeof body.scope === "string" && body.scope.trim() ? body.scope.trim() : undefined;
}

/**
 * A step an approved ask ran, marked with the copy it was asked again as (waiting or said yes to), so Runs offers no second
 * Try again and links the copy; or as gone, its ask no longer on record, so there is nothing to ask again. One read for all.
 */
function withAskedAgain(kernel: Kernel, steps: readonly TimelineStep[]): TimelineStep[] {
  const asks = steps.flatMap((s) => (s.approvalId !== undefined ? [s.approvalId] : []));
  if (asks.length === 0) return [...steps];
  const { kept, copies } = kernel.approvals.copiesAndKept(asks);
  return steps.map((s) => {
    if (s.approvalId === undefined) return s;
    if (!kept.has(s.approvalId)) return { ...s, askGone: true as const };
    const copy = copies.get(s.approvalId);
    return copy !== undefined ? { ...s, askedAgain: copy } : s;
  });
}

const RUN_FILTERS: readonly RunFilter[] = ["all", "chats", "schedules", "blobs", "failed"];
const isRunFilter = (v: string): v is RunFilter => RUN_FILTERS.includes(v as RunFilter);

/** Which runs History keeps for a filter, a project and words: read as the dashboard reads them (placeRun), so the two agree. */
function runKeeper(kernel: Kernel, filter: RunFilter, project: string, words: string): RunTest {
  const jobs = new Map(kernel.crons.list().map((j) => [String(j.id), { name: j.name, projectSlug: j.projectSlug ?? null }]));
  const find = {
    job: (id: string) => jobs.get(id),
    chat: (id: string) => {
      const c = kernel.conversations.get(id);
      return c ? { title: c.title, projectSlug: c.projectSlug, role: blobOf(c, kernel.standing), ...(id.startsWith("orchestrator:") ? { kind: "orchestrator" } : {}) } : undefined;
    },
    projectName: (slug: string) => kernel.manifest.get(slug)?.name,
  };
  return (run, inner, steps) => {
    const place = placeRun({ ...run, inner }, find);
    if (!runPasses(place, run.status, filter, project)) return false;
    return runHasWords(place, run, place.projectSlug ? find.projectName(place.projectSlug) : undefined, words, words.trim() ? steps() : []);
  };
}

function clampLimit(raw: string | null, fallback: number): number {
  // Number(null) is 0, which is finite, so an absent parameter used to clamp
  // to 1 and every one of these endpoints returned a single row.
  if (raw === null || raw.trim() === "") return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(500, Math.max(1, Math.floor(n)));
}

interface PageData {
  /** Rows per widget index, for widgets whose query succeeded. */
  data: Record<number, Record<string, unknown>[]>;
  /** Query failure message per widget index, so a broken widget is visible. */
  errors: Record<number, string>;
}

async function loadPageData(kernel: Kernel, projectSlug: string | null, spec: PageSpec): Promise<PageData> {
  const data: PageData["data"] = {};
  const errors: PageData["errors"] = {};
  for (let i = 0; i < spec.widgets.length; i++) {
    const w = spec.widgets[i] as Widget & { query?: string };
    if (typeof w.query === "string" && w.query.trim()) {
      try {
        // A widget reads its project's tables only, checked as it is drawn: the spec on disk is not trusted to be the one written.
        if (projectSlug === null) throw new Error("a widget page needs a project to read from");
        kernel.pages.refuseSpecQuery(projectSlug, w.query);
        data[i] = runDisplayQuery(kernel.workspace.reader, w.query).rows;
      } catch (err) {
        // An empty result and a broken query must not look the same.
        data[i] = [];
        errors[i] = err instanceof Error ? err.message : String(err);
      }
    }
  }
  return { data, errors };
}

/**
 * The most a request carrying files may send: three of the largest file KOS
 * takes, as base64, and room for the words. Not four: a body is parsed as one
 * string, and V8 makes none past about 512 MB.
 */
export const FILES_BODY_MAX = 3 * Math.ceil(FILE_MAX_BYTES / 3) * 4 + 1024 * 1024;
/** The most any other request may send: words, settings, an artifact's page. */
export const BODY_MAX = 16 * 1024 * 1024;
/** The most the SMS provider's webhook sends: a form of a text message's fields. */
export const SMS_BODY_MAX = 64 * 1024;
/** The routes that carry files: a chat's message, and an upload. */
const FILE_ROUTES = /^\/api\/(message|orchestrator|files\/upload|projects\/[^/]+\/files)$/;

class BodyTooLarge extends Error {}

/** The most a route's body may be. */
export function bodyMax(path: string): number {
  return FILE_ROUTES.test(path) ? FILES_BODY_MAX : BODY_MAX;
}

/**
 * Whether a request may have its body read at all: it carries what its
 * route checks first (the dashboard token, a hook's secret, a caller's
 * bearer) and is not another site's page asking a change, or the route is
 * open. One that does not is answered without its
 * body being read, so nobody without the token makes KOS hold their upload.
 */
export function mayReadBody(kernel: Kernel, req: ApiRequest, options: DashboardServerOptions): boolean {
  if (req.path.startsWith(HOOKS_PREFIX)) return hookAuthorized(req, options);
  if (req.path.startsWith(CALLER_PREFIX)) {
    const bearer = bearerOf(req);
    return !!bearer && kernel.callers.authenticate(bearer) !== undefined;
  }
  if (options.extensions?.some((e) => e.open?.includes(req.path))) return true;
  // In the order the routes check it: another site's page in the owner's browser is refused before the token.
  if (crossSiteWrite(req, options.allowedOrigins)) return false;
  // A change without its proof is answered from its headers, its body never read.
  if (changeRefusal(req, options)) return false;
  return !options.token || holdsToken(req, options) || signedRead(req, options.token);
}

/** A request's bytes, refused (BodyTooLarge) past `max`, by what it says it carries and then by what it sends. */
function readCapped(req: IncomingMessage, max: number): Promise<Buffer> {
  if (Number(req.headers["content-length"] ?? 0) > max) return Promise.reject(new BodyTooLarge());
  // Read by hand, not with for await: leaving that loop destroys the socket, and the 413 with it.
  return new Promise<Buffer>((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    const onData = (chunk: Buffer): void => {
      total += chunk.byteLength;
      if (total <= max) {
        chunks.push(chunk);
        return;
      }
      req.off("data", onData).off("end", onEnd).off("error", reject);
      req.pause();
      reject(new BodyTooLarge());
    };
    const onEnd = (): void => resolve(Buffer.concat(chunks));
    req.on("data", onData).on("end", onEnd).on("error", reject);
  });
}

async function readBody(req: IncomingMessage, max: number): Promise<unknown> {
  const raw = await readCapped(req, max);
  if (raw.byteLength === 0) return undefined;
  try {
    return JSON.parse(raw.toString("utf8"));
  } catch {
    return undefined;
  }
}

/** Refuse a body past what its route takes, and close the connection rather than read the rest. */
function tooLarge(req: IncomingMessage, res: ServerResponse, options: DashboardServerOptions, why: string): void {
  res.writeHead(413, { "content-type": "application/json", connection: "close", ...corsHeaders(req, options) });
  res.end(JSON.stringify({ error: why }));
}


/**
 * Each step that looked gets its card's picture: any step by the call's id
 * (a browser step, a computer's screen); a browser step whose engine gave no
 * id, in order, since frames are kept only for steps that ran and the cards
 * of steps that ran come in that same order. A card still waiting, or
 * refused, took no frame and is skipped.
 */
export function withFrames(events: ChatEvent[], frames: { id: number; toolUseId: string | null; tool: string }[]): ChatEvent[] {
  if (frames.length === 0) return events;
  const byId = new Map(frames.filter((f) => f.toolUseId).map((f) => [f.toolUseId as string, f.id]));
  const unkeyed = frames.filter((f) => !f.toolUseId);
  let next = 0;
  return events.map((e) => {
    if (e.kind !== "tool") return e;
    if (e.toolUseId && byId.has(e.toolUseId)) return { ...e, frameId: byId.get(e.toolUseId)! };
    if (!browserStep(e.name)) return e;
    if (e.pendingId || (e.result && (isUndone(e.result) || e.result.startsWith("Queued for approval")))) return e;
    const frame = unkeyed[next];
    if (!frame) return e;
    next++;
    return { ...e, frameId: frame.id };
  });
}

/**
 * Where a pick's placeholders point: the workspace, and the host's
 * credentials folder, else a `secrets` folder beside the settings file,
 * which is outside the workspace by rule and ignored by git where the
 * settings file is a checkout's. Made when a pick wants it, so the owner has
 * somewhere to put the file. Without either, under the workspace's own .kos,
 * which the agent's tools refuse to read.
 */
function pickPlaces(kernel: Kernel): PickPlaces {
  return { workspace: kernel.workspace.root };
}

function browserStep(tool: string): boolean {
  return tool.startsWith("browser.") || /^mcp\.[^.]+\.agent_browser_/.test(tool);
}

/** How the browser is set to run, as Settings > Browser shows it. */
export function browserSettings(kernel: Kernel): {
  headed: boolean;
  chrome: string;
  /** The binary that would run: the one named if it exists, else the first found. */
  found?: string;
  extensions: string[];
  search: string;
} {
  const config = kernel.browserConfig();
  const launch = kernel.browser.launch();
  return {
    headed: config.headed,
    chrome: config.chrome ?? "",
    ...(launch.found ? { found: launch.found } : {}),
    extensions: config.extensions,
    search: config.search,
  };
}



/**
 * Check a schedule the owner wrote, returning the reason when it cannot be
 * used. The same shape the tool accepts, minus the approval queue: this is the
 * owner acting directly.
 */
/** The last thing a thread said, in one line, for a list that says what each agent is up to. */
function lastSaid(messages: ModelMessage[]): string | null {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const m = messages[i]!;
    if (m.role !== "assistant") continue;
    const text =
      typeof m.content === "string"
        ? m.content
        : m.content.filter((b): b is { type: "text"; text: string } => b.type === "text").map((b) => b.text).join(" ");
    const line = text.replace(/\s+/g, " ").trim();
    if (line) return line.length > 160 ? `${line.slice(0, 159)}…` : line;
  }
  return null;
}

/**
 * A blob with its thread and schedule beside the file's own
 * fields. The thread is made here if a hand-written file has none yet: the
 * list is what the owner reaches it from, so listing is what stands it up.
 */
function describeAgent(
  kernel: Kernel,
  record: RoleRecord,
  label: ReturnType<typeof conversationLabeller> = conversationLabeller(kernel),
): RoleRecord & {
  conversationId: string;
  thread: { id: string; activity: Activity; unread: boolean; updatedAt: number; lastSaid: string | null; lastError?: string; tainted?: string };
  job?: BlobJob;
} {
  const job = kernel.agentJob(record.name);
  const thread = label(kernel.ensureAgentConversation(record.name));
  return {
    ...record,
    conversationId: thread.id,
    thread: {
      id: thread.id,
      activity: thread.activity,
      unread: thread.unread,
      updatedAt: thread.updatedAt,
      lastSaid: lastSaid(kernel.sessions.get(thread.id)),
      ...(thread.lastError ? { lastError: thread.lastError } : {}),
      // Its history holds text the owner did not write: its page offers to trust it again.
      ...(taintLine(kernel.chatTaint(thread.id)) ? { tainted: taintLine(kernel.chatTaint(thread.id))! } : {}),
    },
    ...(job ? { job } : {}),
  };
}

/** The editor's fields as a role, or what is wrong with them. */
function parseRoleInput(body: Record<string, unknown>): Role | FieldRefusal | string {
  const name = typeof body.name === "string" ? body.name.trim().toLowerCase() : "";
  // A blob's name is its folder: the one name check, held to plain letters, digits and dashes.
  const named = checkName(name, { noun: "blob", plain: true, max: 64 });
  if (named) return nameRefusal(named);
  if (!ROLE_NAME.test(name)) return nameRefusal({ problem: "invalid", message: "Use letters, digits and dashes only, starting with a letter or digit." });
  const description = typeof body.description === "string" ? body.description.trim() : "";
  if (!description) return "say what it is for";
  const brief = typeof body.brief === "string" ? body.brief.trim() : "";
  if (!brief) return "a brief is required";
  const tools = Array.isArray(body.tools)
    ? body.tools.filter((t): t is string => typeof t === "string" && t.trim() !== "").map((t) => t.trim())
    : typeof body.tools === "string"
      ? body.tools.split(",").map((t) => t.trim()).filter(Boolean)
      : [];
  const schedule = typeof body.schedule === "string" ? body.schedule.trim() : "";
  if (schedule && !cron.validate(schedule)) return BAD_SCHEDULE;
  const prompt = typeof body.prompt === "string" ? body.prompt.trim() : "";
  if (schedule && !prompt) return "a schedule needs a prompt: what to do on each run";
  const face = parseFaceLook(body.face);
  return {
    name,
    description,
    brief,
    memory: body.memory === "shared" ? "shared" : "own",
    ...(tools.length ? { tools } : {}),
    ...(body.task === "cheap" || body.task === "reasoning" ? { task: body.task } : {}),
    ...(schedule ? { schedule } : {}),
    ...(prompt ? { prompt } : {}),
    ...(body.report === "always" ? { report: "always" as const } : {}),
    ...(Object.keys(face).length ? { face } : {}),
    // Whose it is stays as it was: the editor carries it back unchanged.
    ...(typeof body.project === "string" && body.project.trim() ? { project: body.project.trim() } : {}),
  };
}

/** A schedule line refused, in the owner's words, under the When field. */
const BAD_SCHEDULE: FieldRefusal = {
  error: "That isn't a schedule KOS can read. Pick when it runs from the choices, or check the line: minute, hour, day of the month, month, day of the week.",
  field: "schedule",
  problem: "invalid",
};

function parseCronInput(body: Record<string, unknown>): CreateCronInput | FieldRefusal | string {
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const schedule = typeof body.schedule === "string" ? body.schedule.trim() : "";
  const named = checkName(name, { noun: "schedule" });
  if (named) return nameRefusal(named);
  if (!cron.validate(schedule)) return BAD_SCHEDULE;

  const type = body.type === "self_prompt" ? "self_prompt" : "actions";
  const input: CreateCronInput = { name, schedule, type };
  if (typeof body.query === "string" && body.query.trim()) input.query = body.query;
  if (typeof body.projectSlug === "string" && body.projectSlug) {
    input.projectSlug = body.projectSlug;
  }

  if (body.task === "cheap" || body.task === "reasoning") input.task = body.task;
  // A role's own schedule keeps its binding through an edit on the Schedule page.
  if (typeof body.agent === "string" && body.agent) input.agent = body.agent;
  if (type === "self_prompt") {
    const prompt = typeof body.prompt === "string" ? body.prompt.trim() : "";
    if (!prompt) return "Say what KOS should do each time it runs.";
    input.prompt = prompt;
    return input;
  }

  if (!Array.isArray(body.actions) || body.actions.length === 0) {
    return "Add at least one step for it to run.";
  }
  const actions: ToolCall[] = [];
  for (const [i, entry] of body.actions.entries()) {
    if (typeof entry !== "object" || entry === null) return `actions[${i}] must be an object`;
    const call = entry as Record<string, unknown>;
    if (typeof call.tool !== "string" || !call.tool) return `actions[${i}] needs a tool`;
    const args = call.args;
    if (args !== undefined && (typeof args !== "object" || args === null || Array.isArray(args))) {
      return `actions[${i}]: args must be an object`;
    }
    actions.push({
      tool: call.tool,
      args: (args as Record<string, unknown> | undefined) ?? {},
    });
  }
  input.actions = actions;
  return input;
}

/** When an artifact was last captured by artifacts.check, in ms; undefined before its first check. */
function captureTime(dir: string): number | undefined {
  const file = join(dir, "desktop-light.small.jpg");
  return existsSync(file) ? statSync(file).mtimeMs : undefined;
}

/** An older widget page's outline, for its card; none when its spec cannot be read. */
function widgetOutline(kernel: Kernel, id: string): WidgetOutline[] | undefined {
  try {
    const got = kernel.pages.get(id);
    return got?.kind === "spec" ? outlineOf(got.spec) : undefined;
  } catch {
    return undefined;
  }
}

/** Longest the page list waits on its headlines, each of which has its own deadline too. */
const HEADLINES_WAIT_MS = 1200;

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".webmanifest": "application/manifest+json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".map": "application/json",
  ".woff2": "font/woff2",
};

/**
 * Whether a request for the dashboard's page may be handed the write key:
 * one naming this machine's loopback as its host, that a browser made as
 * the page itself (typed or opened, or from the dashboard's own pages), not
 * from another site. A page fetched by name over the LAN, or framed or
 * fetched by another site, gets the page without it. A program that is not
 * a browser says no Sec-Fetch-Site, and could say any; it is let by, as
 * only a browser's word is worth checking here.
 */
export function servesWriteKey(headers: Record<string, string | string[] | undefined>): boolean {
  const site = header(headers, "sec-fetch-site")?.toLowerCase();
  return loopbackName(header(headers, "host")) && (site === undefined || site === "same-origin" || site === "none");
}

/** Whether a Host header names this machine by a loopback name or address. */
function loopbackName(hostHeader: string | undefined): boolean {
  const host = (hostHeader ?? "").trim().toLowerCase().replace(/:\d+$/, "").replace(/^\[|\]$/g, "");
  return host === "localhost" || host === "::1" || (isIP(host) === 4 && host.startsWith("127."));
}

/** The dashboard's page with this boot's write key in a meta, before its head ends. */
export function withWriteKey(html: string, key: string): string {
  const meta = `<meta name="${WRITE_KEY_META}" content="${key}">`;
  return html.includes("</head>") ? html.replace("</head>", `${meta}</head>`) : `${meta}${html}`;
}

/**
 * Every dashboard file says it is never to be framed: a page that framed the
 * dashboard could lay it under its own button and have the owner press
 * Approve. KOS's own frames are srcdoc and the PDF route, which say their own.
 */
const NO_FRAMING: Readonly<Record<string, string>> = {
  "content-security-policy": "frame-ancestors 'none'",
  "x-frame-options": "DENY",
};

/** The dashboard's folders of files, never answered with the app when a file is not there. */
const BUILT_DIRS = new Set(["page-lib", "assets", "icons"]);

async function tryStatic(
  staticDir: string,
  urlPath: string,
  res: ServerResponse,
  writeKey?: string,
  /** False to serve the page without the key: see servesWriteKey. */
  handKey = true,
  /** The asker's Accept-Encoding: a text file goes compressed when it takes it. */
  acceptEncoding?: string | string[],
): Promise<boolean> {
  const clean = decodeURIComponent(urlPath.split("?")[0] ?? "/");
  // Strip leading slash so resolve(staticDir, rel) does not ignore staticDir.
  let rel = clean === "/" ? "index.html" : clean.replace(/^\/+/, "");
  rel = normalize(rel).replace(/^(\.\.(\/|\\|$))+/, "");
  const root = resolve(staticDir);
  let file = resolve(root, rel);
  if (!file.startsWith(root + sep) && file !== root) {
    return false;
  }
  if (!existsSync(file) || statSync(file).isDirectory()) {
    // A page library is a script a page's frame runs; the app in its place
    // would run as one, so a missing one is missing. So is a built file or an
    // icon: the app in its place would be kept by the service worker as that
    // file, with this boot's write key in it.
    if (BUILT_DIRS.has(rel.split(/[/\\]/)[0] ?? "")) {
      res.writeHead(404, { "content-type": "text/plain; charset=utf-8", ...NO_FRAMING });
      res.end("not found");
      return true;
    }
    file = join(root, "index.html");
    if (!existsSync(file)) return false;
  }
  const type = MIME[extname(file)] ?? "application/octet-stream";
  // Vite fingerprints everything under assets/, so those are safe to keep
  // forever. index.html is not fingerprinted, and with no header at all the
  // browser cached it heuristically: an updated KOS kept serving the old app
  // until someone thought to hard-reload.
  const fingerprinted = relative(root, file).split(sep)[0] === "assets";
  // The page itself carries this boot's write key, and is never kept: a cached one would hold a dead key.
  const page = writeKey !== undefined && file === join(root, "index.html");
  const head = {
    ...NO_FRAMING,
    "content-type": type,
    "cache-control": page ? "no-store" : fingerprinted
      ? "public, max-age=31536000, immutable"
      : "no-cache",
  };
  // The page carries the write key and is a few hundred bytes: sent as it is. Text of any size goes compressed, once made.
  const small = page || !compressible(type) ? undefined : await packedFile(file, acceptEncoding).catch(() => undefined);
  if (small) {
    res.writeHead(200, { ...head, "content-encoding": small.encoding, vary: "accept-encoding", "content-length": String(small.body.byteLength) });
    res.end(small.body);
    return true;
  }
  res.writeHead(200, head);
  if (page) res.end(handKey ? withWriteKey(readFileSync(file, "utf8"), writeKey) : readFileSync(file, "utf8"));
  else createReadStream(file).pipe(res);
  return true;
}

/**
 * Bind the dashboard API (and optional static UI) to an HTTP server.
 * Prefer binding to 127.0.0.1 unless you set an auth token.
 */
export function createDashboardServer(
  kernel: Kernel,
  given: DashboardServerOptions = {},
): Server {
  // This boot's write key: in memory and in the page alone. In the container there is none: the token is the proof.
  const { writeKey: givenKey, ...rest } = given;
  const options: DashboardServerOptions = given.tokenForWrites ? rest : { ...rest, writeKey: givenKey ?? randomBytes(32).toString("base64url") };
  // A credential like any other: looked for in everything KOS keeps or shows, so a pasted copy is masked at the door.
  if (options.writeKey) kernel.secrets.watch("write-key", options.writeKey);
  return createServer((req: IncomingMessage, res: ServerResponse) => {
    void (async () => {
      const method = req.method ?? "GET";
      const rawUrl = req.url ?? "/";
      const path = rawUrl.split("?")[0] ?? "/";

      // A name KOS does not go by, on any route: a page whose name was rebound onto this machine.
      if (!ownHost(req.headers.host, options.hostNames ?? [])) {
        res.writeHead(421, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: `KOS does not answer to the name ${String(req.headers.host).replace(/:\d+$/, "")}. If you reach KOS by it (a tunnel, Tailscale, a proxy), add it to KOS_HOST_NAMES and restart KOS.` }));
        return;
      }

      if (method === "OPTIONS") {
        res.writeHead(204, corsHeaders(req, options));
        res.end();
        return;
      }

      /*
       * The SMS provider's webhook: a form, not JSON, signed over the exact
       * URL it was told to post to. Answered with empty TwiML so the
       * provider sends nothing back on its own; KOS replies through the API
       * when the turn is done.
       */
      if (method === "POST" && path === "/api/sms/inbound") {
        if (!options.smsInbound) {
          res.writeHead(404, { "content-type": "application/json" });
          res.end(JSON.stringify({ error: "no sms surface" }));
          return;
        }
        let raw: string;
        try {
          raw = (await readCapped(req, SMS_BODY_MAX)).toString("utf8");
        } catch (err) {
          if (!(err instanceof BodyTooLarge)) throw err;
          tooLarge(req, res, options, `a text message's webhook sends at most ${SMS_BODY_MAX / 1024} KB`);
          return;
        }
        const params = Object.fromEntries(new URLSearchParams(raw));
        const proto = String(req.headers["x-forwarded-proto"] ?? "http").split(",")[0]!.trim();
        const host = String(req.headers["x-forwarded-host"] ?? req.headers.host ?? "");
        const url = `${proto}://${host}${rawUrl}`;
        const signature = typeof req.headers["x-twilio-signature"] === "string" ? req.headers["x-twilio-signature"] : undefined;
        const accepted = await options.smsInbound({ url, params, signature });
        if (!accepted) {
          res.writeHead(403, { "content-type": "application/json" });
          res.end(JSON.stringify({ error: "bad signature" }));
          return;
        }
        res.writeHead(200, { "content-type": "text/xml" });
        res.end("<Response></Response>");
        return;
      }

      if (path.startsWith("/api")) {
        const asked: ApiRequest = { method, path, url: rawUrl, headers: req.headers as Record<string, string | string[] | undefined>, ...(req.socket.remoteAddress ? { peer: req.socket.remoteAddress } : {}) };
        let body: unknown;
        const bodied = method !== "GET" && method !== "HEAD";
        // Unread when its caller may not send one: the route answers it as it would, from its headers.
        const unread = bodied && !mayReadBody(kernel, asked, options);
        if (bodied && !unread) {
          try {
            body = await readBody(req, bodyMax(path));
          } catch (err) {
            if (!(err instanceof BodyTooLarge)) throw err;
            tooLarge(req, res, options, `the request is past the ${Math.round(bodyMax(path) / 1024 / 1024)} MB this route takes; a file can be up to ${FILE_MAX_BYTES / 1024 / 1024} MB`);
            return;
          }
        }
        const result = await handleApiRequest(kernel, { ...asked, body }, options);
        // A body left unread is not waited for: the connection closes with the answer.
        if (unread) res.setHeader("connection", "close");
        const head = {
          "content-type": "application/json",
          ...corsHeaders(req, options),
          ...renewedCookie(asked, options),
          ...(result.headers ?? {}),
        };
        const plain = result.body === null || Buffer.isBuffer(result.body) || result.body instanceof Readable;
        if (plain) {
          res.writeHead(result.status, head);
          if (result.body === null) res.end();
          // A route that answers with bytes has already said what they are; JSON
          // encoding them would turn an image into a list of numbers.
          else if (Buffer.isBuffer(result.body)) res.end(result.body);
          // A file streamed from disk (a film for a player); a read that fails ends the answer.
          else streamTo(result.body as Readable, res);
          return;
        }
        const text = JSON.stringify(result.body);
        // A read the asker already holds is not sent again: the dashboard polls, and most polls find nothing new.
        const mark = method === "GET" && result.status === 200 && !("cache-control" in head) ? etagOf(text) : undefined;
        if (mark && holds(req.headers["if-none-match"], mark)) {
          res.writeHead(304, { ...corsHeaders(req, options), ...renewedCookie(asked, options), etag: mark, "cache-control": "no-store" });
          res.end();
          return;
        }
        // A read that holds outside words beside private ones is sent as it is (wire.ts, mixesOutsideText).
        const sent = await packJson(text, mixesOutsideText(path) ? undefined : req.headers["accept-encoding"]);
        res.writeHead(result.status, { ...head, ...sent.headers, ...(mark ? { etag: mark, "cache-control": "no-store" } : {}), "content-length": String(sent.body.byteLength) });
        res.end(sent.body);
        return;
      }

      if (options.staticDir && (method === "GET" || method === "HEAD")) {
        if (await tryStatic(options.staticDir, path, res, options.writeKey, servesWriteKey(req.headers), req.headers["accept-encoding"])) return;
      }

      res.writeHead(404, { "content-type": "application/json", ...corsHeaders(req, options) });
      res.end(JSON.stringify({ error: "not found" }));
    })().catch(() => {
      res.writeHead(500, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "internal error" }));
    });
  });
}

/**
 * Refuse to change a thread that is not the owner's to change.
 *
 * Said here rather than left to the store, so the answer names the thing and
 * why. These were protected by the list not showing them, which protects
 * nothing: the endpoint took any id at all, and the router could be deleted
 * by anyone who guessed its name.
 */
function refuseFixed(
  kernel: Kernel,
  id: string,
  verb: string,
): { status: number; body: { error: string } } | null {
  const conversation = kernel.conversations.get(id);
  if (!conversation) return null;
  const what = fixedThread(kernel, conversation);
  return what ? { status: 400, body: { error: `${what} cannot be ${verb}.` } } : null;
}

/**
 * Same-origin by default: no allow-origin header at all, so a browser refuses
 * cross-site reads of the loopback daemon. Cross-origin access is opt-in via
 * an explicit allowlist and is echoed back only for an origin on that list.
 */
function corsHeaders(
  req: IncomingMessage,
  options: DashboardServerOptions,
): Record<string, string> {
  const allowed = options.allowedOrigins ?? [];
  if (allowed.length === 0) return {};
  const origin = req.headers.origin;
  if (typeof origin !== "string" || !allowed.includes(origin)) {
    return { vary: "origin" };
  }
  return {
    "access-control-allow-origin": origin,
    "access-control-allow-headers": "content-type, authorization, x-kos-token, x-kos-write",
    "access-control-allow-methods": "GET, POST, OPTIONS",
    vary: "origin",
  };
}
