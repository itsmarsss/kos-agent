import { useEffect, useState, useSyncExternalStore, type ReactElement } from "react";
import { briefModel, effectivePick, engineModel, pickLabel, type EngineChoice, type ModelPick } from "@kos/shared";

import { api, type Conversation } from "./api.js";
import { hrefFor } from "./routes.js";
import { Select, type SelectOption } from "./Select.js";
import { PHONE_DENSITY } from "./touch.js";

/**
 * The model beside the send button, and the way into Settings, Models for
 * the rest. A chip that showed a name with only a tooltip left the owner with
 * no idea where a model is changed.
 *
 * On the API loop it picks the model for thinking, for every chat, as it
 * always has. On the chat engine (Claude Code) it picks this chat's own model
 * from the ones the engine can run on its login, and how hard it thinks when
 * the model takes a choice; "Default" follows Settings, Models. Either way it
 * names what will answer the next message, not a route that engine ignores.
 */

/** The menu's last item, which opens Settings, Models rather than picking a model. */
export const MORE_MODELS = "__settings";

/** Where the chip sends the owner for every model setting. */
export const MODELS_HREF = hrefFor({ name: "settings", section: "models" });

const MORE: SelectOption = { value: MORE_MODELS, label: "All model settings…", hint: "the default for every chat, the cheap and screen models" };


/** Where the thinking choices ride in the model chip's menu: its value, before the effort. */
const EFFORT = "effort:";

/** A phone, where the composer's row has no room for the thinking chip (styles.css): its choices join the model's menu. */
const PHONE = PHONE_DENSITY;
const phoneNow = (): boolean => typeof window.matchMedia === "function" && window.matchMedia(PHONE).matches;
function usePhone(): boolean {
  return useSyncExternalStore(
    (changed) => {
      if (typeof window.matchMedia !== "function") return () => undefined;
      const query = window.matchMedia(PHONE);
      query.addEventListener("change", changed);
      return () => query.removeEventListener("change", changed);
    },
    phoneNow,
    () => false,
  );
}

function openModels(): void {
  window.location.hash = MODELS_HREF;
}

export function ModelPicker({ chat, onChanged }: { chat?: Conversation | undefined; onChanged?: () => void }): ReactElement | null {
  const [engine, setEngine] = useState<"api" | "sdk" | undefined>();

  // Read again on each chat: the engine may have changed in Settings meanwhile.
  useEffect(() => {
    void api
      .behaviour()
      .then((r) => setEngine(r.behaviour.engine))
      .catch(() => setEngine("api"));
  }, [chat?.id]);

  if (!engine) return null;
  return engine === "sdk" ? <EngineModelPicker chat={chat} onChanged={onChanged} /> : <RouteModelPicker />;
}

/** The API loop's chip: the reasoning route's model, for every chat. */
function RouteModelPicker(): ReactElement | null {
  const [models, setModels] = useState<string[]>([]);
  /** The provider's names for people, by id, where its list gives them. */
  const [names, setNames] = useState<Record<string, string>>({});
  const [current, setCurrent] = useState<string>("");
  /** Read once: until then there is nothing true to show. */
  const [read, setRead] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void api
      .modelSettings()
      .then((s) => setCurrent(s.routes?.["reasoning"]?.model ?? ""))
      .catch(() => undefined)
      .finally(() => setRead(true));
    void api
      .availableModels()
      .then((r) => {
        setModels(r.models);
        setNames(r.names ?? {});
      })
      .catch(() => setModels([]));
  }, []);

  if (!read) return null;
  if (!current) {
    return (
      <a className="composer-engine" href={MODELS_HREF} title="Pick the model in Settings, Models">
        Pick a model
      </a>
    );
  }

  const choices = models.includes(current) ? models : [current, ...models];

  return (
    <Select
      className="composer-model"
      label="The model for thinking"
      value={current}
      shown={names[current] ?? current}
      brief={briefModel(names[current] ?? current)}
      // The id under the provider's name: the name is the provider's words, the id what runs.
      tip={current}
      disabled={busy}
      options={[...choices.map((m) => (names[m] ? { value: m, label: names[m], hint: m } : { value: m, label: m })), MORE]}
      onChange={(model) => {
        if (model === MORE_MODELS) {
          openModels();
          return;
        }
        setCurrent(model);
        setBusy(true);
        void api
          .saveModelSettings({ reasoning: { model } })
          .finally(() => setBusy(false));
      }}
    />
  );
}

/** The chat engine's chips: this chat's own model, and its thinking when the model takes a choice. */
function EngineModelPicker({ chat, onChanged }: { chat?: Conversation | undefined; onChanged?: (() => void) | undefined }): ReactElement | null {
  const [choice, setChoice] = useState<EngineChoice>();
  /** Set here and not yet read back with the chat's row: shown meanwhile, whichever surface set it last. */
  const [chosen, setChosen] = useState<{ id: string; pick: ModelPick } | null>(null);
  const phone = usePhone();

  // Read again on each chat, for a default changed in Settings or a login signed in since; the engine keeps its list a while, so this is cheap.
  useEffect(() => {
    void api
      .chatModels()
      .then((r) => setChoice("models" in r ? r : undefined))
      .catch(() => setChoice(undefined));
  }, [chat?.id]);
  // The list has read again since: it holds the truth.
  useEffect(() => setChosen(null), [chat?.modelPick?.model, chat?.modelPick?.effort]);

  if (!choice) return null;
  // Nothing it can run, and why (signed out, most often): said on the chip, which opens Settings, Models.
  if (choice.error && !choice.models.length) {
    return (
      <a className="composer-engine composer-engine--error" href={MODELS_HREF} title={choice.error}>
        {choice.error}
      </a>
    );
  }
  const pick = (chosen && chosen.id === chat?.id ? chosen.pick : chat?.modelPick) ?? {};
  const runs = effectivePick(pick, choice.fallback, choice);
  const model = engineModel(choice, runs.model);
  const efforts = model?.efforts ?? [];
  const fallbackLabel = pickLabel(choice, choice.fallback.model);
  const fallbackEffort = effectivePick({ model: runs.model }, { effort: choice.fallback.effort }, choice).effort;

  const set = (next: ModelPick): void => {
    if (!chat) return;
    setChosen({ id: chat.id, pick: next });
    void api.setChatModel(chat.id, next).then(onChanged, () => setChosen(null));
  };

  const listed = choice.models.map((m) => ({ value: m.value, label: m.label, ...(m.description ? { hint: m.description } : {}) }));
  const unlisted = pick.model && !engineModel(choice, pick.model) ? [{ value: pick.model, label: pick.model, hint: "picked earlier; not in the engine's list now" }] : [];
  const standardHint = choice.fallback.model ? "as Settings, Models sets it" : `${choice.name}'s own`;
  const thinking = (effort: string | undefined): ModelPick => ({ ...(pick.model ? { model: pick.model } : {}), ...(effort ? { effort: effort as ModelPick["effort"] } : {}) });
  const chosenEffort = pick.effort && efforts.includes(pick.effort) ? pick.effort : "";
  const effortOptions = phone && efforts.length > 0
    ? [{ value: "", label: fallbackEffort ? `Default: ${fallbackEffort}` : "Usual" }, ...efforts.map((e) => ({ value: e, label: e }))].map((o) => ({
        value: `${EFFORT}${o.value}`,
        label: `Thinking: ${o.label}`,
        hint: o.value === chosenEffort ? "now" : "how hard it thinks",
      }))
    : [];

  return (
    <>
      <Select
        className="composer-model"
        label={`This chat's model on ${choice.name}`}
        value={pick.model ?? ""}
        shown={pickLabel(choice, runs.model)}
        {...(runs.model ? { tip: runs.model } : {})}
        // On a phone the thinking chip is gone: its level rides on the model's.
        brief={phone && efforts.length > 0 && runs.effort ? `${briefModel(pickLabel(choice, runs.model))} · ${runs.effort}` : briefModel(pickLabel(choice, runs.model))}
        disabled={!chat}
        options={[
          { value: "", label: `Default: ${fallbackLabel}`, hint: standardHint },
          ...listed,
          ...unlisted,
          ...effortOptions,
          { ...MORE, ...(choice.error ? { hint: `the list could not be read: ${choice.error}` } : {}) },
        ]}
        onChange={(value) => {
          if (value === MORE_MODELS) {
            openModels();
            return;
          }
          if (value.startsWith(EFFORT)) {
            set(thinking(value.slice(EFFORT.length)));
            return;
          }
          set({ ...(value ? { model: value } : {}), ...(pick.effort ? { effort: pick.effort } : {}) });
        }}
      />
      {efforts.length > 0 && (
        <Select
          className="composer-model composer-effort"
          label="How hard it thinks"
          value={chosenEffort}
          shown={runs.effort ? `${runs.effort} thinking` : "Usual thinking"}
          brief={runs.effort ?? "Usual"}
          disabled={!chat}
          options={[
            { value: "", label: fallbackEffort ? `Default: ${fallbackEffort}` : "Usual", hint: fallbackEffort ? "as Settings, Models sets it" : "the model's own" },
            ...efforts.map((e) => ({ value: e, label: e })),
          ]}
          onChange={(effort) => set(thinking(effort))}
        />
      )}
    </>
  );
}
