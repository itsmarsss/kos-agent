import { Chips, clearSecretValues, GroupHead, SheetFoot, Tag, toast } from "@kos/kit";
import { useCallback, useEffect, useRef, useState, type ReactElement } from "react";

import { api, type McpServerInfo } from "./api.js";
import { Drawer } from "./Drawer.js";
import { TokenField, typedToken, useHeader } from "./mcptoken.js";
import { SwitchLine } from "./secretparts.js";
import { useVaultGate } from "./VaultGate.js";

type Floor = "safe" | "risky";

const FORM_ID = "mcp-server-form";

/** One MCP server's settings: its token, whether what it says is outside text, and which of its tools run without asking. */
export function McpServerSheet({ server, state, onClose, onSaved }: { server: McpServerInfo | undefined; state: string; onClose: () => void; onSaved: () => void }): ReactElement {
  // The one it was open on is drawn while it slides away.
  const last = useRef<McpServerInfo | undefined>(server);
  if (server) last.current = server;
  const shown = server ?? last.current;
  const [busy, setBusy] = useState(false);
  return (
    <Drawer
      open={server !== undefined}
      title={shown?.name ?? ""}
      {...(server ? { subtitle: state } : {})}
      onClose={onClose}
      footer={
        <SheetFoot
          onCancel={onClose}
          primary={
            <button type="submit" form={FORM_ID} className="btn btn--primary" disabled={busy}>
              {busy ? "Saving…" : "Save"}
            </button>
          }
        />
      }
    >
      {shown && <ServerForm key={shown.name} server={shown} onBusy={setBusy} onDone={() => {
            onSaved();
            onClose();
          }} />}
    </Drawer>
  );
}

function ServerForm({ server, onBusy, onDone }: { server: McpServerInfo; onBusy: (busy: boolean) => void; onDone: () => void }): ReactElement {
  const [untrusted, setUntrusted] = useState(server.untrusted === true);
  /** The tools moved here; the rest are as the server has them. */
  const [floors, setFloors] = useState<Record<string, Floor>>({});
  /** All ask, pressed: nothing the entry says lets a tool run unasked any more, one added later among them. */
  const [allAsk, setAllAsk] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const failed = useCallback((err: unknown) => setError(err instanceof Error ? err.message : String(err)), []);
  const { gate, run, edited } = useVaultGate(failed, "Save");
  const header = useHeader(server.token?.header);
  const form = useRef<HTMLFormElement>(null);
  const tools = (server.offers ?? []).map((t) => ({ name: t.name, about: t.about, floor: floors[t.name] ?? (allAsk ? "risky" : t.floor), changed: t.changed && floors[t.name] === undefined }));
  const someSafe = tools.some((t) => t.floor === "safe") || (server.safeAhead === true && !allAsk);

  // The token is in no state: the form says when it is typed over.
  useEffect(edited, [edited, untrusted, floors, allAsk, header.header]);

  const save = (): void => {
    setError(null);
    const token = form.current ? typedToken(form.current) : undefined;
    void run(async () => {
      onBusy(true);
      try {
        const saved = await api.changeMcpServer({ name: server.name, untrusted, tools: floors, ...(allAsk ? { allAsk } : {}), ...(token ? { token } : {}), ...(token || server.token ? { header: header.header } : {}) });
        if (form.current) clearSecretValues(form.current);
        if (saved.error) toast.error(`${server.name} saved, not connected: ${saved.error}`);
        else toast.success(`${server.name} saved`);
        onDone();
      } finally {
        onBusy(false);
      }
    });
  };

  return (
    <>
      <form
        id={FORM_ID}
        ref={form}
        className="mcp-sheet"
        autoComplete="off"
        onInput={edited}
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        {server.transport === "http" && (
          <div className="secret-fields">
            <TokenField url={server.command} set={server.token !== undefined} />
            {header.fields()}
          </div>
        )}
        <SwitchLine label="Treat what it says as outside text" on={untrusted} disabled={false} onChange={setUntrusted} />
        {tools.length > 0 && (
          <section className="section sheet-group">
            <GroupHead
              as="h3"
              title="Tools"
              count={tools.length}
              action={
                <button type="button" className="link" onClick={() => {
                    if (someSafe) setAllAsk(true);
                    setFloors(someSafe ? {} : Object.fromEntries(tools.map((t) => [t.name, "safe"])));
                  }}>
                  {someSafe ? "All ask" : "All safe"}
                </button>
              }
            />
            <ul className="mcp-tools">
              {tools.map((t) => (
                <li key={t.name}>
                  <span className="mcp-tool-name">
                    <span className="kos-mono">{t.name}</span>
                    {t.changed && <Tag>Changed</Tag>}
                    {t.about && <span className="mcp-tool-about">{t.about}</span>}
                  </span>
                  <Chips small label={t.name} options={[["risky", "Asks"], ["safe", "Safe"]] as const} selected={t.floor} onChoose={(floor: Floor) => setFloors((f) => ({ ...f, [t.name]: floor }))} />
                </li>
              ))}
            </ul>
          </section>
        )}
      </form>
      {error && (
        <p className="ops-alert ops-alert--err" role="alert">
          {error}
        </p>
      )}
      {gate}
    </>
  );
}
