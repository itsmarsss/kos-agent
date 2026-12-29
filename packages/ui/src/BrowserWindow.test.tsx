// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { domMax, LazyMotion } from "motion/react";
import { useState, type ReactElement } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { BrowserWindow } from "./BrowserWindow.js";
import { socket } from "./socket.js";

const tab = { id: "t1", url: "https://example.com", title: "Example" };
const sent: string[] = [];

beforeEach(() => {
  sent.length = 0;
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  vi.spyOn(socket, "watch").mockImplementation((_channel, _params, hear) => {
    queueMicrotask(() => act(() => hear({ channel: "browser", type: "status", status: { chrome: "running", attached: true, tabs: [tab], search: "" } })));
    return () => undefined;
  });
  vi.spyOn(socket, "onState").mockImplementation((hear) => {
    queueMicrotask(() => act(() => hear(true)));
    return () => undefined;
  });
  vi.spyOn(socket, "send").mockImplementation((message) => void sent.push(String(message["op"])));
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function Page(): ReactElement {
  const [open, setOpen] = useState(false);
  return (
    <LazyMotion features={domMax}>
      <button type="button" onClick={() => setOpen(true)}>Watch</button>
      <BrowserWindow open={open} grab onClose={() => setOpen(false)} />
    </LazyMotion>
  );
}

it("sends the tab nothing once it is let go, a move already queued too, and gives the focus back", async () => {
  render(<Page />);
  const opener = screen.getByRole("button", { name: "Watch" });
  act(() => opener.focus());
  fireEvent.click(opener);
  const take = await screen.findByRole("button", { name: "Take over" });
  await vi.waitFor(() => expect((take as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(take);
  const canvas = document.querySelector("canvas")!;
  fireEvent.keyDown(canvas, { key: "a", code: "KeyA" });
  expect(sent).toContain("input");
  act(() => canvas.focus());
  fireEvent.pointerMove(canvas, { clientX: 5, clientY: 5 });
  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  expect(canvas.isConnected).toBe(true);
  fireEvent.pointerDown(canvas);
  fireEvent.keyDown(canvas, { key: "b", code: "KeyB" });
  await act(() => new Promise((r) => setTimeout(r, 60)));
  expect(sent).toContain("release");
  expect(sent.slice(sent.indexOf("release") + 1)).not.toContain("input");
  expect(document.activeElement).toBe(opener);
});
