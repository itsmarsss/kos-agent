// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { clearToasts, ToastHost } from "@kos/kit";
import type { ReactElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { Conversation } from "./api.js";
import { useChatMode } from "./chatmode.js";

afterEach(() => {
  cleanup();
  clearToasts();
  vi.unstubAllGlobals();
});

const chat = { id: "c1", title: "Notes" } as Conversation;

/** The composer's chip, as far as its mode goes: what it shows, and a press for Auto. */
function Chip({ onChanged }: { onChanged: () => void }): ReactElement {
  const [mode, setMode] = useChatMode(chat, onChanged);
  return (
    <>
      <button type="button" onClick={() => setMode({ mode: "auto" })}>
        {mode.mode}
      </button>
      <ToastHost />
    </>
  );
}

/** KOS answering the mode route with `status` and `body`. */
const answer = (status: number, body: unknown): void => void vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(body), { status })));

describe("the composer's mode chip", () => {
  it("goes back to Ask and says KOS is halted when Auto is refused for a halt", async () => {
    answer(409, { error: "KOS is halted. Resume it, then set Auto.", reason: "refused", part: "mode" });
    const onChanged = vi.fn();
    render(<Chip onChanged={onChanged} />);
    fireEvent.click(screen.getByRole("button", { name: "ask" }));
    expect(screen.getByRole("button", { name: "auto" })).toBeTruthy();
    const said = await screen.findByText("KOS is halted");
    expect(said.closest(".kos-toast")?.className).toContain("kos-toast--info");
    expect(screen.getByRole("button", { name: "ask" })).toBeTruthy();
    expect(onChanged).not.toHaveBeenCalled();
  });

  it("says any other failure as one, and tells of a mode that was set", async () => {
    answer(500, { error: "the store could not be written" });
    const onChanged = vi.fn();
    render(<Chip onChanged={onChanged} />);
    fireEvent.click(screen.getByRole("button", { name: "ask" }));
    const said = await screen.findByText(/store could not be written/i);
    expect(said.closest(".kos-toast")?.className).toContain("kos-toast--error");
    expect(screen.getByRole("button", { name: "ask" })).toBeTruthy();
    answer(200, { id: "c1", mode: { mode: "auto" } });
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: "ask" })));
    await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1));
    expect(screen.getByRole("button", { name: "auto" })).toBeTruthy();
  });
});
