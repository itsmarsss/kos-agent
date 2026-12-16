import { RefChip, SettingRow, SettingsCard, StatusStrip, Switch, toast } from "@kos/kit";
import { useCallback, useEffect, useState, type ReactElement } from "react";

import { api, type McpServerInfo, type ModuleInfo, type SkillInfo } from "../api.js";
import { noteBuiltins } from "../calendar/enabled.js";
import { McpAdd, SkillsAdd } from "../ExtensionBrowser.js";
import { PageTabs } from "../PageHead.js";
import { hrefFor } from "../routes.js";
import { Select } from "../Select.js";
import { INNER, type InnerTab } from "../settingsindex.js";
import { matchesSkillView, skillSummary, skillViews } from "../skillviews.js";
import { MenuRow, type RowAction } from "./rows.js";

type Listed<T> = { list: T[]; invalid: { name: string; reason: string }[] } | null;

/**
 * A switch on a thing in a list, written at once: the toast says what
 * changed, with Undo, and the list is read again either way so what is shown
 * is what the host has.
 */
function flip(what: string, on: boolean, write: (on: boolean) => Promise<unknown>, reload: () => void): void {
  void write(on).then(
    () => {
      const said = toast.success(`${what}: ${on ? "on" : "off"}`, {
        action: {
          label: "Undo",
          run: () => {
            said.dismiss();
            void write(!on).then(() => toast.success(`Put back: ${what} ${on ? "off" : "on"}`), (err: unknown) => toast.error(err)).finally(reload);
          },
        },
      });
    },
    (err: unknown) => toast.error(err),
  ).finally(reload);
}

/** Done, said; failed, said why; the list read again. */
function act(work: Promise<unknown>, done: string, reload: () => void): void {
  void work.then(() => toast.success(done), (err: unknown) => toast.error(err)).finally(reload);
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
    void api.mcpServers().then((r) => setMcp(r.servers), () => setMcp([]));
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
  const count = <T extends { enabled: boolean }>(list: T[] | undefined): string => (list ? `${list.filter((x) => x.enabled).length} of ${list.length} on` : "…");
  return (
    <>
      <StatusStrip
        facts={[
          { label: "Skills", value: count(skills?.list), detail: skills?.invalid.length ? `${skills.invalid.length} could not be read` : "What KOS knows how to do", ...(skills?.invalid.length ? { tone: "warn" as const } : {}) },
          { label: "MCP servers", value: count(mcp ?? undefined), detail: mcp?.some((m) => m.error) ? "One is not connected" : "Outside tools", ...(mcp?.some((m) => m.error) ? { tone: "warn" as const } : {}) },
          { label: "Modules", value: count(modules ? [...modules.builtins, ...modules.list.filter((m) => !m.blueprint)] : undefined), detail: "Built in and your own" },
        ]}
      />
      <PageTabs label="Extensions" current={on} tabs={INNER.extensions.map((t) => ({ id: t.id, label: t.label, href: hrefFor({ name: "settings", section: "extensions", sub: t.id }) }))} />
      {on === "skills" && <Skills listed={skills} reload={loadSkills} />}
      {on === "mcp" && <McpServers servers={mcp} reload={loadMcp} />}
      {on === "modules" && <Modules listed={modules} reload={loadModules} />}
    </>
  );
}

function Invalid({ list }: { list: { name: string; reason: string }[] }): ReactElement | null {
  if (!list.length) return null;
  return (
    <SettingsCard title="Could not be read">
      {list.map((bad) => (
        <SettingRow key={bad.name} label={bad.name} description={bad.reason} />
      ))}
    </SettingsCard>
  );
}

function Skills({ listed, reload }: { listed: Listed<SkillInfo>; reload: () => void }): ReactElement {
  const [view, setView] = useState("all");
  const list = listed?.list ?? [];
  return (
    <>
      <SettingsCard
        title="Skills"
        sub="One KOS wrote is on; one you install is off until you switch it on."
        {...(list.length ? { action: <Select label="Which skills" value={view} options={skillViews(list)} onChange={setView} /> } : {})}
      >
        {listed && list.length === 0 && <SettingRow label="Nothing installed yet" description="Add one below, or ask KOS in a chat to make one." />}
        {list.filter((sk) => matchesSkillView(sk, view)).map((sk) => {
          const actions: RowAction[] = [
            { label: "Open", act: () => (window.location.hash = hrefFor({ name: "files", path: sk.file })) },
            ...(sk.origin ? [{ label: "Update", act: () => act(api.updateSkill(sk.name), `Updated ${sk.name}`, reload) }] : []),
            { label: "Remove", danger: true, act: () => act(api.removeSkill(sk.name), `Removed ${sk.name}`, reload), confirm: { text: `Remove the skill ${sk.name}? Its folder is deleted; ask KOS or install it again to have it back.`, yes: `Remove ${sk.name}` } },
          ];
          return (
            <MenuRow
              key={sk.name}
              label={sk.name}
              field="Skills"
              pills={<span className="tag">{sk.kind === "script" ? (sk.promoted ? "script, promoted" : "script") : "prompt"}</span>}
              description={`${skillSummary(sk.description)}${sk.projects ? ` · ${sk.projects.join(", ")}` : ""}`}
              {...(sk.origin ? { more: <span className="setting-value--mono">{sk.origin}</span> } : {})}
              actions={actions}
            >
              <Switch label={sk.name} on={sk.enabled} onChange={(on) => flip(sk.name, on, (v) => api.setSkillEnabled(sk.name, v), reload)} />
            </MenuRow>
          );
        })}
      </SettingsCard>
      <Invalid list={listed?.invalid ?? []} />
      <section className="settings-card" data-field="Add a skill">
        <div className="settings-card-body"><SkillsAdd onInstalled={reload} /></div>
      </section>
    </>
  );
}

function McpServers({ servers, reload }: { servers: McpServerInfo[] | null; reload: () => void }): ReactElement {
  return (
    <>
      <SettingsCard title="MCP servers" sub="Programs that give KOS more tools. KOS asks before each of a server's tools runs, until you mark that tool safe.">
        {servers?.length === 0 && <SettingRow label="Nothing connected yet" description="Add one below." />}
        {(servers ?? []).map((s) => (
          <MenuRow
            key={s.name}
            label={s.name}
            field="MCP servers"
            pills={<span className="tag">{s.transport}</span>}
            description={!s.enabled ? "Off" : s.error ? `Not connected: ${s.error}` : s.connected ? `Serving ${s.tools?.length ?? 0} tool${s.tools?.length === 1 ? "" : "s"}${s.projects.length ? ` · ${s.projects.join(", ")}` : ""}` : "Starting"}
            more={
              <>
                <span className="setting-value--mono">{s.command}</span> · {s.risk === "safe" ? "all tools safe" : "risky: each call asks"}
                {Object.keys(s.floors).length > 0 && ` · floors: ${Object.entries(s.floors).map(([t, f]) => `${t} ${f}`).join(", ")}`}
              </>
            }
            actions={[{ label: "Remove", danger: true, act: () => act(api.removeMcpServer(s.name), `Removed ${s.name}`, reload), confirm: { text: `Remove ${s.name} from mcp.json? Its tools go at once.`, yes: `Remove ${s.name}` } }]}
          >
            <Switch label={s.name} on={s.enabled} onChange={(on) => flip(s.name, on, (v) => api.setMcpServerEnabled(s.name, v), reload)} />
          </MenuRow>
        ))}
      </SettingsCard>
      <section className="settings-card" data-field="Add a server">
        <div className="settings-card-body"><McpAdd onAdded={reload} /></div>
      </section>
    </>
  );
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
        <SettingsCard title="Built in" sub="Parts of KOS you can do without. Off takes their tools away at once.">
          {builtins.map((b) => (
            <SettingRow key={b.name} label={b.name} description={b.description}>
              <Switch label={b.name} on={b.enabled} onChange={(on) => flip(b.name, on, (v) => api.setModuleEnabled(b.name, v), reload)} />
            </SettingRow>
          ))}
        </SettingsCard>
      )}
      <SettingsCard title="Your modules" sub="Add-ons with new tools, or a kind of project KOS can make again and again. A new one is off until you switch it on.">
        {listed && listed.list.length === 0 && <SettingRow label="None of your own yet" description="Ask KOS in a chat to make one, or install one below." />}
        {(listed?.list ?? []).map((m) => (
          <MenuRow
            key={m.name}
            label={m.name}
            field="Your modules"
            {...(m.blueprint ? { pills: <span className="tag">blueprint</span> } : {})}
            description={m.blueprint ? `${m.description} · ${m.blueprint.schema} schema change${m.blueprint.schema === 1 ? "" : "s"}, ${m.blueprint.pages} page${m.blueprint.pages === 1 ? "" : "s"}, ${m.blueprint.jobs} job${m.blueprint.jobs === 1 ? "" : "s"}` : m.error ? `${m.description} · not connected: ${m.error}` : m.connected && m.tools ? `${m.description} · serving ${m.tools.length} tool${m.tools.length === 1 ? "" : "s"}` : m.description}
            {...(m.origin ? { more: <span className="setting-value--mono">{m.origin}</span> } : {})}
            below={
              m.blueprint ? (
                <div className="set-instances">
                  {m.blueprint.instances.map((p) => (
                    <RefChip key={p.slug} kind="chat" href={`#/chats/project%3A${encodeURIComponent(p.slug)}`} title={`Open ${p.name}'s chat`}>
                      {p.name}
                    </RefChip>
                  ))}
                  {(m.blueprint.instancing === "multi" || m.blueprint.instances.length === 0) && (
                    <form
                      className="setting-add"
                      onSubmit={(e) => {
                        e.preventDefault();
                        const name = (names[m.name] ?? "").trim();
                        if (!name) return;
                        act(api.instantiateModule(m.name, name).then(() => setNames((n) => ({ ...n, [m.name]: "" }))), `Made ${name}`, reload);
                      }}
                    >
                      <input className="kos-input" aria-label={`A new ${m.name}`} placeholder="New instance, e.g. Household 2026" value={names[m.name] ?? ""} onChange={(e) => setNames((n) => ({ ...n, [m.name]: e.target.value }))} />
                      <button type="submit" className="btn btn--sm" disabled={!(names[m.name] ?? "").trim()}>
                        Create
                      </button>
                    </form>
                  )}
                </div>
              ) : undefined
            }
            actions={[
              ...(m.origin ? [{ label: "Update", act: () => act(api.updateModule(m.name), `Updated ${m.name}`, reload) }] : []),
              { label: "Remove", danger: true, act: () => act(api.removeModule(m.name), `Removed ${m.name}`, reload), confirm: { text: `Remove the module ${m.name}? Its code goes; what it made stays.`, yes: `Remove ${m.name}` } },
            ]}
          >
            {!m.blueprint && <Switch label={m.name} on={m.enabled} onChange={(on) => flip(m.name, on, (v) => api.setModuleEnabled(m.name, v), reload)} />}
          </MenuRow>
        ))}
      </SettingsCard>
      <Invalid list={listed?.invalid ?? []} />
      <SettingsCard title="Install a module">
        <form
          className="settings-card-body setting-add"
          onSubmit={(e) => {
            e.preventDefault();
            install();
          }}
        >
          <input className="kos-input" aria-label="Where to install a module from" placeholder="A git URL or a folder path" value={source} onChange={(e) => setSource(e.target.value)} />
          <button type="submit" className="btn btn--sm" disabled={busy || !source.trim()}>
            {busy ? "Installing…" : "Install"}
          </button>
        </form>
      </SettingsCard>
    </>
  );
}
