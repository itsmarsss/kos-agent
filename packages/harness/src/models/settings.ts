import type { Effort } from "./provider.js";
import type { ModelRouter, Task } from "./router.js";

/**
 * The owner's model choices, as stored and as edited in the dashboard.
 *
 * One entry per task class, because that is the unit the router dispatches on:
 * "reasoning" is every real turn, "cheap" is the salience pass, "screen" the
 * steps of work on a screen or a tab. Each field is
 * optional so a setting can override the model without also pinning an effort
 * the provider might reject.
 */

export const MODEL_SETTINGS_KEY = "models";

export interface TaskModelSetting {
  /** Which provider answers: anthropic, openai, or custom. Unset keeps the current one. */
  provider?: string;
  model?: string;
  effort?: Effort;
  maxTokens?: number;
  /**
   * On the `live` route alone: the owner's acknowledgement that while a
   * live session runs, the words on their screen stream continuously to
   * this provider. A provider that is not on this computer or the owner's
   * own network is not set without it.
   */
  sendsScreen?: true;
}

/** `live` is the route a live session is held on: no task falls back to it and it falls back to none. */
export type ModelSettings = Partial<Record<Task | "live", TaskModelSetting>>;

export const EFFORTS: Effort[] = ["low", "medium", "high", "xhigh", "max"];

const TASKS: Task[] = ["reasoning", "cheap", "screen"];

/** Reject anything that is not a setting we can act on, field by field. */
export function parseModelSettings(raw: unknown): ModelSettings {
  if (typeof raw !== "object" || raw === null) return {};
  const input = raw as Record<string, unknown>;
  const out: ModelSettings = {};

  for (const task of [...TASKS, "live" as const]) {
    const entry = input[task];
    if (typeof entry !== "object" || entry === null) continue;
    const e = entry as Record<string, unknown>;
    const setting: TaskModelSetting = {};

    if (typeof e["provider"] === "string" && e["provider"].trim() !== "") {
      setting.provider = e["provider"].trim();
    }
    if (typeof e["model"] === "string" && e["model"].trim() !== "") {
      setting.model = e["model"].trim();
    }
    if (typeof e["effort"] === "string" && EFFORTS.includes(e["effort"] as Effort)) {
      setting.effort = e["effort"] as Effort;
    }
    const max = e["maxTokens"];
    if (typeof max === "number" && Number.isInteger(max) && max > 0) {
      setting.maxTokens = max;
    }
    if (task === "live" && e["sendsScreen"] === true) setting.sendsScreen = true;
    if (Object.keys(setting).length > 0) out[task] = setting;
  }
  return out;
}

/**
 * Point the router at whatever the owner chose, leaving the provider and any
 * field they did not set as they were. An empty setting is a no-op rather than
 * a reset, so clearing one field cannot silently clear the others.
 *
 * A choice on a provider that is not set up (the owner's own endpoint,
 * since removed) is left out, and the route stays as it was: the host still
 * starts, on the default route. What was left out comes back as warnings.
 */
export function applyModelSettings(
  router: ModelRouter,
  settings: ModelSettings | undefined,
): string[] {
  const warnings: string[] = [];
  if (!settings) return warnings;
  const known = new Set(router.providerNames());
  for (const task of TASKS) {
    const setting = settings[task];
    if (setting?.provider && !known.has(setting.provider)) {
      warnings.push(`${task}: the saved model ${setting.model ?? "choice"} is on provider "${setting.provider}", which is not set up; the default route answers instead`);
      if (task === "screen") router.followReasoning();
      continue;
    }
    /*
     * Screen work is its own only while the owner names a model for it.
     * Unnamed, it follows the reasoning route, built fresh from it each time:
     * left as a copy, a later change of the reasoning model would have split
     * the two without anyone choosing it.
     */
    if (task === "screen" && !setting?.model) {
      router.followReasoning();
      continue;
    }
    if (!setting) continue;
    const current = task === "screen" ? router.routeFor("reasoning") : router.routeFor(task);
    router.setRoute(task, {
      provider: setting.provider ?? current.provider,
      spec: {
        ...current.spec,
        ...(setting.model ? { model: setting.model } : {}),
        ...(setting.effort ? { effort: setting.effort } : {}),
        ...(setting.maxTokens ? { maxTokens: setting.maxTokens } : {}),
      },
    });
  }
  // The live route is set only whole, a provider and a model both named, and unset otherwise: it has no default to borrow from.
  const live = settings.live;
  const endpoint = live?.provider ? router.liveEndpointOf(live.provider) : undefined;
  const whole = live?.provider !== undefined && live.model !== undefined && endpoint !== undefined;
  // Anywhere but this computer or the owner's own network, only on their word that the screen's words may stream there.
  const allowed = whole && (live.sendsScreen === true || localEndpoint(endpoint));
  if (whole && allowed) {
    router.setLiveRoute({ provider: live.provider!, spec: { model: live.model!, ...(live.effort ? { effort: live.effort } : {}), ...(live.maxTokens ? { maxTokens: live.maxTokens } : {}) } });
  } else {
    router.setLiveRoute(undefined);
    if (whole) warnings.push(`live: ${live.provider} answers at ${endpoint}, which is not this computer or your own network. A live session streams the words on your screen there continuously while it runs. Send "sendsScreen": true with the live route to accept that; until then no session is live`);
    else if (live?.provider && live.model) warnings.push(`live: the saved model ${live.model} is on provider "${live.provider}", which holds no live session here; no session is live`);
    else if (live) warnings.push("live: a live route needs a provider and a model; no session is live");
  }
  return warnings;
}

/** Where the owner's own endpoint lives. Settings first, the environment as the default. */
export const CUSTOM_ENDPOINT_KEY = "models.custom";

export interface CustomEndpoint {
  baseUrl: string;
}

export function parseCustomEndpoint(raw: unknown, env: NodeJS.ProcessEnv = process.env): CustomEndpoint | undefined {
  const fromSettings = typeof raw === "object" && raw !== null ? (raw as { baseUrl?: unknown }).baseUrl : undefined;
  const url = typeof fromSettings === "string" && fromSettings.trim() ? fromSettings.trim() : env["KOS_CUSTOM_BASE_URL"]?.trim();
  if (!url) return undefined;
  try {
    new URL(url);
  } catch {
    return undefined;
  }
  return { baseUrl: url.replace(/\/$/, "") };
}

/** Where a classifier answers, when the owner has one; the cheap route stands in otherwise. */
export const CLASSIFIER_KEY = "models.classifier";

export function parseClassifierEndpoint(raw: unknown, env: NodeJS.ProcessEnv = process.env): { url: string } | undefined {
  const fromSettings = typeof raw === "object" && raw !== null ? (raw as { url?: unknown }).url : undefined;
  const url = typeof fromSettings === "string" && fromSettings.trim() ? fromSettings.trim() : env["KOS_CLASSIFIER_URL"]?.trim();
  if (!url) return undefined;
  try {
    new URL(url);
  } catch {
    return undefined;
  }
  return { url };
}

/**
 * Whether a live provider's endpoint is the owner's own: in this process,
 * on this computer, or at an address only their own network reaches
 * (private ranges, link-local, a `.local` name, a tailnet's range). Anything
 * else is somebody else's computer, and unreadable is taken as that.
 */
export function localEndpoint(endpoint: string): boolean {
  if (endpoint === "in-process") return true;
  let host: string;
  try {
    host = new URL(endpoint).hostname.toLowerCase().replace(/^\[|\]$/g, "");
  } catch {
    return false;
  }
  if (host === "localhost" || host === "::1" || host.endsWith(".local") || host.endsWith(".localhost")) return true;
  const m = /^(\d{1,3})\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/.exec(host);
  if (!m) return /^f[cd][0-9a-f]{2}:/.test(host) || host.startsWith("fe80:");
  const [a, b] = [Number(m[1]), Number(m[2])];
  return a === 127 || a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31) || (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127);
}
