import { useEffect, useState, type CSSProperties, type ReactElement } from "react";
import { checkName, hexOfHsl, hueOfHex, NAME_MAX } from "@kos/shared";
import { Field, lookOf, SheetFoot } from "@kos/kit";

import { fieldErrorOf, type Project } from "./api.js";
import { ColourChoice } from "./ColourPicker.js";
import { Drawer } from "./Drawer.js";
import { markLetter, markStyle } from "./ProjectMark.js";
import { isCoarse } from "./touch.js";

/**
 * A project's own words and look as one form: its name, what it is for, its
 * kind and its colour. Nothing is written until Save, and then only what
 * changed. The slug stays: it names the folder and the tables.
 */

export interface ProjectChange {
  name?: string;
  description?: string | null;
  type?: string;
  /** null lets the name decide again. */
  colour?: string | null;
}

interface Draft {
  name: string;
  description: string;
  type: string;
  colour: string | null;
}

const draftOf = (p: Project): Draft => ({ name: p.name, description: p.description ?? "", type: p.type, colour: p.colour ?? null });

/** What Save would write: the fields that differ from the project as it stands, or nothing. */
export function changeOf(p: Project, draft: Draft): ProjectChange {
  const was = draftOf(p);
  const change: ProjectChange = {};
  if (draft.name.trim() !== was.name) change.name = draft.name.trim();
  if (draft.description.trim() !== was.description.trim()) change.description = draft.description.trim() || null;
  if (draft.type.trim() && draft.type.trim() !== was.type) change.type = draft.type.trim();
  if (draft.colour !== was.colour) change.colour = draft.colour;
  return change;
}

const FORM_ID = "project-edit-form";

export interface ProjectEditProps {
  /** The project being edited; none, the sheet is shut. */
  project: Project | null;
  /** Every project's name, so a taken one is said as it is typed. */
  taken: readonly string[];
  onSave: (slug: string, change: ProjectChange) => Promise<void>;
  onClose: () => void;
}

export function ProjectEdit({ project, taken, onSave, onClose }: ProjectEditProps): ReactElement {
  const [draft, setDraft] = useState<Draft | null>(project ? draftOf(project) : null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [refused, setRefused] = useState<string | null>(null);
  // Another project, or the sheet opened again: its own words, not the last draft's.
  const slug = project?.slug;
  useEffect(() => {
    setDraft(project ? draftOf(project) : null);
    setError(null);
    setRefused(null);
  }, [slug]);

  const change = project && draft ? changeOf(project, draft) : {};
  const dirty = Object.keys(change).length > 0;
  const check = project && draft ? checkName(draft.name, { noun: "project", taken: taken.filter((n) => n !== project.name) }) : null;
  const nameError = refused ?? check?.message ?? null;
  const save = (): void => {
    if (!project || !dirty || check || saving) return;
    setSaving(true);
    setError(null);
    void onSave(project.slug, change)
      .then(onClose)
      .catch((err: unknown) => {
        const onName = fieldErrorOf(err, "name");
        if (onName) setRefused(onName);
        else setError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => setSaving(false));
  };
  const hue = project ? ((draft?.colour ? hueOfHex(draft.colour) : null) ?? lookOf(project.slug).hue) : 0;

  return (
    <Drawer
      open={project !== null}
      title={project ? `Edit ${project.name}` : ""}
      onClose={onClose}
      footer={
        <SheetFoot
          onCancel={onClose}
          {...(check ? { held: draft?.name.trim() ? "Fix the name first." : "Give it a name first." } : {})}
          primary={
            <button type="submit" form={FORM_ID} className="btn btn--primary" disabled={saving || !dirty || check !== null || refused !== null}>
              {saving ? "Saving…" : "Save"}
            </button>
          }
        />
      }
    >
      {project && draft && (
        <form
          id={FORM_ID}
          className="rename-form project-edit"
          noValidate
          {...(dirty ? { "data-changed": "" } : {})}
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          <Field label="Name" required {...(nameError ? { error: nameError } : {})} {...(draft.name.trim().length > NAME_MAX * 0.8 ? { meta: <span className="hint">{draft.name.trim().length} of {NAME_MAX} characters</span> } : {})}>
            <input
              className="kos-input"
              autoFocus={!isCoarse()}
              value={draft.name}
              aria-invalid={nameError ? true : undefined}
              onChange={(e) => {
                setRefused(null);
                setDraft({ ...draft, name: e.target.value });
              }}
            />
          </Field>
          <Field label="What it is for">
            <input className="kos-input" value={draft.description} onChange={(e) => setDraft({ ...draft, description: e.target.value })} />
          </Field>
          <Field label="Kind">
            <input className="kos-input" value={draft.type} placeholder="tracker" onChange={(e) => setDraft({ ...draft, type: e.target.value })} />
          </Field>
          <Field
            label="Colour"
            group
            {...(draft.colour
              ? {
                  meta: (
                    <button type="button" className="btn btn--sm btn--ghost" onClick={() => setDraft({ ...draft, colour: null })}>
                      From the name
                    </button>
                  ),
                }
              : {})}
          >
            <div className="project-edit-colour" style={{ "--blob-h": String(hue) } as CSSProperties}>
              <span className="hero-mark hero-mark--sm hero-mark--letter" aria-hidden="true" style={markStyle(project.slug, draft.colour)}>
                {markLetter(draft.name || project.name)}
              </span>
              <ColourChoice
                value={draft.colour ?? hexOfHsl(hue, 70, 60)}
                swatchHue={draft.colour ? undefined : hue}
                picked={Boolean(draft.colour)}
                fillOfHue={(h) => `hsl(${h} 70% 60%)`}
                onSwatch={(h) => setDraft({ ...draft, colour: hexOfHsl(h, 70, 60) })}
                onPick={(hex) => setDraft({ ...draft, colour: hex })}
              />
            </div>
          </Field>
          {error && <p className="ops-alert ops-alert--err">{error}</p>}
        </form>
      )}
    </Drawer>
  );
}
