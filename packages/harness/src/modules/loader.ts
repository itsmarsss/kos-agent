import { capabilityKey, type FileHome, type ModuleManifest, type ScreenMemory } from "@kos/shared";

import type { ToolDef } from "../models/types.js";
import type { ToolRisk } from "../risk/tiers.js";
import type { ToolHandler, ToolMeta, ToolOutput, ToolRegistry } from "../agent/registry.js";
import type { CheckAsk } from "../systems/artifactcheck.js";
import type { SecretsRegistry } from "../secrets/secrets.js";
import type { Db } from "../store/db.js";
import type { KosNotice } from "../ops/notice.js";
import type { NotifyPayload } from "../tools/notify.js";
import type { Workspace } from "../store/workspace.js";
import type { ProjectManifest } from "../systems/manifest.js";
import type { Migrator } from "../systems/migrate.js";
import type { PageStore } from "../systems/pages.js";
import type { ArtifactNotes } from "../systems/artifactnotes.js";
import type { AskTurns } from "../systems/artifactask.js";
import type { CronStore } from "../cron/store.js";
import type { KernelEvents } from "./events.js";
import { satisfies } from "./semver.js";

/**
 * Kernel services a module composes through. Modules never import each other or
 * the kernel internals; they reach the shared workspace, db, secrets, and the
 * notify channel through this bag, handed to them at activation.
 */
export interface ModuleServices {
  workspace: Workspace;
  db: Db;
  secrets: SecretsRegistry;
  /**
   * Say something on the active channel, if one is wired.
   *
   * Takes a payload rather than a string because a message is no longer only
   * text: it may carry a card, buttons, and a destination other than the
   * owner. A surface that cannot render part of it renders what it can.
   */
  notify?: (payload: NotifyPayload) => Promise<string | undefined>;
  /** Tell the owner something in KOS's own words, wherever they are told things. */
  tellOwner?: (notice: KosNotice) => void;
  /** Project manifest (systems/tasks modules). */
  manifest?: ProjectManifest;
  /** Guarded schema migrator. */
  migrator?: Migrator;
  /** The artifacts: pages, docs, decks and sheets, and the older widget specs. */
  pages?: PageStore;
  /** The owner's notes on artifacts, where KOS replies in a note's thread. */
  notes?: ArtifactNotes;
  /** Which note a note's turn may answer (artifactask.ts). */
  askTurns?: AskTurns;
  /** Render an artifact and say what is wrong with it (artifactcheck.ts); absent without a Chrome. */
  checkArtifact?: (id: string, ask?: CheckAsk) => Promise<ToolOutput>;
  /** Scheduled jobs, so a blueprint can carry a project's. */
  crons?: CronStore;
  /** The project the calling conversation belongs to, read at call time; undefined at the root. */
  callerProject?: () => string | undefined;
  /** The blob whose own thread is asking, by name and id; undefined anywhere else. */
  callerBlob?: () => { name: string; id: string } | undefined;
  /** The folder the calling turn's relative paths start from (kernel/home.ts); the root when absent. */
  callerHome?: () => FileHome;
  /** The calling conversation's id, read at call time. */
  callerConversation?: () => string | undefined;
  /** The project a conversation belongs to, by its id; undefined for one at the root or none at all. */
  projectOf?: (conversationId: string) => string | undefined;
  /**
   * What each chat was last shown of a screen, one memory for every surface
   * (KOS's browser, the owner's Chrome, a computer), so a look on one is never
   * said unchanged against a picture of another.
   */
  screens?: ScreenMemory;
  /** Projects the calling turn made, which it alone may build; dropped when the turn ends. */
  turnMade?: { note(slug: string): void; made(): string[] };
}

/**
 * The surfaces a module composes through, handed to it at activation. Modules
 * contribute capabilities here; they never import each other. `services` is
 * present when the host wires it (always, for tool modules); the loader itself
 * stays agnostic so it can drive modules that need no services.
 */
export interface ModuleContext {
  registerTool(
    def: ToolDef,
    handler: ToolHandler,
    risk?: ToolRisk,
    meta?: ToolMeta,
  ): void;
  /** Take a tool back, for a module whose server the owner switched off. */
  unregisterTool?(name: string): boolean;
  services?: ModuleServices;
  /** What happens in the kernel. A subscription made here ends when the module is switched off. */
  events?: KernelEvents;
}

/** Assert the host provided kernel services; for modules that require them. */
export function requireServices(ctx: ModuleContext): ModuleServices {
  if (!ctx.services) {
    throw new Error("module requires kernel services but none were provided");
  }
  return ctx.services;
}

/**
 * A loadable module: its declared manifest, an activation function, and
 * for one that holds something open, a way to let it go.
 *
 * Deactivate is for child processes, sockets and timers a module started:
 * an MCP server is a process that must not outlive the host. Tools need
 * no unregistering; the registry goes with the kernel.
 */
export interface KosModule {
  manifest: ModuleManifest;
  activate(ctx: ModuleContext): void | Promise<void>;
  deactivate?(): void | Promise<void>;
}

export interface ModuleFailure {
  name: string;
  reason: string;
}

export interface LoadReport {
  loaded: string[];
  failed: ModuleFailure[];
}

/** Build a module context backed by a ToolRegistry, with optional services. */
export function toolRegistryContext(
  registry: ToolRegistry,
  services?: ModuleServices,
  events?: KernelEvents,
): ModuleContext {
  return {
    registerTool: (def, handler, risk, meta) =>
      registry.register(def, handler, risk, meta),
    unregisterTool: (name) => registry.unregister(name),
    ...(services ? { services } : {}),
    ...(events ? { events } : {}),
  };
}

/**
 * The kernel module loader. Resolves declared capability dependencies (with
 * version ranges), activates providers before dependents, and isolates
 * failures: a module that throws, or whose dependencies are unmet (including
 * because a provider itself failed), is disabled and reported, never cascading
 * into a crash.
 */
export class ModuleLoader {
  /** What activated, in the order it did, so it can be let go in reverse. */
  private readonly active: KosModule[] = [];
  /** Every module handed to load, by name, so one switched off can be switched back on. */
  private readonly known = new Map<string, KosModule>();
  /** The tools each module registered, so they can be taken back. */
  private readonly tools = new Map<string, string[]>();
  /** The subscriptions each module made, so they end with it. */
  private readonly subscriptions = new Map<string, (() => void)[]>();

  constructor(private readonly ctx: ModuleContext) {}

  /** A context that remembers what the module registered and subscribed under its name. */
  private contextFor(name: string): ModuleContext {
    const registered = this.tools.get(name) ?? [];
    this.tools.set(name, registered);
    const subscribed = this.subscriptions.get(name) ?? [];
    this.subscriptions.set(name, subscribed);
    const events = this.ctx.events;
    return {
      ...this.ctx,
      registerTool: (def, handler, risk, meta) => {
        this.ctx.registerTool(def, handler, risk, meta);
        registered.push(def.name);
      },
      ...(events
        ? {
            events: {
              on: (kind, handler) => {
                const off = events.on(kind, handler);
                subscribed.push(off);
                return off;
              },
              emit: (event) => events.emit(event),
            },
          }
        : {}),
    };
  }

  async load(modules: KosModule[], options: { skip?: Iterable<string> } = {}): Promise<LoadReport> {
    const loaded: string[] = [];
    const failed: ModuleFailure[] = [];
    const activated = new Map<string, string>(); // capabilityKey -> version
    const skip = new Set(options.skip ?? []);
    for (const m of modules) this.known.set(m.manifest.name, m);
    const pending = modules.filter((m) => !skip.has(m.manifest.name));

    let progressed = true;
    while (pending.length > 0 && progressed) {
      progressed = false;
      for (let i = 0; i < pending.length; i++) {
        const mod = pending[i]!;
        if (!this.needsMet(mod.manifest, activated)) continue;

        pending.splice(i, 1);
        i--;
        progressed = true;
        try {
          await mod.activate(this.contextFor(mod.manifest.name));
          this.active.push(mod);
          for (const cap of mod.manifest.provides) {
            activated.set(capabilityKey(cap), cap.version);
          }
          loaded.push(mod.manifest.name);
        } catch (err) {
          // Provides are not registered, so dependents stay unmet and disable too.
          failed.push({
            name: mod.manifest.name,
            reason: err instanceof Error ? err.message : String(err),
          });
        }
      }
    }

    // Anything still pending has unsatisfiable or cyclic dependencies.
    for (const mod of pending) {
      failed.push({
        name: mod.manifest.name,
        reason: "unsatisfied dependencies",
      });
    }

    return { loaded, failed };
  }

  /** Whether a module is active right now. */
  isActive(name: string): boolean {
    return this.active.some((m) => m.manifest.name === name);
  }

  /** Switch a known module off: deactivate it and take its tools back. */
  async disable(name: string): Promise<boolean> {
    const i = this.active.findIndex((m) => m.manifest.name === name);
    if (i === -1) return false;
    const [mod] = this.active.splice(i, 1);
    try {
      await mod!.deactivate?.();
    } catch {
      // Its tools go regardless; a module that will not let go still loses them.
    }
    for (const tool of this.tools.get(name) ?? []) this.ctx.unregisterTool?.(tool);
    this.tools.set(name, []);
    for (const off of this.subscriptions.get(name) ?? []) off();
    this.subscriptions.set(name, []);
    return true;
  }

  /** Switch a known module on again. */
  async enable(name: string): Promise<boolean> {
    if (this.isActive(name)) return true;
    const mod = this.known.get(name);
    if (!mod) return false;
    await mod.activate(this.contextFor(name));
    this.active.push(mod);
    return true;
  }

  /**
   * Deactivate everything that activated, last first, so a dependent is
   * gone before what it depended on. One module failing to let go does not
   * keep the rest from doing so; the failures are reported, not thrown.
   */
  async unload(): Promise<ModuleFailure[]> {
    const failed: ModuleFailure[] = [];
    for (const mod of this.active.splice(0).reverse()) {
      try {
        await mod.deactivate?.();
      } catch (err) {
        failed.push({ name: mod.manifest.name, reason: err instanceof Error ? err.message : String(err) });
      }
    }
    return failed;
  }

  private needsMet(
    manifest: ModuleManifest,
    activated: Map<string, string>,
  ): boolean {
    for (const need of manifest.needs ?? []) {
      const version = activated.get(capabilityKey(need));
      if (version === undefined || !satisfies(version, need.range)) {
        return false;
      }
    }
    return true;
  }
}
