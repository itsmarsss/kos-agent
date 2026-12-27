import { Pill, Switch, Tag, toast, useInstantSetting } from "@kos/kit";
import { useEffect, useRef, useState, type ReactElement } from "react";

import { api, type BrowserSettings } from "../api.js";
import { DevicesPanel } from "../DevicesPanel.js";
import { useOpenTab } from "../opentab.js";
import { PhoneApp } from "../PhoneApp.js";
import { useScope, useSettings } from "./data.js";
import { Row, TextRow } from "./rows.js";
import { onMacHost } from "./scope.js";

type Draft = Pick<BrowserSettings, "headed" | "chrome" | "extensions" | "search">;
const draftOf = (b: BrowserSettings): Draft => ({ headed: b.headed, chrome: b.chrome, extensions: b.extensions, search: b.search });

/** The Macs, Chrome and phones KOS can work: the devices panel, with KOS's own Chrome in its Browser card and this phone in Phones. */
export function DevicesTab(): ReactElement {
  const { host, showHidden } = useScope();
  // What Settings read for its rail is drawn at once: the tab waits only when the page has not read it yet.
  const { devices, reloadVault } = useSettings();
  // KOS's own Chrome is a Mac host's: on a VM it has no rows, unless the owner asked to see what is left out.
  return <DevicesPanel seed={devices} onVault={reloadVault} {...(onMacHost(host) || showHidden ? { browser: <KosBrowserRows /> } : {})} phone={<PhoneApp />} />;
}

/**
 * KOS's own Chrome on this computer, apart from the owner's: its window, its
 * binary and its unpacked extensions mean something only on a Mac host, and
 * apply when it next starts. Where the address bar searches holds anywhere.
 */
function KosBrowserRows(): ReactElement {
  const [read, setRead] = useState<BrowserSettings | null>(null);
  const kept = useRef<Draft | null>(null);
  const openTab = useOpenTab();
  useEffect(() => {
    void api.browserSettings().then(
      (b) => {
        kept.current = draftOf(b);
        setRead(b);
      },
      () => setRead(null),
    );
  }, []);
  const save = <K extends keyof Draft>(key: K) => (v: Draft[K]): Promise<Draft[K]> => {
    if (!kept.current) return Promise.reject(new Error("KOS's browser is not read yet"));
    return api.saveBrowserSettings({ ...kept.current, [key]: v }).then((b) => {
      kept.current = draftOf(b);
      setRead(b);
      return draftOf(b)[key];
    });
  };
  const after = (): string => "Applies when the browser next starts.";
  const headed = useInstantSetting({ value: read?.headed ?? false, save: save("headed"), words: (on) => `KOS's browser window: ${on ? "shown" : "hidden"}`, note: after });
  const chrome = useInstantSetting({ value: read?.chrome ?? "", save: save("chrome"), words: (v) => (v ? "Chrome to run saved" : "KOS runs the first Chrome found"), note: after });
  const search = useInstantSetting({ value: read?.search ?? "", save: save("search"), words: () => "Address bar search saved" });
  const extensions = useInstantSetting<string[]>({ value: read?.extensions ?? [], save: save("extensions"), words: (list) => `Unpacked extensions: ${list.length}`, note: after, same: (a, b) => a.join("\n") === b.join("\n") });
  const [folder, setFolder] = useState("");
  const restart = (): void => {
    void api.browserRestart().then((s) => toast.success(s.attached ? "Browser restarted" : "Browser restarting", { description: "Sign-ins stay." }), (err: unknown) => toast.error(err));
  };
  return (
    <>
      <Row label="Show the window on this machine" scope="mac-host" onVm="hide" pills={<Pill tone="warn">Applies after restart</Pill>} about="Off, KOS's Chrome runs unseen and the Browser window is the only view. On, Chrome's own windows open here too: how you install from the Web Store, and where Chrome's dialogs appear.">
        <Switch label="Show the window on this machine" on={headed.value} disabled={!read} onChange={headed.set} />
      </Row>
      <TextRow label="Chrome to run" scope="mac-host" onVm="hide" mono {...(read && !read.found ? { description: "No Chrome found here: give its path." } : {})} placeholder={read?.found ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"} control={read ? chrome : null} />
      <Row
        label="Unpacked extension folders"
        wide
        scope="mac-host"
        onVm="hide"

        below={
          <div className="settings-tag-edit">
            {extensions.value.length > 0 && (
              <div className="setting-tags">
                {extensions.value.map((f) => (
                  <Tag key={f} mono remove={{ label: `Remove ${f}`, onRemove: () => extensions.set(extensions.value.filter((x) => x !== f)) }}>
                    {f}
                  </Tag>
                ))}
              </div>
            )}
            <form
              className="setting-add"
              onSubmit={(e) => {
                e.preventDefault();
                const f = folder.trim();
                setFolder("");
                if (f && !extensions.value.includes(f)) extensions.set([...extensions.value, f]);
              }}
            >
              <input className="kos-input" aria-label="An unpacked extension's folder" placeholder="/Users/you/extensions/example" spellCheck={false} value={folder} disabled={!read} onChange={(e) => setFolder(e.target.value)} />
              <button type="submit" className="btn btn--sm" disabled={!folder.trim()}>
                Add
              </button>
            </form>
          </div>
        }
      >
        {openTab && (
          <button type="button" className="btn btn--sm btn--ghost" onClick={() => void api.browserNewTab("chrome://extensions").then((r) => openTab(r.tab), (err: unknown) => toast.error(err))}>
            Open chrome://extensions
          </button>
        )}
      </Row>
      <TextRow label="Where the address bar searches" scope="mac-host" onVm="hide" mono description="%s stands for the words typed." placeholder="https://duckduckgo.com/?q=%s" control={read ? search : null} />
      <Row label="Restart the browser" scope="mac-host" onVm="hide" description="Sign-ins stay.">
        <button type="button" className="btn btn--sm" disabled={!read} onClick={restart}>
          Restart
        </button>
      </Row>
    </>
  );
}
