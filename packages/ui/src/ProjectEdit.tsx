import { useEffect, useRef, useState, type CSSProperties, type ReactElement } from "react";
import { checkName, hexOfHsl, hueOfHex, NAME_MAX } from "@kos/shared";
import { Field, lookOf, SheetFoot, toast } from "@kos/kit";

import { fieldErrorOf, type Project } from "./api.js";
import { useBackCloses } from "./backcloses.js";
import { ColourChoice } from "./ColourPicker.js";
import { Drawer } from "./Drawer.js";
import { Modal } from "./Modal.js";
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
type Part = keyof Draft;

const PART_WORDS: Record<Part, string> = { name: "Name", description: "What it is for", type: "Kind", colour: "Colour" };

const draftOf = (p: Project): Draft => ({ name: p.name, description: p.description ?? "", type: p.type, colour: p.colour ?? null });

/** A field as it is compared: words trimmed, a colour as it is. */
const settled = (value: string | null): string | null => (typeof value === "string" ? value.trim() : value);

/**
 * What the owner changed in the sheet: the fields whose value differs from
 * the project as it was when the sheet opened. A field they did not touch is
 * not theirs, whatever the project has become meanwhile.
 */
export function touchedOf(opened: Project, edits: Partial<Draft>): Part[] {
  const was = draftOf(opened);
  return (Object.keys(edits) as Part[]).filter((part) => settled(edits[part] ?? null) !== settled(was[part]));
}

/**
 * What Save writes: of the fields the owner changed, those that differ from
 * the project as it stands now. Nothing they did not touch is ever written,
 * so a change made elsewhere under the sheet is never written back over.
 */
export function changeOf(opened: Project, now: Project, edits: Partial<Draft>): ProjectChange {
  const live = draftOf(now);
  const change: ProjectChange = {};
  for (const part of touchedOf(opened, edits)) {
    const value = settled(edits[part] ?? null);
    if (value === settled(live[part])) continue;
    if (part === "name") change.name = value ?? "";
    else if (part === "description") change.description = value || null;
    else if (part === "type") {
      if (value) change.type = value;
    } else change.colour = value;
  }
  return change;
}

/** The fields the owner changed that were also changed elsewhere since the sheet opened: said before Save, which writes theirs. */
export function elsewhereOf(opened: Project, now: Project, edits: Partial<Draft>): Part[] {
  const was = draftOf(opened);
  const live = draftOf(now);
  return touchedOf(opened, edits).filter((part) => settled(live[part]) !== settled(was[part]));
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
  /** The project as it was when the sheet opened: what the owner's changes are changes from. */
  const [opened, setOpened] = useState<Project | null>(project);
  /** Only what the owner set; every other field shows the project as it is now. */
  const [edits, setEdits] = useState<Partial<Draft>>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [refused, setRefused] = useState<string | null>(null);
  /** Asked before a changed draft is left: what to do once it is discarded. */
  const [leaving, setLeaving] = useState(false);
  const [backArmed, setBackArmed] = useState(true);
  const mounted = useRef(true);
  useEffect(() => () => void (mounted.current = false), []);
  // Another project, or the sheet opened again: its own words, not the last draft's.
  const slug = project?.slug;
  useEffect(() => {
    setOpened(project);
    setEdits({});
    setError(null);
    setRefused(null);
    setLeaving(false);
  }, [slug]);

  const base = project && opened?.slug === project.slug ? opened : project;
  const draft = project ? { ...draftOf(project), ...edits } : null;
  const touched = project && base ? touchedOf(base, edits) : [];
  const change = project && base ? changeOf(base, project, edits) : {};
  const elsewhere = project && base ? elsewhereOf(base, project, edits) : [];
  const dirty = touched.length > 0;
  const writes = Object.keys(change).length > 0;
  // A name the owner did not touch is not theirs to fix: an old one past today's rules never holds another field's save.
  const check = project && draft && touched.includes("name") ? checkName(draft.name, { noun: "project", taken: taken.filter((n) => n !== project.name && n !== base?.name) }) : null;
  const nameError = refused ?? check?.message ?? null;
  const set = <K extends Part>(part: K, value: Draft[K]): void => setEdits((was) => ({ ...was, [part]: value }));

  const save = (): void => {
    if (!project || !writes || check || saving) return;
    setSaving(true);
    setError(null);
    void onSave(project.slug, change)
      .then(onClose)
      .catch((err: unknown) => {
        const onName = fieldErrorOf(err, "name");
        // The sheet gone meanwhile (the page left under it): said where the owner is.
        if (!mounted.current) toast.error(err);
        else if (onName) setRefused(onName);
        else setError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => mounted.current && setSaving(false));
  };
  /** Every way out: a save on its way is waited for, a changed draft is asked about first. */
  const leave = (): boolean => {
    if (saving) return false;
    if (dirty) setLeaving(true);
    else onClose();
    return true;
  };
  const latestLeave = useRef(leave);
  latestLeave.current = leave;
  const open = project !== null;
  // Back shuts one layer: the question first, then the sheet (which asks, changed). One that shut nothing gives Back its entry again.
  useBackCloses(open && !leaving && backArmed, () => {
    if (latestLeave.current()) return;
    setBackArmed(false);
    setTimeout(() => setBackArmed(true), 0);
  });
  useBackCloses(leaving, () => setLeaving(false));
  const hue = project ? ((draft?.colour ? hueOfHex(draft.colour) : null) ?? lookOf(project.slug).hue) : 0;

  return (
    <>
    <Drawer
      open={open}
      title={project ? `Edit ${base?.name ?? project.name}` : ""}
      onClose={leave}
      backCloses={false}
      footer={
        <SheetFoot
          onCancel={leave}
          {...(check ? { held: draft?.name.trim() ? "Fix the name first." : "Give it a name first." } : {})}
          primary={
            <button type="submit" form={FORM_ID} className="btn btn--primary" disabled={saving || !writes || check !== null || refused !== null}>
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
          {elsewhere.length > 0 && (
            <p className="chatcfg-elsewhere project-edit-elsewhere" role="status">
              Changed elsewhere: {elsewhere.map((part) => PART_WORDS[part]).join(", ")}. Save keeps yours.
            </p>
          )}
          <Field label="Name" required {...(nameError ? { error: nameError } : {})} {...(draft.name.trim().length > NAME_MAX * 0.8 ? { meta: <span className="hint">{draft.name.trim().length} of {NAME_MAX} characters</span> } : {})}>
            <input
              className="kos-input"
              autoFocus={!isCoarse()}
              value={draft.name}
              aria-invalid={nameError ? true : undefined}
              onChange={(e) => {
                setRefused(null);
                set("name", e.target.value);
              }}
            />
          </Field>
          <Field label="What it is for">
            <input className="kos-input" value={draft.description} onChange={(e) => set("description", e.target.value)} />
          </Field>
          <Field label="Kind">
            <input className="kos-input" value={draft.type} placeholder="tracker" onChange={(e) => set("type", e.target.value)} />
          </Field>
          <Field
            label="Colour"
            group
            {...(draft.colour
              ? {
                  meta: (
                    <button type="button" className="btn btn--sm btn--ghost" onClick={() => set("colour", null)}>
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
                onSwatch={(h) => set("colour", hexOfHsl(h, 70, 60))}
                onPick={(hex) => set("colour", hex)}
              />
            </div>
          </Field>
          {error && <p className="ops-alert ops-alert--err">{error}</p>}
        </form>
      )}
    </Drawer>
    <Modal
      open={leaving}
      title="Discard changes?"
      size="sm"
      onClose={() => setLeaving(false)}
      footer={
        <SheetFoot
          onCancel={() => setLeaving(false)}
          cancelLabel="Keep editing"
          primary={
            <button
              type="button"
              className="btn btn--danger"
              onClick={() => {
                setLeaving(false);
                onClose();
              }}
            >
              Discard changes
            </button>
          }
        />
      }
    >
      <p className="chatcfg-leave">{touched.map((part) => PART_WORDS[part]).join(", ")}</p>
    </Modal>
    </>
  );
}
