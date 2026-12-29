import { useEffect, useState } from "react";
import { briefModel, EFFORT_WORDS, effectivePick, engineModel, pickLabel, type EngineChoice, type ModelPick } from "@kos/shared";
import type { BoxChoices, BoxModel } from "@kos/kit";

import { api, type Conversation } from "./api.js";
import { hrefFor } from "./routes.js";
import { goTo } from "./navhistory.js";

/**
 * What answers a chat's next message, for its message box: the name on the
 * chip and the choices in the one menu.
 *
 * On the API loop it is the model for thinking, for every chat, as it always
 * has been. On the chat engine it is this chat's own, from the ones the
 * engine can run on its login, and how hard it thinks when the model takes a
 * choice; "Default" follows Settings, Models. Either way it names what will
 * answer, not a route that engine ignores.
 */

/** Where every model setting is. */
export const MODELS_HREF = hrefFor({ name: "settings", section: "models" });

export interface ChatModel {
  model: BoxModel;
  /** Why nothing here can answer (signed out, no model picked), said over the box. */
  problem?: string;
}

const settings = (tip?: string): BoxModel["settings"] => ({
  label: "All model settings…",
  act: () => {
    goTo(MODELS_HREF);
  },
  ...(tip ? { tip } : {}),
});

/** Nothing until it is read: there is nothing true to say before. */
export function useChatModel(chat: Conversation | undefined, onChanged?: () => void): ChatModel | undefined {
  const [engine, setEngine] = useState<"api" | "sdk" | undefined>();
  // Read again on each chat: the engine may have changed in Settings meanwhile.
  useEffect(() => {
    void api
      .behaviour()
      .then((r) => setEngine(r.behaviour.engine))
      .catch(() => setEngine("api"));
  }, [chat?.id]);
  const route = useRouteModel(engine === "api");
  const own = useEngineModel(engine === "sdk", chat, onChanged);
  return engine === "sdk" ? own : engine === "api" ? route : undefined;
}

/** The API loop's: the reasoning route's model, for every chat. */
function useRouteModel(on: boolean): ChatModel | undefined {
  const [models, setModels] = useState<string[]>([]);
  /** The provider's names for people, by id, where its list gives them. */
  const [names, setNames] = useState<Record<string, string>>({});
  /** Undefined until it is read. */
  const [current, setCurrent] = useState<string>();

  useEffect(() => {
    if (!on) return;
    void api
      .modelSettings()
      .then((s) => setCurrent(s.routes?.["reasoning"]?.model ?? ""))
      .catch(() => setCurrent(""));
    void api
      .availableModels()
      .then((r) => {
        setModels(r.models);
        setNames(r.names ?? {});
      })
      .catch(() => setModels([]));
  }, [on]);

  if (current === undefined) return undefined;
  if (!current) return { model: { choices: [], settings: settings() }, problem: "No model picked" };
  const name = names[current] ?? current;
  return {
    model: {
      name,
      brief: briefModel(name),
      choices: [
        {
          label: "The model for every chat",
          every: true,
          value: current,
          // The id behind the provider's name: the name is the provider's words, the id what runs.
          options: (models.includes(current) ? models : [current, ...models]).map((m) => ({ value: m, label: names[m] ?? m, ...(names[m] ? { tip: m } : {}) })),
          onChange: (model) => {
            const was = current;
            setCurrent(model);
            void api.setThinkingModel(model).catch(() => setCurrent(was));
          },
        },
      ],
      settings: settings(),
    },
  };
}

/** The chat engine's: this chat's own model, and its thinking when the model takes a choice. */
function useEngineModel(on: boolean, chat: Conversation | undefined, onChanged: (() => void) | undefined): ChatModel | undefined {
  const [choice, setChoice] = useState<EngineChoice>();
  /** Set here and not yet read back with the chat's row: shown meanwhile, whichever surface set it last. */
  const [chosen, setChosen] = useState<{ id: string; pick: ModelPick } | null>(null);

  // Read again on each chat, for a default changed in Settings or a login signed in since; the engine keeps its list a while, so this is cheap.
  useEffect(() => {
    if (!on) return;
    void api
      .chatModels()
      .then((r) => setChoice("models" in r ? r : undefined))
      .catch(() => setChoice(undefined));
  }, [on, chat?.id]);
  // The list has read again since: it holds the truth.
  useEffect(() => setChosen(null), [chat?.modelPick?.model, chat?.modelPick?.effort]);

  if (!choice) return undefined;
  // Nothing it can run, and why (signed out, most often).
  if (choice.error && !choice.models.length) return { model: { choices: [], settings: settings() }, problem: choice.error };

  const pick = (chosen && chosen.id === chat?.id ? chosen.pick : chat?.modelPick) ?? {};
  const runs = effectivePick(pick, choice.fallback, choice);
  const name = pickLabel(choice, runs.model);
  const efforts = engineModel(choice, runs.model)?.efforts ?? [];
  const fallbackEffort = effectivePick({ model: runs.model }, { effort: choice.fallback.effort }, choice).effort;
  const set = (next: ModelPick): void => {
    if (!chat) return;
    setChosen({ id: chat.id, pick: next });
    void api.setChatModel(chat.id, next).then(onChanged, () => setChosen(null));
  };

  const models: BoxChoices = {
    label: `This chat's model on ${choice.name}`,
    value: pick.model ?? "",
    options: [
      { value: "", label: "Default", note: pickLabel(choice, choice.fallback.model), tip: choice.fallback.model ? "From Settings, Models" : `${choice.name}'s own` },
      ...choice.models.map((m) => ({ value: m.value, label: m.label, ...(m.description ? { tip: m.description } : {}) })),
      ...(pick.model && !engineModel(choice, pick.model) ? [{ value: pick.model, label: pick.model, tip: "No longer listed" }] : []),
    ],
    onChange: (model) => set({ ...(model ? { model } : {}), ...(pick.effort ? { effort: pick.effort } : {}) }),
  };
  const thinking: BoxChoices = {
    label: "Thinking",
    short: true,
    value: pick.effort && efforts.includes(pick.effort) ? pick.effort : "",
    options: [{ value: "", label: "Default", ...(fallbackEffort ? { note: EFFORT_WORDS[fallbackEffort] } : {}), tip: fallbackEffort ? "From Settings, Models" : "The model's own" }, ...efforts.map((e) => (e === "xhigh" ? { value: e, label: "Extra", note: EFFORT_WORDS[e] } : { value: e, label: EFFORT_WORDS[e] }))],
    onChange: (effort) => set({ ...(pick.model ? { model: pick.model } : {}), ...(effort ? { effort: effort as ModelPick["effort"] } : {}) }),
  };
  return {
    model: {
      name,
      brief: briefModel(name),
      choices: [models, ...(efforts.length > 0 ? [thinking] : [])],
      settings: settings(choice.error ? `The list could not be read: ${choice.error}` : undefined),
    },
  };
}
