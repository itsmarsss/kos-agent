// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { checkOrigin, hintWords, OriginList, PassphraseField, PAYMENT_FRAMES, readSecretValues, SecretField, takeSecretValues } from "./Secrets.js";

afterEach(cleanup);

describe("what a form's secret fields hold", () => {
  it("leaves out a field on its way out of the form", () => {
    render(
      <form aria-label="New">
        <SecretField label="Password" name="password" />
        <div data-leaving="">
          <SecretField label="Token" name="token" />
        </div>
      </form>,
    );
    for (const name of ["Password", "Token"]) fireEvent.input(screen.getByLabelText(name), { target: { value: `made-up ${name}` } });
    expect(readSecretValues(screen.getByRole("form") as HTMLFormElement)).toEqual({ password: "made-up Password" });
  });
});

describe("the owner's passphrase", () => {
  it("is a password a manager may fill, filed under its account, read and cleared as a secret is", () => {
    render(
      <form aria-label="Open">
        <PassphraseField account="KOS vault" />
      </form>,
    );
    const pass = screen.getByLabelText("Passphrase") as HTMLInputElement;
    expect([pass.type, pass.autocomplete, pass.name]).toEqual(["password", "current-password", "passphrase"]);
    expect(pass.hasAttribute("data-1p-ignore")).toBe(false);
    const account = pass.form!.querySelector<HTMLInputElement>('[autocomplete="username"]')!;
    expect([account.value, account.hidden]).toEqual(["KOS vault", true]);
    fireEvent.change(pass, { target: { value: "a long passphrase" } });
    expect(takeSecretValues(pass.form!)).toEqual({ passphrase: "a long passphrase" });
    expect(pass.value).toBe("");
  });

  it("shows what was typed on the eye, and masks it again once sent", () => {
    render(
      <form aria-label="Open" onSubmit={(e) => e.preventDefault()}>
        <PassphraseField account="KOS vault" />
      </form>,
    );
    const pass = screen.getByLabelText("Passphrase") as HTMLInputElement;
    fireEvent.change(pass, { target: { value: "a long passphrase" } });
    fireEvent.click(screen.getByRole("button", { name: "Show Passphrase" }));
    expect([pass.type, pass.value]).toEqual(["text", "a long passphrase"]);
    fireEvent.submit(pass.form!);
    expect(pass.type).toBe("password");
    expect(screen.getByRole("button", { name: "Show Passphrase" })).toBeTruthy();
  });

  it("masks it again as the focus leaves it, not for its eye, and after ten seconds", () => {
    vi.useFakeTimers();
    render(
      <>
        <PassphraseField account="KOS vault" />
        <button type="button">Elsewhere</button>
      </>,
    );
    const pass = screen.getByLabelText("Passphrase") as HTMLInputElement;
    const eye = (): HTMLElement => screen.getByRole("button", { name: /(Show|Hide) Passphrase/ });
    act(() => pass.focus());
    fireEvent.click(eye());
    act(() => eye().focus());
    expect(pass.type).toBe("text");
    act(() => screen.getByRole("button", { name: "Elsewhere" }).focus());
    expect(pass.type).toBe("password");
    act(() => pass.focus());
    fireEvent.click(eye());
    act(() => void vi.advanceTimersByTime(9_900));
    expect(pass.type).toBe("text");
    act(() => void vi.advanceTimersByTime(200));
    expect(pass.type).toBe("password");
    vi.useRealTimers();
  });
});

describe("a secret's field", () => {
  it("shows what was typed on its eye, and masks it again once sent; a plain one has no eye", () => {
    vi.stubGlobal("CSS", { supports: () => false });
    render(
      <form aria-label="Key" onSubmit={(e) => e.preventDefault()}>
        <SecretField label="Token" name="token" />
        <SecretField label="Username" name="username" plain />
      </form>,
    );
    const input = screen.getByLabelText<HTMLInputElement>("Token");
    fireEvent.change(input, { target: { value: "made-up-value" } });
    expect(input.type).toBe("password");
    fireEvent.click(screen.getByRole("button", { name: "Show Token" }));
    expect([input.type, input.value, input.className]).toEqual(["text", "made-up-value", "kos-input secret-input"]);
    fireEvent.submit(input.form!);
    expect([input.type, input.value]).toEqual(["password", "made-up-value"]);
    expect(screen.getAllByRole("button")).toHaveLength(1);
    vi.unstubAllGlobals();
  });

  it("is a text field masked by CSS where the browser can, so no password manager offers to save it", () => {
    vi.stubGlobal("CSS", { supports: (p: string, v: string) => p === "-webkit-text-security" && v === "disc" });
    render(<SecretField label="Card number" name="number" set hint="•••• 4242" />);
    const input = screen.getByLabelText(/^Card number/) as HTMLInputElement;
    expect(input.type).toBe("text");
    expect(input.className).toContain("secret-input--masked");
    expect(input.getAttribute("autocomplete")).toBe("off");
    expect(input.getAttribute("spellcheck")).toBe("false");
    expect(input.value).toBe("");
    expect(input.placeholder).toBe("Unchanged · •••• 4242");
    expect(input.required).toBe(false);
    expect(input.closest("label")!.querySelector(".hint")).toBeNull();
    vi.unstubAllGlobals();
  });

  it("falls back to a new-password field where CSS cannot mask, and says only Unchanged for a hint of dots", () => {
    vi.stubGlobal("CSS", { supports: () => false });
    render(<SecretField label="Password" name="password" set hint="••••••••" />);
    const input = screen.getByLabelText(/^Password/) as HTMLInputElement;
    expect(input.type).toBe("password");
    expect(input.getAttribute("autocomplete")).toBe("new-password");
    expect(input.placeholder).toBe("Unchanged");
    vi.unstubAllGlobals();
  });

  it("marks a passphrase being set as a new password", () => {
    render(<SecretField label="Passphrase" name="next" newPassword />);
    expect(screen.getByLabelText(/^Passphrase/).getAttribute("autocomplete")).toBe("new-password");
  });

  it("puts a space between a hint's dots and what follows", () => {
    expect(hintWords("••••0123")).toBe("•••• 0123");
    expect(hintWords("•••• 4242")).toBe("•••• 4242");
    expect(hintWords("••••••••")).toBe("••••••••");
    expect(hintWords("3 lines")).toBe("3 lines");
  });

  it("is required when nothing is kept yet, and shows a plain one as typed", () => {
    render(
      <>
        <SecretField label="Password" name="password" required />
        <SecretField label="Username" name="username" plain />
      </>,
    );
    expect((screen.getByLabelText(/^Password/) as HTMLInputElement).required).toBe(true);
    expect((screen.getByLabelText("Username") as HTMLInputElement).type).toBe("text");
  });

  it("takes a seed once, into the field and nowhere else", () => {
    const { container } = render(<SecretField label="Token" name="token" seed="sk-live-123" />);
    expect((screen.getByLabelText("Token") as HTMLInputElement).value).toBe("sk-live-123");
    expect(container.innerHTML).not.toContain("sk-live-123");
  });

  it("gives up its values to the submit and is cleared by it", () => {
    const onValues = vi.fn();
    render(
      <form
        onSubmit={(e) => {
          e.preventDefault();
          onValues(takeSecretValues(e.currentTarget));
        }}
      >
        <SecretField label="Username" name="username" plain />
        <SecretField label="Password" name="password" />
        <button type="submit">Save</button>
      </form>,
    );
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "hunter2" } });
    fireEvent.click(screen.getByText("Save"));
    expect(onValues).toHaveBeenCalledWith({ password: "hunter2" });
    expect((screen.getByLabelText("Password") as HTMLInputElement).value).toBe("");
  });
});

describe("an origin as kept", () => {
  it("takes https, exact or one wildcard level, and http only for localhost", () => {
    expect(checkOrigin("https://Example.com/")).toEqual({ ok: "https://example.com" });
    expect(checkOrigin("https://*.example.com")).toEqual({ ok: "https://*.example.com" });
    expect(checkOrigin("https://shop.example.com:8443")).toEqual({ ok: "https://shop.example.com:8443" });
    expect(checkOrigin("http://localhost:3000")).toEqual({ ok: "http://localhost:3000" });
    expect(checkOrigin("http://example.com")).toHaveProperty("error");
    expect(checkOrigin("example.com")).toHaveProperty("error");
    expect(checkOrigin("https://example.com/login")).toHaveProperty("error");
    expect(checkOrigin("https://*.com")).toHaveProperty("error");
    expect(checkOrigin("https://a.*.example.com")).toHaveProperty("error");
    expect(checkOrigin("ftp://example.com")).toHaveProperty("error");
  });

  it("takes bare hosts and bundle ids in their modes", () => {
    expect(checkOrigin("https://api.github.com", "host")).toEqual({ ok: "api.github.com" });
    expect(checkOrigin("*.stripe.com", "host")).toEqual({ ok: "*.stripe.com" });
    expect(checkOrigin("not a host", "host")).toHaveProperty("error");
    expect(checkOrigin("com.apple.Safari", "bundle")).toEqual({ ok: "com.apple.Safari" });
    expect(checkOrigin("Safari", "bundle")).toHaveProperty("error");
  });
});

describe("a list of origins", () => {
  function Harness({ presets }: { presets?: typeof PAYMENT_FRAMES }): React.ReactElement {
    const [value, setValue] = useState<string[]>(["https://github.com"]);
    return (
      <>
        <OriginList label="Sites" value={value} onChange={setValue} {...(presets ? { presets } : {})} />
        <output data-testid="value">{value.join(",")}</output>
      </>
    );
  }

  it("adds a checked one, refuses a bad one with why, and removes one", () => {
    render(<Harness />);
    const add = screen.getByLabelText("Add to Sites");
    fireEvent.change(add, { target: { value: "http://example.com" } });
    fireEvent.click(screen.getByText("Add"));
    expect(screen.getByRole("alert").textContent).toBe("Only https, or http://localhost.");
    fireEvent.change(add, { target: { value: "https://*.example.com" } });
    fireEvent.keyDown(add, { key: "Enter" });
    expect(screen.getByTestId("value").textContent).toBe("https://github.com,https://*.example.com");
    fireEvent.click(screen.getByLabelText("Remove https://github.com"));
    expect(screen.getByTestId("value").textContent).toBe("https://*.example.com");
  });

  it("ticks the common payment frames", () => {
    render(<Harness presets={PAYMENT_FRAMES} />);
    fireEvent.click(screen.getAllByRole("checkbox")[0]!);
    expect(screen.getByTestId("value").textContent).toBe("https://github.com,https://js.stripe.com");
    expect(screen.getByText("PayPal")).toBeTruthy();
    expect(screen.getByText("*.braintreegateway.com")).toBeTruthy();
  });

  it("folds the common ones on a phone: the ticked ones, and the rest a press away, none going as it is unticked", () => {
    const was = window.matchMedia;
    window.matchMedia = ((q: string) => ({ matches: q.includes("max-width"), addEventListener() {}, removeEventListener() {} })) as never;
    try {
      render(<Harness presets={[{ origin: "https://github.com", label: "GitHub" }, ...PAYMENT_FRAMES]} />);
      expect(screen.getAllByRole("checkbox")).toHaveLength(1);
      // Unticked by a slip, it is there to tick again.
      fireEvent.click(screen.getByRole("checkbox", { name: /GitHub/ }));
      expect(screen.getByTestId("value").textContent).toBe("");
      fireEvent.click(screen.getByRole("checkbox", { name: /GitHub/ }));
      expect(screen.getByTestId("value").textContent).toBe("https://github.com");
      fireEvent.click(screen.getByRole("button", { name: /^All/ }));
      expect(screen.getAllByRole("checkbox")).toHaveLength(PAYMENT_FRAMES.length + 1);
      fireEvent.click(screen.getByRole("checkbox", { name: /GitHub/ }));
      expect(screen.getAllByRole("checkbox")).toHaveLength(PAYMENT_FRAMES.length + 1);
    } finally {
      window.matchMedia = was;
    }
  });
});
