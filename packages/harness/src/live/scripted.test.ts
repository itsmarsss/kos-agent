import { Channel } from "./channel.js";
import { describeLiveAdapter, WRITING_MS, type LiveAdapterRig } from "./conformance.fixture.js";
import { OVERHEARD } from "../models/heard.js";
import { oneChannelText } from "./onechannel.js";
import { ScriptedLiveProvider, type ScriptStep } from "./scripted.js";

/** The scripted provider, driven a step at a time: its "wire" is the script, and what it was sent is what its model read. */
function rig(single = false): LiveAdapterRig {
  const steps = new Channel<ScriptStep>(1_000);
  const provider = new ScriptedLiveProvider([{ steps }], { latencyMs: WRITING_MS });
  return {
    provider,
    spec: { model: "script" },
    apiKey: "",
    modelActs: (name, input) => void steps.push({ act: name, input }),
    modelUses: (inputTokens, outputTokens) => void steps.push({ usage: [inputTokens, outputTokens] }),
    modelSays: (text) => void steps.push({ say: text }),
    unread: () => provider.sessions[0]?.unread ?? 0,
    modelRead: () =>
      // As a provider with one input channel would be given it: every event flattened to text by the one helper for that.
      single ? (provider.sessions[0]?.received ?? []).map((e) => ({ channel: "single" as const, text: oneChannelText(e) })) :
      (provider.sessions[0]?.received ?? []).flatMap((e) => {
        if (e.kind === "owner") return [{ channel: "owner" as const, text: e.text }, ...(e.overheard ? [{ channel: "content" as const, text: OVERHEARD }] : []), ...(e.where ? [{ channel: "content" as const, text: e.where }] : [])];
        if (e.kind === "screen") return [{ channel: "content" as const, text: e.text }];
        return e.kind === "result" ? [{ channel: "content" as const, text: e.content }] : [];
      }),
    cancelled: () => provider.sessions[0]?.cancelled ?? 0,
    close: () => steps.close(),
  };
}

describeLiveAdapter("the scripted provider", () => rig());
describeLiveAdapter("the scripted provider, flattened to one channel", () => rig(true));
