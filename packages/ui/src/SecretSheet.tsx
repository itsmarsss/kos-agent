import { useEffect, useRef, useState, type FormEvent, type ReactElement, type ReactNode } from "react";

import { Chips, Field, GroupHead, SheetFoot, clearSecretValues, readSecretValues } from "@kos/kit";
import { checkName, SECRET_KINDS, type SecretFieldName, type SecretKind, type SecretUse } from "@kos/shared";

import { fieldErrorOf } from "./api.js";
import { Drawer } from "./Drawer.js";
import { AskFields, REQUIRED, sentUse, ValueFields, WhereFields, type AskPolicy } from "./secretparts.js";
import { defaultPolicy, emptyUse, KINDS, refusal, secretsApi, valuesOf } from "./secrets.js";

/** What the owner typed elsewhere (the composer) to start a new secret with; held by the opener, never in a URL. */
export interface SecretSeed {
  kind: SecretKind;
  field: SecretFieldName;
  value: string;
}

export interface SecretSheetProps {
  open: boolean;
  /** Hands over what to start with, once: the opener gives it up as it is taken. */
  takeSeed?: () => SecretSeed | null;
  /** What KOS asked the owner to add (secrets.request): its kind and label, never a value. */
  asked?: { kind: SecretKind; label?: string };
  /** Chats a secret can be limited to. */
  conversations?: readonly { id: string; title: string }[];
  /** The labels other secrets have, so a new one is told it is taken before it is sent. */
  taken?: readonly string[];
  onClose: () => void;
  onSaved: (created: { handle: string; label: string }) => void;
}

const FORM_ID = "secret-form";

/**
 * A new secret, in a sheet from the right: its label and kind, its values
 * (write-only), where it may be used, when KOS must ask. A secret kept
 * already is changed in its pane on the Secrets page.
 */
export function SecretSheet({ open, takeSeed, asked, conversations = [], taken = [], onClose, onSaved }: SecretSheetProps): ReactElement {
  const [blocked, setBlocked] = useState(false);
  return (
    <Drawer
      open={open}
      title="New secret"
      subtitle="KOS can use it without seeing it"
      onClose={onClose}
      footer={
        <SheetFoot
          onCancel={onClose}
          primary={
            <button type="submit" form={FORM_ID} className="btn btn--primary" disabled={blocked}>
              Create
            </button>
          }
        />
      }
    >
      <SheetBody {...(takeSeed ? { takeSeed } : {})} {...(asked ? { asked } : {})} conversations={conversations} taken={taken} onBlocked={setBlocked} onSaved={onSaved} />
    </Drawer>
  );
}

function SheetBody({
  takeSeed,
  asked,
  conversations,
  taken,
  onBlocked,
  onSaved,
}: Pick<SecretSheetProps, "takeSeed" | "asked" | "onSaved"> & { conversations: readonly { id: string; title: string }[]; taken: readonly string[]; onBlocked: (blocked: boolean) => void }): ReactElement {
  // Taken once, on the first render, and let go once the fields have it.
  const seedRef = useRef<SecretSeed | null | undefined>(undefined);
  if (seedRef.current === undefined) seedRef.current = takeSeed?.() ?? null;
  const seed = seedRef.current;
  useEffect(() => {
    seedRef.current = null;
  }, []);
  const [label, setLabel] = useState(asked?.label ?? "");
  const [kind, setKind] = useState<SecretKind>(seed?.kind ?? asked?.kind ?? "login");
  const [use, setUse] = useState<SecretUse>(emptyUse());
  const [policy, setPolicy] = useState<AskPolicy>(defaultPolicy());
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  /** Said only once Create is pressed: a label or a value left empty. */
  const [tried, setTried] = useState(false);
  const [labelRefused, setLabelRefused] = useState<string | null>(null);
  const [missing, setMissing] = useState(false);
  // The one name check the server makes, as the owner types; empty is said only after a try.
  const labelCheck = checkName(label, { noun: "secret", taken });
  const labelError = labelRefused ?? (labelCheck && (labelCheck.problem !== "empty" || tried) ? labelCheck.message : null);
  const blocked = labelCheck !== null && labelCheck.problem !== "empty";
  useEffect(() => onBlocked(blocked), [blocked, onBlocked]);

  const submit = async (e: FormEvent<HTMLFormElement>): Promise<void> => {
    e.preventDefault();
    if (saving) return;
    setTried(true);
    const form = e.currentTarget;
    const lacking = !readSecretValues(form)[REQUIRED[kind]];
    setMissing(lacking);
    if (labelCheck || lacking) return;
    // Read from the fields, never into state, and cleared once saved: a refused save leaves them typed for the retry.
    const values = valuesOf(readSecretValues(form));
    setSaving(true);
    setError(null);
    try {
      const created = await secretsApi.create({ label: label.trim(), kind, values, use: sentUse(kind, use), policy: { ...policy, grants: [] } });
      clearSecretValues(form);
      onSaved({ handle: created.handle, label: label.trim() });
    } catch (err) {
      const onLabel = fieldErrorOf(err, "label");
      if (onLabel) setLabelRefused(onLabel);
      else setError(refusal(err));
    } finally {
      setSaving(false);
    }
  };

  const seedFor = (field: SecretFieldName): string | undefined => {
    const now = seedRef.current;
    return now && now.kind === kind && now.field === field ? now.value : undefined;
  };

  return (
    <form id={FORM_ID} className="secret-form" onSubmit={(e) => void submit(e)} autoComplete="off" noValidate>
      <Field label="Label" required hint="The name you will know it by." error={labelError}>
        <input
          className="kos-input"
          value={label}
          placeholder="Such as GitHub"
          autoComplete="off"
          aria-invalid={labelError !== null}
          onChange={(e) => {
            setLabelRefused(null);
            setLabel(e.target.value);
          }}
        />
      </Field>
      <Field label="Kind" group>
        <Chips options={SECRET_KINDS.map((k) => [k, KINDS[k].label] as const)} selected={kind} onChoose={setKind} label="Kind" />
      </Field>
      <SheetGroup title="Values">
        <ValueFields kind={kind} kept={null} missing={missing} seedFor={seedFor} />
      </SheetGroup>
      <SheetGroup title="Where it may be used">
        <WhereFields kind={kind} use={use} onChange={setUse} />
      </SheetGroup>
      <SheetGroup title="When KOS asks">
        <AskFields kind={kind} policy={policy} conversations={conversations} onChange={setPolicy} />
      </SheetGroup>
      {error && (
        <p className="ops-alert ops-alert--err" role="alert">
          {error}
        </p>
      )}
    </form>
  );
}

/** A titled part of the sheet: its head as every group's (GroupHead), then what it holds. */
function SheetGroup({ title, children }: { title: string; children: ReactNode }): ReactElement {
  return (
    <section className="section sheet-group">
      <GroupHead as="h3" title={title} />
      {children}
    </section>
  );
}
