import { m } from "motion/react";
import { marksOfLetters } from "@kos/shared";
import { Count, ease, EmptyState, Marked, NavIcon, PageBar, pointerMoved, Row, SearchField, SettingsLoading, Unconfirmed, useOverlayScroll, usePageArrive, usePagePush, useWindowMode } from "@kos/kit";
import { useEffect, useRef, useState, type KeyboardEvent, type ReactElement } from "react";

import { useHashParam } from "./hashparams.js";
import { goBack, goTo } from "./navhistory.js";
import { hrefFor } from "./routes.js";
import { cardOf, innerOf, placeLabel, searchSettings, TABS, type InnerTab, type SettingHit, type SettingsTab } from "./settingsindex.js";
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
 * of their own, one line of state each, and a tab is pushed over it, as a
 * row's page is over its list (`usePagePush`).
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

function RailMeta({ meta }: { meta: TabMeta | null }): ReactElement | null {
  if (!meta) return null;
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
  const { data, error, stale, failed, retry } = useSettingsData();
  return <SettingsShell data={data} error={error} stale={stale} failed={failed} onRetry={retry} {...(tab ? { tab } : {})} {...(sub ? { sub } : {})} onPlace={onPlace ?? (() => undefined)} />;
}

/**
 * The bar, the rail and the pane. They are drawn before the settings are
 * read (`data` null): the tabs are known, so only the pane waits, as
 * skeletons in its own column, and nothing moves when it is read.
 */
function SettingsShell({ data, error, stale = false, failed = false, onRetry, tab, sub, onPlace }: { data: SettingsData | null; error: string | null; stale?: boolean; failed?: boolean; onRetry?: () => void; tab?: SettingsTab; sub?: string; onPlace: (tab: SettingsTab | undefined, sub?: InnerTab) => void }): ReactElement {
  const phone = useWindowMode() === "page";
  const active: SettingsTab = tab ?? "general";
  const inner = innerOf(active, sub);
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState(0);
  const [found, setFound] = useState<{ label?: string; n: number } | null>(null);
  // An address that names a setting (`?find=Upkeep`, where Memory's old tabs went) lands on it, as a search hit does.
  const [find, clearFind] = useHashParam("find");
  useEffect(() => {
    if (!find) return;
    clearFind();
    setFound({ label: find, n: Date.now() });
  }, [find, clearFind]);
  // So does one that names a card (`/settings/system/updates`).
  const card = cardOf(active, sub);
  useEffect(() => {
    if (card) setFound({ label: card, n: Date.now() });
  }, [card]);
  const paneRef = useRef<HTMLDivElement>(null);
  const paneScroll = useOverlayScroll(paneRef);
  const railRef = useRef<HTMLElement>(null);
  const railScroll = useOverlayScroll(railRef);
  /** A pane has been drawn: only a later one, a change of tab, rises in. */
  const paneShown = useRef(false);
  const arrives = usePageArrive();
  useEffect(() => {
    paneShown.current = true;
  });

  // What this host leaves out is not found either, until the owner asks to see it.
  // Unread, the host is not known yet: what a host may leave out is not offered until it is, so no hit lands on nothing.
  const hits = searchSettings(query, undefined, 12, (e) => (data ? rowState(e.scope, data.host, e.onVm, data.showHidden) === "hidden" : e.scope === "mac-host" && e.onVm !== "explain"));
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
  const read = data !== null;
  /** The tab's page is still on its way in, scrolling as itself and not yet as the window. */
  const [arriving, setArriving] = useState(false);
  useEffect(() => {
    // The look begins once the settings are read: begun before, a slow read used up its tries on a pane of skeletons.
    if (!found || !read || arriving) return;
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
      // Not drawn at this width (a tile of the strip): a link opens what it is a link to, rather than the tab scrolling to nothing.
      const leads = target.checkVisibility?.() === false ? target.closest<HTMLAnchorElement>("a[href]") : null;
      if (leads) {
        leads.click();
        return;
      }
      // Taller than the window, it is read from its top.
      target.scrollIntoView({ block: target.offsetHeight > window.innerHeight / 2 ? "start" : "center", behavior: "smooth" });
      target.classList.remove("is-found");
      void target.offsetWidth;
      target.classList.add("is-found");
      // A button or a link found is itself what to press; a row's own control otherwise.
      (target.matches("a, button, input") ? target : target.querySelector<HTMLElement>("input, select, textarea, button, [role=switch]"))?.focus({ preventScroll: true });
    };
    timer = window.setTimeout(look, 60);
    return () => window.clearTimeout(timer);
  }, [found, read, arriving]);

  const meta = (id: SettingsTab): TabMeta | null => (data ? tabMeta(id, data) : null);
  const searching = query.trim() !== "";
  const ask = (v: string): void => {
    setQuery(v);
    setPicked(0);
  };
  /** The arrows walk what was found, Enter goes to it. */
  const keys = (e: KeyboardEvent<HTMLInputElement>): void => {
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
  };
  const search = <SearchField className="set-search-input" noun="settings" value={query} onChange={ask} onKeyDown={keys} />;
  const results = (
    <div className="set-results" role="listbox" aria-label="Settings found">
      {hits.length === 0 && <EmptyState variant="inline" className="set-results-none">Nothing called that</EmptyState>}
      {hits.map((hit, i) => (
        <button
          key={`${hit.tab}:${hit.sub ?? ""}:${hit.label ?? ""}`}
          type="button"
          role="option"
          aria-selected={i === picked}
          className={`set-rail-item set-result ${i === picked ? "is-on" : ""}`}
          onPointerMove={() => pointerMoved() && setPicked(i)}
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
  const back = (): void => goBack(hrefFor({ name: "settings" }));

  /* The phone's list of tabs, the page itself until one is opened. */
  const index = (
    <div className="set-index">
      {/* A phone's search is the bar's. */}
      {!phone && (
        <div className="set-search" data-heads="">
          {search}
        </div>
      )}
      {searching ? (
        <div className="set-index-found">{results}</div>
      ) : (
        <nav aria-label="All settings">
          <ul className="list-rows set-index-list">
            {TABS.map((t) => {
              const tm = meta(t.id);
              const href = hrefFor({ name: "settings", section: t.id });
              return (
                <Row
                  key={t.id}
                  id={t.id}
                  size="two"
                  title={t.label}
                  href={href}
                  lead={<NavIcon name={`set-${t.id}`} />}
                  tone="accent"
                  // Unread, the tab's own line holds the row; its state takes the line's place.
                  meta={[tm ? tm.line : t.blurb]}
                  status={(tm?.count || tm?.dot) && <RailMeta meta={tm} />}
                  onOpen={() => goTo(href)}
                />
              );
            })}
          </ul>
        </nav>
      )}
    </div>
  );
  const pane = (
    <div className="set-page">
      {/* One bar over the rail and the pane, as every page has: Settings / the tab; back to the list of tabs is a phone's. */}
      <PageBar
        className="set-bar"
        title={tab ? label : "Settings"}
        {...(tab ? { crumbs: [{ label: "Settings", href: hrefFor({ name: "settings" }) }], back: { label: "Back to Settings", onBack: back } } : {})}
      />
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

      {!phone && index}

      <div className="set-pane-scroll" ref={paneScroll}>
        {/* Kept from an earlier visit, the pane reads as it did but nothing in it can be changed until KOS answers. */}
        <Unconfirmed when={stale && data !== null} failed={failed} whole {...(onRetry ? { onRetry } : {})}>
          {/* Keyed on the tab, so moving between them is a change you can follow. Not on the page's first frame. */}
          <m.div className="set-pane" key={active} aria-busy={data === null && !error ? true : undefined} {...arrives} {...(paneShown.current && !phone ? {} : { initial: false })} transition={ease}>
            {data ? (
              <SettingsProvider data={data}>
                <View sub={inner} />
              </SettingsProvider>
            ) : error ? (
              <p className="ops-alert ops-alert--err" role="alert">
                {error}
              </p>
            ) : (
              <SettingsLoading />
            )}

          </m.div>
        </Unconfirmed>
      </div>
    </div>
    </div>
  );

  const push = usePagePush(phone, tab !== undefined, pane);
  const { stage } = push;
  push.close.current = back;
  useEffect(() => {
    setArriving(phone && stage === "in");
    // Back on the list, what a search found is done with: the next tab opened is not searched for it.
    if (phone && stage === "list") setFound(null);
  }, [phone, stage]);
  const moving = phone && stage !== "list" && stage !== "page";
  const cls = phone ? ["list-layout list-layout--page", stage === "page" && "has-pane", moving && "is-pushing"].filter(Boolean).join(" ") : "set-layout";
  return (
    <div className={cls} ref={push.root}>
      {phone && stage !== "page" && (
        <div className="list-under" ref={push.under} {...(moving ? { inert: true, "aria-hidden": true } : {})}>
          <PageBar className="set-bar" title="Settings" search={{ value: query, onChange: ask, noun: "settings", onKeyDown: keys }} />
          {index}
        </div>
      )}
      {/* One box at every width, so a phone turned on its side keeps what is typed in the tab. */}
      <div className={`list-over${moving ? " is-floating" : ""}`} ref={push.over}>
        {phone ? push.pane : pane}
      </div>
    </div>
  );
}
