import { clearSecretValues, Field } from "@kos/kit";
import { useCallback, useRef, useState, type ReactElement } from "react";

import { api } from "./api.js";
import { TokenField, typedToken, useHeader } from "./mcptoken.js";
import { SwitchLine } from "./secretparts.js";
import { isCoarse } from "./touch.js";
import { useVaultGate } from "./VaultGate.js";

/** A server typed as its command or its address, or pasted as JSON; a token goes to the vault either way. */
export function McpByHand({ onAdded }: { onAdded: (name?: string) => void }): ReactElement {
  const [name, setName] = useState("");
  const [where, setWhere] = useState("");
  const [untrusted, setUntrusted] = useState(false);
  const [json, setJson] = useState("");
  const [paste, setPaste] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const failed = useCallback((err: unknown) => setError(err instanceof Error ? err.message : String(err)), []);
  const { gate, run } = useVaultGate(failed);
  const header = useHeader();
  const form = useRef<HTMLFormElement>(null);
  const url = /^https?:\/\//i.test(where.trim()) ? where.trim() : null;

  const add = (send: () => Promise<{ added: string[] }>, clear: () => void): void => {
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
  };

  const addTyped = (): void =>
    add(
      () => {
        const [command, ...args] = where.trim().split(/\s+/);
        const token = url && form.current ? typedToken(form.current) : undefined;
        return api.addMcpServer({ name: name.trim(), server: { ...(url ? { url } : { command, args }), ...(untrusted ? { untrusted } : {}) }, ...(token ? { token, header: header.header } : {}) });
      },
      () => {
        if (form.current) clearSecretValues(form.current);
        setName("");
        setWhere("");
        setUntrusted(false);
      },
    );

  return (
    <div className="mcp-hand">
      <form
        ref={form}
        className="mcp-form"
        autoComplete="off"
        onSubmit={(e) => {
          e.preventDefault();
          addTyped();
        }}
      >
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
        <SwitchLine label="Treat what it says as outside text" on={untrusted} disabled={false} onChange={setUntrusted} />
        <div className="mcp-form-acts">
          <button type="submit" className="btn btn--primary" disabled={busy || !name.trim() || !where.trim() || !header.ready}>
            {busy ? "Adding…" : "Add"}
          </button>
        </div>
      </form>
      <button type="button" className="link ext-toggle-paste" onClick={() => setPaste((v) => !v)}>
        {paste ? "Hide the JSON box" : "Or paste a config from a README"}
      </button>
      {paste && (
        <form
          className="set-install-json"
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
          <button type="submit" className="btn btn--sm" disabled={busy || !json.trim()}>
            Add from JSON
          </button>
        </form>
      )}
      {error && (
        <p className="ops-alert ops-alert--err" role="alert">
          {error}
        </p>
      )}
      {gate}
    </div>
  );
}
