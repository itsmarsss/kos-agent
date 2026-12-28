import { Chips, clearSecretValues, GroupHead, SheetFoot, Tag, toast } from "@kos/kit";
import { useCallback, useEffect, useRef, useState, type ReactElement } from "react";

import { api, type McpServerInfo, type ToolFloor } from "./api.js";
import { Drawer } from "./Drawer.js";
import { TokenField, typedToken, useHeader } from "./mcptoken.js";
import { SwitchLine } from "./secretparts.js";
import { useVaultGate } from "./VaultGate.js";

/** What each tool, or all of them, is set to. */
const FLOORS = [["off", "Off"], ["risky", "Asks"], ["safe", "Safe"]] as const;

/** One the server does not list now cannot be Safe, as nobody has seen what it is; nor one with a `*` in its name, which would say it of all that matches. */
const NOT_SAFE = FLOORS.filter(([floor]) => floor !== "safe");
const canBeSafe = (t: { name: string; unlisted: boolean }): boolean => !t.unlisted && !t.name.includes("*");

const FORM_ID = "mcp-server-form";

/** One MCP server's settings: its token, whether what it says is outside text, whether it runs outside the sandbox, what it printed when it will not start, and which of its tools are off or run without asking. */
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
  const [floors, setFloors] = useState<Record<string, ToolFloor>>({});
  /** Each tool as it was first drawn: what the owner has seen, as they turn one off. */
  const drawn = useRef<Record<string, string>>({});
  if (Object.keys(drawn.current).length === 0) drawn.current = Object.fromEntries((server.offers ?? []).flatMap((t) => (t.is ? [[t.name, t.is]] : [])));
  /** The tools moved to Safe, each as it was drawn then. */
  const [saw, setSaw] = useState<Record<string, string>>({});
  /** All ask, pressed: nothing the entry says lets a tool run unasked any more, one added later among them. */
  const [allAsk, setAllAsk] = useState(false);
  /** What KOS knows of its tools starts over from those listed now. */
  const [over, setOver] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const failed = useCallback((err: unknown) => setError(err instanceof Error ? err.message : String(err)), []);
  const { gate, run, edited } = useVaultGate(failed, "Save");
  const header = useHeader(server.token?.header);
  const form = useRef<HTMLFormElement>(null);
  const tools = (server.offers ?? []).map((t) => ({ name: t.name, is: t.is, unlisted: t.unlisted === true, about: t.about, floor: floors[t.name] ?? (allAsk && t.floor !== "off" ? "risky" : t.floor), tag: t.unlisted ? "Not listed now" : floors[t.name] !== undefined ? undefined : t.fresh ? "New" : t.changed ? "Changed" : undefined }));
  const allOff = tools.every((t) => t.floor === "off");
  const first = tools[0]?.floor;
  // One a server that is safe ahead would add runs unasked, so all do not ask yet.
  const all = tools.every((t) => t.floor === first) && first && !(first === "risky" && server.safeAhead === true && !allAsk) ? first : null;

  const choose = (moved: Record<string, ToolFloor>): void => {
    setFloors(moved);
    setSaw((was) => Object.fromEntries(tools.flatMap((t) => (moved[t.name] !== "safe" ? [] : floors[t.name] === "safe" && was[t.name] ? [[t.name, was[t.name]!]] : t.is ? [[t.name, t.is]] : []))));
  };

  /** Every tool at once. One that is off stays off, unless they all are. */
  const chooseAll = (floor: ToolFloor): void => {
    if (floor !== "safe") setAllAsk(true);
    choose(Object.fromEntries(tools.map((t) => [t.name, t.floor === "off" && !allOff ? "off" : floor === "safe" && !canBeSafe(t) ? "risky" : floor])));
  };

  // The token is in no state: the form says when it is typed over.
  useEffect(edited, [edited, untrusted, outside, floors, allAsk, over, header.header]);

  const save = (): void => {
    setError(null);
    const token = form.current ? typedToken(form.current) : undefined;
    void run(async () => {
      onBusy(true);
      try {
        const seen = { ...drawn.current, ...saw };
        const saved = await api.changeMcpServer({ name: server.name, untrusted, ...(server.transport === "stdio" ? { outside } : {}), tools: floors, ...(Object.keys(seen).length ? { saw: seen } : {}), ...(allAsk ? { allAsk } : {}), ...(over ? { over } : {}), ...(token ? { token } : {}), ...(token || server.token ? { header: header.header } : {}) });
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
              action={<Chips small label="All" options={FLOORS} selected={all} onChoose={chooseAll} />}
            />
            <ul className="mcp-tools">
              {server.full && (
                <li className="mcp-full">
                  <span role="status">{over ? "Starts over when you save" : "Over 500 tools. New ones ask."}</span>
                  <button type="button" className="btn btn--sm" onClick={() => setOver((o) => !o)}>
                    {over ? "Undo" : "Start over"}
                  </button>
                </li>
              )}
              {tools.map((t) => (
                <li key={t.name}>
                  <span className="mcp-tool-name">
                    <span className="kos-mono">{t.name}</span>
                    {t.tag && <Tag>{t.tag}</Tag>}
                    {t.about && <About text={t.about} />}
                  </span>
                  <Chips small label={t.name} options={canBeSafe(t) ? FLOORS : NOT_SAFE} selected={t.floor} onChoose={(floor: ToolFloor) => choose({ ...floors, [t.name]: floor })} />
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
