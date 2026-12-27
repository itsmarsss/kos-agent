// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { api, type AccountView, type ConnectionsView } from "./api.js";
import { ConnectionsPanel, removeWords, servedLocally, standing } from "./ConnectionsPanel.js";
import { clearToasts, ToastHost } from "@kos/kit";

/** The dashboard's socket, as the host's "connections changed" reaches the page. */
const heard = vi.hoisted(() => ({ listeners: new Set<() => void>() }));
vi.mock("./socket.js", () => ({
  socket: {
    watch: (_channel: string, _params: unknown, listener: () => void) => {
      heard.listeners.add(listener);
      return () => heard.listeners.delete(listener);
    },
  },
}));

const GOOGLE_URL = "https://accounts.google.com/o/oauth2/auth?client_id=1&state=s";
const MS_CLIENT = "00000000-0000-0000-0000-000000000001";
const READ_SCOPES = ["User.Read", "Mail.Read", "Calendars.Read", "Files.Read"].map((x) => `https://graph.microsoft.com/${x}`).join(" ");
/** As the host builds it, and as the page shows it once parsed. */
const RAW_ADMIN_URL = `https://login.microsoftonline.com/organizations/v2.0/adminconsent?client_id=${MS_CLIENT}&scope=${READ_SCOPES}&redirect_uri=https://login.microsoftonline.com/common/oauth2/nativeclient`;
const ADMIN_URL = new URL(RAW_ADMIN_URL).href;

const account = (over: Partial<AccountView>): AccountView => ({
  id: "acc_3f9a0c12de",
  provider: "google",
  kind: "personal",
  address: "me@gmail.com",
  label: "Personal",
  color: "blue",
  capabilities: { mail: true, calendar: true, files: true },
  primary: true,
  status: "connected",
  scopes: [],
  server: { connected: true },
  jail: "kos",
  createdAt: "2026-12-01T00:00:00Z",
  connectedAt: "2026-12-01T00:01:00Z",
  ...over,
});

const PERSONAL = account({});
const SCHOOL = account({ id: "acc_77b2e04a91", provider: "microsoft", kind: "work", address: "me@school.edu", label: "School", color: "green", primary: false });

const view = (accounts: AccountView[], over: Partial<ConnectionsView> = {}): ConnectionsView => ({
  accounts,
  primary: accounts.find((a) => a.primary)?.id ?? null,
  clients: { google: { id: "1-abc.apps.googleusercontent.com" }, microsoft: { id: MS_CLIENT } },
  redirectUris: { google: "http://localhost:4327/oauth2callback", microsoft: "https://login.microsoftonline.com/common/oauth2/nativeclient" },
  ...over,
});

const card = (name: RegExp): HTMLElement => screen.getByRole("article", { name });

beforeEach(() => vi.useFakeTimers({ shouldAdvanceTime: true }));
afterEach(() => {
  clearToasts();
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("an account's state", () => {
  it("is one word and tone for each status", () => {
    expect(standing(PERSONAL)).toEqual({ tone: "ok", word: "Connected" });
    expect(standing({ ...PERSONAL, server: null })).toEqual({ tone: "muted", word: "Starting" });
    expect(standing({ ...PERSONAL, server: { connected: false, error: "it exited" } })).toEqual({ tone: "warn", word: "Not running" });
    expect(standing({ ...PERSONAL, status: "signing_in" })).toEqual({ tone: "accent", word: "Signing in" });
    expect(standing({ ...PERSONAL, status: "needs_reconnect" })).toEqual({ tone: "danger", word: "Needs sign-in" });
    expect(standing({ ...SCHOOL, status: "needs_admin" })).toEqual({ tone: "warn", word: "Needs admin approval" });
    expect(standing({ ...PERSONAL, status: "off" })).toEqual({ tone: "muted", word: "Off" });
    expect(standing({ ...PERSONAL, server: null, jail: "none", jailProblem: "the Google server cannot run here" })).toEqual({ tone: "danger", word: "Not started" });
  });

  it("is drawn on each card with its label, address, kind, primary mark and colour", async () => {
    vi.spyOn(api, "connections").mockResolvedValue(view([PERSONAL, { ...SCHOOL, status: "off" }]));
    render(<ConnectionsPanel />);
    const personal = await waitFor(() => card(/^Personal/));
    expect(within(personal).getByText("Connected")).toBeTruthy();
    expect(within(personal).getByText("Primary")).toBeTruthy();
    expect(within(personal).getByText("Google · me@gmail.com")).toBeTruthy();
    expect(personal.className).toContain("cal-tone--blue");
    const school = card(/^School/);
    expect(within(school).getByText("Off")).toBeTruthy();
    expect(within(school).getByText("Work or school")).toBeTruthy();
    expect(within(school).getByRole("switch", { name: "Use School" }).getAttribute("aria-checked")).toBe("false");
    expect(within(school).queryByText("Primary")).toBeNull();
    expect(screen.getByText(/^Read only\. KOS reads each account's mail, calendars and files, and never sends/)).toBeTruthy();
  });

  it("on a phone, is one press that opens its verbs, and steps aside while the account is renamed", async () => {
    const was = window.matchMedia;
    window.matchMedia = ((q: string) => ({ matches: /max-width: 640px/.test(q), media: q, addEventListener: () => undefined, removeEventListener: () => undefined })) as unknown as typeof window.matchMedia;
    try {
      vi.spyOn(api, "connections").mockResolvedValue(view([PERSONAL]));
      render(<ConnectionsPanel />);
      const personal = await waitFor(() => card(/^Personal/));
      const face = personal.querySelector<HTMLButtonElement>(".setting-face")!;
      expect(face).not.toBeNull();
      fireEvent.click(face);
      fireEvent.click(await screen.findByRole("menuitem", { name: "Rename" }));
      // The field is in the row's words, which a face would cover: no face while it is typed in.
      const field = await waitFor(() => within(card(/^Personal/)).getByRole("textbox"));
      expect(card(/^Personal/).querySelector(".setting-face")).toBeNull();
      fireEvent.click(field);
      expect(screen.queryByRole("menu")).toBeNull();
      expect(within(card(/^Personal/)).getByRole("textbox")).toBe(field);
    } finally {
      window.matchMedia = was;
    }
  });

  it("says on the card when only the container holds an account's server", async () => {
    vi.spyOn(api, "connections").mockResolvedValue(view([{ ...PERSONAL, jail: "container", jailProblem: "only the container holds it: this kernel has no Landlock" }]));
    render(<ConnectionsPanel />);
    const personal = await waitFor(() => card(/^Personal/));
    expect(within(personal).getByText("Only the container holds it: this kernel has no Landlock.")).toBeTruthy();
  });

  it("says why an account needs reconnecting, and makes Reconnect the press", async () => {
    vi.spyOn(api, "connections").mockResolvedValue(view([{ ...PERSONAL, status: "needs_reconnect", error: "Google signed it out after 7 days in Testing" }]));
    const signIn = vi.spyOn(api, "accountSignIn").mockResolvedValue(view([{ ...PERSONAL, status: "signing_in" }]));
    render(<ConnectionsPanel />);
    const personal = await waitFor(() => card(/^Personal/));
    expect(within(personal).getByText("Needs sign-in")).toBeTruthy();
    expect(within(personal).getByRole("alert").textContent).toBe("Google signed it out after 7 days in Testing");
    const reconnect = within(personal).getByRole("button", { name: "Reconnect" });
    expect(reconnect.className).toContain("btn--primary");
    fireEvent.click(reconnect);
    await waitFor(() => expect(signIn).toHaveBeenCalledWith(PERSONAL.id));
  });

  it("gives the admin's approval address to copy, and only Microsoft's own", async () => {
    const write = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText: write } });
    vi.spyOn(api, "connections").mockResolvedValue(view([{ ...SCHOOL, status: "needs_admin", adminConsentUrl: RAW_ADMIN_URL }]));
    render(<ConnectionsPanel />);
    const school = await waitFor(() => card(/^School/));
    expect(within(school).getByText("Needs admin approval")).toBeTruthy();
    expect(within(school).getByText(/Send your organization's admin this address: it asks for KOS's four read-only permissions/)).toBeTruthy();
    // One line to see, cut to fit; the whole address folded under it; Open goes to Microsoft's own page.
    expect(school.querySelector(".conn-address-text")?.getAttribute("title")).toBe(ADMIN_URL);
    expect(school.querySelector(".conn-address-whole code")?.textContent).toBe(ADMIN_URL);
    const open = within(school).getByRole("link", { name: "Open" });
    expect(open.getAttribute("href")).toBe(ADMIN_URL);
    expect(open.getAttribute("rel")).toBe("noopener noreferrer");
    fireEvent.click(within(school).getByRole("button", { name: "Copy the approval address" }));
    await waitFor(() => expect(write).toHaveBeenCalledWith(ADMIN_URL));
    cleanup();
    // Another host, another app's client id, or a scope beyond the four reads: none is shown or linked.
    for (const bad of [RAW_ADMIN_URL.replace("login.microsoftonline.com/organizations", "evil.example/organizations"), RAW_ADMIN_URL.replace(MS_CLIENT, "11111111-2222-3333-4444-555555555555"), RAW_ADMIN_URL.replace("Files.Read", "Files.ReadWrite.All")]) {
      cleanup();
      vi.spyOn(api, "connections").mockResolvedValue(view([{ ...SCHOOL, status: "needs_admin", adminConsentUrl: bad }]));
      render(<ConnectionsPanel />);
      await waitFor(() => card(/^School/));
      expect(document.querySelector(".conn-address")).toBeNull();
      expect([...document.querySelectorAll("a")].some((a) => a.href.includes("adminconsent"))).toBe(false);
    }
  });
});

describe("a sign-in landing", () => {
  it("flips the card without a reload when the host says the accounts changed, and says the address once", async () => {
    const waiting = account({ status: "signing_in", server: null, signInUrl: GOOGLE_URL });
    const connections = vi.spyOn(api, "connections").mockResolvedValue(view([waiting]));
    render(
      <>
        <ConnectionsPanel />
        <ToastHost />
      </>,
    );
    expect(await within(await screen.findByRole("article", { name: /Personal/ })).findByText("Signing in")).toBeTruthy();
    connections.mockResolvedValue(view([PERSONAL]));
    await act(async () => {
      for (const listener of heard.listeners) listener();
    });
    expect(await within(card(/Personal/)).findByText("Connected")).toBeTruthy();
    await act(async () => {
      for (const listener of heard.listeners) listener();
    });
    // One toast: the account as its title, the address under it.
    const toasts = within(screen.getByRole("region", { name: /Notifications/ }));
    expect(toasts.getAllByText("Personal is signed in")).toHaveLength(1);
    expect(toasts.getAllByText("me@gmail.com")).toHaveLength(1);
  });

  it("keeps reading while the server comes up after a sign-in, then stops", async () => {
    const connections = vi.spyOn(api, "connections").mockResolvedValue(view([{ ...PERSONAL, server: { connected: false } }]));
    render(<ConnectionsPanel />);
    expect(await within(await screen.findByRole("article", { name: /Personal/ })).findByText("Starting")).toBeTruthy();
    connections.mockResolvedValue(view([PERSONAL]));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2100);
    });
    expect(await within(card(/Personal/)).findByText("Connected")).toBeTruthy();
    const reads = connections.mock.calls.length;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(connections.mock.calls.length).toBe(reads);
  });
});

describe("adding an account", () => {
  it("signs in with Google: a tab opened on the press goes to the consent page once it arrives, a link too", async () => {
    const tab = { opener: {} as unknown, closed: false, location: { replace: vi.fn() }, close: vi.fn() };
    const open = vi.spyOn(window, "open").mockReturnValue(tab as unknown as Window);
    const waiting = account({ id: "acc_0000000001", address: null, kind: null, label: "Google", status: "signing_in", server: null, connectedAt: null });
    const connections = vi.spyOn(api, "connections").mockResolvedValue(view([]));
    const add = vi.spyOn(api, "addAccount").mockResolvedValue({ ...view([waiting]), account: waiting });
    render(<ConnectionsPanel />);
    fireEvent.click(await screen.findByRole("button", { name: "Add account" }));
    fireEvent.click(screen.getByRole("button", { name: "Google" }));
    fireEvent.click(screen.getByRole("button", { name: "Sign in with Google" }));
    await waitFor(() => expect(add).toHaveBeenCalledWith({ provider: "google" }));
    expect(await screen.findByText(/Starting Google's server/)).toBeTruthy();
    // Opened on the press, blank and with no way back to this page: a browser blocks a tab a poll opens later.
    expect(open).toHaveBeenCalledWith("about:blank", "_blank");
    expect(tab.opener).toBeNull();
    expect(tab.location.replace).not.toHaveBeenCalled();
    connections.mockResolvedValue(view([{ ...waiting, signInUrl: GOOGLE_URL }]));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2100);
    });
    await waitFor(() => expect(tab.location.replace).toHaveBeenCalledWith(GOOGLE_URL));
    expect(open).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("link", { name: "Open Google's sign-in" }).getAttribute("href")).toBe(GOOGLE_URL);
  });

  it("finishes a Google sign-in from the address its page failed to load, pasted back", async () => {
    const waiting = account({ id: "acc_0000000001", address: null, kind: null, label: "Google", status: "signing_in", server: null, connectedAt: null, signInUrl: GOOGLE_URL });
    vi.spyOn(api, "connections").mockResolvedValue(view([waiting]));
    const returned = vi.spyOn(api, "returnAccountSignIn").mockResolvedValue(view([waiting]));
    render(<ConnectionsPanel />);
    // On this machine Google's return reaches KOS by itself: the paste is folded away, there for when it does not.
    fireEvent.click(await screen.findByRole("button", { name: "The page after signing in did not load?" }));
    expect(screen.getByText("If the page after sign-in fails to load, paste its address here.")).toBeTruthy();
    const field = screen.getByRole("textbox", { name: "The address the page failed to load" }) as HTMLInputElement;
    const finish = screen.getByRole("button", { name: "Finish sign-in" }) as HTMLButtonElement;
    expect(finish.disabled).toBe(true);
    const back = "http://localhost:4327/oauth2callback?state=s&code=4/0Aabc";
    fireEvent.change(field, { target: { value: ` ${back} ` } });
    fireEvent.click(finish);
    await waitFor(() => expect(returned).toHaveBeenCalledWith(waiting.id, back));
    await waitFor(() => expect(field.value).toBe(""));
  });

  it("says which address a sign-in landed as", async () => {
    const waiting = account({ status: "signing_in", server: null, signInUrl: GOOGLE_URL });
    const connections = vi.spyOn(api, "connections").mockResolvedValue(view([waiting]));
    render(
      <>
        <ToastHost />
        <ConnectionsPanel />
      </>,
    );
    await screen.findByText("The page after signing in did not load?");
    connections.mockResolvedValue(view([PERSONAL]));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2100);
    });
    expect(await screen.findByText("Personal is signed in")).toBeTruthy();
    expect(screen.getByText("me@gmail.com").className).toBe("kos-toast-desc");
  });

  it("knows a page served from this machine from one reached over the network", () => {
    for (const host of ["localhost", "127.0.0.1", "[::1]"]) expect(servedLocally(host)).toBe(true);
    for (const host of ["kos.tailnet.ts.net", "100.64.0.7", "kos-vm"]) expect(servedLocally(host)).toBe(false);
  });

  it("signs in with Microsoft as work or school: the device code to copy and Microsoft's page, polled until done", async () => {
    const write = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText: write } });
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    const waiting = account({ ...SCHOOL, address: null, status: "signing_in", server: null, signInUrl: "https://microsoft.com/devicelogin", signInCode: "ABCD2345" });
    const connections = vi.spyOn(api, "connections").mockResolvedValue(view([]));
    const add = vi.spyOn(api, "addAccount").mockResolvedValue({ ...view([waiting]), account: waiting });
    render(<ConnectionsPanel />);
    fireEvent.click(await screen.findByRole("button", { name: "Add account" }));
    fireEvent.click(screen.getByRole("button", { name: "Microsoft" }));
    const signIn = screen.getByRole("button", { name: "Sign in with Microsoft" });
    expect((signIn as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Work or school (Microsoft 365)" }));
    fireEvent.change(screen.getByPlaceholderText("School"), { target: { value: "School" } });
    fireEvent.click(signIn);
    await waitFor(() => expect(add).toHaveBeenCalledWith({ provider: "microsoft", kind: "work", label: "School" }));
    expect(await screen.findByLabelText("Sign-in code")).toBeTruthy();
    expect(screen.getByLabelText("Sign-in code").textContent).toBe("ABCD2345");
    expect(screen.getByRole("link", { name: "microsoft.com/devicelogin" }).getAttribute("href")).toBe("https://microsoft.com/devicelogin");
    fireEvent.click(screen.getByRole("button", { name: "Copy the sign-in code" }));
    await waitFor(() => expect(write).toHaveBeenCalledWith("ABCD2345"));
    // Microsoft's page is never opened by itself: the owner opens it with the code in hand.
    expect(open).not.toHaveBeenCalled();
    connections.mockResolvedValue(view([{ ...SCHOOL, status: "connected" }]));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2100);
    });
    await waitFor(() => expect(within(card(/^School/)).getByText("Connected")).toBeTruthy());
    expect(screen.queryByLabelText("Sign-in code")).toBeNull();
  });

  it("shuts the tab it opened when the sign-in ends without Google's page", async () => {
    const tab = { opener: {} as unknown, closed: false, location: { replace: vi.fn() }, close: vi.fn() };
    vi.spyOn(window, "open").mockReturnValue(tab as unknown as Window);
    const connections = vi.spyOn(api, "connections").mockResolvedValue(view([{ ...PERSONAL, status: "needs_reconnect" }]));
    vi.spyOn(api, "accountSignIn").mockResolvedValue(view([{ ...PERSONAL, status: "signing_in", server: null }]));
    render(<ConnectionsPanel />);
    fireEvent.click(within(await waitFor(() => card(/^Personal/))).getByRole("button", { name: "Reconnect" }));
    await waitFor(() => card(/^Personal, Google, Signing in/));
    connections.mockResolvedValue(view([{ ...PERSONAL, status: "needs_reconnect", error: "the sign-in was not finished in the browser in time" }]));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2100);
    });
    await waitFor(() => expect(tab.close).toHaveBeenCalled());
    expect(tab.location.replace).not.toHaveBeenCalled();
  });

  it("leaves the tab alone while the sign-in is still being asked for, and shuts a blank one when the page goes", async () => {
    const tab = { opener: {} as unknown, closed: false, location: { replace: vi.fn() }, close: vi.fn() };
    vi.spyOn(window, "open").mockReturnValue(tab as unknown as Window);
    vi.spyOn(api, "connections").mockResolvedValue(view([{ ...PERSONAL, status: "needs_reconnect" }]));
    let answer!: (v: ConnectionsView) => void;
    vi.spyOn(api, "accountSignIn").mockReturnValue(new Promise((r) => (answer = r)));
    const { unmount } = render(<ConnectionsPanel />);
    fireEvent.click(within(await waitFor(() => card(/^Personal/))).getByRole("button", { name: "Reconnect" }));
    // A poll lands first, still saying needs reconnect: the tab is kept for the sign-in on its way.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2100);
    });
    expect(tab.close).not.toHaveBeenCalled();
    await act(async () => answer(view([{ ...PERSONAL, status: "signing_in", server: null }])));
    expect(tab.close).not.toHaveBeenCalled();
    unmount();
    expect(tab.close).toHaveBeenCalled();
  });

  it("shows no sign-in page that is not the provider's own", async () => {
    vi.spyOn(api, "connections").mockResolvedValue(view([{ ...SCHOOL, status: "signing_in", signInUrl: "https://evil.example/devicelogin", signInCode: "ABCD2345" }]));
    render(<ConnectionsPanel />);
    await waitFor(() => card(/^School/));
    expect(screen.getByText(/Starting School's server/)).toBeTruthy();
    expect([...document.querySelectorAll("a")].some((a) => a.href.includes("evil.example"))).toBe(false);
  });

  it("asks for the provider's app first when it is not set up", async () => {
    vi.spyOn(api, "connections").mockResolvedValue(view([], { clients: { google: { id: "1" }, microsoft: { problem: "the Microsoft app registration is not added yet" } } }));
    render(<ConnectionsPanel />);
    fireEvent.click(await screen.findByRole("button", { name: "Add account" }));
    fireEvent.click(screen.getByRole("button", { name: "Microsoft" }));
    fireEvent.click(screen.getByRole("button", { name: "Personal (Outlook.com)" }));
    expect((screen.getByRole("button", { name: "Sign in with Microsoft" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/Set up the Microsoft app first: the Microsoft app registration is not added yet/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Open Microsoft app setup" }));
    const setup = document.querySelectorAll<HTMLDetailsElement>("details.conn-app")[1]!;
    expect(setup.open).toBe(true);
    expect(within(setup).getByText("https://login.microsoftonline.com/common/oauth2/nativeclient")).toBeTruthy();
    fireEvent.click(within(setup).getByRole("button", { name: "How to register the Microsoft app" }));
    expect(within(setup).getByText(/Allow public client flows, Yes/)).toBeTruthy();
  });
});

describe("a record KOS cannot read", () => {
  it("says so over the page and leaves every change off", async () => {
    vi.spyOn(api, "connections").mockResolvedValue(view([PERSONAL], { problem: "connections.json is not valid JSON" }));
    render(<ConnectionsPanel />);
    const banner = await screen.findByText(/KOS cannot read its record of your accounts: connections\.json is not valid JSON\. These are from its backup\. Nothing here can be changed/);
    expect(banner.getAttribute("role")).toBe("alert");
    const personal = card(/^Personal/);
    for (const control of within(personal).getAllByRole("switch")) expect((control as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(within(personal).getByRole("button", { name: "More for Personal" }));
    expect((screen.getByRole("menuitem", { name: "Remove" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Add account" }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("removing an account", () => {
  it("says what it deletes, and for Microsoft where to take KOS's access away too", async () => {
    expect(removeWords(PERSONAL)).toMatch(/KOS revokes its access at Google and deletes its sign-in, downloads and cached calendar/);
    expect(removeWords(SCHOOL)).toMatch(/Microsoft has no way for KOS to revoke its access: remove KOS at myapps\.microsoft\.com too/);
    expect(removeWords({ ...SCHOOL, kind: "personal" })).toMatch(/account\.microsoft\.com\/privacy\/app-access/);
  });

  it("asks in the page before it removes, and sends nothing on Cancel", async () => {
    vi.spyOn(api, "connections").mockResolvedValue(view([PERSONAL, SCHOOL]));
    const remove = vi.spyOn(api, "removeAccount").mockResolvedValue({ ...view([PERSONAL]), removed: { id: SCHOOL.id, accounts: ["me@school.edu"], revoked: null } });
    render(<ConnectionsPanel />);
    const school = await waitFor(() => card(/^School/));
    const removeFrom = (row: HTMLElement): void => {
      fireEvent.click(within(row).getByRole("button", { name: /^More for / }));
      fireEvent.click(screen.getByRole("menuitem", { name: "Remove" }));
    };
    removeFrom(school);
    const ask = await screen.findByRole("alertdialog");
    expect(ask.textContent).toContain("remove KOS at myapps.microsoft.com too");
    fireEvent.click(within(ask).getByRole("button", { name: "Cancel" }));
    expect(remove).not.toHaveBeenCalled();
    removeFrom(card(/^School/));
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Remove School" }));
    await waitFor(() => expect(remove).toHaveBeenCalledWith(SCHOOL.id));
    await waitFor(() => expect(screen.queryByRole("article", { name: /^School/ })).toBeNull());
  });
});

describe("an account's switches", () => {
  it("send one capability, a rename and a colour as changes", async () => {
    vi.spyOn(api, "connections").mockResolvedValue(view([PERSONAL]));
    const update = vi.spyOn(api, "updateAccount").mockResolvedValue(view([PERSONAL]));
    render(<ConnectionsPanel />);
    const personal = await waitFor(() => card(/^Personal/));
    const menu = (item: string): void => {
      fireEvent.click(within(personal).getByRole("button", { name: "More for Personal" }));
      fireEvent.click(screen.getByRole(item === "Read files" ? "menuitemradio" : "menuitem", { name: item }));
    };
    menu("Read files");
    await waitFor(() => expect(update).toHaveBeenCalledWith(PERSONAL.id, { capabilities: { files: false } }));
    menu("Rename");
    const name = within(personal).getByRole("textbox", { name: "New name for Personal" });
    fireEvent.change(name, { target: { value: "Home" } });
    fireEvent.keyDown(name, { key: "Enter" });
    await waitFor(() => expect(update).toHaveBeenCalledWith(PERSONAL.id, { label: "Home" }));
    menu("Colour");
    fireEvent.click(within(personal).getByRole("radio", { name: "Teal" }));
    await waitFor(() => expect(update).toHaveBeenCalledWith(PERSONAL.id, { color: "teal" }));
  });
});
