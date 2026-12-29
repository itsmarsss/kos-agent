import type { SecretsRegistry } from "../secrets/secrets.js";
import { AnthropicProvider } from "./providers/anthropic.js";
import { OpenAIProvider } from "./providers/openai.js";
import { OpenAICompatibleProvider } from "./providers/compat.js";
import type { ModelSpec, Provider } from "./provider.js";
import type { SpeechAudio, TranscribeRoute } from "./transcribe.js";
import type { GenerateRequest, ModelResponse, SpentOn } from "./types.js";
import type { LiveOpen, LiveProvider, LiveSession } from "../live/types.js";

/**
 * A task class. The router maps each task to a provider and model so callers
 * ask for capability ("reasoning") rather than naming a model. Cheap tasks
 * (salience, heuristics) route to a small model; reasoning and self_prompt to a
 * stronger one. "screen" is the work on a screen or a tab once a turn has
 * chosen it: look, click, look again, which wants a quick model, not a deep one.
 */
export type Task = "reasoning" | "cheap" | "screen";

/** A route as shown to a reader: what answers, how hard, and how much. */
export interface RouteSummary {
  provider: string;
  model: string;
  effort?: string;
  maxTokens?: number;
}

export interface Route {
  provider: string;
  spec: ModelSpec;
}

/** A route per task; screen work follows the reasoning route until the owner gives it one of its own. */
export type RoutingTable = Record<Exclude<Task, "screen">, Route> & { screen?: Route };

/** The screen model the owner may choose: quick, thinking little. Not the default; screen work follows reasoning until chosen. */
export const SCREEN_SUGGESTION: Route = { provider: "anthropic", spec: { model: "claude-sonnet-5-5", thinking: "adaptive", effort: "low" } };

export const DEFAULT_ROUTING: RoutingTable = {
  reasoning: {
    provider: "anthropic",
    spec: { model: "claude-opus-4-8", thinking: "adaptive", effort: "high" },
  },
  cheap: {
    provider: "anthropic",
    spec: { model: "claude-haiku-4-5", thinking: "disabled" },
  },
};

/**
 * OpenAI-only table used when Anthropic is not configured.
 *
 * Mirrors the Anthropic default: a reasoning model at high effort for real
 * turns, a small one for salience. Both need the Responses API, which is what
 * the provider speaks; on Chat Completions an effort could not be sent
 * alongside function tools at all, and gpt-5.6 refused tools outright.
 */
export const OPENAI_ROUTING: RoutingTable = {
  reasoning: {
    provider: "openai",
    spec: { model: "gpt-5.6-terra", effort: "high" },
  },
  cheap: {
    provider: "openai",
    spec: { model: "gpt-5.4-mini", effort: "low" },
  },
};

/**
 * Pick a routing table from available secrets. Prefer Anthropic when its key
 * is present; otherwise fall back to OpenAI so a single-provider .env works.
 */
export function routingForSecrets(secrets: SecretsRegistry): RoutingTable {
  if (secrets.has("anthropic")) return DEFAULT_ROUTING;
  if (secrets.has("openai")) return OPENAI_ROUTING;
  return DEFAULT_ROUTING;
}

/**
 * The single inference entry point. Everything in KOS calls the router, never a
 * provider directly, so the host/provider decision stays a config change.
 */
/**
 * A model call that failed on the way there, not on what was asked: a rate
 * limit, an overloaded provider, a connection that dropped or a stream cut
 * off. The provider SDKs already try twice at once; after a restart several
 * scheduled runs fired together and every quick retry met the same full
 * minute of tokens, so these are asked again a few times, waiting longer.
 */
const RETRYABLE = /rate limit|\b(429|500|502|503|504|529)\b|overloaded|terminated|econnreset|etimedout|socket hang up|fetch failed|connection error|stream ended without|ended without sending/i;
export const MODEL_RETRIES = 3;
/** Waits between attempts when the provider does not say: a rate limit is a per-minute window. */
const BACKOFF_MS = [2_000, 8_000, 20_000];

/** How long the provider asked to be left, from "try again in 429ms" or "in 1.5s". */
export function retryAfterMs(message: string): number | undefined {
  const m = /try again in ([\d.]+)\s*(ms|s)\b/i.exec(message);
  if (!m) return undefined;
  const n = Number(m[1]);
  return Number.isFinite(n) ? Math.ceil(m[2]!.toLowerCase() === "s" ? n * 1000 : n) : undefined;
}

export class ModelRouter {
  private readonly providers: Map<string, Provider>;
  /** How a wait between attempts is spent; a test makes it instant. */
  wait: (ms: number, signal?: AbortSignal) => Promise<void> = (ms, signal) =>
    new Promise((resolve) => {
      const timer = setTimeout(resolve, ms);
      signal?.addEventListener("abort", () => {
        clearTimeout(timer);
        resolve();
      }, { once: true });
    });

  /**
   * Told about every response's token usage.
   *
   * Set here rather than at each call site because this is the one place that
   * knows both which model answered and what it reported using, and because
   * everything routes through it: a turn, a compaction, a salience check and a
   * cron run all get counted without each remembering to.
   */
  onUsage?: (event: {
    /** What was asked: a task's route, or the transcribe route. */
    task: Task | "transcribe";
    provider: string;
    model: string;
    inputTokens: number;
    outputTokens: number;
    cacheReadTokens?: number;
    cacheWriteTokens?: number;
    /** The chat and turn whose own model message it was (`GenerateRequest.spentOn`). */
    spentOn?: SpentOn;
    /** Seconds of audio heard, where the provider bills a transcription by them. */
    audioSeconds?: number;
  }) => void;

  /** The table before the owner chose anything: fixed, or read from the keys there are at each call. */
  private readonly defaults: () => RoutingTable;
  /** What the owner chose, over the defaults. */
  private chosen: Partial<RoutingTable> = {};
  /** Screen work back on reasoning, whatever the defaults say. */
  private screenFollows = false;
  /** The providers that can hold a live session, by name: apart from the turn-based ones, since few can. */
  private readonly liveProviders = new Map<string, LiveProvider>();
  /** The live route: unset until the owner names one, and nothing stands in for it. */
  private live: Route | undefined;

  /**
   * `routing` a function: the defaults are read again at each call, so a key
   * that arrives after boot (a vault opened by KOS for Mac) picks the table
   * it would have picked had it been there at start.
   */
  constructor(
    providers: Provider[],
    routing: RoutingTable | (() => RoutingTable),
    private readonly secrets: SecretsRegistry,
  ) {
    this.providers = new Map(providers.map((p) => [p.name, p]));
    this.defaults = typeof routing === "function" ? routing : () => routing;
  }

  private get routing(): RoutingTable {
    const { screen, ...rest } = { ...this.defaults(), ...this.chosen } as RoutingTable;
    return this.screenFollows || !screen ? rest : { ...rest, screen };
  }

  /**
   * Point a task class at a different model. Applied in place so a change the
   * owner makes takes effect on the next turn rather than the next restart.
   */
  /** Add or replace a provider, for an endpoint the owner configured at runtime. */
  addProvider(provider: Provider): void {
    this.providers.set(provider.name, provider);
  }

  /** Take a provider away, for an endpoint the owner cleared. A route still naming it fails at its next turn. */
  removeProvider(name: string): void {
    this.providers.delete(name);
  }

  /** Which providers a route may name. */
  providerNames(): string[] {
    return [...this.providers.keys()];
  }

  provider(name: string): Provider | undefined {
    return this.providers.get(name);
  }

  /** Add or replace a provider that can hold a live session. */
  addLiveProvider(provider: LiveProvider): void {
    this.liveProviders.set(provider.name, provider);
  }

  /** Which providers the live route may name. */
  liveProviderNames(): string[] {
    return [...this.liveProviders.keys()];
  }

  /** Point live sessions at a provider and model, or at nothing: unset, no session is live and every turn is stepwise. */
  setLiveRoute(route: Route | undefined): void {
    if (route && !this.liveProviders.has(route.provider)) throw new Error(`no live provider registered for route: ${route.provider}`);
    this.live = route;
  }

  /** What holds a live session, when the owner has named one. Never a default, and never another route's model. */
  liveRoute(): Route | undefined {
    return this.live;
  }

  /** Where the live route's sessions send what they are sent: the provider's own word for it. Undefined with no route. */
  liveEndpoint(): string | undefined {
    return this.live ? this.liveProviders.get(this.live.provider)?.endpoint() : undefined;
  }

  /** Where a live provider would send a session, by its name. */
  liveEndpointOf(provider: string): string | undefined {
    return this.liveProviders.get(provider)?.endpoint();
  }

  /** Why a live session cannot be opened now, or undefined when it can. */
  liveUnready(): string | undefined {
    if (!this.live) return "no live model route is set";
    const provider = this.liveProviders.get(this.live.provider);
    if (!provider) return `the live route names ${this.live.provider}, which is not set up`;
    return provider.optionalKey === true || this.secrets.has(provider.keyName) ? undefined : `the live route's provider ${provider.name} has no key`;
  }

  /** Open a live session on the live route. Throws when none is set: a caller asks `liveUnready` first and says why. */
  async openLive(open: LiveOpen): Promise<LiveSession> {
    const unready = this.liveUnready();
    if (unready) throw new Error(unready);
    const route = this.live!;
    const provider = this.liveProviders.get(route.provider)!;
    return provider.open(open, route.spec, provider.optionalKey ? (this.secrets.get(provider.keyName) ?? "") : this.secrets.require(provider.keyName));
  }

  /** Screen work back on the reasoning route, as when nothing was chosen for it. */
  followReasoning(): void {
    const { screen: _gone, ...rest } = this.chosen;
    this.chosen = rest;
    this.screenFollows = true;
  }

  setRoute(task: Task, route: Route): void {
    if (!this.providers.has(route.provider)) {
      throw new Error(`no provider registered for route: ${route.provider}`);
    }
    this.chosen = { ...this.chosen, [task]: route };
    if (task === "screen") this.screenFollows = false;
  }

  /** The full spec for a task, so a caller can show what is set. */
  routeFor(task: Task): Route {
    return task === "screen" ? (this.routing.screen ?? this.routing.reasoning) : this.routing[task];
  }

  /** The base URL a task's requests go to, when its provider says. */
  endpointFor(task: Task): string | undefined {
    return this.providers.get(this.routeFor(task).provider)?.endpoint?.();
  }

  /**
   * Which model answers each task class.
   *
   * The table is chosen from whichever API keys are present, so a workspace
   * with one provider silently gets a different agent from the default. Read
   * by status so that is visible rather than something you find out by
   * reading the router.
   */
  describeRoutes(): Record<Task, RouteSummary> & { live?: RouteSummary & { endpoint: string } } {
    const out = {} as Record<Task, RouteSummary> & { live?: RouteSummary & { endpoint: string } };
    if (this.live) out.live = { provider: this.live.provider, model: this.live.spec.model, endpoint: this.liveEndpoint() ?? "" };
    for (const task of [...Object.keys(this.routing), "screen"].filter((t, i, all) => all.indexOf(t) === i) as Task[]) {
      const route = this.routeFor(task);
      out[task] = {
        provider: route.provider,
        model: route.spec.model,
        // Effort and the token cap are what the owner set in the dashboard, so
        // it has to be able to read back what is actually in force.
        ...(route.spec.effort ? { effort: route.spec.effort } : {}),
        ...(route.spec.maxTokens ? { maxTokens: route.spec.maxTokens } : {}),
      };
    }
    return out;
  }

  /** Whether a task's route can be asked at all: its provider is there and so is its key. */
  ready(task: Task): boolean {
    const provider = this.providers.get(this.routeFor(task).provider);
    return provider !== undefined && (provider.optionalKey === true || this.secrets.has(provider.keyName));
  }

  /** Whether a transcribe route can be asked: its provider is there, transcribes, and has its key. */
  canTranscribe(route: TranscribeRoute): boolean {
    const provider = this.providers.get(route.provider);
    return provider?.transcribe !== undefined && (provider.optionalKey === true || this.secrets.has(provider.keyName));
  }

  /** Speech to words on the owner's transcribe route. The audio goes to that provider and nowhere else. */
  async transcribe(route: TranscribeRoute, audio: SpeechAudio, signal?: AbortSignal): Promise<string> {
    const provider = this.providers.get(route.provider);
    if (!provider?.transcribe) throw new Error(`no provider that transcribes for route: ${route.provider}`);
    const apiKey = provider.optionalKey ? (this.secrets.get(provider.keyName) ?? "") : this.secrets.require(provider.keyName);
    const heard = await provider.transcribe(audio, route.model, apiKey, signal);
    try {
      if (heard.usage) this.onUsage?.({ task: "transcribe", provider: route.provider, model: route.model, inputTokens: 0, outputTokens: 0, ...heard.usage });
    } catch {
      // Accounting never fails a transcription that succeeded.
    }
    return heard.text;
  }

  async generate(task: Task, req: GenerateRequest): Promise<ModelResponse> {
    const route = this.routeFor(task);
    const provider = this.providers.get(route.provider);
    if (!provider) {
      throw new Error(`no provider registered for route: ${route.provider}`);
    }
    const apiKey = provider.optionalKey ? (this.secrets.get(provider.keyName) ?? "") : this.secrets.require(provider.keyName);
    // Asked again only while nothing of the answer has gone out: a retry
    // after words were shown would say them twice. Thinking is no part of
    // the answer, so a call lost while it only thought is asked again.
    // Its thinking is not told a second time.
    let spoke = false;
    let thought = false;
    let retoldThinking = false;
    const { onDelta } = req;
    const asked = onDelta
      ? {
          ...req,
          onDelta: (d: Parameters<typeof onDelta>[0]) => {
            if (d.kind === "text") spoke = true;
            else if (retoldThinking) return;
            else thought = true;
            onDelta(d);
          },
        }
      : req;
    let response: ModelResponse;
    for (let attempt = 0; ; attempt += 1) {
      try {
        response = await provider.generate(asked, route.spec, apiKey);
        break;
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        if (spoke || req.signal?.aborted || attempt >= MODEL_RETRIES || !RETRYABLE.test(message)) throw err;
        await this.wait(Math.max(retryAfterMs(message) ?? 0, BACKOFF_MS[attempt] ?? BACKOFF_MS.at(-1)!), req.signal);
        if (req.signal?.aborted) throw err;
        retoldThinking = thought;
      }
    }
    try {
      this.onUsage?.({
        task,
        provider: route.provider,
        model: route.spec.model,
        inputTokens: response.usage?.inputTokens ?? 0,
        outputTokens: response.usage?.outputTokens ?? 0,
        ...(response.usage?.cacheReadTokens
          ? { cacheReadTokens: response.usage.cacheReadTokens }
          : {}),
        ...(response.usage?.cacheWriteTokens
          ? { cacheWriteTokens: response.usage.cacheWriteTokens }
          : {}),
        ...(req.spentOn ? { spentOn: req.spentOn } : {}),
      });
    } catch {
      // Accounting must never be able to fail a turn that already succeeded.
    }
    return response;
  }
}

/**
 * Wire the default router: Anthropic + OpenAI providers. When `routing` is
 * omitted, pick Anthropic or OpenAI based on which API keys are present.
 */
export function createDefaultRouter(
  secrets: SecretsRegistry,
  routing?: RoutingTable,
  options: { customBaseUrl?: string } = {},
): ModelRouter {
  const providers: Provider[] = [new AnthropicProvider(), new OpenAIProvider()];
  // The owner's own endpoint: a URL and, if it wants one, a key.
  if (options.customBaseUrl) providers.push(new OpenAICompatibleProvider(options.customBaseUrl));
  return new ModelRouter(providers, routing ?? (() => routingForSecrets(secrets)), secrets);
}
