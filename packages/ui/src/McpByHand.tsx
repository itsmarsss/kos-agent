import { clearSecretValues, Field } from "@kos/kit";
import { useCallback, useEffect, useId, useRef, useState, type FormEvent, type ReactElement } from "react";

import { api } from "./api.js";
import { TokenField, typedToken, useHeader } from "./mcptoken.js";
import { SwitchLine } from "./secretparts.js";
import { isCoarse } from "./touch.js";
import { useVaultGate } from "./VaultGate.js";

type OnAdded = (name?: string) => void;

/** One press of Add: what it waits on or was refused for, drawn over its button, and the name of what it added. */
function useAdd(onAdded: OnAdded, button: string): { busy: boolean; said: ReactElement; add: (send: () => Promise<{ added: string[] }>, clear: () => void) => void; edited: () => void } {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const failed = useCallback((err: unknown) => setError(err instanceof Error ? err.message : String(err)), []);
  const { gate, run, edited } = useVaultGate(failed, button);
  return {
    edited,
    busy,
    said: (
      <>
        {error && (
          <p className="ops-alert ops-alert--err" role="alert">
            {error}
          </p>
        )}
        {gate}
      </>
    ),
    add: (send, clear) => {
      setError(null);
      void run(async () => {
        setBusy(true);
        try {
          const { added } = await send();
          clear();
          onAdded(added.length === 1 ? added[0] : undefined);
        } finally {
          setBusy(false);
        }
      });
    },
  };
}

/** A server typed as its command or its address, or pasted as JSON; a token goes to the vault either way. */
export function McpByHand({ onAdded }: { onAdded: OnAdded }): ReactElement {
  const [name, setName] = useState("");
  const [where, setWhere] = useState("");
  /** As the owner set it; until they do, on for an address, which is somebody else's program, and off for a command, which is theirs. */
  const [outside, setOutside] = useState<boolean | null>(null);
  const [paste, setPaste] = useState(false);
  const { busy, said, add, edited } = useAdd(onAdded, "Add");
  const header = useHeader();
  const form = useRef<HTMLFormElement>(null);
  const formId = useId();
  const url = /^https?:\/\//i.test(where.trim()) ? where.trim() : null;
  const untrusted = outside ?? url !== null;

  // The token is in no state: the form says when it is typed over.
  useEffect(edited, [edited, name, where, untrusted, header.header]);

  const submit = (e: FormEvent): void => {
    e.preventDefault();
    const [command, ...args] = where.trim().split(/\s+/);
    const token = url && form.current ? typedToken(form.current) : undefined;
    const input = { name: name.trim(), server: { ...(url ? { url } : { command, args }), untrusted }, ...(token ? { token, header: header.header } : {}) };
    add(
      () => api.addMcpServer(input),
      () => {
        if (form.current) clearSecretValues(form.current);
        setName("");
        setWhere("");
        setOutside(null);
      },
    );
  };

  return (
    <div className="mcp-hand">
      <form id={formId} ref={form} className="mcp-form" autoComplete="off" onSubmit={submit} onInput={edited}>
        <Field label="Name">
          <input className="kos-input" value={name} placeholder="mail" autoComplete="off" autoCapitalize="off" autoFocus={!isCoarse()} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="Command or URL">
          <input className="kos-input" value={where} placeholder="https://mail.example.com/mcp" autoComplete="off" autoCapitalize="off" spellCheck={false} onChange={(e) => setWhere(e.target.value)} />
        </Field>
        {url && (
          <>
            <TokenField url={url} optional />
            {header.fields()}
          </>
        )}
        <SwitchLine label="Treat what it says as outside text" on={untrusted} disabled={false} onChange={setOutside} />
      </form>
      {said}
      <div className="mcp-form-acts">
        <button type="submit" form={formId} className="btn btn--primary" disabled={busy || !name.trim() || !where.trim() || !header.ready}>
          {busy ? "Adding…" : "Add"}
        </button>
        <button type="button" className="btn" aria-expanded={paste} onClick={() => setPaste((v) => !v)}>
          Paste a config
        </button>
      </div>
      {paste && <McpPaste onAdded={onAdded} />}
    </div>
  );
}

/** A server's config as its README gives it. */
function McpPaste({ onAdded }: { onAdded: OnAdded }): ReactElement {
  const [json, setJson] = useState("");
  const { busy, said, add, edited } = useAdd(onAdded, "Add from JSON");
  const formId = useId();
  useEffect(edited, [edited, json]);
  return (
    <>
      <form
        id={formId}
        className="mcp-form"
        onSubmit={(e) => {
          e.preventDefault();
          add(() => api.addMcpServer({ json: json.trim() }), () => setJson(""));
        }}
      >
        <textarea
          className="ops-textarea"
          rows={4}
          aria-label="Config as JSON"
          placeholder={'{"mcpServers": {"browser": {"command": "npx", "args": ["@playwright/mcp@latest"]}}}'}
          value={json}
          onChange={(e) => setJson(e.target.value)}
        />
      </form>
      {said}
      <button type="submit" form={formId} className="btn" disabled={busy || !json.trim()}>
        Add from JSON
      </button>
    </>
  );
}
