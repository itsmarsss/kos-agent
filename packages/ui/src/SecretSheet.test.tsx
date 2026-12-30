// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState, type ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { leaving } from "./navhistory.js";
import { SecretSheet, type SecretSeed, type SecretSheetProps } from "./SecretSheet.js";

/** Made up; looked for wherever a value must not be. */
const VALUE = "made-up-not-real-7731";

let sent: Record<string, unknown>[];
let answer: () => { status: number; body: unknown };

beforeEach(() => {
  sent = [];
  answer = () => ({ status: 200, body: { handle: "mill-shop-1a2b" } });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (path: string, init?: RequestInit) => {
      if (path === "/api/mcp/servers" || path === "/api/mcp") return new Response(JSON.stringify({ servers: [] }));
      if (init?.method !== "POST") return new Response("{}", { status: 404 });
      sent.push(JSON.parse(String(init.body)) as Record<string, unknown>);
      const { status, body } = answer();
      return new Response(JSON.stringify(body), { status });
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function Sheet({ onSaved = () => undefined, ...over }: Partial<SecretSheetProps>): ReactElement {
  const [open, setOpen] = useState(true);
  return (
    <>
      <SecretSheet
        open={open}
        conversations={[{ id: "c:flour", title: "Flour order" }]}
        {...over}
        onClose={() => setOpen(false)}
        onSaved={(made) => {
          setOpen(false);
          onSaved(made);
        }}
      />
      <button type="button" onClick={() => setOpen(true)}>
        Again
      </button>
      <p>{open ? "open" : "shut"}</p>
    </>
  );
}

const sheet = (): HTMLElement => document.querySelector<HTMLElement>(".draft-drawer")!;
const row = (name: string): HTMLElement => sheet().querySelector<HTMLElement>(`.value-row[data-field="${name}"]`)!;
const rowNames = (): string[] => [...sheet().querySelectorAll(".value-row-name")].map((e) => e.textContent ?? "");
const press = (name: string | RegExp, box: HTMLElement = sheet()): void => void fireEvent.click(within(box).getByRole("button", { name }));
const type = (label: RegExp, value: string): void => void fireEvent.input(within(sheet()).getByLabelText(label, { selector: "input" }), { target: { value } });
const label = (value: string): void => void fireEvent.change(within(sheet()).getByLabelText(/^Label/), { target: { value } });
const question = (): Promise<HTMLElement> => screen.findByRole("dialog", { name: "Discard changes?" });

describe("a new secret's sheet", () => {
  it("asks for what the kind cannot do without, and keeps the rest as rows", async () => {
    render(<Sheet />);
    expect(rowNames()).toEqual(["Used on", "KOS asks", "More"]);
    expect(row("Used on").textContent).toContain("Nowhere yet");
    expect(sheet().querySelectorAll("[data-secret]")).toHaveLength(2);
    press("Card");
    expect(within(sheet()).getByLabelText(/^Card number/)).toBeTruthy();
    expect(within(sheet()).queryByLabelText("Name on card")).toBeNull();
    press(/^More/);
    await waitFor(() => expect(rowNames()).toEqual(["Used on", "KOS asks", "Name on card", "Billing address", "Use it when you're not there", "Chats"]));
  });

  it("sends what a shut row holds, and gives a billing address part by part", async () => {
    const onSaved = vi.fn();
    render(<Sheet onSaved={onSaved} />);
    label("Business card");
    press("Card");
    type(/^Card number/, "4242 4242 4242 4242");
    press(/^More/);
    press(/^Billing address/);
    type(/^City/, "Rye");
    press(/^Name on card/);
    type(/^Name on card/, "A. Baker");
    expect(row("Billing address").textContent).toContain("Typed");
    expect(row("Billing address").textContent).not.toContain("Rye");
    press("Create");
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith({ handle: "mill-shop-1a2b", label: "Business card" }));
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ label: "Business card", kind: "card", values: { number: "4242424242424242", name: "A. Baker", billing: { city: "Rye" } }, policy: { ask: "always", unattended: false, chats: null } });
  });

  it("says when nobody is there to ask, and keeps it to the chats picked", async () => {
    render(<Sheet />);
    label("Mill shop");
    type(/^Password/, VALUE);
    press(/^More/);
    fireEvent.click(within(sheet()).getByRole("switch", { name: "Use it when you're not there" }));
    expect(row("Use it when you're not there").textContent).toContain("Nobody is there to say no.");
    press(/^Chats/);
    fireEvent.click(within(sheet()).getByRole("switch", { name: "Only in some chats" }));
    expect(row("Chats").querySelector(".value-row-value")!.textContent).toContain("None yet");
    fireEvent.click(within(sheet()).getByRole("checkbox", { name: "Flour order" }));
    expect(row("Chats").querySelector(".value-row-value")!.textContent).toContain("Flour order");
    press("Create");
    await screen.findByText("shut");
    expect(sent[0]).toMatchObject({ policy: { unattended: true, chats: ["c:flour"] } });
  });

  it("keeps what was typed out of the page, the address, the tab's history, its stores and the log, until it is sent once", async () => {
    const log = (["log", "info", "warn", "error", "debug"] as const).map((level) => vi.spyOn(console, level).mockImplementation(() => undefined));
    const push = vi.spyOn(history, "pushState");
    const replace = vi.spyOn(history, "replaceState");
    const store = vi.spyOn(Storage.prototype, "setItem");
    const kept = (): string => JSON.stringify([location.href, history.state, push.mock.calls, replace.mock.calls, store.mock.calls, { ...localStorage }, { ...sessionStorage }, log.map((l) => l.mock.calls)]);
    answer = () => ({ status: 400, body: { error: "the vault is locked" } });
    render(<Sheet />);
    label("Mill shop");
    type(/^Password/, VALUE);
    press(/^Used on/);
    press("Create");
    await waitFor(() => expect(sheet().querySelector(".chatcfg-error")).not.toBeNull());
    // Refused, it is typed still, and nowhere but its field.
    expect((within(sheet()).getByLabelText(/^Password/) as HTMLInputElement).value).toBe(VALUE);
    expect(document.documentElement.outerHTML).not.toContain(VALUE);
    press("Cancel");
    expect((await question()).textContent).not.toContain(VALUE);
    press("Keep editing", await question());
    answer = () => ({ status: 200, body: { handle: "mill-shop-1a2b" } });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Discard changes?" })).toBeNull());
    const field = within(sheet()).getByLabelText(/^Password/) as HTMLInputElement;
    press("Create");
    await screen.findByText("shut");
    expect(sent.map((s) => s["values"])).toEqual([{ password: VALUE }, { password: VALUE }]);
    // Sent, its field is empty from then on, on its way out too.
    expect(field.value).toBe("");
    expect(kept()).not.toContain(VALUE);
  });

  /** Adds a place to the open Used on row's list. */
  const place = (list: string, value: string): void => {
    const field = within(row("Used on")).getByLabelText(`Add to ${list}`);
    fireEvent.change(field, { target: { value } });
    fireEvent.keyDown(field, { key: "Enter" });
  };
  it.each([
    { from: "API key", list: "API hosts", at: "api.example.com", to: "Login", field: /^Password/, says: "Nowhere yet" },
    { from: "Login", list: "Sites", at: "https://shop.example.com", to: "API key", field: /^Token/, says: "No host: the key can't be sent." },
  ])("sends no place picked as another kind's: $from, then $to", async ({ from, list, at, to, field, says }) => {
    render(<Sheet />);
    label("Mill shop");
    press(from);
    press(/^Used on/);
    place(list, at);
    expect(row("Used on").querySelector(".value-row-value")!.textContent).toContain(at.replace("https://", ""));
    press(to);
    type(field, VALUE);
    expect(row("Used on").querySelector(".value-row-value")!.textContent).toContain(says);
    press("Create");
    await screen.findByText("shut");
    expect(JSON.stringify(sent)).not.toContain("example.com");
    expect(sent[0]!["use"]).toEqual({ web: { origins: [], frames: [] }, http: { hosts: [] }, apps: [] });
  });

  it("asks before what was typed is lost, naming the fields alone, and starts blank the next time", async () => {
    render(<Sheet />);
    label("Mill shop");
    type(/^Username/, "baker-9");
    type(/^Password/, VALUE);
    const gone = vi.fn();
    act(() => leaving(gone));
    const ask = await question();
    expect(ask.querySelector(".modal-body")!.textContent).toBe("Label, Username, Password");
    expect(gone).not.toHaveBeenCalled();
    press("Discard changes", ask);
    await screen.findByText("shut");
    await waitFor(() => expect(gone).toHaveBeenCalledOnce());
    fireEvent.click(screen.getByText("Again"));
    await screen.findByText("open");
    await waitFor(() => expect((within(sheet()).getByLabelText(/^Label/) as HTMLInputElement).value).toBe(""));
    expect((within(sheet()).getByLabelText(/^Password/) as HTMLInputElement).value).toBe("");
    // Nothing typed, nothing asked; a kind looked at is nothing to lose.
    press("Note");
    press("Cancel");
    await screen.findByText("shut");
    expect(sent).toEqual([]);
  });

  it("takes a value handed over once, and asks about it only once it is typed over", async () => {
    const seed: SecretSeed = { kind: "apikey", field: "token", value: VALUE };
    const takeSeed = vi.fn(() => seed);
    render(<Sheet takeSeed={takeSeed} />);
    const token = (): HTMLInputElement => within(sheet()).getByLabelText(/^Token/) as HTMLInputElement;
    expect(token().value).toBe(VALUE);
    expect(sheet().querySelector("[data-changed]")).toBeNull();
    // Another kind and back: it is not drawn again.
    press("Login");
    press("API key");
    expect(token().value).toBe("");
    expect(takeSeed).toHaveBeenCalledOnce();
    cleanup();
    render(<Sheet takeSeed={takeSeed} />);
    type(/^Token/, `${VALUE}-more`);
    press("Cancel");
    expect((await question()).querySelector(".modal-body")!.textContent).toBe("Token");
  });

  it("says a key with no host cannot be sent while its row is shut, and a label refused on its field", async () => {
    answer = () => ({ status: 400, body: { error: "There is already one.", field: "label", problem: "taken" } });
    render(<Sheet asked={{ kind: "apikey", label: "Rates" }} />);
    expect(row("Used on").textContent).toContain("No host: the key can't be sent.");
    type(/^Token/, VALUE);
    press("Create");
    await waitFor(() => expect(within(sheet()).getByLabelText(/^Label/).getAttribute("aria-invalid")).toBe("true"));
    expect(sheet().querySelector(".chatcfg-error")).toBeNull();
    expect((within(sheet()).getByRole("button", { name: "Create" }) as HTMLButtonElement).disabled).toBe(false);
  });
});
