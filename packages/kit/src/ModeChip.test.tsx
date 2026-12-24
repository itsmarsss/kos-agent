// @vitest-environment jsdom
import type { ChatMode } from "@kos/shared";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState, type ReactElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ModeChip } from "./ModeChip.js";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

/** The chip as a composer holds it: the mode in state, beside its box. */
function Composer({ start, told }: { start: ChatMode; told: (m: ChatMode) => void }): ReactElement {
  const [mode, setMode] = useState(start);
  const set = (m: ChatMode): void => {
    setMode(m);
    told(m);
  };
  return (
    <>
      <textarea aria-label="box" />
      <ModeChip mode={mode} onChange={set} />
    </>
  );
}

describe("ModeChip", () => {
  it("goes into Auto only by a choice in its menu, and back to Ask in one press", () => {
    const told = vi.fn();
    render(<Composer start={{ mode: "ask" }} told={told} />);
    const main = screen.getByRole("button", { name: /Mode: Ask/ });
    expect(main.getAttribute("title")).toBe("Ask: KOS asks you before anything risky in this chat. Press to choose a mode.");
    // One tap in Ask opens the menu; it does not switch. The menu is labels and controls: no sentence under a mode.
    fireEvent.click(main);
    expect(told).not.toHaveBeenCalled();
    const menu = screen.getByRole("menu");
    expect(menu.textContent).toBe("AskAutoWhat Auto never covers");
    fireEvent.click(screen.getByRole("menuitemradio", { name: /^Auto/ }));
    expect(told).toHaveBeenLastCalledWith({ mode: "auto" });
    // In Auto the menu stays, now with how long it lasts and the sessions switch.
    expect(screen.getByRole("menu").textContent).toBe("AskAutoUntil offThis task1 hour8 hoursStart sessions tooWhat Auto never covers");
    expect(screen.getByRole("button", { name: /Mode: Auto/ }).getAttribute("title")).toMatch(/^Auto: KOS goes ahead without asking/);
    fireEvent.click(screen.getByRole("button", { name: /Mode: Auto/ }));
    expect(told).toHaveBeenLastCalledWith({ mode: "ask" });
  });

  it("counts Auto down, and reads as Ask once it has run out", () => {
    vi.useFakeTimers({ now: 1_000_000 });
    render(<ModeChip mode={{ mode: "auto", until: 1_000_000 + 90 * 60_000 }} onChange={() => undefined} />);
    expect(screen.getByRole("button", { name: /Mode: Auto · 1h 30m/ })).toBeTruthy();
    vi.setSystemTime(1_000_000 + 91 * 60_000);
    cleanup();
    render(<ModeChip mode={{ mode: "auto", until: 1_000_000 + 90 * 60_000 }} onChange={() => undefined} />);
    expect(screen.getByRole("button", { name: /Mode: Ask/ })).toBeTruthy();
  });

  it("shows how long Auto lasts and the sessions switch only in Auto, and links to what Auto never covers", () => {
    const told = vi.fn();
    render(<ModeChip mode={{ mode: "ask" }} onChange={told} />);
    fireEvent.click(screen.getByRole("button", { name: "Mode options" }));
    // In Ask: the two modes and the link. Nothing to read, nothing that scrolls.
    expect(screen.queryByRole("switch")).toBeNull();
    expect(screen.queryByRole("group", { name: "Auto lasts" })).toBeNull();
    const link = screen.getByRole("link", { name: "What Auto never covers" });
    expect(link.getAttribute("href")).toMatch(/docs\/browser-extension\.md#the-chats-mode$/);
    expect(link.getAttribute("target")).toBe("_blank");
    cleanup();
    render(<ModeChip mode={{ mode: "auto" }} onChange={told} />);
    fireEvent.click(screen.getByRole("button", { name: "Mode options" }));
    fireEvent.click(screen.getByRole("menuitemradio", { name: /Until this task finishes/ }));
    expect(told).toHaveBeenLastCalledWith({ mode: "auto", until: "task" });
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("sets sessions on Auto, keeping its bounds, and marks a running turn under Auto", () => {
    const told = vi.fn();
    const { container } = render(<ModeChip mode={{ mode: "auto", until: "task" }} onChange={told} running />);
    expect(container.querySelector(".mode-chip")?.hasAttribute("data-running")).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Mode options" }));
    expect(screen.getByRole("menuitemradio", { name: /Until this task finishes/ }).getAttribute("aria-checked")).toBe("true");
    fireEvent.click(screen.getByRole("switch"));
    expect(told).toHaveBeenLastCalledWith({ mode: "auto", until: "task", sessions: true });
  });
});
