import { m } from "motion/react";
import { marksOfLetters } from "@kos/shared";
import { ChevronRight, Count, ease, EmptyState, Marked, NavIcon, pageArrive, PageBar, SearchField, useOverlayScroll } from "@kos/kit";
import { useEffect, useRef, useState, type ReactElement } from "react";

import { goBack } from "./navhistory.js";
import { hrefFor } from "./routes.js";
import { innerOf, placeLabel, searchSettings, TABS, type InnerTab, type SettingHit, type SettingsTab } from "./settingsindex.js";
import { SettingsProvider, useSettingsData, type SettingsData } from "./settings/data.js";
import { tabMeta, type TabMeta } from "./settings/needs.js";
import { rowState } from "./settings/scope.js";
import { BehaviourTab } from "./settings/Behaviour.js";
import { ConnectionsTab } from "./settings/Connections.js";
import { DevicesTab } from "./settings/Devices.js";
import { ExtensionsTab } from "./settings/Extensions.js";
import { GeneralTab } from "./settings/General.js";
import { MemoryTab } from "./settings/Memory.js";
import { ModelsTab } from "./settings/Models.js";
import { SecurityTab } from "./settings/Security.js";
import { SystemTab } from "./settings/System.js";

/**
 * Everything you would otherwise have opened a dotfile to change, in nine
 * tabs. The rail says what exists and which tab needs you (a dot, a count);
 * a search finds any row by a few letters. On a phone the tabs are a page
 * of their own, one line of state each, and a tab opens with a way back.
 *
 * One save model throughout: a change is written as it is made, and its
 * toast carries Undo. Write-only secrets keep their own Save, flows keep
 * their steps, and the danger zone asks first.
 */

const TAB_VIEWS: Record<SettingsTab, (props: { sub: InnerTab | undefined }) => ReactElement> = {
  general: GeneralTab,
  models: ModelsTab,
  connections: ConnectionsTab,
  devices: DevicesTab,
  behaviour: BehaviourTab,
  memory: MemoryTab,
  security: SecurityTab,
  extensions: ExtensionsTab,
  system: SystemTab,
};

const SUBTITLES: Record<SettingsTab, string> = {
  general: "You, the look, and what needs you. Changes save as you make them; each one can be undone from its toast.",
  models: "Which models KOS thinks with, and the keys they need.",
  connections: "Everything outside KOS that it reads or talks through.",
  devices: "The computers, browsers and phones KOS can work, and how it asks for them.",
  behaviour: "Limits on what KOS does while nobody is watching.",
  memory: "What a chat rereads, what KOS remembers on its own, and how long a turn can be undone.",
  security: "Who can reach KOS, and what KOS may reach.",
  extensions: "Skills, outside tools and add-ons. Each new one is off until you switch it on.",
  system: "Where KOS runs, and restarting or halting it.",
};

function RailMeta({ meta }: { meta: TabMeta }): ReactElement | null {
  if (meta.count) return <Count n={meta.count} />;
  if (meta.dot) return <span className="set-dot" title={meta.line} aria-label={meta.line} />;
  return null;
}

export function SettingsPage({
  tab,
  sub,
  onPlace,
}: {
  /** The tab the address names; none is General at a desk and the list of tabs on a phone. */
  tab?: SettingsTab;
  sub?: string;
  onPlace?: (tab: SettingsTab | undefined, sub?: InnerTab) => void;
} = {}): ReactElement {
  const { data, error } = useSettingsData();
  if (!data) {
    return (
      <div className="settings-page">
        <PageBar title="Settings" />
        {error ? (
          <p className="ops-alert ops-alert--err" role="alert">
            {error}
          </p>
        ) : (
          <>
            <EmptyState loading itemHeight={40} />
            <EmptyState loading itemHeight={140} />
          </>
        )}
      </div>
    );
  }
  return (
    <SettingsProvider data={data}>
      <SettingsShell data={data} {...(tab ? { tab } : {})} {...(sub ? { sub } : {})} onPlace={onPlace ?? (() => undefined)} />
    </SettingsProvider>
  );
}

function SettingsShell({ data, tab, sub, onPlace }: { data: SettingsData; tab?: SettingsTab; sub?: string; onPlace: (tab: SettingsTab | undefined, sub?: InnerTab) => void }): ReactElement {
  const active: SettingsTab = tab ?? "general";
  const inner = innerOf(active, sub);
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState(0);
  const [found, setFound] = useState<{ label?: string; n: number } | null>(null);
  const paneRef = useRef<HTMLDivElement>(null);
  const paneScroll = useOverlayScroll(paneRef);
  const railRef = useRef<HTMLElement>(null);
  const railScroll = useOverlayScroll(railRef);
  /** A pane has been drawn: only a later one, a change of tab, rises in. */
  const paneShown = useRef(false);
  useEffect(() => {
    paneShown.current = true;
  });

  // What this host leaves out is not found either, until the owner asks to see it.
  const hits = searchSettings(query, undefined, 12, (e) => rowState(e.scope, data.host, e.onVm, data.showHidden) === "hidden");
  const jump = (hit: SettingHit): void => {
    setQuery("");
    setFound({ ...(hit.label ? { label: hit.label } : {}), n: Date.now() });
    onPlace(hit.tab, hit.sub);
  };
  const open = (id: SettingsTab): void => {
    setFound(null);
    onPlace(id);
  };

  // A new tab opens at its top; one a search sent you to, at the setting.
  useEffect(() => {
    if (!found && paneRef.current) paneRef.current.scrollTop = 0;
  }, [active, inner, found]);
  useEffect(() => {
    if (!found) return;
    let tries = 0;
    let timer = 0;
    // The tab may still be reading what the setting sits in; look again for a moment.
    const look = (): void => {
      const pane = paneRef.current;
      const label = found.label;
      const target = label === undefined ? pane?.querySelector<HTMLElement>(".set-pane :is(input, select, textarea, button):not([disabled])") : pane?.querySelector<HTMLElement>(`[data-field="${CSS.escape(label)}"]`);
      if (!target) {
        if (tries++ < 20) timer = window.setTimeout(look, 100);
        return;
      }
      if (label === undefined) {
        target.focus({ preventScroll: true });
        return;
      }
      // A row folded away (Advanced) is opened first, so what was found can be seen.
      for (let fold = target.closest("details"); fold; fold = fold.parentElement?.closest("details") ?? null) fold.open = true;
      target.scrollIntoView({ block: "center", behavior: "smooth" });
      target.classList.remove("is-found");
      void target.offsetWidth;
      target.classList.add("is-found");
      // A button or a link found is itself what to press; a row's own control otherwise.
      (target.matches("a, button, input") ? target : target.querySelector<HTMLElement>("input, select, textarea, button, [role=switch]"))?.focus({ preventScroll: true });
    };
    timer = window.setTimeout(look, 60);
    return () => window.clearTimeout(timer);
  }, [found]);

  const meta = (id: SettingsTab): TabMeta => tabMeta(id, data);
  const searching = query.trim() !== "";
  const search = (
    <SearchField
      className="set-search-input"
      noun="settings"
      value={query}
      onChange={(v) => {
        setQuery(v);
        setPicked(0);
      }}
      onKeyDown={(e) => {
        if (e.key === "ArrowDown" || e.key === "ArrowUp") {
          e.preventDefault();
          setPicked((p) => Math.max(0, Math.min(hits.length - 1, p + (e.key === "ArrowDown" ? 1 : -1))));
        } else if (e.key === "Enter" && hits[picked]) {
          e.preventDefault();
          jump(hits[picked]!);
        } else if (e.key === "Escape") {
          e.preventDefault();
          setQuery("");
          e.currentTarget.blur();
        }
      }}
    />
  );
  const results = (
    <div className="set-results" role="listbox" aria-label="Settings found">
      {hits.length === 0 && <EmptyState variant="inline" className="set-results-none">Nothing called that. Try another word.</EmptyState>}
      {hits.map((hit, i) => (
        <button
          key={`${hit.tab}:${hit.sub ?? ""}:${hit.label ?? ""}`}
          type="button"
          role="option"
          aria-selected={i === picked}
          className={`set-rail-item set-result ${i === picked ? "is-on" : ""}`}
          onMouseEnter={() => setPicked(i)}
          onClick={() => jump(hit)}
        >
          <span className="set-rail-label">
            <Marked text={hit.label ?? placeLabel(hit.tab)} marks={marksOfLetters(hit.marks)} />
          </span>
          <span className="set-rail-blurb">{hit.label ? placeLabel(hit.tab, hit.sub) : TABS.find((t) => t.id === hit.tab)!.blurb}</span>
        </button>
      ))}
    </div>
  );
  const View = TAB_VIEWS[active];
  const label = TABS.find((t) => t.id === active)!.label;

  return (
    <div className={`settings-page${tab ? "" : " settings-page--root"}`}>
      <div className="set-side">
        <div className="set-search">{search}</div>
        <nav className={`set-rail${searching ? " set-rail--found" : ""}`} aria-label="Settings tabs" ref={railScroll}>
          {searching
            ? results
            : TABS.map((t) => {
                const on = active === t.id;
                return (
                  <a
                    key={t.id}
                    href={hrefFor({ name: "settings", section: t.id })}
                    className={`set-rail-item${on ? " is-on" : ""}`}
                    aria-current={on ? "page" : undefined}
                    onClick={(e) => {
                      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
                      e.preventDefault();
                      open(t.id);
                    }}
                  >
                    <span className="set-rail-ico">
                      <NavIcon name={`set-${t.id}`} />
                    </span>
                    <span className="set-rail-label">{t.label}</span>
                    <span className="set-rail-meta">
                      <RailMeta meta={meta(t.id)} />
                    </span>
                  </a>
                );
              })}
        </nav>
      </div>

      {/* The phone's list of tabs, the page itself until one is opened. */}
      <div className="set-index">
        <PageBar title="Settings" />
        <div className="set-search">{search}</div>
        {searching ? (
          <div className="set-index-found">{results}</div>
        ) : (
          <nav className="settings-card set-index-list" aria-label="All settings">
            {TABS.map((t) => {
              const tm = meta(t.id);
              return (
                <a key={t.id} href={hrefFor({ name: "settings", section: t.id })}>
                  <span className="set-index-mark">
                    <NavIcon name={`set-${t.id}`} />
                  </span>
                  <span className="set-index-words">
                    <span className="set-index-name">{t.label}</span>
                    <span className="set-index-sub">{tm.line}</span>
                  </span>
                  <span className="set-index-meta">
                    <RailMeta meta={tm} />
                  </span>
                  <ChevronRight size={14} title="" />
                </a>
              );
            })}
          </nav>
        )}
      </div>

      <div className="set-pane-scroll" ref={paneScroll}>
        {/* Keyed on the tab, so moving between them is a change you can follow. Not on the page's first frame. */}
        <m.div className="set-pane" key={active} initial={paneShown.current ? pageArrive.initial : false} animate={pageArrive.animate} transition={ease}>
          {/* Back to the list of tabs is a phone's: at a desk the rail is beside it. */}
          <PageBar
            className="set-bar"
            title={label}
            crumbs={[{ label: "Settings", href: hrefFor({ name: "settings" }) }]}
            back={{ label: "Back to Settings", onBack: () => goBack(hrefFor({ name: "settings" })) }}
            details={{ about: SUBTITLES[active] }}
          />
          <View sub={inner} />
        </m.div>
      </div>
    </div>
  );
}
