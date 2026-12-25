import { bytesWords } from "@kos/shared";
import { type InstantControl, SettingsCard, StatusStrip, useInstantSetting } from "@kos/kit";
import { useEffect, useState, type ReactElement } from "react";

import { api, type Retention } from "../api.js";
import { numberWords, switchWords, useSettings } from "./data.js";
import { BehaviourNumber, BehaviourSwitch } from "./behaviourrows.js";
import { NumberRow, SwitchRow } from "./rows.js";
import { OtherAppsCard, UpkeepCard } from "./upkeep.js";

type Limit = "maxChars" | "maxExchanges" | "maxToolResultChars";

/** One of a chat's limits, saved on its own; 0 is no limit. */
function useRetention<K extends keyof Retention>(key: K, words: (kept: Retention[K], asked: Retention[K]) => string): InstantControl<Retention[K]> {
  const s = useSettings();
  return useInstantSetting<Retention[K]>({
    value: s.payload.retention[key],
    save: (v) => api.saveRetention({ [key]: v }).then((r) => r.retention[key]),
    words,
    note: () => "Used from the next message. Nothing a chat has is deleted.",
    onKept: s.reload,
  });
}

/** What a chat rereads, what KOS remembers on its own and how it keeps it, the apps that share it, and how long a turn can be undone. */
export function MemoryTab(): ReactElement {
  const s = useSettings();

  const trim = useRetention("autoTrim", switchWords("Drop old messages"));
  const limits: Record<Limit, InstantControl<number>> = {
    maxChars: useRetention("maxChars", numberWords("Chat length KOS rereads", "characters")),
    maxExchanges: useRetention("maxExchanges", numberWords("Messages KOS rereads")),
    maxToolResultChars: useRetention("maxToolResultChars", numberWords("Longest single result", "characters")),
  };
  const [undoUse, setUndoUse] = useState<{ bytes: number; cap: number } | null>(null);
  useEffect(() => {
    void api.undoUsage().then(setUndoUse, () => setUndoUse(null));
  }, []);
  const how = s.how;
  const limit = (n: number): string => (n === 0 ? "No limit" : n.toLocaleString("en"));

  return (
    <>
      <StatusStrip
        facts={[
          { label: "A chat rereads", value: `${limit(s.payload.retention.maxExchanges)} messages`, },
          { label: "Background memory", value: how ? (how.memoryExtraction ? "On" : "Off") : "…" },
          { label: "Undo", value: how ? `${how.undoDays} days` : "…", ...(undoUse ? { detail: `${bytesWords(undoUse.bytes)} of ${bytesWords(undoUse.cap)} used` } : {}) },
        ]}
      />
      <SettingsCard title="What a chat rereads" sub="0 is no limit." about="With each new message KOS rereads the chat, up to these limits.">
        <SwitchRow label="Drop old messages" control={trim} about="Past the limits the oldest messages drop off, and the chat says so. /compact in a chat keeps a summary instead. Off, a long chat gets slower and costs more." />
        <NumberRow label="Chat length KOS rereads" unit="chars" control={limits.maxChars} about="About 3,000 characters is a page." />
        <NumberRow label="Messages KOS rereads" control={limits.maxExchanges} about="A message and its answer count as one." />
        <NumberRow label="Longest single result" unit="chars" control={limits.maxToolResultChars} about="A file, a page or a list longer than this is cut short to fit, not dropped." />
        <BehaviourSwitch k="smartContext" label="Set big results aside once read" about="A long page stays whole for two messages, then the chat keeps an outline and looks the rest up again. Off, all of it is sent with every message." />
      </SettingsCard>
      <SettingsCard title="Background memory">
        <BehaviourSwitch k="memoryExtraction" label="Extract memory in the background" about="The cheap model reads new messages and notes what seems worth remembering, marked as its own in Memory." />
        <BehaviourNumber k="extractEveryChars" label="Read new chat after" unit="chars" words="Background memory reads after" />
        <BehaviourNumber k="memoryDecideAbove" label="Settle a question alone when" unit="% sure" description="Less sure, it asks you in the Inbox." about="When two memories disagree. 100 means only when certain." words="Memory settles alone at" />
      </SettingsCard>
      <UpkeepCard />
      <OtherAppsCard />
      <SettingsCard title="Undo">
        <BehaviourNumber
          k="undoDays"
          label="Days a turn can be undone"
          unit="days"
          {...(undoUse ? { description: `${bytesWords(undoUse.bytes)} of ${bytesWords(undoUse.cap)} used; past that the oldest go sooner.` } : {})}
          words="Turns can be undone for"
        />
      </SettingsCard>
    </>
  );
}
