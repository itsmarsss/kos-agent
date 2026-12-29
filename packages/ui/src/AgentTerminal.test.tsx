// @vitest-environment jsdom
import { Leaves } from "@kos/kit";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { AnimatePresence, domMax, LazyMotion } from "motion/react";
import { useState, type ReactElement } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { AgentTerminal } from "./AgentTerminal.js";
import { api } from "./api.js";
import { socket } from "./socket.js";

beforeEach(() => {
  vi.spyOn(api, "build").mockReturnValue(new Promise(() => undefined));
  vi.spyOn(socket, "watch").mockReturnValue(() => undefined);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function Page(): ReactElement {
  const [open, setOpen] = useState(true);
  return (
    <LazyMotion features={domMax}>
      <AnimatePresence>
        {open && (
          <Leaves>
            <AgentTerminal id={1} onClose={() => setOpen(false)} onDecide={() => undefined} deciding={new Set()} />
          </Leaves>
        )}
      </AnimatePresence>
    </LazyMotion>
  );
}

it("takes one Escape: the next, while it is still leaving, is for what is under it", () => {
  render(<Page />);
  const log = screen.getByRole("dialog", { name: "Build log" });
  // fireEvent says false of an event somebody took.
  expect(fireEvent.keyDown(document.body, { key: "Escape" })).toBe(false);
  expect(log.isConnected).toBe(true);
  expect(fireEvent.keyDown(document.body, { key: "Escape" })).toBe(true);
});
