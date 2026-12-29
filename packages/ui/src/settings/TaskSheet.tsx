import { providerWord } from "@kos/shared";
import { SettingRow, SheetFoot } from "@kos/kit";
import { useState, type ReactElement } from "react";

import type { TaskModelSetting } from "../api.js";
import { Drawer } from "../Drawer.js";
import { Select } from "../Select.js";

export type TaskKey = "reasoning" | "cheap" | "screen";

/** The sheet's form, for its foot's Save: a draft in a form, which a pull down does not throw away (sheetDrag.ts). */
const FORM_ID = "task-sheet-form";

/** The task whose model is being edited, and what the sheet says of it. */
export interface EditedTask {
  key: TaskKey;
  label: string;
  setting: TaskModelSetting;
  route: { provider: string; model: string } | undefined;
}

interface TaskChoices {
  providers: string[];
  efforts: string[];
  models: string[];
  /** The provider's names for people, by id: each suggestion's label, its id the value typed. */
  names?: Record<string, string>;
}

/** One task's model, edited in a sheet: provider, model, thinking and token limit, saved together. */
export function TaskSheet({ task, onClose, onSave, ...choices }: TaskChoices & { task: EditedTask | null; onClose: () => void; onSave: (next: TaskModelSetting) => void }): ReactElement {
  return (
    <Drawer
      open={task !== null}
      title={task?.label ?? ""}
      {...(task?.route ? { subtitle: `In use now: ${providerWord(task.route.provider)}, ${task.route.model}` } : {})}
      onClose={onClose}
      footer={<SheetFoot onCancel={onClose} primary={<button type="submit" form={FORM_ID} className="btn btn--primary">Save</button>} />}
    >
      {task && <TaskForm task={task} onSave={onSave} {...choices} />}
    </Drawer>
  );
}

function TaskForm({ task, providers, efforts, models, names = {}, onSave }: TaskChoices & { task: EditedTask; onSave: (next: TaskModelSetting) => void }): ReactElement {
  const { route } = task;
  const [draft, setDraft] = useState<TaskModelSetting>(task.setting);
  const put = (patch: TaskModelSetting): void => setDraft((d) => {
    const next = { ...d, ...patch };
    for (const k of Object.keys(next) as (keyof TaskModelSetting)[]) if (next[k] === undefined || next[k] === "") delete next[k];
    return next;
  });
  return (
    <form
      id={FORM_ID}
      className="task-sheet"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        onSave(draft);
      }}
    >
      <SettingRow label="Provider" wide>
        <Select label="Provider" value={draft.provider ?? ""} options={[{ value: "", label: route ? `As now (${providerWord(route.provider)})` : "The usual one" }, ...providers.map((p) => ({ value: p, label: providerWord(p) }))]} onChange={(provider) => put({ provider })} />
      </SettingRow>
      <SettingRow label="Model" wide>
        <input className="kos-input" list={`models-${task.key}`} aria-label="Model" placeholder={route ? `${route.model}, as now` : "The provider's usual model"} value={draft.model ?? ""} onChange={(e) => put({ model: e.target.value })} />
        <datalist id={`models-${task.key}`}>
          {models.map((m) => (
            <option key={m} value={m} {...(names[m] ? { label: names[m] } : {})} />
          ))}
        </datalist>
      </SettingRow>
      <SettingRow label="Thinking" wide>
        <Select label="Thinking" value={draft.effort ?? ""} options={[{ value: "", label: "Usual" }, ...efforts.map((e) => ({ value: e, label: e }))]} onChange={(effort) => put({ effort })} />
      </SettingRow>
      <SettingRow label="Token limit" wide>
        <input className="kos-input setting-num" inputMode="numeric" aria-label="Token limit" placeholder="Usual" value={draft.maxTokens ?? ""} onChange={(e) => put({ maxTokens: e.target.value ? Number(e.target.value) : undefined })} />
      </SettingRow>
    </form>
  );
}
