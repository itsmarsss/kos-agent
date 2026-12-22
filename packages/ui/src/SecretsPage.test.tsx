// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearToasts, ToastHost } from "@kos/kit";

import { REVEAL_MS } from "./secretpane.js";
import { SecretsPage } from "./SecretsPage.js";
import type { SecretSummary, VaultStatus } from "@kos/shared";

const login: SecretSummary = {
  handle: "rogers-mill-9xq1",
  label: "Rogers Mill portal",
  kind: "login",
  fields: ["username", "password"],
  hint: "••••••••",
  use: { web: { origins: ["https://portal.example.com"], frames: [] }, apps: [], http: { hosts: [] } },
  policy: { ask: "site", unattended: false, chats: null, grants: [{ origin: "https://portal.example.com", at: Date.now() - 3_600_000 }] },
  createdAt: 1,
  updatedAt: 1,
  lastUsedAt: Date.now() - 7_200_000,
  source: "vault",
};
const { lastUsedAt: _never, ...unused } = login;
const wifi: SecretSummary = { ...unused, handle: "wifi-shop-2b2b", label: "Wi-Fi at the shop", kind: "note", fields: ["text"], hint: "1 line", use: { web: { origins: [], frames: [] }, apps: [], http: { hosts: [] } }, policy: { ask: "always", unattended: false, chats: null, grants: [] } };
const env: SecretSummary = { ...login, handle: "EXAMPLE_KEY", label: "Example API", kind: "apikey", fields: ["token"], hint: "••••a1b2", use: { web: { origins: [], frames: [] }, apps: [], http: { hosts: ["api.example.com"], as: "bearer" } }, policy: { ask: "always", unattended: false, chats: null, grants: [] }, source: "env" };

type Route = (method: string, body: unknown) => unknown;
let routes: Record<string, Route>;
let calls: { method: string; path: string; body: unknown }[];

function serve(state: VaultStatus["state"], extra: Record<string, Route> = {}, more: Partial<VaultStatus> = {}): void {
  const status: VaultStatus = { state, slots: ["keyfile"], scrubbed: 3, ...more };
  routes = {
    "GET /api/secrets/status": () => status,
    // A server that wrongly sent a value along: the page must still not draw it.
    "GET /api/secrets": () => ({ secrets: state === "ready" ? [{ ...login, value: "test-not-real-0001", values: { password: "test-not-real-0001" } }, wifi, env] : [env] }),
    "GET /api/secrets/rogers-mill-9xq1/uses?limit=20": () => ({ uses: [{ id: 1, at: Date.now() - 60_000, tool: "secrets.fill", surface: "kos-browser", origin: "https://portal.example.com", fields: ["password"], outcome: "filled" }] }),
    "GET /api/secrets/wifi-shop-2b2b/uses?limit=20": () => ({ uses: [] }),
    "GET /api/secrets/EXAMPLE_KEY/uses?limit=20": () => ({ uses: [] }),
    "POST /api/secrets/unlock": () => ({ ...status, state: "ready" }),
    "POST /api/secrets/init": () => ({ ...status, state: "ready" }),
    ...extra,
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (path: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      calls.push({ method, path, body });
      const route = routes[`${method} ${path}`];
      if (!route) return new Response(JSON.stringify({ error: "no route" }), { status: 404 });
      try {
        return new Response(JSON.stringify(route(method, body)), { status: 200 });
      } catch (err) {
        return new Response(JSON.stringify({ error: "refused" }), { status: Number((err as Error).message) || 400 });
      }
    }),
  );
}

const page = (): void => {
  render(
    <>
      <SecretsPage />
      <ToastHost />
    </>,
  );
};
/** A row's press: its main button, found by the label in it (the button's name runs on into its meta). */
/** What the toasts say, once one says it. */
const toastSays = (words: string): Promise<void> => waitFor(() => expect(document.querySelector(".kos-toasts")?.textContent ?? "").toContain(words));
const rowOf = (el: HTMLElement): HTMLElement => el.closest<HTMLElement>("[data-row-main]")!;
const openRow = async (label: string): Promise<HTMLElement> => {
  fireEvent.click(rowOf(await screen.findByText(label)));
  return screen.findByRole("complementary", { name: label });
};

beforeEach(() => {
  calls = [];
});
afterEach(() => {
  cleanup();
  clearToasts();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("the Secrets page", () => {
  it("offers to set up a vault that is absent, with an optional passphrase", async () => {
    serve("absent");
    page();
    const pass = await screen.findByLabelText(/Passphrase \(optional\)/);
    fireEvent.click(screen.getByText("Create vault"));
    await waitFor(() => expect(calls.some((c) => c.path === "/api/secrets/init")).toBe(true));
    expect(calls.find((c) => c.path === "/api/secrets/init")!.body).toEqual({});
    expect(screen.getByLabelText(/^Type it again/).getAttribute("autocomplete")).toBe("new-password");
    expect((pass as HTMLInputElement).type).toBe("password");
  });

  it("says the vault is open in the bar, how it opens in its card, and where its key is kept", async () => {
    serve("ready");
    page();
    fireEvent.click(await screen.findByRole("button", { name: "Vault open" }));
    const card = screen.getByRole("dialog", { name: "About Secrets" });
    expect(card.textContent).toContain("On its own when KOS starts");
    expect(card.textContent).toContain("3 times since KOS started");
    expect(within(card).getByRole("link", { name: "Settings, Security" }).getAttribute("href")).toBe("#/settings/security");
    // Vault management is Settings', not the page's.
    expect(screen.queryByText("Wipe vault")).toBeNull();
    expect(screen.queryByText("Change the key")).toBeNull();
  });

  it("locked, opens the card with the passphrase on first load, lists only the env file's, and clears the passphrase once sent", async () => {
    serve("locked", {}, { slots: ["passphrase"] });
    page();
    const card = await screen.findByRole("dialog", { name: "About Secrets" });
    expect(screen.getByText("The vault is locked")).toBeTruthy();
    expect(card.textContent).toMatch(/by matching their shape, not the exact text/);
    expect(card.textContent).toContain("Names stay hidden while locked: they are encrypted with the vault.");
    expect((screen.getByRole("button", { name: "New secret" }) as HTMLButtonElement).disabled).toBe(true);
    expect(await screen.findByText("Example API")).toBeTruthy();
    expect(screen.queryByText("Rogers Mill portal")).toBeNull();
    const pass = within(card).getByLabelText(/^Passphrase/) as HTMLInputElement;
    fireEvent.change(pass, { target: { value: "correct horse" } });
    fireEvent.click(within(card).getByRole("button", { name: "Unlock" }));
    await waitFor(() => expect(calls.find((c) => c.path === "/api/secrets/unlock")?.body).toEqual({ passphrase: "correct horse" }));
    expect(pass.value).toBe("");
    await waitFor(() => expect(document.querySelector(".kos-toast")?.textContent).toContain("Vault open"));
  });

  it("says why a vault is not ready, with no passphrase field when that is not what it waits for", async () => {
    serve("locked", {}, { slots: ["keyfile"], problem: "The key file is readable by others." });
    page();
    const card = await screen.findByRole("dialog", { name: "About Secrets" });
    expect(card.textContent).toContain("The key file is readable by others.");
    expect(within(card).queryByLabelText(/^Passphrase/)).toBeNull();
  });

  it("says when the try budget is spent", async () => {
    serve(
      "locked",
      {
        "POST /api/secrets/unlock": () => {
          throw new Error("429");
        },
      },
      { slots: ["passphrase"] },
    );
    page();
    const card = await screen.findByRole("dialog", { name: "About Secrets" });
    fireEvent.change(within(card).getByLabelText(/^Passphrase/), { target: { value: "guess" } });
    fireEvent.click(within(card).getByRole("button", { name: "Unlock" }));
    expect(await screen.findByText(/Too many tries/)).toBeTruthy();
  });

  it("says when the vault is locked that the Mac opens it, and why it did not", async () => {
    serve("locked", {}, { slots: ["passphrase", "device"], devices: [{ id: "s2", name: "Studio Mac" }], atLogin: "KOS for Mac did not open the vault (Studio Mac: the device is offline); the passphrase still opens it" });
    page();
    const card = await screen.findByRole("dialog", { name: "About Secrets" });
    expect(card.textContent).toMatch(/KOS for Mac on Studio Mac opens the vault when it connects/);
    expect(card.textContent).toMatch(/the device is offline/);
  });

  it("draws a row a secret: its hint, where it is used, the env file's apart, and one used nowhere in warn", async () => {
    serve("ready");
    page();
    const row = (await screen.findByText("Rogers Mill portal")).closest("li")!;
    expect(row.textContent).toContain("••••••••");
    expect(row.textContent).toContain("portal.example.com");
    const none = screen.getByText("Wi-Fi at the shop").closest("li")!;
    expect(none.querySelector(".secret-unused")?.textContent).toBe("Not in use: say where it goes");
    expect(screen.getByRole("list", { name: "From the env file" }).textContent).toContain("Example API");
    expect(document.body.innerHTML).not.toContain("test-not-real-0001");
  });

  it("filters by kind and by the words typed", async () => {
    serve("ready");
    page();
    await screen.findByText("Rogers Mill portal");
    fireEvent.click(screen.getByRole("button", { name: /^Notes/ }));
    expect(screen.queryByText("Rogers Mill portal")).toBeNull();
    expect(screen.getByText("Wi-Fi at the shop")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /^All/ }));
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "portal.example" } });
    expect(screen.getByText("Rogers Mill portal")).toBeTruthy();
    expect(screen.queryByText("Wi-Fi at the shop")).toBeNull();
  });

  it("opens a secret in its pane: hints, never a value, the uses and the remembered site", async () => {
    serve("ready");
    page();
    const pane = await openRow("Rogers Mill portal");
    expect(within(pane).getByText("Password", { selector: "dt" }).nextSibling?.textContent).toBe("••••••••");
    expect(await within(pane).findByText("filled")).toBeTruthy();
    expect(within(within(pane).getByRole("region", { name: "Remembered sites" })).getByText("https://portal.example.com")).toBeTruthy();
    expect(document.body.innerHTML).not.toContain("test-not-real-0001");
    for (const f of document.querySelectorAll<HTMLInputElement>("[data-secret]")) expect(f.value).toBe("");
  });

  it("asks before a new place, sends it on Allow, and names it in the row and the toast", async () => {
    let sent: unknown;
    serve("ready", {
      "PATCH /api/secrets/wifi-shop-2b2b": (_m, body) => {
        sent = body;
        return { ...wifi, use: { ...wifi.use, apps: ["com.example.notes"] } };
      },
    });
    page();
    const pane = await openRow("Wi-Fi at the shop");
    const add = within(pane).getByLabelText("Add to Mac apps");
    fireEvent.change(add, { target: { value: "com.example.notes" } });
    fireEvent.keyDown(add, { key: "Enter" });
    const allow = await within(pane).findByRole("group", { name: "Allow this change" });
    expect(allow.textContent).toContain("Wi-Fi at the shop may be used on com.example.notes");
    expect(calls.some((c) => c.method === "PATCH")).toBe(false);
    fireEvent.click(within(allow).getByRole("button", { name: "Allow" }));
    await waitFor(() => expect(sent).toEqual({ use: { web: { origins: [], frames: [] }, apps: ["com.example.notes"], http: { hosts: [] } } }));
    await waitFor(() => expect(within(screen.getByRole("list", { name: "In the vault" })).getByText("Wi-Fi at the shop").closest("li")!.textContent).toContain("com.example.notes"));
    await toastSays("Wi-Fi at the shop: may now be used on com.example.notes");
  });

  it("drops a new place on Cancel, sending nothing", async () => {
    serve("ready");
    page();
    const pane = await openRow("Wi-Fi at the shop");
    const add = within(pane).getByLabelText("Add to Sites");
    fireEvent.change(add, { target: { value: "https://other.example.com" } });
    fireEvent.keyDown(add, { key: "Enter" });
    fireEvent.click(within(await within(pane).findByRole("group", { name: "Allow this change" })).getByRole("button", { name: "Cancel" }));
    expect(within(pane).queryByRole("group", { name: "Allow this change" })).toBeNull();
    expect(within(pane).queryByText("https://other.example.com")).toBeNull();
    expect(calls.some((c) => c.method === "PATCH")).toBe(false);
  });

  it("drops a waiting Allow once a place is taken away, so it never writes back what was removed", async () => {
    const bodies: { use: SecretSummary["use"] }[] = [];
    serve("ready", {
      "PATCH /api/secrets/rogers-mill-9xq1": (_m, body) => {
        bodies.push(body as { use: SecretSummary["use"] });
        return { ...login, use: (body as { use: SecretSummary["use"] }).use };
      },
    });
    page();
    const pane = await openRow("Rogers Mill portal");
    const add = within(pane).getByLabelText("Add to Sites");
    fireEvent.change(add, { target: { value: "https://other.example.com" } });
    fireEvent.keyDown(add, { key: "Enter" });
    expect(await within(pane).findByRole("group", { name: "Allow this change" })).toBeTruthy();
    fireEvent.click(within(pane).getByRole("button", { name: "Remove https://portal.example.com" }));
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]!.use.web.origins).toEqual([]);
    expect(within(pane).queryByRole("group", { name: "Allow this change" })).toBeNull();
  });

  it("drops a waiting Allow for unattended once when KOS asks is tightened", async () => {
    const bodies: { policy: SecretSummary["policy"] }[] = [];
    serve("ready", {
      "PATCH /api/secrets/rogers-mill-9xq1": (_m, body) => {
        const b = body as { policy: SecretSummary["policy"] };
        bodies.push(b);
        return { ...login, policy: b.policy };
      },
    });
    page();
    const pane = await openRow("Rogers Mill portal");
    fireEvent.click(within(pane).getByRole("switch", { name: "Use it when you're not there" }));
    expect(await within(pane).findByRole("group", { name: "Allow this change" })).toBeTruthy();
    fireEvent.click(within(pane).getByRole("button", { name: "Every time" }));
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]!.policy).toMatchObject({ ask: "always", unattended: false });
    expect(within(pane).queryByRole("group", { name: "Allow this change" })).toBeNull();
  });

  it("undoes an old toast's own change onto the secret as it is now, never putting back a place taken away since", async () => {
    let now: SecretSummary = login;
    const bodies: { use: SecretSummary["use"] }[] = [];
    serve("ready", {
      "PATCH /api/secrets/rogers-mill-9xq1": (_m, body) => {
        const b = body as { use: SecretSummary["use"] };
        bodies.push(b);
        now = { ...now, use: b.use };
        return now;
      },
    });
    page();
    let pane = await openRow("Rogers Mill portal");
    const add = within(pane).getByLabelText("Add to Sites");
    fireEvent.change(add, { target: { value: "https://other.example.com" } });
    fireEvent.keyDown(add, { key: "Enter" });
    fireEvent.click(within(await within(pane).findByRole("group", { name: "Allow this change" })).getByRole("button", { name: "Allow" }));
    await toastSays("Rogers Mill portal: may now be used on other.example.com");
    // The pane shut and opened again; portal.example.com taken away there.
    fireEvent.click(within(pane).getByRole("button", { name: "Close" }));
    pane = await openRow("Rogers Mill portal");
    fireEvent.click(within(pane).getByRole("button", { name: "Remove https://portal.example.com" }));
    await waitFor(() => expect(bodies).toHaveLength(2));
    // The first toast's Undo takes other.example.com away, and nothing else: portal.example.com stays gone, unasked.
    const first = screen.getByText("Rogers Mill portal: may now be used on other.example.com").closest(".kos-toast") as HTMLElement;
    fireEvent.click(within(first).getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(bodies).toHaveLength(3));
    expect(bodies[2]!.use.web.origins).toEqual([]);
    expect(within(pane).queryByRole("group", { name: "Allow this change" })).toBeNull();
  });

  it("sends the version it read, and on a refusal as stale reads the list again and says nothing was changed", async () => {
    serve("ready", {
      "GET /api/secrets": () => ({ secrets: [{ ...login, version: 4 }, wifi, env] }),
      "PATCH /api/secrets/rogers-mill-9xq1": () => {
        throw new Error("409");
      },
    });
    page();
    const pane = await openRow("Rogers Mill portal");
    fireEvent.click(within(pane).getByRole("button", { name: "Remove https://portal.example.com" }));
    await waitFor(() => expect(calls.find((c) => c.method === "PATCH")?.body).toMatchObject({ expected: 4 }));
    await toastSays("It is read again; nothing was changed.");
    await waitFor(() => expect(calls.filter((c) => c.method === "GET" && c.path === "/api/secrets")).toHaveLength(2));
  });

  it("takes a place away at once, and asks before its Undo puts it back", async () => {
    const bodies: unknown[] = [];
    serve("ready", {
      "PATCH /api/secrets/rogers-mill-9xq1": (_m, body) => {
        bodies.push(body);
        return { ...login, use: (body as { use: SecretSummary["use"] }).use };
      },
    });
    page();
    const pane = await openRow("Rogers Mill portal");
    fireEvent.click(within(pane).getByRole("button", { name: "Remove https://portal.example.com" }));
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).toEqual({ use: { web: { origins: [], frames: [] }, apps: [], http: { hosts: [] } } });
    await toastSays("Rogers Mill portal: no longer on portal.example.com");
    fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
    const allow = await within(pane).findByRole("group", { name: "Allow this change" });
    expect(bodies).toHaveLength(1);
    fireEvent.click(within(allow).getByRole("button", { name: "Allow" }));
    await waitFor(() => expect(bodies).toHaveLength(2));
    expect(bodies[1]).toEqual({ use: login.use });
    await toastSays("Put back: Rogers Mill portal: may now be used on portal.example.com");
  });

  it("asks before letting it be used when nobody is there, and turns that off at once with Undo", async () => {
    const bodies: { policy: SecretSummary["policy"] }[] = [];
    let unattended = false;
    serve("ready", {
      "PATCH /api/secrets/rogers-mill-9xq1": (_m, body) => {
        const b = body as { policy: SecretSummary["policy"] };
        bodies.push(b);
        unattended = b.policy.unattended;
        return { ...login, policy: { ...login.policy, unattended } };
      },
    });
    page();
    const pane = await openRow("Rogers Mill portal");
    fireEvent.click(within(pane).getByRole("switch", { name: "Use it when you're not there" }));
    const allow = await within(pane).findByRole("group", { name: "Allow this change" });
    expect(allow.textContent).toContain("may now be used when you're not there");
    expect(bodies).toHaveLength(0);
    fireEvent.click(within(allow).getByRole("button", { name: "Allow" }));
    await waitFor(() => expect(bodies[0]?.policy.unattended).toBe(true));
    // Sites remembered stay as they are.
    expect(bodies[0]!.policy.grants).toEqual(login.policy.grants);
    await toastSays("Rogers Mill portal: may now be used when you're not there");
    fireEvent.click(within(pane).getByRole("switch", { name: "Use it when you're not there" }));
    await waitFor(() => expect(bodies).toHaveLength(2));
    expect(bodies[1]!.policy.unattended).toBe(false);
    await toastSays("Rogers Mill portal: only when you're here");
  });

  it("asks before a looser ask, and tightens one at once", async () => {
    const bodies: { policy: SecretSummary["policy"] }[] = [];
    serve("ready", {
      "PATCH /api/secrets/wifi-shop-2b2b": (_m, body) => {
        const b = body as { policy: SecretSummary["policy"] };
        bodies.push(b);
        return { ...wifi, policy: b.policy };
      },
    });
    page();
    const pane = await openRow("Wi-Fi at the shop");
    fireEvent.click(within(pane).getByRole("button", { name: "Once per request" }));
    fireEvent.click(within(await within(pane).findByRole("group", { name: "Allow this change" })).getByRole("button", { name: "Allow" }));
    await waitFor(() => expect(bodies[0]?.policy.ask).toBe("turn"));
    await toastSays("Wi-Fi at the shop: asks once per request");
    fireEvent.click(within(pane).getByRole("button", { name: "Every time" }));
    await waitFor(() => expect(bodies[1]?.policy.ask).toBe("always"));
    expect(within(pane).queryByRole("group", { name: "Allow this change" })).toBeNull();
  });

  it("edits the values in the pane, sending only what was typed, and keeps it typed through a refused save", async () => {
    let refuse = true;
    serve("ready", {
      "PATCH /api/secrets/rogers-mill-9xq1": () => {
        if (refuse) throw new Error("400");
        return login;
      },
    });
    page();
    const pane = await openRow("Rogers Mill portal");
    fireEvent.click(within(pane).getByRole("button", { name: "Edit its label and values" }));
    const editor = await screen.findByRole("complementary", { name: "Edit Rogers Mill portal" });
    const pw = within(editor).getByLabelText(/^Password/) as HTMLInputElement;
    for (const f of editor.querySelectorAll<HTMLInputElement>("[data-secret]")) expect(f.value).toBe("");
    expect(pw.value).toBe("");
    expect(pw.placeholder).toBe("Unchanged");
    fireEvent.change(pw, { target: { value: "test-not-real-0002" } });
    fireEvent.click(within(editor).getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Refused")).toBeTruthy();
    expect(pw.value).toBe("test-not-real-0002");
    refuse = false;
    fireEvent.click(within(editor).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(calls.filter((c) => c.method === "PATCH")).toHaveLength(2));
    expect(calls.filter((c) => c.method === "PATCH")[1]!.body).toEqual({ label: "Rogers Mill portal", values: { password: "test-not-real-0002" } });
    await toastSays("Saved Rogers Mill portal");
    expect(document.body.innerHTML).not.toContain("test-not-real-0002");
  });

  it("asks before an edit with something typed is let go, and keeps it on Keep editing", async () => {
    serve("ready");
    page();
    const pane = await openRow("Rogers Mill portal");
    fireEvent.click(within(pane).getByRole("button", { name: "Edit its label and values" }));
    const editor = await screen.findByRole("complementary", { name: "Edit Rogers Mill portal" });
    const pw = within(editor).getByLabelText(/^Password/) as HTMLInputElement;
    fireEvent.change(pw, { target: { value: "test-not-real-0005" } });
    fireEvent.click(within(editor).getByRole("button", { name: "Close" }));
    const ask = await within(editor).findByRole("alertdialog", { name: "Discard the changes" });
    fireEvent.click(within(ask).getByRole("button", { name: "Keep editing" }));
    expect(pw.value).toBe("test-not-real-0005");
    // Another row is a step away too.
    fireEvent.click(rowOf(within(screen.getByRole("list", { name: "In the vault" })).getByText("Wi-Fi at the shop")));
    fireEvent.click(within(await within(editor).findByRole("alertdialog", { name: "Discard the changes" })).getByRole("button", { name: "Discard" }));
    expect(await screen.findByRole("complementary", { name: "Wi-Fi at the shop" })).toBeTruthy();
    expect(calls.some((c) => c.method === "PATCH")).toBe(false);
    expect(document.body.innerHTML).not.toContain("test-not-real-0005");
  });

  it("lets an edit with nothing typed go at once", async () => {
    serve("ready");
    page();
    const pane = await openRow("Rogers Mill portal");
    fireEvent.click(within(pane).getByRole("button", { name: "Edit its label and values" }));
    const editor = await screen.findByRole("complementary", { name: "Edit Rogers Mill portal" });
    fireEvent.click(within(editor).getByRole("button", { name: "Cancel" }));
    expect(await screen.findByRole("complementary", { name: "Rogers Mill portal" })).toBeTruthy();
  });

  it("saves a new API key's hosts with bearer, as its chips show", async () => {
    serve("ready", { "POST /api/secrets": () => ({ handle: "example-x1y2" }) });
    page();
    fireEvent.click(await screen.findByRole("button", { name: "New secret" }));
    fireEvent.click(await screen.findByRole("button", { name: "API key" }));
    fireEvent.change(screen.getByLabelText("Label", { exact: false }), { target: { value: "Example" } });
    fireEvent.change(screen.getByLabelText(/^Token/), { target: { value: "test-not-real-token-0003" } });
    const host = screen.getByLabelText("Add to API hosts");
    fireEvent.change(host, { target: { value: "api.example.com" } });
    fireEvent.keyDown(host, { key: "Enter" });
    fireEvent.click(screen.getAllByText("Create").find((b) => b.closest(".sheet-foot"))!);
    await waitFor(() => expect(calls.some((c) => c.method === "POST" && c.path === "/api/secrets")).toBe(true));
    const sent = calls.find((c) => c.method === "POST" && c.path === "/api/secrets")!.body as { use: { http: unknown }; values: unknown };
    expect(sent.use.http).toEqual({ hosts: ["api.example.com"], as: "bearer" });
    expect(sent.values).toEqual({ token: "test-not-real-token-0003" });
    await toastSays("Added Example");
  });

  it("says a taken label and an empty value under their fields, and keeps Create off while the label is taken", async () => {
    serve("ready");
    page();
    fireEvent.click(await screen.findByRole("button", { name: "New secret" }));
    const create = (): HTMLButtonElement => screen.getAllByText("Create").find((b) => b.closest(".sheet-foot"))! as HTMLButtonElement;
    fireEvent.click(create());
    expect(await screen.findByText("Give the secret a name.")).toBeTruthy();
    expect(screen.getByText("Type the password.")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Label", { exact: false }), { target: { value: "rogers mill portal " } });
    expect(screen.getByText("There is already a secret called “Rogers Mill portal”. Pick another name.")).toBeTruthy();
    expect(create().disabled).toBe(true);
  });

  it("warns of an API key with no host, and offers no per-site ask for it", async () => {
    serve("ready");
    page();
    fireEvent.click(await screen.findByRole("button", { name: "New secret" }));
    fireEvent.click(await screen.findByRole("button", { name: "API key" }));
    expect(screen.getByText(/With no host, KOS can't send this key anywhere/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Once per site" })).toBeNull();
  });

  it("revokes a remembered site", async () => {
    serve("ready", { "DELETE /api/secrets/rogers-mill-9xq1/grants/https%3A%2F%2Fportal.example.com": () => ({ ...login, policy: { ...login.policy, grants: [] } }) });
    page();
    const pane = await openRow("Rogers Mill portal");
    fireEvent.click(within(pane).getByText("Revoke"));
    expect(await within(pane).findByText(/None yet/)).toBeTruthy();
  });

  it("shows an env secret read-only: no edit, no delete, no reveal", async () => {
    serve("ready");
    page();
    const pane = await openRow("Example API");
    expect(within(pane).getByText(/it cannot be changed here/)).toBeTruthy();
    expect(within(pane).queryByRole("button", { name: /Edit/ })).toBeNull();
    expect(within(pane).queryByText("Delete")).toBeNull();
    expect(within(pane).queryByText("Reveal")).toBeNull();
  });

  it("asks before deleting, then takes the row away and says so", async () => {
    serve("ready", { "DELETE /api/secrets/rogers-mill-9xq1": () => ({ ok: true }) });
    page();
    const pane = await openRow("Rogers Mill portal");
    fireEvent.click(within(pane).getByText("Delete"));
    expect(calls.some((c) => c.method === "DELETE")).toBe(false);
    const pop = await screen.findByRole("alertdialog");
    fireEvent.click(pop.querySelector(".btn--danger")!);
    await waitFor(() => expect(calls.some((c) => c.method === "DELETE" && c.path === "/api/secrets/rogers-mill-9xq1")).toBe(true));
    await toastSays("Deleted Rogers Mill portal");
    expect(screen.queryByText("Rogers Mill portal")).toBeNull();
  });

  it("reveals after the label is typed, for 30 seconds, then clears it, never onto the clipboard", async () => {
    serve("ready", { "POST /api/secrets/rogers-mill-9xq1/reveal": () => ({ value: "test-not-real-0001" }) });
    const writes = vi.fn(async () => undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText: writes, write: writes }, configurable: true });
    page();
    const pane = await openRow("Rogers Mill portal");
    fireEvent.change(within(pane).getByLabelText(/Type “Rogers Mill portal” to confirm/), { target: { value: "Rogers Mill portal" } });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    fireEvent.click(within(pane).getByRole("button", { name: "Reveal" }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(calls.find((c) => c.path.endsWith("/reveal"))?.body).toEqual({ field: "password", label: "Rogers Mill portal" });
    expect(document.querySelector(".secret-revealed-value")?.textContent).toBe("test-not-real-0001");
    expect(screen.queryByText("Copy")).toBeNull();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(REVEAL_MS);
    });
    expect(document.body.innerHTML).not.toContain("test-not-real-0001");
    expect(writes).not.toHaveBeenCalled();
  });

  it("reveals with the vault's passphrase when it has one, clears the passphrase field, and Hide wipes the value", async () => {
    serve("ready", { "POST /api/secrets/rogers-mill-9xq1/reveal": () => ({ value: "test-not-real-0001" }) }, { slots: ["passphrase"] });
    page();
    const pane = await openRow("Rogers Mill portal");
    const pass = within(pane).getByLabelText(/^Vault passphrase/) as HTMLInputElement;
    fireEvent.change(pass, { target: { value: "scratch-pass" } });
    fireEvent.click(within(pane).getByRole("button", { name: "Reveal" }));
    await waitFor(() => expect(document.querySelector(".secret-revealed-value")?.textContent).toBe("test-not-real-0001"));
    expect(calls.find((c) => c.path.endsWith("/reveal"))?.body).toEqual({ field: "password", passphrase: "scratch-pass" });
    fireEvent.click(within(pane).getByRole("button", { name: "Hide" }));
    expect(document.body.innerHTML).not.toContain("test-not-real-0001");
    expect((within(pane).getByLabelText(/^Vault passphrase/) as HTMLInputElement).value).toBe("");
  });

  it("keeps a passphrase that did not open the vault, selected to type over", async () => {
    serve(
      "locked",
      {
        "POST /api/secrets/unlock": () => {
          throw new Error("400");
        },
      },
      { slots: ["passphrase"] },
    );
    page();
    const card = await screen.findByRole("dialog", { name: "About Secrets" });
    const pass = within(card).getByLabelText(/^Passphrase/) as HTMLInputElement;
    await waitFor(() => expect(document.activeElement).toBe(pass));
    fireEvent.change(pass, { target: { value: "wrong one" } });
    fireEvent.click(within(card).getByRole("button", { name: "Unlock" }));
    expect(await within(card).findByText("Refused")).toBeTruthy();
    expect(pass.value).toBe("wrong one");
    expect([pass.selectionStart, pass.selectionEnd]).toEqual([0, "wrong one".length]);
  });
});
