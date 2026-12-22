import { Chips, Skeleton, Switch } from "@kos/kit";
import { toolWords } from "@kos/shared";
import { useCallback, useEffect, useState, type ReactElement } from "react";

import { api, type ToolInfo } from "./api.js";

/**
 * What a chat or a blob may reach, as a few plain groups with a switch each
 * (design.md: a switch, never a checkbox): "Files and folders", "The web",
 * "Memory". The scope is stored in tool families (files, browser, memory),
 * so a group's switch turns all of its families on or off, and a group with
 * only some of them on says how many; the families themselves, with what
 * each does, wait under Tool families. Everything and None are the two
 * scopes with a name. Null is the full toolkit; an empty list is no tools at
 * all, a real choice.
 */

/** Group tools by their prefix; the scope is expressed in those terms. */
export function familiesOf(tools: ToolInfo[]): string[] {
  const seen = new Set<string>();
  for (const t of tools) seen.add(familyOf(t.name));
  return [...seen].sort();
}

function familyOf(tool: string): string {
  return tool.split(".")[0] ?? tool;
}

/** The plain groups, in the order the owner thinks of them, what each is for (a tooltip's words) and the families each holds. */
export const TOOL_GROUPS: readonly { name: string; line: string; families: readonly string[] }[] = [
  { name: "Files and folders", line: "Read, write and search the workspace's files", families: ["files", "search", "export", "tex"] },
  { name: "The web", line: "Fetch pages and work in KOS's own browser", families: ["http", "browser", "sites"] },
  { name: "Memory", line: "Remember and recall what it learns", families: ["memory", "context"] },
  { name: "Schedules", line: "Set up and run things on a timer", families: ["cron"] },
  { name: "Projects and tables", line: "Projects, their tables, tasks and artifacts", families: ["systems", "sql", "tasks", "modules", "artifacts", "pages"] },
  { name: "Messages and chats", line: "Tell you things, and hand work to other chats", families: ["notify", "functions", "chats", "blobs", "discord"] },
  { name: "Run code", line: "Commands, Python, skills and background programs", families: ["shell", "python", "skills", "daemons", "builds", "danger"] },
  { name: "Secrets", line: "Use saved logins, cards and keys without seeing them", families: ["secrets", "vault", "shop"] },
  { name: "Your computer", line: "Work on a Mac or in a Chrome you paired", families: ["computer", "chrome"] },
];

const OTHER = { name: "Everything else", line: "Tools added by servers and modules" };

/** The groups the toolkit has, each with the families of it that are present; what no group names is Everything else. */
export function groupsOf(families: readonly string[]): { name: string; line: string; families: string[] }[] {
  const placed = new Set<string>();
  const groups = TOOL_GROUPS.map((g) => {
    const mine = g.families.filter((f) => families.includes(f));
    mine.forEach((f) => placed.add(f));
    return { name: g.name, line: g.line, families: mine };
  }).filter((g) => g.families.length > 0);
  const rest = families.filter((f) => !placed.has(f));
  return rest.length ? [...groups, { ...OTHER, families: rest }] : groups;
}

/** A scope in a word or two, against the toolkit's families: "Everything", "None", "4 of 9 groups". */
export function scopeWords(allow: readonly string[] | null, families: readonly string[]): string {
  if (allow === null) return "Everything";
  const groups = groupsOf(families);
  const on = groups.filter((g) => g.families.some((f) => allow.includes(f))).length;
  if (on === 0) return "None";
  return `${on} of ${groups.length} groups`;
}

/**
 * What scope `next` lets a chat reach that `base` did not, each in a word or
 * two: a group that was off by its name ("Run code"), a family added to a
 * group already on by its own ("danger in Run code").
 */
export function scopeAdds(base: readonly string[] | null, next: readonly string[] | null, families: readonly string[]): string[] {
  const had = (f: string): boolean => base === null || base.includes(f);
  const has = (f: string): boolean => next === null || next.includes(f);
  return groupsOf(families).flatMap((g) => {
    const added = g.families.filter((f) => has(f) && !had(f));
    if (added.length === 0) return [];
    return [g.families.some(had) ? `${added.join(", ")} in ${g.name}` : g.name];
  });
}

/** The toolkit as read from KOS: null while it is read, `failed` when the read was refused, `retry` to read again. */
export interface ToolsRead {
  tools: ToolInfo[] | null;
  failed: boolean;
  retry: () => void;
}

/** Reads the toolkit while `on`: a sheet that is shut asks for nothing. */
export function useTools(on = true): ToolsRead {
  const [tools, setTools] = useState<ToolInfo[] | null>(null);
  const [failed, setFailed] = useState(false);
  const read = useCallback(() => {
    setFailed(false);
    void api.tools().then(setTools, () => setFailed(true));
  }, []);
  useEffect(() => {
    if (on) read();
  }, [on, read]);
  return { tools, failed, retry: read };
}

export interface ToolPickerProps {
  read: ToolsRead;
  allow: string[] | null;
  onChange: (allow: string[] | null) => void;
}

type Preset = "all" | "none";

export function ToolPicker({ read, allow, onChange }: ToolPickerProps): ReactElement {
  const [advanced, setAdvanced] = useState(false);
  if (read.failed) {
    return (
      <p className="field-error toolpick-failed" role="alert">
        The tools could not be read.{" "}
        <button type="button" className="link" onClick={read.retry}>
          Retry
        </button>
      </p>
    );
  }
  if (read.tools === null) {
    return (
      <div className="toolpick" aria-busy="true" aria-label="Reading the tools">
        {[0, 1, 2].map((i) => (
          <div key={i} className="toolpick-row">
            <Skeleton width={`${8 + i * 2}rem`} height="0.9rem" />
          </div>
        ))}
      </div>
    );
  }
  const tools = read.tools;
  const families = familiesOf(tools);
  const groups = groupsOf(families);
  const isOn = (f: string): boolean => allow === null || allow.includes(f);
  /** Sets some families on or off; the first change to the full toolkit starts from all of it. */
  const set = (some: readonly string[], on: boolean): void => {
    const base = allow ?? families;
    onChange(on ? [...new Set([...base, ...some])] : base.filter((f) => !some.includes(f)));
  };
  const preset: Preset | null = allow === null ? "all" : allow.length === 0 ? "none" : null;
  return (
    <div className="toolpick-wrap">
      <Chips<Preset>
        label="Tools it may use"
        options={[
          ["all", "Everything"],
          ["none", "None"],
        ]}
        selected={preset}
        onChoose={(p) => onChange(p === "all" ? null : [])}
      />
      <div className="toolpick">
        {groups.map((g) => {
          const on = g.families.filter(isOn).length;
          return (
            <div key={g.name} className={`toolpick-row ${on ? "is-on" : ""}`}>
              <span className="toolpick-name toolpick-name--plain" title={g.line}>
                {g.name}
              </span>
              {on > 0 && on < g.families.length && (
                <span className="toolpick-count">
                  {on} of {g.families.length}
                </span>
              )}
              <Switch label={g.name} on={on > 0} onChange={(next) => set(g.families, next)} />
            </div>
          );
        })}
      </div>
      <button type="button" className="link sched-toggle" aria-expanded={advanced} onClick={() => setAdvanced((v) => !v)}>
        {advanced ? "Hide tool families" : "Tool families"}
      </button>
      {advanced && (
        <div className="toolpick">
          {families.map((f) => {
            const owned = tools.filter((t) => familyOf(t.name) === f);
            return (
              <div key={f} className={`toolpick-row ${isOn(f) ? "is-on" : ""}`}>
                <span className="toolpick-main">
                  <span className="toolpick-name">{f}</span>
                  <span className="toolpick-tools">{[...new Set(owned.map((t) => toolWords(t.name)))].join(", ")}</span>
                </span>
                <span className="toolpick-count">{owned.length}</span>
                <Switch label={f} on={isOn(f)} onChange={(next) => set([f], next)} />
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
