// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { AnimatePresence, domMax, LazyMotion, m } from "motion/react";
import { useState, type ReactElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { Leaves } from "./Leaves.js";

afterEach(cleanup);

function Ask({ onSend, onKey }: { onSend: () => void; onKey: () => void }): ReactElement {
  const [open, setOpen] = useState(false);
  return (
    <LazyMotion features={domMax}>
      <button type="button" onClick={() => setOpen(true)}>Open</button>
      <AnimatePresence>
        {open && (
          <Leaves>
            <m.div role="dialog" exit={{ opacity: 0 }} transition={{ duration: 30 }}>
              <input aria-label="Words" autoFocus onKeyDown={onKey} />
              <button type="button" onClick={() => (onSend(), setOpen(false))}>Send</button>
            </m.div>
          </Leaves>
        )}
      </AnimatePresence>
    </LazyMotion>
  );
}

describe("what is leaving", () => {
  it("takes no second press and no key, and has given the focus back to what opened it", () => {
    const send = vi.fn();
    const key = vi.fn();
    render(<Ask onSend={send} onKey={key} />);
    const opener = screen.getByRole("button", { name: "Open" });
    act(() => opener.focus());
    fireEvent.click(opener);
    const words = screen.getByLabelText("Words");
    const button = screen.getByText("Send");
    expect(document.activeElement).toBe(words);
    fireEvent.click(button);
    // Drawn still, on its way out.
    expect(button.isConnected).toBe(true);
    expect(button.closest("[inert]")?.hasAttribute("data-leaving")).toBe(true);
    expect(document.activeElement).toBe(opener);
    fireEvent.click(button);
    fireEvent.keyDown(words, { key: "Enter" });
    expect(send).toHaveBeenCalledOnce();
    expect(key).not.toHaveBeenCalled();
  });

  it("is whole again when opened before it had gone", () => {
    const send = vi.fn();
    render(<Ask onSend={send} onKey={vi.fn()} />);
    const opener = screen.getByRole("button", { name: "Open" });
    fireEvent.click(opener);
    fireEvent.click(screen.getByText("Send"));
    fireEvent.click(opener);
    const button = screen.getByText("Send");
    expect(button.closest("[inert], [data-leaving]")).toBeNull();
    fireEvent.click(button);
    expect(send).toHaveBeenCalledTimes(2);
  });
});
