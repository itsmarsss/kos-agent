import { Channel } from "./channel.js";
import { describeLiveAdapter, WRITING_MS, type LiveAdapterRig } from "./conformance.fixture.js";
import { ScriptedLiveProvider, type ScriptStep } from "./scripted.js";

/** The scripted provider, driven a step at a time: its "wire" is the script, and what it was sent is what its model read. */
function rig(): LiveAdapterRig {
  const steps = new Channel<ScriptStep>(16);
  const provider = new ScriptedLiveProvider([{ steps }], { latencyMs: WRITING_MS });
  return {
    provider,
    spec: { model: "script" },
    apiKey: "",
    modelActs: (name, input) => void steps.push({ act: name, input }),
    modelUses: (inputTokens, outputTokens) => void steps.push({ usage: [inputTokens, outputTokens] }),
    modelRead: () =>
      (provider.sessions[0]?.received ?? []).flatMap((e) => {
        if (e.kind === "owner") return [{ channel: "owner" as const, text: e.text }, ...(e.where ? [{ channel: "content" as const, text: e.where }] : [])];
        if (e.kind === "screen") return [{ channel: "content" as const, text: e.text }];
        return e.kind === "result" ? [{ channel: "content" as const, text: e.content }] : [];
      }),
    cancelled: () => provider.sessions[0]?.cancelled ?? 0,
    close: () => steps.close(),
  };
}

describeLiveAdapter("the scripted provider", rig);
