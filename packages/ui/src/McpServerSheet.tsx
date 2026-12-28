import { Chips, clearSecretValues, GroupHead, SheetFoot, Tag, toast } from "@kos/kit";
import { useCallback, useEffect, useRef, useState, type ReactElement } from "react";

import { api, type McpServerInfo } from "./api.js";
import { Drawer } from "./Drawer.js";
import { TokenField, typedToken, useHeader } from "./mcptoken.js";
import { SwitchLine } from "./secretparts.js";
import { useVaultGate } from "./VaultGate.js";

type Floor = "safe" | "risky";

const FORM_ID = "mcp-server-form";

/** One MCP server's settings: its token, whether what it says is outside text, whether it runs outside the sandbox, what it printed when it will not start, and which of its tools run without asking. */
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

/** What the server says a tool does: two lines, all of it on a press. */
function About({ text }: { text: string }): ReactElement {
  const [open, setOpen] = useState(false);
  return (
    <button type="button" className={`mcp-tool-about${open ? " is-open" : ""}`} aria-expanded={open} onClick={() => setOpen((o) => !o)}>
      <span>{text}</span>
    </button>
  );
}

function ServerForm({ server, onBusy, onDone }: { server: McpServerInfo; onBusy: (busy: boolean) => void; onDone: () => void }): ReactElement {
  const [untrusted, setUntrusted] = useState(server.untrusted === true);
  const [outside, setOutside] = useState(server.outside === true);
  /** The tools moved here; the rest are as the server has them. */
  const [floors, setFloors] = useState<Record<string, Floor>>({});
  /** The tools moved to Safe, each as it was drawn then. */
  const [saw, setSaw] = useState<Record<string, string>>({});
  /** All ask, pressed: nothing the entry says lets a tool run unasked any more, one added later among them. */
  const [allAsk, setAllAsk] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const failed = useCallback((err: unknown) => setError(err instanceof Error ? err.message : String(err)), []);
  const { gate, run, edited } = useVaultGate(failed, "Save");
  const header = useHeader(server.token?.header);
  const form = useRef<HTMLFormElement>(null);
  const tools = (server.offers ?? []).map((t) => ({ name: t.name, is: t.is, about: t.about, floor: floors[t.name] ?? (allAsk ? "risky" : t.floor), changed: t.changed && floors[t.name] === undefined }));
  const someSafe = tools.some((t) => t.floor === "safe") || (server.safeAhead === true && !allAsk);

  const choose = (moved: Record<string, Floor>): void => {
    setFloors(moved);
    setSaw((was) => Object.fromEntries(tools.flatMap((t) => (moved[t.name] !== "safe" ? [] : floors[t.name] === "safe" && was[t.name] ? [[t.name, was[t.name]!]] : t.is ? [[t.name, t.is]] : []))));
  };

  // The token is in no state: the form says when it is typed over.
  useEffect(edited, [edited, untrusted, outside, floors, allAsk, header.header]);

  const save = (): void => {
    setError(null);
    const token = form.current ? typedToken(form.current) : undefined;
    void run(async () => {
      onBusy(true);
      try {
        const saved = await api.changeMcpServer({ name: server.name, untrusted, ...(server.transport === "stdio" ? { outside } : {}), tools: floors, ...(Object.keys(saw).length ? { saw } : {}), ...(allAsk ? { allAsk } : {}), ...(token ? { token } : {}), ...(token || server.token ? { header: header.header } : {}) });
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
        {server.transport === "stdio" && <SwitchLine label="Run outside the sandbox" on={outside} disabled={false} onChange={setOutside} />}
        {server.transport === "stdio" && outside && <p className="secret-warn" role="note">KOS's keys are in its reach.</p>}
        {server.printed && (
          <section className="section sheet-group">
            <GroupHead as="h3" title="What it printed" />
            <pre className="mcp-printed">{server.printed}</pre>
          </section>
        )}
        {tools.length > 0 && (
          <section className="section sheet-group">
            <GroupHead
              as="h3"
              title="Tools"
              count={tools.length}
              action={
                <button type="button" className="link" onClick={() => {
                    if (someSafe) setAllAsk(true);
                    choose(someSafe ? {} : Object.fromEntries(tools.map((t) => [t.name, "safe"])));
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
                    {t.about && <About text={t.about} />}
                  </span>
                  <Chips small label={t.name} options={[["risky", "Asks"], ["safe", "Safe"]] as const} selected={t.floor} onChoose={(floor: Floor) => choose({ ...floors, [t.name]: floor })} />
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
