// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { clearToasts, ToastHost } from "@kos/kit";
import { LazyMotion, domMax } from "motion/react";
import { useState, type ReactElement } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { api, type ModelRate, type SpendRead } from "./api.js";
import { UsagePage } from "./UsagePage.js";

beforeAll(() => {
  // A desk: the pane beside the report.
  window.matchMedia ??= ((q: string) => ({ matches: q.includes("min-width"), media: q, addEventListener: () => undefined, removeEventListener: () => undefined })) as unknown as typeof window.matchMedia;
  Element.prototype.scrollIntoView ??= () => undefined;
  globalThis.ResizeObserver ??= class {
    observe(): void {}
    disconnect(): void {}
    unobserve(): void {}
  } as unknown as typeof ResizeObserver;
});
afterEach(() => {
  cleanup();
  clearToasts();
  vi.restoreAllMocks();
});

let kept: Record<string, ModelRate>;
const model = (name: string) => ({ provider: "openai", model: name, inputTokens: 10, outputTokens: 1, cacheReadTokens: 0, reportedCostUSD: 0, reportedCalls: 0, calls: 1, unpricedCalls: 1 });
const read = (): SpendRead => ({ days: 30, dates: ["2026-12-16"], zoneUnknown: false, models: [model("alpha"), model("beta")], byModelDay: [], rates: kept, spent: 0, before: { cost: 0, calls: 0, complete: false }, byJob: [] });

beforeEach(() => {
  kept = { "openai:alpha": { inputPerMillion: 5000, outputPerMillion: 1 }, "openai:beta": { inputPerMillion: 1, outputPerMillion: 2 } };
  vi.spyOn(api, "spend").mockImplementation(async () => read());
});

/** The page as the app holds it: the pane open as the address says, `onRates` moving the address. */
function Routed({ onRates }: { onRates?: (open: boolean) => void }): ReactElement {
  const [open, setOpen] = useState(false);
  return (
    <UsagePage
      ratesOpen={open}
      onRates={(next) => {
        onRates?.(next);
        setOpen(next);
      }}
    />
  );
}

const open = async (onRates?: (open: boolean) => void): Promise<void> => {
  render(
    <LazyMotion features={domMax}>
      <Routed {...(onRates ? { onRates } : {})} />
      <ToastHost />
    </LazyMotion>,
  );
  fireEvent.click(await screen.findByRole("button", { name: "Rates" }));
  await screen.findByLabelText("In, $/M for alpha");
};

describe("the report", () => {
  it("says nothing was spent under By schedule or blob when neither spent", async () => {
    render(
      <LazyMotion features={domMax}>
        <Routed />
      </LazyMotion>,
    );
    const section = (await screen.findByRole("heading", { name: "By schedule or blob" })).closest("section")!;
    expect(section.querySelector("table")).toBeNull();
    expect(section.textContent).toBe("By schedule or blobNothing spent.");
  });
});

describe("the rates pane", () => {
  it("opens and closes by the address: Rates asks for #/usage/rates, closing for #/usage", async () => {
    const asked: boolean[] = [];
    await open((next) => asked.push(next));
    expect(asked).toEqual([true]);
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(asked).toEqual([true, false]);
    await waitFor(() => expect(screen.queryByLabelText("In, $/M for alpha")).toBeNull());
  });

  it("shows a rate kept from before the bounds as wrong, with Remove; Undo puts back that rate alone, onto the rates as they are now", async () => {
    const sent: Record<string, ModelRate>[] = [];
    vi.spyOn(api, "saveRates").mockImplementation(async (rates) => {
      sent.push(rates);
      kept = rates;
      return { rates };
    });
    await open();
    expect(screen.getByLabelText("In, $/M for alpha").getAttribute("aria-invalid")).toBe("true");
    expect(screen.getByText("Out of range")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Remove rate" }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toEqual({ "openai:beta": { inputPerMillion: 1, outputPerMillion: 2 } });
    // Meanwhile beta's rate changes elsewhere and the page reads it; Undo keeps that change.
    const undo = await screen.findByRole("button", { name: "Undo" });
    kept = { "openai:beta": { inputPerMillion: 3, outputPerMillion: 4 } };
    const reads = vi.mocked(api.spend).mock.calls.length;
    fireEvent.click(screen.getByRole("button", { name: /^7/ }));
    await waitFor(() => expect(vi.mocked(api.spend).mock.calls.length).toBeGreaterThan(reads));
    await waitFor(() => expect((screen.getByLabelText("In, $/M for alpha") as HTMLInputElement).value).toBe(""));
    fireEvent.click(undo);
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(sent[1]).toEqual({ "openai:beta": { inputPerMillion: 3, outputPerMillion: 4 }, "openai:alpha": { inputPerMillion: 5000, outputPerMillion: 1 } });
  });

  it("says a failed save by the model's fields, and Retry rebuilds the rates from what is kept then", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const sent: Record<string, ModelRate>[] = [];
    let fail = true;
    vi.spyOn(api, "saveRates").mockImplementation(async (rates) => {
      sent.push(rates);
      if (fail) throw new Error("the host is away");
      kept = rates;
      return { rates };
    });
    await open();
    fireEvent.change(screen.getByLabelText("In, $/M for beta"), { target: { value: "1.5" } });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(700);
    });
    await screen.findByText(/Not saved: the host is away/);
    expect(sent).toHaveLength(1);
    // What is kept moved on (another model priced elsewhere) and the page read it again; the retry carries it.
    kept = { ...kept, "openai:gamma": { inputPerMillion: 1, outputPerMillion: 1 } };
    const reads = vi.mocked(api.spend).mock.calls.length;
    fireEvent.click(screen.getByRole("button", { name: /^7/ }));
    await waitFor(() => expect(vi.mocked(api.spend).mock.calls.length).toBeGreaterThan(reads));
    fail = false;
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(sent[1]).toMatchObject({ "openai:beta": { inputPerMillion: 1.5, outputPerMillion: 2 }, "openai:gamma": { inputPerMillion: 1, outputPerMillion: 1 } });
    vi.useRealTimers();
  });
});
