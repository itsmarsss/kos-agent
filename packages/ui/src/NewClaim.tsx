import { useState, type ReactElement } from "react";
import { Field, SheetFoot, toast } from "@kos/kit";

import { api, type FactRow } from "./api.js";
import { lineOf, splitTags } from "./claims.js";
import { Modal } from "./Modal.js";
import { isCoarse } from "./touch.js";

/** The new-claim form, for its sheet's Create. */
const ADD_FORM = "new-claim-form";

/** A claim of the owner's own: a name, what to remember, tags. */
export function NewClaim({ open, onClose, onMade }: { open: boolean; onClose: () => void; onMade: (f: FactRow) => void }): ReactElement {
  const [draft, setDraft] = useState({ key: "", value: "", tags: "" });
  const [saving, setSaving] = useState(false);
  const ready = draft.key.trim() !== "" && draft.value.trim() !== "";
  const save = async (): Promise<void> => {
    if (!ready) return;
    setSaving(true);
    try {
      const made = await api.saveMemory(draft.key.trim(), draft.value.trim(), "fact", splitTags(draft.tags));
      setDraft({ key: "", value: "", tags: "" });
      toast.success(`Remembered “${lineOf(made.value, 60)}”`);
      onMade(made);
    } catch (err) {
      toast.error(err);
    } finally {
      setSaving(false);
    }
  };
  return (
    <Modal
      open={open}
      title="New claim"
      size="sm"
      fieldsWait
      onClose={onClose}
      footer={
        <SheetFoot
          onCancel={onClose}
          {...(!ready ? { held: draft.key.trim() ? "Say what to remember first." : "Give it a name first." } : {})}
          primary={
            <button type="submit" form={ADD_FORM} className="btn btn--primary" disabled={!ready || saving}>
              Create
            </button>
          }
        />
      }
    >
      <form
        id={ADD_FORM}
        className="rename-form"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <Field label="Name" required hint="A short name KOS finds it by, such as home city. Saying it again under the same name updates it.">
          <input className="kos-input" autoFocus={!isCoarse()} placeholder="Home city" value={draft.key} onChange={(e) => setDraft({ ...draft, key: e.target.value })} />
        </Field>
        <Field label="What to remember" required hint="A fact, or a standing rule such as “never message me after 10pm”. Pin it afterwards to have every chat read it.">
          <input className="kos-input" value={draft.value} onChange={(e) => setDraft({ ...draft, value: e.target.value })} />
        </Field>
        <Field label="Tags" hint="Comma separated; the first is its subject. An app outside KOS reads the claims tagged as it was granted, so a tag can widen who reads this.">
          <input className="kos-input" value={draft.tags} onChange={(e) => setDraft({ ...draft, tags: e.target.value })} />
        </Field>
      </form>
    </Modal>
  );
}

