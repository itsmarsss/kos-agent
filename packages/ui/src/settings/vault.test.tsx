// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearToasts, ToastHost } from "@kos/kit";
import type { VaultStatus } from "@kos/shared";

import { VaultCard, WipeRow } from "./vault.js";

let calls: { path: string; body: unknown }[];
let answers: Record<string, () => unknown>;

beforeEach(() => {
  calls = [];
  answers = {};
  vi.stubGlobal(
    "fetch",
    vi.fn(async (path: string, init?: RequestInit) => {
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      calls.push({ path, body });
      const answer = answers[path];
      if (!answer) return new Response(JSON.stringify({ error: "no route" }), { status: 404 });
      try {
        return new Response(JSON.stringify(answer()), { status: 200 });
      } catch {
        return new Response(JSON.stringify({ error: "that is not the vault's passphrase" }), { status: 400 });
      }
    }),
  );
});
afterEach(() => {
  cleanup();
  clearToasts();
  vi.unstubAllGlobals();
});

const ready = (more: Partial<VaultStatus> = {}): VaultStatus => ({ state: "ready", slots: ["keyfile"], scrubbed: 3, ...more });
const card = (vault: VaultStatus | null, onChanged = vi.fn()): ReturnType<typeof vi.fn> => {
  render(
    <>
      <VaultCard vault={vault} onChanged={onChanged} />
      {vault?.state === "ready" && <WipeRow vault={vault} onChanged={onChanged} />}
      <ToastHost />
    </>,
  );
  return onChanged;
};
const toastSays = (words: string): Promise<void> => waitFor(() => expect(document.querySelector(".kos-toasts")?.textContent ?? "").toContain(words));

describe("the vault in Settings, Security", () => {
  it("opens a locked vault in its card, with nothing else to change until then, and sends an absent one to be set up", async () => {
    answers["/api/secrets/unlock"] = () => ready({ slots: ["passphrase"] });
    const changed = card({ state: "locked", slots: ["passphrase"], scrubbed: 0 });
    expect(screen.queryByRole("link", { name: "Unlock" })).toBeNull();
    const pass = screen.getByLabelText("Passphrase") as HTMLInputElement;
    fireEvent.change(pass, { target: { value: "a long passphrase" } });
    fireEvent.submit(pass.form!);
    await waitFor(() => expect(changed).toHaveBeenCalled());
    expect(calls.find((c) => c.path === "/api/secrets/unlock")?.body).toEqual({ passphrase: "a long passphrase" });
    expect(screen.queryByText("Change the key")).toBeNull();
    expect((within(document.querySelector<HTMLElement>('[data-field="Unlock at login"]')!).getByRole("button") as HTMLButtonElement).disabled).toBe(true);
    cleanup();
    card({ state: "absent", slots: [], scrubbed: 0 });
    expect(screen.getByRole("link", { name: "Set up" }).getAttribute("href")).toBe("#/secrets");
  });

  it("says how it opens and what was hidden, and changes the key, saying what came of it", async () => {
    answers["/api/secrets/rotate"] = () => ready();
    const changed = card(ready());
    expect(screen.getByText("On its own at start")).toBeTruthy();
    expect(screen.getByText("3 since start")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Change the key" }));
    // Asked first: nothing is sent by the one press.
    expect(calls.some((c) => c.path === "/api/secrets/rotate")).toBe(false);
    fireEvent.submit(screen.getByRole("form", { name: "Change the key" }));
    await toastSays("Vault key changed");
    expect(changed).toHaveBeenCalled();
  });

  it("changes the key of a passphrase vault only with the passphrase", async () => {
    answers["/api/secrets/rotate"] = () => ready({ slots: ["passphrase"] });
    card(ready({ slots: ["passphrase"] }));
    fireEvent.click(screen.getByRole("button", { name: "Change the key" }));
    const form = screen.getByRole("form", { name: "Change the key" }) as HTMLFormElement;
    fireEvent.submit(form);
    expect(await screen.findByText("Type the passphrase.")).toBeTruthy();
    fireEvent.change(within(form).getByLabelText(/^Passphrase/), { target: { value: "long and secret" } });
    fireEvent.submit(form);
    await waitFor(() => expect(calls.find((c) => c.path === "/api/secrets/rotate")?.body).toEqual({ passphrase: "long and secret" }));
    await toastSays("Vault key changed");
  });

  it("adds a passphrase only once it is typed the same twice, and clears it once sent", async () => {
    answers["/api/secrets/passphrase"] = () => ready({ slots: ["passphrase"] });
    card(ready());
    fireEvent.click(screen.getByRole("button", { name: "Add passphrase" }));
    const next = screen.getByLabelText(/^Passphrase/) as HTMLInputElement;
    fireEvent.change(next, { target: { value: "long and secret" } });
    fireEvent.change(screen.getByLabelText(/^Type it again/), { target: { value: "long and secrt" } });
    fireEvent.click(screen.getByRole("button", { name: "Set passphrase" }));
    expect(await screen.findByText(/do not match/)).toBeTruthy();
    expect(calls.some((c) => c.path === "/api/secrets/passphrase")).toBe(false);
    fireEvent.change(screen.getByLabelText(/^Type it again/), { target: { value: "long and secret" } });
    fireEvent.click(screen.getByRole("button", { name: "Set passphrase" }));
    await waitFor(() => expect(calls.find((c) => c.path === "/api/secrets/passphrase")?.body).toEqual({ passphrase: "long and secret" }));
    expect(next.value).toBe("");
    await toastSays("Passphrase set");
  });

  it("removes a passphrase with the current one", async () => {
    answers["/api/secrets/passphrase"] = () => ready();
    card(ready({ slots: ["passphrase"] }));
    fireEvent.click(screen.getByRole("button", { name: "Change" }));
    fireEvent.change(screen.getByLabelText(/^Current passphrase/), { target: { value: "old one" } });
    fireEvent.click(screen.getByRole("button", { name: "Remove passphrase" }));
    await waitFor(() => expect(calls.find((c) => c.path === "/api/secrets/passphrase")?.body).toEqual({ current: "old one" }));
  });

  it("wipes only once wipe is typed, with the passphrase when there is one", async () => {
    answers["/api/secrets/wipe"] = () => ({ state: "absent", slots: [], scrubbed: 0 });
    card(ready({ slots: ["passphrase"] }));
    fireEvent.click(screen.getByRole("button", { name: "Wipe vault" }));
    const go = screen.getByRole("button", { name: "Wipe everything" }) as HTMLButtonElement;
    expect(go.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Type wipe"), { target: { value: "wipe" } });
    // The word alone is not enough while there is a passphrase to type.
    expect(go.disabled).toBe(true);
    const pass = within(screen.getByRole("form", { name: "Wipe vault" })).getByLabelText(/^Passphrase/);
    fireEvent.change(pass, { target: { value: "long and secret" } });
    fireEvent.input(pass);
    expect(go.disabled).toBe(false);
    fireEvent.click(go);
    await waitFor(() => expect(calls.find((c) => c.path === "/api/secrets/wipe")?.body).toEqual({ confirm: "wipe", passphrase: "long and secret" }));
    await toastSays("Vault wiped");
  });

  it("sends no wipe on Enter in the passphrase while wipe is not typed", async () => {
    answers["/api/secrets/wipe"] = () => ({ state: "absent", slots: [], scrubbed: 0 });
    card(ready({ slots: ["passphrase"] }));
    fireEvent.click(screen.getByRole("button", { name: "Wipe vault" }));
    const form = screen.getByRole("form", { name: "Wipe vault" }) as HTMLFormElement;
    fireEvent.change(within(form).getByLabelText(/^Passphrase/), { target: { value: "long and secret" } });
    fireEvent.submit(form);
    expect(await screen.findByText("Type wipe to confirm.")).toBeTruthy();
    expect(calls.some((c) => c.path === "/api/secrets/wipe")).toBe(false);
  });

  it("says a refused step under its form and keeps the form open", async () => {
    answers["/api/secrets/wipe"] = () => {
      throw new Error("400");
    };
    card(ready({ slots: ["passphrase"] }));
    fireEvent.click(screen.getByRole("button", { name: "Wipe vault" }));
    fireEvent.change(screen.getByLabelText("Type wipe"), { target: { value: "wipe" } });
    const pass = within(screen.getByRole("form", { name: "Wipe vault" })).getByLabelText(/^Passphrase/);
    fireEvent.change(pass, { target: { value: "wrong" } });
    fireEvent.input(pass);
    fireEvent.click(screen.getByRole("button", { name: "Wipe everything" }));
    expect(await screen.findByText("That is not the vault's passphrase")).toBeTruthy();
    expect(screen.getByRole("form", { name: "Wipe vault" })).toBeTruthy();
  });
});

describe("unlock at login with KOS for Mac", () => {
  it("is offered beside a passphrase when KOS for Mac runs here, and adds the slot", async () => {
    answers["/api/secrets/devices"] = () => ready({ slots: ["passphrase", "device"], devices: [{ id: "s2", name: "Studio Mac" }] });
    card(ready({ slots: ["passphrase"], mac: { name: "Studio Mac" } }));
    fireEvent.click(screen.getByRole("button", { name: "Turn on" }));
    const pass = within(screen.getByRole("form", { name: "Unlock at login" })).getByLabelText(/^Passphrase/) as HTMLInputElement;
    fireEvent.change(pass, { target: { value: "a long passphrase" } });
    fireEvent.submit(pass.form!);
    await waitFor(() => expect(calls.find((c) => c.path === "/api/secrets/devices")?.body).toEqual({ passphrase: "a long passphrase" }));
    await toastSays("KOS for Mac now opens the vault at login");
  });

  it("says why it cannot be turned on: no passphrase, or no Mac here", () => {
    card(ready({ slots: ["keyfile"], mac: { name: "Studio Mac" } }));
    expect((screen.getByRole("button", { name: "Turn on" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/Set a passphrase first/)).toBeTruthy();
    cleanup();
    card(ready({ slots: ["passphrase"], mac: { reason: "KOS for Mac is not running on this computer" } }));
    expect((screen.getByRole("button", { name: "Turn on" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText("KOS for Mac is not running on this computer")).toBeTruthy();
  });

  it("names no Mac that is no longer paired as a way in, and lets its slot be turned off", () => {
    card(ready({ slots: ["passphrase", "device"], devices: [{ id: "s2", name: "Studio Mac", standing: "unpaired" }], mac: { reason: "KOS for Mac is not running on this computer" } }));
    expect(screen.queryByText(/At login on/)).toBeNull();
    expect(screen.getByText("By passphrase")).toBeTruthy();
    expect(screen.getByText("Studio Mac, not paired")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Turn off" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("says a Mac it has not heard the key from is not seen yet, never that it is not paired", () => {
    card(ready({ slots: ["passphrase", "device"], devices: [{ id: "s2", name: "Studio Mac", standing: "unseen" }], mac: { reason: "KOS for Mac is not running on this computer" } }));
    expect(screen.getByText("Studio Mac, not seen yet")).toBeTruthy();
    expect(screen.queryByText(/not paired/)).toBeNull();
  });

  it("says masking could not be put right", () => {
    card(ready({ slots: ["passphrase"], masking: "the scrub index was not written (EACCES), so a locked vault masks only by shape" }));
    expect(screen.getByText("Masking not repaired.")).toBeTruthy();
  });

  it("shows the Mac that opens it, offers no removing the passphrase, and turns it off with the passphrase", async () => {
    answers["/api/secrets/devices/remove"] = () => ready({ slots: ["passphrase"], mac: { name: "Studio Mac" } });
    card(ready({ slots: ["passphrase", "device"], devices: [{ id: "s2", name: "Studio Mac" }], mac: { name: "Studio Mac" } }));
    expect(screen.getByText("At login on Studio Mac, or by passphrase")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Change" }));
    expect(screen.queryByRole("button", { name: "Remove passphrase" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Turn off" }));
    const pass = within(screen.getByRole("form", { name: "Turn off unlock at login" })).getByLabelText(/^Passphrase/) as HTMLInputElement;
    fireEvent.change(pass, { target: { value: "a long passphrase" } });
    fireEvent.submit(pass.form!);
    await waitFor(() => expect(calls.find((c) => c.path === "/api/secrets/devices/remove")?.body).toEqual({ slot: "s2", passphrase: "a long passphrase" }));
  });
});
