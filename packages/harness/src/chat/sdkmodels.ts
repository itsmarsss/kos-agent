import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { query, type AccountInfo, type ModelInfo, type Options, type SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import { ENGINE_SIGNED_OUT, MODEL_EFFORTS, type EngineModel, type ModelEffort } from "@kos/shared";

import { claudeProgram } from "../builds/claudecode.js";
import { NO_CLAUDE_AI_MCP, ONLY_OWN_MCP, credentials } from "../builds/runner.js";

/**
 * The models the Agent SDK engine can run on the login it has, as the engine
 * itself lists them.
 *
 * Read by starting the engine and asking, before any message is sent: no
 * model is called and nothing is spent. Each read starts a Claude Code
 * process (a few seconds), so the list is kept for a while and a read
 * already under way is shared.
 */

/** The engine as the owner knows it, as Settings, Chat engine names it. */
export const SDK_ENGINE_NAME = "Claude Code";
/** The engine's own row for what it runs when given no model. */
const OWN_DEFAULT = "default";
/** How long a list is kept, and how soon a failed read is tried again. */
const KEPT_MS = 30 * 60_000;
const RETRY_MS = 60_000;
/** A read that has not answered by then has failed. */
const READ_TIMEOUT_MS = 20_000;

/** The models, and the engine's own default apart from them. */
export interface SdkModelList {
  models: EngineModel[];
  standard?: EngineModel;
}

/** The engine as asked for its list: a session that is never sent a message, which says what it can run and who is signed in. */
export type ListFn = (params: { prompt: AsyncIterable<SDKUserMessage>; options: Options }) => {
  initializationResult(): Promise<{ models: ModelInfo[]; account?: AccountInfo }>;
  close(): void;
};

/**
 * Nobody signed in: the engine still lists models then (a generic list, not
 * what any login runs), so the account says it. An API key, a cloud
 * provider or a gateway signs in its own way.
 */
export function signedOut(account: AccountInfo | undefined): boolean {
  // An engine that names no account (an API key or gateway setup on another SDK) is not taken for signed out.
  if (!account) return false;
  if (account.apiProvider && account.apiProvider !== "firstParty") return false;
  return !account.email && !account.apiKeySource && (account.tokenSource === undefined || account.tokenSource === "none");
}

function asModel(info: ModelInfo): EngineModel {
  const efforts = info.supportsEffort ? (info.supportedEffortLevels ?? []).filter((e): e is ModelEffort => MODEL_EFFORTS.includes(e)) : [];
  return {
    value: info.value,
    label: info.displayName || info.value,
    ...(info.description ? { description: info.description } : {}),
    ...(efforts.length ? { efforts } : {}),
  };
}

/** The engine's rows as a chip offers them: its default row set apart, the rest in its order. */
export function modelList(infos: ModelInfo[]): SdkModelList {
  const own = infos.find((i) => i.value === OWN_DEFAULT);
  return {
    models: infos.filter((i) => i !== own && i.value).map(asModel),
    ...(own ? { standard: { ...asModel(own), value: "" } } : {}),
  };
}

export class SdkModels {
  private kept: { list: SdkModelList; at: number } | undefined;
  private failed: { error: string; at: number } | undefined;
  private reading: Promise<SdkModelList> | undefined;
  /** The read under way, stopped if the host closes first. */
  private stop: AbortController | undefined;
  private dir: string | undefined;

  constructor(
    private readonly run: ListFn = query as unknown as ListFn,
    private readonly source: NodeJS.ProcessEnv = process.env,
    private readonly now: () => number = Date.now,
  ) {}

  /** The list as last read, without reading: what a turn checks a thinking level against. */
  peek(): SdkModelList | undefined {
    return this.kept?.list;
  }

  /** The list, read again when it is old. A read that fails throws, unless an older list can answer. */
  async list(): Promise<SdkModelList> {
    const now = this.now();
    if (this.kept && now - this.kept.at < KEPT_MS) return this.kept.list;
    if (this.failed && now - this.failed.at < RETRY_MS) {
      if (this.kept) return this.kept.list;
      throw new Error(this.failed.error);
    }
    this.reading ??= this.read().finally(() => {
      this.reading = undefined;
    });
    try {
      return await this.reading;
    } catch (err) {
      if (this.kept) return this.kept.list;
      throw err;
    }
  }

  private async read(): Promise<SdkModelList> {
    const ac = new AbortController();
    this.stop = ac;
    let session: ReturnType<ListFn> | undefined;
    let timer: NodeJS.Timeout | undefined;
    try {
      // Inside the try: a folder or a login that cannot be had backs off like any other failed read.
      const cwd = this.folder();
      const { env, home } = credentials(cwd, this.source);
      const program = claudeProgram(this.source);
      const idle = (async function* (): AsyncGenerator<SDKUserMessage> {
        await new Promise<void>((resolve) => ac.signal.addEventListener("abort", () => resolve(), { once: true }));
      })();
      session = this.run({
        prompt: idle,
        options: {
          ...program.options,
          abortController: ac,
          cwd,
          additionalDirectories: [],
          tools: [],
          allowedTools: [],
          mcpServers: {},
          ...ONLY_OWN_MCP,
          settingSources: [],
          persistSession: false,
          env: { ...env, ...program.env, ...NO_CLAUDE_AI_MCP, HOME: home, CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1", CLAUDE_CODE_DISABLE_CLAUDE_MDS: "1" },
        },
      });
      const started = session;
      const init = await Promise.race([
        started.initializationResult(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error("the chat engine did not list its models in time")), READ_TIMEOUT_MS);
          ac.signal.addEventListener("abort", () => reject(new Error("closed")), { once: true });
        }),
      ]);
      if (signedOut(init.account)) throw new Error(ENGINE_SIGNED_OUT);
      const list = modelList(init.models);
      this.kept = { list, at: this.now() };
      this.failed = undefined;
      return list;
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      this.failed = { error, at: this.now() };
      throw new Error(error);
    } finally {
      clearTimeout(timer);
      ac.abort();
      session?.close();
      if (this.stop === ac) this.stop = undefined;
    }
  }

  /** The empty folder the engine is started in, made the first time it is needed. */
  private folder(): string {
    this.dir ??= mkdtempSync(join(tmpdir(), "kos-models-"));
    return this.dir;
  }

  close(): void {
    this.stop?.abort();
    if (this.dir) rmSync(this.dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    this.dir = undefined;
  }
}
