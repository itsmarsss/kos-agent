import OpenAI from "openai";

import { resultText } from "../heard.js";
import { answeredWhole, type ModelSpec, type Provider } from "../provider.js";
import type { SpeechAudio, Transcript } from "../transcribe.js";
import type { ContentBlock, GenerateRequest, ModelMessage, ModelResponse, StopReason, ToolResultBlock } from "../types.js";
import { fromOpenAIToolName, toOpenAIToolName, transcribeWith } from "./openai.js";

/**
 * Any OpenAI-compatible endpoint: the owner's own model, a local server,
 * a gateway. A URL and, if it wants one, a key.
 *
 * Chat Completions rather than Responses, because that is what vLLM,
 * Ollama, LM Studio, llama.cpp, OpenRouter and the rest speak. Tool calls
 * go through as functions; a model without tool support simply answers in
 * text. Prompt caching and reasoning summaries are the big providers'
 * business, not this one's.
 */

export const CUSTOM_PROVIDER = "custom";
const DEFAULT_MAX_TOKENS = 8000;

type ChatMessage = OpenAI.Chat.Completions.ChatCompletionMessageParam;

function textOf(content: ModelMessage["content"]): string {
  return content
    .map((b) => (b.type === "text" ? b.text : b.type === "file" ? `Attached file ${b.name}:\n\n${b.text}` : ""))
    .filter(Boolean)
    .join("\n\n");
}

export function toChatMessages(req: GenerateRequest): ChatMessage[] {
  const out: ChatMessage[] = [];
  if (req.system) out.push({ role: "system", content: req.system });
  for (const m of req.messages) {
    if (m.role === "assistant") {
      const calls = m.content.filter((b) => b.type === "tool_use") as { id: string; name: string; input: unknown }[];
      const text = textOf(m.content);
      out.push({
        role: "assistant",
        content: text || null,
        ...(calls.length
          ? {
              tool_calls: calls.map((c) => ({
                id: c.id,
                type: "function" as const,
                function: { name: toOpenAIToolName(c.name), arguments: JSON.stringify(c.input) },
              })),
            }
          : {}),
      });
      continue;
    }
    const results = m.content.filter((b) => b.type === "tool_result") as ToolResultBlock[];
    for (const r of results) out.push({ role: "tool", tool_call_id: r.toolUseId, content: resultText(r) });
    // A tool message carries no pictures here, so the ones a result came
    // with follow it as a user message, said to be the tool's.
    const pictured = results.filter((r) => r.images?.length);
    if (pictured.length) {
      out.push({
        role: "user",
        content: [
          { type: "text" as const, text: `The picture${pictured.reduce((n, r) => n + (r.images?.length ?? 0), 0) === 1 ? "" : "s"} that came with the last tool result:` },
          ...pictured.flatMap((r) => (r.images ?? []).map((i) => ({ type: "image_url" as const, image_url: { url: `data:${i.mediaType};base64,${i.data}` } }))),
        ],
      });
    }
    if (results.length === 0) {
      const images = m.content.filter((b) => b.type === "image") as { mediaType: string; data: string }[];
      const text = textOf(m.content);
      if (images.length === 0) out.push({ role: "user", content: text });
      else
        out.push({
          role: "user",
          content: [
            ...(text ? [{ type: "text" as const, text }] : []),
            ...images.map((i) => ({ type: "image_url" as const, image_url: { url: `data:${i.mediaType};base64,${i.data}` } })),
          ],
        });
    }
  }
  return out;
}

function parseArgs(raw: string): Record<string, unknown> {
  try {
    return JSON.parse(raw || "{}") as Record<string, unknown>;
  } catch {
    return { _raw: raw };
  }
}

function stopFor(finish: string | null | undefined, hasToolCall: boolean): StopReason {
  if (finish === "length") return "max_tokens";
  if (finish === "content_filter") return "refusal";
  return hasToolCall ? "tool_use" : "end_turn";
}

function fromCompletion(res: OpenAI.Chat.Completions.ChatCompletion): ModelResponse {
  const choice = res.choices[0];
  const content: ContentBlock[] = [];
  const text = choice?.message.content;
  if (text) content.push({ type: "text", text });
  for (const call of choice?.message.tool_calls ?? []) {
    if (call.type !== "function") continue;
    content.push({ type: "tool_use", id: call.id, name: fromOpenAIToolName(call.function.name), input: parseArgs(call.function.arguments) });
  }
  return {
    content,
    stopReason: stopFor(choice?.finish_reason, content.some((b) => b.type === "tool_use")),
    usage: { inputTokens: res.usage?.prompt_tokens ?? 0, outputTokens: res.usage?.completion_tokens ?? 0 },
    model: res.model,
  };
}

export class OpenAICompatibleProvider implements Provider {
  readonly name = CUSTOM_PROVIDER;
  readonly keyName = CUSTOM_PROVIDER;
  /** A local server often wants no key at all. */
  readonly optionalKey = true;

  constructor(readonly baseURL: string) {}

  endpoint(): string {
    return this.baseURL;
  }

  /** The endpoint's own transcription model, where it serves one (a local Whisper server, a gateway). */
  transcribe(audio: SpeechAudio, model: string, apiKey: string, signal?: AbortSignal): Promise<Transcript> {
    return transcribeWith(new OpenAI({ apiKey: apiKey || "none", baseURL: this.baseURL }), audio, model, signal);
  }

  async generate(req: GenerateRequest, spec: ModelSpec, apiKey: string): Promise<ModelResponse> {
    const client = new OpenAI({ apiKey: apiKey || "none", baseURL: this.baseURL });
    const params: OpenAI.Chat.Completions.ChatCompletionCreateParamsNonStreaming = {
      model: spec.model,
      messages: toChatMessages(req),
      max_tokens: spec.maxTokens ?? req.maxTokens ?? DEFAULT_MAX_TOKENS,
    };
    if (req.tools?.length) {
      params.tools = req.tools.map((t) => ({
        type: "function" as const,
        function: { name: toOpenAIToolName(t.name), description: t.description, parameters: t.inputSchema as Record<string, unknown> },
      }));
      params.parallel_tool_calls = spec.parallelToolCalls === true;
    }
    // No reasoning_effort: an effort inherited from a big-provider route
    // would be sent to a server that may not know the field. The owner's
    // endpoint gets the model id and the messages, nothing it did not ask for.
    const options = req.signal ? { signal: req.signal } : {};

    if (!req.onDelta) return fromCompletion(await client.chat.completions.create(params, options));

    const { data: stream, response } = await client.chat.completions.create({ ...params, stream: true, stream_options: { include_usage: true } }, options).withResponse();
    if (answeredWhole(response)) return fromCompletion((await response.json()) as OpenAI.Chat.Completions.ChatCompletion);
    let text = "";
    const calls = new Map<number, { id: string; name: string; args: string }>();
    let finish: string | null | undefined;
    let usage: { prompt_tokens?: number; completion_tokens?: number } | undefined;
    let model = spec.model;
    for await (const chunk of stream) {
      if (chunk.usage) usage = chunk.usage;
      if (chunk.model) model = chunk.model;
      const choice = chunk.choices[0];
      if (!choice) continue;
      if (choice.finish_reason) finish = choice.finish_reason;
      const delta = choice.delta;
      if (delta.content) {
        text += delta.content;
        req.onDelta({ kind: "text", text: delta.content });
      }
      for (const tc of delta.tool_calls ?? []) {
        const slot = calls.get(tc.index) ?? { id: tc.id ?? "", name: "", args: "" };
        if (tc.id) slot.id = tc.id;
        if (tc.function?.name) slot.name += tc.function.name;
        if (tc.function?.arguments) slot.args += tc.function.arguments;
        calls.set(tc.index, slot);
      }
    }
    const content: ContentBlock[] = [];
    if (text) content.push({ type: "text", text });
    for (const [, c] of [...calls.entries()].sort((a, b) => a[0] - b[0])) {
      content.push({ type: "tool_use", id: c.id || `call_${content.length}`, name: fromOpenAIToolName(c.name), input: parseArgs(c.args) });
    }
    return {
      content,
      stopReason: stopFor(finish, calls.size > 0),
      usage: { inputTokens: usage?.prompt_tokens ?? 0, outputTokens: usage?.completion_tokens ?? 0 },
      model,
    };
  }

  /** The models the endpoint says it serves. */
  async listModels(apiKey: string): Promise<ListedModel[]> {
    const client = new OpenAI({ apiKey: apiKey || "none", baseURL: this.baseURL });
    const page = await client.models.list();
    const entries: ModelEntry[] = [];
    for await (const m of page) entries.push(m as unknown as ModelEntry);
    return namedModels(entries);
  }
}

/** A model an endpoint serves: its id, and the name it gives it for people when it gives one. */
export interface ListedModel {
  id: string;
  name?: string;
}

/** One entry of an endpoint's model list, as it sent it. */
export type ModelEntry = { id: string } & Record<string, unknown>;

/** The longest name for people a list may give a model; past it, cut with an ellipsis. */
export const NAME_MAX = 80;

/** Controls and format marks (the bidi overrides and isolates among them), and the line and paragraph separators. */
const UNSEEN = /[\p{Cc}\p{Cf}\u2028\u2029]/gu;

/**
 * The name an endpoint's list gives a model for people, when it gives one:
 * OpenRouter's `name`, `display_name` from others; never guessed from the
 * id. The endpoint is not trusted (docs/security.md): controls and bidi
 * marks go, spaces collapse, it is cut at NAME_MAX, and a name that is the
 * model's own id or another listed model's is no name.
 */
export function displayName(entry: Record<string, unknown>, ids: ReadonlySet<string> = new Set()): string | undefined {
  for (const key of ["display_name", "name"]) {
    const value = entry[key];
    if (typeof value !== "string") continue;
    // Breaks and tabs are spaces first; then what draws nothing, or turns text around, goes.
    const clean = value.replace(/\s+/g, " ").replace(UNSEEN, "").replace(/ +/g, " ").trim();
    if (!clean || clean === entry["id"] || ids.has(clean)) continue;
    return clean.length > NAME_MAX ? `${clean.slice(0, NAME_MAX - 1).trimEnd()}…` : clean;
  }
  return undefined;
}

/** A list's models by id, each with its name for people where it gives one that passes displayName. */
export function namedModels(entries: readonly ModelEntry[]): ListedModel[] {
  const ids = new Set(entries.map((m) => m.id));
  return entries
    .map((m): ListedModel => {
      const name = displayName(m, ids);
      return name ? { id: m.id, name } : { id: m.id };
    })
    .sort((a, b) => a.id.localeCompare(b.id));
}

