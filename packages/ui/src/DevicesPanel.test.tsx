// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { toast } from "@kos/kit";
import { afterEach, describe, expect, it, vi } from "vitest";

import { api, type PairedDevice, type PushStatus } from "./api.js";
import { buildWords, canUpdate, copyCommand, describeDevice, DevicesPanel, pairingLink, phoneLink, pushStanding, pushWords, updateWords } from "./DevicesPanel.js";
import { secretsApi } from "./secrets.js";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const laptop: PairedDevice = {
  id: "dev_1",
  name: "Studio MacBook",
  platform: "macos",
  kind: "computer",
  pairedAt: 0,
  lastSeen: 0,
  online: true,
  consent: "device",
  permissions: { screen: true, input: true },
  os: "26.4.1",
};

describe("a paired computer, in words", () => {
  it("says where it stands and what it is missing", () => {
    expect(describeDevice(laptop)).toBe("Your computer, macOS 26.4.1, through KOS for Mac · asks on the computer");
    expect(describeDevice({ ...laptop, consent: "kos", permissions: { screen: false, input: true } })).toBe(
      "Your computer, macOS 26.4.1, through KOS for Mac · starts through your approvals · Needs Screen Recording on the computer",
    );
    expect(describeDevice({ ...laptop, online: false, lastSeen: 1_000 }, 1_000 + 3 * 3_600_000)).toBe("Offline, last seen 3h ago");
    expect(describeDevice({ ...laptop, online: false, lastSeen: null })).toMatch(/Never connected/);
    expect(describeDevice({ ...laptop, session: { conversation: "c", title: "Design", task: "export the deck", until: Date.now() + 60_000, paused: true } })).toMatch(
      /Paused by you: Design, "export the deck", until/,
    );
    expect(
      describeDevice({ ...laptop, session: { conversation: "c", title: "Design", task: "t", until: Date.now() + 60_000, paused: false, target: { kind: "window", app: "Figma" } } }),
    ).toMatch(/In use: Design, "t", in Figma, until/);
  });

  it("says a Chrome is a Chrome, that asks in Chrome and needs no grants", () => {
    const chrome: PairedDevice = { ...laptop, name: "Chrome", platform: "chrome", kind: "browser", os: "macOS", permissions: { screen: false, input: false, tabs: true } };
    expect(describeDevice(chrome)).toBe("Your own Chrome on macOS · asks in Chrome");
    expect(describeDevice({ ...chrome, online: false, lastSeen: null })).toMatch(/Pair it from KOS for Chrome/);
  });

  it("says the cloud browser is KOS's, watched in its viewer, and starts through the owner's approvals", () => {
    const cloud: PairedDevice = { ...laptop, name: "Cloud browser", platform: "chrome", kind: "browser", os: "Linux", consent: "kos", cloud: true, permissions: { screen: false, input: false, tabs: true } };
    expect(describeDevice(cloud)).toBe(
      "A Chromium on KOS's server; watch and take over in its viewer · starts through your approvals",
    );
  });

  it("says a phone is a phone that only chats, and asks for no grants", () => {
    const phone: PairedDevice = { ...laptop, name: "Pocket", platform: "ios", kind: "phone", os: "18.1", permissions: { screen: false, input: false } };
    expect(describeDevice(phone)).toBe("Your phone, iOS 18.1, through KOS for iPhone · chat only, no computer use · online");
    expect(describeDevice({ ...phone, online: false, lastSeen: null })).toMatch(/never connected$/);
  });

  it("gives a phone the Wi-Fi address, the code and the certificate to pin", () => {
    expect(phoneLink("https://192.168.1.20:4319", "K7QX-M2PA", "ab_c-")).toBe("kos-device://pair?url=https%3A%2F%2F192.168.1.20%3A4319&code=K7QX-M2PA&pin=ab_c-");
  });

  it("opens KOS for Mac with this dashboard's address and the code", () => {
    expect(pairingLink("http://127.0.0.1:4317", "K7QX-M2PA")).toBe("kos-device://pair?url=http%3A%2F%2F127.0.0.1%3A4317&code=K7QX-M2PA");
  });
});

describe("a device's build, in words", () => {
  const build = { id: "0123456789ab", commit: "b".repeat(40) };
  const chrome: PairedDevice = { ...laptop, name: "Chrome", platform: "chrome", kind: "browser", local: true, build: { ...build, id: "000000000001", commit: "a".repeat(40), builtAt: 1_000 } };

  it("names the commit that built it and when, or says it is not known", () => {
    expect(buildWords({ ...build, builtAt: 1_000 }, 1_000 + 2 * 3_600_000)).toBe("Build bbbbbbb, built 2h ago");
    expect(buildWords({ id: "0123456789ab", commit: "" })).toBe("Build 0123456789ab");
    expect(buildWords(undefined)).toBe("Build unknown");
  });

  it("says where it stands with KOS's and why, and when Update now can do anything", () => {
    expect(updateWords({ ...chrome, update: { state: "current", build } })).toEqual({ pill: "Up to date", tone: "ok" });
    const behind = { ...chrome, update: { state: "behind" as const, build, reason: "idle" as const } };
    expect(updateWords(behind)).toEqual({ pill: "Behind", tone: "warn", why: "Reloads once its side panel is idle" });
    expect(canUpdate(behind)).toBe(true);
    const mac = { ...laptop, local: true, update: { state: "behind" as const, build, reason: "signing" as const, command: "cd app && scripts/signing.sh setup" } };
    expect(updateWords(mac)?.why).toMatch(/Signing is not set up/);
    expect(canUpdate(mac)).toBe(true);
    expect(updateWords({ ...mac, update: { state: "updating", build } })).toMatchObject({ pill: "Updating", tone: "accent" });
    const phone: PairedDevice = { ...laptop, kind: "phone", platform: "ios", update: { state: "behind", build, reason: "xcode" } };
    expect(updateWords(phone)?.why).toBe("Run KOS for iPhone again from Xcode on your Mac");
    expect(canUpdate(phone)).toBe(false);
    const store = { ...chrome, update: { state: "behind" as const, build, reason: "store" as const } };
    expect(updateWords(store)?.why).toBe("Installed from the store; Chrome updates it");
    expect(canUpdate(store)).toBe(false);
    const why = "KOS can't tell this Mac is its own: remove ~/.kos/device-local.key and KOS makes another";
    const unproved = { ...mac, update: { state: "behind" as const, build, reason: "unproved" as const, detail: why } };
    expect(updateWords(unproved)).toEqual({ pill: "Behind", tone: "warn", why });
    expect(canUpdate(unproved)).toBe(false);
    expect(canUpdate({ ...behind, update: { ...behind.update, reason: "remote" } })).toBe(false);
    expect(canUpdate({ ...behind, online: false })).toBe(false);
    // A KOS for Mac from before stamps can be rebuilt here; a Chrome from before them cannot hear KOS's word.
    const unknown = { state: "unknown" as const, build, reason: "unstamped" as const };
    expect(canUpdate({ ...mac, update: unknown })).toBe(true);
    expect(canUpdate({ ...chrome, update: unknown })).toBe(false);
    expect(updateWords({ ...mac, update: { state: "behind", build, reason: "failed", detail: "errSecInternalComponent" } })?.why).toBe("The update did not finish: errSecInternalComponent");
  });
});

describe("the Devices panel", () => {
  const settings = { askMinutes: 15, unattended: false, lan: false, autoUpdate: true, browser: "cloud" };
  const removeFirst = async (): Promise<void> => {
    fireEvent.click(screen.getByRole("button", { name: /More|actions/ }));
    fireEvent.click(await screen.findByText("Remove…"));
    fireEvent.click(await screen.findByRole("button", { name: "Remove" }));
  };

  it("lets the owner keep work they did not start off their computers", async () => {
    vi.spyOn(api, "devices").mockResolvedValue({ devices: [laptop], settings: { askMinutes: 15, unattended: false, lan: false, autoUpdate: true, browser: "cloud" } });
    const set = vi.spyOn(api, "setComputerSettings").mockResolvedValue({ askMinutes: 15, unattended: true, lan: false, autoUpdate: true, browser: "cloud" });
    render(<DevicesPanel />);
    const toggle = await screen.findByRole("switch", { name: "Work you did not start may use a computer" });
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(toggle);
    expect(set).toHaveBeenCalledWith({ unattended: true });
  });

  it("lists the computers and stops a session from here", async () => {
    vi.spyOn(api, "devices").mockResolvedValue({
      devices: [{ ...laptop, session: { conversation: "c", title: "Design", task: "t", until: Date.now() + 60_000, paused: false } }],
      settings: { askMinutes: 15, unattended: false, lan: false, autoUpdate: true, browser: "cloud" },
    });
    const stop = vi.spyOn(api, "stopDevice").mockResolvedValue({ stopped: true });
    render(<DevicesPanel />);
    expect((await screen.findAllByText("Studio MacBook")).length).toBeGreaterThan(0);
    expect(screen.getByText("in use")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    expect(stop).toHaveBeenCalledWith("dev_1");
  });

  it("unpairs a Mac that can open the vault, then offers to end that with the passphrase", async () => {
    vi.spyOn(api, "devices").mockResolvedValue({ devices: [laptop], settings } as never);
    const slot = { id: "s2", name: "Studio MacBook" };
    const vault = { state: "ready", slots: ["passphrase", "device"], scrubbed: 0 } as const;
    vi.spyOn(secretsApi, "status")
      .mockResolvedValueOnce({ ...vault, slots: [...vault.slots], devices: [{ ...slot, device: "dev_1" }] })
      .mockResolvedValue({ ...vault, slots: [...vault.slots], devices: [{ ...slot, standing: "unseen" }] });
    const unpair = vi.spyOn(api, "removeDevice").mockResolvedValue({ removed: "dev_1" });
    const end = vi.spyOn(secretsApi, "removeDevice").mockResolvedValue({ state: "ready", slots: ["passphrase"], scrubbed: 0 });
    const onVault = vi.fn();
    render(<DevicesPanel onVault={onVault} />);
    await screen.findAllByText("Studio MacBook");
    await removeFirst();
    await waitFor(() => expect(unpair).toHaveBeenCalledWith("dev_1"));
    expect(await screen.findByText("Studio MacBook keeps a key to the vault.")).toBeTruthy();
    expect(end).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText(/^Passphrase/), { target: { value: "a long passphrase" } });
    fireEvent.click(screen.getByRole("button", { name: "Turn off" }));
    expect(onVault).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(end).toHaveBeenCalledWith("s2", "a long passphrase"));
    // Security, in the same Settings, hears that the key went.
    await waitFor(() => expect(onVault).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByText(/keeps a key/)).toBeNull());
  });

  it("asks the passphrase once to end a Mac's key while the vault is locked", async () => {
    vi.spyOn(api, "devices").mockResolvedValue({ devices: [laptop], settings } as never);
    const slot = { id: "s2", name: "Studio MacBook" };
    vi.spyOn(secretsApi, "status")
      .mockResolvedValueOnce({ state: "locked", slots: ["passphrase", "device"], scrubbed: 0, devices: [{ ...slot, device: "dev_1" }] })
      .mockResolvedValue({ state: "locked", slots: ["passphrase", "device"], scrubbed: 0, devices: [slot] });
    vi.spyOn(api, "removeDevice").mockResolvedValue({ removed: "dev_1" });
    const unlock = vi.spyOn(secretsApi, "unlock").mockResolvedValue({ state: "ready", slots: ["passphrase", "device"], scrubbed: 0 });
    const end = vi.spyOn(secretsApi, "removeDevice").mockResolvedValue({ state: "ready", slots: ["passphrase"], scrubbed: 0 });
    render(<DevicesPanel />);
    await screen.findAllByText("Studio MacBook");
    await removeFirst();
    fireEvent.change(await screen.findByLabelText(/^Passphrase/), { target: { value: "a long passphrase" } });
    fireEvent.click(screen.getByRole("button", { name: "Turn off" }));
    await waitFor(() => expect(end).toHaveBeenCalledWith("s2", "a long passphrase"));
    expect(unlock).toHaveBeenCalledWith("a long passphrase");
  });

  it("unpairs a device that never opened the vault without a word of it", async () => {
    vi.spyOn(api, "devices").mockResolvedValue({ devices: [laptop], settings } as never);
    vi.spyOn(secretsApi, "status").mockResolvedValue({ state: "ready", slots: ["passphrase", "device"], scrubbed: 0, devices: [{ id: "s2", name: "Another Mac", device: "dev_9" }] });
    const unpair = vi.spyOn(api, "removeDevice").mockResolvedValue({ removed: "dev_1" });
    render(<DevicesPanel />);
    await screen.findAllByText("Studio MacBook");
    await removeFirst();
    await waitFor(() => expect(unpair).toHaveBeenCalled());
    await waitFor(() => expect(secretsApi.status).toHaveBeenCalledTimes(2));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("makes a code to pair with, and puts it away once a computer used it", async () => {
    const devices = vi.spyOn(api, "devices").mockResolvedValue({ devices: [], settings: { askMinutes: 15, unattended: false, lan: false, autoUpdate: true, browser: "cloud" } });
    vi.spyOn(api, "deviceCode").mockResolvedValue({ code: "K7QX-M2PA", expiresAt: Date.now() + 10 * 60_000 });
    vi.useFakeTimers({ shouldAdvanceTime: true });
    render(<DevicesPanel />);
    // With nothing paired, it says where each app comes from before asking for a code.
    expect(await screen.findByText("Get the apps")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "How to install KOS for Mac" }));
    fireEvent.click(screen.getByRole("button", { name: "How to install KOS for Chrome" }));
    expect(screen.getByText("packages/device-macos/scripts/bundle.sh --install")).toBeTruthy();
    expect(screen.getByText(/Load unpacked/)).toBeTruthy();
    fireEvent.click(await screen.findByRole("button", { name: "Add a device" }));
    expect(await screen.findByLabelText("Pairing code")).toBeTruthy();
    expect(screen.getByText("Open KOS for Mac").getAttribute("href")).toMatch(/^kos-device:\/\/pair\?url=.*&code=K7QX-M2PA$/);
    expect(screen.getByText(/works once, for 10 more minutes/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "How to pair" }));
    expect(screen.getByText(/In Chrome: open KOS for Chrome/)).toBeTruthy();

    devices.mockResolvedValue({ devices: [laptop], settings: { askMinutes: 15, unattended: false, lan: false, autoUpdate: true, browser: "cloud" } });
    await vi.advanceTimersByTimeAsync(3_100);
    await waitFor(() => expect(screen.getByText("Paired Studio MacBook.")).toBeTruthy());
    expect(screen.queryByLabelText("Pairing code")).toBeNull();
    vi.useRealTimers();
  });

  it("keeps phones on the Wi-Fi off until the owner turns them on, then says where and what to check", async () => {
    const lan = { on: true, forced: false, port: 4319, urls: ["https://192.168.1.20:4319"], pin: "PIN", words: "4F2A 91C3 77D0 1B5E" };
    const devices = vi.spyOn(api, "devices").mockResolvedValue({ devices: [], settings: { askMinutes: 15, unattended: false, lan: false, autoUpdate: true, browser: "cloud" }, lan: { ...lan, on: false, urls: [] } });
    const set = vi.spyOn(api, "setComputerSettings").mockResolvedValue({ askMinutes: 15, unattended: false, lan: true, autoUpdate: true, browser: "cloud" });
    render(<DevicesPanel />);
    const toggle = await screen.findByRole("switch", { name: "Phones on this Wi-Fi" });
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    // How it works waits behind the row's info mark; the warning does not.
    expect(screen.queryByText(/encrypted and pinned at pairing/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "About Phones on this Wi-Fi" }));
    expect(screen.getByText(/encrypted and pinned at pairing/)).toBeTruthy();
    // Said before it is on, and while it is: the pairing page is the whole network's.
    expect(screen.getByText(/leave it off on a shared network/)).toBeTruthy();
    devices.mockResolvedValue({ devices: [], settings: { askMinutes: 15, unattended: false, lan: true, autoUpdate: true, browser: "cloud" }, lan });
    fireEvent.click(toggle);
    expect(set).toHaveBeenCalledWith({ lan: true });
    expect(await screen.findByText(/https:\/\/192\.168\.1\.20:4319\. Your iPhone checks KOS shows 4F2A 91C3 77D0 1B5E/)).toBeTruthy();
    expect(screen.getByText(/Anyone on the same Wi-Fi can reach its pairing page/)).toBeTruthy();
  });

  it("shows each device's build and where it stands, updates one now, and keeps the setting", async () => {
    const build = { id: "0123456789ab", commit: "b".repeat(40) };
    const mac: PairedDevice = {
      ...laptop,
      local: true,
      build: { id: "000000000001", commit: "a".repeat(40), builtAt: Date.now() - 3 * 3_600_000 },
      update: { state: "behind", build, reason: "signing", command: "cd app && scripts/signing.sh setup" },
    };
    const phone: PairedDevice = { ...laptop, id: "dev_2", name: "Pocket", kind: "phone", platform: "ios", update: { state: "behind", build, reason: "xcode" } };
    vi.spyOn(api, "devices").mockResolvedValue({ devices: [mac, phone], settings: { askMinutes: 15, unattended: false, lan: false, autoUpdate: true, browser: "cloud" } });
    const update = vi.spyOn(api, "updateDevice").mockResolvedValue({ update: { state: "updating", build } });
    const set = vi.spyOn(api, "setComputerSettings").mockResolvedValue({ askMinutes: 15, unattended: false, lan: false, autoUpdate: false, browser: "cloud" });
    render(<DevicesPanel />);
    expect(await screen.findByText(/Build aaaaaaa, built 3h ago · Signing is not set up/)).toBeTruthy();
    // The command is outside the row's press: selecting it, or Copy, does not open or close the row.
    const command = screen.getByText("cd app && scripts/signing.sh setup");
    expect(command.closest("button")).toBeNull();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    fireEvent.click(screen.getByRole("button", { name: "Copy the command" }));
    expect(writeText).toHaveBeenCalledWith("cd app && scripts/signing.sh setup");
    expect(await screen.findByRole("button", { name: "Copied" })).toBeTruthy();
    expect(screen.getAllByText("Behind")).toHaveLength(2);
    expect(screen.getByText(/Run KOS for iPhone again from Xcode/)).toBeTruthy();
    // Only the Mac can be updated from here; the phone is the owner's to run from Xcode.
    expect(screen.getAllByRole("button", { name: /^Update (now|anyway)$/ })).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Update anyway" }));
    expect(update).toHaveBeenCalledWith("dev_1");
    const toggle = screen.getByRole("switch", { name: "Update devices on their own" });
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    fireEvent.click(toggle);
    expect(set).toHaveBeenCalledWith({ autoUpdate: false });
  });

  it("makes a cloud browser's code apart from a device's, with its own steps", async () => {
    vi.spyOn(api, "devices").mockResolvedValue({ devices: [laptop], settings: { askMinutes: 15, unattended: false, lan: false, autoUpdate: true, browser: "cloud" } });
    const made = vi.spyOn(api, "deviceCode").mockResolvedValue({ code: "K7QX-M2PA", expiresAt: Date.now() + 600_000, lan: { url: "https://192.168.1.20:4319", urls: ["https://192.168.1.20:4319"], pin: "PIN", words: "4F2A 91C3 77D0 1B5E" } });
    render(<DevicesPanel />);
    fireEvent.click(await screen.findByRole("button", { name: "Add the cloud browser" }));
    expect(made).toHaveBeenCalledWith(true);
    expect(await screen.findByText(/Nothing typed or decided in the cloud browser speaks for you/)).toBeTruthy();
    // A phone's link would show without the words to check it by.
    expect(screen.queryByRole("button", { name: "Copy phone link" })).toBeNull();
    // The steps wait in one disclosure, shut until asked for.
    expect(screen.getByRole("button", { name: "How to pair it" }).getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByText("Open KOS for Mac")).toBeNull();
  });

  it("offers the browser KOS works in only once a Chrome is paired, and keeps the choice", async () => {
    const settings = { askMinutes: 15, unattended: false, lan: false, autoUpdate: true, browser: "cloud" as const };
    const chrome: PairedDevice = { ...laptop, id: "dev_3", name: "Cloud browser", platform: "chrome", kind: "browser", cloud: true };
    const devices = vi.spyOn(api, "devices").mockResolvedValue({ devices: [laptop], settings });
    const set = vi.spyOn(api, "setComputerSettings").mockResolvedValue({ ...settings, browser: "ask" });
    const { unmount } = render(<DevicesPanel />);
    expect(await screen.findByRole("heading", { name: "Sessions" })).toBeTruthy();
    expect(screen.queryByText("KOS works in")).toBeNull();
    unmount();
    devices.mockResolvedValue({ devices: [laptop, chrome], settings });
    render(<DevicesPanel />);
    expect(await screen.findByText("KOS works in")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "KOS works in" }));
    fireEvent.click(screen.getByRole("option", { name: "Ask each time" }));
    expect(set).toHaveBeenCalledWith({ browser: "ask" });
  });

  it("offers a phone link with the code while phones may pair over Wi-Fi", async () => {
    vi.spyOn(api, "devices").mockResolvedValue({ devices: [], settings: { askMinutes: 15, unattended: false, lan: true, autoUpdate: true, browser: "cloud" } });
    vi.spyOn(api, "deviceCode").mockResolvedValue({
      code: "K7QX-M2PA",
      expiresAt: Date.now() + 10 * 60_000,
      lan: { url: "https://192.168.1.20:4319", urls: ["https://192.168.1.20:4319"], pin: "PIN", words: "4F2A 91C3 77D0 1B5E" },
    });
    render(<DevicesPanel />);
    fireEvent.click(await screen.findByRole("button", { name: "Add a device" }));
    expect(await screen.findByText("4F2A 91C3 77D0 1B5E")).toBeTruthy();
    expect(screen.getByText(/iPhone on this Wi-Fi: https:\/\/192\.168\.1\.20:4319/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Copy phone link" })).toBeTruthy();
  });
});

describe("a phone's notifications", () => {
  const phone: PairedDevice = { id: "dev_p", name: "iPhone", platform: "ios", kind: "phone", pairedAt: 0, lastSeen: 0, online: false };
  const settings = { keyId: "", teamId: "", topic: "", secret: "" };
  const off: PushStatus = { configured: false, settings };
  const on: PushStatus = { configured: true, source: "settings", settings: { keyId: "ABC123DEFG", teamId: "DEF123GHIJ", topic: "com.you.kos-phone", secret: "apns-7k2q" } };

  it("say on the phone's row whether push is on, and that it is not configured without a key", () => {
    expect(pushWords(phone, off)).toBe("Push not configured");
    expect(pushWords({ ...phone, push: { on: true, env: "sandbox" } }, off)).toBe("Push ready on the iPhone; KOS has no APNs key yet");
    expect(pushWords({ ...phone, push: { on: false } }, on)).toMatch(/^Push off/);
    expect(pushWords({ ...phone, push: { on: true, env: "production" } }, on)).toBe("Push on");
    expect(pushWords({ ...phone, push: { on: true, env: "sandbox" } }, on)).toBe("Push on, a build from Xcode");
    expect(pushWords(laptop, on)).toBeUndefined();
  });

  it("say where push stands: what is wrong first, where it is set, or how to get a key", () => {
    expect(pushStanding({ ...off, problem: "Push needs the team ID." })).toBe("Push needs the team ID.");
    expect(pushStanding({ ...on, source: "env" })).toMatch(/set when KOS was started/);
    expect(pushStanding(off)).toMatch(/Apple developer account/);
  });

  it("keep the key's names on the Devices page, and pick the .p8 from the vault's secrets", async () => {
    vi.spyOn(api, "devices").mockResolvedValue({ devices: [{ ...phone, push: { on: true, env: "sandbox" } }], settings: { askMinutes: 15, unattended: false, lan: false, autoUpdate: true, browser: "cloud" }, push: off });
    vi.spyOn(secretsApi, "list").mockResolvedValue([]);
    // Every clock read is 20 ms on, so React yields between a commit and its
    // effects, as it does on a loaded machine: typing lands before they run.
    let clock = 0;
    vi.spyOn(performance, "now").mockImplementation(() => (clock += 20));
    const setPush = vi.spyOn(api, "setPush").mockResolvedValue({ ...off, settings: { ...settings, keyId: "ABC123DEFG" } });
    render(<DevicesPanel />);
    expect(await screen.findByText(/Push ready on the iPhone/)).toBeTruthy();
    const keyId = screen.getByPlaceholderText("ABC123DEFG");
    fireEvent.change(keyId, { target: { value: " ABC123DEFG " } });
    fireEvent.keyDown(keyId, { key: "Enter" });
    await waitFor(() => expect(setPush).toHaveBeenCalledWith({ keyId: "ABC123DEFG" }));
    expect((keyId as HTMLInputElement).value).toBe("ABC123DEFG");
  });

  it("keep what the owner is typing when a saved value comes back for that field", async () => {
    vi.spyOn(api, "devices").mockResolvedValue({ devices: [phone], settings: { askMinutes: 15, unattended: false, lan: false, autoUpdate: true, browser: "cloud" }, push: off });
    vi.spyOn(secretsApi, "list").mockResolvedValue([]);
    vi.spyOn(api, "setPush").mockResolvedValue({ ...off, problem: "Push needs the bundle ID.", settings: { ...settings, keyId: "ABC123DEFG", teamId: "SAVEDELSEW" } });
    render(<DevicesPanel />);
    const teamId = (await screen.findByPlaceholderText("DEF123GHIJ")) as HTMLInputElement;
    const keyId = screen.getByPlaceholderText("ABC123DEFG");
    fireEvent.change(teamId, { target: { value: "DEF1" } });
    fireEvent.change(keyId, { target: { value: "ABC123DEFG" } });
    fireEvent.keyDown(keyId, { key: "Enter" });
    expect(await screen.findByText("Push needs the bundle ID.")).toBeTruthy();
    await act(async () => {});
    expect(teamId.value).toBe("DEF1");
  });
});

describe("the command that updates a device by hand", () => {
  const withClipboard = async (clipboard: unknown, run: () => Promise<void>): Promise<void> => {
    const was = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    Object.defineProperty(navigator, "clipboard", { value: clipboard, configurable: true });
    try {
      await run();
    } finally {
      if (was) Object.defineProperty(navigator, "clipboard", was);
      else delete (navigator as { clipboard?: unknown }).clipboard;
    }
  };

  it("is copied, and says so", async () => {
    const success = vi.spyOn(toast, "success");
    const writeText = vi.fn(() => Promise.resolve());
    await withClipboard({ writeText }, async () => {
      copyCommand("scripts/bundle.sh --install");
      await waitFor(() => expect(success).toHaveBeenCalledWith("Copied the update command"));
    });
    expect(writeText).toHaveBeenCalledWith("scripts/bundle.sh --install");
  });

  it("is said to be typed where the page has no clipboard, or the browser refuses", async () => {
    const info = vi.spyOn(toast, "info");
    const success = vi.spyOn(toast, "success");
    // A plain-HTTP origin that is not this computer: no clipboard at all, and nothing thrown.
    await withClipboard(undefined, async () => {
      expect(() => copyCommand("scripts/bundle.sh --install")).not.toThrow();
    });
    expect(info).toHaveBeenLastCalledWith("Run this on the device", { description: "scripts/bundle.sh --install", duration: null });
    await withClipboard({ writeText: () => Promise.reject(new Error("NotAllowedError")) }, async () => {
      copyCommand("kos update");
      await waitFor(() => expect(info).toHaveBeenLastCalledWith("Run this on the device", { description: "kos update", duration: null }));
    });
    expect(success).not.toHaveBeenCalled();
  });
});
