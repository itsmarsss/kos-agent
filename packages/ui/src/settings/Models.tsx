import { engineModel, providerWord, type EngineChoice, type ModelPick } from "@kos/shared";
import { Chips, Explain, Pill, SettingRow, SettingsCard, StatusStrip, toast, useInstantSetting } from "@kos/kit";
import { useEffect, useState, type ReactElement } from "react";

import { api, type ModelSettings, type TaskModelSetting } from "../api.js";
import { ConfirmButton } from "../kit.js";
import { hrefFor } from "../routes.js";
import { Select } from "../Select.js";
import { money } from "../usage.js";
import { ClaudeCodeRow } from "./ClaudeCodeRow.js";
import { useSettings } from "./data.js";
import { SecretRow, TextRow } from "./rows.js";
import { TaskSheet, type TaskKey } from "./TaskSheet.js";

/**
 * Which models KOS thinks with. The chat engine first, since it decides what
 * the rest means; then each task's model as one row with an Edit sheet; then
 * the keys the providers need. No model is named here: every list is read
 * from the engine or the provider, so a change of provider is a setting.
 */

const TASKS: { key: TaskKey; label: string; hint: string }[] = [
  { key: "reasoning", label: "Main model", hint: "Schedules, and chats on a model provider." },
  { key: "cheap", label: "Cheap model", hint: "Small work, like deciding what to remember." },
  { key: "screen", label: "Screen model", hint: "Clicks and looks on a computer or in Chrome." },
];

/** The keys a model provider takes, by the name the host keeps them under. */
const PROVIDER_KEYS = ["ANTHROPIC_API_KEY", "OPENAI_API_KEY"];

type ModelsRead = Awaited<ReturnType<typeof api.modelSettings>>;

/** A task's setting in a few words: what is set, else what is in force. */
function taskWords(set: TaskModelSetting | undefined, route: { provider: string; model: string } | undefined, screen: boolean, names: Record<string, string> = {}): string {
  if (set?.model || set?.provider) return [set.provider ? providerWord(set.provider) : undefined, set.model ? (names[set.model] ?? set.model) : undefined].filter(Boolean).join(" · ");
  if (screen && !route) return "Same as main";
  return route ? `${providerWord(route.provider)} · ${names[route.model] ?? route.model}` : "The provider's usual";
}

/** The model id a task's words name, for their tooltip, where a name stands for it. */
function taskModel(set: TaskModelSetting | undefined, route: { provider: string; model: string } | undefined): string | undefined {
  return set?.model || route?.model || undefined;
}

export function ModelsTab(): ReactElement {
  const s = useSettings();
  const [read, setRead] = useState<ModelsRead | null>(null);
  const [engineList, setEngineList] = useState<EngineChoice | null>(null);
  const [models, setModels] = useState<string[]>([]);
  /** The provider's names for people, by id, as the composer's chip shows them. */
  const [names, setNames] = useState<Record<string, string>>({});
  const [month, setMonth] = useState<number | null>(null);
  const [editing, setEditing] = useState<TaskKey | null>(null);
  useEffect(() => {
    void api.modelSettings().then(setRead, (err: unknown) => toast.error(err));
    // A provider that cannot list its models leaves the field typeable.
    void api.availableModels().then((r) => {
      setModels(r.models);
      setNames(r.names ?? {});
    }, () => undefined);
    // The engine's own list: the chat default picks from it, and so does a build, which always runs on it.
    void api.buildModels().then((r) => setEngineList("models" in r ? r : null), () => undefined);
    void api.spend(30).then((r) => setMonth(r.spent), () => undefined);
  }, []);

  const engine = useInstantSetting<"api" | "sdk">({
    value: s.how?.engine ?? "api",
    save: (v) => s.saveHow("engine", v),
    words: (v) => `Chats now run on ${v === "sdk" ? (engineList?.name ?? "the chat engine") : "a model provider"}`,
    note: () => "From the next message.",
  });
  const pick = useInstantSetting<ModelPick>({
    value: read?.engine ?? {},
    save: (v) => api.saveEngineModel(v).then((r) => r.engine),
    words: (v) => (v.model ? `Default model set to ${(engineList ? engineModel(engineList, v.model)?.label : undefined) ?? v.model}` : v.effort ? `Thinking set to ${v.effort}` : "Back on the engine's own default"),
    same: (a, b) => a.model === b.model && a.effort === b.effort,
  });
  const build = useInstantSetting<string>({
    value: s.payload.buildModel ?? "",
    save: (v) => api.saveBuildModel(v).then((r) => r.buildModel ?? ""),
    words: (v) => (v ? `Build model set to ${engineList?.models.find((m) => m.value === v)?.label ?? v}` : "Builds use the engine's own default"),
    onKept: s.reload,
  });
  const tasks = useInstantSetting<ModelSettings>({
    value: read?.saved ?? {},
    save: (v) => api.saveModelSettings(v).then((r) => r.saved),
    words: () => "Models by task saved",
    note: () => "Used from the next message.",
    // What is in force follows the save: the Changed pills and each task's model read again.
    onKept: () => void api.modelSettings().then(setRead, () => undefined),
    same: (a, b) => JSON.stringify(a) === JSON.stringify(b),
  });
  const custom = useInstantSetting<string>({
    value: read?.custom?.baseUrl ?? "",
    save: (v) =>
      api.saveCustomEndpoint(v).then((r) => {
        setRead((was) => (was ? { ...was, custom: r.custom, providers: r.providers } : was));
        return r.custom?.baseUrl ?? "";
      }),
    words: (v) => (v ? "Your own server saved" : "Your own server removed"),
    note: (v) => (v ? "Pick it as a task's provider under Models by task." : undefined),
  });
  const classifier = useInstantSetting<string>({
    value: read?.classifier?.url ?? "",
    save: (v) => api.saveClassifierEndpoint(v).then((r) => r.classifier?.url ?? ""),
    words: (v) => (v ? "Classifier saved" : "The cheap model sorts messages again"),
  });

  const transcribe = useInstantSetting<string>({
    value: read?.transcribe ? `${read.transcribe.provider}:${read.transcribe.model}` : "",
    save: (v) => api.saveTranscribeRoute(v).then((r) => (r.transcribe ? `${r.transcribe.provider}:${r.transcribe.model}` : "")),
    words: (v) => (v ? "Speech to text saved" : "Speech to text off"),
    // Whose route it is follows the save.
    onKept: () => void api.modelSettings().then(setRead, () => undefined),
  });
  /** Back to the route the host's environment names, from a route or an off the owner set here. */
  const followEnvironment = (): void =>
    void api
      .followEnvironmentTranscribeRoute()
      .then(() => api.modelSettings())
      .then((r) => {
        setRead(r);
        toast.success("Speech to text follows the environment");
      }, (err: unknown) => toast.error(err));

  const sdk = engine.value === "sdk";
  const engineName = engineList?.name ?? "the chat engine";
  const EngineName = engineName.charAt(0).toUpperCase() + engineName.slice(1);
  const known = engineList && pick.value.model ? engineModel(engineList, pick.value.model) : undefined;
  const efforts = engineList ? (engineModel(engineList, pick.value.model)?.efforts ?? []) : (read?.efforts ?? []);
  const keys = PROVIDER_KEYS.filter((k) => s.payload.secrets[k]);
  const setKeys = keys.filter((k) => s.payload.secrets[k]?.masked);
  const saveKey = (key: string, value: string): Promise<unknown> =>
    api.saveSettings({ [key]: value }).then((r) => {
      s.reload();
      toast.success(`${s.payload.secrets[key]?.label ?? "Key"} ${value ? "saved" : "cleared"}`, { description: r.stored === "vault" ? "Kept in the vault." : "Kept in the settings file." });
    });
  const modelOptions = (list: EngineChoice | null, own: string): { value: string; label: string; hint?: string }[] => [
    { value: "", label: own, ...(list?.standard?.description ? { hint: list.standard.description } : {}) },
    ...(list?.models ?? []).map((m) => ({ value: m.value, label: m.label, ...(m.description ? { hint: m.description } : {}) })),
  ];
  const buildOptions = modelOptions(engineList, `${engineName}'s own`);
  if (build.value && !buildOptions.some((o) => o.value === build.value)) buildOptions.push({ value: build.value, label: build.value, hint: "not on the engine's list" });
  const pickOptions = modelOptions(engineList, `${engineName}'s own`);
  if (pick.value.model && !known) pickOptions.push({ value: pick.value.model, label: pick.value.model });

  return (
    <>
      <StatusStrip
        facts={[
          { label: "Chats run on", value: sdk ? engineName : "A model provider", detail: sdk ? "Your subscription to it" : "Your API key, billed by use" },
          { label: "Keys", value: setKeys.length ? `${setKeys.length} set` : "None set", detail: setKeys.length ? setKeys.map((k) => s.payload.secrets[k]!.label).join(", ") : "Add one under Provider keys", tone: setKeys.length || sdk ? "ok" : "warn" },
          {
            label: "Last 30 days",
            value: month === null ? "…" : money(month),
            detail: (
              <a className="link" href={hrefFor({ name: "usage" })} data-field="Usage and prices">
                Usage and prices
              </a>
            ),
          },
        ]}
      />
      <SettingsCard title="Chat engine">
        <SettingRow label="Engine" description={`${EngineName} uses your subscription to it. A model provider bills your API key by use. Either way, anything risky asks you first.`} wide>
          <Chips small label="Engine" options={[["api", "Model provider"], ["sdk", engineList?.name ?? "Chat engine"]] as const} selected={engine.value} onChoose={engine.set} />
        </SettingRow>
        <ClaudeCodeRow status={s.status?.claudeCode} />
        {sdk && (
          <SettingRow label="Default model" description={`Every chat on ${engineName}, unless the chat picks its own beside its send button.`} wide>
            <Select label="Default model" value={pick.value.model ?? ""} options={pickOptions} onChange={(model) => pick.set({ ...(model ? { model } : {}), ...(pick.value.effort ? { effort: pick.value.effort } : {}) })} />
          </SettingRow>
        )}
        {sdk && (
          <SettingRow label="Thinking effort" description={<Explain>How long it thinks before it answers.</Explain>} wide>
            {efforts.length ? (
              <Chips small label="Thinking effort" options={[["", "Usual"], ...efforts.map((e) => [e, e.charAt(0).toUpperCase() + e.slice(1)] as const)] as const} selected={pick.value.effort ?? ""} onChoose={(effort) => pick.set({ ...(pick.value.model ? { model: pick.value.model } : {}), ...(effort ? { effort: effort as ModelPick["effort"] } : {}) })} />
            ) : (
              <span className="setting-value">The model takes no choice of it</span>
            )}
          </SettingRow>
        )}
        <SettingRow label="Build model" description={engineList?.models.length ? `Writes code when KOS starts a build. From ${engineName}'s own list.` : `Writes code when KOS starts a build. ${EngineName}'s own list shows here once it has run.`} wide>
          <Select label="Build model" value={build.value} options={buildOptions} onChange={build.set} />
        </SettingRow>
        {engineList?.error && <div className="settings-card-note">{engineList.error}</div>}
      </SettingsCard>
      <SettingsCard title="Models by task" sub={<Explain>Used from the next message. Edit sets the provider, model, thinking and token limit.</Explain>}>
        {TASKS.map((t) => (
          <SettingRow key={t.key} label={t.label} description={sdk && t.key === "reasoning" ? `On ${engineName}, chats use the engine's model above; this runs schedules.` : t.hint} pills={read?.saved[t.key]?.model || read?.saved[t.key]?.provider ? <Pill tone="accent">Changed</Pill> : undefined} wide>
            <span className="setting-value" title={taskModel(tasks.value[t.key], read?.routes?.[t.key])}>
              {taskWords(tasks.value[t.key], read?.routes?.[t.key], t.key === "screen", names)}
            </span>
            <button type="button" className="btn btn--sm" disabled={!read} onClick={() => setEditing(t.key)}>
              Edit
            </button>
          </SettingRow>
        ))}
      </SettingsCard>
      <SettingsCard title="Provider keys" sub={<><Explain>Write-only: KOS shows the last four characters, never the key.</Explain> <span>Each saves on its own Save.</span></>}>
        {keys.map((k) => {
          const meta = s.payload.secrets[k]!;
          return (
            <SecretRow
              key={k}
              label={meta.label}
              masked={meta.masked}
              {...(meta.source === "env" ? { description: "Read from the settings file, which wins over the vault." } : {})}
              placeholder={meta.hint && !/\s/.test(meta.hint) ? meta.hint : undefined}
              save={(v) => saveKey(k, v)}
              clear={<ConfirmButton label="Clear" className="btn btn--sm btn--ghost" text={`Clear the ${meta.label} key? Chats on ${meta.label} stop until you set one again.`} onConfirm={() => void saveKey(k, "").catch((err: unknown) => toast.error(err))} />}
            />
          );
        })}
        <TextRow label="Your own server" description="Any OpenAI-compatible server: a local model or a gateway. Blank removes it." placeholder="http://127.0.0.1:11434/v1" mono control={read ? custom : null} pills={custom.value ? <Pill tone="ok">Set</Pill> : <Pill>Not set</Pill>} />
      </SettingsCard>
      <details className="settings-card settings-fold">
        <summary className="settings-fold-head">Advanced: a classifier, speech to text</summary>
        <TextRow label="Classifier" description="A small model of your own that says whether a message is worth remembering. Without one, the cheap model decides." placeholder="https://…/classify" mono control={read ? classifier : null} />
        <TextRow label="Speech to text" description={`${read?.transcribeFromEnvironment ? "Set by the host's KOS_TRANSCRIBE_MODEL. " : ""}A provider and its transcription model, for talking to KOS in Chrome. Blank turns it off; the Mac and the iPhone transcribe on the device.`} placeholder="provider:model" mono control={read ? transcribe : null} pills={read?.transcribeEnvironment && !read.transcribeFromEnvironment ? <button type="button" className="btn btn--sm" onClick={followEnvironment}>Use the environment's route</button> : undefined} />
      </details>
      {editing && read && (
        <TaskSheet
          task={TASKS.find((t) => t.key === editing)!}
          setting={tasks.value[editing] ?? {}}
          route={read.routes?.[editing]}
          providers={read.providers ?? []}
          efforts={read.efforts}
          models={models}
          names={names}
          onClose={() => setEditing(null)}
          onSave={(next) => {
            const all = { ...tasks.value, [editing]: next };
            tasks.set(all);
            setEditing(null);
          }}
        />
      )}
    </>
  );
}
