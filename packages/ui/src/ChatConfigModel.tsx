import { SettingRow, Skeleton } from "@kos/kit";
import { EFFORT_WORDS, effectivePick, engineModel, pickLabel, type EngineChoice, type ModelPick } from "@kos/shared";
import { useCallback, useEffect, useState, type ReactElement } from "react";

import { api } from "./api.js";
import { Select } from "./Select.js";

/**
 * What answers a chat, as its Configure sheet shows and sets it. On an
 * engine with models of its own the chat picks one, and how hard it thinks
 * where the model takes a choice, over the owner's default; on the API loop
 * one model answers every chat, so it is shown here and set in Settings,
 * Models, and a pick the chat still carries from an engine is shown with
 * Clear. The names are the engine's and the routes' own, never ours.
 */
export type ModelsRead = { kind: "reading" } | { kind: "failed"; retry: () => void } | { kind: "engine"; choice: EngineChoice } | { kind: "route"; name: string };

/** Reads what can answer, each time the sheet opens (`on`): the engine's list, or the model for thinking by the name its provider gives it. */
export function useModelsRead(on: boolean): ModelsRead {
  const [read, setRead] = useState<ModelsRead>({ kind: "reading" });
  const [tries, setTries] = useState(0);
  const retry = useCallback(() => setTries((n) => n + 1), []);
  useEffect(() => {
    if (!on) return undefined;
    let live = true;
    setRead({ kind: "reading" });
    const route = async (): Promise<ModelsRead> => {
      const [settings, listed] = await Promise.all([api.modelSettings(), api.availableModels().catch(() => ({ models: [], names: undefined }))]);
      const model = settings.routes?.["reasoning"]?.model ?? "";
      return { kind: "route", name: listed.names?.[model] ?? model };
    };
    const all = async (): Promise<ModelsRead> => {
      const { behaviour } = await api.behaviour();
      if (behaviour.engine !== "sdk") return route();
      const choice = await api.chatModels();
      return "models" in choice ? { kind: "engine", choice } : route();
    };
    // A read that fails says so: it is never taken for the API loop, whose one model it would then show for a chat with its own.
    void all()
      .catch((): ModelsRead => ({ kind: "failed", retry }))
      .then((got) => live && setRead(got));
    return () => {
      live = false;
    };
  }, [on, tries, retry]);
  return read;
}

const hasPick = (pick: ModelPick): boolean => pick.model !== undefined || pick.effort !== undefined;

/** What a pick runs on, in a word or two: "Atlas Large · medium". */
export function modelWords(read: ModelsRead, pick: ModelPick): string {
  if (read.kind === "reading" || read.kind === "failed") return "";
  if (read.kind === "route") return read.name || "None picked";
  const runs = effectivePick(pick, read.choice.fallback, read.choice);
  const name = pickLabel(read.choice, runs.model);
  return runs.effort ? `${name} · ${EFFORT_WORDS[runs.effort]}` : name;
}

/** A pick as a change to it is said: what it runs on, or, where a chat takes no pick, that its own was cleared. */
export function pickChangeWords(read: ModelsRead, pick: ModelPick): string {
  if (read.kind === "engine") return modelWords(read, pick);
  return hasPick(pick) ? (pick.model ?? (pick.effort ? EFFORT_WORDS[pick.effort] : "")) : "own pick cleared";
}

export interface ModelFieldsProps {
  read: ModelsRead;
  pick: ModelPick;
  onChange: (pick: ModelPick) => void;
  /** Opens Settings, Models, where the defaults are. */
  onSettings: () => void;
}

export function ModelFields({ read, pick, onChange, onSettings }: ModelFieldsProps): ReactElement {
  const settings = (
    <button type="button" className="link chatcfg-link" onClick={onSettings}>
      Model settings
    </button>
  );
  if (read.kind === "reading") return <Skeleton width="60%" height="1.875rem" />;
  if (read.kind === "failed") {
    return (
      <p className="field-error" role="alert">
        The models could not be read.{" "}
        <button type="button" className="link" onClick={read.retry}>
          Retry
        </button>
      </p>
    );
  }
  if (read.kind === "route") {
    return (
      <>
        <SettingRow label="One model for every chat" field="Model">
          {settings}
        </SettingRow>
        {hasPick(pick) && (
          <SettingRow label="Its own pick, not used" field="Own pick">
            <span className="setting-value">{[pick.model, pick.effort && EFFORT_WORDS[pick.effort]].filter(Boolean).join(" · ")}</span>
            <button type="button" className="btn btn--sm" onClick={() => onChange({})}>
              Clear
            </button>
          </SettingRow>
        )}
      </>
    );
  }
  const { choice } = read;
  if (choice.error && choice.models.length === 0) {
    return (
      <p className="field-error" role="alert">
        {choice.error} {settings}
      </p>
    );
  }
  const runs = effectivePick(pick, choice.fallback, choice);
  const efforts = engineModel(choice, runs.model)?.efforts ?? [];
  const usual = effectivePick({ model: runs.model }, { effort: choice.fallback.effort }, choice).effort;
  const unlisted = pick.model && !engineModel(choice, pick.model) ? [{ value: pick.model, label: pick.model }] : [];
  return (
    <>
      <SettingRow label="Model" wide>
        <Select
          label={`This chat's model on ${choice.name}`}
          value={pick.model ?? ""}
          options={[
            { value: "", label: `Default: ${pickLabel(choice, choice.fallback.model)}` },
            ...choice.models.map((m) => ({ value: m.value, label: m.label, ...(m.description ? { hint: m.description } : {}) })),
            ...unlisted,
          ]}
          onChange={(model) => onChange({ ...(model ? { model } : {}), ...(pick.effort ? { effort: pick.effort } : {}) })}
        />
      </SettingRow>
      {/* Only for a model the engine lists: one it does not is refused if sent again, so its thinking is not offered. */}
      {efforts.length > 0 && (
        <SettingRow label="Thinking" wide>
          <Select
            label="How hard it thinks"
            value={pick.effort && efforts.includes(pick.effort) ? pick.effort : ""}
            options={[{ value: "", label: usual ? `Default: ${EFFORT_WORDS[usual]}` : "Default" }, ...efforts.map((e) => ({ value: e, label: EFFORT_WORDS[e] }))]}
            onChange={(effort) => onChange({ ...(pick.model ? { model: pick.model } : {}), ...(effort ? { effort: effort as NonNullable<ModelPick["effort"]> } : {}) })}
          />
        </SettingRow>
      )}
      {settings}
    </>
  );
}
