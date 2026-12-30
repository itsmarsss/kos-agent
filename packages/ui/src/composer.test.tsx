// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { grownHeight } from "@kos/kit";

import { useAttachments } from "./Attachments.js";
import { luhn, secretsIn, withoutSecret } from "@kos/shared";
import { composerKeyDown, unsentHome } from "./composer.js";
import { SecretOffer, useSecretGate, type Offers } from "./SecretOffer.js";

/** The offer with a gate of its own, as a page gives it. */
function Offered({ offers = new Map(), chat = "c1", ...rest }: { offers?: Offers; chat?: string; draft: string; onDraft: (next: string) => void }): React.ReactElement {
  const [kept] = useState(offers);
  return <SecretOffer key={chat} gate={useSecretGate(chat, kept)} {...rest} />;
}

describe("a send that failed", () => {
  const photo = { name: "cart.png", mediaType: "image/png", data: "iVBORw0KGgo=" };

  it("puts its files back, unless new ones were attached since", () => {
    const files = new Map();
    const { result } = renderHook(() => useAttachments("c1", files));
    act(() => result.current.restore([photo]));
    expect(result.current.files).toEqual([photo]);
    act(() => result.current.restore([{ ...photo, name: "other.png" }]));
    expect(result.current.files).toEqual([photo]);
  });
});

describe("the composer's keys", () => {
  const press = (init: { shiftKey?: boolean; isComposing?: boolean }, newline: boolean): { sent: boolean; kept: boolean } => {
    let sent = false;
    let kept = true;
    const event = { key: "Enter", shiftKey: init.shiftKey ?? false, nativeEvent: { isComposing: init.isComposing ?? false }, preventDefault: () => (kept = false) };
    composerKeyDown(event as never, () => (sent = true), newline);
    return { sent, kept };
  };

  it("sends on Return and starts a line on Shift+Return, under a pointer", () => {
    expect(press({}, false)).toEqual({ sent: true, kept: false });
    expect(press({ shiftKey: true }, false)).toEqual({ sent: false, kept: true });
    expect(press({ isComposing: true }, false)).toEqual({ sent: false, kept: true });
  });

  it("starts a line on Return under a finger, the Send button sending", () => {
    expect(press({}, true)).toEqual({ sent: false, kept: true });
  });
});

describe("the composer's height", () => {
  it("is a whole number of lines, so it grows by one line each time", () => {
    // 21 px lines, 14 px of padding: a content height a fraction over or under is the same rows.
    expect(grownHeight(35.4, 21, 14, 12)).toEqual({ height: 35, scrolls: false });
    expect(grownHeight(55.6, 21, 14, 12)).toEqual({ height: 56, scrolls: false });
    expect(grownHeight(77, 21, 14, 12)).toEqual({ height: 77, scrolls: false });
  });

  it("stops at its ceiling and scrolls past it", () => {
    expect(grownHeight(21 * 20 + 14, 21, 14, 12)).toEqual({ height: 21 * 12 + 14, scrolls: true });
  });
});

describe("a secret in a draft", () => {
  afterEach(cleanup);

  it("finds a Luhn-valid card number, spaced or not, and passes over other digits", () => {
    expect(luhn("4242424242424242")).toBe(true);
    expect(luhn("4242424242424241")).toBe(false);
    expect(secretsIn("pay with 4242 4242 4242 4242 please")[0]).toMatchObject({ kind: "card", field: "number", value: "4242424242424242", start: 9, end: 28 });
    expect(secretsIn("card 378282246310005")[0]).toMatchObject({ kind: "card", value: "378282246310005" });
    expect(secretsIn("order 4242424242424241 shipped")).toEqual([]);
    expect(secretsIn("call 555 123 4567 or 2026-11-18")).toEqual([]);
    expect(secretsIn("12345678901234567890")).toEqual([]);
  });

  it("finds keys by their prefixes, and a password line", () => {
    expect(secretsIn("use sk-proj-abcdefghijklmnop1234")[0]).toMatchObject({ kind: "apikey", field: "token", value: "sk-proj-abcdefghijklmnop1234" });
    expect(secretsIn("ghp_abcdefghijklmnopqrstuvwxyz0123")[0]).toMatchObject({ kind: "apikey", what: "a GitHub token" });
    expect(secretsIn("token xoxb-1234567890-abcdef")[0]).toMatchObject({ kind: "apikey", what: "a Slack token" });
    expect(secretsIn("AKIAIOSFODNN7EXAMPLE")[0]).toMatchObject({ kind: "apikey", what: "an AWS key" });
    expect(secretsIn("login is kenny, password: hunter2!")[0]).toMatchObject({ kind: "login", field: "password", value: "hunter2" });
    expect(secretsIn("password: s3cr3t. Then check out")[0]).toMatchObject({ value: "s3cr3t", end: 16 });
    expect(secretsIn("passwd=a!b?c")[0]).toMatchObject({ value: "a!b?c" });
    expect(secretsIn("the task-list is long")).toEqual([]);
    expect(secretsIn("what is a good password?")).toEqual([]);
  });

  it("takes it out of the draft, closing the gap", () => {
    const text = "pay with 4242 4242 4242 4242 please";
    expect(withoutSecret(text, secretsIn(text)[0]!)).toBe("pay with please");
    const pw = "sign in\npassword: hunter2\nthen check out";
    expect(withoutSecret(pw, secretsIn(pw)[0]!)).toBe("sign in\n\nthen check out");
  });

  function vault(state: "ready" | "locked" | "absent", slots: string[] = ["keyfile"]): void {
    let now = state;
    vi.stubGlobal("fetch", vi.fn(async (path: string, init?: RequestInit) => {
      if (path === "/api/secrets/status") return new Response(JSON.stringify({ state: now, slots, scrubbed: 0 }));
      if (path === "/api/secrets/unlock") return new Response(JSON.stringify({ state: (now = "ready"), slots, scrubbed: 0 }));
      if (path === "/api/secrets" && init?.method === "POST") return new Response(JSON.stringify({ error: "the vault is locked" }), { status: 409 });
      return new Response("{}", { status: 404 });
    }));
  }
  afterEach(() => vi.unstubAllGlobals());

  it("offers to save it instead, out of the draft and into the sheet, in no address", async () => {
    vault("ready");
    const onDraft = vi.fn();
    const before = window.location.href;
    render(<Offered draft="buy it with 4242 4242 4242 4242" onDraft={onDraft} />);
    expect(await screen.findByText("This looks like a card number.")).toBeTruthy();
    fireEvent.click(screen.getByText("Save as a secret instead"));
    expect(onDraft).toHaveBeenCalledWith("buy it with");
    expect(((await screen.findByLabelText(/^Card number/)) as HTMLInputElement).value).toBe("4242424242424242");
    expect(screen.getByRole("button", { name: "Card" }).getAttribute("aria-pressed")).toBe("true");
    expect(window.location.href).toBe(before);
    expect(document.body.innerHTML).not.toContain("4242424242424242");
  });

  it("opens a locked vault first, then the sheet with what was taken out of the draft", async () => {
    vault("locked", ["passphrase"]);
    const sent = vi.fn((e: React.FormEvent) => e.preventDefault());
    // The landing's composer is a form: neither the passphrase's Enter nor the sheet's sends the draft.
    render(
      <form onSubmit={sent}>
        <Offered draft="buy it with 4242 4242 4242 4242" onDraft={() => undefined} />
      </form>,
    );
    fireEvent.click(await screen.findByText("Save as a secret instead"));
    const pass = (await screen.findByLabelText("Passphrase")) as HTMLInputElement;
    expect(screen.queryByLabelText(/^Card number/)).toBeNull();
    fireEvent.change(pass, { target: { value: "a long passphrase" } });
    fireEvent.submit(pass.form!);
    const number = (await screen.findByLabelText(/^Card number/)) as HTMLInputElement;
    expect(number.value).toBe("4242424242424242");
    fireEvent.submit(number.form!);
    expect(sent).not.toHaveBeenCalled();
  });

  it("offers nothing while the vault cannot be opened here", async () => {
    vault("locked");
    render(<Offered draft="ghp_abcdefghijklmnopqrstuvwxyz0123" onDraft={() => undefined} />);
    await waitFor(() => expect(vi.mocked(fetch)).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByText(/This looks like/)).toBeNull();
  });

  it("puts it back in the draft after a cancel or a failed save, once", async () => {
    vault("ready");
    const draft = "my key is sk-proj-abcdefghijklmnop1234 ok";
    const onDraft = vi.fn();
    const { rerender } = render(<Offered draft={draft} onDraft={onDraft} />);
    fireEvent.click(await screen.findByText("Save as a secret instead"));
    rerender(<Offered draft="my key is ok" onDraft={onDraft} />);
    fireEvent.change(await screen.findByLabelText("Label", { exact: false }), { target: { value: "OpenAI" } });
    fireEvent.click(screen.getAllByText("Create").find((b) => b.closest(".sheet-foot"))!);
    expect(await screen.findByText("The vault is locked")).toBeTruthy();
    // The label was typed here, so it is asked about; what came from the draft is not, and never named.
    fireEvent.click(screen.getByText("Cancel"));
    const ask = await screen.findByRole("dialog", { name: "Discard changes?" });
    expect(ask.querySelector(".modal-body")!.textContent).toBe("Label");
    fireEvent.click(within(ask).getByRole("button", { name: "Discard changes" }));
    fireEvent.click(await screen.findByText("Put it back in the draft"));
    expect(onDraft).toHaveBeenLastCalledWith(draft);
    expect(screen.queryByText("Put it back in the draft")).toBeNull();
  });

  it("belongs to its chat: what was taken out of one's draft is put back there alone, and one turned down says nothing of another's", async () => {
    vault("ready");
    const onDraft = vi.fn();
    const offers: Offers = new Map();
    const at = (chat: string, draft: string) => <Offered offers={offers} chat={chat} draft={draft} onDraft={onDraft} />;
    const { rerender, unmount } = render(at("c1", "card 4242 4242 4242 4242"));
    fireEvent.click(await screen.findByText("Save as a secret instead"));
    fireEvent.click(await screen.findByText("Cancel"));
    rerender(at("c2", ""));
    expect(screen.queryByText("Put it back in the draft")).toBeNull();
    // Another page and back, it waits as the draft does.
    unmount();
    render(at("c1", "card"));
    fireEvent.click(screen.getByText("Put it back in the draft"));
    expect(onDraft).toHaveBeenLastCalledWith("card 4242 4242 4242 4242");
    cleanup();
    const { rerender: turn } = render(at("c1", "card 4242 4242 4242 4242"));
    fireEvent.click(await screen.findByLabelText("Send it as it is"));
    turn(at("c2", "card 5555 5555 5555 4444"));
    expect(await screen.findByText("This looks like a card number.")).toBeTruthy();
  });

  it("can be turned down", async () => {
    vault("ready");
    render(<Offered draft="ghp_abcdefghijklmnopqrstuvwxyz0123" onDraft={() => undefined} />);
    fireEvent.click(await screen.findByLabelText("Send it as it is"));
    expect(screen.queryByText(/This looks like/)).toBeNull();
  });
});

describe("a message that did not reach KOS", () => {
  it("is kept in one place only, so Send and Retry cannot both send it", () => {
    expect(unsentHome({ reached: false, command: false, midTurn: false, seen: true })).toBe("bubble");
    // Another chat is in sight: nobody would see a bubble.
    expect(unsentHome({ reached: false, command: false, midTurn: false, seen: false })).toBe("composer");
    expect(unsentHome({ reached: false, command: true, midTurn: false, seen: true })).toBe("composer");
    expect(unsentHome({ reached: false, command: false, midTurn: true, seen: true })).toBe("composer");
    // Queued by the server all the same: it shows as its row, and is nowhere else.
    expect(unsentHome({ reached: true, command: false, midTurn: false, seen: true })).toBe("none");
  });
});
