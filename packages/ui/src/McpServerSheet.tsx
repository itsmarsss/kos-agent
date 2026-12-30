import { Chips, clearSecretValues, Switch, Tag, toast, ValueRows, type ValueRowSpec } from "@kos/kit";
import { sentInClear } from "@kos/shared";
import { useCallback, useEffect, useRef, useState, type ReactElement } from "react";

import { api, type McpServerInfo, type ToolFloor } from "./api.js";
import { DraftDrawer, useOpening } from "./DraftDrawer.js";
import { TokenField, typedToken, useHeader } from "./mcptoken.js";
import { Select } from "./Select.js";
import { useVaultGate } from "./VaultGate.js";

/** What each tool, or all of them, is set to. */
const FLOORS = [["off", "Off"], ["risky", "Asks"], ["safe", "Safe"]] as const;
const FLOOR_OPTIONS = FLOORS.map(([value, label]) => ({ value, label }));

/** One the server does not list now cannot be Safe, as nobody has seen what it is; nor one with a `*` in its name, which would say it of all that matches. */
const NOT_SAFE = FLOOR_OPTIONS.filter((f) => f.value !== "safe");
const canBeSafe = (t: { name: string; unlisted: boolean }): boolean => !t.unlisted && !t.name.includes("*");

export interface McpServerSheetProps {
  /** The server as it is now; none, the sheet is shut. */
  server: McpServerInfo | undefined;
  state: string;
  onClose: () => void;
  onSaved: () => void;
}

/** One MCP server's settings: what it printed when it will not start, which of its tools are off or run without asking, its token, whether what it says is outside text and whether it runs outside the sandbox. */
export function McpServerSheet({ server, ...rest }: McpServerSheetProps): ReactElement | null {
  const { thing, open, opening } = useOpening(server, server?.name);
  return thing && <ServerSheet key={opening} open={open} server={thing} {...rest} />;
}

/** What the server says a tool does: one line, all of it on a press. */
function About({ text }: { text: string }): ReactElement {
  const [open, setOpen] = useState(false);
  return (
    <button type="button" className={`mcp-tool-about${open ? " is-open" : ""}`} aria-expanded={open} onClick={() => setOpen((o) => !o)}>
      <span>{text}</span>
    </button>
  );
}

/** "6 ask, 5 safe, 1 off": how many tools stand at each, none of a kind left out. */
function floorWords(floors: readonly ToolFloor[]): string {
  const of = (floor: ToolFloor): number => floors.filter((f) => f === floor).length;
  const asks = of("risky");
  return [asks && `${asks} ${asks === 1 ? "asks" : "ask"}`, of("safe") && `${of("safe")} safe`, of("off") && `${of("off")} off`].filter(Boolean).join(", ");
}

function ServerSheet({ server, state, open, onClose, onSaved }: Omit<McpServerSheetProps, "server"> & { server: McpServerInfo; open: boolean }): ReactElement {
  const [row, setRow] = useState<string | null>(null);
  /** Only what the owner set: everything else shows the server as it is now. */
  const [edits, setEdits] = useState<{ untrusted?: boolean; outside?: boolean }>({});
  /** The tools moved here; the rest are as the server has them. */
  const [floors, setFloors] = useState<Record<string, ToolFloor>>({});
  /** Each tool as it was first drawn: what the owner has seen, as they turn one off. */
  const drawn = useRef<Record<string, string>>({});
  if (row === "tools" && Object.keys(drawn.current).length === 0) drawn.current = Object.fromEntries((server.offers ?? []).flatMap((t) => (t.is ? [[t.name, t.is]] : [])));
  /** The tools moved to Safe, each as it was drawn then. */
  const [saw, setSaw] = useState<Record<string, string>>({});
  /** All ask, pressed: nothing the entry says lets a tool run unasked any more, one added later among them. */
  const [allAsk, setAllAsk] = useState(false);
  /** What KOS knows of its tools starts over from those listed now. */
  const [over, setOver] = useState(false);
  /** Whether a token is typed; the token itself is in no state. */
  const [typed, setTyped] = useState(false);
  const token = useRef<HTMLDivElement>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const failed = useCallback((err: unknown) => setError(err instanceof Error ? err.message : String(err)), []);
  const { gate, run, edited } = useVaultGate(failed, "Save");
  const header = useHeader(server.token?.header);

  const live = { untrusted: server.untrusted === true, outside: server.outside === true };
  const { untrusted, outside } = { ...live, ...edits };
  const tools = (server.offers ?? []).map((t) => ({ name: t.name, is: t.is, unlisted: t.unlisted === true, about: t.about, was: t.floor, told: t.fresh === true || t.changed === true, floor: floors[t.name] ?? (allAsk && t.floor !== "off" ? "risky" : t.floor), tag: t.unlisted ? "Not listed now" : floors[t.name] !== undefined ? undefined : t.fresh ? "New" : t.changed ? "Changed" : undefined }));
  const allOff = tools.every((t) => t.floor === "off");
  const first = tools[0]?.floor;
  // One a server that is safe ahead would add runs unasked, so all do not ask yet.
  const all = tools.every((t) => t.floor === first) && first && !(first === "risky" && server.safeAhead === true && !allAsk) ? first : null;
  const tagged = (tag: string): number => tools.filter((t) => t.tag === tag).length;

  const moved = {
    // One that is new or changed is told by being set, whatever to.
    tools: over || (allAsk && server.safeAhead === true) || tools.some((t) => t.floor !== t.was || (t.told && floors[t.name] !== undefined)),
    token: typed || (server.token !== undefined && header.touched && header.header.toLowerCase() !== server.token.header.toLowerCase()),
    untrusted: untrusted !== live.untrusted,
    outside: outside !== live.outside,
  };

  const choose = (next: Record<string, ToolFloor>): void => {
    setFloors(next);
    setSaw((was) => Object.fromEntries(tools.flatMap((t) => (next[t.name] !== "safe" ? [] : floors[t.name] === "safe" && was[t.name] ? [[t.name, was[t.name]!]] : t.is ? [[t.name, t.is]] : []))));
  };

  /** Every tool at once. One that is off stays off, unless they all are. */
  const chooseAll = (floor: ToolFloor): void => {
    if (floor !== "safe") setAllAsk(true);
    choose(Object.fromEntries(tools.map((t) => [t.name, t.floor === "off" && !allOff ? "off" : floor === "safe" && !canBeSafe(t) ? "risky" : floor])));
  };

  // The token is in no state: its field says when it is typed over.
  useEffect(edited, [edited, untrusted, outside, floors, allAsk, over, header.header]);

  const form = (): HTMLFormElement | null => token.current?.closest("form") ?? null;
  const save = (): void => {
    setError(null);
    const at = form();
    const value = at ? typedToken(at) : undefined;
    void run(async () => {
      setSaving(true);
      try {
        const seen = { ...drawn.current, ...saw };
        const saved = await api.changeMcpServer({
          name: server.name,
          ...(moved.untrusted ? { untrusted } : {}),
          ...(moved.outside ? { outside } : {}),
          ...(moved.tools ? { tools: floors, ...(Object.keys(seen).length ? { saw: seen } : {}), ...(allAsk ? { allAsk } : {}), ...(over ? { over } : {}) } : {}),
          ...(value ? { token: value } : {}),
          ...(moved.token ? { header: header.header } : {}),
        });
        if (at) clearSecretValues(at);
        if (saved.error) toast.error(`${server.name} saved, not connected: ${saved.error}`);
        else toast.success(`${server.name} saved`);
        onSaved();
        onClose();
      } finally {
        setSaving(false);
      }
    });
  };

  const rows: ValueRowSpec[] = [];
  if (server.printed) rows.push({ id: "printed", label: "Printed", value: server.printed.trimEnd().split("\n").at(-1), editor: <pre className="mcp-printed">{server.printed}</pre> });
  if (tools.length > 0) {
    const detail = [server.full && (over ? "Starts over when you save" : "Over 500 tools. New ones ask."), tagged("New") && `${tagged("New")} new`, tagged("Changed") && `${tagged("Changed")} changed`, tagged("Not listed now") && `${tagged("Not listed now")} not listed now`].filter(Boolean).join(", ");
    rows.push({
      id: "tools",
      label: "Tools",
      value: floorWords(tools.map((t) => t.floor)),
      ...(detail ? { detail } : {}),
      changed: moved.tools,
      editor: (
        <>
          <div className="mcp-all">
            <span>All</span>
            <Chips small label="All" options={FLOORS} selected={all} onChoose={chooseAll} />
          </div>
          {server.full && (
            <div className="mcp-full">
              <span role="status">{over ? "Starts over when you save" : "Over 500 tools. New ones ask."}</span>
              <button type="button" className="btn btn--sm" onClick={() => setOver((o) => !o)}>
                {over ? "Undo" : "Start over"}
              </button>
            </div>
          )}
          <ul className="mcp-tools">
            {tools.map((t) => (
              <li key={t.name}>
                <span className="mcp-tool-name">
                  <span className="kos-mono">{t.name}</span>
                  {t.tag && <Tag>{t.tag}</Tag>}
                  {t.about && <About text={t.about} />}
                </span>
                <Select label={t.name} {...(t.floor === "off" ? { className: "is-off" } : {})} options={canBeSafe(t) ? FLOOR_OPTIONS : NOT_SAFE} value={t.floor} onChange={(floor) => choose({ ...floors, [t.name]: floor as ToolFloor })} />
              </li>
            ))}
          </ul>
        </>
      ),
    });
  }
  if (server.transport === "http") {
    const set = server.token !== undefined;
    const sentAs = `Sent as ${header.header || "?"}${sentInClear(server.command) ? ", unencrypted" : ""}`;
    rows.push({
      id: "token",
      label: "Token",
      value: typed ? "New token typed" : set ? "Set" : "None",
      unset: !typed && !set,
      ...(typed || set ? { detail: sentAs } : {}),
      changed: moved.token,
      types: true,
      editor: (
        <div
          ref={token}
          className="secret-fields"
          onInput={() => {
            edited();
            const at = form();
            setTyped(at !== null && typedToken(at) !== undefined);
          }}
        >
          <TokenField url={server.command} set={set} />
          {header.fields()}
        </div>
      ),
    });
  }
  rows.push({ id: "untrusted", label: "Treat what it says as outside text", changed: moved.untrusted, toggle: <Switch label="Treat what it says as outside text" on={untrusted} onChange={(on) => setEdits((was) => ({ ...was, untrusted: on }))} /> });
  if (server.transport === "stdio") {
    rows.push({ id: "outside", label: "Run outside the sandbox", changed: moved.outside, toggle: <Switch label="Run outside the sandbox" on={outside} onChange={(on) => setEdits((was) => ({ ...was, outside: on }))} />, ...(outside ? { note: "KOS's keys are in its reach." } : {}) });
  }

  const held = moved.token && !header.ready ? "Name the header first." : null;
  return (
    <DraftDrawer
      open={open}
      title={server.name}
      subtitle={state}
      changed={rows.filter((r) => r.changed).map((r) => r.label)}
      saving={saving}
      ready={held === null}
      {...(held ? { held } : {})}
      verbs={null}
      error={error}
      onSave={save}
      onClose={onClose}
      under={gate}
    >
      <ValueRows rows={rows} open={row} onOpen={setRow} />
    </DraftDrawer>
  );
}
