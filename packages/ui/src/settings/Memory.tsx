import { bytesWords } from "@kos/shared";
import { Explain, type InstantControl, SettingsCard, StatusStrip, useInstantSetting } from "@kos/kit";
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
  const usual = s.payload.retentionDefaults;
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
          { label: "A chat rereads", value: `${limit(s.payload.retention.maxExchanges)} messages`, detail: s.payload.retention.autoTrim === false ? "Old messages kept" : "Older ones drop off" },
          { label: "Background memory", value: how ? (how.memoryExtraction ? "On" : "Off") : "…", detail: how?.memoryExtraction ? `Settles alone at ${how.memoryDecideAbove}% sure` : "Only what you ask it to keep" },
          { label: "Undo", value: how ? `${how.undoDays} days` : "…", detail: undoUse ? `${bytesWords(undoUse.bytes)} of ${bytesWords(undoUse.cap)} used` : "What a turn changed, kept" },
        ]}
      />
      <SettingsCard title="What a chat rereads" sub="With each new message KOS rereads the chat up to these limits. 0 is no limit.">
        <SwitchRow label="Drop old messages" control={trim} description="Past the limits, the oldest messages drop off and the chat says so." more="To keep them as a short summary instead, type /compact in the chat. Off keeps everything, so a long chat gets slower and costs more as it grows." />
        <NumberRow label="Chat length KOS rereads" unit="chars" control={limits.maxChars} description={<Explain>About 3,000 characters is a page.</Explain>} more={`Usually ${usual.maxChars.toLocaleString("en")}.`} />
        <NumberRow label="Messages KOS rereads" control={limits.maxExchanges} description={<Explain>A message and its answer count as one, however short.</Explain>} more={`Usually ${usual.maxExchanges.toLocaleString("en")}.`} />
        <NumberRow label="Longest single result" unit="chars" control={limits.maxToolResultChars} description="A file, a page or a list longer than this is cut short to fit, not dropped." more={`Usually ${usual.maxToolResultChars.toLocaleString("en")}.`} />
        <BehaviourSwitch k="smartContext" label="Set big results aside once read" description={<Explain>A long page stays whole for two messages, then the chat keeps an outline and looks the rest up again.</Explain>} more="Later messages stay quick and cheap. Off, all of it is sent with every message." />
      </SettingsCard>
      <SettingsCard title="Background memory">
        <BehaviourSwitch k="memoryExtraction" label="Extract memory in the background" description="The cheap model reads new messages and notes what seems worth remembering, marked as its own in Memory." more="New workspaces start with it off." />
        <BehaviourNumber k="extractEveryChars" label="Read new chat after" unit="chars" description={<Explain>With background memory on, it reads once this much new chat has piled up.</Explain>} words="Background memory reads after" />
        <BehaviourNumber k="memoryDecideAbove" label="Settle a question alone when" unit="% sure" description="When two memories disagree: at least this sure, KOS settles it; less, it asks you in the Inbox." more="100 means only when certain." words="Memory settles alone at" />
      </SettingsCard>
      <UpkeepCard />
      <OtherAppsCard />
      <SettingsCard title="Undo">
        <BehaviourNumber
          k="undoDays"
          label="Days a turn can be undone"
          unit="days"
          description={`What a turn changed is kept this long, so you can undo it from the chat${undoUse ? `; ${bytesWords(undoUse.bytes)} used now` : ""}.`}
          more={`The oldest go sooner past ${undoUse ? bytesWords(undoUse.cap) : "1 GB"} on disk.`}
          words="Turns can be undone for"
        />
      </SettingsCard>
    </>
  );
}
