import { Chips, Explain, Face, type FaceLook, KOS_SEED, SettingRow, SettingsCard, StatusStrip, toast, useInstantSetting } from "@kos/kit";
import { useEffect, useState, type ReactElement } from "react";

import { api } from "../api.js";
import { FaceEditor } from "../FaceEditor.js";
import { hrefFor } from "../routes.js";
import { Select } from "../Select.js";
import { HIDDEN_ON_VM } from "../settingsindex.js";
import { chooseTheme, readDensity, setDensity, useTheme, type Density, type Theme } from "../theme.js";
import { useSettings } from "./data.js";
import { needsYou } from "./needs.js";
import { Note, Row, TextRow } from "./rows.js";
import { onMacHost } from "./scope.js";

/** Where a rule the owner states lives: Memory for every chat, a chat's Brief for one. */
export const STANDING_RULES_HINT = "“Never message me after 10pm” lives in Memory, pinned so every chat reads it; a rule for one chat, in its Brief.";

/** The zones this machine knows, so a typo cannot break every schedule. */
function timezones(): string[] {
  const supported = (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf;
  try {
    return supported?.("timeZone") ?? [];
  } catch {
    return [];
  }
}

const THEMES: readonly [Theme, string][] = [
  ["light", "Light"],
  ["dark", "Dark"],
  ["system", "System"],
];
const DENSITIES: readonly [Density, string][] = [
  ["compact", "Compact"],
  ["standard", "Standard"],
  ["comfortable", "Comfortable"],
];
const word = <V,>(list: readonly (readonly [V, string])[], v: V): string => list.find(([x]) => x === v)?.[1] ?? String(v);

export function GeneralTab(): ReactElement {
  const s = useSettings();
  const { payload, host } = s;
  const needs = needsYou(s);
  const zones = useState(timezones)[0];

  const name = useInstantSetting({
    value: payload.profile.name,
    save: (v: string) => {
      if (!v) return Promise.reject(new Error("A name is needed: KOS calls you by it."));
      return api.saveProfile({ name: v }).then((r) => r.profile.name);
    },
    words: (v) => `Name set to ${v}`,
    onKept: s.reload,
  });
  const zone = useInstantSetting({
    value: payload.profile.timezone,
    save: (v: string) => api.saveProfile({ timezone: v }).then((r) => r.profile.timezone),
    words: (v) => `Time zone set to ${v}`,
    note: () => "Schedules follow it from now.",
    onKept: s.reload,
  });
  const theme = useInstantSetting<Theme>({ value: useTheme(), save: (v) => chooseTheme(v, api.saveTheme), words: (v) => `Theme set to ${word(THEMES, v)}` });
  const density = useInstantSetting<Density>({
    value: readDensity(),
    save: (v) => {
      setDensity(v);
      return Promise.resolve(v);
    },
    words: (v) => `Density set to ${word(DENSITIES, v)}`,
    note: () => "In this browser.",
  });
  const [faceRead, setFaceRead] = useState<FaceLook>({});
  useEffect(() => {
    void api.kosFace().then((r) => setFaceRead(r.face), () => undefined);
  }, []);
  const face = useInstantSetting<FaceLook>({
    value: faceRead,
    save: (v) => api.saveKosFace(v).then((r) => r.face),
    words: () => "KOS's look saved",
    note: () => "The sidebar and the tab icon follow within a few seconds.",
    same: (a, b) => JSON.stringify(a) === JSON.stringify(b),
  });
  const [faceOpen, setFaceOpen] = useState(false);

  const resume = (): void => {
    void api.setKill(false).then(
      () => {
        toast.success("KOS resumed");
        s.reload();
      },
      (err: unknown) => toast.error(err),
    );
  };
  const vm = !onMacHost(host);
  const hidden = HIDDEN_ON_VM.length;
  const engine = s.status?.engine;
  const main = s.status?.routes?.["reasoning"];

  return (
    <>
      <StatusStrip
        facts={[
          { label: "KOS", value: payload.halted ? "Halted" : "Running", detail: host.contained ? "On a VM, in a container" : onMacHost(host) ? "On this Mac" : "On this computer", tone: payload.halted ? "warn" : "ok" },
          { label: "Chats", value: engine ?? "Model provider", detail: engine ? "Its own models, picked under Models" : main ? main.model : "Your API key" },
          needs.length ? { label: "Needs you", value: `${needs.length} thing${needs.length === 1 ? "" : "s"}`, detail: needs.map((n) => n.title).join(", "), tone: "warn", listed: true } : { label: "Needs you", value: "Nothing", detail: "All is in order", tone: "ok" },
        ]}
      />
      {needs.length > 0 && (
        <SettingsCard title="Needs you">
          {needs.map((n) => (
            <SettingRow key={n.id} label={n.title} description={n.detail}>
              {"href" in n.action ? (
                <a className={`btn btn--sm${n.id.startsWith("account:") ? " btn--primary" : ""}`} href={n.action.href}>
                  {n.action.label}
                </a>
              ) : (
                <button type="button" className="btn btn--sm btn--primary" onClick={resume}>
                  {n.action.label}
                </button>
              )}
            </SettingRow>
          ))}
        </SettingsCard>
      )}
      <SettingsCard title="You">
        <TextRow label="Name" description={<Explain>What KOS calls you.</Explain>} control={name} />
        <Row label="Time zone" description={<Explain>Schedules and “today” follow it.</Explain>} wide>
          {zones.length > 0 ? (
            <Select label="Time zone" value={zone.value} options={zones.map((z) => ({ value: z, label: z }))} onChange={zone.set} />
          ) : (
            <input className="kos-input" aria-label="Time zone" defaultValue={zone.value} onBlur={(e) => zone.set(e.target.value.trim())} />
          )}
        </Row>
        <Row label="Owner id" description={<Explain door>Who you are on every channel. Set at first run.</Explain>}>
          <span className="setting-value setting-value--mono">{payload.profile.ownerId}</span>
          <button type="button" className="btn btn--sm btn--ghost" onClick={() => {
              // No clipboard on a plain-HTTP origin that is not this computer: the id is on the row to read, and the press says so.
              const wrote = navigator.clipboard?.writeText(payload.profile.ownerId);
              if (!wrote) return void toast.info("This page cannot copy here", { description: payload.profile.ownerId });
              void wrote.then(() => toast.success("Copied your owner id"), (err: unknown) => toast.error(err));
            }}>
            Copy
          </button>
        </Row>
        <Row label="Standing rules" description={<Explain door>{STANDING_RULES_HINT}</Explain>}>
          <a className="link" href={hrefFor({ name: "memory" })}>
            Open Memory
          </a>
        </Row>
      </SettingsCard>
      <SettingsCard
        title="Appearance"
        {...(vm
          ? {
              note: (
                <Note>
                  {s.showHidden ? `Showing the ${hidden} settings that only work on a Mac host, greyed. ` : `Running on a VM: ${hidden} settings that only work on a Mac host are left out (Show in Finder, and KOS's own Chrome: its window, binary, extensions, search and restart). `}
                  <button type="button" className="link" onClick={() => s.setShowHidden(!s.showHidden)}>
                    {s.showHidden ? "Hide them" : "Show them"}
                  </button>
                </Note>
              ),
            }
          : {})}
      >
        <Row label="Theme" description={<Explain>Every dashboard tab, and devices set to follow it.</Explain>} wide>
          <Chips small label="Theme" options={THEMES} selected={theme.value} onChoose={theme.set} />
        </Row>
        <Row label="Density" scope="this-browser" description={<Explain>Comfortable is larger type and spacing, for a phone.</Explain>} wide>
          <Chips small label="Density" options={DENSITIES} selected={density.value} onChoose={density.set} />
        </Row>
        <Row label="KOS's face" description={<Explain door>The blob in the sidebar, the chats and the tab icon. Left alone, it comes from the name.</Explain>} below={faceOpen ? <FaceEditor seed={KOS_SEED} value={face.value} onChange={face.set} label="KOS's face" /> : undefined}>
          {!faceOpen && <Face seed={KOS_SEED} look={face.value} size={24} label="" />}
          <button type="button" className="btn btn--sm" aria-expanded={faceOpen} onClick={() => setFaceOpen((v) => !v)}>
            {faceOpen ? "Done" : "Change"}
          </button>
        </Row>
      </SettingsCard>
    </>
  );
}
