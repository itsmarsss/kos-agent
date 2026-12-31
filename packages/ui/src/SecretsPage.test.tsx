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
    const pass = await screen.findByLabelText(/^Passphrase \(optional\)/);
    fireEvent.click(screen.getByText("Create vault"));
    await waitFor(() => expect(calls.some((c) => c.path === "/api/secrets/init")).toBe(true));
    expect(calls.find((c) => c.path === "/api/secrets/init")!.body).toEqual({});
    expect(screen.getByLabelText(/^Type it again/).getAttribute("autocomplete")).toBe("new-password");
    expect((pass as HTMLInputElement).type).toBe("password");
  });

  it("says the vault is open in the bar, whose press goes to where the vault is managed", async () => {
    serve("ready");
    page();
    fireEvent.click(await screen.findByRole("button", { name: "Vault open" }));
    expect(window.location.hash).toBe("#/settings/security");
    expect(screen.queryByRole("dialog")).toBeNull();
    window.location.hash = "";
  });

  it("locked, is where it is unlocked: one passphrase in the page, no popup, only the env file's rows, and the list in its place once open", async () => {
    let state: VaultStatus["state"] = "locked";
    serve(
      "locked",
      {
        "POST /api/secrets/unlock": () => ((state = "ready"), { state, slots: ["passphrase"], scrubbed: 0 }),
        "GET /api/secrets": () => ({ secrets: state === "ready" ? [login, env] : [env] }),
      },
      { slots: ["passphrase"] },
    );
    page();
    const box = await screen.findByRole("region", { name: "Vault locked" });
    const pass = within(box).getByLabelText("Passphrase") as HTMLInputElement;
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.querySelectorAll("form")).toHaveLength(1);
    expect(box.textContent).toBe("Vault lockedUnlock");
    // Nothing that needs the vault is offered beside it.
    expect(screen.queryByRole("button", { name: "New secret" })).toBeNull();
    expect(screen.queryByRole("searchbox")).toBeNull();
    expect(await screen.findByText("Example API")).toBeTruthy();
    expect(screen.queryByText("Rogers Mill portal")).toBeNull();
    // The bar's chip puts the focus in the passphrase, and opens nothing.
    pass.blur();
    fireEvent.click(screen.getByRole("button", { name: "Vault locked" }));
    expect(document.activeElement).toBe(pass);
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.change(pass, { target: { value: "correct horse" } });
    fireEvent.submit(pass.form!);
    await waitFor(() => expect(calls.find((c) => c.path === "/api/secrets/unlock")?.body).toEqual({ passphrase: "correct horse" }));
    expect(pass.value).toBe("");
    // The list is whole as the lock goes: never the env file's rows alone, or a skeleton.
    await waitFor(() => expect(screen.queryByRole("region", { name: "Vault locked" })).toBeNull());
    expect(screen.getByText("Rogers Mill portal")).toBeTruthy();
    expect(screen.getByRole("button", { name: "New secret" })).toBeTruthy();
    // The list says it is open; no toast says it again.
    expect(document.querySelector(".kos-toast")).toBeNull();
  });

  it("says why a vault is not ready, with no passphrase field when that is not what it waits for", async () => {
    serve("locked", {}, { slots: ["keyfile"], problem: "the key file does not open this vault" });
    page();
    const box = await screen.findByRole("region", { name: "Vault locked" });
    expect(box.textContent).toBe("Vault lockedNo passphrase is set. The key file does not open this vault.");
    expect(within(box).queryByLabelText("Passphrase")).toBeNull();
    // Nothing to go to: the chip is no button.
    expect(screen.queryByRole("button", { name: "Vault locked" })).toBeNull();
  });

  it("says how long until a try is free when the budget is spent, and lets it through then", async () => {
    serve("locked", {}, { slots: ["passphrase"] });
    page();
    const pass = (await screen.findByLabelText("Passphrase")) as HTMLInputElement;
    const unlock = screen.getByRole("button", { name: "Unlock" }) as HTMLButtonElement;
    let tries = 0;
    const real = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementation(async (path, init) => {
      if (path !== "/api/secrets/unlock" || ++tries > 1) return real(path, init);
      return new Response(JSON.stringify({ error: "at most 5 passphrase tries in 10 minutes; try again later", retryMs: 480_000 }), { status: 429 });
    });
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
    fireEvent.change(pass, { target: { value: "guess" } });
    fireEvent.submit(pass.form!);
    await act(async () => void (await new Promise((r) => setTimeout(r, 20))));
    expect(screen.getByRole("alert").textContent).toBe("Too many tries. Try again in 8 minutes.");
    expect(unlock.disabled).toBe(true);
    fireEvent.submit(pass.form!);
    expect(tries).toBe(1);
    act(() => void vi.advanceTimersByTime(425_000));
    expect(screen.getByRole("alert").textContent).toBe("Too many tries. Try again in a minute.");
    act(() => void vi.advanceTimersByTime(60_000));
    expect(unlock.disabled).toBe(false);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("says when the vault is locked why KOS for Mac did not open it", async () => {
    serve("locked", {}, { slots: ["passphrase", "device"], devices: [{ id: "s2", name: "Studio Mac" }], atLogin: "KOS for Mac did not open the vault (Studio Mac: the device is offline)" });
    page();
    expect((await screen.findByRole("region", { name: "Vault locked" })).textContent).toMatch(/the device is offline/);
    // How it opens is Settings': nothing here names a Mac that did nothing wrong.
    cleanup();
    serve("locked", {}, { slots: ["passphrase", "device"], devices: [{ id: "s2", name: "Studio Mac" }] });
    page();
    expect((await screen.findByRole("region", { name: "Vault locked" })).textContent).not.toMatch(/Studio Mac/);
  });

  it("draws a row a secret: its hint, where it is used, the env file's apart, and one used nowhere in warn", async () => {
    serve("ready");
    page();
    const row = (await screen.findByText("Rogers Mill portal")).closest("li")!;
    expect(row.textContent).toContain("••••••••");
    expect(row.textContent).toContain("portal.example.com");
    const none = screen.getByText("Wi-Fi at the shop").closest("li")!;
    expect(none.querySelector(".secret-unused")?.textContent).toBe("Not in use");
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

  /** The pane's Where and When form: its save row, once something is changed. */
  const saveRow = (pane: HTMLElement): HTMLElement => within(pane).getByRole("group", { name: "Save where and when" });
  const patched = (): { method: string; path: string; body: unknown }[] => calls.filter((c) => c.method === "PATCH");

  it("keeps a new place in the form until Allow and save, says what it changes, and names it after", async () => {
    let sent: unknown;
    serve("ready", {
      "GET /api/secrets": () => ({ secrets: [{ ...login, version: 3 }, { ...wifi, version: 7 }, env] }),
      "PATCH /api/secrets/wifi-shop-2b2b": (_m, body) => {
        sent = body;
        return { ...wifi, version: 8, use: { ...wifi.use, apps: ["com.example.notes"] } };
      },
    });
    page();
    const pane = await openRow("Wi-Fi at the shop");
    const add = within(pane).getByLabelText("Add to Mac apps");
    fireEvent.change(add, { target: { value: "com.example.notes" } });
    fireEvent.keyDown(add, { key: "Enter" });
    fireEvent.click(within(pane).getByRole("switch", { name: "Use it when you're not there" }));
    const row = saveRow(pane);
    expect(row.textContent).toContain("Wi-Fi at the shop: may now be used on com.example.notes; may now be used when you're not there");
    expect(patched()).toHaveLength(0);
    // It lets KOS do more: the button says so.
    expect(within(row).queryByRole("button", { name: "Save" })).toBeNull();
    fireEvent.click(within(row).getByRole("button", { name: "Allow and save" }));
    await waitFor(() => expect(sent).toMatchObject({ use: { apps: ["com.example.notes"] }, policy: { unattended: true }, expected: 7 }));
    await toastSays("Wi-Fi at the shop: may now be used on com.example.notes; may now be used when you're not there");
    await waitFor(() => expect(within(screen.getByRole("list", { name: "In the vault" })).getByText("Wi-Fi at the shop").closest("li")!.textContent).toContain("com.example.notes"));
  });

  it("saves a narrowing with a plain Save, and Cancel writes nothing and puts the form back", async () => {
    serve("ready", {
      "PATCH /api/secrets/rogers-mill-9xq1": (_m, body) => ({ ...login, use: (body as { use: SecretSummary["use"] }).use }),
    });
    page();
    const pane = await openRow("Rogers Mill portal");
    fireEvent.click(within(pane).getByRole("button", { name: "Remove https://portal.example.com" }));
    expect(saveRow(pane).textContent).toContain("Rogers Mill portal: no longer on portal.example.com");
    fireEvent.click(within(saveRow(pane)).getByRole("button", { name: "Cancel" }));
    expect(within(within(pane).getByRole("region", { name: "Where KOS may use it" })).getByText("https://portal.example.com")).toBeTruthy();
    expect(within(pane).queryByRole("group", { name: "Save where and when" })).toBeNull();
    fireEvent.click(within(pane).getByRole("button", { name: "Every time" }));
    fireEvent.click(within(saveRow(pane)).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(patched()).toHaveLength(1));
    expect(patched()[0]!.body).toMatchObject({ policy: { ask: "always", grants: login.policy.grants } });
  });

  it("writes nothing of where or when without a Save: changes, a pane shut, another row", async () => {
    serve("ready");
    page();
    const pane = await openRow("Rogers Mill portal");
    fireEvent.click(within(pane).getByRole("switch", { name: "Use it when you're not there" }));
    fireEvent.click(within(pane).getByRole("button", { name: "Once per request" }));
    fireEvent.click(within(pane).getByRole("button", { name: "Close" }));
    const ask = await within(pane).findByRole("alertdialog", { name: "Discard the changes" });
    fireEvent.click(within(ask).getByRole("button", { name: "Discard" }));
    await waitFor(() => expect(screen.queryByRole("complementary", { name: "Rogers Mill portal" })).toBeNull());
    expect(patched()).toHaveLength(0);
  });

  it("refused as stale, keeps the owner's changes, says what changed elsewhere, and saves again over it", async () => {
    let refuse = true;
    let version = 3;
    const elsewhere = { ...login, version: 4, use: { ...login.use, apps: ["com.example.mail"] } };
    serve("ready", {
      "GET /api/secrets": () => ({ secrets: [refuse ? { ...login, version } : elsewhere, wifi, env] }),
      "PATCH /api/secrets/rogers-mill-9xq1": (_m, body) => {
        if (refuse) {
          refuse = false;
          throw new Error("409");
        }
        version = 5;
        return { ...elsewhere, version, policy: { ...elsewhere.policy, ...(body as { policy: object }).policy } };
      },
    });
    page();
    const pane = await openRow("Rogers Mill portal");
    fireEvent.click(within(pane).getByRole("button", { name: "Every time" }));
    fireEvent.click(within(saveRow(pane)).getByRole("button", { name: "Save" }));
    expect(await within(pane).findByText(/Changed elsewhere: may now be used on com.example.mail/)).toBeTruthy();
    expect(patched()[0]!.body).toMatchObject({ expected: 3 });
    // The owner's change is still there, to save over the secret as it is now.
    expect(within(pane).getByRole("button", { name: "Every time" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(within(saveRow(pane)).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(patched()).toHaveLength(2));
    expect(patched()[1]!.body).toMatchObject({ expected: 4, use: { apps: ["com.example.mail"] }, policy: { ask: "always" } });
  });

  it("brings back a place removed elsewhere while the owner edits places, as something to Allow and save", async () => {
    let refuse = true;
    const opened = { ...login, version: 3, use: { ...login.use, apps: ["com.example.old"] } };
    // Elsewhere, portal.example.com was taken away.
    const elsewhere = { ...opened, version: 4, use: { ...opened.use, web: { origins: [], frames: [] } } };
    serve("ready", {
      "GET /api/secrets": () => ({ secrets: [refuse ? opened : elsewhere, wifi, env] }),
      "PATCH /api/secrets/rogers-mill-9xq1": (_m, body) => {
        if (refuse) {
          refuse = false;
          throw new Error("409");
        }
        return { ...elsewhere, version: 5, use: (body as { use: SecretSummary["use"] }).use };
      },
    });
    page();
    const pane = await openRow("Rogers Mill portal");
    fireEvent.click(within(pane).getByRole("button", { name: "Remove com.example.old" }));
    fireEvent.click(within(saveRow(pane)).getByRole("button", { name: "Save" }));
    expect(await within(pane).findByText(/Changed elsewhere: no longer on portal.example.com/)).toBeTruthy();
    // The owner's form still has portal.example.com: over the secret as it is now, that is a widening.
    expect(saveRow(pane).textContent).toContain("may now be used on portal.example.com");
    fireEvent.click(within(saveRow(pane)).getByRole("button", { name: "Allow and save" }));
    await waitFor(() => expect(patched()).toHaveLength(2));
    expect(patched()[1]!.body).toMatchObject({ expected: 4 });
  });

  it("refused as stale for a remembered site added elsewhere, still says it changed elsewhere", async () => {
    let refuse = true;
    const opened = { ...login, version: 3, policy: { ...login.policy, grants: [] } };
    const elsewhere = { ...opened, version: 4, policy: { ...opened.policy, grants: [{ origin: "https://portal.example.com", at: Date.now() }] } };
    serve("ready", {
      "GET /api/secrets": () => ({ secrets: [refuse ? opened : elsewhere, wifi, env] }),
      "PATCH /api/secrets/rogers-mill-9xq1": () => {
        refuse = false;
        throw new Error("409");
      },
    });
    page();
    const pane = await openRow("Rogers Mill portal");
    fireEvent.click(within(pane).getByRole("button", { name: "Every time" }));
    fireEvent.click(within(saveRow(pane)).getByRole("button", { name: "Save" }));
    expect(await within(pane).findByText("Changed elsewhere: its label, values or remembered sites. Your changes are kept.")).toBeTruthy();
    // Saved again over the secret as it is now: its version, and the site remembered elsewhere kept.
    routes["PATCH /api/secrets/rogers-mill-9xq1"] = (_m, body) => ({ ...elsewhere, version: 5, policy: (body as { policy: SecretSummary["policy"] }).policy });
    fireEvent.click(within(saveRow(pane)).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(patched()).toHaveLength(2));
    expect(patched()[1]!.body).toMatchObject({ expected: 4, policy: { ask: "always", grants: elsewhere.policy.grants } });
  });

  it("says when reading again after a refusal fails, and again when Retry reading fails", async () => {
    let reads = 0;
    let version = 3;
    serve("ready", {
      "GET /api/secrets": () => {
        reads += 1;
        if (reads > 1) throw new Error("500");
        return { secrets: [{ ...login, version }, wifi, env] };
      },
      "PATCH /api/secrets/rogers-mill-9xq1": () => {
        throw new Error("409");
      },
    });
    page();
    const pane = await openRow("Rogers Mill portal");
    fireEvent.click(within(pane).getByRole("button", { name: "Every time" }));
    fireEvent.click(within(saveRow(pane)).getByRole("button", { name: "Save" }));
    expect(await within(pane).findByText(/reading it again failed/)).toBeTruthy();
    expect((within(saveRow(pane)).getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(within(pane).getByRole("button", { name: "Retry reading" }));
    expect(await within(pane).findByText(/It failed again/)).toBeTruthy();
    // A read that works at last says something changed elsewhere, and lets the owner save again.
    reads = -10;
    version = 4;
    fireEvent.click(within(pane).getByRole("button", { name: "Retry reading" }));
    expect(within(pane).queryByText(/It failed again/)).toBeNull();
    expect(await within(pane).findByText("Changed elsewhere: its label, values or remembered sites. Your changes are kept.")).toBeTruthy();
    expect((within(saveRow(pane)).getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(false);
    // Saved again, it is over the version read again, never the one the refusal was for.
    expect(patched()).toHaveLength(1);
    expect(patched()[0]!.body).toMatchObject({ expected: 3 });
    routes["PATCH /api/secrets/rogers-mill-9xq1"] = (_m, body) => ({ ...login, version: 5, policy: { ...login.policy, ...(body as { policy: object }).policy } });
    fireEvent.click(within(saveRow(pane)).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(patched()).toHaveLength(2));
    expect(patched()[1]!.body).toMatchObject({ expected: 4, policy: { ask: "always" } });
  });

  it("takes a site revoked in the same pane into the form, with no word of a change elsewhere", async () => {
    const opened = { ...login, version: 3 };
    serve("ready", {
      "GET /api/secrets": () => ({ secrets: [opened, wifi, env] }),
      "DELETE /api/secrets/rogers-mill-9xq1/grants/https%3A%2F%2Fportal.example.com": () => ({ ...opened, version: 4, policy: { ...opened.policy, grants: [] } }),
      "PATCH /api/secrets/rogers-mill-9xq1": (_m, body) => ({ ...opened, version: 5, policy: { ...opened.policy, ...(body as { policy: object }).policy } }),
    });
    page();
    const pane = await openRow("Rogers Mill portal");
    fireEvent.click(within(pane).getByRole("button", { name: "Every time" }));
    fireEvent.click(within(pane).getByText("Revoke"));
    await within(pane).findByText(/None yet/);
    expect(within(pane).queryByText(/Changed elsewhere/)).toBeNull();
    fireEvent.click(within(saveRow(pane)).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(patched()).toHaveLength(1));
    expect(patched()[0]!.body).toMatchObject({ expected: 4, policy: { ask: "always", grants: [] } });
  });

  it("asks before the Edit pencil leaves changes to where and when unsaved", async () => {
    serve("ready");
    page();
    const pane = await openRow("Rogers Mill portal");
    fireEvent.click(within(pane).getByRole("button", { name: "Every time" }));
    fireEvent.click(within(pane).getByRole("button", { name: "Edit its label and values" }));
    expect(await within(pane).findByRole("alertdialog", { name: "Discard the changes" })).toBeTruthy();
    expect(screen.queryByRole("complementary", { name: "Edit Rogers Mill portal" })).toBeNull();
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
    fireEvent.click(screen.getByRole("button", { name: /^Used on/ }));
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
    expect(screen.getByText(/No host: the key can't be sent/)).toBeTruthy();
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
    expect(within(pane).getByText(/Set in the env file as EXAMPLE_KEY/)).toBeTruthy();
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
    const card = await screen.findByRole("region", { name: "Vault locked" });
    const pass = within(card).getByLabelText(/^Passphrase/) as HTMLInputElement;
    await waitFor(() => expect(document.activeElement).toBe(pass));
    fireEvent.change(pass, { target: { value: "wrong one" } });
    fireEvent.click(within(card).getByRole("button", { name: "Unlock" }));
    expect(await within(card).findByText("Refused.")).toBeTruthy();
    expect(pass.value).toBe("wrong one");
    expect([pass.selectionStart, pass.selectionEnd]).toEqual([0, "wrong one".length]);
  });
});

describe("a secret's long press, on a phone", () => {
  const was = window.matchMedia;
  beforeEach(() => {
    window.matchMedia = ((q: string) => ({ matches: q.includes("max-width"), addEventListener() {}, removeEventListener() {} })) as never;
  });
  afterEach(() => {
    window.matchMedia = was;
  });
  const items = (): string[] => screen.getAllByRole("menuitem").map((i) => i.textContent ?? "");

  it("opens, edits and deletes it, and neither shows nor copies a value: those are its pane's, past the step-up", async () => {
    serve("ready", { [`DELETE /api/secrets/${login.handle}`]: () => ({ ok: true }) });
    page();
    fireEvent.click(await screen.findByRole("button", { name: `More for ${login.label}` }));
    expect(items()).toEqual(["Open", "Edit", "Delete"]);
    expect(screen.getByRole("menu").textContent).not.toMatch(/reveal|copy|show|username|password|•/i);
    expect(document.body.textContent).not.toContain("test-not-real-0001");
    expect(calls.filter((c) => /reveal|step/.test(c.path))).toEqual([]);
    // Delete asks first, in the pane's words.
    fireEvent.click(screen.getByRole("menuitem", { name: "Delete" }));
    expect(screen.getByText(`Delete ${login.label}? This cannot be undone.`)).toBeTruthy();
    expect(calls.filter((c) => c.method === "DELETE")).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "Delete for good" }));
    await waitFor(() => expect(screen.queryByText(login.label)).toBeNull());
    expect(calls.filter((c) => c.method === "DELETE").map((c) => c.path)).toEqual([`/api/secrets/${login.handle}`]);
  });

  it("opens on the form for its Edit alone: one come to by its address afterwards shows its view", async () => {
    serve("ready");
    page();
    fireEvent.click(await screen.findByRole("button", { name: `More for ${login.label}` }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Edit" }));
    await screen.findByRole("region", { name: `Edit ${login.label}` });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    fireEvent.click(screen.getByRole("button", { name: /^Back/ }));
    await screen.findByRole("button", { name: `More for ${login.label}` });
    act(() => {
      window.location.hash = `#/secrets?open=${login.handle}`;
      window.dispatchEvent(new HashChangeEvent("hashchange"));
    });
    expect(await screen.findByRole("region", { name: login.label })).toBeTruthy();
    expect(screen.queryByRole("region", { name: `Edit ${login.label}` })).toBeNull();
  });

  it("goes from Edit straight to its label and values, blank as ever", async () => {
    serve("ready");
    page();
    fireEvent.click(await screen.findByRole("button", { name: `More for ${login.label}` }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Edit" }));
    const pane = await screen.findByRole("region", { name: `Edit ${login.label}` });
    expect([...pane.querySelectorAll<HTMLInputElement>("[data-secret]")].map((f) => f.value)).toEqual(["", ""]);
  });

  it("is not there for one from the env file, which is only opened here", async () => {
    serve("ready");
    page();
    await screen.findByText(env.label);
    expect(screen.queryByRole("button", { name: `More for ${env.label}` })).toBeNull();
    expect(screen.getByText(env.label).closest("li")?.hasAttribute("data-row-hold")).toBe(false);
  });
});
