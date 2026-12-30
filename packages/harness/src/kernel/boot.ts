import { findChrome } from "@kos/browser";
import { ScreenMemory } from "@kos/shared";
import { PressRoutes } from "../channels/presses.js";
import { DaemonStore } from "../daemons/store.js";
import { DaemonSupervisor, daemonCodeHash } from "../daemons/supervisor.js";
import { ToolRegistry } from "../agent/registry.js";
import type { CheckAsk } from "../systems/artifactcheck.js";
import { CronStore } from "../cron/store.js";
import {
  FactsStore,
  CohereEmbeddingProvider,
  HashingEmbeddingProvider,
  LlmSalienceConfirmer,
  MemoryRetriever,
  MemoryWriter,
  OpenAIEmbeddingProvider,
  EventLog,
  type EmbeddingProvider,
} from "../memory/index.js";
import { readFileSync } from "node:fs";

import { ScriptedLiveProvider, readScripts } from "../live/scripted.js";
import { createDefaultRouter } from "../models/router.js";
import { parseRates, RATES_KEY, SpendStore } from "../ops/spend.js";
import { BuildRegistry } from "../builds/registry.js";
import { PendingMessages } from "./pending.js";
import { SentMessages } from "./sent.js";
import { applyModelSettings, MODEL_SETTINGS_KEY, type ModelSettings, CUSTOM_ENDPOINT_KEY, parseCustomEndpoint } from "../models/settings.js";
import { SettingsStore } from "../store/settings.js";
import {
  ModuleLoader,
  toolRegistryContext,
  type KosModule,
  type ModuleServices,
} from "../modules/loader.js";
import { AuditLog } from "../ops/audit.js";
import { ApprovalQueue } from "../ops/approvals.js";
import { PersistentKillSwitch } from "../ops/killswitch.js";
import { HealthMonitor } from "../ops/health.js";
import { RunsLog } from "../ops/runs.js";
import { WorkQueue } from "../ops/queue.js";
import { WorkspaceBackup } from "../ops/backup.js";
import { SecretsRegistry } from "../secrets/secrets.js";
import { SkillPromoter } from "../skills/promote.js";
import { Workspace } from "../store/workspace.js";
import { InstanceConfig } from "../systems/config.js";
import { ProjectManifest } from "../systems/manifest.js";
import { Migrator } from "../systems/migrate.js";
import { PageStore } from "../systems/pages.js";
import { ArtifactNotes } from "../systems/artifactnotes.js";
import { AskTurns } from "../systems/artifactask.js";
import { createHttpModule } from "../tools/http.js";
import { createMcpModule, readMcpConfig, TOOL_OFF } from "../tools/mcp.js";
import { removeSharedCache } from "../tools/mcpfolder.js";
import { clearStrayServers, McpGate, tellServersWalled } from "../tools/mcpgate.js";
import { createGoogleProvider } from "../google/connection.js";
import { Connections, KEPT, serverName } from "../connections/manager.js";
import { ConnectionNews } from "../connections/news.js";
import { few, type KosNotice, notice, places } from "../ops/notice.js";
import { createMicrosoftProvider } from "../connections/microsoft.js";
import { createConnectionsModule } from "../connections/module.js";
import { createCalendar, ReminderNotSent } from "../calendar/index.js";
import { ownBrowserHere } from "../ops/browsersettings.js";
import { adoptFixes } from "./caretaker.js";
import { createModulesModule } from "../tools/modules.js";
import { createSecretsModule } from "../tools/secrets.js";
import { EventBus } from "../modules/events.js";
import { recoverCode } from "../modules/source.js";
import { MODULES_KEY, adoptUnpinned, enabledServers, parseModuleSettings, runnableModules } from "../modules/workspace.js";
import { BUILTIN_FEATURES } from "../modules/builtins.js";
import { lookAgain, readyJail } from "../sandbox/jail.js";
import { PermissionStore } from "../ops/permissions.js";
import { createDaemonsModule } from "../tools/daemons.js";
import { createSearchModule } from "../tools/search.js";
import { exportModule } from "../tools/export.js";
import { createPythonModule } from "../tools/python.js";
import { createShellModule } from "../tools/shell.js";
import { createTexModule } from "../tools/tex.js";
import { createRecallModule } from "../tools/recall.js";
import { ResultShelf } from "../context/shelf.js";
import { outlinerFor } from "../context/outliner.js";
import { join } from "node:path";
import { createSkillsModule } from "../tools/skills.js";
import { SKILLS_KEY, parseSkillSettings, withSkillPromoted } from "../skills/settings.js";
import { KeptSkills } from "../skills/kept.js";
import { runSandbox } from "../sandbox/runner.js";
import { migratePromoted } from "../skills/migrate.js";
import { answerCard } from "../tools/blobnotes.js";
import { createChatsModule } from "../tools/chats.js";
import { createMemoryModule } from "../tools/memory.js";
import { EXTRACTOR_KEY } from "../memory/extractor.js";
import { ensureDefaultDreamCron, ensureDefaultMemoryCron, ensureDefaultObserveCron } from "../memory/job.js";
import { ObservationStore } from "../memory/observations.js";
import { CallerStore } from "../memory/callers.js";
import { SecretUses } from "../ops/secretuses.js";
import { PageLog } from "../memory/pages.js";
import { upkeepWork } from "../memory/upkeep.js";
import { ReviewQueue } from "../memory/review.js";
import { agentConversationId, RoleStore } from "../agents/roles.js";
import { fileHomeOf } from "./home.js";
import { createAgentsModule } from "../tools/agents.js";
import { createDiscordModule } from "../tools/discord.js";
import { BEHAVIOUR_DEFAULTS } from "./behaviour.js";
import { SuggestionStore } from "../improve/store.js";
import { ensureDefaultImproveCron } from "../improve/job.js";
import { createImproveModule } from "../tools/improve.js";
import { createCronModule } from "../tools/cron.js";
import { filesModule } from "../tools/files.js";
import { createNotifyModule, noticeText, refusedSend, SurfaceDownError, type NotifyPayload } from "../tools/notify.js";
import { sqlModule } from "../tools/sql.js";
import { createBuildsModule } from "../tools/builds.js";
import { sitesModule } from "../tools/sites.js";
import { sitesBaseUrl } from "../sites/server.js";
import { createBrowserModule } from "../tools/browser.js";
import { systemsModule } from "../tools/systems.js";
import { tasksModule } from "../tools/tasks.js";
import { createStatusModule } from "../tools/status.js";
import { ensureProfile } from "./profile.js";
import { RETENTION_KEY, SessionStore, primarySessionId, type Retention } from "./session.js";
import { TurnMade } from "./turnmade.js";
import { grandfatherJobConsent } from "../ops/jobconsent.js";
import { withBeyondAuto } from "../risk/beyondauto.js";
import { scheduledJob } from "./caller.js";
import { ConversationStore } from "./conversations.js";
import { BUILD_SETTINGS_KEY, Kernel, orchestratorId, type KernelOptions } from "./kernel.js";
import { ORCHESTRATOR_BRIEF } from "./orchestration.js";

const DEFAULT_SYSTEM =
  "You are KOS, a personal assistant operating inside a sandboxed workspace. Use the available tools to help. A risky action is queued for the owner's approval: say the pending id and wait; when the decision arrives (as a System message), continue without repeating what was already done. For tasks: create_list once, then tasks.add/list/complete with the returned slug as instance.";

const PRESS_ROUTE_TTL_MS = 30 * 24 * 60 * 60 * 1000;

const SURFACE_THREADS_KEY = "surfaces.threaded";

/**
 * What the orchestrator is for. Deliberately about routing rather than any
 * particular kind of work: its job is to find where something belongs and set
 * it up, not to do the work itself.
 *
 * ORCHESTRATOR_SCOPE is the other half of this, and the half that holds. Told
 * only in prose to route, and handed the full toolkit, it built things inline
 * instead: a whole project would land in the Command thread, later work on it
 * had nowhere to go, and a page for one thing got written into whatever
 * project already existed. What it cannot reach, it has to delegate.
 */

const DEFAULT_BACKUP_CRON = "0 3 * * *";

/**
 * Pick the embedding provider from available secrets. Cohere is here so an
 * Anthropic-only .env still gets real semantic recall; the hashing provider is
 * a lexical last resort, not a semantic one, and callers say so.
 */
/**
 * The blob whose own thread is making a call: the call is in `agent:<name>`,
 * and a blob of that name is living. Told by the thread's id, not by its
 * having no project: a blob's chat in a project works for the project, and
 * is still not the blob's own thread once that project is deleted. A
 * removed blob's thread is nobody's, and a blob made later under its name
 * has a new id, so it reaches nothing the removed one made.
 */
export function callerBlobOf(conversationId: string | undefined, conversations: Pick<ConversationStore, "get">, roles: Pick<RoleStore, "identity">): { name: string; id: string } | undefined {
  const role = conversationId ? conversations.get(conversationId)?.role : undefined;
  if (!role || conversationId !== agentConversationId(role)) return undefined;
  const id = roles.identity(role);
  return id ? { name: role, id } : undefined;
}

const EMBED_DIMENSION = 256;

/**
 * The embedder the keys there are now pick, read again at each call: a key
 * from a vault KOS for Mac opens after boot is used at once. Vectors are
 * tagged with the embedder that made them, so a switch never mixes two.
 */
function liveEmbedder(secrets: SecretsRegistry): EmbeddingProvider {
  let current: { key: string; provider: EmbeddingProvider } | undefined;
  const now = (): EmbeddingProvider => {
    const key = `${secrets.get("openai") ?? ""}\n${secrets.get("cohere") ?? ""}`;
    if (current?.key !== key) current = { key, provider: pickEmbedder(secrets) };
    return current.provider;
  };
  return {
    get name() {
      return now().name;
    },
    dimension: EMBED_DIMENSION,
    embed: (texts, mode) => now().embed(texts, mode),
  };
}


function pickEmbedder(secrets: SecretsRegistry): EmbeddingProvider {
  const openai = secrets.get("openai");
  if (openai) {
    return new OpenAIEmbeddingProvider({
      apiKey: openai,
      model: "text-embedding-3-small",
      dimension: EMBED_DIMENSION,
    });
  }
  const cohere = secrets.get("cohere");
  if (cohere) {
    return new CohereEmbeddingProvider({
      apiKey: cohere,
      model: "embed-english-v3.0",
      dimension: EMBED_DIMENSION,
    });
  }
  return new HashingEmbeddingProvider(EMBED_DIMENSION);
}

function ensureDefaultBackupCron(crons: CronStore): void {
  const existing = crons.list().find((j) => j.name === "kos.backup");
  if (existing) return;
  crons.create({
    name: "kos.backup",
    schedule: DEFAULT_BACKUP_CRON,
    type: "actions",
    actions: [],
    enabled: true,
  });
}

/**
 * Composition: every store, module and service the kernel is made of,
 * wired and handed to its constructor. The kernel is what it does; this is
 * what it is made of. Boot had grown to a third of the kernel file and had
 * nothing to do with handling a turn.
 */

export async function bootKernel(options: KernelOptions): Promise<Kernel> {
  // Modules are constructed before the kernel exists, and one of them needs
  // to call back into it; this closes that loop without a partial `this`.
  // eslint-disable-next-line prefer-const
  let kernelRef: Kernel | undefined;
  const workspace = Workspace.open(options.rootDir);
  const secrets = options.secrets ?? SecretsRegistry.fromEnv();
  // Whatever path a secret's value takes into a row, it is masked before SQLite keeps it.
  workspace.scrubWrites((text) => secrets.scrubStored(text));
  const profile = ensureProfile(workspace, options.profileOverrides);
  const registry = new ToolRegistry();

  const manifest = new ProjectManifest(workspace.db);
  const migrator = new Migrator(workspace.db, manifest);
  const config = new InstanceConfig(workspace.db);
  const pages = new PageStore(workspace.db, workspace, manifest);
  const notes = new ArtifactNotes(workspace.db);
  const askTurns = new AskTurns();
  const crons = new CronStore(workspace.db);
  const audit = new AuditLog(workspace.db, secrets);
  const runs = new RunsLog(workspace.db);
  // Before the tools say what holds a command here.
  await readyJail();
  const health = new HealthMonitor(workspace.db);
  const approvals = new ApprovalQueue(workspace.db, secrets);
  // Where a button press goes. A row, because the message it is on outlives
  // the process that sent it.
  const presses = new PressRoutes(workspace.db);
  // A button on a month-old message is not something anyone is about to
  // press, and the table only ever grows otherwise. Swept once at boot
  // rather than on a schedule of its own.
  presses.prune(PRESS_ROUTE_TTL_MS);

  const daemons = new DaemonStore(workspace.db);
  const permissions = new PermissionStore(workspace.db, Date.now, (tool) => registry.whatIs(tool));
  // Rules an older build kept that no call can match: cleared or respelled, on the record.
  permissions.migrateScopes(audit);
  const settings = new SettingsStore(workspace.db);
  /*
   * The owner's connected accounts (connections/), each with a server of its
   * own once its provider's app registration is in the open vault and it is
   * signed in. An older KOS's single Google sign-in becomes the first account.
   */
  const connections = new Connections({
    providers: { google: createGoogleProvider({ secrets }), microsoft: createMicrosoftProvider({ secrets }) },
    ...(options.connections ?? {}),
  });
  const migrated = connections.migrate();
  if (migrated) console.log(`connections: the Google sign-in (${migrated.account.address}) is account ${migrated.account.id} now`);
  /*
   * Servers from mcp.json, the owner's accounts, and the workspace's own
   * modules the owner has switched on, each run from its folder in the
   * jail. A module or an account sharing a name with an mcp.json server
   * loses: the owner's file wins.
   */
  const gate = new McpGate({
    workspaceRoot: workspace.root,
    approvals,
    secrets,
    ownerId: profile.ownerId,
    reload: () => void mcp.reload().catch((err: unknown) => console.error(`[mcp] ${err instanceof Error ? err.message : String(err)}`)),
    report: (message) => console.warn(`[mcp] ${message}`),
  });
  const cacheGone = removeSharedCache().then(
    () => true,
    (err: unknown) => console.warn(`[mcp] the servers' old caches are not all removed: ${err instanceof Error ? err.message : String(err)}`),
  );
  clearStrayServers(workspace.root);
  const modulesAgain = lookAgain(() => void mcp.reload().catch((err: unknown) => console.error(`[mcp] ${err instanceof Error ? err.message : String(err)}`)));
  const mcp = createMcpModule({
    workspaceRoot: workspace.root,
    secrets,
    gate,
    // An Always for a tool goes as the owner turns it off: turned to Asks later, it asks.
    turnedOff: (tools) => permissions.forgetTools(tools),
    config: () => {
      // Only as the owner approved each: a command may write the file, and what it names starts with KOS.
      const servers = gate.sift(readMcpConfig(workspace.root).servers);
      for (const [name, server] of Object.entries(connections.servers())) if (!(name in servers)) servers[name] = { ...server, module: true };
      const instancesOf = (module: string): string[] => manifest.listByModule(module).map((p) => p.slug);
      // A module changed since the owner switched it on waits for them to switch it on again.
      const changed = (name: string): void => console.warn(`modules: ${name} changed since it was switched on; it stays off until the owner switches it on again`);
      for (const [name, server] of Object.entries(enabledServers(workspace, parseModuleSettings(settings.get(MODULES_KEY)), { instancesOf, onChanged: changed, onUnsure: modulesAgain }))) {
        if (!(name in servers)) servers[name] = { ...server, module: true };
      }
      return { servers };
    },
  });
  registry.offBy((name) => (mcp.off(name) ? TOOL_OFF : undefined));
  // A sign-in, a switch or a removal brings the live set in line, as an edit of mcp.json does.
  connections.onChange(() => mcp.reload().catch((err: unknown) => console.error(`[connections] ${err instanceof Error ? err.message : String(err)}`)));
  const supervisor = new DaemonSupervisor({
    workspaceRoot: workspace.root,
    // Read before every start, so a restart due after a stop or a removal leaves it down.
    current: (id) => daemons.get(id),
    // A daemon that has given up is news: it was running unattended, and
    // nobody is looking at a log they do not know to open.
    onCrash: (_daemon, said) => kernelRef?.caretaker.tell(said),
  });
  const connectionNews = new ConnectionNews({
    accounts: () => connections.list(),
    provider: (id) => connections.providerOf(connections.resolve(id)).name,
    tell: (said, how) => kernelRef?.caretaker.tell(said, how),
    kept: { read: () => settings.get(CONNECTIONS_STOPPED_KEY), write: (stopped) => settings.set(CONNECTIONS_STOPPED_KEY, stopped) },
  });
  const adopted = adoptPinsOnce(workspace, settings, daemons, audit);
  const spend = new SpendStore(workspace.db);
  const pending = new PendingMessages(workspace.db);
  const sent = new SentMessages(workspace.db, { scrub: (text) => secrets.scrub(text), ...(options.messageKeyPath ? { keyPath: options.messageKeyPath } : {}) });
  const builds = new BuildRegistry(
    () => (kernelRef?.behaviour().stallMinutes ?? 3) * 60_000,
    (text) => secrets.scrub(text),
  );
  const killSwitch = new PersistentKillSwitch(workspace.db);
  const queue = new WorkQueue();
  const backup = new WorkspaceBackup(workspace.root, undefined, workspace.db);
  try {
    await backup.ensureRepo();
  } catch (err) {
    console.warn(`[backup] could not make the backup repo: ${err instanceof Error ? err.message : String(err)}`);
  }
  try {
    recoverCode(workspace);
  } catch (err) {
    console.warn(`modules: what an update left half done stays: ${err instanceof Error ? err.message : String(err)}`);
  }
  const promoter = new SkillPromoter({
    workspaceRoot: workspace.root,
    backup,
    ...(options.skillJail ? { runSandbox: (o) => runSandbox({ ...o, jail: options.skillJail! }) } : {}),
  });
  const skills = new KeptSkills(workspace, {
    promoter,
    // Read on every call, so a toggle in Settings takes effect at once.
    disabled: () => parseSkillSettings(settings.get(SKILLS_KEY)).disabled,
    promoted: () => parseSkillSettings(settings.get(SKILLS_KEY)).promoted,
    markPromoted: (name, hash) => settings.set(SKILLS_KEY, withSkillPromoted(parseSkillSettings(settings.get(SKILLS_KEY)), name, hash)),
    ...(options.skillJail ? { jail: options.skillJail } : {}),
  });
  const sessions = new SessionStore(workspace.db);
  const conversations = new ConversationStore(workspace.db);
  // Repairs have a project of their own; fix chats from before it have to
  // be found there too, not among the owner's chats.
  adoptFixes(manifest, conversations, profile.ownerId);
  const facts = new FactsStore(workspace.db);
  const review = new ReviewQueue(workspace.db);
  const roles = new RoleStore(workspace);
  for (const name of roles.reconcile()) console.log(`[blobs] ${name}: its file went while KOS was away, so its id is retired; a blob made under the name is a new one`);
  const suggestions = new SuggestionStore(workspace.db);
  // Told once the old caches are gone, with where the data in them went; else at a later start.
  void cacheGone.then((gone) => gone && tellServersWalled(workspace.root, settings, suggestions)).catch((err: unknown) => console.warn(`[mcp] what changed for the servers was not told: ${err instanceof Error ? err.message : String(err)}`));
  const observations = new ObservationStore(workspace.db);
  const callers = new CallerStore(workspace.db);
  const secretUses = new SecretUses(workspace.db);
  const pageLog = new PageLog(workspace.db);
  const threads = { sessions, conversations, observations, busy: () => kernelRef?.chatsAtWork() ?? [] };
  // One watermark for both readers: the fixed extractor and the memory job.
  const watermark = {
    get: () => settings.get<{ lastEventId?: number }>(EXTRACTOR_KEY)?.lastEventId ?? 0,
    set: (lastEventId: number) => settings.set(EXTRACTOR_KEY, { lastEventId }),
  };
  const embedder = liveEmbedder(secrets);
  const events = new EventLog(workspace.db, embedder.dimension, Date.now, () => embedder.name);
  const memoryRetriever = new MemoryRetriever(facts, events, embedder);

  const turnMade = new TurnMade();
  const services: ModuleServices = {
    workspace,
    db: workspace.db,
    secrets,
    manifest,
    migrator,
    pages,
    notes,
    askTurns,
    // Only where there is a Chrome to render in; without one the tool says so.
    ...(findChrome(undefined) ? { checkArtifact: (id: string, ask?: CheckAsk) => (kernelRef ? kernelRef.checker.tool(id, ask) : Promise.reject(new Error("KOS is still starting"))) } : {}),
    crons,
    // Which project is asking, for a tool whose reach depends on it: the sql
    // tool opens KOS's own tables to Maintenance and to nobody else.
    callerProject: () => {
      const id = kernelRef?.callerConversationId;
      return (id && conversations.get(id)?.projectSlug) || undefined;
    },
    callerBlob: () => callerBlobOf(kernelRef?.callerConversationId, conversations, roles),
    callerHome: () => {
      const id = kernelRef?.callerConversationId;
      const conversation = id ? conversations.get(id) : undefined;
      return fileHomeOf(conversation, conversation?.role ? roles.get(conversation.role)?.folder : undefined);
    },
    callerConversation: () => kernelRef?.callerConversationId ?? undefined,
    projectOf: (id) => conversations.get(id)?.projectSlug ?? undefined,
    turnMade,
    // One memory of what each chat was last shown, for every screen surface.
    screens: new ScreenMemory(),
    // Always wired. Without a channel this used to be absent, so `notify`
    // threw and every unattended job that ended in "tell me" lost its
    // message. The fallback puts it where the owner already looks.
    notify: async (sent: NotifyPayload): Promise<string | undefined> => {
      // A blob speaking is tagged as itself wherever the message lands;
      // the tool does not know who called it, and the kernel does.
      const from = kernelRef?.senderFor(kernelRef.callerConversationId);
      const payload: NotifyPayload = { ...sent, ...(from ? { from } : {}) };
      /*
       * A turn that is answering a press has somewhere better to send than
       * the owner's inbox: back into the interaction the press opened.
       *
       * It is not a preference. A surface can make an interaction response
       * private and cannot make an ordinary message private at all, so a
       * card sent any other way during a press is a public card in answer
       * to a private button.
       */
      const open =
        payload.target.kind === "owner" && !payload.target.surface
          ? kernelRef?.replySurfaceFor(kernelRef.callerConversationId)
          : undefined;
      if (open) {
        await open({
          text: payload.text,
          ...(payload.card ? { card: payload.card } : {}),
          ...(payload.buttons ? { buttons: payload.buttons } : {}),
          ...(payload.noPreviews ? { noPreviews: true } : {}),
          ...(from ? { from } : {}),
        });
        return "Sent as a reply to the press.";
      }

      const { surface, kind } = payload.target;
      // The owner's devices hear of a message meant for them wherever it lands, unless it asked for one surface or for quiet.
      if (kind === "owner" && !surface && !payload.silent) {
        options.onOwnerNotice?.({ text: noticeText({ text: payload.text, target: payload.target, ...(payload.card ? { card: payload.card } : {}) }), kind: "notice", ...(from ? { from: from.name } : {}), ...(payload.place ? { place: payload.place } : {}), ...(payload.noPreviews ? { outside: true } : {}) });
      }
      if (options.notify) {
        try {
          const posted = await options.notify(payload);
          // The id of what landed in a channel, for a reaction or a count later.
          if (posted?.id) return `Posted as message ${posted.id}; discord.react and discord.reactions take that id.`;
          return posted?.delivered;
        } catch (err) {
          /*
           * The owner's surface is wired but not connected at this moment:
           * Discord still logging in, or dropped by the gateway. A message
           * for the owner goes where they also look, the dashboard, and the
           * reply says so, which is not an error and not "sent" either. A
           * message for a channel or another person has no such place.
           */
          if (!(err instanceof SurfaceDownError) || kind !== "owner") throw err;
          kernelRef?.caretaker.keep(noticeText(payload));
          return `${err.surface} is not connected right now, so this was left in the primary chat on the dashboard instead.`;
        }
      }
      /*
       * No channel is wired, so the dashboard is where the owner already
       * looks and a notice there is better than losing the message.
       *
       * Only for a message that did not ask for anywhere in particular. A
       * request to reach Telegram, or a specific channel, cannot be honoured
       * by writing a line on the dashboard, and answering "sent" to it is
       * how an agent comes to believe it has told someone something.
       */
      if (surface || kind !== "owner") {
        throw new Error(
          `no ${surface ?? "messaging"} surface is connected here, so that message has nowhere to go.`,
        );
      }
      kernelRef?.caretaker.keep(noticeText(payload));
    },
    tellOwner: (said) => kernelRef?.caretaker.tell(said),
  };

  /*
   * The calendar, over KOS's own events, the owner's accounts' calendars
   * (each read through its own server, outside any turn), schedules and
   * tasks. A clash with a project's tables leaves it off and says why; the
   * rest of KOS starts as before.
   */
  let calendarParts: ReturnType<typeof createCalendar> | undefined;
  try {
    calendarParts = createCalendar({
      db: workspace.db,
      settings,
      timezone: () => kernelRef?.profile.timezone ?? profile.timezone,
      accounts: {
        // Read only while an account is connected and on, with its calendar switched on.
        live: () => connections.live("calendar"),
        legacy: () => connections.registry().legacy,
        kept: () => connections.cacheable(),
        connected: (id) => mcp.status()[serverName(id)]?.connected === true,
        call: (id, tool, args) => mcp.call(serverName(id), tool, args),
        signedOut: (id, text) => {
          const account = connections.registry().accounts.find((a) => a.id === id);
          return account ? connections.providerOf(account).signedOut(text) : false;
        },
        lapsed: (id, lapsed) => connections.lapse(id, lapsed, "calendar"),
      },
      jobs: () => crons.list(),
      upcoming: (id, count) => kernelRef?.cronNextRuns(id, count) ?? [],
      tally: (from, to, without) => runs.tally("cron", from, to, without),
      withStatus: (from, to, statuses, limit, without) => runs.withStatus("cron", from, to, statuses, limit, without),
      inWindows: (windows, limit) => runs.inWindows("cron", windows, limit),
      run: (id) => runs.get(id),
      recentRuns: (jobId, limit) => runs.finishedFor("cron", String(jobId), limit),
      taskLists: () => manifest.list().filter((p) => p.module === "tasks").map((p) => ({ slug: p.slug, name: p.name })),
      tableTrust: (table) => (kernelRef?.tableFromOutside(table) ?? true ? "external" : "owner"),
      touchList: (slug) => manifest.touchProject(slug),
      /*
       * A notice to the owner's own DM, sent from here so that a surface that
       * is down is heard of. Never through services.notify,
       * which answers into whatever press or turn is calling; a reminder
       * fires on a timer beside them. With no channel at all it is left on the
       * dashboard without outside text; with one that is down it is tried
       * again.
       */
      send: async (post, again) => {
        if (!kernelRef) throw new ReminderNotSent("KOS is still starting");
        // The owner's devices are told once, however often the post is tried.
        if (!again) options.onOwnerNotice?.({ text: post.kept.title, kind: "reminder", ...(post.kept.open ? { open: post.kept.open.route } : {}), ...(post.external ? { outside: true } : {}) });
        if (!options.notify) return kernelRef.caretaker.record(post.kept);
        try {
          await options.notify({ ...kernelRef.caretaker.message(post.said), target: { kind: "owner" } });
        } catch (err) {
          if (err instanceof SurfaceDownError || refusedSend(err)) throw new ReminderNotSent(err.message);
          // It may have gone out, or in part, so it is not sent again: left in the main chat too.
          kernelRef.caretaker.record(post.kept);
          throw err;
        }
      },
      // Nothing is due to anyone until KOS is up: a reminder first tried then would tell no device.
      halted: () => killSwitch.halted || !kernelRef,
      report: (message) => console.warn(`[calendar] ${message}`),
    });
  } catch (err) {
    console.error(`[calendar] off: ${err instanceof Error ? err.message : String(err)}`);
  }

  const modules: KosModule[] = [
    filesModule,
    sqlModule,
    // KOS's own server, when it lives in one: its channels and who sees them.
    ...(options.discord ? [createDiscordModule(options.discord)] : []),
    createNotifyModule({
      // A press is a message, so it needs somewhere to be a message in. The
      // caller may name a conversation; otherwise it lands back in the one
      // that put the button there.
      routePress: (button, replyTo) =>
        presses.register({
          conversationId:
            replyTo ??
            kernelRef?.callerConversationId ??
            primarySessionId(profile.ownerId),
          buttonId: button.id,
          label: button.label,
          // What the button opens and who may read the answer are part of
          // the button, and the surface hands back neither on a press.
          ...(button.modal ? { modal: button.modal } : {}),
          ...(button.ephemeral ? { ephemeral: true } : {}),
        }),
      projectOf: (conversationId) => conversations.get(conversationId)?.projectSlug ?? undefined,
      // A channel only the owner reads, as the server says; a schedule's post there asks unless the owner let schedules post unasked.
      ownerAlone: (target) =>
        target.kind === "channel" &&
        (target.surface === undefined || target.surface === "discord") &&
        target.id !== undefined &&
        options.discord?.ownerAlone?.(target.id) === true &&
        (scheduledJob() === undefined || kernelRef?.behaviour().jobsPostUnasked !== false),
      // A job's fixed post, read from the job as stored when the run sends it.
      jobPosts: {
        destination: (id) => kernelRef?.jobPosts.destination(id),
        fill: async (id, to) => {
          if (!kernelRef) throw new Error("KOS is still starting");
          return kernelRef.jobPosts.fill(id, to);
        },
        heldRow: (id, row) => kernelRef?.jobPosts.heldRow(id, row) ?? "KOS is still starting",
        trustedRow: (id, row) => kernelRef?.jobPosts.trustedRow(id, row) ?? false,
        postedTrusted: (id, row, why, to) => kernelRef?.jobPosts.postedTrusted(id, row, why, to),
        vouch: (id, row) => kernelRef?.jobPosts.vouch(id, row),
      },
    }),
    createCronModule({
      // The same path the schedule uses, so a job tried by hand is a job
      // tried the way it will actually run.
      fire: async (id) => {
        const result = await kernelRef!.fireCron(id);
        return { ok: result.ok, ...(result.error ? { error: result.error } : {}) };
      },
      projectOf: (conversationId) => kernelRef!.conversations.get(conversationId)?.projectSlug ?? null,
      postDeps: () => kernelRef!.jobPostDeps,
      skills: () => skills,
      homeOf: (job) => (job.agent ? (roles.get(job.agent)?.project ?? null) : job.projectSlug),
      scrub: (text) => secrets.scrub(text),
    }),
    createHttpModule({
      // Passed through as given: the host supplies a function that reads
      // the environment, so saving in Settings takes effect on the next
      // call rather than the next restart.
      allowedHosts: options.allowedHosts ?? [],
      ...(options.ownHosts ? { ownHosts: options.ownHosts } : {}),
      // The owner's own network, place by place, read at each call so a change in .env needs no restart.
      lan: () => process.env.KOS_FETCH_LAN,
    }),
    createSearchModule({ events, embedder, outside: () => kernelRef?.outsideFiles() ?? [] }),
    createShellModule(),
    createPythonModule(),
    createTexModule(),
    createRecallModule(
      () => (kernelRef?.behaviour().smartContext ? shelf : undefined),
      () => {
        const id = kernelRef?.callerConversationId;
        const slug = id ? conversations.get(id)?.projectSlug : undefined;
        return { ...(id ? { conversationId: id } : {}), ...(slug ? { projectSlug: slug } : {}) };
      },
    ),
    createModulesModule({
      enabled: () => runnableModules(workspace, parseModuleSettings(settings.get(MODULES_KEY))),
      status: () => mcp.status(),
    }),
    // Tools from the owner's MCP servers, as any other module's tools.
    mcp,
    createDaemonsModule({
      store: daemons,
      supervisor,
      workspaceRoot: workspace.root,
      // On the sites server's origin, apart from the dashboard's: none while it is not running.
      urlFor: (daemon) => {
        const base = sitesBaseUrl();
        return daemon.port === null || !base ? null : `${base}/apps/${daemon.project}/${daemon.name}/`;
      },
    }),
    systemsModule,
    sitesModule,
    // The browser: a visit, or a run of gestures, in one call, on the caller's own tab.
    createBrowserModule({
      tab: (opening) => (kernelRef ? kernelRef.browserTab(opening) : Promise.reject(new Error("not booted"))),
      tabs: () => kernelRef?.browserTabs() ?? [],
      mine: () => kernelRef?.browserTabsOfCaller() ?? [],
      where: () => kernelRef?.browserWhere() ?? "KOS's own browser",
      ...(options.ownHosts ? { ownHosts: options.ownHosts } : {}),
      ownBrowser: () => ownBrowserHere(settings, options.chrome?.exists),
      grant: (grant) => {
        if (!kernelRef) throw new Error("not booted");
        return kernelRef.giveBrowseGrant(grant);
      },
      unnamed: (sites) => kernelRef?.unnamedHosts(sites) ?? [...sites],
      exposing: (texts) => kernelRef?.exposing(texts) ?? { exposes: [], chosenAfter: false },
      useTab: (tab) => (kernelRef ? kernelRef.useBrowserTab(tab) : Promise.reject(new Error("not booted"))),
      newTab: () => (kernelRef ? kernelRef.newBrowserTab() : Promise.reject(new Error("not booted"))),
      watch: (input) => (kernelRef ? kernelRef.watchPage(input) : Promise.reject(new Error("not booted"))),
    }),
    // The owner's secrets: listed by handle, filled into KOS's own browser or the owner's Chrome, never seen.
    createSecretsModule({
      vault: () => secrets.attached(),
      uses: secretUses,
      browser: {
        unready: () => (kernelRef ? kernelRef.secretFillUnready() : "KOS is still starting"),
        where: () => kernelRef?.secretPlace() ?? { surface: "kos-browser" },
        url: () => kernelRef?.browserUrl(),
        spots: (refs) => (kernelRef ? kernelRef.secretSpots(refs) : Promise.reject(new Error("not booted"))),
        fill: (fills, then) => (kernelRef ? kernelRef.fillSecretsHere(fills, then) : Promise.reject(new Error("not booted"))),
      },
      onDecided: (listener) => approvals.onDecided(listener),
      tellOwner: (said) => services.tellOwner?.(said),
      codes: secrets.codes,
    }),
    createBuildsModule({
      approvals,
      registry: builds,
      userId: profile.ownerId,
      currentConversationId: () => kernelRef?.callerConversationId,
      // A build runs for minutes inside one tool call. Its narration goes
      // out on the reasoning stream, which is already where a reader looks
      // to see what is happening rather than whether it has hung.
      onEvent: (event) => {
        const conversationId = kernelRef?.callerConversationId;
        if (!conversationId) return;
        kernelRef?.progress.emit({
          kind: "delta",
          conversationId,
          of: "reasoning",
          text: `${event.text}\n`,
        });
      },
      model: () => settings.get<{ buildModel?: string }>(BUILD_SETTINGS_KEY)?.buildModel,
      /*
       * A build usually runs from an approval, which is outside any turn, so
       * nothing had opened a live turn for it. Its progress arrived for a
       * conversation the reader's view had no live entry for, and no
       * turn-end ever came, so the chat sat on a thinking indicator that
       * would not clear. Framing it makes the chat show the build working
       * and then stop.
       */
      // A build outlives the turn that started it, so its ending is news
      // rather than part of the conversation: shown where a command's
      // answer is shown, and told to the owner wherever they are.
      onFinished: ({ note, said }, conversationId) => {
        if (conversationId) {
          kernelRef?.progress.emit({
            kind: "note",
            conversationId,
            text: note,
          });
        }
        kernelRef?.caretaker.tell(said);
      },
      frame: (phase) => {
        const conversationId = kernelRef?.callerConversationId;
        if (!conversationId) return;
        kernelRef?.progress.emit({
          kind: phase === "start" ? "turn-start" : "turn-end",
          conversationId,
        });
      },
    }),
    tasksModule,
    ...(calendarParts ? [calendarParts.module] : []),
    // The owner's accounts as KOS's own read tools, over each account's server.
    createConnectionsModule({ connections, call: (server, tool, args) => mcp.call(server, tool, args), status: () => mcp.status(), up: (server) => mcp.up(server) }),
    exportModule,
    // KOS's own health in counts and names, for chats that cannot read its tables.
    createStatusModule({
      runs,
      approvals,
      spend,
      rates: () => parseRates(settings.get(RATES_KEY)),
      jobName: (id) => crons.get(id)?.name,
    }),
    createSkillsModule(skills.rules),
    createImproveModule({ suggestions }),
    createMemoryModule({
      facts,
      events,
      embedder,
      ownerId: profile.ownerId,
      // The project the writing conversation belongs to, so a claim made
      // inside a project chat lands in that project's scope by default.
      currentProject: () => {
        const id = kernelRef?.callerConversationId;
        return id ? (conversations.get(id)?.projectSlug ?? undefined) : undefined;
      },
      // A blob with memory of its own writes there by default.
      currentScope: () => {
        const id = kernelRef?.callerConversationId;
        return id ? kernelRef?.roleScope(conversations.get(id)) : undefined;
      },
      review,
      decideAbove: () => kernelRef?.behaviour().memoryDecideAbove ?? BEHAVIOUR_DEFAULTS.memoryDecideAbove,
      pages: pageLog,
      threads,
      look: () => kernelRef?.lookOfRun(),
      watermark,
      // Attributed to the conversation that wrote it, so the owner can see
      // which agent believed what.
      currentSource: () => kernelRef?.callerConversationId ?? "agent",
      ownerTurn: () => kernelRef?.ownerTurn(),
    }),
    createChatsModule({
      conversations,
      sessions,
      ownerId: profile.ownerId,
      standing: () => kernelRef!.standing,
      // Bound late: the kernel does not exist yet while modules are built.
      dispatch: (id, text, wait) => kernelRef!.dispatchTo(id, text, undefined, undefined, wait),
      currentConversationId: () => kernelRef?.callerConversationId,
      // Which project the caller belongs to, so a project orchestrator sees
      // its own project and nothing else.
      scope: () => {
        const id = kernelRef?.callerConversationId;
        return (id && conversations.get(id)?.projectSlug) || undefined;
      },
      // Handed over only while the owner waits on the caller; the answer lands in the chat that asked (Kernel.handOver).
      ownerWaiting: () => kernelRef?.ownerWaiting() ?? false,
      heard: (then) => kernelRef!.onOwnerWords(then),
      handOver: (to, text, asker, running) => kernelRef!.handOver(to, text, asker, running ? { dispatch: () => running } : {}),
      followUp: (to, ended, asker) => kernelRef!.followUp(to, ended, asker),
      // The roster of a fan-out, shown in the chat that asked while it waits.
      onCongregation: (from, members) => {
        kernelRef?.progress.emit({ kind: "congregation", conversationId: from, members });
      },
      // A member is an agent's turn, so it gets the time an agent gets.
      congregationTimeoutMs: () => (kernelRef?.behaviour().agentMinutes ?? 15) * 60_000,
      // KOS at the root stands up a project and its orchestrator with this.
      standUpProject: (input) => kernelRef!.standUpProject(input),
      // From whichever chat is calling, by the agent; the owner's own hand-offs come through the API.
      handoff: (input) => {
        const from = kernelRef?.callerConversationId;
        return kernelRef!.handoff({ ...input, ...(from ? { from } : {}), by: "agent" });
      },
      // It should not offer you its own thread as somewhere to put work.
      hide: [orchestratorId(profile.ownerId)],
    }),
    createAgentsModule({
      roles,
      ownerId: profile.ownerId,
      scope: () => {
        const id = kernelRef?.callerConversationId;
        return (id && conversations.get(id)?.projectSlug) || undefined;
      },
      currentConversationId: () => kernelRef?.callerConversationId,
      ensureAgent: (name) => kernelRef!.ensureAgentConversation(name),
      spawnAgent: (name, projectSlug) => kernelRef!.spawnAgent(name, projectSlug),
      bindSchedule: (name, role) => {
        const job = kernelRef!.bindAgentSchedule(name, role);
        return job ? { id: job.id, schedule: job.schedule } : undefined;
      },
      timezone: () => kernelRef!.profile.timezone,
      jobOf: (name) => kernelRef!.agentJob(name),
      setJobEnabled: (name, enabled) => kernelRef!.setAgentJobEnabled(name, enabled),
      dispatch: (id, text, wait) => kernelRef!.dispatchTo(id, text, undefined, undefined, wait),
      ownerWaiting: () => kernelRef?.ownerWaiting() ?? false,
      // The blob's answer lands as its card in the chat that asked, as every handed-over answer lands.
      handOver: (to, text, asker, task) => kernelRef!.handOver(to, text, asker, { card: (outcome) => answerCard(to.title, to.id, task, outcome) }),
      followUp: (to, ended, asker, task) => kernelRef!.followUp(to, ended, asker, { card: (outcome) => answerCard(to.title, to.id, task, outcome) }),
      // The card quotes the blob's reply, so a secret in it is scrubbed before it is kept.
      note: (id, text) => kernelRef?.noteIn(id, kernelRef.secrets.scrub(text)),
    }),
    ...(options.extraModules ?? []),
  ];
  const bus = new EventBus((message) => console.error(`[events] ${message}`));
  killSwitch.onChange((halted) => bus.emit({ kind: "halt:changed", halted }));
  const loader = new ModuleLoader(toolRegistryContext(registry, services, bus));
  const features = [...BUILTIN_FEATURES, ...(options.features ?? [])];
  const switchable = new Set(features.map((f) => f.name));
  const loadReport = await loader.load(modules, { skip: parseModuleSettings(settings.get(MODULES_KEY)).disabledBuiltins.filter((name) => switchable.has(name)) });
  // Jobs that ran before a job's consent was kept keep what the owner approved for their runs, once, judged by today's rules.
  grandfatherJobConsent(workspace.db, permissions, settings, audit, (tool, args) => withBeyondAuto(registry.classify(tool, args), tool, args), profile.ownerId);

  // A blob's job was named agent:<name> when blobs were agents, then
  // blob:<name>; it is blob.<name> now, as KOS's own jobs are kos.<name>.
  // The name is what the Schedule page shows, so the old ones take the new.
  for (const job of crons.list()) {
    if (!job.agent) continue;
    const old = /^(agent|blob):(.+)$/.exec(job.name);
    if (old?.[2]) crons.rename(job.id, `blob.${old[2]}`);
  }
  ensureDefaultBackupCron(crons);
  ensureDefaultMemoryCron(crons);
  ensureDefaultDreamCron(crons);
  ensureDefaultObserveCron(crons);
  ensureDefaultImproveCron(crons);

  // The pre-existing primary session becomes the first conversation, so an
  // upgraded workspace keeps its transcript instead of orphaning it.
  const primaryId = primarySessionId(profile.ownerId);
  if (!conversations.get(primaryId)) {
    conversations.create({
      id: primaryId,
      userId: profile.ownerId,
      title: "Main",
    });
  }

  // The orchestrator is a real conversation so it remembers what it has set
  // up and why, rather than re-deriving it from scratch every invocation.
  const orchestrator = orchestratorId(profile.ownerId);
  const existing = conversations.get(orchestrator);
  if (!existing) {
    conversations.create({
      id: orchestrator,
      userId: profile.ownerId,
      title: "KOS",
      brief: ORCHESTRATOR_BRIEF,
    });
  } else if (existing.brief !== ORCHESTRATOR_BRIEF) {
    // The brief is KOS's identity; keep it current across restarts.
    conversations.setBrief(orchestrator, ORCHESTRATOR_BRIEF);
  }

  // Retention the owner set, applied before any turn reads history, so a
  // restart does not quietly go back to the defaults.
  /*
   * Retire pointers set before surfaces had threads of their own.
   *
   * conversationFor reads the pointer first, so one set under the old rules
   * -- where the default was "whatever was touched last" -- goes on winning
   * over the surface's own stream forever. A workspace that had ever
   * received a message on a surface would never see the new home at all.
   * Done once and remembered, so a deliberate /switch made afterwards is
   * left alone.
   */
  if (!settings.get<boolean>(SURFACE_THREADS_KEY)) {
    const dropped = conversations.clearActive();
    settings.set(SURFACE_THREADS_KEY, true);
    if (dropped > 0) {
      console.log(
        `[kos] surfaces now have their own threads; ${dropped} old pointer${
          dropped === 1 ? "" : "s"
        } retired`,
      );
    }
  }

  const retention = settings.get<Partial<Retention>>(RETENTION_KEY);
  if (retention) sessions.configure(retention);
  /*
   * Trimming was silent: a conversation lost its early turns and the only
   * sign was the agent no longer knowing something it had been told. Said
   * where a command's answer is said, which is a note beside the thread
   * rather than a message in it.
   */
  sessions.watch((dropped, kept) => {
    const id = kernelRef?.callerConversationId;
    if (!id) return;
    kernelRef?.progress.emit({
      kind: "note",
      conversationId: id,
      text: `Trimmed ${dropped} older exchange${dropped === 1 ? "" : "s"} from this chat to stay inside the history budget. ${kept} kept. /compact turns the old ones into a summary instead, and Settings can raise the budget or turn trimming off.`,
    });
  });
  const custom = parseCustomEndpoint(settings.get(CUSTOM_ENDPOINT_KEY));
  const router = options.inference
    ? undefined
    : createDefaultRouter(secrets, undefined, custom ? { customBaseUrl: custom.baseUrl } : {});
  // A scripted live provider, for the bench and the demo: it replays a file and runs no model (live/scripted.ts).
  const liveScript = process.env["KOS_LIVE_SCRIPT"]?.trim();
  if (router && liveScript) {
    // Said loudly: with it set, a live route can be pointed at a script that acts with no model reading the screen.
    console.warn(`[live] KOS_LIVE_SCRIPT is set: the provider "scripted" replays ${liveScript} and runs no model. For the bench and the demo only.`);
    router.addLiveProvider(new ScriptedLiveProvider(readScripts(JSON.parse(readFileSync(liveScript, "utf8"))), { latencyMs: Number(process.env["KOS_LIVE_SCRIPT_LATENCY_MS"]) || 0 }));
  }
  // Saved model choices are applied before anything runs, so the first turn
  // after a restart uses what the owner picked rather than the default.
  if (router) {
    for (const warning of applyModelSettings(router, settings.get<ModelSettings>(MODEL_SETTINGS_KEY))) console.warn(`[models] ${warning}`);
  }
  const inference = options.inference ?? router!;

  // Big results set aside once read, outlined once by the cheap model.
  const shelf = new ResultShelf(
    join(workspace.root, ".kos", "results"),
    outlinerFor(inference, () => (kernelRef?.behaviour().engine === "sdk" ? "anthropic" : inference.routeFor?.("reasoning").provider)),
    (text) => secrets.scrub(text),
  );
  // Kept results age out after KEEP_DAYS: swept now and once a day.
  shelf.sweep();
  setInterval(() => shelf.sweep(), 86_400_000).unref();

  // Every response's token count, attributed to whatever conversation was
  // being worked on. Providers report this and it was being thrown away, so
  // there was no way to answer "what is this costing me" from inside KOS.
  if (router) {
    router.onUsage = (event) => {
      // A turn's message is its own chat's, whatever else runs beside it; any other call is the caller's.
      const conversationId = event.spentOn?.conversationId ?? kernelRef?.callerConversationId ?? null;
      const turn = event.spentOn && Number(event.spentOn.turn);
      spend.record({
        conversationId,
        task: event.task,
        provider: event.provider,
        model: event.model,
        inputTokens: event.inputTokens,
        outputTokens: event.outputTokens,
        // The cached share, so a reused prefix is priced as one. Both
        // providers report it; neither was being read.
        ...(event.cacheReadTokens
          ? { cacheReadTokens: event.cacheReadTokens }
          : {}),
        ...(event.cacheWriteTokens
          ? { cacheCreationTokens: event.cacheWriteTokens }
          : {}),
        ...(event.audioSeconds ? { audioSeconds: event.audioSeconds } : {}),
        ...(turn === undefined ? {} : { turn, ...(kernelRef?.tokens.wasCut(turn) ? {} : { contextTokens: event.inputTokens }) }),
      });
      if (conversationId) kernelRef?.tokens.told(conversationId);
    };
  }

  // Hybrid salience: heuristics decide outright, the cheap model confirms and
  // structures whatever they only flag as "maybe".
  const memoryWriter = new MemoryWriter(
    facts,
    new LlmSalienceConfirmer(inference),
    // Is a "maybe" worth the confirm at all? One typed answer, from the
    // owner's classifier when they have one, before a chat completion.
    async (text) => {
      const c = kernelRef?.classifier;
      if (!c) return true;
      const verdict = await c.classify({
        kind: "choice",
        question: "Does this message state something about the owner that will still be true and useful months from now (an identity, relationship, preference, decision, constraint, recurring arrangement, tool or service they use)?",
        text,
        labels: ["durable", "passing"],
      });
      return !(verdict.label === "passing" && verdict.confidence >= 0.6);
    },
  );

  kernelRef = new Kernel({
    turnMade,
    shelf,
    loader,
    bus,
    mcp,
    connections,
    ...(calendarParts ? { calendar: calendarParts.calendar } : {}),
    review,
    roles,
    suggestions,
    callers,
    secretUses,
    pageLog,
    upkeepWork: (job) => upkeepWork({ ownerId: profile.ownerId, facts, events, watermark, pages: pageLog, threads, workspace }, job),
    permissions,
    workspace,
    secrets,
    registry,
    manifest,
    migrator,
    config,
    pages,
    notes,
    askTurns,
    crons,
    spend,
    pending,
    sent,
    builds,
    audit,
    runs,
    health,
    approvals,
    killSwitch,
    queue,
    backup,
    promoter,
    skills,
    profile,
    loadReport,
    sessions,
    conversations,
    facts,
    presses,
    daemons,
    supervisor,
    settings,
    memoryWriter,
    memoryRetriever,
    embedder,
    events,
    inference,
    system: options.system ?? DEFAULT_SYSTEM,
    sessionless: options.sessionless === true,
    features,
    ...(options.notify ? { notify: options.notify } : {}),
    ...(options.onOwnerNotice ? { onOwnerNotice: options.onOwnerNotice } : {}),
    ...(options.dashboardUrl ? { dashboardUrl: options.dashboardUrl } : {}),
    ...(options.onApprovalRequested
      ? { onApprovalRequested: options.onApprovalRequested }
      : {}),
    ...(options.restart ? { restart: options.restart } : {}),
    ...(options.discord ? { discord: options.discord } : {}),
    ...(options.chrome ? { chrome: options.chrome } : {}),
    ...(options.undoFree ? { undoFree: options.undoFree } : {}),
  });
  if (adopted) kernelRef.caretaker.tell(adopted);
  watchConnections(connections, connectionNews);
  // A chat deleted anywhere (the dashboard, chats.delete) is announced, so
  // the thread that stood for it on Discord goes with it.
  const kernel = kernelRef;
  kernel.conversations.onCreated((id) => kernel.bus.emit({ kind: "chat:created", conversationId: id }));
  // A new title is news on every surface at once: the dashboard and the device panels hear it with the turn's own events.
  kernel.conversations.onRenamed((id, title) => {
    kernel.bus.emit({ kind: "chat:renamed", conversationId: id, title });
    kernel.progress.emit({ kind: "renamed", conversationId: id, title });
  });
  carryPromotions(kernel, settings);
  kernel.conversations.onRemoved((id) => {
    // A chat's kept results go with it, and so do its asks: approved later, one would run as nobody's, at the root's reach.
    shelf.forget(id);
    kernel.chatDeleted(id);
    for (const ask of kernel.approvals.pending()) if (ask.conversationId === id) kernel.approvals.lapse(ask.id, "chat-deleted");
    kernel.bus.emit({ kind: "chat:deleted", conversationId: id });
  });
  return kernelRef;
}

/**
 * Promotions kept under the two-file hash, moved to the folder-wide one at
 * boot where the owner's yes still holds, each audited, so a schedule that
 * runs a promoted skill (the morning board) runs on unasked as before. The
 * rest are let go and the owner told once which to promote again: kept,
 * they would only ask on their next run with nobody watching.
 */
export function carryPromotions(kernel: Pick<Kernel, "workspace" | "audit" | "suggestions">, settings: Pick<SettingsStore, "get" | "set">): void {
  const raw = settings.get(SKILLS_KEY) as { promoted?: unknown } | undefined;
  const current = parseSkillSettings(raw);
  const { promoted, carried, stale } = migratePromoted(kernel.workspace, current.promoted);
  // A list of names, as older workspaces kept, ties no code to carry over: named once, so it is promoted anew.
  if (Array.isArray(raw?.promoted)) stale.push(...raw.promoted.filter((n): n is string => typeof n === "string" && !(n in promoted)));
  if (!carried.length && !stale.length && !Array.isArray(raw?.promoted)) return;
  for (const name of stale) delete promoted[name];
  settings.set(SKILLS_KEY, { ...current, promoted });
  for (const name of carried) {
    kernel.audit.record({ tool: "skills.promote", args: { name }, result: `carried ${name}'s promotion over to the hash of every file in its folder; its files are those the owner approved`, isError: false, riskTier: "risky", approvedBy: "migration" });
  }
  if (stale.length) {
    kernel.suggestions.add("other", "Skills to promote again", `These skills changed since you promoted them, or are gone, so they ask before running: ${stale.join(", ")}. Ask KOS to promote any you still want (skills.promote), and a schedule that runs one waits on your yes until then.`);
  }
}

/** The accounts known to have stopped working, so each is told once. */
const CONNECTIONS_STOPPED_KEY = "connectionsStopped";
/** How long an account must stand as it does before the owner hears of it: a sign-in being written again is not one gone. */
const CONNECTIONS_SETTLE_MS = 5_000;

/** Tell of accounts as how they stand changes; one whose server had said its sign-in lapsed still has, until it reads again. */
function watchConnections(connections: Connections, news: ConnectionNews): void {
  const connected = new Set(connections.list().filter((a) => a.status === "connected").map((a) => a.id));
  for (const id of Object.keys(news.stopped())) if (connected.has(id)) connections.lapse(id, true, KEPT);
  let settling: ReturnType<typeof setTimeout> | undefined;
  const look = (): void => {
    if (connections.closed || connections.problem()) return;
    news.look();
  };
  const settle = (): void => {
    clearTimeout(settling);
    settling = setTimeout(look, CONNECTIONS_SETTLE_MS);
    settling.unref();
  };
  connections.watch(() => {
    // A sign-in begun and failed before the accounts settle was the owner's all the same.
    news.noteSigningIn();
    settle();
  });
  // One that stopped while KOS was off.
  settle();
}

/** Set once the first boot that keeps pins has adopted what was on before them. */
const PINS_ADOPTED_KEY = "pinsAdopted";

/**
 * Trust on first use, once: the modules switched on and the daemons approved
 * before their code was pinned are pinned as they are now, each audited, so
 * an upgrade turns nothing off. What was adopted comes back as a notice for
 * the owner; later boots adopt nothing, so a row without a pin made since
 * waits for its yes.
 */
function adoptPinsOnce(workspace: Workspace, settings: SettingsStore, daemons: DaemonStore, audit: AuditLog): KosNotice | undefined {
  if (settings.get<boolean>(PINS_ADOPTED_KEY)) return undefined;
  const modules = adoptUnpinned(workspace, parseModuleSettings(settings.get(MODULES_KEY)));
  if (modules.adopted.length) settings.set(MODULES_KEY, modules.settings);
  const kept = daemons.adoptUnhashed((d) => {
    try {
      return daemonCodeHash(workspace.root, d.entry);
    } catch {
      return undefined;
    }
  });
  settings.set(PINS_ADOPTED_KEY, true);
  const names = [...modules.adopted.map((m) => `module ${m}`), ...kept.map((d) => `daemon ${d.project}/${d.name}`)];
  for (const name of names) audit.record({ tool: "kos.pin", args: { adopted: name }, result: "pinned as it was at upgrade", isError: false });
  if (!names.length) return undefined;
  return notice({ title: "Approved code pinned", facts: [{ name: "Pinned", value: few(names, 6) }, { name: "On a change", value: "Asks you again" }], open: places.modules() });
}
