import { Chips, clearSecretValues, Field, readSecretValues, SecretField, Switch, ValueRows, type ValueRowSpec } from "@kos/kit";
import { checkName, SECRET_KINDS, type SecretFieldName, type SecretKind, type SecretUse } from "@kos/shared";
import { useCallback, useLayoutEffect, useRef, useState, type ReactElement } from "react";

import { fieldErrorOf } from "./api.js";
import { DraftDrawer, useOpening } from "./DraftDrawer.js";
import { Select } from "./Select.js";
import { ASK_CHOICES, askOptions, BillingFields, ChatPicks, FEW, NO_HOST, ownPlaces, REQUIRED, sentUse, SwitchLine, UNATTENDED, ValueFields, WhereFields, whereWords, type AskPolicy } from "./secretparts.js";
import { defaultPolicy, emptyUse, FIELD_LABEL, KINDS, refusal, secretsApi, valuesOf } from "./secrets.js";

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

/**
 * A new secret, in a sheet from the right: its label, its kind and the
 * values it cannot do without, then the rest as rows (docs/components.md,
 * Rows first): where it may be used, when KOS must ask, what few need. A
 * secret kept already is changed in its pane on the Secrets page.
 */
export function SecretSheet({ open: wanted, ...rest }: SecretSheetProps): ReactElement | null {
  const { thing, open, opening } = useOpening(wanted ? true : null, wanted ? "new" : undefined);
  return thing ? <NewSecretSheet key={opening} open={open} {...rest} /> : null;
}

function NewSecretSheet({ open, takeSeed, asked, conversations = [], taken = [], onClose, onSaved }: SecretSheetProps): ReactElement {
  // Taken once, on the first render, and let go once the fields have it.
  const seedRef = useRef<SecretSeed | null | undefined>(undefined);
  if (seedRef.current === undefined) seedRef.current = takeSeed?.() ?? null;
  const [label, setLabel] = useState(asked?.label ?? "");
  const [kind, setKind] = useState<SecretKind>(seedRef.current?.kind ?? asked?.kind ?? "login");
  const [use, setUse] = useState<SecretUse>(emptyUse());
  const [policy, setPolicy] = useState<AskPolicy>(defaultPolicy());
  const [row, setRow] = useState<string | null>(null);
  /** The fields that hold something, by name; what they hold is in no state. */
  const [typed, setTyped] = useState<ReadonlySet<string>>(new Set());
  /** The field that came with what it holds: the owner's typing only once it is changed. */
  const [given, setGiven] = useState(seedRef.current?.field);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [made, setMade] = useState<{ handle: string; label: string } | null>(null);
  /** Said only once Create is pressed: a label or a value left empty. */
  const [tried, setTried] = useState(false);
  const [labelRefused, setLabelRefused] = useState<string | null>(null);
  const [missing, setMissing] = useState(false);
  // The one name check the server makes, as the owner types; empty is said only after a try.
  const labelCheck = checkName(label, { noun: "secret", taken });
  const labelError = labelRefused ?? (labelCheck && (labelCheck.problem !== "empty" || tried) ? labelCheck.message : null);
  const blocked = labelCheck !== null && labelCheck.problem !== "empty";

  const fields = useRef<HTMLDivElement>(null);
  const form = (): HTMLFormElement | null => fields.current?.closest("form") ?? null;
  const look = useCallback(() => {
    const at = fields.current?.closest("form");
    if (at) setTyped(new Set(Object.keys(readSecretValues(at)).map((name) => name.split(".")[0]!)));
  }, []);
  // Another kind has other fields, and the first may come with something in it.
  useLayoutEffect(() => {
    look();
    seedRef.current = null;
  }, [kind, look]);

  const save = async (): Promise<void> => {
    const at = form();
    if (!at || saving) return;
    setTried(true);
    // Read from the fields, never into state, and cleared once saved: a refused save leaves them typed for the retry.
    const held = readSecretValues(at);
    const lacking = !held[REQUIRED[kind]];
    setMissing(lacking);
    if (labelCheck || lacking) return;
    setSaving(true);
    setError(null);
    try {
      const created = await secretsApi.create({ label: label.trim(), kind, values: valuesOf(held), use: sentUse(kind, ownPlaces(kind, use)), policy: { ...policy, grants: [] } });
      clearSecretValues(at);
      setMade({ handle: created.handle, label: label.trim() });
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

  const places = whereWords(kind, use);
  const rows: ValueRowSpec[] = [
    {
      id: "where",
      label: "Used on",
      value: places.length ? places.join(", ") : "Nowhere yet",
      unset: places.length === 0,
      ...(kind === "apikey" && use.http.hosts.length === 0 && !use.mcp?.servers.length ? { detail: NO_HOST } : {}),
      editor: <WhereFields kind={kind} use={use} onChange={setUse} />,
    },
    {
      id: "ask",
      label: "KOS asks",
      control: <Select label="KOS asks" value={policy.ask} options={askOptions(kind, policy.ask).map((a) => ({ value: a, label: ASK_CHOICES[a][0], hint: ASK_CHOICES[a][1] }))} onChange={(ask) => setPolicy({ ...policy, ask: ask as AskPolicy["ask"] })} />,
    },
    ...FEW[kind].map(
      (field): ValueRowSpec => ({
        // By its kind too: a card's fields are not a key's.
        id: `${kind}-${field}`,
        label: FIELD_LABEL[field],
        rare: true,
        value: typed.has(field) ? "Typed" : "None",
        unset: !typed.has(field),
        types: true,
        editor: field === "billing" ? <BillingFields /> : <SecretField label={FIELD_LABEL[field]} name={field} plain {...(kind === "apikey" ? { placeholder: "Only for basic auth" } : {})} />,
      }),
    ),
    { id: "unattended", label: "Use it when you're not there", rare: true, toggle: <Switch label="Use it when you're not there" on={policy.unattended} onChange={(unattended) => setPolicy({ ...policy, unattended })} />, ...(policy.unattended ? { note: UNATTENDED } : {}) },
    {
      id: "chats",
      label: "Chats",
      rare: true,
      value: policy.chats === null ? "Any" : policy.chats.length === 0 ? "None yet" : policy.chats.map((id) => conversations.find((c) => c.id === id)?.title ?? id).join(", "),
      unset: policy.chats === null,
      editor: (
        <>
          <SwitchLine label="Only in some chats" on={policy.chats !== null} disabled={false} onChange={(on) => setPolicy({ ...policy, chats: on ? [] : null })} />
          {policy.chats !== null && <ChatPicks chosen={policy.chats} conversations={conversations} disabled={false} onChange={(chats) => setPolicy({ ...policy, chats })} />}
        </>
      ),
    },
  ];
  const usual = defaultPolicy();
  const changed = [
    ...(label !== (asked?.label ?? "") ? ["Label"] : []),
    ...[...typed].filter((name) => name !== given).map((name) => FIELD_LABEL[name as SecretFieldName]),
    ...(places.length ? ["Used on"] : []),
    ...(policy.ask !== usual.ask ? ["KOS asks"] : []),
    ...(policy.unattended ? ["Use it when you're not there"] : []),
    ...(policy.chats !== null ? ["Chats"] : []),
  ];

  return (
    <DraftDrawer open={open} title="New secret" changed={changed} isNew saving={saving} ready={!blocked} refused={labelError} error={error} onSave={() => void save()} after={made ? () => onSaved(made) : null} onClose={onClose}>
      <div ref={fields} className="secret-new" onInput={(e) => {
          if (given && (e.target as HTMLInputElement).name === given) setGiven(undefined);
          look();
        }}>
        <div className="draft-new">
          <Field label="Label" required error={labelError}>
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
          <ValueFields kind={kind} kept={null} few missing={missing} seedFor={seedFor} />
        </div>
        <ValueRows rows={rows} open={row} onOpen={setRow} />
      </div>
    </DraftDrawer>
  );
}
