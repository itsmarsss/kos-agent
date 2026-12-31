// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import { clearToasts, ToastHost } from "@kos/kit";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { api, type Behaviour, type HostFacts, type SettingsPayload } from "./api.js";
import { pushApi } from "./pwa.js";
import { secretsApi } from "./secrets.js";
import { useSettingsData } from "./settings/data.js";
import { SettingsPage } from "./SettingsPage.js";
import { TABS, type SettingsTab } from "./settingsindex.js";

vi.mock("./socket.js", () => ({ socket: { watch: () => () => undefined } }));

const retention = { maxChars: 120_000, maxToolResultChars: 20_000, maxExchanges: 40, autoTrim: true };
const MAC: HostFacts = { contained: false, platform: "darwin", finder: true, imessage: true };
const VM: HostFacts = { contained: true, platform: "linux", finder: false, imessage: false };

const payload = (host: HostFacts, name = "Ada"): SettingsPayload => ({
  workspace: "/home/ada/workspace",
  profile: { name, timezone: "UTC", ownerId: "owner_1a2b" },
  retention,
  retentionDefaults: retention,
  buildModel: null,
  halted: false,
  envPath: "/home/ada/.kos/env",
  envWritable: true,
  keysGo: "vault",
  secrets: {
    ANTHROPIC_API_KEY: { label: "Anthropic", hint: "sk-ant-…", masked: "••••4321", source: "vault" },
    OPENAI_API_KEY: { label: "OpenAI", hint: "sk-…", masked: null },
    KOS_SECRET_DISCORD: { label: "Discord bot token", hint: "", masked: "••••9QwE", source: "vault" },
    KOS_OWNER_DISCORD: { label: "Discord owner id", hint: "", masked: null },
    KOS_DASHBOARD_TOKEN: { label: "Dashboard token", hint: "", masked: "••••beef", source: "vault" },
    KOS_HOOK_SECRET: { label: "Hook secret", hint: "", masked: null },
  },
  settings: {
    KOS_PORT: { label: "Dashboard port", hint: "Where this dashboard listens.", value: "4317", group: "network" },
    KOS_SITES_PORT: { label: "Sites port", hint: "Where built sites are served.", value: "", group: "network" },
    KOS_HOST: { label: "Bind address", hint: "Where KOS listens.", value: "127.0.0.1", group: "network" },
    KOS_DISCORD_GUILD: { label: "Discord server", hint: "", value: "", group: "network" },
    KOS_ALLOWED_HOSTS: { label: "Sites KOS may reach", hint: "", value: "news.example.com, wiki.example.org", group: "access" },
  },
  sitesUrl: null,
  host,
});

const HOW: Behaviour = { engine: "api", autoFix: false, jobsPostUnasked: false, maxSteps: 10, screenSteps: 40, fixSteps: 24, selfPromptsPerHour: 10, catchUpHours: 3, agentMinutes: 15, agentTurns: 60, stallMinutes: 3, approvalMinutes: 30, approvalExpiryHours: 24, heartbeatMinutes: 0, memoryExtraction: false, smartContext: true, extractEveryChars: 6000, memoryDecideAbove: 80, undoDays: 14 };
const LIMITS = { maxSteps: [1, 100] as [number, number], catchUpHours: [0, 24] as [number, number] };

let host: HostFacts = MAC;
let onPhone = false;
let stored = "Ada";
beforeAll(() => {
  vi.stubGlobal("ResizeObserver", class { observe(): void {} unobserve(): void {} disconnect(): void {} });
  // A desk, unless a test says a phone.
  vi.stubGlobal("matchMedia", (q: string) => ({ matches: q.startsWith("(min-width") && !onPhone, media: q, addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined }));
});

beforeEach(() => {
  host = MAC;
  stored = "Ada";
  vi.spyOn(api, "settings").mockImplementation(() => Promise.resolve(payload(host, stored)));
  vi.spyOn(api, "status").mockResolvedValue({ halted: false, queueDepth: 0, crons: 0, pendingApprovals: 0 });
  vi.spyOn(api, "behaviour").mockResolvedValue({ behaviour: HOW, defaults: HOW, limits: LIMITS });
  let how = { ...HOW };
  vi.spyOn(api, "saveBehaviour").mockImplementation((b) => {
    how = { ...how, ...b, maxSteps: Math.min(b.maxSteps ?? how.maxSteps, 100) };
    return Promise.resolve({ behaviour: how });
  });
  vi.spyOn(api, "connections").mockResolvedValue({ accounts: [], primary: null, clients: { google: { problem: "not set" }, microsoft: { problem: "not set" } }, redirectUris: { google: "", microsoft: "" } } as unknown as Awaited<ReturnType<typeof api.connections>>);
  vi.spyOn(api, "devices").mockResolvedValue({ devices: [], settings: { askMinutes: 15, unattended: false, lan: false, autoUpdate: true, browser: "cloud" } });
  vi.spyOn(api, "kosFace").mockResolvedValue({ face: {} });
  vi.spyOn(api, "saveProfile").mockImplementation(({ name = stored, timezone = "UTC" }) => {
    stored = name;
    return Promise.resolve({ profile: { name, timezone } });
  });
  vi.spyOn(api, "modelSettings").mockResolvedValue({ routes: { reasoning: { provider: "custom", model: "local-large" } }, saved: {}, efforts: ["low", "high"], providers: ["anthropic", "openai", "custom"] });
  vi.spyOn(api, "availableModels").mockResolvedValue({ models: ["local-large", "local-small"] });
  vi.spyOn(api, "buildModels").mockResolvedValue({ engine: "sdk", name: "Engine One", fallback: {}, models: [{ value: "swift-1", label: "Swift 1" }, { value: "deep-2", label: "Deep 2" }] });
  vi.spyOn(api, "spend").mockResolvedValue({ days: 30, models: [], byModelDay: [], rates: {}, spent: 0, before: { cost: 0, calls: 0, complete: false }, byJob: [], dates: [], zoneUnknown: false });
  vi.spyOn(api, "ownerOnlyChannels").mockResolvedValue({ connected: false, channels: [] });
  vi.spyOn(api, "calendarSettings").mockResolvedValue({ google: { calendars: ["primary"], refreshMinutes: 15, pastDays: 7, futureDays: 60, reminders: [] }, accounts: {}, defaultReminders: [10], note: true });
  vi.spyOn(api, "browserSessions").mockResolvedValue({ on: true, current: "s1", sessions: [{ id: "s1", label: "Chrome on a laptop", createdAt: 0, lastUsedAt: 0, expiresAt: 0 }] });
  vi.spyOn(api, "permissions").mockResolvedValue({ rules: [{ id: 1, tool: "shell.run", scope: "git status", project: null, job: null, createdAt: 0, matches: true }] });
  vi.spyOn(api, "undoUsage").mockResolvedValue({ bytes: 1024, cap: 1024 ** 3 });
  vi.spyOn(api, "skills").mockResolvedValue({ skills: [{ name: "weather-brief", kind: "prompt", description: "Says the weather.", file: "skills/weather-brief/SKILL.md", enabled: true, promoted: false }], invalid: [] } as unknown as Awaited<ReturnType<typeof api.skills>>);
  vi.spyOn(api, "mcpServers").mockResolvedValue({ servers: [] });
  vi.spyOn(api, "modules").mockResolvedValue({ modules: [], invalid: [], builtins: [{ name: "calendar", description: "The calendar.", enabled: true }] });
  vi.spyOn(api, "browserSettings").mockResolvedValue({ headed: false, chrome: "", found: "/Applications/Chrome", extensions: [], search: "https://search.example/?q=%s" });
  vi.spyOn(secretsApi, "status").mockResolvedValue({ state: "locked", slots: [], scrubbed: 0 });
  vi.spyOn(secretsApi, "list").mockResolvedValue([]);
  vi.spyOn(pushApi, "list").mockResolvedValue({ publicKey: "k", browsers: [], remembers: false });
});
afterEach(() => {
  act(() => clearToasts());
  cleanup();
  vi.restoreAllMocks();
  localStorage.clear();
});

/** A row or card by the name a search finds it by. */
const field = (label: string): HTMLElement | null => [...document.querySelectorAll<HTMLElement>("[data-field]")].find((e) => e.dataset["field"] === label) ?? null;
/** The same, waited for. */
const found = (label: string): Promise<HTMLElement> =>
  waitFor(() => {
    const f = field(label);
    if (!f) throw new Error(`no ${label}`);
    return f;
  });

const page = (tab?: SettingsTab, sub?: string) =>
  render(
    <>
      <SettingsPage {...(tab ? { tab } : {})} {...(sub ? { sub } : {})} />
      <ToastHost />
    </>,
  );

describe("each tab", () => {
  /** A row each tab draws, by its label: what says the tab is there and whole. */
  const ROWS: Record<SettingsTab, string[]> = {
    general: ["Name", "Time zone", "Owner id", "Theme", "Density", "KOS's face"],
    models: ["Engine", "Build model", "Main model", "Cheap model", "Anthropic", "Your own server"],
    connections: ["Accounts"],
    devices: ["KOS asks for", "Phones on this Wi-Fi", "Show the window on this machine", "Where the address bar searches", "Update devices on their own"],
    behaviour: ["Try to fix failures on its own", "Steps in a turn", "Wait for your approval", "A build may run"],
    memory: ["Drop old messages", "Chat length KOS rereads", "Extract memory in the background", "Days a turn can be undone"],
    security: ["Dashboard token", "Bind address", "Sites KOS may reach", "Remembered approvals", "Vault", "Unlock at login"],
    extensions: ["Skills"],
    system: ["Workspace", "Show in Finder", "Restart KOS", "Halt KOS"],
  };
  for (const t of TABS) {
    it(`draws ${t.label} with its strip and rows`, async () => {
      page(t.id);
      expect(await screen.findByRole("heading", { level: 1, name: t.label })).toBeTruthy();
      await waitFor(() => expect(document.querySelector(".status-strip")).toBeTruthy());
      for (const label of ROWS[t.id]) await waitFor(() => expect([t.id, label, field(label) !== null]).toEqual([t.id, label, true]));
    });
  }

  it("opens Connections' Channels and Extensions' modules by their inner tab", async () => {
    page("connections", "channels");
    expect(await screen.findByText("Bot token")).toBeTruthy();
    expect(screen.getByText("Hook secret")).toBeTruthy();
    cleanup();
    page("extensions", "modules");
    expect(await screen.findByText("Built in")).toBeTruthy();
  });
});

describe("while the settings are read", () => {
  it("draws the bar, the rail and the tab's own crumbs at once, and holds the pane's place in the pane", async () => {
    let answer: (p: SettingsPayload) => void = () => undefined;
    vi.spyOn(api, "settings").mockImplementation(() => new Promise<SettingsPayload>((ok) => (answer = ok)));
    page("models");
    // The bar is the page's, over the rail and the pane, never a row of the grid under it.
    const bar = document.querySelector(".page-bar")!;
    expect(bar.closest(".settings-page")).toBeNull();
    expect(bar.textContent).toContain("Models");
    expect(document.querySelectorAll(".set-side .set-rail-item")).toHaveLength(TABS.length);
    expect(document.querySelector('.set-rail-item[aria-current="page"]')?.textContent).toBe("Models");
    // What waits is in the pane's own column: the strip's tiles and the cards' frames.
    const loading = screen.getByRole("status", { name: "Loading" });
    expect(loading.closest(".set-pane")).toBeTruthy();
    expect(loading.className).toBe("status-strip");
    expect(document.querySelectorAll(".set-pane > .settings-card").length).toBeGreaterThan(0);
    expect(document.querySelector(".set-side [role=status], .settings-page > [role=status]")).toBeNull();
    await act(async () => answer(payload(MAC, "Ada")));
    await found("Engine");
    expect(screen.queryByRole("status", { name: "Loading" })).toBeNull();
  });

  it("says the pane is busy, offers nothing a host may leave out, and looks for a found setting only once it is read", async () => {
    let answer: (p: SettingsPayload) => void = () => undefined;
    vi.spyOn(api, "settings").mockImplementation(() => new Promise<SettingsPayload>((ok) => (answer = ok)));
    vi.useFakeTimers({ shouldAdvanceTime: true });
    // jsdom has neither: the look names the setting's row and brings it into view.
    vi.stubGlobal("CSS", { escape: (s: string) => s, supports: () => false });
    const into = vi.fn();
    Element.prototype.scrollIntoView = into;
    try {
      location.hash = "#/settings/models?find=Engine";
      page("models");
      expect(document.querySelector(".set-pane")?.getAttribute("aria-busy")).toBe("true");
      // Whether this host has a Mac's own settings is not known yet: they are not found until it is.
      const search = screen.getAllByPlaceholderText("Search settings")[0]!;
      fireEvent.change(search, { target: { value: "show the window" } });
      expect(screen.queryByRole("option", { name: /Show the window on this machine/ })).toBeNull();
      fireEvent.change(search, { target: { value: "" } });
      // A read slower than the look's own patience (two seconds of tries) still ends at the setting.
      await act(async () => void vi.advanceTimersByTime(5000));
      await act(async () => answer(payload(MAC, "Ada")));
      await act(async () => void vi.advanceTimersByTime(600));
      const engine = await found("Engine");
      expect(engine.classList.contains("is-found")).toBe(true);
      expect(into).toHaveBeenCalled();
      expect(document.querySelector(".set-pane")?.hasAttribute("aria-busy")).toBe(false);
    } finally {
      vi.useRealTimers();
      vi.stubGlobal("CSS", undefined);
      location.hash = "";
    }
  });

  it("names each tab on a phone's list before its state is known", () => {
    vi.spyOn(api, "settings").mockImplementation(() => new Promise<SettingsPayload>(() => undefined));
    page();
    expect([...document.querySelectorAll(".set-index-list .list-row-meta")].map((e) => e.textContent)).toEqual(TABS.map((t) => t.blurb));
  });
});

describe("opened again on what it kept", () => {
  /** Opens a tab, lets it read, leaves, and opens it again with the next read of the settings held back. */
  const reopen = async (tab: SettingsTab, row: string, next?: Partial<SettingsPayload>): Promise<{ land: () => void; fail: () => void }> => {
    const first = page(tab);
    await found(row);
    await waitFor(() => expect(document.querySelector(".unconfirmed--whole")?.hasAttribute("inert")).toBe(false));
    first.unmount();
    let land = (): void => undefined;
    let fail = (): void => undefined;
    vi.mocked(api.settings).mockImplementation(
      () =>
        new Promise((ok, no) => {
          land = () => ok({ ...payload(host, stored), ...next });
          fail = () => no(new Error("offline"));
        }),
    );
    page(tab);
    // Drawn at once, from what was kept.
    expect(field(row)).toBeTruthy();
    return { land: () => land(), fail: () => fail() };
  };
  const pane = (): HTMLElement => document.querySelector<HTMLElement>(".unconfirmed--whole")!;

  it("keeps the whole pane out of reach until KOS answers, then lets go", async () => {
    const read = await reopen("security", "Sites KOS may reach");
    expect(pane().hasAttribute("inert")).toBe(true);
    expect(pane().parentElement!.getAttribute("aria-busy")).toBe("true");
    await act(async () => read.land());
    await waitFor(() => expect(pane().hasAttribute("inert")).toBe(false));
    expect(pane().parentElement!.getAttribute("aria-busy")).toBeNull();
  });

  it("never writes the allowed sites from a list KOS has not answered for", async () => {
    const save = vi.spyOn(api, "saveSettings").mockResolvedValue({} as Awaited<ReturnType<typeof api.saveSettings>>);
    // Since the last visit a site was removed elsewhere: the kept list still has it.
    const sites = { ...payload(host).settings, KOS_ALLOWED_HOSTS: { ...payload(host).settings["KOS_ALLOWED_HOSTS"]!, value: "news.example.com" } };
    const read = await reopen("security", "Sites KOS may reach", { settings: sites });
    fireEvent.click(screen.getByRole("button", { name: "Remove news.example.com" }));
    await act(async () => Promise.resolve());
    expect(save).not.toHaveBeenCalled();
    await act(async () => read.land());
    await waitFor(() => expect(screen.queryByRole("button", { name: "Remove wiki.example.org" })).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "Remove news.example.com" }));
    await waitFor(() => expect(save).toHaveBeenCalledWith({ KOS_ALLOWED_HOSTS: "" }));
  });

  it("does not say KOS runs from a kept copy: the readout waits for the answer", async () => {
    const read = await reopen("system", "Halt KOS", { halted: true });
    const strip = (): string => document.querySelector(".status-strip")!.textContent ?? "";
    expect(strip()).toContain("Checking");
    expect(strip()).not.toContain("Running");
    await act(async () => read.land());
    await waitFor(() => expect(strip()).toContain("Halted"));
  });

  it("says so when the read fails, and Retry reads again", async () => {
    const read = await reopen("system", "Halt KOS");
    await act(async () => read.fail());
    expect(await screen.findByText("Couldn't load")).toBeTruthy();
    expect(pane().hasAttribute("inert")).toBe(true);
    vi.mocked(api.settings).mockImplementation(() => Promise.resolve(payload(host, stored)));
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(pane().hasAttribute("inert")).toBe(false));
    expect(screen.queryByText("Couldn't load")).toBeNull();
  });

  it("drops kept Behaviour numbers when they cannot be read again", async () => {
    const first = renderHook(() => useSettingsData());
    await waitFor(() => expect(first.result.current.data?.how).toEqual(HOW));
    first.unmount();
    vi.mocked(api.behaviour).mockRejectedValue(new Error("offline"));
    const again = renderHook(() => useSettingsData());
    expect(again.result.current.data?.how).toEqual(HOW);
    expect(again.result.current.stale).toBe(true);
    await waitFor(() => expect(again.result.current.data?.how).toBeNull());
    expect(again.result.current.stale).toBe(false);
  });
});

describe("the rail", () => {
  it("marks the tabs that need the owner: the vault locked, Needs you counted", async () => {
    page("general");
    const rail = await screen.findByRole("navigation", { name: "Settings tabs" });
    const security = within(rail).getByRole("link", { name: /Security/ });
    await waitFor(() => expect(security.querySelector(".set-dot")).toBeTruthy());
    expect(within(rail).getByRole("link", { name: /General/ }).querySelector(".count")?.textContent).toBe("1");
    expect((await screen.findAllByText("The vault is locked")).length).toBeGreaterThan(0);
  });

  it("finds a setting by a few letters and opens its tab at it", async () => {
    const onPlace = vi.fn();
    render(<SettingsPage tab="general" onPlace={onPlace} />);
    await screen.findByRole("heading", { level: 1, name: "General" });
    const search = screen.getAllByPlaceholderText("Search settings")[0]!;
    fireEvent.change(search, { target: { value: "bot token" } });
    fireEvent.keyDown(search, { key: "Enter" });
    expect(onPlace).toHaveBeenCalledWith("connections", "channels");
  });
});

describe("one save model", () => {
  it("saves a number on Enter, shows what the host kept, and says so with Undo", async () => {
    page("behaviour");
    const steps = (await screen.findByRole("textbox", { name: "Steps in a turn" })) as HTMLInputElement;
    await waitFor(() => expect(steps.value).toBe("10"));
    fireEvent.change(steps, { target: { value: "500" } });
    fireEvent.keyDown(steps, { key: "Enter" });
    await waitFor(() => expect(api.saveBehaviour).toHaveBeenCalledWith({ maxSteps: 500 }));
    expect(await screen.findByText("Steps in a turn set to 100, the most allowed")).toBeTruthy();
    await waitFor(() => expect(steps.value).toBe("100"));
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(api.saveBehaviour).toHaveBeenLastCalledWith({ maxSteps: 10 }));
    await waitFor(() => expect(steps.value).toBe("10"));
  });

  it("sends each Behaviour change alone, so two in quick succession both hold", async () => {
    page("behaviour");
    const fix = await screen.findByRole("switch", { name: "Try to fix failures on its own" });
    await waitFor(() => expect((fix as HTMLButtonElement).disabled).toBe(false));
    const steps = screen.getByRole("textbox", { name: "Steps in a turn" });
    fireEvent.click(fix);
    fireEvent.change(steps, { target: { value: "12" } });
    fireEvent.keyDown(steps, { key: "Enter" });
    await waitFor(() => expect(api.saveBehaviour).toHaveBeenCalledTimes(2));
    expect(vi.mocked(api.saveBehaviour).mock.calls.map((c) => c[0])).toEqual([{ autoFix: true }, { maxSteps: 12 }]);
  });

  it("keeps the newer of two saves of one value when the older answers last, and an older one when the newer failed", async () => {
    const answers: (() => void)[] = [];
    const fails: ((e: Error) => void)[] = [];
    let how = { ...HOW };
    vi.spyOn(api, "saveBehaviour").mockImplementation((b) => {
      const next = { ...how, ...b };
      return new Promise((resolve, reject) => {
        answers.push(() => resolve({ behaviour: (how = next) }));
        fails.push(reject);
      });
    });
    const { result } = renderHook(() => useSettingsData());
    await waitFor(() => expect(result.current.data?.how).toBeTruthy());
    const save = (n: number): Promise<unknown> => result.current.data!.saveHow("maxSteps", n).catch(() => undefined);
    const saves = [save(20), save(30)];
    await act(async () => answers[1]!());
    await act(async () => answers[0]!());
    await act(async () => Promise.all(saves));
    // The host holds 30, the last it was sent: the answer to 20, arriving late, does not lay 20 over it.
    expect(result.current.data!.how!.maxSteps).toBe(30);
    const again = [save(40), save(50)];
    await act(async () => fails[3]!(new Error("refused")));
    await act(async () => answers[2]!());
    await act(async () => Promise.all(again));
    // The newer failed: the host holds 40, from the one it took.
    expect(result.current.data!.how!.maxSteps).toBe(40);
  });

  it("sends a name alone, never a stale time zone with it", async () => {
    page("general");
    const name = (await screen.findByRole("textbox", { name: "Name" })) as HTMLInputElement;
    fireEvent.change(name, { target: { value: "Grace" } });
    fireEvent.blur(name);
    await waitFor(() => expect(api.saveProfile).toHaveBeenCalledWith({ name: "Grace" }));
  });

  it("puts a name back when the host refuses it", async () => {
    vi.spyOn(api, "saveProfile").mockRejectedValue(new Error("the settings file is read-only"));
    page("general");
    const name = (await screen.findByRole("textbox", { name: "Name" })) as HTMLInputElement;
    fireEvent.change(name, { target: { value: "Grace" } });
    fireEvent.blur(name);
    await waitFor(() => expect(name.value).toBe("Ada"));
    expect(document.querySelector(".kos-toast--error")?.textContent).toContain("read-only");
  });

  it("has no Save on a card, no Not saved yet, and keeps write-only keys behind Replace", async () => {
    page("models");
    await screen.findByText("Provider keys");
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    expect(screen.queryByText("Not saved yet")).toBeNull();
    const save = vi.spyOn(api, "saveSettings").mockResolvedValue({ written: ["ANTHROPIC_API_KEY"], cleared: [], stored: "vault" });
    const anthropic = field("Anthropic")!;
    fireEvent.click(within(anthropic).getByRole("button", { name: "Replace" }));
    fireEvent.change(within(anthropic).getByLabelText("New Anthropic"), { target: { value: "sk-ant-new-0000" } });
    fireEvent.click(within(anthropic).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(save).toHaveBeenCalledWith({ ANTHROPIC_API_KEY: "sk-ant-new-0000" }));
  });

  it("shows the Claude Code the host reports under the engine, and no row when it reports none", async () => {
    page("models");
    await screen.findByRole("button", { name: "Build model" });
    expect(document.querySelector('[data-field="Claude Code"]')).toBeNull();
    cleanup();
    vi.spyOn(api, "status").mockResolvedValue({ halted: false, queueDepth: 0, crons: 0, pendingApprovals: 0, claudeCode: { source: "bundled", version: "9.8.7" } });
    page("models");
    const row = await waitFor(() => document.querySelector<HTMLElement>('[data-field="Claude Code"]') ?? Promise.reject(new Error("no row")));
    expect(within(row).getByText("9.8.7")).toBeTruthy();
    expect(row.previousElementSibling?.getAttribute("data-field")).toBe("Engine");
  });

  it("says on System when launchd no longer starts KOS, with the command that turns it back on, and nothing otherwise", async () => {
    page("system");
    await screen.findByText("Runs on");
    expect(screen.queryByText("Start at login")).toBeNull();
    cleanup();
    vi.spyOn(api, "status").mockResolvedValue({ halted: false, queueDepth: 0, crons: 0, pendingApprovals: 0, serviceTurnedOff: "launchctl enable gui/501/dev.kos.host" });
    page("system");
    expect(await screen.findByText("Start at login")).toBeTruthy();
    expect(screen.getByText("launchctl enable gui/501/dev.kos.host")).toBeTruthy();
  });

  it("says before the choice what each engine bills: the subscription, or the API key once one is in the host's environment", async () => {
    page("models");
    expect(await screen.findByRole("button", { name: "Engine One, your subscription" })).toBeTruthy();
    cleanup();
    const kept = payload(host, stored);
    vi.spyOn(api, "settings").mockResolvedValue({ ...kept, secrets: { ...kept.secrets, ANTHROPIC_API_KEY: { label: "Anthropic", hint: "", masked: "••••1234", source: "env" } } });
    page("models");
    expect(await screen.findByRole("button", { name: "Engine One, billed to your API key" })).toBeTruthy();
    expect(screen.queryByText(/your subscription/)).toBeNull();
  });

  it("takes the build model from the engine's own list, naming no model of its own", async () => {
    page("models");
    fireEvent.click(await screen.findByRole("button", { name: "Build model" }));
    // The engine's list arrives after the sheet opens: wait for it rather than read an empty one.
    await waitFor(() => expect(screen.getAllByRole("option").some((o) => (o.textContent ?? "").includes("Swift 1"))).toBe(true));
    const options = screen.getAllByRole("option").map((o) => o.textContent ?? "");
    expect(options.some((o) => /sonnet|opus|fable/i.test(o))).toBe(false);
  });

  it("asks before Halt, in the danger zone", async () => {
    const kill = vi.spyOn(api, "setKill").mockResolvedValue({ halted: true, queueDepth: 0, crons: 0, pendingApprovals: 0 });
    page("system");
    fireEvent.click(await screen.findByRole("button", { name: "Halt KOS" }));
    expect(kill).not.toHaveBeenCalled();
    const ask = await screen.findByRole("alertdialog");
    fireEvent.click(within(ask).getByRole("button", { name: "Halt KOS" }));
    await waitFor(() => expect(kill).toHaveBeenCalledWith(true));
  });
});

describe("on a VM", () => {
  it("leaves Mac-host rows out, says how many, and shows them on request", async () => {
    host = VM;
    page("general");
    expect(await screen.findByText(/6 Mac-only settings hidden on this VM/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Show them" }));
    cleanup();
    page("system");
    const finder = await found("Show in Finder");
    expect(finder.className).toContain("setting-row--off");
    expect(within(finder).getByText("Mac host only")).toBeTruthy();
  });

  it("hides Show in Finder and makes the network read-only, set by the VM", async () => {
    host = VM;
    page("system");
    await screen.findByRole("button", { name: "Restart KOS" });
    expect(field("Show in Finder")).toBeNull();
    cleanup();
    page("devices");
    await found("KOS asks for");
    // KOS's own Chrome is a Mac host's: none of its rows, and no empty card for them.
    for (const label of ["Show the window on this machine", "Where the address bar searches", "Restart the browser"]) expect(field(label)).toBeNull();
    expect(screen.queryByRole("heading", { name: "Browser" })).toBeNull();
    cleanup();
    page("security");
    const bind = await found("Bind address");
    expect(within(bind).getByText("Set by the VM")).toBeTruthy();
    expect(within(bind).queryByRole("textbox")).toBeNull();
    const unlock = field("Unlock at login")!;
    expect(unlock.className).toContain("setting-row--off");
    expect(unlock.textContent).toContain("On this VM it opens with its passphrase");
  });
});

describe("on a phone", () => {
  beforeEach(() => {
    onPhone = true;
  });
  afterEach(() => {
    onPhone = false;
  });

  it("lists the tabs as a page with a line of state each, and each opens with a way back", async () => {
    page();
    expect(await screen.findByRole("navigation", { name: "All settings" })).toBeTruthy();
    expect(document.querySelector(".set-pane")).toBeNull();
    const index = document.querySelector(".set-index-list")!;
    expect([...index.querySelectorAll("a")].map((a) => a.getAttribute("href"))).toEqual(TABS.map((t) => `#/settings/${t.id}`));
    await waitFor(() => expect(index.textContent).toContain("Vault locked"));
    cleanup();
    page("security");
    expect((await screen.findByRole("link", { name: "Settings" })).getAttribute("href")).toBe("#/settings");
  });
});
