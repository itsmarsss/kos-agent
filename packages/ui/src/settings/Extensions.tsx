import { RefChip, SettingRow, SettingsCard, StatusStrip, Switch, toast, useInstantSetting } from "@kos/kit";
import { clockWords, sentInClear } from "@kos/shared";
import { useCallback, useEffect, useState, type ReactElement } from "react";

import { api, type McpServerInfo, type ModuleInfo, type SkillInfo, type UpdateReply } from "../api.js";
import { noteBuiltins } from "../calendar/enabled.js";
import { McpAdd, SkillsAdd } from "../ExtensionBrowser.js";
import { McpServerSheet } from "../McpServerSheet.js";
import { PageTabs } from "../PageTabs.js";
import { hrefFor } from "../routes.js";
import { Select } from "../Select.js";
import { INNER, type InnerTab } from "../settingsindex.js";
import { matchesSkillView, skillSummary, skillViews } from "../skillviews.js";
import { FieldLine, MenuRow, type RowAction } from "./rows.js";
import { goTo } from "../navhistory.js";

type Listed<T> = { list: T[]; invalid: { name: string; reason: string }[] } | null;

/**
 * A thing in a list switched on or off: it moves at once and holds still
 * while it is written, its toast has the one live Undo, and the list is read
 * again after, so what is shown is what the host has.
 */
function EnabledSwitch({ name, on, write, reload }: { name: string; on: boolean; write: (on: boolean) => Promise<unknown>; reload: () => void }): ReactElement {
  const control = useInstantSetting({ value: on, save: (v: boolean) => write(v).then(() => v), words: (v) => `${name}: ${v ? "on" : "off"}`, onKept: reload });
  return <Switch label={name} on={control.value} disabled={control.busy} onChange={control.set} />;
}

/** Done, said; failed, said why; the list read again. */
function act(work: Promise<unknown>, done: string, reload: () => void): void {
  void work.then(() => toast.success(done), (err: unknown) => toast.error(err)).finally(reload);
}

/** Update one; when KOS asks something first, the row asks it and Update goes on from there. */
async function update(name: string, send: (name: string, yes?: string) => Promise<UpdateReply>, reload: () => void, yes?: string): Promise<RowAction | void> {
  try {
    const { ask } = await send(name, yes);
    if (ask) return { label: "Update", act: () => update(name, send, reload, ask.yes), confirm: { text: ask.text, yes: "Update" } };
    toast.success(`Updated ${name}`);
  } catch (err) {
    toast.error(err);
  }
  reload();
}

/** Skills, MCP servers and modules, each its own inner tab with its list, its Add, and Remove behind a confirm. */
export function ExtensionsTab({ sub }: { sub: InnerTab | undefined }): ReactElement {
  const on = sub ?? "skills";
  const [skills, setSkills] = useState<Listed<SkillInfo>>(null);
  const [mcp, setMcp] = useState<McpServerInfo[] | null>(null);
  const [modules, setModules] = useState<(Listed<ModuleInfo> & { builtins: { name: string; description: string; enabled: boolean }[] }) | null>(null);
  const loadSkills = useCallback(() => {
    void api.skills().then((r) => setSkills({ list: r.skills, invalid: r.invalid }), () => setSkills({ list: [], invalid: [] }));
  }, []);
  const loadMcp = useCallback(() => {
    void api.mcpServers().then((r) => setMcp(r.servers), () => setMcp((had) => had ?? []));
  }, []);
  const loadModules = useCallback(() => {
    void api.modules().then(
      (r) => {
        setModules({ list: r.modules, invalid: r.invalid, builtins: r.builtins ?? [] });
        // The calendar's nav entry and Home's strip follow its switch here at once.
        noteBuiltins(r.builtins);
      },
      () => setModules({ list: [], invalid: [], builtins: [] }),
    );
  }, []);
  useEffect(() => {
    loadSkills();
    loadMcp();
    loadModules();
  }, [loadSkills, loadMcp, loadModules]);
  useEffect(() => {
    const wait = on === "mcp" && mcp ? nextLook(mcp) : undefined;
    if (wait === undefined) return;
    const timer = setTimeout(loadMcp, wait);
    return () => clearTimeout(timer);
  }, [on, mcp, loadMcp]);
  const count = <T extends { enabled: boolean }>(list: T[] | undefined): string => (list ? `${list.filter((x) => x.enabled).length} of ${list.length} on` : "…");
  return (
    <>
      <StatusStrip
        facts={[
          { label: "Skills", value: count(skills?.list), ...(skills?.invalid.length ? { detail: `${skills.invalid.length} could not be read`, tone: "warn" as const } : {}) },
          { label: "MCP servers", value: count(mcp ?? undefined), ...(mcp?.some((m) => m.error) ? { detail: "One is not connected", tone: "warn" as const } : mcp?.some(waits) ? { detail: "One waiting", tone: "warn" as const } : {}) },
          { label: "Modules", value: count(modules ? [...modules.builtins, ...modules.list.filter((m) => !m.blueprint)] : undefined) },
        ]}
      />
      <PageTabs label="Extensions" current={on} tabs={INNER.extensions.map((t) => ({ id: t.id, label: t.label, href: hrefFor({ name: "settings", section: "extensions", sub: t.id }) }))} />
      {on === "skills" && <Skills listed={skills} reload={loadSkills} />}
      {on === "mcp" && <McpServers servers={mcp} reload={loadMcp} />}
      {on === "modules" && <Modules listed={modules} reload={loadModules} />}
    </>
  );
}

function Invalid({ list, actions }: { list: { name: string; reason: string }[]; actions?: (name: string) => RowAction[] }): ReactElement | null {
  if (!list.length) return null;
  return (
    <SettingsCard title="Could not be read">
      {list.map((bad) => (actions ? <MenuRow key={bad.name} label={bad.name} description={bad.reason} actions={actions(bad.name)} /> : <SettingRow key={bad.name} label={bad.name} description={bad.reason} />))}
    </SettingsCard>
  );
}

function Skills({ listed, reload }: { listed: Listed<SkillInfo>; reload: () => void }): ReactElement {
  const [view, setView] = useState("all");
  const list = listed?.list ?? [];
  const remove = (name: string): RowAction => ({ label: "Remove", danger: true, act: () => act(api.removeSkill(name), `Removed ${name}`, reload), confirm: { text: `Remove the skill ${name}? Its folder is deleted; ask KOS or install it again to have it back.`, yes: `Remove ${name}` } });
  return (
    <>
      <SettingsCard
        title="Skills"
        sub="KOS's own start on; ones you install start off."
        {...(list.length ? { action: <Select label="Which skills" value={view} options={skillViews(list)} onChange={setView} /> } : {})}
      >
        {listed && list.length === 0 && <SettingRow label="Nothing installed yet" />}
        {list.filter((sk) => matchesSkillView(sk, view)).map((sk) => {
          const actions: RowAction[] = [
            { label: "Open", act: () => goTo(hrefFor({ name: "files", path: sk.file })) },
            ...(sk.origin ? [{ label: "Update", act: () => update(sk.name, api.updateSkill, reload) }] : []),
            remove(sk.name),
          ];
          return (
            <MenuRow
              key={sk.name}
              label={sk.name}
              field="Skills"
              pills={<span className="tag">{sk.kind === "script" ? (sk.promoted ? "script, promoted" : "script") : "prompt"}</span>}
              description={`${skillSummary(sk.description)}${sk.projects ? ` · ${sk.projects.join(", ")}` : ""}${sk.problem ? ` · ${sk.problem}` : ""}`}
              {...(sk.origin ? { about: <span className="setting-value--mono">{sk.origin}</span> } : {})}
              actions={actions}
            >
              <EnabledSwitch name={sk.name} on={sk.enabled} write={(v) => api.setSkillEnabled(sk.name, v)} reload={reload} />
            </MenuRow>
          );
        })}
      </SettingsCard>
      <Invalid list={listed?.invalid ?? []} actions={(name) => [remove(name)]} />
      <section className="settings-card" data-field="Add a skill">
        <div className="settings-card-body"><SkillsAdd onInstalled={reload} /></div>
      </section>
    </>
  );
}

/** How long until a server's row can say something new by itself; undefined when none will. */
export function nextLook(servers: McpServerInfo[]): number | undefined {
  const due = servers.filter((s) => s.enabled && !waits(s)).flatMap((s) => (s.retryAt !== undefined ? [s.retryAt - Date.now() + 1_000] : s.connected === false && !s.error ? [2_000] : []));
  return due.length ? Math.max(2_000, Math.min(...due)) : undefined;
}

const waits = (s: McpServerInfo): boolean => s.enabled && s.approval?.state === "waiting";

/** What a server is doing, or what it waits on. */
export function serverState(s: McpServerInfo): string {
  if (!s.enabled) return "Off";
  if (s.approval?.state === "refused") return "You refused";
  if (s.approval?.state === "unreadable") return "Its approval cannot be read";
  if (waits(s)) return s.approval?.ask === undefined ? "Not approved: off and on asks" : "Waits for your yes";
  const note = s.note ? [s.note] : [];
  const next = s.retryAt === undefined ? [] : [s.retryAt - Date.now() < 60_000 ? "Trying again" : `Next try ${clockWords(s.retryAt)}`];
  if (s.error) return [`Not connected: ${s.error}`, ...next, ...note].join(" · ");
  if (!s.connected) return "Starting";
  const changed = s.offers?.filter((t) => t.changed).length ?? 0;
  const fresh = s.offers?.filter((t) => t.fresh).length ?? 0;
  const off = s.offers?.filter((t) => t.floor === "off").length ?? 0;
  return [
    `Serving ${s.tools?.length ?? 0} tool${s.tools?.length === 1 ? "" : "s"}`,
    ...(off ? [`${off} off`] : []),
    ...(changed ? [`${changed} changed`] : []),
    ...(fresh ? [`${fresh} new`] : []),
    ...(s.outside ? ["Outside the sandbox"] : []),
    ...(s.token && sentInClear(s.command) ? ["Sent unencrypted"] : []),
    ...(s.projects.length ? [s.projects.join(", ")] : []),
    ...note,
  ].join(" · ");
}

function McpServers({ servers, reload }: { servers: McpServerInfo[] | null; reload: () => void }): ReactElement {
  /** The server whose sheet is open: chosen from its row, or just added. */
  const [open, setOpen] = useState<string | null>(null);
  const shown = servers?.find((s) => s.name === open);
  return (
    <>
      <SettingsCard title="MCP servers">
        {servers?.length === 0 && <SettingRow label="Nothing connected yet" />}
        {(servers ?? []).map((s) => (
          <MenuRow
            key={s.name}
            label={s.name}
            field="MCP servers"
            pills={<span className="tag">{s.transport}</span>}
            description={serverState(s)}
            {...(waits(s) && s.approval?.ask !== undefined ? { below: <a className="btn btn--sm" href={hrefFor({ name: "inbox", id: s.approval.ask })}>Review</a> } : {})}
            about={
              <>
                <span className="setting-value--mono">{s.command}</span> · {s.risk === "safe" ? "all tools safe" : "risky: each call asks"}
                {Object.keys(s.floors).length > 0 && ` · floors: ${Object.entries(s.floors).map(([t, f]) => `${t} ${f}`).join(", ")}`}
              </>
            }
            actions={[
              ...(!s.approval || s.approval.state === "approved" ? [{ label: s.transport === "http" ? "Token and tools" : "Tools", act: () => setOpen(s.name) }] : []),
              {
                label: "Remove",
                danger: true,
                act: (token) => act(api.removeMcpServer(s.name, token), `Removed ${s.name}`, reload),
                confirm: { text: `Remove ${s.name} from mcp.json? Its tools go at once${s.transport === "stdio" ? ", and its data and sign-ins" : ""}.`, yes: `Remove ${s.name}`, ...(s.token?.own ? { also: "Delete its token too" } : {}) },
              },
            ]}
          >
            <EnabledSwitch name={s.name} on={s.enabled && s.approval?.state !== "refused"} write={(v) => api.setMcpServerEnabled(s.name, v)} reload={reload} />
          </MenuRow>
        ))}
      </SettingsCard>
      <section className="settings-card" data-field="Add a server">
        <div className="settings-card-body"><McpAdd
            onAdded={(name) => {
              reload();
              if (name) setOpen(name);
            }}
          /></div>
      </section>
      <McpServerSheet server={shown} state={shown ? serverState(shown) : ""} onClose={() => setOpen(null)} onSaved={reload} />
    </>
  );
}

/** What a module's row says of it: what it is, how it does, and what the owner may have to do for it. */
export function moduleWords(m: ModuleInfo): string {
  const plural = (n: number, what: string): string => `${n} ${what}${n === 1 ? "" : "s"}`;
  const how = m.blueprint ? `${plural(m.blueprint.schema, "schema change")}, ${plural(m.blueprint.pages, "page")}, ${plural(m.blueprint.jobs, "job")}` : m.error ? `not connected: ${m.error}` : m.connected && m.tools ? `serving ${plural(m.tools.length, "tool")}` : undefined;
  return [m.description, how, m.note].filter(Boolean).join(" · ");
}

function Modules({ listed, reload }: { listed: (Listed<ModuleInfo> & { builtins: { name: string; description: string; enabled: boolean }[] }) | null; reload: () => void }): ReactElement {
  const [source, setSource] = useState("");
  const [busy, setBusy] = useState(false);
  const [names, setNames] = useState<Record<string, string>>({});
  const install = (): void => {
    const from = source.trim();
    if (!from) return;
    setBusy(true);
    void api.installModule(from).then(
      () => {
        setSource("");
        toast.success("Module installed", { description: "Off until you switch it on." });
      },
      (err: unknown) => toast.error(err),
    ).finally(() => {
      setBusy(false);
      reload();
    });
  };
  const builtins = listed?.builtins ?? [];
  return (
    <>
      {builtins.length > 0 && (
        <SettingsCard title="Built in" sub="Off takes a part's tools away at once.">
          {builtins.map((b) => (
            <SettingRow key={b.name} label={b.name} description={b.description}>
              <EnabledSwitch name={b.name} on={b.enabled} write={(v) => api.setModuleEnabled(b.name, v)} reload={reload} />
            </SettingRow>
          ))}
        </SettingsCard>
      )}
      <SettingsCard title="Your modules" sub="A new one is off until you switch it on.">
        {listed && listed.list.length === 0 && <SettingRow label="None of your own yet" />}
        {(listed?.list ?? []).map((m) => (
          <MenuRow
            key={m.name}
            label={m.name}
            field="Your modules"
            {...(m.blueprint ? { pills: <span className="tag">blueprint</span> } : {})}
            description={moduleWords(m)}
            {...(m.origin ? { about: <span className="setting-value--mono">{m.origin}</span> } : {})}
            below={
              m.blueprint ? (
                <div className="set-instances">
                  {m.blueprint.instances.map((p) => (
                    <RefChip key={p.slug} kind="chat" href={`#/chats/project%3A${encodeURIComponent(p.slug)}`} title={`Open ${p.name}'s chat`}>
                      {p.name}
                    </RefChip>
                  ))}
                  {(m.blueprint.instancing === "multi" || m.blueprint.instances.length === 0) && (
                    <FieldLine
                      onSubmit={() => {
                        const name = (names[m.name] ?? "").trim();
                        if (!name) return;
                        act(api.instantiateModule(m.name, name).then(() => setNames((n) => ({ ...n, [m.name]: "" }))), `Made ${name}`, reload);
                      }}
                      acts={
                        <button type="submit" className="btn btn--sm" disabled={!(names[m.name] ?? "").trim()}>
                          Create
                        </button>
                      }
                    >
                      <input className="kos-input" aria-label={`A new ${m.name}`} placeholder="New, e.g. Household 2026" value={names[m.name] ?? ""} onChange={(e) => setNames((n) => ({ ...n, [m.name]: e.target.value }))} />
                    </FieldLine>
                  )}
                </div>
              ) : undefined
            }
            actions={[
              ...(m.origin ? [{ label: "Update", act: () => update(m.name, api.updateModule, reload) }] : []),
              { label: "Remove", danger: true, act: () => act(api.removeModule(m.name), `Removed ${m.name}`, reload), confirm: { text: `Remove the module ${m.name}? Its code goes; what it made stays.`, yes: `Remove ${m.name}` } },
            ]}
          >
            {!m.blueprint && <EnabledSwitch name={m.name} on={m.enabled} write={(v) => api.setModuleEnabled(m.name, v)} reload={reload} />}
          </MenuRow>
        ))}
      </SettingsCard>
      <Invalid list={listed?.invalid ?? []} />
      <SettingsCard title="Install a module">
        <div className="settings-card-body">
          <FieldLine
            onSubmit={install}
            acts={
              <button type="submit" className="btn btn--sm" disabled={busy || !source.trim()}>
                {busy ? "Installing…" : "Install"}
              </button>
            }
          >
            <input className="kos-input" aria-label="Where to install a module from" placeholder="A git URL or a folder path" value={source} onChange={(e) => setSource(e.target.value)} />
          </FieldLine>
        </div>
      </SettingsCard>
    </>
  );
}
